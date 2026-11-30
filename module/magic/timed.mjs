// Сроки магических эффектов вне боя (как у зелий, PLAN 4.37): щит, регенерация заклинаний, статусы на раунды.
// В бою их раунды отсчитывает начало хода носителя (magicStartOfTurn), а вне боя считать некому — поэтому
// там срок ставится временем мира, после боя остаток раундов становится временем, а истёкшие эффекты снимаются.

import { inCombat, roundsAsTime } from "../util.mjs";

/** Начало срока «сейчас», вне боя: как у зелий в alchemy-triggers.mjs. */
const startNow = () => ({ time: game.time.worldTime, combat: null, combatant: null, initiative: null, round: null, turn: null });

/** Эффекты магии со сроком, которые обслуживает этот модуль: щит, регенерация заклинаний, статусы на раунды. */
export function isMagicTimed(effect) {
  const f = effect.flags?.vedmak ?? {};
  const key = String(f.timed?.key ?? "");
  // Истинная форма высшего вампира (character/true-form.mjs) живёт по тем же срокам
  return key === "shield" || key === "trueForm" || key.startsWith("regen:") || f.statusRounds !== undefined;
}

/** Эффект-метка щита (Квен, «Активный щит») или поддержание щита. */
export const isShieldEffect = effect => effect.flags?.vedmak?.timed?.key === "shield" || !!effect.flags?.vedmak?.maintain?.shield;

/**
 * Срок во времени вышел. v14 ставит `duration.expired` только после начала хода (и после хуков системы),
 * поэтому остаток пересчитывается здесь же — иначе регенерация успевает лишний раз.
 */
export function timeIsUp(effect) {
  if (effect.duration?.expired) return true;
  if (!effect.isTemporary) return false;
  return effect.updateDuration().remaining <= 0;
}

/** Обнулить магический щит актора (кончилось заклинание или его прекратили). */
export async function zeroShield(actor) {
  const shield = actor?.system.shield;
  if (shield?.value || shield?.max) await actor.update({ "system.shield.value": 0, "system.shield.max": 0 });
}

/**
 * Обнулить щит, только если не осталось другого эффекта щита (например, поддерживаемый «Активный щит» и Квен
 * делят одно поле `system.shield`). `removing` — id эффектов, которые снимаются прямо сейчас.
 */
export async function zeroShieldIfFree(actor, removing = []) {
  if (actor?.effects.some(e => isShieldEffect(e) && !removing.includes(e.id))) return;
  await zeroShield(actor);
}

/** Бой кончился: остаток раундов щитов, регенерации и статусов становится временем, а уже истёкшие снимаются. */
async function roundsToTime(combat) {
  for (const actor of new Set(combat.combatants.map(c => c.actor).filter(Boolean))) {
    const updates = [];
    const expired = [];
    for (const e of actor.effects) {
      if (!isMagicTimed(e)) continue;
      const f = e.flags.vedmak;
      const rounds = f.statusRounds > 0 ? f.statusRounds : f.timed?.rounds > 0 ? f.timed.rounds : 0;
      if (rounds > 0) {
        const update = { _id: e.id, start: startNow(), duration: { ...roundsAsTime(rounds), expired: false } };
        update[f.statusRounds > 0 ? "flags.vedmak.statusRounds" : "flags.vedmak.timed.rounds"] = 0;
        updates.push(update);
      } else if (e.duration?.expired) {
        expired.push(e.id);
      }
    }
    if (updates.length) await actor.updateEmbeddedDocuments("ActiveEffect", updates);
    if (expired.length) await actor.deleteEmbeddedDocuments("ActiveEffect", expired).catch(() => {});
  }
}

/**
 * Статусу дали срок в раундах (`applyStatus` в damage.mjs). Вне боя — срок временем мира вместо счётчика;
 * в бою счётчик главный, поэтому прежний срок временем (с прошлой правки вне боя) снимается.
 */
async function statusRoundsChanged(effect, rounds) {
  const actor = effect.parent;
  if (!inCombat(actor)) {
    return effect.update({ "flags.vedmak.statusRounds": 0, start: startNow(), duration: { ...roundsAsTime(rounds), expired: false } });
  }
  // Без `expiry: null` эффект с бесконечным сроком v14 считает истёкшим в начале хода
  if (effect.isTemporary) return effect.update({ duration: { value: null, expiry: null, expired: false } });
}

/**
 * Безопасный откат текущих ПЗ после окончания бонуса к максимуму (как hpAfterBonus в buffs.mjs,
 * но не опускает живого персонажа ниже 1 ПЗ, если до снятия у него было ПЗ > 0, и не оставляет выше нового максимума).
 */
export function safeHpAfterBonus(hp, max, bonus, base = null) {
  let next = Number.isFinite(base)
    ? Math.min(hp - Math.min(bonus, Math.max(0, hp - base)), Math.max(max, base))
    : Math.min(hp, Math.max(max, hp - bonus));
  if (hp > 0 && max > 0 && next < 1) next = 1;
  return next;
}

/** Откат текущей Вын после окончания бонуса к максимуму. */
export function staAfterBonus(sta, max, bonus, base = null) {
  return Number.isFinite(base)
    ? Math.min(sta - Math.min(bonus, Math.max(0, sta - base)), Math.max(max, base))
    : Math.min(sta, Math.max(max, sta - bonus));
}

/** Безопасно откатить текущие ПЗ и Вын актёра после снятия/отключения эффекта с бонусом к максимуму. */
export async function clampActorResources(actor, { hpBonus = 0, hpBase = null, staBonus = 0, staBase = null } = {}) {
  const update = {};
  if (hpBonus > 0 && actor?.system?.hp) {
    const { value, max } = actor.system.hp;
    const hp = safeHpAfterBonus(value, max, hpBonus, hpBase);
    if (hp !== value) update["system.hp.value"] = hp;
  }
  if (staBonus > 0 && actor?.system?.sta) {
    const { value, max } = actor.system.sta;
    const sta = staAfterBonus(value, max, staBonus, staBase);
    if (sta !== value) update["system.sta.value"] = sta;
  }
  if (Object.keys(update).length) await actor.update(update);
}

/** Снять эффекты и безопасно откатить ПЗ/Вын (живой с ПЗ > 0 не падает ниже 1). */
export async function deleteEffectsSafe(actor, ids, options = {}) {
  const list = ids.filter(id => actor.effects.has(id));
  if (!list.length) return;
  const effs = list.map(id => actor.effects.get(id));
  const hpBonus = effs.reduce((sum, e) => sum + (e.flags?.vedmak?.hpBonus ?? 0), 0);
  const hpBases = effs.filter(e => (e.flags?.vedmak?.hpBonus ?? 0) > 0).map(e => e.flags.vedmak.hpBase);
  const hpBase = hpBases.length && hpBases.every(Number.isFinite) ? Math.min(...hpBases) : null;
  const staBonus = effs.reduce((sum, e) => sum + (e.flags?.vedmak?.staBonus ?? 0), 0);
  const staBases = effs.filter(e => (e.flags?.vedmak?.staBonus ?? 0) > 0).map(e => e.flags.vedmak.staBase);
  const staBase = staBases.length && staBases.every(Number.isFinite) ? Math.min(...staBases) : null;
  await actor.deleteEmbeddedDocuments("ActiveEffect", list, { ...options, vedmakHpHandled: true });
  if (hpBonus > 0 || staBonus > 0) await clampActorResources(actor, { hpBonus, hpBase, staBonus, staBase });
}

/** Эффекты, у которых сейчас пересчитывается отключение/включение бонуса к ПЗ/Вын (защита от повторов). */
const togglingResourceBonus = new Set();

/** Скрыть бонус в hpBonusOff/staBonusOff и откатить ПЗ/Вын при выключении или истечении эффекта в бою. */
async function deactivateResourceBonus(effect, actor) {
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
async function reactivateResourceBonus(effect, actor) {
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

export function registerTimedHooks() {
  Hooks.on("deleteCombat", combat => {
    if (!game.users.activeGM?.isSelf) return;
    roundsToTime(combat).catch(err => console.error("vedmak | срок магии после боя", err));
  });
  Hooks.on("updateActiveEffect", (effect, changes, options, userId) => {
    const actor = effect.parent;
    if (actor?.documentName !== "Actor") return;
    // Отключение/включение эффекта с бонусом к ПЗ/Вын («Храбрость Фрейи», «Анаболические стероиды»…)
    if (!options?.vedmakHpHandled && userId === game.user.id) {
      if (changes.disabled === true) {
        deactivateResourceBonus(effect, actor).catch(err => console.warn("vedmak | отключение бонуса ПЗ/Вын", err));
      } else if (changes.disabled === false) {
        reactivateResourceBonus(effect, actor).catch(err => console.warn("vedmak | включение бонуса ПЗ/Вын", err));
      }
    }
    if (!game.users.activeGM?.isSelf) return;
    // Срок вышел: v14 только помечает `duration.expired`. Вне боя снимаем сразу (щит при этом обнуляется),
    // в бою — начало хода носителя с записью в чат (magicStartOfTurn / expireAlchemy); ПЗ/Вын откатываем сразу
    if (changes.duration?.expired === true) {
      if (inCombat(actor)) {
        deactivateResourceBonus(effect, actor).catch(err => console.warn("vedmak | истечение бонуса ПЗ/Вын", err));
      } else if (isMagicTimed(effect)) {
        effect.delete().catch(err => console.warn("vedmak | снятие истёкшего эффекта магии", err));
      }
      return;
    }
    const rounds = foundry.utils.getProperty(changes, "flags.vedmak.statusRounds");
    // Отравление от токсичности держится порогом, а не сроком (alchemy.mjs): срок статуса на него не вешаем
    if (rounds > 0 && !effect.flags?.vedmak?.toxicPoison) statusRoundsChanged(effect, rounds).catch(err => console.warn("vedmak | срок статуса", err));
  });
  // Защита живого персонажа (ПЗ > 0) от падения ниже 1 ПЗ при удалении баффа на максимум ПЗ (идёт раньше хука buffs.mjs)
  Hooks.on("deleteActiveEffect", (effect, options, userId) => {
    const f = effect.flags?.vedmak ?? {};
    const hpBonus = f.hpBonus ?? 0;
    if (hpBonus <= 0 || userId !== game.user.id || options?.vedmakHpHandled) return;
    const actor = effect.parent;
    if (actor?.documentName !== "Actor" || !actor.system?.hp) return;
    const { value, max } = actor.system.hp;
    const base = Number.isFinite(f.hpBase) ? f.hpBase : null;
    const raw = Number.isFinite(base)
      ? Math.min(value - Math.min(hpBonus, Math.max(0, value - base)), Math.max(max, base))
      : Math.min(value, Math.max(max, value - hpBonus));
    if (value > 0 && max > 0 && raw < 1) {
      options.vedmakHpHandled = true;
      const staBonus = f.staBonus ?? 0;
      const staBase = Number.isFinite(f.staBase) ? f.staBase : null;
      clampActorResources(actor, { hpBonus, hpBase: base, staBonus, staBase })
        .catch(err => console.warn("vedmak | безопасный откат ПЗ", err));
    }
  });
  // Щит снят (срок, «прекратить», конец поддержания) — он больше не поглощает урон. Обнуляет тот, кто снял;
  // `vedmakKeepShield` — замена эффекта при новом сотворении, новый щит уже поставлен
  Hooks.on("deleteActiveEffect", (effect, options, userId) => {
    if (userId !== game.user.id || options?.vedmakKeepShield || !isShieldEffect(effect)) return;
    const actor = effect.parent;
    if (actor?.documentName !== "Actor" || actor.effects.some(isShieldEffect)) return;
    zeroShield(actor).catch(err => console.warn("vedmak | щит", err));
  });
}
