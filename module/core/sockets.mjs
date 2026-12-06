// Слой 1 (ядро инфраструктуры): сокет ведущего с декларативным middleware (авторизация,
// серверная однопоточная блокировка, последовательные очереди по ключам) и рассылки клиентам.

import { serialByKey } from "../util.mjs";

const SOCKET = "system.vedmak";
const HANDLERS = Object.create(null);
const BROADCASTS = Object.create(null);
const LOCKS = new Set();
const QUEUES = new Map();

/** Актор по UUID токена или актора. */
export function resolveActor(uuid) {
  if (!uuid) return null;
  const doc = fromUuidSync(uuid);
  if (!doc) return null;
  return doc.actor ?? (doc.documentName === "Actor" ? doc : null);
}

/** Ключ цели во флагах: точки UUID превратили бы его во вложенный путь. */
export function doneKey(uuid) {
  return String(uuid ?? "").replaceAll(".", "_");
}

/**
 * Может ли пользователь действовать за кого-то из акторов: ведущий — за всех, игрок — за своих.
 * Для проверок на стороне ведущего: кто прислал запрос по сокету и кто создал карточку в чате.
 */
export function userOwnsAny(userId, ...actors) {
  const user = game.users.get(userId);
  if (!user) return false;
  return user.isGM || actors.some(a => a?.testUserPermission(user, "OWNER"));
}

/** Выполнить действие от имени ведущего (сразу, если пользователь — ГМ). */
export async function asGM(action, data) {
  const entry = HANDLERS[action];
  if (!entry) throw new Error(`vedmak | неизвестное действие ГМ: ${action}`);
  if (game.user.isGM) return runGMHandler(action, entry, data, game.user.id);
  if (!game.users.activeGM) {
    ui.notifications.warn("Для этого действия нужен ведущий в игре.");
    return null;
  }
  game.socket.emit(SOCKET, { action, data });
  return null;
}

/**
 * Зарегистрировать обработчик сокета ведущего.
 * Поддерживает необязательный 3-й аргумент `opts`:
 * - `gmOnly`: отклонять всех не-ГМ;
 * - `auth`: "gm" | "active" | (data, user, userId) => boolean;
 * - `lockKey`: (data, userId) => string | null — однопоточная серверная блокировка на время выполнения;
 * - `serialKey`: (data, userId) => string | null — последовательная очередь задач по ключу.
 */
export function registerGMHandler(action, fn, opts = null) {
  HANDLERS[action] = { fn, opts: opts ?? null };
}

/**
 * Зарегистрировать ленивый обработчик сокета: при первом вызове подгружает модуль `loader()`,
 * который регистрирует настоящий `registerGMHandler(action, fn, opts)`, и передаёт вызов ему со всеми `opts`.
 */
export function registerLazyGMHandler(action, loader) {
  if (HANDLERS[action]) return;
  const wrapper = async (data, userId) => {
    await loader();
    const next = HANDLERS[action];
    if (!next || next.fn === wrapper) return null;
    return runGMHandler(action, next, data, userId);
  };
  HANDLERS[action] = { fn: wrapper, opts: null };
}

async function runGMHandler(action, entry, data, userId) {
  const { fn, opts } = entry;
  if (opts) {
    const user = game.users.get(userId);
    if (opts.gmOnly && !user?.isGM) {
      console.warn(`vedmak | сокет «${action}» отклонён (только ведущий): ${user?.name ?? userId}`);
      return null;
    }
    if (opts.auth === "gm" && !user?.isGM) {
      console.warn(`vedmak | сокет «${action}» отклонён (только ведущий): ${user?.name ?? userId}`);
      return null;
    }
    if (opts.auth === "active" && !user?.active && !user?.isGM) {
      console.warn(`vedmak | сокет «${action}» отклонён (неактивный пользователь): ${user?.name ?? userId}`);
      return null;
    }
    if (typeof opts.auth === "function" && !opts.auth(data, user, userId)) {
      console.warn(`vedmak | сокет «${action}» отклонён проверкой прав: ${user?.name ?? userId}`);
      return null;
    }
  }
  const exec = async () => {
    const lKey = typeof opts?.lockKey === "function" ? opts.lockKey(data, userId) : null;
    if (lKey) {
      const fullKey = `${action}:${lKey}`;
      if (LOCKS.has(fullKey)) return null;
      LOCKS.add(fullKey);
      try { return await fn(data, userId); } finally { LOCKS.delete(fullKey); }
    }
    return fn(data, userId);
  };
  const sKey = typeof opts?.serialKey === "function" ? opts.serialKey(data, userId) : null;
  if (sKey) return serialByKey(QUEUES, `${action}:${sKey}`, exec);
  return exec();
}

/** Разослать всем клиентам (обработчик — registerBroadcast; отправителю не приходит). */
export function broadcast(action, data) {
  game.socket.emit(SOCKET, { action, data, all: true });
}

export function registerBroadcast(action, fn) {
  BROADCASTS[action] = fn;
}

/** Показать уведомление конкретному пользователю (локально или по рассылке, если вызвано на ГМ для игрока). */
export function notifyUser(userId, message, level = "warn") {
  if (!message) return;
  if (!userId || userId === game.user?.id) {
    ui.notifications?.[level]?.(message);
    return;
  }
  broadcast("userNotify", { targetUserId: userId, level, message: String(message) });
}

registerBroadcast("userNotify", ({ targetUserId, level, message }, senderId) => {
  if (!game.users.get(senderId)?.isGM) return;
  if (targetUserId && targetUserId !== game.user?.id) return;
  const fn = level === "info" || level === "error" ? level : "warn";
  ui.notifications?.[fn]?.(message);
});

export function initSocket() {
  // Отправителя подставляет сервер Foundry вторым аргументом — подделать userId из консоли нельзя.
  game.socket.on(SOCKET, async ({ action, data, all }, userId) => {
    if (all) {
      try { await BROADCASTS[action]?.(data, userId); } catch (err) { console.error(`vedmak | ошибка рассылки ${action}`, err); }
      return;
    }
    if (!game.users.activeGM?.isSelf) return;
    const entry = HANDLERS[action];
    if (!entry) return;
    try {
      await runGMHandler(action, entry, data, userId);
    } catch (err) {
      console.error(`vedmak | ошибка действия ${action}`, err);
    }
  });
}
