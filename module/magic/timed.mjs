// Сроки магических эффектов вне боя (как у зелий, PLAN 4.37): щит, регенерация заклинаний, статусы на раунды.
// В бою их раунды отсчитывает начало хода носителя (magicStartOfTurn), а вне боя считать некому — поэтому
// там срок ставится временем мира, после боя остаток раундов становится временем, а истёкшие эффекты снимаются.

import { inCombat, roundsAsTime, esc, postCard } from "../util.mjs";
import {
  startNow, timeIsUp, safeHpAfterBonus, staAfterBonus,
  clampActorResources, deleteEffectsSafe, registerResourceLifecycleHooks
} from "../core/effect-lifecycle.mjs";

export { startNow, timeIsUp, safeHpAfterBonus, staAfterBonus, clampActorResources, deleteEffectsSafe };

/**
 * Безопасное снятие ПЗ (перегрузка Энергии, магический провал, отдача отвара, забор крови):
 * сначала поглощается временными ПЗ (`adrenaline.tempHp` / `hp.temp`), остаток вычитается из `system.hp.value`,
 * при повторном уроне «при смерти» растёт штраф испытаний, при ПЗ < 0 гарантированно синхронизируется статус `dying`.
 */
export async function deductActorHp(actor, amount, { patch = {}, updateOptions = {} } = {}) {
  const loss = Math.max(0, Number(amount) || 0);
  const sys = actor?.system;
  const hpBefore = Number(sys?.hp?.value ?? 0);
  const nextPatch = { ...patch };
  let remaining = loss;
  let absorbed = 0;

  if (remaining > 0) {
    const adrenTemp = Number(sys?.adrenaline?.tempHp ?? 0);
    if (adrenTemp > 0) {
      const take = Math.min(remaining, adrenTemp);
      remaining -= take;
      absorbed += take;
      nextPatch["system.adrenaline.tempHp"] = adrenTemp - take;
    }
    const hpTemp = Number(sys?.hp?.temp ?? 0);
    if (remaining > 0 && hpTemp > 0) {
      const take = Math.min(remaining, hpTemp);
      remaining -= take;
      absorbed += take;
      nextPatch["system.hp.temp"] = hpTemp - take;
    }
    if (remaining > 0) {
      const hpAfter = hpBefore - remaining;
      nextPatch["system.hp.value"] = hpAfter;
      const isImmortal = actor.type === "character" && (sys.raceKey === "highVampire" || sys.raceKey === "higherVampire");
      if (hpBefore < 0 && hpAfter < 0 && !isImmortal && "deathSaves" in sys) {
        nextPatch["system.deathSaves.penalty"] = (sys.deathSaves?.penalty ?? 0) + 1;
      }
    }
  }

  if (Object.keys(nextPatch).length) {
    await actor.update(nextPatch, updateOptions);
  }
  const hpAfter = Number(actor?.system?.hp?.value ?? hpBefore);
  const dying = hpAfter < 0 && !actor?.statuses?.has("dead");
  if (dying && !actor.statuses.has("dying")) {
    await actor.toggleStatusEffect("dying", { active: true }).catch(() => {});
  }
  return { absorbed, remaining, hpBefore, hpAfter, enteredDying: hpBefore >= 0 && hpAfter < 0 };
}

/**
 * Начало хода владельца в бою: отсчитать раунды у раундовых ядов на клинке (`flags.vedmak.coat.roundsLeft`)
 * и убрать покрытия, чей срок (в раундах или по мировому времени) вышел.
 * @returns {Promise<string[]>}
 */
export async function tickWeaponCoats(actor) {
  const weapons = actor?.itemTypes?.weapon ?? [];
  if (!weapons.length) return [];
  const now = game.time.worldTime ?? 0;
  const updates = [];
  const lines = [];
  for (const w of weapons) {
    const coat = w.flags?.vedmak?.coat;
    if (!coat) continue;
    if (!coat.once && coat.until > 0 && coat.until <= now) {
      updates.push({ _id: w.id, "flags.vedmak.coat": _del });
      lines.push(`${w.name}: яд «${coat.name}» выдохся.`);
    } else if (typeof coat.roundsLeft === "number") {
      const left = coat.roundsLeft - 1;
      if (left <= 0) {
        updates.push({ _id: w.id, "flags.vedmak.coat": _del });
        lines.push(`${w.name}: яд «${coat.name}» выдохся.`);
      } else {
        updates.push({ _id: w.id, "flags.vedmak.coat.roundsLeft": left });
      }
    }
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  return lines;
}

/** Эффекты магии со сроком, которые обслуживает этот модуль: щит, регенерация заклинаний, статусы на раунды. */
export function isMagicTimed(effect) {
  const f = effect.flags?.vedmak ?? {};
  const key = String(f.timed?.key ?? "");
  // Истинная форма высшего вампира (character/true-form.mjs), необязательное продление заклинаний,
  // материализация призрака («Отвар из кающегося») и отдача «Отвара из лешего» живут по тем же срокам
  return key === "shield" || key === "trueForm" || key === "penitent" || !!f.leshenPenalty
    || key.startsWith("regen:") || key.startsWith("optMaintain:") || f.statusRounds !== undefined;
}

/** Эффект-метка щита (Квен, «Активный щит») или поддержание щита. */
export const isShieldEffect = effect => effect.flags?.vedmak?.timed?.key === "shield" || !!effect.flags?.vedmak?.maintain?.shield;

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

/** Бой кончился: остаток раундов щитов, регенерации, статусов, ядов на клинке и клея становится временем, а истёкшие снимаются. */
async function roundsToTime(combat) {
  const roundSec = CONFIG.time.roundTime || 3;
  const now = game.time.worldTime ?? 0;
  for (const actor of new Set(combat.combatants.map(c => c.actor).filter(Boolean))) {
    const updates = [];
    const expired = [];
    for (const e of actor.effects) {
      const f = e.flags?.vedmak ?? {};
      if (f.glue && !f.glue.hardened && Number(f.glue.roundsToHarden) > 0) {
        updates.push({
          _id: e.id,
          "flags.vedmak.glue.hardenAt": now + Number(f.glue.roundsToHarden) * roundSec
        });
      }
      if (!isMagicTimed(e)) continue;
      const rounds = f.statusRounds > 0 ? f.statusRounds : f.timed?.rounds > 0 ? f.timed.rounds : 0;
      if (rounds > 0) {
        const update = { _id: e.id, start: startNow(), duration: { ...roundsAsTime(rounds), expired: false } };
        update[f.statusRounds > 0 ? "flags.vedmak.statusRounds" : "flags.vedmak.timed.rounds"] = 0;
        updates.push(update);
      } else if (e.duration?.expired || f.timed?.pendingExpire) {
        expired.push(e.id);
      }
    }
    if (updates.length) await actor.updateEmbeddedDocuments("ActiveEffect", updates);
    if (expired.length) await actor.deleteEmbeddedDocuments("ActiveEffect", expired).catch(() => {});
    // Раундовые яды на клинке: переводим остаток раундов во время мира
    const coatUpdates = [];
    for (const w of actor.itemTypes?.weapon ?? []) {
      const coat = w.flags?.vedmak?.coat;
      if (!coat || typeof coat.roundsLeft !== "number") continue;
      if (coat.roundsLeft > 0) {
        coatUpdates.push({
          _id: w.id,
          "flags.vedmak.coat.until": now + coat.roundsLeft * roundSec,
          "flags.vedmak.coat.roundsLeft": _del
        });
      } else {
        coatUpdates.push({ _id: w.id, "flags.vedmak.coat": _del });
      }
    }
    if (coatUpdates.length) await actor.updateEmbeddedDocuments("Item", coatUpdates).catch(() => {});
  }
}

/** Затвердевание алхимического клея вне боя по мировому времени. */
async function checkGlueHardening(worldTime) {
  const seen = new Set();
  const actors = [
    ...game.actors,
    ...(canvas?.tokens?.placeables ?? []).map(t => t.actor).filter(Boolean)
  ];
  for (const actor of actors) {
    if (!actor || seen.has(actor.uuid) || inCombat(actor)) continue;
    seen.add(actor.uuid);
    for (const eff of actor.effects) {
      const g = eff.flags?.vedmak?.glue;
      if (!eff.active || !g || g.hardened || !(g.hardenAt > 0) || worldTime < g.hardenAt) continue;
      const dc = g.dc ?? 16;
      const baseName = eff.name.replace(/\s*\(затвердел\)$/i, "");
      await eff.update({
        name: `${baseName} (затвердел)`,
        description: `Клей затвердел навсегда! Цель обездвижена; разъединить склеенное можно проверкой Силы СЛ ${dc} или растворителем.`,
        "flags.vedmak.glue.hardened": true,
        "flags.vedmak.glue.roundsToHarden": 0
      }).catch(() => {});
      await postCard(actor, `${baseName}: клей затвердел`,
        `<p><b>${esc(actor.name)}</b>: алхимический клей затвердел навсегда (обездвижен; вырваться — Сила СЛ ${dc}).</p>`,
        { icon: "fa-solid fa-flask" }).catch(() => {});
    }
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

export function registerTimedHooks() {
  registerResourceLifecycleHooks();
  Hooks.on("deleteCombat", combat => {
    if (!game.users.activeGM?.isSelf) return;
    roundsToTime(combat).catch(err => console.error("vedmak | срок магии после боя", err));
  });
  Hooks.on("updateActiveEffect", (effect, changes) => {
    const actor = effect.parent;
    if (actor?.documentName !== "Actor" || !game.users.activeGM?.isSelf) return;
    // Срок вышел: v14 только помечает `duration.expired`. Вне боя снимаем сразу (щит при этом обнуляется);
    // в бою — начало хода носителя с записью в чат (откат бонусов ПЗ/Вын делает effect-lifecycle.mjs).
    if (changes.duration?.expired === true) {
      if (!inCombat(actor) && isMagicTimed(effect)) {
        effect.delete().catch(err => console.warn("vedmak | снятие истёкшего эффекта магии", err));
      }
      return;
    }
    const rounds = foundry.utils.getProperty(changes, "flags.vedmak.statusRounds");
    // Отравление от токсичности держится порогом, а не сроком (alchemy.mjs): срок статуса на него не вешаем
    if (rounds > 0 && !effect.flags?.vedmak?.toxicPoison) statusRoundsChanged(effect, rounds).catch(err => console.warn("vedmak | срок статуса", err));
  });
  // Щит снят (срок, «прекратить», конец поддержания) — он больше не поглощает урон. Обнуляет тот, кто снял;
  // `vedmakKeepShield` — замена эффекта при новом сотворении, новый щит уже поставлен
  Hooks.on("deleteActiveEffect", (effect, options, userId) => {
    if (userId !== game.user.id || options?.vedmakKeepShield || !isShieldEffect(effect)) return;
    const actor = effect.parent;
    if (actor?.documentName !== "Actor" || actor.effects.some(isShieldEffect)) return;
    zeroShield(actor).catch(err => console.warn("vedmak | щит", err));
  });
  Hooks.on("updateWorldTime", worldTime => {
    if (!game.users.activeGM?.isSelf) return;
    checkGlueHardening(worldTime).catch(err => console.warn("vedmak | затвердевание клея", err));
  });
}
