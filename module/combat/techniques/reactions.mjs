// Экономика реакций, ограничение Изменения позиции, оплата доп. реакций (Реа / Адреналин / Удача)
// и активация боевых приёмов-реакций (хоумрул «Боевые приёмы», стр. 1, 3–6).

import { ctNorm, ctEnabled, ctOpt } from "../../config/combat-techniques.mjs";
import { SKILLS } from "../../config/skills.mjs";
import { postCard } from "../../core/cards.mjs";
import { combatantFor, currentTargets, isReadyWeapon, resolveActor } from "../common.mjs";
import { playSound } from "../../fx/sounds.mjs";
import { esc, refuse, defaultMessageMode } from "../../util.mjs";
import {
  TECH_NAME_ALIASES, hasTechnique, findTechnique, hasTwoDifferentWeapons, hasWeaponAndShield, hasArmorEnhancement
} from "./common.mjs";

const SYS = "vedmak";

/** Контратакующие и ответные боевые приёмы-реакции: запуск реальной атаки или приёма захвата. */
const COUNTER_REACTIONS = {
  parryAndRiposte: { mode: "weapon",  attackType: "fast" },
  blockAndStrike:  { mode: "weapon",  attackType: "fast",   preferOneHand: true },
  counterattack:   { mode: "unarmed", attackType: "punch" },
  dualParryStrike: { mode: "weapon",  attackType: "fast",   preferSecondary: true },
  secretStrike:    { mode: "weapon",  attackType: "fast",   preferTwoHand: true },
  dancingStrike:   { mode: "weapon",  attackType: "fast" },
  mercilessStrike: { mode: "weapon",  attackType: "strong", unarmedFallback: "punchStrong" },
  hipThrow:        { mode: "unarmed", attackType: "trip",   grappleAttackType: "throw" },
  masterGrappling: { mode: "unarmed", attackType: "pin" },
  swordGrappling:  { mode: "weapon",  attackType: "disarm", unarmedFallback: "grapple" }
};

/** Определить канонический ключ приёма по `system.key` или названию предмета. */
function resolveTechniqueKey(item) {
  if (item?.system?.key) return item.system.key;
  const nm = ctNorm(item?.name);
  if (!nm) return "";
  for (const [k, aliases] of Object.entries(TECH_NAME_ALIASES)) {
    if (aliases.includes(nm)) return k;
  }
  return "";
}

/** Подобрать источник и вид атаки для контратакующей реакции актёра. */
function pickCounterAttack(actor, spec, { weaponId = "", excludeWeaponId = "", targets = [] } = {}) {
  const targetActor = resolveActor(targets?.[0]?.tokenUuid ?? targets?.[0]?.actorUuid);
  const inGrapple = !!(actor?.statuses?.has("grappled") || targetActor?.statuses?.has("grappled"));
  const melees = (actor.itemTypes?.weapon ?? [])
    .filter(w => !w.system?.isRanged && isReadyWeapon(actor, w))
    .sort((a, b) => a.sort - b.sort);
  const explicit = weaponId ? melees.find(w => w.id === weaponId) : null;
  if (spec.mode === "unarmed" && !explicit) {
    const attackType = inGrapple && spec.grappleAttackType ? spec.grappleAttackType : spec.attackType;
    return { source: { kind: "unarmed" }, attackType };
  }
  let picked = explicit;
  if (!picked && spec.preferSecondary && excludeWeaponId) {
    picked = melees.find(w => w.id !== excludeWeaponId) ?? null;
  }
  if (!picked && spec.preferSecondary && melees.length >= 2) picked = melees[1];
  if (!picked && spec.preferTwoHand) picked = melees.find(w => (w.system.hands ?? 1) >= 2) ?? melees[0];
  if (!picked && spec.preferOneHand) picked = melees.find(w => (w.system.hands ?? 1) === 1) ?? melees[0];
  if (!picked) picked = melees[0] ?? null;

  if (picked) {
    const atkType = spec.mode === "unarmed" ? "pommel" : spec.attackType;
    // Естественное оружие чудовищ не поддерживает приём «disarm»/«pommel» — переходим на безоружный приём
    if (picked.system?.category === "natural" && (atkType === "disarm" || atkType === "pommel")) {
      return { source: { kind: "unarmed" }, attackType: spec.unarmedFallback ?? spec.attackType ?? "grapple" };
    }
    return { source: { kind: "weapon", itemId: picked.id }, attackType: atkType };
  }
  return { source: { kind: "unarmed" }, attackType: spec.unarmedFallback ?? "punch" };
}

/**
 * Текущее состояние реакций и изменений позиции актёра в бою.
 */
export function reactionState(actor) {
  const enabled = !!ctOpt("reactions");
  const combat = game.combat?.started ? game.combat : null;
  const combatant = combat && actor ? combatantFor(actor) : null;
  const flag = combatant?.getFlag(SYS, "reactions");
  // Счётчики сбрасываются только в начале хода актёра (resetTurnReaction), при откате раунда назад
  // или если ещё не инициализированы — смена номера раунда сама по себе их не обнуляет.
  const validFlag = combat && flag && typeof flag.round === "number" && combat.round >= flag.round;
  const used = validFlag ? (Number(flag.used) || 0) : 0;
  const repositions = validFlag ? (Number(flag.repositions) || 0) : 0;
  const reposDist = validFlag ? (Number(flag.reposDist) || 0) : 0;
  const freeAvailable = used < 1;
  const refSpent = Math.max(0, Number(actor?.getFlag?.(SYS, "ctRefSpent")) || 0);
  const refNow = Number(actor?.system?.stats?.ref?.total ?? 0);
  const canPayRef = !!ctOpt("reactionPayRef") && refNow > 2;
  const canPayAdrenaline = !!ctOpt("reactionPayAdrenaline") && actor?.type === "character"
    && !!game.settings.get(SYS, "adrenaline") && (actor.system.adrenaline?.value ?? 0) > 0;
  const canPayLuck = !!ctOpt("reactionPayLuck") && actor?.type === "character" && (actor.system.luck?.value ?? 0) > 0;
  const canReact = enabled && (freeAvailable || canPayRef || canPayAdrenaline || canPayLuck);
  const spd = Number(actor?.system?.stats?.spd?.effective ?? 0);
  return {
    enabled, inCombat: !!combat, combatant, round: combat?.round ?? 0,
    used, freeAvailable, canPayRef, canPayAdrenaline, canPayLuck, canReact,
    refSpent, refNow, repositions, reposDist, spd,
    extraPenalty: ctOpt("extraActionReactionPenalty") ? -3 : 0
  };
}

/** Сбросить счётчик реакций и изменений позиции в начале хода участника боя (только если реально расходовались). */
export async function resetTurnReaction(combatant) {
  if (!combatant || !game.combat?.started) return;
  const cur = combatant.getFlag(SYS, "reactions");
  if (!cur) return;
  if (!(Number(cur.used) > 0 || Number(cur.repositions) > 0 || Number(cur.reposDist) > 0 || game.combat.round < Number(cur.round))) {
    return;
  }
  await combatant.setFlag(SYS, "reactions", {
    round: game.combat.round, used: 0, repositions: 0, reposDist: 0
  });
}

/** Засчитать выполненное Изменение позиции (для режимов once / reaction / speedLimit). */
export async function recordReposition(actor, dist = 0) {
  const st = reactionState(actor);
  if (!st.combatant) return;
  await st.combatant.setFlag(SYS, "reactions", {
    round: st.round,
    used: st.used,
    repositions: st.repositions + 1,
    reposDist: st.reposDist + Math.max(0, Number(dist) || 0)
  });
}

/** Проверка ограничения Изменения позиции (стр. 1). */
export function checkRepositionAllowed(actor) {
  const mode = ctOpt("repositionMode");
  if (!mode || mode === "raw") return { ok: true, mode: "raw" };
  const st = reactionState(actor);
  if (!st.inCombat) return { ok: true, mode };
  if (mode === "once") {
    if (st.repositions >= 1) return { ok: false, mode, error: "Изменение позиции доступно лишь 1 раз за раунд (восстанавливается в начале вашего хода)." };
    return { ok: true, mode };
  }
  if (mode === "reaction") {
    if (!st.canReact) return { ok: false, mode, error: "Для ответного Изменения позиции нужна свободная реакция (или ресурс оплаты)." };
    return { ok: true, mode, consumesReaction: true };
  }
  if (mode === "speedLimit") {
    const step = Math.floor((st.spd || 0) / 2);
    if (st.reposDist + step > st.spd && st.repositions >= 1) {
      return { ok: false, mode, error: `Предел скорости исчерпан: пройдено ${st.reposDist} из ${st.spd} м за раунд.` };
    }
    return { ok: true, mode, step };
  }
  return { ok: true, mode };
}

/** Восстановить пункты Реакции, потраченные на доп. реакции за бой, когда бой завершается. */
export async function restoreCombatRef(combat) {
  if (!combat || !game.users.activeGM?.isSelf) return;
  const actors = new Set(combat.combatants.map(c => c.actor).filter(a => a?.getFlag?.(SYS, "ctRefSpent")));
  await Promise.all([...actors].map(a => a.unsetFlag(SYS, "ctRefSpent")));
}

/**
 * Потратить реакцию (бесплатную 1/раунд или платную за Реа / Адреналин / Удачу) и Вын приёма.
 */
export async function spendReaction(actor, { staCost = 0, resource = "auto", fromExtraAction = false, label = "Реакция" } = {}) {
  if (!actor) return { ok: false, error: "Персонаж не найден." };
  if (!actor.isOwner && !game.user?.isGM) return { ok: false, error: "Тратить реакцию может владелец персонажа или ведущий." };
  const st = reactionState(actor);
  if (!st.enabled) return { ok: true, paid: "disabled", staSpent: 0, penalty: 0, lines: [] };

  let paid = resource;
  if (paid === "auto") {
    if (st.freeAvailable) paid = "free";
    else if (st.canPayAdrenaline) paid = "adrenaline";
    else if (st.canPayLuck) paid = "luck";
    else if (st.canPayRef) paid = "ref";
    else return { ok: false, error: "Реакция в этом раунде уже израсходована, и нет доступных ресурсов для доп. реакции." };
  }

  const lines = [];
  let effectiveSta = Math.max(0, Number(staCost) || 0);
  const updates = {};

  if (paid === "free") {
    if (!st.freeAvailable && st.inCombat) return { ok: false, error: "Бесплатная реакция в этом раунде уже потрачена." };
    lines.push(`${label}: использована реакция раунда.`);
  } else if (paid === "ref") {
    if (!st.canPayRef) return { ok: false, error: "Нельзя тратить Реа на реакцию: значение Реа опустилось бы до 1 или ниже." };
    updates[`flags.${SYS}.ctRefSpent`] = st.refSpent + 1;
    lines.push(`${label}: доп. реакция за −1 Реа (инициатива −1; вернётся после боя).`);
    if (st.combatant && Number.isFinite(st.combatant.initiative)) {
      const combat = st.combatant.parent ?? game.combat;
      if (combat?.updateEmbeddedDocuments) {
        await combat.updateEmbeddedDocuments("Combatant", [{ _id: st.combatant.id, initiative: st.combatant.initiative - 1 }], { turnEvents: false, vedmakPreserveCurrent: true });
      } else {
        await st.combatant.update({ initiative: st.combatant.initiative - 1 }, { turnEvents: false, vedmakPreserveCurrent: true });
      }
    }
  } else if (paid === "adrenaline") {
    if (!st.canPayAdrenaline) return { ok: false, error: "Нет костей адреналина для оплаты реакции." };
    updates["system.adrenaline.value"] = Math.max(0, (actor.system.adrenaline?.value ?? 0) - 1);
    effectiveSta = 0; // Правило стр. 3: оплата реакции костью адреналина Выносливости не стоит!
    lines.push(`${label}: доп. реакция за 1 кость адреналина (0 Вын).`);
  } else if (paid === "luck") {
    if (!st.canPayLuck) return { ok: false, error: "Нет пунктов Удачи для оплаты реакции." };
    updates["system.luck.value"] = Math.max(0, (actor.system.luck?.value ?? 0) - 1);
    lines.push(`${label}: доп. реакция за 1 пункт Удачи.`);
  }

  const staNow = Number(actor.system.sta?.value ?? 0);
  if (effectiveSta > 0) {
    updates["system.sta.value"] = Math.max(0, staNow - effectiveSta);
    lines.push(`Выносливость: ${staNow} → ${updates["system.sta.value"]} (−${effectiveSta})${staNow < effectiveSta ? " (не хватило, обнулена)" : ""}.`);
  }
  if (Object.keys(updates).length) await actor.update(updates);

  if (st.combatant) {
    await st.combatant.setFlag(SYS, "reactions", {
      round: st.round, used: st.used + 1, repositions: st.repositions, reposDist: st.reposDist
    });
  }
  const penalty = fromExtraAction && ctOpt("extraActionReactionPenalty") ? -3 : 0;
  if (penalty) lines.push("Реакция спровоцирована собственным доп. действием: штраф −3 к проверкам реакции.");
  return { ok: true, paid, staSpent: effectiveSta, penalty, lines };
}

/** Проверить доступность оплаты реакции без списания ресурсов (для отложенной оплаты после подтверждения диалога атаки). */
function validateReactionSpend(actor, { resource = "auto", fromExtraAction = false } = {}) {
  const st = reactionState(actor);
  if (!st.enabled) return { ok: true, paid: "disabled", penalty: 0 };
  let paid = resource;
  if (paid === "auto") {
    if (st.freeAvailable) paid = "free";
    else if (st.canPayAdrenaline) paid = "adrenaline";
    else if (st.canPayLuck) paid = "luck";
    else if (st.canPayRef) paid = "ref";
    else return { ok: false, error: "Реакция в этом раунде уже израсходована, и нет доступных ресурсов для доп. реакции." };
  }
  if (paid === "free" && !st.freeAvailable && st.inCombat) {
    return { ok: false, error: "Бесплатная реакция в этом раунде уже потрачена." };
  }
  if (paid === "ref" && !st.canPayRef) {
    return { ok: false, error: "Нельзя тратить Реа на реакцию: значение Реа опустилось бы до 1 или ниже." };
  }
  if (paid === "adrenaline" && !st.canPayAdrenaline) {
    return { ok: false, error: "Нет костей адреналина для оплаты реакции." };
  }
  if (paid === "luck" && !st.canPayLuck) {
    return { ok: false, error: "Нет пунктов Удачи для оплаты реакции." };
  }
  const penalty = fromExtraAction && ctOpt("extraActionReactionPenalty") ? -3 : 0;
  return { ok: true, paid, penalty };
}

/** Диалог выбора оплаты реакции (бесплатная / Реа / Адреналин / Удача). При `spend: false` лишь возвращает выбор без списания. */
export async function openReactionDialog(actor, { label = "Реакция", staCost = 0, fromExtraAction = false, spend = true } = {}) {
  const st = reactionState(actor);
  if (!st.canReact) {
    refuse("Реакция в этом раунде уже потрачена и нет ресурсов для дополнительной реакции.");
    return null;
  }
  const opts = [];
  if (st.freeAvailable) {
    opts.push({ key: "free", title: "Реакция раунда", sub: staCost ? `бесплатно · ${staCost} Вын` : "бесплатно (1 раз в раунд)", checked: true });
  }
  if (st.canPayAdrenaline) {
    opts.push({ key: "adrenaline", title: "Кость адреналина", sub: `−1 кость (есть ${actor.system.adrenaline.value}) · 0 Вын!`, checked: !opts.length });
  }
  if (st.canPayLuck) {
    opts.push({ key: "luck", title: "Пункт Удачи", sub: `−1 Удача (есть ${actor.system.luck.value})${staCost ? ` · ${staCost} Вын` : ""}`, checked: !opts.length });
  }
  if (st.canPayRef) {
    opts.push({ key: "ref", title: "Пункт Реакции (Реа)", sub: `−1 Реа и иниц. (сейчас ${st.refNow})${staCost ? ` · ${staCost} Вын` : ""}`, checked: !opts.length });
  }

  const radios = opts.map(o => `
    <label class="ct-react-opt">
      <input type="radio" name="resource" value="${o.key}" ${o.checked ? "checked" : ""}>
      <span><b>${esc(o.title)}</b><small>${esc(o.sub)}</small></span>
    </label>`).join("");

  const content = `
    <div class="vedmak-roll-dialog ct-react-dlg">
      <header class="dlg-head">
        <div class="dlg-ident">
          <span class="dlg-title">${esc(label)}</span>
          <span class="dlg-sub">${esc(actor.name)} · Вын ${actor.system.sta?.value ?? 0}${staCost ? ` · цена ${staCost} Вын` : ""}</span>
        </div>
        <div class="dlg-base"><span class="cap">РЕАКЦИИ</span><b>${st.used}</b></div>
      </header>
      <div class="dlg-body">
        <div class="dlg-group">
          <span class="dlg-label">СПОСОБ ОПЛАТЫ</span>
          <div class="ct-react-grid">${radios}</div>
        </div>
        ${ctOpt("extraActionReactionPenalty") ? `
        <label class="ct-check-row">
          <input type="checkbox" name="fromExtraAction" ${fromExtraAction ? "checked" : ""}>
          <span>Спровоцировано собственным доп. действием (штраф <b>−3</b> ко всем проверкам реакции)</span>
        </label>` : ""}
      </div>
    </div>`;

  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: `Реакция: ${label}`, icon: "fa-solid fa-bolt" },
    classes: ["vedmak", "vedmak-dialog", "ct-dialog"],
    position: { width: 460 },
    content,
    buttons: [{
      action: "go", label: "Применить реакцию", default: true,
      callback: (_ev, btn) => ({
        resource: btn.form.elements.resource?.value || "free",
        fromExtraAction: !!btn.form.elements.fromExtraAction?.checked
      })
    }, { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  if (!picked || picked === "cancel") return null;
  if (!spend) return picked;
  return spendReaction(actor, { staCost, resource: picked.resource, fromExtraAction: picked.fromExtraAction, label });
}

/** Реакции с проверкой навыка: для них списание оплаты также откладывается до подтверждения броска. */
const SKILL_CHECK_REACTIONS = {
  protector:          { skill: "courage",  opts: { dc: 16, subtitle: "Защитник: стать живым щитом (СЛ 16)" } },
  unbreakableDefense: { skill: "courage",  opts: { subtitle: "Несокрушимая защита (против результата атаки)" } },
  infantryDrill:      { skill: "physique", opts: { subtitle: "Пехотная выучка: стащить из седла (против Верховой езды)" } }
};

/** Акторы, у которых сейчас открыт диалог/выполнение реакции (защита от двойного клика до списания). */
const inFlightReactions = new Set();

/**
 * Применить боевой приём-реакцию (с оплатой реакции + Вын + встроенным эффектом или ответной атакой).
 * Для контратак и проверок ресурсы (вкл. −1 Реа и Вын) списываются ТОЛЬКО после подтверждения диалога атаки/проверки.
 */
export async function useTechniqueReaction(actor, item, {
  skipDialog = false, fromExtraAction = false, note = "", targets = null, weaponId = "", excludeWeaponId = ""
} = {}) {
  if (!actor || !item) return null;
  if (!actor.isOwner && !game.user?.isGM) return refuse("Применить реакцию может владелец персонажа или ведущий.");

  const lockKey = actor.token?.uuid ?? actor.uuid;
  if (inFlightReactions.has(lockKey)) return null;
  inFlightReactions.add(lockKey);

  try {
    const staCost = Number(item.system?.staCost ?? 0);
    const key = resolveTechniqueKey(item);
    const counterSpec = COUNTER_REACTIONS[key];
    const skillSpec = SKILL_CHECK_REACTIONS[key];
    const deferSpend = !!(counterSpec || skillSpec);

    let choice;
    if (deferSpend) {
      if (skipDialog) {
        choice = { resource: "auto", fromExtraAction };
      } else {
        choice = await openReactionDialog(actor, { label: item.name, staCost, fromExtraAction, spend: false });
        if (!choice) return null;
      }
      const pre = validateReactionSpend(actor, choice);
      if (!pre.ok) {
        if (pre.error) refuse(pre.error);
        return null;
      }
      choice.paid = pre.paid;
      choice.penalty = pre.penalty;
    }

    // Аудит R3 (MECH-7): оплата реакции Удачей или костью Адреналина откладывается на время броска,
    // чтобы тот же пункт нельзя было потратить ещё и в окне атаки/проверки; перед списанием — возвращаем
    const reservePath = deferSpend && choice.paid === "luck" ? "system.luck.value"
      : deferSpend && choice.paid === "adrenaline" ? "system.adrenaline.value" : null;
    let reserved = false;
    const releaseReserve = async () => {
      if (!reserved) return;
      reserved = false;
      await actor.update({ [reservePath]: (Number(foundry.utils.getProperty(actor, reservePath)) || 0) + 1 });
    };
    if (reservePath) {
      await actor.update({ [reservePath]: Math.max(0, (Number(foundry.utils.getProperty(actor, reservePath)) || 0) - 1) });
      reserved = true;
    }

    // Контратакующая реакция: сначала подтверждаем и выполняем атаку — при отмене диалога ресурсы НЕ сгорают!
    let attackCard = null;
    let skillCheckRes = null;
    if (counterSpec) {
      const attackTargets = targets?.length ? targets : currentTargets();
      const picked = pickCounterAttack(actor, counterSpec, { weaponId, excludeWeaponId, targets: attackTargets });
      const { attack } = await import("../attack.mjs");
      // Штраф −1 от оплаты через Реа действует только на атаки/проверки от Реакции (REF)
      const atkSkill = picked.source.kind === "weapon" ? actor.items.get(picked.source.itemId)?.system?.skill : "brawling";
      const refPayMod = choice.paid === "ref" && (!atkSkill || SKILLS[atkSkill]?.stat === "ref") ? -1 : 0;
      attackCard = await attack(actor, picked.source, {
        attackType: picked.attackType,
        mod: (choice.penalty ?? 0) + refPayMod,
        targets: attackTargets,
        skipDialog,
        reactionLabel: item.name,
        extraNotes: note ? [note] : []
      }).catch(async err => { await releaseReserve(); throw err; });
      if (!attackCard) { await releaseReserve(); return null; }
    } else if (skillSpec) {
      // Штраф −1 от оплаты через Реа действует только если проверяемый навык зависит от Реа (не Воля и не Тел!)
      const refPayMod = choice.paid === "ref" && SKILLS[skillSpec.skill]?.stat === "ref" ? -1 : 0;
      const mod = (choice.penalty ?? 0) + refPayMod;
      skillCheckRes = await actor.rollSkill(skillSpec.skill, { ...skillSpec.opts, mod, skipDialog })
        .catch(async err => { await releaseReserve(); throw err; });
      if (!skillCheckRes) { await releaseReserve(); return null; }
    }
    await releaseReserve();

    const res = deferSpend
      ? await spendReaction(actor, { staCost, resource: choice.resource, fromExtraAction: choice.fromExtraAction, label: item.name })
      : (skipDialog
        ? await spendReaction(actor, { staCost, resource: "auto", fromExtraAction, label: item.name })
        : await openReactionDialog(actor, { label: item.name, staCost, fromExtraAction }));
    if (!res?.ok) {
      if (res?.error) refuse(res.error);
      return null;
    }

    const lines = [...res.lines];
    if (note) lines.push(note);
    const plainDesc = String(item.system?.description ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (plainDesc) lines.push(plainDesc);

    // Встроенная автоматизация для реакций со строго заданным эффектом
    if (key === "overcome") {
      const rec = Math.max(0, Number(actor.system.derived?.rec ?? 0));
      const staBefore = Number(actor.system.sta?.value ?? 0);
      const staAfter = Math.max(0, Math.min(Number(actor.system.sta?.max ?? staBefore), staBefore + rec));
      await actor.update({ "system.sta.value": staAfter });
      // Восстановление Решимости словесной дуэли, если она снижена
      const resMax = Number(actor.system.derived?.resolve ?? 0);
      const resFlag = actor.getFlag(SYS, "duelResolve");
      if (Number.isFinite(resFlag) && resFlag < resMax) {
        await actor.setFlag(SYS, "duelResolve", Math.min(resMax, resFlag + rec));
      }
      lines.push(`Превозмогание: Вын ${staBefore} → ${staAfter} (+${rec}), Решимость +${rec}.`);
    } else if (key === "berserkAdrenaline" && actor.type === "character" && game.settings.get(SYS, "adrenaline")) {
      const max = Number(actor.system.stats?.body?.total ?? 0);
      const cur = Number(actor.system.adrenaline?.value ?? 0);
      const next = Math.min(max, cur + 1);
      await actor.update({ "system.adrenaline.value": next });
      lines.push(`Берсерк: получена +1 кость адреналина (${cur} → ${next}/${max}).`);
    } else if (key === "bladeRelease" && actor.statuses?.has("staggered")) {
      await actor.toggleStatusEffect("staggered", { active: false });
      lines.push("Освобождение клинка: состояние «Ошеломлён» снято!");
    }

    playSound("will");
    await postCard(
      actor,
      `Реакция: ${item.name}`,
      lines.filter(Boolean).map(l => `<p>${esc(l)}</p>`).join(""),
      {
        subtitle: `${actor.name} · ${item.system.tierLabel}`,
        icon: "fa-solid fa-bolt",
        cls: "ct-card",
        messageMode: defaultMessageMode()
      }
    );

    return { ok: true, res, attackCard };
  } finally {
    inFlightReactions.delete(lockKey);
  }
}

/**
 * Подобрать подходящие кнопки приёмов-реакций для карточки защиты (стр. 3–6).
 */
export function defenseReactionOffers({ defender, attacker, hit, defense, defenseItem, attack }) {
  if (!ctOpt("reactions")) return [];
  const offers = [];
  const parryWeaponId = (!defenseItem?.shield && defenseItem?.item?.type === "weapon") ? defenseItem.item.id : "";
  const push = (actor, key, note = "") => {
    if (!actor || !hasTechnique(actor, key)) return;
    const item = findTechnique(actor, key);
    if (!item) return;
    const isDef = actor === defender;
    const opp = isDef ? attacker : defender;
    const targetTokenUuid = isDef
      ? (attack?.attacker?.tokenUuid ?? opp?.token?.uuid ?? "")
      : (opp?.token?.uuid ?? "");
    const targetActorUuid = isDef
      ? (attack?.attacker?.actorUuid ?? opp?.uuid ?? "")
      : (opp?.uuid ?? "");
    offers.push({
      actorUuid: actor.token?.uuid ?? actor.uuid,
      fallbackUuid: actor.uuid,
      actorName: actor.name,
      itemId: item.id,
      key,
      label: `${item.name}${item.system.staCost ? ` (${item.system.staCost} Вын)` : ""}`,
      note,
      targetTokenUuid,
      targetActorUuid,
      weaponId: (key === "parryAndRiposte" || key === "secretStrike") ? parryWeaponId : "",
      excludeWeaponId: key === "dualParryStrike" ? parryWeaponId : ""
    });
  };

  if (!hit) {
    if ((defense === "block" || defense === "parry") && defenseItem?.shield) {
      push(defender, "blockAndStrike", "Ответный удар оружием второй руки (без защиты заблокированным оружием).");
    }
    if (defense === "parry") {
      push(defender, "parryAndRiposte", "Ответный удар тем же оружием.");
      push(defender, "counterattack", "Ответный удар рукой/ногой/эфесом/толчком/захватом.");
      if (hasTwoDifferentWeapons(defender) || hasWeaponAndShield(defender)) {
        push(defender, "dualParryStrike", "Ответный удар вторым оружием.");
      }
      const hands = defenseItem?.item?.system?.hands ?? 1;
      if (hands >= 2 && attack?.attackType === "strong") {
        push(defender, "secretStrike", "Шаг до 2 м и 2 быстрые атаки или 1 сильная.");
      }
      // Атакующий может избежать ошеломления «Освобождением клинка»
      push(attacker, "bladeRelease", "Избежать ошеломления после вражеского парирования.");
    }
    if (defense === "block" || defense === "brawlBlock") {
      push(defender, "unbreakableDefense", "Проверка Храбрости против атаки: сохранить надёжность / ½ урона по руке.");
    }
    if (defense === "brawlBlock") {
      push(defender, "interceptTrap", "Попытка разоружения, захвата или подсечки в ответ.");
    }
    if (defense === "reposition") {
      push(defender, "dancingStrike", "Удар по врагу в пределах досягаемости исходной или конечной точки.");
      push(attacker, "aggressiveReposition", "Преследовать отступающую цель на ½ Скор (можно между ударами быстрой атаки).");
    }
  } else {
    if (attack?.attackType === "beatStrike") {
      push(defender, "bladeRelease", "Избежать эффектов вражеского «Отбива и удара».");
    }
    if (attack?.hitStatus === "prone" || attack?.hitStatus2 === "prone") {
      push(defender, "groundFighting", "Ответная Подсечка / Бросок без штрафа за положение лёжа.");
      push(attacker, "mercilessStrike", "Нанести сильную атаку по сбитому с ног противнику.");
    }
    if (attack?.attackType === "grapple") {
      push(attacker, "masterGrappling", "Немедленно выполнить Обездвиживание, Разоружение, Бросок или Душение.");
      push(attacker, "hipThrow", "Немедленно выполнить Подсечку / Бросок.");
      push(attacker, "infantryDrill", "Попытка стащить конного врага из седла (Сила vs Верховая езда).");
    }
    if (["push", "pushKick", "disarm", "punch", "punchStrong", "pommel", "pommelStrong"].includes(attack?.attackType)) {
      push(attacker, "hipThrow", "Немедленно выполнить Подсечку / Бросок.");
    }
    if (attack?.attackType === "pommel" || attack?.attackType === "pommelStrong") {
      push(attacker, "swordGrappling", "Немедленно выполнить Захват, Толчок, Разоружение или Подсечку.");
    }
  }
  return offers;
}

/** Вызывается в начале хода в combat.mjs: сброс реакций + напоминание о Серебряной цепи и усилениях брони. */
export async function combatTechniquesStartOfTurn(actor, combat, combatant) {
  const lines = [];
  if (combatant) await resetTurnReaction(combatant);
  if (!ctEnabled()) return lines;
  if (ctOpt("witcherSetGear") && (actor.statuses?.has("grappled") || actor.statuses?.has("immobilized"))) {
    if (actor.type === "monster") {
      const hasChain = combat?.combatants?.some(c =>
        (c.actor?.itemTypes?.weapon ?? []).some(w => w.system?.equipped && ctNorm(w.name) === "серебряная цепь"));
      if (hasChain) {
        lines.push("Серебряная цепь (хоумрул): чудовище в захвате цепи получает 1d6 несмертельного урона (мимо брони) и не может применять особые/магические способности.");
      }
    }
    if (hasArmorEnhancement(actor, "meteorite", "torso") || hasArmorEnhancement(actor, "silver", "torso")) {
      lines.push("Усиление ведьмачьей брони на туловище: удерживающий вас в захвате получает 1d6 несмертельного урона мимо брони (метеорит/серебро).");
    }
  }
  return lines;
}
