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

  const isImmortal = actor?.type === "character" && (
    sys?.raceKey === "highVampire" || sys?.raceKey === "higherVampire"
    || actor.items?.some(i => i.type === "race" && i.system?.key === "highVampire")
  );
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
      if (hpBefore < 0 && hpAfter < 0 && !isImmortal && "deathSaves" in sys) {
        nextPatch["system.deathSaves.penalty"] = (sys.deathSaves?.penalty ?? 0) + 1;
      }
    }
  }

  if (Object.keys(nextPatch).length) {
    await actor.update(nextPatch, updateOptions);
  }
  const hpAfter = Number(actor?.system?.hp?.value ?? hpBefore);
  const canDieStatus = actor?.type === "character" && !isImmortal && !(actor?.system?.fx?.steelWill > 0);
  const dying = canDieStatus && hpAfter < 0 && !actor?.statuses?.has("dead");
  if (dying && !actor.statuses.has("dying")) {
    await actor.toggleStatusEffect("dying", { active: true }).catch(() => {});
  }
  return { absorbed, remaining, hpBefore, hpAfter, enteredDying: canDieStatus && hpBefore >= 0 && hpAfter < 0 };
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
  // Аудит R3 (MECH-1): Срыв истинной формы не истекает по времени — только 3 успеха «Вернуть контроль» или ведущий
  if (key === "trueForm" && f.trueForm?.frenzy) return false;
  // Истинная форма высшего вампира (character/true-form.mjs), баффы заклинаний, необязательное продление заклинаний,
  // материализация призрака («Отвар из кающегося») и отдача «Отвара из лешего» живут по тем же срокам
  return key === "shield" || key === "trueForm" || key === "penitent" || !!f.leshenPenalty
    || !!f.magicalGiftEffect || !!f.spellBuff || !!f.bearSenses || !!f.bearHibernate || !!f.bearHide
    || !!f.leyDrain || !!f.necroGateway || key.startsWith("gift:")
    || key.startsWith("buff:") || key.startsWith("regen:") || key.startsWith("optMaintain:") || f.statusRounds !== undefined;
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

/** Есть ли у заклинателя активный (ещё не снятый) эффект maintainOptional для этого дочернего эффекта. */
export function hasLiveMaintainOptional(effect) {
  const f = effect?.flags?.vedmak ?? {};
  if (f.maintainOptional) return false;
  const link = f.spellBuff ?? f.spellLink;
  const casterUuid = link?.casterUuid ?? f.casterUuid;
  const itemId = link?.itemId ?? link?.spellId ?? f.sourceSpell;
  if (!casterUuid || !itemId) return false;
  const caster = casterUuid === effect.parent?.uuid ? effect.parent : fromUuidSync(casterUuid);
  const actor = caster?.actor ?? (caster?.documentName === "Actor" ? caster : null);
  if (!actor) return false;
  return actor.effects.some(e => e.active && e.flags?.vedmak?.maintainOptional?.itemId === itemId);
}

/** Бой кончился: остаток раундов щитов, регенерации, статусов, ядов на клинке и клея становится временем, а истёкшие снимаются. */
async function roundsToTime(combat) {
  const roundSec = CONFIG.time.roundTime || 3;
  const now = game.time.worldTime ?? 0;
  const expiredOptionalKeys = [];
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
        if (f.maintainOptional) {
          expiredOptionalKeys.push({ casterUuid: f.maintainOptional.casterUuid || actor.uuid, itemId: f.maintainOptional.itemId });
        }
      }
    }
    if (updates.length) await actor.updateEmbeddedDocuments("ActiveEffect", updates);
    if (expired.length) await deleteEffectsSafe(actor, expired, { vedmakToxicityChecked: true }).catch(() => {});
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
  // Дочищаем sibling-эффекты в pendingExpire на союзниках, чьё maintainOptional истекло к концу боя
  if (expiredOptionalKeys.length) {
    const seen = new Set();
    const actors = [
      ...game.actors,
      ...(canvas?.scene?.tokens ?? []).map(t => t.actor).filter(Boolean)
    ];
    for (const actor of actors) {
      if (!actor || seen.has(actor.uuid)) continue;
      seen.add(actor.uuid);
      const stale = actor.effects.filter(e => {
        const f = e.flags?.vedmak ?? {};
        if (!f.timed?.pendingExpire || f.timed?.rounds > 0) return false;
        const link = f.spellBuff ?? f.spellLink;
        return link && expiredOptionalKeys.some(k => k.casterUuid === link.casterUuid && k.itemId === link.itemId);
      }).map(e => e.id);
      if (stale.length) await deleteEffectsSafe(actor, stale, { vedmakToxicityChecked: true }).catch(() => {});
    }
  }
}

/** Затвердевание алхимического клея вне боя по мировому времени. */
async function checkGlueHardening(worldTime) {
  const seen = new Set();
  const actors = [
    ...game.actors,
    ...(canvas?.scene?.tokens ?? []).map(t => t.actor).filter(Boolean)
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
        // Не удаляем sibling-эффекты раньше, чем обработано/истекло их родительское maintainOptional
        if (hasLiveMaintainOptional(effect) || !actor.effects.has(effect.id)) return;
        const opt = effect.flags?.vedmak?.maintainOptional;
        effect.delete().then(async () => {
          if (!opt) return;
          const casterUuid = opt.casterUuid || actor.uuid;
          const targets = new Set([actor, ...game.actors, ...(canvas?.scene?.tokens ?? []).map(t => t.actor).filter(Boolean)]);
          for (const t of targets) {
            const stale = t.effects.filter(e => {
              const link = e.flags?.vedmak?.spellBuff ?? e.flags?.vedmak?.spellLink;
              return link && link.casterUuid === casterUuid && link.itemId === opt.itemId && (e.duration?.expired || timeIsUp(e));
            }).map(e => e.id);
            if (stale.length) await deleteEffectsSafe(t, stale, { vedmakToxicityChecked: true }).catch(() => {});
          }
        }).catch(err => console.warn("vedmak | снятие истёкшего эффекта магии", err));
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
  if (!globalThis.__vedmakCoatCombatHooks) {
    globalThis.__vedmakCoatCombatHooks = true;
    const syncRoundCoats = async actors => {
      const now = game.time?.worldTime ?? 0;
      const roundSec = CONFIG.time.roundTime || 3;
      const seen = new Set();
      for (const actor of actors) {
        if (!actor || seen.has(actor.uuid)) continue;
        seen.add(actor.uuid);
        const updates = [];
        for (const w of actor.itemTypes?.weapon ?? []) {
          const coat = w.flags?.vedmak?.coat;
          if (!coat || coat.once || !(coat.until > 0)) continue;
          if (!coat.roundBased && typeof coat.roundsLeft !== "number") continue;
          const remSec = coat.until - now;
          if (remSec <= 0) {
            updates.push({ _id: w.id, "flags.vedmak.coat": _del });
          } else {
            const byTime = Math.max(1, Math.ceil(remSec / roundSec));
            const remRounds = typeof coat.roundsLeft === "number" ? Math.min(coat.roundsLeft, byTime) : byTime;
            updates.push({
              _id: w.id,
              "flags.vedmak.coat.roundsLeft": Math.max(1, remRounds),
              "flags.vedmak.coat.until": 0
            });
          }
        }
        if (updates.length) await actor.updateEmbeddedDocuments("Item", updates).catch(() => {});
      }
    };
    Hooks.on("combatStart", combat => {
      if (!game.users.activeGM?.isSelf) return;
      const actors = combat?.combatants?.map(c => c.actor).filter(Boolean) ?? [];
      if (actors.length) syncRoundCoats(actors).catch(err => console.warn("vedmak | перевод ядов на клинке в раунды", err));
    });
    Hooks.on("createCombatant", combatant => {
      if (!game.users.activeGM?.isSelf) return;
      if (combatant?.combat?.started && combatant.actor) {
        syncRoundCoats([combatant.actor]).catch(err => console.warn("vedmak | перевод ядов на клинке в раунды", err));
      }
    });
  }
}
