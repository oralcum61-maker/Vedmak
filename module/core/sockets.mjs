// Слой 1 (ядро инфраструктуры): сокет ведущего с request/response ACK, единой очередью на activeGM,
// декларативным middleware (авторизация, серверные блокировки и очереди по группам), безопасной записью
// мировых настроек для Assistant GM и рассылками клиентам.

import { serialByKey } from "../util.mjs";

const SOCKET = "system.vedmak";
const SYS = "vedmak";
// Общий реестр на globalThis: гарантирует единые HANDLERS/LOCKS/QUEUES/PENDING даже если модуль
// подгружен напрямую (макросы, bench-тесты) параллельно с vedmak.bundle.mjs.
const STATE = (globalThis.__vedmakSocketState ??= {
  handlers: Object.create(null),
  broadcasts: Object.create(null),
  locks: new Set(),
  queues: new Map(),
  pending: new Map()
});
const HANDLERS = STATE.handlers;
const BROADCASTS = STATE.broadcasts;
const LOCKS = STATE.locks;
const QUEUES = STATE.queues;
const PENDING = STATE.pending;

/** Белый список игровых настроек мира, которые Assistant GM может сохранять через activeGM. */
const SAFE_WORLD_SETTINGS = new Set([
  "bankLedger", "contracts", "factions", "customWantedRegions", "diplomatRumors", "mysteries",
  "calendar", "calendarWeather", "calendarFlow", "calendarHolidays", "calendarHiddenFestivals", "calendarReminders",
  "gmNotes", "gmScreenPins", "councilTowns", "region", "encounterPresets", "settlementTemplates",
  "customScenePresets", "sceneWorkshopPresets", "handoutsArchive", "loreVault", "tomeCustomPresets",
  "wantedPosters", "partyTransport", "activeTravelJourney",
  "partyBestiary", "progressClocks", "campaignHub", "combatAutoPlaylist", "biomeSceneMap", "chroniclePulseState",
  "schemaVersion", "migrationsDone", "textEditsSignature", "packFoldersDone"
]);

/** Актор по UUID токена или актора. */
export function resolveActor(uuid) {
  if (!uuid) return null;
  const doc = fromUuidSync(uuid);
  if (!doc) return null;
  return doc.actor ?? (doc.documentName === "Actor" ? doc : null);
}

/**
 * Стоит ли токен актора открытым (не скрытым) на активной сцене или сцене ведущего — цель, которую игрок может видеть.
 * Для проверок на стороне ведущего, что игрок действует на цель из игры, а не на любого актора мира (аудит R3).
 */
/**
 * Аудит R3: сверить проверку d10 (итог, основа, слагаемые) с настоящими бросками сообщения.
 * Флаги карточки пишет клиент, броски — сервер Foundry. Вернёт пересчитанный итог или null, если не сходится.
 * @param {ChatMessage} msg
 * @param {object} [check] — {base, total, parts, luck, dc}; по умолчанию flags.vedmak.check
 * @param {object} [opts] — {expectedBase, maxExtraMod, expectedDc}
 */
export function verifiedCheckTotal(msg, check = msg?.flags?.vedmak?.check, opts = {}) {
  const rolls = msg?.rolls ?? [];
  if (!rolls.length || !check) return null;
  const isPureD10 = r => Boolean(
    r?.terms?.length === 1 && r?.dice?.length === 1
    && Number(r.dice[0]?.faces) === 10 && Number(r.dice[0]?.number) === 1
  );
  if (!isPureD10(rolls[0])) return null;
  const natural = Number(rolls[0]?.dice?.[0]?.results?.[0]?.result);
  const base = Number(check.base);
  if (!Number.isFinite(natural) || natural < 1 || natural > 10 || !Number.isFinite(base)) return null;
  const o = opts && typeof opts === "object" ? opts : {};
  if (Number.isFinite(o.expectedBase)) {
    const maxExtra = Number.isFinite(Number(o.maxExtraMod)) ? Number(o.maxExtraMod) : 15;
    if (base > o.expectedBase + maxExtra) return null;
  }
  if (Number.isFinite(o.expectedDc)) {
    const dcNum = check.dc === null || check.dc === undefined || check.dc === "" ? NaN : Number(check.dc);
    if (!Number.isFinite(dcNum) || dcNum < o.expectedDc) return null;
  }
  if (Array.isArray(check.parts)) {
    const sum = check.parts.reduce((s, p) => s + (Number(p?.value) || 0), 0) + (Number(check.luck) || 0);
    if (sum !== base) return null;
  }
  let total;
  if (natural === 1) {
    if (!isPureD10(rolls[1])) return null;
    const fumble = Number(rolls[1]?.total);
    if (!Number.isFinite(fumble)) return null;
    total = Math.max(Math.min(base, 0), base - fumble);
  } else total = base + Number(rolls[0].total);
  if (!Number.isFinite(total) || Number(check.total) !== total) return null;
  return total;
}

export function actorVisibleOnScene(actor) {
  if (!actor) return false;
  if (actor.token) return !actor.token.hidden;
  for (const scene of game.scenes ?? []) {
    if (!scene.active && scene !== canvas?.scene) continue;
    if (scene.tokens.some(td => td.actorId === actor.id && !td.hidden)) return true;
  }
  return false;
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

/** Имеет ли текущий пользователь право менять мировые настройки (false у Assistant GM без SETTINGS_MODIFY). */
export function canModifyWorldSettings() {
  if (!game.user) return false;
  if (typeof game.user.can === "function") return !!game.user.can("SETTINGS_MODIFY");
  return game.user.role === (CONST.USER_ROLES?.GAMEMASTER ?? 4);
}

/**
 * Безопасная запись мировой настройки: при наличии SETTINGS_MODIFY пишет напрямую,
 * а у Assistant GM пересылает на activeGM через сокет с подтверждением (без краша прав).
 */
export async function setWorldSetting(key, value) {
  if (canModifyWorldSettings()) {
    return game.settings.set(SYS, key, value);
  }
  if (game.user?.isGM && SAFE_WORLD_SETTINGS.has(key)) {
    return asGM("setWorldSetting", { key, value });
  }
  console.warn(`vedmak | нет права SETTINGS_MODIFY для настройки «${key}»`);
  return null;
}

/**
 * Найти недавно созданное сообщение чата с коротким ожиданием репликации по сети
 * (устраняет гонку между сокетом клиента и доставкой ChatMessage на клиента activeGM).
 */
export async function findRecentMessage(predicate, { tries = 6, delayMs = 120 } = {}) {
  for (let i = 0; i < tries; i++) {
    const msgs = game.messages?.contents ?? [];
    for (let j = msgs.length - 1; j >= Math.max(0, msgs.length - 40); j--) {
      const m = msgs[j];
      if (predicate(m)) return m;
    }
    if (i + 1 < tries) await new Promise(r => setTimeout(r, delayMs));
  }
  return null;
}

/** Сериализуемая копия результата для ACK-ответа по сокету (без циклов и тяжёлых Document-объектов). */
function serializeAck(val) {
  if (val === undefined || val === null || typeof val === "boolean" || typeof val === "number" || typeof val === "string") {
    return val ?? null;
  }
  if (val && typeof val === "object" && typeof val.uuid === "string" && typeof val.documentName === "string") {
    return { uuid: val.uuid, id: val.id ?? null, documentName: val.documentName, name: val.name ?? "", ok: true };
  }
  try {
    return JSON.parse(JSON.stringify(val, (_k, v) => {
      if (v && typeof v === "object" && typeof v.uuid === "string" && typeof v.documentName === "string") {
        return { uuid: v.uuid, id: v.id ?? null, documentName: v.documentName };
      }
      return typeof v === "function" ? undefined : v;
    }));
  } catch (err) {
    console.warn("vedmak | не удалось сериализовать ACK-ответ сокета", err);
    return null;
  }
}

/**
 * Выполнить действие от имени ведущего (на activeGM, с ожиданием ACK-ответа для удалённых клиентов).
 * При двух GM в игре второй GM тоже идёт через activeGM, чтобы LOCKS и QUEUES оставались едиными.
 */
export async function asGM(action, data, { timeout = 12000, wait = true } = {}) {
  const entry = HANDLERS[action];
  if (!entry) throw new Error(`vedmak | неизвестное действие ГМ: ${action}`);
  const activeGM = game.users?.activeGM ?? null;
  // Локально выполняем только если мы и есть activeGM (или в одиночной среде без activeGM, но мы GM)
  if (activeGM?.isSelf || (!activeGM && game.user?.isGM)) {
    return runGMHandler(action, entry, data, game.user.id);
  }
  if (!activeGM) {
    ui.notifications.warn("Для этого действия нужен ведущий в игре.");
    return null;
  }
  if (!wait) {
    game.socket.emit(SOCKET, { action, data });
    return null;
  }
  const reqId = foundry.utils.randomID(12);
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      PENDING.delete(reqId);
      resolve(null);
    }, Math.max(1000, Number(timeout) || 12000));
    PENDING.set(reqId, { resolve, timer });
    game.socket.emit(SOCKET, { action, data, reqId });
  });
}

/**
 * Зарегистрировать обработчик сокета ведущего.
 * Поддерживает необязательный 3-й аргумент `opts`:
 * - `gmOnly`: отклонять всех не-ГМ;
 * - `auth`: "gm" | "active" | (data, user, userId) => boolean;
 * - `lockKey`: (data, userId) => string | null — однопоточная серверная блокировка на время выполнения;
 * - `lockGroup`: string — общая группа блокировки между разными действиями (иначе имя `action`);
 * - `serialKey`: (data, userId) => string | null — последовательная очередь задач по ключу;
 * - `queueGroup`: string — общая группа очереди между разными действиями (иначе имя `action`).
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
      const fullKey = `${opts.lockGroup ?? action}:${lKey}`;
      if (LOCKS.has(fullKey)) return null;
      LOCKS.add(fullKey);
      try { return await fn(data, userId); } finally { LOCKS.delete(fullKey); }
    }
    return fn(data, userId);
  };
  const sKey = typeof opts?.serialKey === "function" ? opts.serialKey(data, userId) : null;
  if (sKey) return serialByKey(QUEUES, `${opts.queueGroup ?? action}:${sKey}`, exec);
  return exec();
}

registerGMHandler("setWorldSetting", async ({ key, value } = {}) => {
  if (typeof key !== "string" || !SAFE_WORLD_SETTINGS.has(key)) return null;
  if (!canModifyWorldSettings()) return null;
  return game.settings.set(SYS, key, value);
}, { gmOnly: true, queueGroup: "worldSetting", serialKey: ({ key }) => key || null });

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
  game.socket.on(SOCKET, async (msg, userId) => {
    if (!msg || typeof msg !== "object") return;
    // Ответ ACK от activeGM клиенту-отправителю
    if (msg.ack) {
      if (msg.targetUserId && msg.targetUserId !== game.user?.id) return;
      if (!game.users.get(userId)?.isGM) return;
      const pending = PENDING.get(msg.ack);
      if (!pending) return;
      clearTimeout(pending.timer);
      PENDING.delete(msg.ack);
      pending.resolve(msg.result ?? null);
      return;
    }
    const { action, data, all, reqId } = msg;
    if (all) {
      try { await BROADCASTS[action]?.(data, userId); } catch (err) { console.error(`vedmak | ошибка рассылки ${action}`, err); }
      return;
    }
    if (!game.users.activeGM?.isSelf) return;
    const entry = HANDLERS[action];
    if (!entry) {
      if (reqId) game.socket.emit(SOCKET, { ack: reqId, targetUserId: userId, result: null });
      return;
    }
    let result = null;
    try {
      result = await runGMHandler(action, entry, data, userId);
    } catch (err) {
      console.error(`vedmak | ошибка действия ${action}`, err);
    }
    if (reqId) {
      game.socket.emit(SOCKET, { ack: reqId, targetUserId: userId, result: serializeAck(result) });
    }
  });
}
