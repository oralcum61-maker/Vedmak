// Общие помощники боевых карточек: поиск документов, цели, сокет ведущего, отметки «уже брошено».

import { weaponMount } from "./prosthetics.mjs";
import { renderTemplate } from "../util.mjs";

const SOCKET = "system.vedmak";
const HANDLERS = Object.create(null);
/** Рассылки всем клиентам (PLAN 4.199: общий просмотр битвы и игр в таверне). */
const BROADCASTS = Object.create(null);

/** Актор по UUID токена или актора. */
export function resolveActor(uuid) {
  if (!uuid) return null;
  const doc = fromUuidSync(uuid);
  if (!doc) return null;
  return doc.actor ?? (doc.documentName === "Actor" ? doc : null);
}

/** Сведения о цели для флагов сообщения. */
export function targetInfo(token) {
  const doc = token.document ?? token;
  return {
    tokenUuid: doc.uuid,
    actorUuid: doc.actor?.uuid ?? null,
    name: doc.name,
    img: doc.texture?.src ?? doc.actor?.img
  };
}

export function currentTargets() {
  return [...game.user.targets].map(targetInfo);
}

/** Токен актора на текущей сцене (для расстояния и речи). */
export function actorToken(actor) {
  if (actor?.token) return actor.token.object ?? null;
  return actor?.getActiveTokens?.()[0] ?? null;
}

/** Расстояние между токенами в единицах сцены или null. */
export function tokenDistance(a, b) {
  try {
    if (!a || !b || !canvas?.ready) return null;
    return canvas.grid.measurePath([a.center, b.center]).distance;
  } catch {
    return null;
  }
}

/** Защитник для кнопки без цели: выделенный токен или персонаж пользователя. */
export function fallbackDefender() {
  const token = canvas?.tokens?.controlled?.[0];
  if (token) return targetInfo(token);
  const actor = game.user.character;
  return actor ? { tokenUuid: null, actorUuid: actor.uuid, name: actor.name, img: actor.img } : null;
}

/** Участник активного боя для актора. */
/**
 * Оружие готово к бою: у персонажа — надетое или естественное (когти, клыки не надевают); у чудовища — любое,
 * снаряжения оно не носит. Только готовым атакуют, блокируют и парируют, только оно видно на вкладке боя и в худе.
 */
export function isReadyWeapon(actor, item) {
  if (!item || actor?.type === "monster") return true;
  // В Истинной форме вместо обычных укуса и когтей расы — оружие формы
  if (actor?.system?.derived?.trueForm && actor.system.race?.system.grants?.includes(item.name)) return false;
  // Медвежья форма: снаряжение превратилось вместе с берсерком — бьют только когти и зубы медведя
  if (actor?.system?.derived?.bearForm) return !!item.flags?.vedmak?.bearFormWeapon;
  // Ручной арбалет или скрытый клинок в протезе — всегда при себе
  return !!item.system.equipped || item.system.category === "natural" || !!weaponMount(actor, item);
}

export function combatantFor(actor) {
  const combat = game.combat;
  if (!combat?.started || !actor) return null;
  // Сначала точное совпадение: у несвязанных токенов одного прототипа actorId общий, и поиск по нему отдал бы
  // всем бандитам первого — с одним счётчиком защит и Энергии на всех
  const exact = combat.combatants.find(c => c.actor === actor);
  if (exact || actor.isToken) return exact ?? null;
  return combat.combatants.find(c => c.actorId === actor.id) ?? null;
}

/**
 * Отметить смерть: статус и поверженный участник боя. Живёт здесь, а не в saves.mjs: её зовут урон (damage.mjs) и
 * бессмертие (immortality.mjs), а saves.mjs сам зависит от immortality.mjs — отсюда был цикл импорта.
 */
export async function markDead(actor) {
  await actor.toggleStatusEffect("dead", { active: true, overlay: true });
  if (actor.statuses.has("dying")) await actor.toggleStatusEffect("dying", { active: false });
  await Promise.all(game.combats.map(combat => {
    const ids = combat.combatants.filter(c => c.actor === actor && !c.defeated).map(c => ({ _id: c.id, defeated: true }));
    return ids.length ? combat.updateEmbeddedDocuments("Combatant", ids) : null;
  }));
}

/** Выполнить действие от имени ведущего (сразу, если пользователь — ГМ). */
export async function asGM(action, data) {
  const handler = HANDLERS[action];
  if (!handler) throw new Error(`vedmak | неизвестное действие ГМ: ${action}`);
  if (game.user.isGM) return handler(data, game.user.id);
  if (!game.users.activeGM) {
    ui.notifications.warn("Для этого действия нужен ведущий в игре.");
    return null;
  }
  game.socket.emit(SOCKET, { action, data });
  return null;
}

export function registerGMHandler(action, fn) {
  HANDLERS[action] = fn;
}

/** Разослать всем клиентам (обработчик — registerBroadcast; отправителю не приходит). */
export function broadcast(action, data) {
  game.socket.emit(SOCKET, { action, data, all: true });
}

export function registerBroadcast(action, fn) {
  BROADCASTS[action] = fn;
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

export function initSocket() {
  // Отправителя подставляет сервер Foundry вторым аргументом. Своё поле userId в теле запроса клиент может
  // подделать из консоли — и выдать себя за ведущего, обойдя проверки владения у обработчиков
  game.socket.on(SOCKET, async ({ action, data, all }, userId) => {
    // Рассылка: каждому клиенту (отправителю Foundry её не возвращает)
    if (all) {
      try { await BROADCASTS[action]?.(data, userId); } catch (err) { console.error(`vedmak | ошибка рассылки ${action}`, err); }
      return;
    }
    if (!game.users.activeGM?.isSelf) return;
    try {
      await HANDLERS[action]?.(data, userId);
    } catch (err) {
      console.error(`vedmak | ошибка действия ${action}`, err);
    }
  });
}

/**
 * Видимость карточки без окна (Shift): режим чата пользователя. v14 применяет режим, только если его передали
 * явно, — без этого карточка уходила всем, даже если в чате выбрано «Ведущему».
 */
export function defaultMessageMode() {
  return safeMessageMode(game.settings.get("core", "messageMode"));
}

/**
 * Режим карточки системы: «ic» (в роли) превращает карточку в речевой пузырь персонажа — для боевых карточек он не
 * годится, поэтому он идёт как «всем». Пустой режим тоже «всем».
 */
export function safeMessageMode(mode) {
  return !mode || mode === "ic" ? "public" : mode;
}

/**
 * Режим карточки, которую клиент ведущего создаёт за другого (защита НИП, урон за игрока, начало хода игрока).
 * Режим чата самого ведущего тут нельзя брать: поставив «Ведущему», он спрятал бы карточку от игроков, которым она
 * нужна. Для карточки по чужой атаке — режим, выбранный в атаке (если атакует НИП ведущего), иначе всем.
 * @param {Actor|null} owner — чья это карточка по смыслу (атакующий или тот, чей ход)
 * @param {string} [stored] — режим исходной карточки
 */
export function proxyMessageMode(owner, stored) {
  if (owner?.hasPlayerOwner) return "public";
  return safeMessageMode(stored);
}

/**
 * Штраф ран руки к действиям этой рукой (−2 вывих, −3 перелом; стр. 158–160). В какой руке оружие,
 * система не знает — берём худшую руку и показываем отдельной строкой, чтобы Мастер видел и мог поправить.
 */
export function armWoundParts(actor) {
  const d = actor?.system?.derived;
  return d?.armMod ? [{ label: `Ранение руки${d.armLabel ? ` (${d.armLabel})` : ""}`, value: d.armMod }] : [];
}

/* -------------------------------------------------------------------------- */
/*  Один бросок на карточку: защита на цель, урон на защиту                   */
/* -------------------------------------------------------------------------- */

/** Ключ цели во флагах: точки UUID превратили бы его во вложенный путь. */
export function doneKey(uuid) {
  return String(uuid ?? "").replaceAll(".", "_");
}

/**
 * Отметить на карточке-источнике, что по ней уже бросили: атака → защита цели, защита → урон.
 * Отметка нужна, чтобы при перерисовке погасить кнопки. Карточку-источник часто создал другой игрок,
 * поэтому чужую карточку отмечает ведущий; без ведущего отметки нет, но повтор всё равно ловит поиск по чату.
 */
export async function markDone(source, result) {
  if (!source || !result) return;
  if (source.isOwner) return applyDoneMark(source, result);
  if (game.users.activeGM) return asGM("markDone", { messageId: source.id, resultId: result.id });
}

async function applyDoneMark(source, result) {
  const def = result.flags.vedmak?.defense;
  const dmg = result.flags.vedmak?.damage;
  const duel = result.flags.vedmak?.verbal;
  if (def?.attackMessageId === source.id || (def && source.flags.vedmak?.defensePrompt?.attackMessageId === def.attackMessageId)) {
    await source.update({ [`flags.vedmak.defended.${doneKey(def.defender.tokenUuid ?? def.defender.actorUuid)}`]: result.id });
  } else if (dmg?.defenseMessageId === source.id) {
    await source.update({ "flags.vedmak.damaged": result.id });
  } else if (duel?.kind === "outcome" && duel.attackMessageId === source.id) {
    // Словесная дуэль: исход — это «защита» цели от карточки атаки
    await source.update({ [`flags.vedmak.defended.${doneKey(duel.defender.tokenUuid ?? duel.defender.actorUuid)}`]: result.id });
  }
}

/** Карточка-источник результата (атака для защиты, защита для урона, атака дуэли для исхода) или null. */
export function sourceOfResult(result) {
  const f = result?.flags?.vedmak;
  const id = f?.defense?.attackMessageId ?? f?.damage?.defenseMessageId
    ?? (f?.verbal?.kind === "outcome" ? f.verbal.attackMessageId : null);
  return id ? game.messages.get(id) ?? null : null;
}

registerGMHandler("markDone", async ({ messageId, resultId }, userId) => {
  const source = game.messages.get(messageId);
  const result = game.messages.get(resultId);
  if (!source || !result) return;
  // Отмечать можно только своей карточкой-итогом и только её источник (что именно — читаем из самой карточки)
  if (result.author?.id !== userId && !game.users.get(userId)?.isGM) return;
  await applyDoneMark(source, result);
});

/**
 * Повтор броска, который уже сделан: игроку — отказ, ведущему — подтверждение
 * (у Мастера всегда есть ручная правка: перебросить после ошибки или спорного случая).
 * @param {string} what — «Защита Геральта уже брошена.»
 * @param {string} [question] — вопрос ведущему; по умолчанию — о повторном броске
 */
export async function allowRepeat(what, question) {
  if (!game.user.isGM) {
    ui.notifications.warn(`${what} ${question ? "Повторить может ведущий." : "Перебросить может ведущий."}`);
    return false;
  }
  const ask = question ? foundry.utils.escapeHTML(question)
    : "Бросить ещё раз? Прежняя карточка останется в чате — лишнюю удалите сами.";
  return !!(await foundry.applications.api.DialogV2.confirm({
    window: { title: question ? "Повторное применение" : "Повторный бросок" },
    content: `<p>${foundry.utils.escapeHTML(what)}</p><p>${ask}</p>`,
    rejectClose: false
  }));
}

/** Создать карточку боя из шаблона. */
export async function postCard({ template, data, actor, flags, rolls, messageMode, speaker }) {
  const content = await renderTemplate(template, data);
  // Пустой режим v14 не применяет вовсе (карточка уходит всем), «ic» — только защита от пузыря речи
  if (messageMode === "ic") messageMode = "public";
  return ChatMessage.create({
    speaker: speaker ?? ChatMessage.getSpeaker({ actor }),
    content,
    rolls,
    flags: { vedmak: flags ?? {} }
  }, { messageMode });
}

/** Бросок формулы; пустая или ошибочная формула → 0. */
export async function rollFormula(formula, data = {}) {
  const f = String(formula ?? "").trim();
  if (!f) return { roll: null, total: 0 };
  try {
    const roll = await new Roll(f, data).evaluate();
    return { roll, total: roll.total };
  } catch (err) {
    ui.notifications.warn(`Не удалось бросить «${f}»: ${err.message}`);
    return { roll: null, total: 0 };
  }
}
