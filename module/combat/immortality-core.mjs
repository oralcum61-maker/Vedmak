// Лёгкое ядро бессмертия (PLAN 4.219): синхронные предикаты и ленивые хуки/кнопки чата.
// Тяжёлый модуль immortality.mjs (~23 КБ) подгружается только когда в мире реально есть бессмертный
// (Высший вампир / чудовище с «Бессмертием») или флаг revival.

import { VAMPIRE_RACE } from "../config/lifepath-const.mjs";
import { monsterTraits } from "./monster-traits.mjs";
import { registerLazyChatAction } from "../core/chat-actions.mjs";

const SYS = "vedmak";

/** Высший вампир-персонаж: раса с ключом highVampire. */
export const isImmortalPC = actor => actor?.type === "character"
  && actor.items.some(i => i.type === "race" && i.system.key === VAMPIRE_RACE);

/** Чудовище с «Бессмертием», которое лечит ранения (высший вампир, рыцарь смерти). */
export const isImmortalMonster = actor => actor?.type === "monster" && !!monsterTraits(actor).regen?.crits;

/** Сколько ступеней «Регенерации критических ранений» пробуждено (0–4). */
export function regenStages(actor) {
  const race = actor.items.find(i => i.type === "race" && i.system.key === VAMPIRE_RACE);
  return (race?.system.powers ?? []).find(p => p.key === "critHealing")?.value ?? 0;
}

/** Кто лечит ранения регенерацией: "pc" (пробуждена хоть одна ступень), "monster" или null. */
export function critRegenKind(actor) {
  if (isImmortalMonster(actor)) return "monster";
  if (!isImmortalPC(actor)) return null;
  return regenStages(actor) > 0 ? "pc" : null;
}

/** Граница бессмертия персонажа: ПЗ не ниже −максимума. */
export const immortalFloor = actor => -(actor.system.hp?.max ?? 0);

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

let immortalityLoaded = false;
let immortalityPromise = null;
const loadImmortality = () => (immortalityPromise ??= import("./immortality.mjs").then(m => {
  immortalityLoaded = true;
  m.registerImmortality();
  return m;
}));

/** Раунд регенерации ранений в начале хода: пропускает загрузку immortality.mjs для обычных бойцов. */
export function critRegenStartOfTurnLazy(actor) {
  if (!actor || !critRegenKind(actor) || actor.statuses?.has("dead")) return Promise.resolve([]);
  return loadImmortality().then(m => m.critRegenStartOfTurn(actor));
}

/** Ленивая регистрация хуков и кнопок чата бессмертия (0 КБ immortality.mjs в стартовом бандле). */
export function registerImmortalityLazy() {
  const gmHere = () => !!game.users.activeGM?.isSelf;
  for (const act of ["immortalRevive", "immortalCancel", "immortalBlood", "immortalCorpse", "immortalWait"]) {
    registerLazyChatAction(act, loadImmortality);
  }

  Hooks.once("ready", () => {
    if (immortalityLoaded) return;
    const hasRevival = (game.actors ?? []).some(a => a.flags?.[SYS]?.revival)
      || (game.scenes ?? []).some(s => (s.tokens ?? []).some(t => !t.actorLink && t.actor?.flags?.[SYS]?.revival));
    if (hasRevival) loadImmortality().catch(err => console.error("vedmak | бессмертие", err));
  });

  Hooks.on("createActiveEffect", effect => {
    if (immortalityLoaded) return;
    const actor = effect.parent;
    if (!gmHere() || actor?.documentName !== "Actor" || !effect.statuses?.has?.("dead")) return;
    if (isImmortalMonster(actor) && !actor.getFlag(SYS, "revival")) {
      loadImmortality().then(m => m.handleImmortalDeadEffect(effect)).catch(err => console.error("vedmak | бессмертие", err));
    }
  });

  Hooks.on("updateActor", (actor, changes, options) => {
    if (immortalityLoaded) return;
    if (changes?.flags?.[SYS]?.revival !== undefined) {
      loadImmortality().catch(err => console.error("vedmak | бессмертие", err));
      return;
    }
    if (options?.vedmakUndoDamage) return;
    if (!gmHere() || foundry.utils.getProperty(changes, "system.hp.value") === undefined || !isImmortalPC(actor)) return;
    loadImmortality().then(m => m.handleImmortalActorUpdate(actor, changes, options)).catch(err => console.error("vedmak | бессмертие", err));
  });

  Hooks.on("createItem", item => {
    if (immortalityLoaded) return;
    const actor = item.parent;
    if (!gmHere() || item.type !== "critWound" || !actor || !critRegenKind(actor)) return;
    loadImmortality().then(m => m.handleImmortalCritCreated(item)).catch(err => console.error("vedmak | регенерация", err));
  });

  Hooks.on("deleteCombat", combat => {
    if (immortalityLoaded || !gmHere()) return;
    if (combat.combatants.some(cb => cb.actor && critRegenKind(cb.actor) && !cb.actor.statuses.has("dead"))) {
      loadImmortality().then(m => m.handleImmortalCombatEnd(combat)).catch(err => console.error("vedmak | регенерация", err));
    }
  });
}
