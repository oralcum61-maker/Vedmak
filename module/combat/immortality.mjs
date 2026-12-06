// Бессмертие и регенерация критических ранений (PLAN 4.219, homebrew v3 — PLAN 4.269).
//
// Высший вампир-персонаж (раса «Высший вампир», черта «Бессмертие»): уходит в минус по ПЗ до своего максимума —
// без сознания, испытаний против смерти нет; урон за −максимум ПЗ — «окончательная смерть» (вампир вернётся, но за
// пределами кампании). Упал до 0 и ниже — карточка с путями возвращения: свои ОК (1 ОК = 1 ПЗ), кровь свежего
// мертвеца (2d10 ПЗ) или время (2 дня за каждое ПЗ до 1). Цена каждого возвращения: +2 пункта Шкалы Зверя; в бою —
// −3 ко всем действиям до конца сцены; восстановление временем — ОК до 0.
// «Регенерация критических ранений»: пробуждается ступенями (лёгкое, среднее, тяжёлое, смертельное); лечит ранение
// своей степени или легче, каждое применение — 10/20/30/40 ОК; ранение сразу стабилизировано и исцеляется за 1–4
// раунда; вне боя — сразу, если хватает ОК.
//
// Чудовище со способностью «Бессмертие» (высший вампир, рыцарь смерти): в начале хода, кроме ПЗ (monster-traits),
// лечит одно ранение за раз с лёгких — 1 / 2 / 4 / 6 раундов, после первого раунда стабилизировано. Убит — вернётся
// через столько недель, сколько отрицательных ПЗ было в момент смерти (если убил не высший вампир — ведущий отменяет
// кнопкой); срок — по времени мира, ведущему приходит карточка с кнопкой «Вернуть к жизни».

import { VAMPIRE_RACE } from "../config/lifepath-const.mjs";
import { monsterTraits } from "./monster-traits.mjs";
import { registerChatAction } from "./chat-actions.mjs";
import { getCombatHook } from "./combat-hooks.mjs";
import { markDead } from "./common.mjs";
import { esc } from "../util.mjs";

const SYS = "vedmak";
const WEEK = 7 * 86400;
const ORDER = ["simple", "complex", "difficult", "deadly"];
/** Раундов на ранение: персонаж (1–4 по тяжести) и чудовище («Бессмертие»: 1 / 2 / 4 / 6). */
const ROUNDS = { pc: { simple: 1, complex: 2, difficult: 3, deadly: 4 }, monster: { simple: 1, complex: 2, difficult: 4, deadly: 6 } };

/** Высший вампир-персонаж: раса с ключом highVampire. */
export const isImmortalPC = actor => actor?.type === "character"
  && actor.items.some(i => i.type === "race" && i.system.key === VAMPIRE_RACE);

/** Чудовище с «Бессмертием», которое лечит ранения (высший вампир, рыцарь смерти). */
export const isImmortalMonster = actor => actor?.type === "monster" && !!monsterTraits(actor).regen?.crits;

/** Сколько ступеней «Регенерации критических ранений» пробуждено (0–4). */
function regenStages(actor) {
  const race = actor.items.find(i => i.type === "race" && i.system.key === VAMPIRE_RACE);
  return (race?.system.powers ?? []).find(p => p.key === "critHealing")?.value ?? 0;
}
/** Цена применения регенерации по степени ранения, ОК. */
const REGEN_COST = { simple: 10, complex: 20, difficult: 30, deadly: 40 };

/** Кто лечит ранения регенерацией: "pc" (пробуждена хоть одна ступень), "monster" или null. */
export function critRegenKind(actor) {
  if (isImmortalMonster(actor)) return "monster";
  if (!isImmortalPC(actor)) return null;
  return regenStages(actor) > 0 ? "pc" : null;
}

/** Граница бессмертия персонажа: ПЗ не ниже −максимума. */
export const immortalFloor = actor => -(actor.system.hp?.max ?? 0);

/* ---------------------------------------------------------------- Регенерация ранений */

/** Ранение, которое лечится сейчас: начатое — дальше, иначе самое лёгкое из невылеченных (персонажу — до своей ступени). */
function currentWound(actor, kind = "monster") {
  const max = kind === "pc" ? regenStages(actor) : 4;
  const wounds = actor.items.filter(i => i.type === "critWound" && i.system.state !== "treated" && ORDER.indexOf(i.system.level) < max);
  if (!wounds.length) return null;
  const started = wounds.find(i => i.getFlag(SYS, "regen"));
  if (started) return started;
  return wounds.sort((a, b) => ORDER.indexOf(a.system.level) - ORDER.indexOf(b.system.level))[0];
}

/**
 * Раунд регенерации ранений (начало хода): одно ранение продвигается на раунд; персонажу оно стабилизировано сразу,
 * чудовищу — после первого раунда; готовое — исцелено (удаляется). Строки для карточки хода.
 */
export function critRegenStartOfTurn(actor) {
  // По очереди для актёра: начало хода от боя и второй вызов в тот же миг иначе удаляли одно ранение дважды
  // («Item … does not exist»)
  const prev = regenQueue.get(actor.uuid) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(() => critRegenStep(actor));
  regenQueue.set(actor.uuid, next);
  next.finally(() => { if (regenQueue.get(actor.uuid) === next) regenQueue.delete(actor.uuid); }).catch(() => {});
  return next;
}
const regenQueue = new Map();
/** Отложенная регенерация вне боя: один таймер на актёра. */
const regenTimers = new Map();

async function critRegenStep(actor) {
  const kind = critRegenKind(actor);
  if (!kind || actor.statuses.has("dead")) return [];
  const wound = currentWound(actor, kind);
  if (!wound) return [];
  const need = ROUNDS[kind][wound.system.level] ?? 1;
  // Персонаж платит за применение при начале лечения ранения
  if (kind === "pc" && !wound.getFlag(SYS, "regen")) {
    const cost = REGEN_COST[wound.system.level] ?? 10;
    const blood = actor.system.blood?.value ?? 0;
    if (blood < cost) return [`Регенерация: на «${wound.name}» нужно ${cost} ОК, есть ${blood}.`];
    await actor.update({ "system.blood.value": blood - cost });
  }
  const done = (wound.getFlag(SYS, "regen")?.done ?? 0) + 1;
  const label = `${wound.name} (${wound.system.levelConfig?.label?.toLowerCase() ?? ""})`;
  if (!actor.items.has(wound.id)) return [];
  if (done >= need) {
    await wound.delete();
    return [`Регенерация: ${label} исцелено.`];
  }
  const wasFresh = wound.system.state === "fresh";
  const update = { [`flags.${SYS}.regen`]: { done } };
  if (wasFresh) update["system.state"] = "stabilized";
  await wound.update(update);
  return [`Регенерация: ${label} — ${done} из ${need} раундов${wasFresh ? ", стабилизировано" : ""}.`];
}

/** Вне боя время не важно: ранения исцеляются сразу (персонаж — своей ступени и пока хватает ОК). Строки — в карточку. */
async function regenAllWounds(actor, why) {
  const kind = critRegenKind(actor);
  let wounds = actor.items.filter(i => i.type === "critWound" && i.system.state !== "treated");
  if (!wounds.length) return;
  const lines = [];
  if (kind === "pc") {
    const max = regenStages(actor);
    let blood = actor.system.blood?.value ?? 0;
    const healed = [], left = [];
    for (const w of wounds.sort((a, b) => ORDER.indexOf(a.system.level) - ORDER.indexOf(b.system.level))) {
      const cost = REGEN_COST[w.system.level] ?? 10;
      if (ORDER.indexOf(w.system.level) >= max) left.push(`${w.name} — ступень не пробуждена`);
      else if (w.getFlag(SYS, "regen") || blood >= cost) { if (!w.getFlag(SYS, "regen")) blood -= cost; healed.push(w); }
      else left.push(`${w.name} — нужно ${cost} ОК`);
    }
    if (blood !== actor.system.blood?.value) await actor.update({ "system.blood.value": blood });
    wounds = healed;
    if (left.length) lines.push(`Не исцелено: ${left.join("; ")}.`);
  }
  if (wounds.length) {
    await actor.deleteEmbeddedDocuments("Item", wounds.map(w => w.id));
    lines.unshift(`${why}: исцелено ранений — ${wounds.length} (${wounds.map(w => w.name).join(", ")}).`);
  }
  if (lines.length) await note(actor, "Регенерация", lines);
}

/** Актёр сейчас в начатом бою. */
const inStartedCombat = actor => game.combats.some(c => c.started && c.combatants.some(cb => cb.actor === actor));

/* ---------------------------------------------------------------- Бессмертие персонажа */

/**
 * Урон по бессмертному вампиру-персонажу (зовёт applyDamageToActor): вместо испытания против смерти — строка; за
 * −максимум ПЗ — окончательная смерть (её ставит хук updateActor). Возвращает {finalDeath, lines}.
 */
export function immortalDamageNote(actor, hp) {
  const floor = immortalFloor(actor);
  if (hp < floor) return { finalDeath: true, lines: [`Урон за пределом бессмертия (ниже −${-floor} ПЗ) — окончательная смерть: вампир вернётся, но за пределами кампании.`] };
  if (hp < 0) return { finalDeath: false, lines: [`Бессмертие: при смерти, но не умирает — до −${-floor} ПЗ испытаний против смерти нет.`] };
  return { finalDeath: false, lines: [] };
}

/* ---------------------------------------------------------------- Возвращение чудовища */

/** Чудовище с «Бессмертием» убито: вернётся через столько недель, сколько отрицательных ПЗ. */
async function scheduleRevival(actor) {
  const neg = Math.max(1, -Math.min(0, actor.system.hp?.value ?? 0));
  const at = game.time.worldTime + neg * WEEK;
  await actor.setFlag(SYS, "revival", { at, weeks: neg });
  await note(actor, "Бессмертие", [`${actor.name} мёртв — но вернётся к жизни через ${neg} нед. (отрицательных ПЗ: ${neg}).`,
    "Если его убил другой высший вампир — смерть окончательная: отмените возвращение."],
  [{ action: "immortalCancel", label: "Убил высший вампир — окончательно" }, { action: "immortalRevive", label: "Вернуть сейчас" }]);
}

/** Вернуть к жизни: чудовище — все ПЗ, без смерти и ранений; вампир-персонаж после ожидания — 1 ПЗ. */
export async function revive(actor) {
  if (isImmortalPC(actor) && actor.getFlag(SYS, "revival")?.pc) {
    await actor.update({ "system.hp.value": 1 });
    return;
  }
  for (const s of ["dead", "dying", "unconscious"]) if (actor.statuses.has(s)) await actor.toggleStatusEffect(s, { active: false });
  const wounds = actor.items.filter(i => i.type === "critWound").map(i => i.id);
  if (wounds.length) await actor.deleteEmbeddedDocuments("Item", wounds);
  await actor.update({ "system.hp.value": actor.system.hp.max, [`flags.${SYS}.revival`]: _del });
  await note(actor, "Бессмертие", [`${actor.name} возвращается к жизни.`]);
}

/** Реестр UUID актёров с ожидающим флагом revival для O(1) раннего выхода в checkRevivals(). */
const pendingRevivals = new Set();
let revivalsHydrated = false;

function syncRevivalActor(actor) {
  if (!actor?.uuid) return;
  const r = actor.getFlag?.(SYS, "revival") ?? actor.flags?.[SYS]?.revival;
  if (r && !r.notified) pendingRevivals.add(actor.uuid);
  else pendingRevivals.delete(actor.uuid);
}

function hydrateRevivals() {
  pendingRevivals.clear();
  for (const a of game.actors ?? []) syncRevivalActor(a);
  for (const scene of game.scenes ?? []) {
    for (const t of scene.tokens ?? []) {
      if (!t.actorLink && t.actor) syncRevivalActor(t.actor);
    }
  }
  revivalsHydrated = true;
}

/** Время мира дошло до срока — ведущему карточка с кнопкой (учитываются и несвязанные жетоны сцен). */
async function checkRevivals() {
  if (!revivalsHydrated) hydrateRevivals();
  if (!pendingRevivals.size) return;
  for (const uuid of [...pendingRevivals]) {
    const actor = fromUuidSync(uuid) ?? await fromUuid(uuid).catch(() => null);
    if (!actor) { pendingRevivals.delete(uuid); continue; }
    const r = actor.getFlag(SYS, "revival");
    if (!r || r.notified) { pendingRevivals.delete(uuid); continue; }
    if (game.time.worldTime < r.at) continue;
    pendingRevivals.delete(uuid);
    await actor.setFlag(SYS, "revival", { ...r, notified: true });
    if (r.pc) await note(actor, "Бессмертие", [`Прошло ${r.days} дн.: тело ${actor.name} восстановилось.`],
      [{ action: "immortalRevive", label: "Поднять (1 ПЗ)" }], { owners: true });
    else await note(actor, "Бессмертие", [`Прошло ${r.weeks} нед.: ${actor.name} может вернуться к жизни.`],
      [{ action: "immortalRevive", label: "Вернуть к жизни" }]);
  }
}

/* ---------------------------------------------------------------- Возвращение персонажа */

/** Вампир упал до 0 ПЗ и ниже: без сознания, карточка с путями возвращения. */
async function fallDown(actor) {
  await actor.setFlag(SYS, "fallen", { combat: inStartedCombat(actor) });
  if (!actor.statuses.has("unconscious")) await actor.toggleStatusEffect("unconscious", { active: true });
  const hp = actor.system.hp.value;
  await note(actor, "Бессмертие", [
    `${actor.name} падает: ${hp} ПЗ. Он без сознания, но не умирает — испытаний против смерти нет. Предел — −${actor.system.hp.max} ПЗ.`,
    "Как вернуться: вложить свои ОК в начале своего хода (1 ОК = 1 ПЗ); союзник за минуту набирает кровь свежего мертвеца и поит — 2d10 ПЗ; или ждать — 2 дня за каждое ПЗ до 1. Союзник может отдать и свою кровь — ПЗ за ПЗ (вручную).",
    "Цена возвращения: +2 пункта Шкалы Зверя; вернулся в бою — −3 ко всем действиям до конца сцены; восстанавливался временем — ОК падают до 0."
  ], [{ action: "immortalBlood", label: "Вложить ОК" }, { action: "immortalCorpse", label: "Кровь мертвеца (2d10)" }, { action: "immortalWait", label: "Ждать (2 дня за ПЗ)" }],
  { owners: true });
}

/** Поднялся до 1 ПЗ и выше: цена возвращения. */
async function comeBack(actor, fallen) {
  const revival = actor.getFlag(SYS, "revival");
  const byTime = !!revival?.pc;
  await actor.unsetFlag(SYS, "fallen");
  if (revival?.pc) await actor.unsetFlag(SYS, "revival");
  if (actor.statuses.has("unconscious")) await actor.toggleStatusEffect("unconscious", { active: false });
  const update = { "system.beast.value": Math.min(10, (actor.system.beast?.value ?? 0) + 2) };
  if (byTime) update["system.blood.value"] = 0;
  await actor.update(update);
  const lines = [`${actor.name} поднимается. Цена возвращения: +2 пункта Шкалы Зверя (${update["system.beast.value"]}/10).`];
  if (inStartedCombat(actor)) {
    const sceneDebuff = getCombatHook("sceneDebuff");
    if (sceneDebuff) await sceneDebuff(actor, "Возвращение из небытия");
    lines.push("Вернулся в бою: −3 ко всем действиям до конца сцены.");
  }
  if (byTime) lines.push("Восстанавливался временем: ОК — 0.");
  lines.push("Все, кто видел, как он поднимается, знают, кто он.");
  await note(actor, "Бессмертие", lines, [], { owners: true });
}

/** Кнопка карточки — только владельцу актёра или ведущему. */
async function withOwner(button, fn) {
  const actor = await fromUuid(button.dataset.actor);
  if (!actor) return;
  if (!actor.isOwner) return ui.notifications.warn("Это может сделать владелец персонажа или ведущий.");
  if ((actor.system.hp?.value ?? 1) > 0) return ui.notifications.info(`${actor.name} уже на ногах.`);
  return fn(actor);
}

/** Вложить свои ОК: 1 ОК = 1 ПЗ, ровно столько, чтобы подняться до 1 ПЗ (или все, если не хватает). */
async function investBlood(actor) {
  const hp = actor.system.hp.value, blood = actor.system.blood?.value ?? 0;
  const use = Math.min(blood, 1 - hp);
  if (use <= 0) return ui.notifications.warn(`${actor.name}: Очков Крови нет.`);
  await actor.update({ "system.blood.value": blood - use, "system.hp.value": hp + use });
  if (hp + use < 1) await note(actor, "Бессмертие", [`Вложено ${use} ОК: ${hp + use} ПЗ — ещё не хватает до 1.`], [], { owners: true });
}

/** Кровь свежего мертвеца (умер не больше часа назад): 2d10 ПЗ; каждый труп — один раз. */
async function corpseBlood(actor) {
  const r = await new Roll("2d10").evaluate();
  await actor.update({ "system.hp.value": actor.system.hp.value + r.total });
  await r.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `${actor.name}: кровь мертвеца — +${r.total} ПЗ` });
}

/** Ждать: 2 дня за каждое ПЗ до 1 (с событием «Был убит» — день; ведущий может поправить срок). */
async function waitRevival(actor) {
  const days = 2 * (1 - actor.system.hp.value);
  await actor.setFlag(SYS, "revival", { at: game.time.worldTime + days * 86400, days, pc: true });
  await note(actor, "Бессмертие", [`${actor.name} восстанавливается сам: ${days} дн. (2 дня за каждое ПЗ до 1; с событием «Был убит» — вдвое быстрее).`,
    "Когда срок выйдет, придёт карточка с кнопкой. ОК при таком возвращении падают до 0."], [], { owners: true });
}

/* ---------------------------------------------------------------- Карточка */

/** Короткая карточка ведущему (и владельцам — owners): заголовок, строки, кнопки (data-vedmak). */
async function note(actor, title, lines, buttons = [], { owners = false } = {}) {
  const btn = buttons.map(b => `<button type="button" data-vedmak="${b.action}" data-actor="${esc(actor.uuid)}">${esc(b.label)}</button>`).join("");
  const whisper = game.users.filter(u => u.isGM || (owners && actor.testUserPermission(u, "OWNER"))).map(u => u.id);
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }), whisper,
    content: `<div class="vedmak-card immortal-card"><header class="card-head"><div class="card-ident"><span class="card-name">${esc(title)}</span>`
      + `<span class="card-sub">${esc(actor.name)}</span></div></header><div class="card-body">${lines.map(l => `<p class="note">${esc(l)}</p>`).join("")}`
      + `${btn ? `<div class="card-buttons">${btn}</div>` : ""}</div></div>`,
    flags: { vedmak: { immortal: true } }
  });
}

/* ---------------------------------------------------------------- Регистрация */

export function registerImmortality() {
  const gmHere = () => !!game.users.activeGM?.isSelf;
  registerChatAction("immortalRevive", async (message, button) => {
    const actor = await fromUuid(button.dataset.actor);
    // Вампира-персонажа после ожидания поднимает и владелец; чудовище — только ведущий
    const ownPc = actor?.isOwner && actor.getFlag(SYS, "revival")?.pc;
    if (!game.user.isGM && !ownPc) return ui.notifications.warn("Вернуть к жизни может ведущий.");
    if (actor) await revive(actor);
  });
  registerChatAction("immortalCancel", async (message, button) => {
    if (!game.user.isGM) return;
    const actor = await fromUuid(button.dataset.actor);
    if (!actor) return;
    await actor.unsetFlag(SYS, "revival");
    await note(actor, "Бессмертие", [`${actor.name} убит сородичем — смерть окончательная.`]);
  });

  // Смерть: у чудовища с «Бессмертием» — отсчёт до возвращения
  Hooks.on("createActiveEffect", effect => {
    const actor = effect.parent;
    if (!gmHere() || actor?.documentName !== "Actor" || !effect.statuses?.has?.("dead")) return;
    if (isImmortalMonster(actor) && !actor.getFlag(SYS, "revival")) scheduleRevival(actor).catch(err => console.error("vedmak | бессмертие", err));
  });

  if (game?.ready) hydrateRevivals();
  else Hooks.once("ready", hydrateRevivals);

  Hooks.on("createActor", actor => {
    if (revivalsHydrated) syncRevivalActor(actor);
  });
  Hooks.on("deleteActor", actor => {
    if (actor?.uuid) pendingRevivals.delete(actor.uuid);
  });
  Hooks.on("createToken", tokenDoc => {
    if (revivalsHydrated && !tokenDoc?.actorLink && tokenDoc?.actor) syncRevivalActor(tokenDoc.actor);
  });
  Hooks.on("deleteToken", tokenDoc => {
    if (!tokenDoc?.actorLink && tokenDoc?.actor?.uuid) pendingRevivals.delete(tokenDoc.actor.uuid);
  });

  // Персонаж-вампир: за −максимум ПЗ — окончательная смерть; упал до 0 — пути возвращения; поднялся — цена возвращения
  Hooks.on("updateActor", (actor, changes) => {
    if (revivalsHydrated && changes?.flags?.[SYS]) syncRevivalActor(actor);
    if (!gmHere() || foundry.utils.getProperty(changes, "system.hp.value") === undefined || !isImmortalPC(actor)) return;
    const hp = actor.system.hp.value;
    if (hp < immortalFloor(actor) && !actor.statuses.has("dead")) {
      markDead(actor)
        .then(() => note(actor, "Бессмертие", [`ПЗ ${hp} — ниже −${actor.system.hp.max}: окончательная смерть, вампир вернётся за пределами кампании.`]))
        .catch(err => console.error("vedmak | бессмертие", err));
      return;
    }
    const fallen = actor.getFlag(SYS, "fallen");
    if (hp <= 0 && !fallen) fallDown(actor).catch(err => console.error("vedmak | бессмертие", err));
    else if (hp >= 1 && fallen) comeBack(actor, fallen).catch(err => console.error("vedmak | бессмертие", err));
  });
  registerChatAction("immortalBlood", (m, b) => withOwner(b, investBlood));
  registerChatAction("immortalCorpse", (m, b) => withOwner(b, corpseBlood));
  registerChatAction("immortalWait", (m, b) => withOwner(b, waitRevival));

  // Вне боя ранение регенерирующего исцеляется сразу; бой закончился — исцеляются оставшиеся
  Hooks.on("createItem", item => {
    const actor = item.parent;
    if (!gmHere() || item.type !== "critWound" || !actor || !critRegenKind(actor) || inStartedCombat(actor)) return;
    // Несколько ранений подряд — один вызов на актёра: иначе вызовы удаляли одно ранение дважды
    clearTimeout(regenTimers.get(actor.uuid));
    regenTimers.set(actor.uuid, setTimeout(() => {
      regenTimers.delete(actor.uuid);
      regenAllWounds(actor, "Регенерация вне боя").catch(err => console.error("vedmak | регенерация", err));
    }, 300));
  });
  Hooks.on("deleteCombat", combat => {
    if (!gmHere()) return;
    for (const cb of combat.combatants) {
      const actor = cb.actor;
      if (actor && critRegenKind(actor) && !actor.statuses.has("dead")) regenAllWounds(actor, "Бой окончен").catch(err => console.error("vedmak | регенерация", err));
    }
  });

  // Возвращение по времени мира
  Hooks.on("updateWorldTime", () => { if (gmHere()) checkRevivals().catch(err => console.error("vedmak | бессмертие", err)); });
}

