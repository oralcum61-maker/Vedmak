// Слой 1 (ядро инфраструктуры): единый менеджер жизненного цикла ActiveEffect.
// Объединяет формулы безопасного отката ПЗ/Вын (порог ≥ 1 ПЗ для живого персонажа),
// пакетное снятие эффектов с бонусами к максимуму, включение/выключение и проверку сроков.

import { inCombat } from "../util.mjs";

/** Начало срока «сейчас», вне боя (время мира). */
export const startNow = () => ({
  time: game.time.worldTime, combat: null, combatant: null, initiative: null, round: null, turn: null
});

/**
 * Срок во времени вышел. v14 ставит `duration.expired` только после начала хода (и после хуков системы),
 * поэтому остаток пересчитывается здесь же — иначе регенерация успевает сработать лишний раз.
 */
export function timeIsUp(effect) {
  if (effect.duration?.expired) return true;
  if (!effect.isTemporary) return false;
  return effect.updateDuration().remaining <= 0;
}

/** Сколько ПЗ изменения прибавляют к максимуму (`system.fx.hp`, «прибавить»). */
export function hpBonusOf(changes) {
  return (changes ?? []).filter(c => c.key === "system.fx.hp" && (c.type ?? "add") === "add")
    .reduce((sum, c) => sum + (Number(c.value) || 0), 0);
}

/** Сколько Вын изменения прибавляют к максимуму (`system.fx.sta`, «прибавить»). */
export function staBonusOf(changes) {
  return (changes ?? []).filter(c => c.key === "system.fx.sta" && (c.type ?? "add") === "add")
    .reduce((sum, c) => sum + (Number(c.value) || 0), 0);
}

/**
 * Безопасный откат текущих ПЗ после окончания бонуса к максимуму.
 * Живой персонаж (ПЗ > 0) не падает ниже 1 ПЗ только из-за снятия временного баффа ПЗ,
 * а запас сверх максимума, бывший до наложения (`base`), не сгорает.
 */
export function hpAfterBonus(hp, max, bonus, base = null) {
  let next = Number.isFinite(base)
    ? Math.min(hp - Math.min(bonus, Math.max(0, hp - base)), Math.max(max, base))
    : Math.min(hp, Math.max(max, hp - bonus));
  if (hp > 0 && max > 0 && next < 1) next = 1;
  return next;
}

/** Алиас для обратной совместимости (timed.mjs). */
export const safeHpAfterBonus = hpAfterBonus;

/** Откат текущей Вын после окончания бонуса к максимуму. */
export function staAfterBonus(sta, max, bonus, base = null) {
  return Number.isFinite(base)
    ? Math.min(sta - Math.min(bonus, Math.max(0, sta - base)), Math.max(max, base))
    : Math.min(sta, Math.max(max, sta - bonus));
}

/** Значение при наложении для нескольких снимаемых эффектов: самое раннее; null, если хоть у одного не записано. */
export function resourceBaseOf(effects, bonusKey, baseKey) {
  const bases = effects.filter(e => (e.flags?.vedmak?.[bonusKey] ?? 0) > 0).map(e => e.flags.vedmak[baseKey]);
  return bases.length && bases.every(Number.isFinite) ? Math.min(...bases) : null;
}

export const hpBaseOf = effects => resourceBaseOf(effects, "hpBonus", "hpBase");
export const staBaseOf = effects => resourceBaseOf(effects, "staBonus", "staBase");

/** Безопасно откатить текущие ПЗ и Вын актёра после снятия/отключения эффекта с бонусом к максимуму. */
export async function clampActorResources(actor, { hpBonus = 0, hpBase = null, staBonus = 0, staBase = null } = {}) {
  const update = {};
  if (hpBonus > 0 && actor?.system?.hp) {
    const { value, max } = actor.system.hp;
    const hp = hpAfterBonus(value, max, hpBonus, hpBase);
    if (hp !== value) update["system.hp.value"] = hp;
  }
  if (staBonus > 0 && actor?.system?.sta) {
    const { value, max } = actor.system.sta;
    const sta = staAfterBonus(value, max, staBonus, staBase);
    if (sta !== value) update["system.sta.value"] = sta;
  }
  if (Object.keys(update).length) await actor.update(update, { vedmakNoSirenHeal: true }); // аудит R3 (MECH-8)
}

/** Обратно совместимая обёртка (buffs.mjs): урезать текущие ПЗ и опционально Вын. */
export function clampHpNow(actor, bonus, base = null, { staBonus = 0, staBase = null } = {}) {
  return clampActorResources(actor, { hpBonus: bonus, hpBase: base, staBonus, staBase });
}

/**
 * Снять эффекты и безопасно откатить ПЗ/Вын (живой с ПЗ > 0 не падает ниже 1).
 * Хук удаления такое снятие пропускает (`vedmakHpHandled`), поэтому правка идёт ровно один раз.
 */
export async function deleteEffectsSafe(actor, ids, options = {}) {
  const list = ids.filter(id => actor.effects.has(id));
  if (!list.length) return;
  const effs = list.map(id => actor.effects.get(id));
  const hpBonus = effs.reduce((sum, e) => sum + (e.flags?.vedmak?.hpBonus ?? 0), 0);
  const hpBase = hpBaseOf(effs);
  const staBonus = effs.reduce((sum, e) => sum + (e.flags?.vedmak?.staBonus ?? 0), 0);
  const staBase = staBaseOf(effs);
  await actor.deleteEmbeddedDocuments("ActiveEffect", list, { ...options, vedmakHpHandled: true });
  if (hpBonus > 0 || staBonus > 0) await clampActorResources(actor, { hpBonus, hpBase, staBonus, staBase });
}

/** Алиас для обратной совместимости (buffs.mjs). */
export const deleteEffectsClamped = deleteEffectsSafe;

/** Снятые эффекты с бонусом к ПЗ/Вын, по акторам: несколько в одном удалении — одна правка. */
const endedResourceBonus = new Map();

/** Урезание ПЗ/Вын для ручного удаления (хук): после всех хуков этого удаления, без ожидания. */
export function clampHpLater(actor, effect) {
  const queued = endedResourceBonus.has(actor);
  if (!queued) endedResourceBonus.set(actor, []);
  endedResourceBonus.get(actor).push(effect);
  if (queued) return;
  queueMicrotask(() => {
    const ended = endedResourceBonus.get(actor);
    endedResourceBonus.delete(actor);
    const hpBonus = ended.reduce((sum, e) => sum + (e.flags?.vedmak?.hpBonus ?? 0), 0);
    const staBonus = ended.reduce((sum, e) => sum + (e.flags?.vedmak?.staBonus ?? 0), 0);
    clampActorResources(actor, { hpBonus, hpBase: hpBaseOf(ended), staBonus, staBase: staBaseOf(ended) })
      .catch(err => console.error("vedmak | ПЗ/Вын после эффекта", err));
  });
}

/** Эффекты, у которых сейчас пересчитывается отключение/включение бонуса к ПЗ/Вын (защита от повторов). */
const togglingResourceBonus = new Set();

/** Скрыть бонус в hpBonusOff/staBonusOff и откатить ПЗ/Вын при выключении или истечении эффекта в бою. */
export async function deactivateResourceBonus(effect, actor) {
  const f = effect.flags?.vedmak ?? {};
  const hpBonus = f.hpBonus ?? 0;
  const staBonus = f.staBonus ?? 0;
  if (hpBonus <= 0 && staBonus <= 0) return;
  if (togglingResourceBonus.has(effect.uuid)) return;
  togglingResourceBonus.add(effect.uuid);
  try {
    const hpBase = Number.isFinite(f.hpBase) ? f.hpBase : null;
    const staBase = Number.isFinite(f.staBase) ? f.staBase : null;
    const effUpd = {};
    if (hpBonus > 0) Object.assign(effUpd, { "flags.vedmak.hpBonusOff": hpBonus, "flags.vedmak.hpBonus": 0 });
    if (staBonus > 0) Object.assign(effUpd, { "flags.vedmak.staBonusOff": staBonus, "flags.vedmak.staBonus": 0 });
    await effect.update(effUpd, { vedmakHpHandled: true });
    await clampActorResources(actor, { hpBonus, hpBase, staBonus, staBase });
  } finally {
    togglingResourceBonus.delete(effect.uuid);
  }
}

/** Вернуть бонус из hpBonusOff/staBonusOff и поднять текущие ПЗ/Вын при повторном включении эффекта. */
export async function reactivateResourceBonus(effect, actor) {
  if (!effect.active) return;
  const f = effect.flags?.vedmak ?? {};
  const hpOff = f.hpBonusOff ?? 0;
  const staOff = f.staBonusOff ?? 0;
  if (hpOff <= 0 && staOff <= 0) return;
  if (togglingResourceBonus.has(effect.uuid)) return;
  togglingResourceBonus.add(effect.uuid);
  try {
    const hpNow = actor.system.hp?.value ?? 0;
    const staNow = actor.system.sta?.value ?? 0;
    const effUpd = {};
    const actorUpd = {};
    if (hpOff > 0 && actor.system.hp) {
      Object.assign(effUpd, { "flags.vedmak.hpBonus": hpOff, "flags.vedmak.hpBonusOff": 0, "flags.vedmak.hpBase": hpNow });
      const nextHp = Math.min(actor.system.hp.max, hpNow + hpOff);
      if (nextHp > hpNow) actorUpd["system.hp.value"] = nextHp;
    }
    if (staOff > 0 && actor.system.sta) {
      Object.assign(effUpd, { "flags.vedmak.staBonus": staOff, "flags.vedmak.staBonusOff": 0, "flags.vedmak.staBase": staNow });
      const nextSta = Math.min(actor.system.sta.max, staNow + staOff);
      if (nextSta > staNow) actorUpd["system.sta.value"] = nextSta;
    }
    await effect.update(effUpd, { vedmakHpHandled: true });
    if (Object.keys(actorUpd).length) await actor.update(actorUpd);
  } finally {
    togglingResourceBonus.delete(effect.uuid);
  }
}

let resourceHooksRegistered = false;

/**
 * Централизованные хуки отката бонусов к ПЗ/Вын при удалении, выключении/включении и истечении эффекта в бою.
 * Идемпотентна: повторные вызовы безопасны.
 */
export function registerResourceLifecycleHooks() {
  if (resourceHooksRegistered) return;
  resourceHooksRegistered = true;

  Hooks.on("deleteActiveEffect", (effect, options, userId) => {
    const hasBonus = (effect.flags?.vedmak?.hpBonus ?? 0) > 0 || (effect.flags?.vedmak?.staBonus ?? 0) > 0;
    if (!hasBonus || userId !== game.user.id || options?.vedmakHpHandled) return;
    if (effect.parent?.documentName === "Actor") clampHpLater(effect.parent, effect);
  });

  Hooks.on("updateActiveEffect", (effect, changes, options, userId) => {
    const actor = effect.parent;
    if (actor?.documentName !== "Actor") return;
    if (!options?.vedmakHpHandled && userId === game.user.id) {
      if (changes.disabled === true) {
        deactivateResourceBonus(effect, actor).catch(err => console.warn("vedmak | отключение бонуса ПЗ/Вын", err));
      } else if (changes.disabled === false) {
        reactivateResourceBonus(effect, actor).catch(err => console.warn("vedmak | включение бонуса ПЗ/Вын", err));
      }
    }
    if (changes.duration?.expired === true && game.users.activeGM?.isSelf && inCombat(actor)) {
      deactivateResourceBonus(effect, actor).catch(err => console.warn("vedmak | истечение бонуса ПЗ/Вын", err));
    }
  });
}
