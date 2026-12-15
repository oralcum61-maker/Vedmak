// Общие помощники боевых карточек: поиск документов, цели, сокет ведущего, отметки «уже брошено».

import { weaponMount } from "./prosthetics.mjs";
import {
  resolveActor, doneKey, userOwnsAny, asGM, registerGMHandler, broadcast, registerBroadcast, initSocket, notifyUser, findRecentMessage
} from "../core/sockets.mjs";
import { postCard, postTemplateCard } from "../core/cards.mjs";
import { tokenDistance3D } from "../core/levels.mjs";

export { resolveActor, doneKey, userOwnsAny, asGM, registerGMHandler, broadcast, registerBroadcast, initSocket, notifyUser, postCard, postTemplateCard };

/**
 * Имя актёра с учётом анти-спойлерной маскировки (`flags.vedmak.hiddenName`, PLAN 4.363):
 * если ведущий скрыл истинное имя твари/НИП, игроки видят только псевдоним, а ведущий — «Псевдоним (Имя)».
 */
export function displayActorName(actor, { forGM = Boolean(game.user?.isGM), token = null } = {}) {
  const real = token?.name || actor?.name || "";
  const alias = String(actor?.getFlag?.("vedmak", "hiddenName") || token?.getFlag?.("vedmak", "hiddenName") || "").trim();
  if (!alias) return real;
  return forGM ? `${alias} (${real})` : alias;
}

/** Переключить или задать скрытый псевдоним врага (только ведущий). Пустая строка снимает маскировку. */
export async function toggleActorHiddenName(actor, alias = null) {
  if (!game.user?.isGM || !actor) return "";
  const current = String(actor.getFlag("vedmak", "hiddenName") ?? "").trim();
  let next;
  if (alias !== null) {
    next = String(alias).trim();
  } else if (current) {
    next = "";
  } else {
    next = actor.system?.isHumanoid ? "Незнакомец" : "Неизвестная тварь";
  }
  if (next) await actor.setFlag("vedmak", "hiddenName", next);
  else await actor.unsetFlag("vedmak", "hiddenName");
  return next;
}

/** Сведения о цели для флагов сообщения. */
export function targetInfo(token) {
  const doc = token.document ?? token;
  const actor = doc.actor;
  const masked = String(actor?.getFlag?.("vedmak", "hiddenName") || doc.getFlag?.("vedmak", "hiddenName") || "").trim();
  return {
    tokenUuid: doc.uuid,
    actorUuid: actor?.uuid ?? null,
    name: masked || doc.name,
    img: doc.texture?.src ?? actor?.img
  };
}

export function currentTargets() {
  return [...game.user.targets].map(targetInfo);
}

/** Токен-документ актора на текущей сцене (на любом этаже, даже не открытом сейчас). */
export function actorTokenDoc(actor, scene = canvas?.scene) {
  if (actor?.token) return actor.token;
  if (scene?.tokens) {
    const exact = scene.tokens.find(t => t.actor === actor);
    if (exact) return exact;
    const byId = scene.tokens.find(t => t.actorId === actor?.id && t.actorLink);
    if (byId) return byId;
  }
  return actor?.getActiveTokens?.(false, true)?.[0] ?? null;
}

/** Токен актора на текущей сцене (для расстояния и речи). */
export function actorToken(actor) {
  if (actor?.token) return actor.token.object ?? null;
  return actor?.getActiveTokens?.()[0] ?? null;
}

/** Расстояние между токенами в единицах сцены с учётом высоты (3D) или null. */
export function tokenDistance(a, b) {
  return tokenDistance3D(a, b);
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
  const swPrefix = `${source.id}:sw:`;
  const swDefRow = typeof def?.attackMessageId === "string" && def.attackMessageId.startsWith(swPrefix)
    ? Number(def.attackMessageId.slice(swPrefix.length))
    : NaN;
  if (Number.isInteger(swDefRow)) {
    await source.update({ [`flags.vedmak.swarmDefended.${swDefRow}`]: result.id });
  } else if (def?.attackMessageId === source.id || (def && source.flags.vedmak?.defensePrompt?.attackMessageId === def.attackMessageId)) {
    await source.update({ [`flags.vedmak.defended.${doneKey(def.defender.tokenUuid ?? def.defender.actorUuid)}`]: result.id });
  } else if (dmg?.swarmMessageId === source.id && Number.isInteger(dmg.swarmRow)) {
    await source.update({ [`flags.vedmak.swarmDamaged.${dmg.swarmRow}`]: result.id });
  } else if (dmg?.defenseMessageId === source.id) {
    await source.update({ "flags.vedmak.damaged": result.id });
  } else if (duel?.kind === "outcome" && duel.attackMessageId === source.id) {
    // Словесная дуэль: исход — это «защита» цели от карточки атаки
    await source.update({ [`flags.vedmak.defended.${doneKey(duel.defender.tokenUuid ?? duel.defender.actorUuid)}`]: result.id });
  }
}

/** Карточка-источник результата (атака для защиты, защита для урона, залп для защиты/урона, атака дуэли для исхода) или null. */
export function sourceOfResult(result) {
  const f = result?.flags?.vedmak;
  const rawId = f?.defense?.attackMessageId ?? f?.damage?.defenseMessageId ?? f?.damage?.swarmMessageId
    ?? (f?.verbal?.kind === "outcome" ? f.verbal.attackMessageId : null);
  const id = typeof rawId === "string" && rawId.includes(":sw:") ? rawId.split(":sw:")[0] : rawId;
  return id ? game.messages.get(id) ?? null : null;
}

registerGMHandler("markDone", async ({ messageId, resultId }, userId) => {
  const source = game.messages.get(messageId)
    ?? await findRecentMessage(m => m.id === messageId, { tries: 4, delayMs: 80 });
  const result = game.messages.get(resultId)
    ?? await findRecentMessage(m => m.id === resultId, { tries: 4, delayMs: 80 });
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
    classes: ["vedmak", "vedmak-dialog"],
    window: { title: question ? "Повторное применение" : "Повторный бросок" },
    content: `<p>${foundry.utils.escapeHTML(what)}</p><p>${ask}</p>`,
    rejectClose: false
  }));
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
