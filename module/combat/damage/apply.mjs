// Применение и откат урона на стороне ведущего, наложение статусов, очередь по актору и сокет-обработчики
// (`applyDamage`, `undoDamage`, `setStatus`). Регистрирует хуки `applyDamageToActor` и `serialByActor`.

import { CRIT_LEVELS, CRIT_WOUNDS } from "../../config/combat.mjs";
import { ctOpt } from "../../config/combat-techniques.mjs";
import { resolveActor, asGM, registerGMHandler, userOwnsAny, findRecentMessage } from "../../core/sockets.mjs";
import { renderTemplate, inCombat, roundsAsTime, serialByKey } from "../../util.mjs";
import { allowRepeat, markDead } from "../common.mjs";
import { alchemyAfterDamage, adrenalinePerCrit, immuneStatuses } from "../../crafting/alchemy-triggers.mjs";
import { isImmortalPC, immortalDamageNote } from "../immortality-core.mjs";
import { isIncorporeal, flightAfterDamage, withDeferredFlight, dropInvisibility } from "../monster-traits.mjs";
import { glyphSum, weaponRunewords } from "../../crafting/glyphs.mjs";
import { registerCombatHook, getCombatHook } from "../combat-hooks.mjs";
import { hasTechnique, findTechnique } from "../techniques/common.mjs";
import { wearArmor, absorbByShield, snapshotArmorSp, diffArmorSp, undoArmorWear } from "./armor.mjs";
import { steelAfterDamage, breakWhirlOnHit, rageGain, breakMesmerizeOnHit } from "../tree-abilities-core.mjs";

const actorOfRef = ref => resolveActor(ref?.tokenUuid) ?? resolveActor(ref?.actorUuid);

/**
 * Применения урона к одному актору — по очереди: каждое читает ПЗ в начале, а пишет после ответа сервера, и два
 * одновременных (автоприменение, быстрая атака по одной цели) иначе теряли одно обновление.
 */
const actorQueues = new Map();
export function serialByActor(actor, fn) {
  return serialByKey(actorQueues, actor.uuid, fn);
}

/** Глифово слово «Возмездие» (PLAN 4.179): атака ранила носителя — атакующему урон по туловищу, броня его не держит. */
async function retaliateGlyph(attacker, target, dealt) {
  if (!attacker || attacker === target || dealt <= 0) return [];
  const { value, names } = glyphSum(target, "retaliate");
  if (!value) return [];
  const report = await serialByActor(attacker, () => applyDamageToActor(attacker, {
    final: value, location: "torso", nonLethal: false, blockable: false, ablate: false, penetrated: false,
    crit: null, effects: [], staLoss: 0, stunSave: false, wear: null
  }));
  return [`${names[0]}: ${attacker.name} получает ${value} урона по туловищу (броня не держит).`, ...(report?.lines ?? [])];
}

/**
 * Пачкой наложить статусы (при наличии длительности в раундах сразу прикрепляет `flags.vedmak.statusRounds`
 * до создания эффектов — один серверный запрос вместо `2 * N`).
 * @param {Actor} actor
 * @param {{ status: string, rounds?: number|string }[]} entries
 */
export async function applyStatusEffectsBatch(actor, entries) {
  if (!actor || !entries?.length) return;
  const own = (e, status) => e.statuses?.has(status) && e.statuses.size === 1 && !e.flags?.vedmak?.toxicPoison;
  const toCreate = [];
  const toUpdate = [];
  const createdStatuses = new Set();

  for (const raw of entries) {
    const status = typeof raw === "string" ? raw : raw?.status;
    if (!status) continue;
    const rounds = typeof raw === "string" ? "" : raw?.rounds;
    let n = 0;
    if (rounds !== undefined && rounds !== null && rounds !== "") {
      n = Number.isFinite(Number(rounds)) ? Number(rounds) : (await new Roll(String(rounds)).evaluate()).total;
    }
    const existingOwn = actor.effects.find(e => own(e, status));
    if (existingOwn || createdStatuses.has(status)) {
      if (existingOwn && n > 0 && existingOwn.flags?.vedmak?.statusRounds !== n) {
        toUpdate.push({ _id: existingOwn.id, "flags.vedmak.statusRounds": n });
      }
      continue;
    }
    const data = await ActiveEffect.implementation.fromStatusEffect(status);
    if (!data) continue;
    const obj = data.toObject();
    if (n > 0) foundry.utils.setProperty(obj, "flags.vedmak.statusRounds", n);
    toCreate.push(obj);
    createdStatuses.add(status);
  }

  if (toCreate.length) await actor.createEmbeddedDocuments("ActiveEffect", toCreate);
  if (toUpdate.length) await actor.updateEmbeddedDocuments("ActiveEffect", toUpdate);
}

/**
 * Наложить статус; с длительностью в раундах (число или формула) — отсчёт в начале хода цели.
 */
export async function applyStatus(actor, status, rounds = "") {
  return applyStatusEffectsBatch(actor, [{ status, rounds }]);
}

/**
 * Применить рассчитанный урон к актору.
 * @returns {Promise<{lines: string[], stunSave: object|null, deathSave: boolean, forcedFlight: {reason: string}|null, shieldAbsorbedAll?: boolean}>}
 */
export async function applyDamageToActor(actor, dmg) {
  dmg = { ...dmg };
  const sys = actor.system;
  const lines = [];
  const updates = {};
  const wasDying = sys.hp.value < 0;
  let deathSave = false;
  let forcedFlight = null;
  let steel = null;

  // Магический щит (Квен) поглощает урон, прошедший через броню, — только от блокируемых атак (стр. 114)
  const rawFinal = Number(dmg.final);
  let final = Number.isFinite(rawFinal) && rawFinal > 0 ? rawFinal : 0;
  const rawStaLoss = Number(dmg.staLoss);
  const staLoss = Number.isFinite(rawStaLoss) && rawStaLoss > 0 ? rawStaLoss : 0;
  if (final !== dmg.final || staLoss !== (dmg.staLoss ?? 0)) dmg = { ...dmg, final, staLoss };
  const finalBeforeShield = final;
  const shieldRes = await absorbByShield(actor, final, dmg.blockable);
  let shieldAbsorbed = finalBeforeShield - shieldRes.final;
  if (shieldRes.lines.length) {
    final = shieldRes.final;
    lines.push(...shieldRes.lines);
    dmg = { ...dmg, final };
  }
  let lethalBonusLeft = dmg.nonLethal ? (dmg.crit?.lethalBonus ?? 0) : 0;
  if (lethalBonusLeft > 0 && final <= 0 && dmg.blockable !== false && (actor.system.shield?.value ?? 0) > 0) {
    const lbRes = await absorbByShield(actor, lethalBonusLeft, dmg.blockable);
    shieldAbsorbed += lethalBonusLeft - lbRes.final;
    lethalBonusLeft = lbRes.final;
    if (lbRes.lines.length) lines.push(...lbRes.lines);
  }
  if (shieldAbsorbed > 0 && final <= 0 && lethalBonusLeft <= 0) {
    lines.push("Щит полностью поглотил удар — критическое ранение и эффекты не наложены.");
    return { lines, stunSave: null, deathSave: false, forcedFlight: null, shieldAbsorbedAll: true };
  }

  if (!dmg.nonLethal && (sys.adrenaline?.tempHp ?? 0) > 0 && final > 0) {
    const absorbed = Math.min(final, sys.adrenaline.tempHp);
    final -= absorbed;
    const leftTemp = sys.adrenaline.tempHp - absorbed;
    updates["system.adrenaline.tempHp"] = leftTemp;
    lines.push(`Временные ПЗ (адреналин) поглотили ${absorbed} (осталось ${leftTemp}).`);
    dmg = { ...dmg, final };
  }

  if (dmg.nonLethal) {
    const sta = sys.sta.value - dmg.final;
    updates["system.sta.value"] = Math.max(0, sta);
    lines.push(`Несмертельный урон ${dmg.final}: Вын ${sys.sta.value} → ${Math.max(0, sta)}.`);
    if (lethalBonusLeft > 0) {
      let lethal = lethalBonusLeft;
      if ((sys.adrenaline?.tempHp ?? 0) > 0 && lethal > 0) {
        const absorbed = Math.min(lethal, sys.adrenaline.tempHp);
        lethal -= absorbed;
        const leftTemp = sys.adrenaline.tempHp - absorbed;
        updates["system.adrenaline.tempHp"] = leftTemp;
        lines.push(`Временные ПЗ (адреналин) поглотили ${absorbed} (осталось ${leftTemp}).`);
      }
      const hp = sys.hp.value - lethal;
      updates["system.hp.value"] = hp;
      lines.push(`Травма (несмертельный крит): −${lethal} ПЗ (${sys.hp.value} → ${hp}).`);
      if (lethal > 0) {
        if (hp < 0 && isImmortalPC(actor)) {
          lines.push(...immortalDamageNote(actor, hp).lines);
        } else if (hp < 0) {
          deathSave = true;
          if (wasDying) updates["system.deathSaves.penalty"] = (sys.deathSaves?.penalty ?? 0) + 1;
          lines.push(wasDying ? "Ранен при смерти: порог испытания −1, новое испытание против смерти." : "При смерти! Испытание против смерти.");
        } else if (hp < sys.derived.woundThreshold && sys.hp.value >= sys.derived.woundThreshold) {
          lines.push("Ниже порога ранения: Реа, Лвк, Инт и Воля ×½.");
        }
      }
    }
    if (dmg.final > 0 && (sys.sta?.max ?? 0) > 0 && sta <= 0) {
      await applyStatusEffectsBatch(actor, [{ status: "unconscious" }, { status: "disoriented" }]);
      lines.push("Без сознания.");
    }
  } else {
    const hp = sys.hp.value - dmg.final;
    updates["system.hp.value"] = hp;
    lines.push(`Урон ${dmg.final}: ПЗ ${sys.hp.value} → ${hp}.`);
    if (dmg.final > 0) {
      if (hp < 0 && isImmortalPC(actor)) {
        // Бессмертие высшего вампира: до −максимума ПЗ испытаний нет, за ним — окончательная смерть (PLAN 4.219)
        lines.push(...immortalDamageNote(actor, hp).lines);
      } else if (hp < 0 && (steel = await steelAfterDamage(actor, hp))) {
        // «Крепче стали» Воина (PLAN 4.353): вместо испытания против смерти — проверка со СЛ отрицательных ПЗ ×2
        lines.push(`Крепче стали: проверка СЛ ${steel.dc} — успех: сражается, как ниже порога ранения; провал: при смерти.`);
      } else if (hp < 0) {
        deathSave = true;
        // Новое ранение при смерти: порог испытания падает ещё на 1 (стр. 162 — «за раунд и за каждое новое ранение»)
        if (wasDying) updates["system.deathSaves.penalty"] = (sys.deathSaves?.penalty ?? 0) + 1;
        lines.push(wasDying ? "Ранен при смерти: порог испытания −1, новое испытание против смерти." : "При смерти! Испытание против смерти.");
      } else if (hp < sys.derived.woundThreshold && sys.hp.value >= sys.derived.woundThreshold) {
        lines.push("Ниже порога ранения: Реа, Лвк, Инт и Воля ×½.");
      }
    }
  }

  // Износ брони: пробивание −1 ПБ, разрушающее — ещё 1d6/2 (стр. 155, 72)
  const wear = dmg.wear ?? [{ location: dmg.location, amount: (dmg.penetrated ? 1 : 0) + (dmg.ablate ?? 0) }];
  if (dmg.staLoss) {
    const current = updates["system.sta.value"] ?? sys.sta.value;
    updates["system.sta.value"] = Math.max(0, current - dmg.staLoss);
    lines.push(`Выносливость −${dmg.staLoss}.`);
  }
  await actor.update(updates, { vedmakIncomingDamage: true });
  lines.push(...await wearArmor(actor, wear));
  // Полученный удар прекращает «Вихрь» (PLAN 4.353)
  if (dmg.final > 0) { const w = await breakWhirlOnHit(actor); if (w) lines.push(w); }
  // Атакованный перестаёт быть заворожённым («Заворожить публику», PLAN 4.356)
  { const m = await breakMesmerizeOnHit(actor); if (m) lines.push(m); }

  // Попадание выводит из дезориентации (стр. 161)
  if (actor.statuses.has("disoriented") && !actor.statuses.has("unconscious") && !dmg.nonLethal) {
    await actor.toggleStatusEffect("disoriented", { active: false });
    lines.push("Приходит в себя после попадания.");
  }

  // Критическое ранение (несмертельный нокаут без CT — оглушение/потеря сознания вместо смертельных увечий)
  const deferredStatuses = [];
  if (dmg.crit?.nonLethalKnockout) {
    deferredStatuses.push({ status: "unconscious" }, { status: "disoriented" });
    lines.push("Нокаут (несмертельный крит): цель без сознания и дезориентирована.");
  } else if (dmg.crit?.wound) {
    const cfg = CRIT_WOUNDS[dmg.crit.wound];
    const m = cfg?.states?.fresh?.mods ?? {};
    // Подстраховка: несмертельный удар без режима «Травма» не должен убивать/наносить смертельные увечья
    if (dmg.nonLethal && !dmg.crit.lethalBonus && (cfg?.level === "deadly" || m.death || m.deathSave)) {
      deferredStatuses.push({ status: "unconscious" }, { status: "disoriented" });
      lines.push("Несмертельный удар: вместо смертельного ранения цель отправлена в нокаут (без сознания).");
    } else if (cfg) {
      const system = { wound: dmg.crit.wound, location: dmg.crit.woundLocation, state: "fresh" };
      if (dmg.crit.wound === "lostTeeth") system.teeth = (await new Roll("1d10").evaluate()).total;
      if (m.stunEvery === "1d6" && game.combat?.started) {
        system.nextStunRound = game.combat.round + (await new Roll("1d6").evaluate()).total;
      }
      const [createdWound] = await actor.createEmbeddedDocuments("Item", [{
        name: cfg.label, type: "critWound", img: cfg.img ?? "icons/skills/wounds/injury-body-pain-gray.webp", system,
        ...(dmg.crit.ctComplexCrit ? { flags: { vedmak: { ctComplexCrit: dmg.crit.ctComplexCrit } } } : {})
      }]);
      lines.push(`Критическое ранение: ${cfg.label} (${CRIT_LEVELS[cfg.level].label.toLowerCase()}).${system.teeth ? ` Выбито зубов: ${system.teeth}.` : ""}`);
      // Отвар из голема: крит. ранения с кровотечением/ядом стабилизируются автоматически
      const golemAuto = actor.effects.some(e => e.active && e.flags?.vedmak?.golemAutoStabilize);
      if (golemAuto && (m.bleeding || m.poisoned || dmg.crit.ctComplexCrit?.bleeding)) {
        if (createdWound) await createdWound.update({ "system.state": "stabilized" });
        lines.push("Отвар из голема: критическое ранение с кровотечением/ядом стабилизировано автоматически.");
      } else {
        if (m.bleeding || dmg.crit.ctComplexCrit?.bleeding) deferredStatuses.push({ status: "bleeding" });
        if (m.poisoned) deferredStatuses.push({ status: "poisoned" });
      }
      if (dmg.crit.ctComplexCrit?.staggerUntilStabilized) deferredStatuses.push({ status: "staggered" });
      if (m.suffocating) deferredStatuses.push({ status: "suffocating" });
      // Падение летящего после крита крыла выполняем снаружи, ПОСЛЕ освобождения serialByActor (иначе deadlock в fallDamage!)
      if (m.noFlight && actor.statuses.has("flying")) {
        forcedFlight = { reason: cfg.label };
      }
      if (dmg.nonLethal && (m.deathSave || m.death)) {
        deferredStatuses.push({ status: "unconscious" }, { status: "disoriented" });
        lines.push("Несмертельный удар: вместо смертельного исхода цель отправлена в нокаут (без сознания).");
      } else if (isImmortalPC(actor) && (m.deathSave || m.death)) {
        lines.push("Бессмертие: смертельное ранение не убивает высшего вампира.");
      } else {
        if (m.deathSave) { deathSave = true; lines.push("Травма сердца: немедленное испытание против смерти."); }
        if (m.death) { await markDead(actor); lines.push("Смертельное ранение — мгновенная смерть."); deathSave = false; }
      }
    }
  }

  // Эффекты оружия + мета-эффект особых ядов (Бурое масло ×2 кровотечение, Кринфридское −2, Зангвебарский СЛ 20)
  const immune = immuneStatuses(actor);
  let appliedPoison = false;
  for (const e of dmg.effects ?? []) {
    if (!e.success) continue;
    if (immune.has(e.status)) { lines.push(`${e.label}: невосприимчив.`); continue; }
    deferredStatuses.push({ status: e.status, rounds: e.rounds });
    if (e.status === "poisoned") appliedPoison = true;
    lines.push(`Эффект: ${e.label}${e.rounds ? ` (${e.rounds} раундов)` : ""}.`);
  }
  if (deferredStatuses.length) await applyStatusEffectsBatch(actor, deferredStatuses);
  if (appliedPoison && dmg.coatMeta) {
    const oldMeta = actor.effects.filter(e => e.flags?.vedmak?.poisonMeta).map(e => e.id);
    if (oldMeta.length) await actor.deleteEmbeddedDocuments("ActiveEffect", oldMeta);
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: `Яд: ${dmg.coatMeta.name}`,
      img: "icons/skills/toxins/poison-bottle-corked-fire-green.webp",
      flags: {
        vedmak: {
          poisonMeta: dmg.coatMeta,
          ...(dmg.coatMeta.skillMod ? { rollMods: { skill: dmg.coatMeta.skillMod } } : {})
        }
      }
    }]);
    if (dmg.coatMeta.bleedVuln) lines.push(`${dmg.coatMeta.name}: урон от кровотечения удваивается!`);
    if (dmg.coatMeta.skillMod) lines.push(`${dmg.coatMeta.name}: ${dmg.coatMeta.skillMod} ко всем проверкам навыков.`);
    if (dmg.coatMeta.dc > 15) lines.push(`${dmg.coatMeta.name}: СЛ Стойкости повышена до ${dmg.coatMeta.dc}.`);
  }
  if (dmg.materializeGhost && isIncorporeal(actor)) {
    const oldPen = actor.effects.filter(e => e.flags?.vedmak?.penitentMaterialized).map(e => e.id);
    if (oldPen.length) await actor.deleteEmbeddedDocuments("ActiveEffect", oldPen);
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: "Отвар из кающегося: материализация",
      img: "icons/magic/light/explosion-star-glow-blue-purple.webp",
      ...(inCombat(actor) ? {} : { duration: roundsAsTime(1) }),
      flags: { vedmak: { penitentMaterialized: true, timed: { rounds: 1, key: "penitent" } } }
    }]);
    lines.push("Отвар из кающегося: бесплотность снята до начала следующего хода цели.");
  }

  return { lines, stunSave: dmg.stunSave ?? null, deathSave, forcedFlight, steelSave: steel };
}

/**
 * Карточки, которые ведущий применяет прямо сейчас. Флаг `applied` ставится только в конце,
 * а игрок получает управление сразу после отправки запроса, поэтому второй клик (или клик
 * атакующего и владельца цели разом) иначе нанёс бы урон дважды.
 */
export const applyingMessages = new Set();

registerGMHandler("applyDamage", async ({ messageId, force }, userId) => {
  if (!messageId || applyingMessages.has(messageId)) return;
  applyingMessages.add(messageId);
  try {
    const message = game.messages.get(messageId)
      ?? await findRecentMessage(m => m.id === messageId, { tries: 4, delayMs: 80 });
    let dmg = message?.flags.vedmak?.damage;
    if (!dmg || dmg.applied) return;
    const actor = actorOfRef(dmg.target);
    if (!actor) return ui.notifications.warn("Цель урона не найдена.");
    const attacker = actorOfRef(dmg.attacker);
    // Запрос игрока: он атакующий или владелец цели (как у кнопки), а карточку урона создал владелец
    // атакующего — иначе карточку с любым уроном по любой цели можно подделать из консоли
    const byGM = !!game.users.get(userId)?.isGM;
    if (!byGM
      && (!userOwnsAny(userId, attacker, actor) || !userOwnsAny(message.author?.id, attacker) || !damageChainValid(message, dmg, attacker, actor))) {
      return console.warn(`vedmak | отклонён запрос урона от ${game.users.get(userId)?.name ?? userId}`);
    }
    // Аудит R3 (SEC-7): карточку урона игрок собирает у себя — числа, крит и эффекты с неё сверяются с бросками
    // карточки и с карточкой защиты; подделку не применяем, сомнительные поля (яд, износ) отбрасываем
    if (!message.author?.isGM) {
      const safe = sanitizePlayerDamage(message, dmg, attacker);
      if (!safe) {
        ui.notifications?.warn?.(`Карточка урона по «${dmg.target?.name ?? "цели"}» не сходится с бросками — урон не применён.`);
        return console.warn(`vedmak | отклонена карточка урона ${messageId}: числа не сходятся с бросками или защитой`);
      }
      dmg = safe;
    }
    // Ведущий тоже не применяет вторую карточку урона по той же защите без явного подтверждения (force): иначе
    // автоприменение второй карточки (урон, брошенный вручную, пока автоматика бросала свой) ударило бы дважды
    if (byGM && !force && damageQuotaUsed(message)) {
      return ui.notifications.warn(`Урон по «${dmg.target.name}» от этой атаки уже применён другой карточкой.`);
    }
    // Снимок до удара — для отката ведущим кнопкой «Откатить» (PLAN 4.297)
    const hpBefore = actor.system.hp.value;
    const staBefore = actor.system.sta.value;
    const shieldBefore = actor.system.shield?.value ?? 0;
    const shieldEffectsBefore = actor.effects
      .filter(e => e.flags?.vedmak?.timed?.key === "shield" || e.flags?.vedmak?.maintain?.shield)
      .map(e => e.toObject());
    const adrenalineTempBefore = actor.type === "character" ? (actor.system.adrenaline?.tempHp ?? 0) : null;
    const deathPenaltyBefore = actor.system.deathSaves?.penalty ?? 0;
    const monsterArmorBefore = actor.type === "monster" ? (actor.system.armor ?? 0) : null;
    const armorBefore = snapshotArmorSp(actor);
    const critIdsBefore = new Set((actor.itemTypes.critWound ?? []).map(i => i.id));
    const effectIdsBefore = new Set(actor.effects.map(e => e.id));
    const wasDead = actor.statuses.has("dead");
    const wasDisoriented = actor.statuses.has("disoriented");
    const wasInvisible = actor.statuses.has("invisible");
    const wasFlying = actor.statuses.has("flying");
    const wasFallen = Boolean(actor.getFlag("vedmak", "fallen"));
    const targetTokBefore = dmg.target?.tokenUuid ? fromUuidSync(dmg.target.tokenUuid) : null;
    const flightTokenBefore = wasFlying && targetTokBefore?.documentName === "Token"
      ? {
          uuid: targetTokBefore.uuid,
          level: targetTokBefore._source?.level ?? targetTokBefore.level ?? null,
          elevation: Number(targetTokBefore._source?.elevation ?? targetTokBefore.elevation) || 0
        }
      : null;
    const otherAttacker = attacker && attacker !== actor ? attacker : null;
    const attackerAdrenalineBefore = attacker?.type === "character" ? (attacker.system.adrenaline?.value ?? 0) : null;
    const attackerHpBefore = otherAttacker ? otherAttacker.system.hp.value : null;
    const attackerAdrenTempBefore = otherAttacker?.type === "character" ? (otherAttacker.system.adrenaline?.tempHp ?? 0) : null;
    const attackerDeathPenBefore = otherAttacker ? (otherAttacker.system.deathSaves?.penalty ?? 0) : null;
    const attackerEffectIdsBefore = otherAttacker ? new Set(otherAttacker.effects.map(e => e.id)) : null;
    const attackerPoisonMetaBefore = otherAttacker
      ? otherAttacker.effects.filter(e => e.flags?.vedmak?.poisonMeta).map(e => e.toObject())
      : [];
    const attackerWasPoisoned = otherAttacker ? otherAttacker.statuses.has("poisoned") : false;
    const attackerWasDisoriented = otherAttacker ? otherAttacker.statuses.has("disoriented") : false;
    const attackerWasDead = otherAttacker ? otherAttacker.statuses.has("dead") : false;

    const rawReport = await serialByActor(actor, () => withDeferredFlight(actor, () => applyDamageToActor(actor, dmg)));
    const { forcedFlight, shieldAbsorbedAll, ...report } = rawReport;
    // Алхимия: отвары грифона и виверны, «Молния», убийства (включая смертельный бонус крита «Травма»)
    const dealt = Math.max(0, hpBefore - actor.system.hp.value);
    let droppedInvisibility = false;
    let coatSpentUndo = null;
    let critAdrenGained = 0;
    let rejuvStaGained = 0;

    if (!shieldAbsorbedAll) {
      // Расход одноразового яда на клинке — только если удар не был полностью поглощён Квеном
      if (dmg.coatSpent && attacker && dmg.weaponId) {
        const wItem = attacker.items.get(dmg.weaponId);
        if (wItem?.flags?.vedmak?.coat) {
          coatSpentUndo = { weaponId: wItem.id, coat: foundry.utils.deepClone(wItem.flags.vedmak.coat) };
          await wItem.unsetFlag("vedmak", "coat");
          report.lines.push("Яд с клинка израсходован.");
        }
      }
      // Укус или высасывание крови — для «Чёрной крови» ведьмака
      const bite = dmg.drain > 0 || /укус|клык/i.test(dmg.attackLabel ?? "");
      report.lines.push(...await alchemyAfterDamage(attacker, actor, {
        dealt, hpBefore, physical: !dmg.spell, bite,
        melee: !dmg.spell && !dmg.isRanged,
        crit: !!dmg.crit,
        diceCount: Number(dmg.diceCount) || 0
      }));
      // Ярость Варвара восполняется: нанёс или получил крит, нанёс смертельный удар (PLAN 4.355)
      if (dmg.crit && dmg.crit.wound !== undefined) {
        for (const [who, why] of [[actor, "получил крит"], [attacker, "нанёс крит"]]) {
          const line = who ? await rageGain(who, why) : null;
          if (line) report.lines.push(line);
        }
      } else if (attacker && hpBefore >= 0 && actor.system.hp.value < 0) {
        const line = await rageGain(attacker, "смертельный удар");
        if (line) report.lines.push(line);
      }
      const targetTok = dmg.target?.tokenUuid ? fromUuidSync(dmg.target.tokenUuid) : null;
      report.lines.push(...await flightAfterDamage(
        actor, dealt, {
          ...(forcedFlight ? { forced: true, reason: forcedFlight.reason } : {}),
          token: targetTok?.documentName === "Token" ? targetTok : null
        }
      ));
      report.lines.push(...await retaliateGlyph(attacker, actor, dealt));
      const invLines = await dropInvisibility(actor, "hit");
      droppedInvisibility = wasInvisible && !actor.statuses.has("invisible");
      report.lines.push(...invLines);
      if (dmg.dimeritium && !actor.effects.some(e => e.flags?.vedmak?.dimeritium)) {
        report.dimeritium = true;
        report.lines.push("Удар двимеритом: касание двимерита (кнопка ниже).");
      }
      // Высасывание крови: вампир восполняет ОК или ПЗ — не больше, чем цель потеряла; предел 10 ОК за сцену,
      // первое Высасывание в сцене — проверка Жажды. Ранил существо с кровью в Истинной форме — усиленная регенерация.
      if (attacker?.system.blood?.enabled && dealt > 0) {
        try {
          const markFed = getCombatHook("markFed");
          const drainAfterHit = getCombatHook("drainAfterHit");
          if (markFed) await markFed(attacker);
          if (dmg.drain > 0 && drainAfterHit) report.lines.push(...await drainAfterHit(attacker, Math.min(dmg.drain, dealt), dmg.drainMode));
        } catch (err) { console.error("vedmak | Высасывание крови", err); }
      }
      // Рунное слово «Омоложение» + Адреналин за крит: объединяем в один запрос обновления атакующего
      const attackerPatch = {};
      if (!dmg.spell && attacker && dealt > 0 && hpBefore > 0 && (actor.system.hp.value <= 0 || actor.statuses.has("dead"))) {
        const wItem = dmg.weaponId ? attacker.items?.get(dmg.weaponId) : null;
        const hasRejuv = !!dmg.rejuvenate || !!(wItem && weaponRunewords(wItem).some(r => r.fx.killRecoverSta));
        if (hasRejuv && attacker.system.sta) {
          const rec = Math.max(0, Number(attacker.system.derived?.rec ?? 0));
          const staCur = Number(attacker.system.sta.value ?? 0);
          const staMax = Number(attacker.system.sta.max ?? staCur);
          const gain = Math.min(rec, Math.max(0, staMax - staCur));
          if (gain > 0) {
            rejuvStaGained = gain;
            attackerPatch["system.sta.value"] = staCur + gain;
            report.lines.push(`Рунное слово «Омоложение»: ${attacker.name} восстанавливает +${gain} Вын (${staCur} → ${staCur + gain}).`);
          }
        }
      }
      if (dmg.crit && game.settings.get("vedmak", "adrenaline")) {
        if (attacker?.type === "character") {
          const max = attacker.system.stats.body.total;
          const before = attacker.system.adrenaline?.value ?? 0;
          const step = adrenalinePerCrit(attacker);
          const value = Math.min(max, before + step);
          critAdrenGained = value - before;
          if (value !== before) attackerPatch["system.adrenaline.value"] = value;
          report.lines.push(`${attacker.name}: ${critAdrenGained > 0 ? `+${critAdrenGained} ` : ""}кость адреналина (${value}/${max})${step > 1 ? " · Лес Марибора ×2" : ""}.`);
        }
      }
      if (Object.keys(attackerPatch).length) await attacker.update(attackerPatch);
    }
    // Второе дыхание (корник, стр. 175): при падении ПЗ < 0 (не мёртв) и наличии адреналина — кнопка мгновенного восстановления
    if (actor.type === "character" && game.settings.get("vedmak", "adrenaline")
      && actor.system.hp.value < 0 && !actor.statuses.has("dead") && (actor.system.adrenaline?.value ?? 0) > 0) {
      report.adrenalineSurge = { dice: actor.system.adrenaline.value };
      report.lines.push(`Адреналин (${actor.system.adrenaline.value} кост.): доступно «Второе дыхание» (кнопка ниже).`);
    }
    // Реакция «Превозмогание» (хоумрул, стр. 4): при получении смертельного урона — восстановить Вын и Решимость на Отдых
    if (dealt > 0 && ctOpt("reactions") && hasTechnique(actor, "overcome")) {
      const ov = findTechnique(actor, "overcome");
      if (ov) {
        report.ctOvercome = { itemId: ov.id, label: ov.name, rec: actor.system.derived?.rec ?? 0 };
        report.lines.push(`Реакция «${ov.name}»: можно восстановить +${report.ctOvercome.rec} Вын и Решимости (кнопка ниже).`);
      }
    }
    // Поверженное чудовище с несобранной добычей: кнопка «Разделать / Обыскать» прямо на карточке урона (PLAN 4.296)
    if (actor.type === "monster" && (actor.system.hp.value <= 0 || actor.statuses.has("dead"))) {
      const unharvested = (actor.system.loot ?? []).filter(l => !l.taken && l.name).length;
      if (unharvested > 0) {
        report.canHarvest = true;
        report.harvestCount = unharvested;
        report.lines.push("Существо повержено — доступна разделка и добыча (кнопка ниже).");
      }
    }

    const removedShieldEffects = shieldEffectsBefore
      .filter(e => !actor.effects.has(e._id))
      .map(({ _id, ...rest }) => rest);
    const armorDeltas = diffArmorSp(actor, armorBefore);
    const markedDead = !wasDead && actor.statuses.has("dead");
    const droppedFlying = wasFlying && !actor.statuses.has("flying");
    const attackerCreatedEffectIds = otherAttacker && attackerEffectIdsBefore
      ? otherAttacker.effects.filter(e => !attackerEffectIdsBefore.has(e.id)).map(e => e.id)
      : [];
    const attackerRemovedPoisonMeta = otherAttacker
      ? attackerPoisonMetaBefore.filter(e => !otherAttacker.effects.has(e._id)).map(({ _id, ...rest }) => rest)
      : [];
    const attackerHpLost = otherAttacker && Number.isFinite(attackerHpBefore)
      ? Math.max(0, attackerHpBefore - otherAttacker.system.hp.value) : 0;
    const attackerTempLost = otherAttacker?.type === "character" && Number.isFinite(attackerAdrenTempBefore)
      ? Math.max(0, attackerAdrenTempBefore - (otherAttacker.system.adrenaline?.tempHp ?? 0)) : 0;
    const attackerDeathPenAdded = otherAttacker && Number.isFinite(attackerDeathPenBefore)
      ? Math.max(0, (otherAttacker.system.deathSaves?.penalty ?? 0) - attackerDeathPenBefore) : 0;
    const attackerRetaliate = otherAttacker && (attackerHpLost > 0 || attackerTempLost > 0 || attackerDeathPenAdded > 0
      || (attackerWasDisoriented && !otherAttacker.statuses.has("disoriented"))
      || (!attackerWasDead && otherAttacker.statuses.has("dead")))
      ? {
          hpBefore: attackerHpBefore,
          hpLost: attackerHpLost,
          tempHpLost: attackerTempLost,
          deathPenAdded: attackerDeathPenAdded,
          clearedDisoriented: attackerWasDisoriented && !otherAttacker.statuses.has("disoriented"),
          markedDead: !attackerWasDead && otherAttacker.statuses.has("dead")
        }
      : null;
    const attackerBlackBlood = Boolean(otherAttacker && !attackerWasPoisoned && otherAttacker.statuses.has("poisoned")
      && otherAttacker.effects.some(e => !attackerEffectIdsBefore.has(e.id) && e.flags?.vedmak?.poisonMeta?.name === "Чёрная кровь"));
    const undo = {
      hp: hpBefore,
      sta: staBefore,
      shield: shieldBefore,
      removedShieldEffects,
      adrenalineTemp: adrenalineTempBefore,
      deathPenalty: deathPenaltyBefore,
      monsterArmor: monsterArmorBefore,
      armorDeltas,
      createdCritIds: (actor.itemTypes.critWound ?? []).filter(i => !critIdsBefore.has(i.id)).map(i => i.id),
      createdEffectIds: actor.effects.filter(e => !effectIdsBefore.has(e.id)).map(e => e.id),
      wasDead,
      markedDead,
      wasDisoriented,
      wasFlying,
      droppedFlying,
      flightTokenBefore: droppedFlying ? flightTokenBefore : null,
      wasFallen,
      droppedInvisibility,
      coatSpent: coatSpentUndo,
      attackerUuid: attacker?.token?.uuid ?? attacker?.uuid ?? null,
      attackerAdrenaline: attackerAdrenalineBefore,
      attackerRetaliate,
      attackerCreatedEffectIds,
      attackerRemovedPoisonMeta,
      attackerWasPoisoned,
      attackerBlackBlood,
      critAdrenGained,
      rejuvStaGained,
      extraAdren: Number(dmg.extraAdren) || 0,
      extraAdrenSta: Number(dmg.extraAdrenSta) || 0
    };

    const data = { ...dmg, applied: true, reverted: false, report };
    const content = await renderTemplate("systems/vedmak/templates/chat/damage.hbs", data);
    await message.update({ content, "flags.vedmak.damage.applied": true, "flags.vedmak.damage.reverted": false,
      "flags.vedmak.damage.report": report, "flags.vedmak.damage.undo": undo });
  } finally {
    applyingMessages.delete(messageId);
  }
}, { lockKey: ({ messageId }) => (messageId ? String(messageId) : null) });

/** Откат применённого урона (только ведущий): возвращает ПЗ, Вын, щит, ПБ брони, крит-ранения и статусы. */
registerGMHandler("undoDamage", async ({ messageId }, userId) => {
  if (!game.users.get(userId)?.isGM) return;
  const message = game.messages.get(messageId);
  const dmg = message?.flags?.vedmak?.damage;
  if (!dmg?.applied || dmg.reverted || !dmg.undo) return;
  const actor = actorOfRef(dmg.target);
  if (!actor) return ui.notifications.warn("Цель урона не найдена.");
  const u = dmg.undo;

  await serialByActor(actor, async () => {
    const patch = { "system.hp.value": u.hp, "system.sta.value": u.sta };
    if ("shield" in actor.system && Number.isFinite(u.shield)) patch["system.shield.value"] = u.shield;
    if (actor.type === "character" && Number.isFinite(u.adrenalineTemp)) patch["system.adrenaline.tempHp"] = u.adrenalineTemp;
    if ("deathSaves" in actor.system && Number.isFinite(u.deathPenalty)) patch["system.deathSaves.penalty"] = u.deathPenalty;
    if (actor.type === "monster" && Number.isFinite(u.monsterArmor)) patch["system.armor"] = u.monsterArmor;
    if (u.wasFallen === false && actor.getFlag("vedmak", "fallen") !== undefined) patch["flags.vedmak.fallen"] = _del;
    if (u.wasFortitude) patch["flags.vedmak.fortitude"] = u.fortitudeBefore ?? _del;
    // Аудит R3 (MECH-8): откат Вын не лечит отваром Сирены; откат ПЗ не запускает Бессмертие и Глиф восстановления
    await actor.update(patch, { vedmakNoSirenHeal: true, vedmakUndoDamage: true, vedmakNoHealGlyph: true });

    await undoArmorWear(actor, u.armorDeltas);

    const critsToDel = (u.createdCritIds ?? []).filter(id => actor.items.has(id));
    if (critsToDel.length) await actor.deleteEmbeddedDocuments("Item", critsToDel);

    // Запоминаем до удаления эффектов: createdEffectIds содержит сам эффект статуса «dead», иначе проверка после удаления не сработает
    const shouldClearDead = u.markedDead ?? (!u.wasDead && actor.statuses.has("dead"));

    const effectsToDel = (u.createdEffectIds ?? []).filter(id => actor.effects.has(id));
    if (effectsToDel.length) await actor.deleteEmbeddedDocuments("ActiveEffect", effectsToDel);
    if (u.removedShieldEffects?.length) {
      const hasShieldEff = actor.effects.some(e => e.flags?.vedmak?.timed?.key === "shield" || e.flags?.vedmak?.maintain?.shield);
      if (!hasShieldEff) await actor.createEmbeddedDocuments("ActiveEffect", u.removedShieldEffects);
    }

    if (shouldClearDead) {
      if (actor.statuses.has("dead")) await actor.toggleStatusEffect("dead", { active: false });
      await Promise.all(game.combats.map(c => {
        const ids = c.combatants.filter(x => x.actor === actor && x.defeated).map(x => ({ _id: x.id, defeated: false }));
        return ids.length ? c.updateEmbeddedDocuments("Combatant", ids) : null;
      }));
    }
    if (u.wasDisoriented && !actor.statuses.has("disoriented")) {
      await actor.toggleStatusEffect("disoriented", { active: true });
    }
    if (u.droppedInvisibility && !actor.statuses.has("invisible")) {
      await actor.toggleStatusEffect("invisible", { active: true });
    }
    if (u.droppedFlying) {
      if (u.flightTokenBefore?.uuid) {
        const tok = fromUuidSync(u.flightTokenBefore.uuid);
        if (tok?.documentName === "Token") {
          const tokPatch = { elevation: Number(u.flightTokenBefore.elevation) || 0 };
          if (u.flightTokenBefore.level) tokPatch.level = u.flightTokenBefore.level;
          await tok.update(tokPatch, { animate: false }).catch(() => {});
        }
      }
      if (!actor.statuses.has("flying")) {
        await actor.toggleStatusEffect("flying", { active: true });
      }
    }
  });

  if (u.attackerUuid) {
    const atk = resolveActor(u.attackerUuid);
    if (atk) {
      await serialByActor(atk, async () => {
        const atkPatch = {};
        if (atk.type === "character") {
          const curAdr = Number(atk.system.adrenaline?.value ?? 0);
          const maxAdr = atk.system.stats?.body?.total ?? 20;
          if (u.critAdrenGained !== undefined || u.extraAdren) {
            const deltaAdr = (Number(u.extraAdren) || 0) - (Number(u.critAdrenGained) || 0);
            const nextAdr = Math.max(0, Math.min(maxAdr, curAdr + deltaAdr));
            if (nextAdr !== curAdr) atkPatch["system.adrenaline.value"] = nextAdr;
            const staDelta = (Number(u.extraAdrenSta) || 0) - (Number(u.rejuvStaGained) || 0);
            if (staDelta !== 0) {
              const curSta = Number(atk.system.sta?.value ?? 0);
              const maxSta = Number(atk.system.sta?.max ?? curSta);
              const nextSta = Math.max(0, Math.min(maxSta, curSta + staDelta));
              if (nextSta !== curSta) atkPatch["system.sta.value"] = nextSta;
            }
          } else {
            if (Number.isFinite(u.attackerAdrenaline) && curAdr !== u.attackerAdrenaline) {
              atkPatch["system.adrenaline.value"] = u.attackerAdrenaline;
            }
            if (u.rejuvStaGained > 0) {
              const curSta = Number(atk.system.sta?.value ?? 0);
              const nextSta = Math.max(0, curSta - Number(u.rejuvStaGained));
              if (nextSta !== curSta) atkPatch["system.sta.value"] = nextSta;
            }
          }
        }
        // Откат отдачи по атакующему: «Возмездие» (глиф), «Отвар из лешего», «Чёрная кровь», «Сорокопут»
        const ret = u.attackerRetaliate;
        if (ret && atk !== actor) {
          if (ret.hpLost > 0) {
            const curHp = Number(atk.system.hp?.value ?? 0);
            const maxCap = Math.max(Number(ret.hpBefore ?? curHp), Number(atk.system.hp?.max ?? curHp));
            atkPatch["system.hp.value"] = Math.min(maxCap, curHp + ret.hpLost);
          }
          if (atk.type === "character" && ret.tempHpLost > 0) {
            atkPatch["system.adrenaline.tempHp"] = Number(atk.system.adrenaline?.tempHp ?? 0) + ret.tempHpLost;
          }
          if ("deathSaves" in atk.system && ret.deathPenAdded > 0) {
            atkPatch["system.deathSaves.penalty"] = Math.max(0, (atk.system.deathSaves?.penalty ?? 0) - ret.deathPenAdded);
          }
        }
        if (Object.keys(atkPatch).length) {
          await atk.update(atkPatch, { vedmakNoSirenHeal: true, vedmakUndoDamage: true, vedmakNoHealGlyph: true });
        }
        if (atk !== actor) {
          const atkEffectsToDel = (u.attackerCreatedEffectIds ?? []).filter(id => atk.effects.has(id));
          if (atkEffectsToDel.length) await atk.deleteEmbeddedDocuments("ActiveEffect", atkEffectsToDel);
          if (u.attackerBlackBlood && !u.attackerWasPoisoned && atk.statuses.has("poisoned")) {
            await atk.toggleStatusEffect("poisoned", { active: false });
          }
          if (u.attackerRemovedPoisonMeta?.length && !atk.effects.some(e => e.flags?.vedmak?.poisonMeta)) {
            await atk.createEmbeddedDocuments("ActiveEffect", u.attackerRemovedPoisonMeta);
          }
          if (ret?.clearedDisoriented && !atk.statuses.has("disoriented")) {
            await atk.toggleStatusEffect("disoriented", { active: true });
          }
          if (ret?.markedDead) {
            if (atk.statuses.has("dead")) await atk.toggleStatusEffect("dead", { active: false });
            await Promise.all(game.combats.map(c => {
              const ids = c.combatants.filter(x => x.actor === atk && x.defeated).map(x => ({ _id: x.id, defeated: false }));
              return ids.length ? c.updateEmbeddedDocuments("Combatant", ids) : null;
            }));
          }
        }
      });
    }
    if (u.coatSpent?.weaponId && u.coatSpent?.coat) {
      const weapon = atk?.items?.get(u.coatSpent.weaponId);
      if (weapon && !weapon.flags?.vedmak?.coat) {
        await weapon.setFlag("vedmak", "coat", u.coatSpent.coat);
      }
    }
  }

  const nextReport = foundry.utils.deepClone(dmg.report ?? { lines: [] });
  nextReport.canHarvest = false;
  nextReport.deathSave = false;
  nextReport.steelSave = null;
  nextReport.adrenalineSurge = null;
  nextReport.stunSave = null;
  nextReport.lines = [...(nextReport.lines ?? []), `Откат ведущего: ПЗ → ${u.hp}, Вын → ${u.sta}, броня и эффекты восстановлены.`];
  const data = { ...dmg, applied: true, reverted: true, report: nextReport };
  const content = await renderTemplate("systems/vedmak/templates/chat/damage.hbs", data);
  await message.update({ content, "flags.vedmak.damage.reverted": true, "flags.vedmak.damage.report": nextReport });
  if (dmg.defenseMessageId) {
    const defMsg = game.messages.get(dmg.defenseMessageId);
    if (defMsg) ui.chat?.updateMessage(defMsg)?.catch?.(() => {});
    for (const m of unappliedDamageForDefense(dmg.defenseMessageId, message.id)) {
      ui.chat?.updateMessage(m)?.catch?.(() => {});
    }
  }
  ui.notifications?.info?.(`Урон по «${actor.name}» откачен.`);
}, { gmOnly: true, lockKey: ({ messageId }) => messageId || null }); // аудит R3 (SEC-17): двойной клик не откатывает дважды

/** Кнопка «Откатить» на применённой карточке урона (ведущий). */
export async function requestUndoDamage(message) {
  if (!game.user.isGM) return ui.notifications.warn("Откатить применённый урон может только ведущий.");
  const dmg = message?.flags?.vedmak?.damage;
  if (!dmg?.applied) return ui.notifications.info("Урон ещё не применялся.");
  if (dmg.reverted) return ui.notifications.info("Урон уже откачен.");
  if (!dmg.undo) return ui.notifications.warn("У этой карточки нет снимка до удара (создана до 4.15.0).");
  return asGM("undoDamage", { messageId: message.id });
}

/**
 * Карточку урона игрок создаёт сам, поэтому ведущий сверяет её цепочку: защита — настоящая карточка, её создал владелец
 * защитника (или ведущий), в ней те же атакующий и цель и разрешён урон, а по этой защите ещё не применяли другой урон.
 * Так нельзя ударить того, кто не защищался от этой атаки, и нельзя применить урон дважды разными карточками
 * (кроме добавочных попаданий разделяющегося боеприпаса).
 */
export function damageChainValid(message, dmg, attacker, target) {
  if (dmg.swarmMessageId && Number.isInteger(dmg.swarmRow)) {
    const swMsg = game.messages.get(dmg.swarmMessageId);
    const sw = swMsg?.flags?.vedmak?.swarmVolley;
    const row = sw?.rows?.[dmg.swarmRow];
    if (!swMsg?.author?.isGM || !row || actorOfRef(row) !== attacker) return false;
    if (sw.target && (sw.target.tokenUuid || sw.target.actorUuid) && actorOfRef(sw.target) !== target) return false;
    for (const m of game.messages ?? []) {
      if (m.id === message.id) continue;
      const d = m.flags?.vedmak?.damage;
      if (d?.swarmMessageId === dmg.swarmMessageId && d.swarmRow === dmg.swarmRow && d.applied && !d.reverted) return false;
    }
    return true;
  }
  const defMsg = game.messages.get(dmg.defenseMessageId);
  const def = defMsg?.flags.vedmak?.defense;
  if (!def?.canDamage) return false;
  if (actorOfRef(def.defender) !== target || actorOfRef(def.attack?.attacker) !== attacker) return false;
  if (!(defMsg.author?.isGM || userOwnsAny(defMsg.author?.id, target))) return false;
  return appliedDamageCount(defMsg, message.id) < allowedHits(def);
}

/** Состояния, которые карточка урона игрока не может наложить сама (их даёт только расчёт ведущего). */
const FORBIDDEN_DAMAGE_STATUSES = new Set(["dead", "dying", "defeated"]);

/**
 * Проверка карточки урона, созданной игроком (аудит R3, SEC-7). Полностью пересчитать урон на стороне ведущего нельзя
 * (у расчёта десятки входов с клиента), поэтому ловим подделку по границам:
 * - урон и потеря Вын не больше суммы бросков карточки с самым большим возможным множителем (голова ×3, сильная
 *   атака ×2, уязвимость ×2) и запасом на бонус крита;
 * - уровень крита — тот же, что дала карточка защиты, а рана — из таблицы этого уровня;
 * - эффекты — настоящие состояния, но не «мёртв»; износ брони — 0…6 на часть тела;
 * - яд с клинка — только если он действительно на оружии атакующего.
 * @returns {object|null} очищенная копия данных урона или null — карточка подделана
 */
export function sanitizePlayerDamage(message, dmg, attacker) {
  const final = Math.max(0, Number(dmg.final) || 0);
  const staLoss = Math.max(0, Number(dmg.staLoss) || 0);
  const rolls = (message.rolls ?? []).filter(r => !(r.dice ?? []).some(d => d.faces === 100));
  const rollSum = rolls.reduce((s, r) => s + Math.max(0, Number(r.total) || 0), 0);
  if ((final > 0 || staLoss > 0) && !rolls.length) return null;
  if (final > rollSum * 12 + 80 || staLoss > rollSum * 2 + 40) return null;
  const def = game.messages.get(dmg.defenseMessageId)?.flags?.vedmak?.defense;
  const critLevel = def?.critLevel ?? null;
  if (dmg.crit) {
    // Уровень раны может быть ниже уровня защиты (колющий крит по конечности снижается на ступень), но не выше
    const tiers = Object.keys(CRIT_LEVELS);
    const lv = tiers.indexOf(dmg.crit.level);
    if (!critLevel || lv < 0 || lv > tiers.indexOf(critLevel)) return null;
    if (dmg.crit.wound && CRIT_WOUNDS[dmg.crit.wound]?.level !== dmg.crit.level) return null;
    if (Number(dmg.crit.bonus) > (CRIT_LEVELS[critLevel]?.spiritBonus ?? 20) * 2) return null;
  }
  const validStatus = id => CONFIG.statusEffects.some(e => e.id === id);
  const effects = (Array.isArray(dmg.effects) ? dmg.effects : [])
    .filter(e => e && validStatus(e.status) && !FORBIDDEN_DAMAGE_STATUSES.has(e.status));
  const ablate = Math.max(0, Math.min(12, Math.floor(Number(dmg.ablate) || 0)));
  const wear = Array.isArray(dmg.wear)
    ? dmg.wear.slice(0, 7).map(w => ({ ...w, amount: Math.max(0, Math.min(6, Math.floor(Number(w?.amount) || 0))) }))
    : dmg.wear;
  const weapon = dmg.weaponId ? attacker?.items?.get(dmg.weaponId) : null;
  const coat = weapon?.flags?.vedmak?.coat;
  const coatMeta = dmg.coatMeta && coat && coat.name === dmg.coatMeta.name
    ? { ...dmg.coatMeta, dc: Math.min(Number(dmg.coatMeta.dc) || 15, Math.max(15, Number(coat.poisonDc) || 15)) }
    : null;
  return { ...dmg, final, staLoss, ablate, effects, wear, coatMeta, coatSpent: !!(dmg.coatSpent && coat) };
}

/** Сколько попаданий даёт одна защита: разделяющийся боеприпас — до 1 + min(split, превышение). */
function allowedHits(def) {
  const split = def.attack?.weapon?.ammo?.split ?? 0;
  // «Двойной выстрел» (PLAN 4.354): второй снаряд — ещё одно попадание
  const doubleShot = def.attack?.tree?.key === "doubleShot" ? 1 : 0;
  return 1 + doubleShot + (split && !def.fixedLocation ? Math.min(split, Math.max(0, def.margin ?? 0)) : 0);
}

/** Ленивый O(1)-индекс карточек урона по defenseMessageId (убирает O(M²) обход game.messages). */
const damageByDefense = new Map();
const appliedByDefense = new Map();
const defenseOfDamage = new Map();
let damageIndexReady = false;

function indexDamageMessage(msg) {
  if (!msg?.id) return;
  const prevDef = defenseOfDamage.get(msg.id);
  const dmg = msg.flags?.vedmak?.damage;
  const defId = dmg?.defenseMessageId || null;
  if (prevDef && prevDef !== defId) {
    const prevAll = damageByDefense.get(prevDef);
    if (prevAll) { prevAll.delete(msg.id); if (!prevAll.size) damageByDefense.delete(prevDef); }
    const prevApp = appliedByDefense.get(prevDef);
    if (prevApp) { prevApp.delete(msg.id); if (!prevApp.size) appliedByDefense.delete(prevDef); }
    defenseOfDamage.delete(msg.id);
  }
  if (!defId) return;
  defenseOfDamage.set(msg.id, defId);
  let all = damageByDefense.get(defId);
  if (!all) damageByDefense.set(defId, all = new Set());
  all.add(msg.id);
  if (dmg.applied && !dmg.reverted) {
    let app = appliedByDefense.get(defId);
    if (!app) appliedByDefense.set(defId, app = new Set());
    app.add(msg.id);
  } else {
    const app = appliedByDefense.get(defId);
    if (app) { app.delete(msg.id); if (!app.size) appliedByDefense.delete(defId); }
  }
}

function unindexDamageMessage(msgId) {
  const defId = defenseOfDamage.get(msgId);
  if (!defId) return;
  defenseOfDamage.delete(msgId);
  const all = damageByDefense.get(defId);
  if (all) { all.delete(msgId); if (!all.size) damageByDefense.delete(defId); }
  const app = appliedByDefense.get(defId);
  if (app) { app.delete(msgId); if (!app.size) appliedByDefense.delete(defId); }
}

function ensureDamageIndex() {
  if (damageIndexReady) return;
  damageIndexReady = true;
  for (const m of game.messages ?? []) indexDamageMessage(m);
}

Hooks.on("createChatMessage", msg => { if (damageIndexReady) indexDamageMessage(msg); });
Hooks.on("updateChatMessage", msg => { if (damageIndexReady) indexDamageMessage(msg); });
Hooks.on("deleteChatMessage", msg => { if (damageIndexReady && msg?.id) unindexDamageMessage(msg.id); });

/** Неприменённые соседние карточки урона по той же защите (для перерисовки без O(M) обхода). */
export function unappliedDamageForDefense(defId, exceptId = null) {
  if (!defId) return [];
  ensureDamageIndex();
  const all = damageByDefense.get(defId);
  if (!all?.size) return [];
  const out = [];
  for (const id of [...all]) {
    if (id === exceptId) continue;
    const m = game.messages.get(id);
    if (!m) { unindexDamageMessage(id); continue; }
    if (m.flags.vedmak?.damage?.defenseMessageId === defId && !m.flags.vedmak.damage.applied) out.push(m);
  }
  return out;
}

/** Сколько карточек урона по этой защите уже применено или применяется сейчас (кроме exceptId). */
function appliedDamageCount(defMsg, exceptId) {
  ensureDamageIndex();
  let applied = 0;
  const appSet = appliedByDefense.get(defMsg.id);
  if (appSet?.size) {
    for (const id of [...appSet]) {
      if (id === exceptId) continue;
      const m = game.messages.get(id);
      if (!m) { unindexDamageMessage(id); continue; }
      const d = m.flags.vedmak?.damage;
      if (d?.defenseMessageId === defMsg.id && d.applied && !d.reverted) applied++;
    }
  }
  // Карточки в работе у ведущего: флаг applied у них ставится только в конце
  for (const id of applyingMessages) {
    if (id === exceptId) continue;
    const dmg = game.messages.get(id)?.flags.vedmak?.damage;
    if (dmg?.defenseMessageId === defMsg.id && !dmg.applied) applied++;
  }
  return applied;
}

/** Применён ли уже хоть один урон по этой карточке защиты. */
export function defenseDamageApplied(defMsg) {
  return !!defMsg && appliedDamageCount(defMsg, null) > 0;
}

/** Применены ли все допустимые попадания по этой карточке защиты (с учётом разделяющихся боеприпасов). */
export function defenseDamageComplete(defMsg) {
  const def = defMsg?.flags?.vedmak?.defense;
  if (!def) return false;
  return appliedDamageCount(defMsg, null) >= allowedHits(def);
}

/**
 * Урон по защите этой карточки уже применён полностью (с учётом добавочных попаданий) — ещё одна карточка дала бы
 * второй урон. Карточка без защиты (или защита удалена) — не считается.
 */
export function damageQuotaUsed(message) {
  const dmg = message?.flags?.vedmak?.damage;
  const defMsg = dmg?.defenseMessageId ? game.messages.get(dmg.defenseMessageId) : null;
  const def = defMsg?.flags.vedmak?.defense;
  if (!def) return false;
  return appliedDamageCount(defMsg, message.id) >= allowedHits(def);
}

/**
 * Может ли отправитель менять статус цели. Ведущий и владелец цели — всегда. Остальным — только по карточке защиты
 * (messageId), которую можно проверить на стороне ведущего:
 *  • попадание: статус от приёма атаки (сбить с ног и т.п.) просит владелец атакующего, цель — защитник карточки;
 *  • успешное парирование: «ошеломлён» на атакующем просит владелец защитника, а атакующий — из настоящей карточки атаки.
 * Карточку защиты создаёт владелец защитника (или ведущий), поэтому подделать её на чужого защитника нельзя.
 */
function canSetStatus(userId, actor, status, active, card) {
  if (userOwnsAny(userId, actor)) return true;
  const def = card?.flags.vedmak?.defense;
  if (def?.kind !== "defense") return false;
  const defender = actorOfRef(def.defender);
  if (!defender || !userOwnsAny(card.author?.id, defender)) return false;
  if (!active) {
    return !!(def.hit && status && def.attack?.hitRemoveStatuses?.includes(status) && defender === actor
      && userOwnsAny(userId, actorOfRef(def.attack.attacker)));
  }
  if (def.hit) {
    return !!status && (status === def.attack?.hitStatus || status === def.attack?.hitStatus2) && defender === actor
      && userOwnsAny(userId, actorOfRef(def.attack.attacker));
  }
  const isShrikeBlock = (def.defense === "block" || def.defense === "brawlBlock")
    && !def.attack?.isRanged && !def.attack?.spell
    && defender.effects.some(e => e.active && e.flags?.vedmak?.shrike);
  if ((def.defense !== "parry" && !isShrikeBlock) || status !== "staggered" || !userOwnsAny(userId, defender)) return false;
  const atkId = String(def.attackMessageId ?? "");
  if (atkId.includes(":sw:")) {
    const [parentId, rowIdxRaw] = atkId.split(":sw:");
    const sw = game.messages.get(parentId)?.flags.vedmak?.swarmVolley;
    const row = sw?.rows?.[Number(rowIdxRaw)];
    return Boolean(row && actorOfRef(row) === actor);
  }
  const attack = game.messages.get(atkId)?.flags.vedmak?.attack;
  return attack?.kind === "attack" && actorOfRef(attack.attacker) === actor;
}

/** Статусы от приёма, которые ведущий накладывает прямо сейчас: «карточка.статус». */
const applyingHitStatus = new Set();

/** Статус от приёма атаки по карточке защиты: тот же защитник, попадание, статус из атаки. */
function hitStatusOfCard(card, actor, status) {
  const def = card?.flags.vedmak?.defense;
  return !!(def?.kind === "defense" && def.hit && status
    && (status === def.attack?.hitStatus || status === def.attack?.hitStatus2) && actorOfRef(def.defender) === actor);
}

registerGMHandler("setStatus", async ({ uuid, status, active, statuses, messageId }, userId) => {
  const actor = resolveActor(uuid);
  if (!actor) return;
  const reqList = Array.isArray(statuses) && statuses.length
    ? statuses.map(s => ({ status: s?.status, active: !!s?.active })).filter(s => s.status && CONFIG.statusEffects.some(e => e.id === s.status))
    : (status && CONFIG.statusEffects.some(s => s.id === status) ? [{ status, active: !!active }] : []);
  if (!reqList.length) return;
  const resolvedCard = messageId
    ? (game.messages.get(messageId) ?? await findRecentMessage(m => m.id === messageId, { tries: 4, delayMs: 80 }))
    : null;
  const allowed = [];
  for (const req of reqList) {
    if (!canSetStatus(userId, actor, req.status, req.active, resolvedCard)) {
      console.warn(`vedmak | отклонена смена статуса от ${game.users.get(userId)?.name ?? userId}`);
      continue;
    }
    allowed.push(req);
  }
  if (!allowed.length) return;

  const toAdd = [];
  const toRemove = [];
  const hitAppliedPatch = {};
  const activeHitKeys = [];

  for (const req of allowed) {
    const card = req.active ? resolvedCard : null;
    if (hitStatusOfCard(card, actor, req.status)) {
      const key = `${messageId}.${req.status}`;
      if (card.flags.vedmak.defense.hitStatusApplied?.[req.status] || applyingHitStatus.has(key)) continue;
      applyingHitStatus.add(key);
      activeHitKeys.push(key);
      const rounds = card.flags.vedmak.defense.attack?.hitStatusRounds;
      toAdd.push({
        status: req.status,
        rounds: rounds && req.status === card.flags.vedmak.defense.attack.hitStatus ? rounds : ""
      });
      hitAppliedPatch[`flags.vedmak.defense.hitStatusApplied.${req.status}`] = true;
    } else if (req.active) {
      toAdd.push({ status: req.status, rounds: "" });
    } else {
      toRemove.push(req.status);
    }
  }

  try {
    if (toAdd.length) await applyStatusEffectsBatch(actor, toAdd);
    if (toRemove.length) {
      const rmSet = new Set(toRemove);
      const delIds = actor.effects
        .filter(e => e.statuses?.size === 1 && [...e.statuses].some(s => rmSet.has(s)))
        .map(e => e.id);
      if (delIds.length) await actor.deleteEmbeddedDocuments("ActiveEffect", delIds).catch(() => {});
      for (const st of toRemove) {
        if (actor.statuses.has(st)) await actor.toggleStatusEffect(st, { active: false });
      }
    }
    if (resolvedCard && Object.keys(hitAppliedPatch).length) {
      await resolvedCard.update(hitAppliedPatch);
    }
  } finally {
    for (const key of activeHitKeys) applyingHitStatus.delete(key);
  }
});

/** Статусы от приёма по этой карточке защиты уже наложены (все). */
export function hitStatusDone(message) {
  const def = message?.flags?.vedmak?.defense;
  const list = [def?.attack?.hitStatus, def?.attack?.hitStatus2].filter(Boolean);
  return !!list.length && list.every(s => def.hitStatusApplied?.[s]);
}

/** Кнопка «Применить». */
export async function requestApplyDamage(message) {
  const dmg = message.flags.vedmak?.damage;
  if (!dmg) return;
  if (dmg.applied) return ui.notifications.info("Урон уже применён.");
  if (applyingMessages.has(message.id)) return;
  const target = actorOfRef(dmg.target);
  const attacker = actorOfRef(dmg.attacker);
  if (!game.user.isGM && !target?.isOwner && !attacker?.isOwner) {
    return ui.notifications.warn("Применить урон может ведущий, атакующий или владелец цели.");
  }
  // По этой защите урон уже применён другой карточкой (автоматика успела раньше): игроку — отказ, ведущему — вопрос
  let force = false;
  if (damageQuotaUsed(message)) {
    const what = `Урон по «${dmg.target.name}» от этой атаки уже применён другой карточкой.`;
    if (!(await allowRepeat(what, "Применить и эту карточку — второй урон?"))) return;
    force = true;
  }
  return asGM("applyDamage", { messageId: message.id, force });
}

registerCombatHook("applyDamageToActor", applyDamageToActor);
registerCombatHook("serialByActor", serialByActor);
