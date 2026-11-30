// Испытания: Устойчивости (стр. 47), против смерти (стр. 162) и Храбрость против страха.
// Уст/смерть: успех — если d10 МЕНЬШЕ порога.

import { SKILLS } from "../config/skills.mjs";
import { dialogCheck } from "../dice/check.mjs";
import { bindDialog, luckDots, luckNote } from "../dice/dialog-ui.mjs";
import { renderTemplate } from "../util.mjs";
import { defaultMessageMode, resolveActor } from "./common.mjs";
import { isImmortalPC, immortalFloor } from "./immortality.mjs";
import { statusRollMods, fearEffect } from "./statuses.mjs";
import { stubbornOffer } from "../character/stubborn.mjs";

/** СЛ проверки Храбрости для снятия страха по умолчанию (если источник не задал свою). */
export const FEAR_DEFAULT_DC = 15;

/** Сообщение-карточка испытания. Видимость — режим чата пользователя: без него v14 отдаёт карточку всем. */
async function saveCard(actor, data) {
  const content = await renderTemplate("systems/vedmak/templates/chat/save.hbs", data);
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content,
    rolls: data.rolls,
    flags: { vedmak: { save: { kind: data.kind, success: data.success, actorUuid: actor.uuid } } }
  }, { messageMode: defaultMessageMode() });
}

/**
 * Испытание Устойчивости. Провал — дезориентация.
 * @param {Actor} actor
 * @param {object} [opts]
 * @param {number} [opts.mod=0] — штраф/бонус к порогу (оружие «Дезориентирующее (−2)», бросок −1)
 * @param {string} [opts.reason]
 * @param {boolean} [opts.applyStatus=true]
 * @param {{ok?: string, fail?: string}} [opts.outcomes] — свои подписи итога (без дезориентации)
 */
export async function rollStunSave(actor, { mod = 0, reason = "", applyStatus = true, outcomes = {} } = {}) {
  if (!actor) return null;
  // Опиат: испытаний Устойчивости нет — проходят сами
  const numb = actor.effects.find(e => e.active && e.flags?.vedmak?.noStunSave);
  if (numb) {
    return saveCard(actor, { kind: "stun", title: "Испытание Устойчивости", reason: [reason, `${numb.name}: проверки нет`].filter(Boolean).join(" · "),
      immune: true, success: true });
  }
  if (actor.system.immunities?.includes?.("stun")) {
    return saveCard(actor, { kind: "stun", title: "Испытание Устойчивости", reason, immune: true, success: true });
  }
  const roll = await new Roll("1d10").evaluate();
  const base = actor.system.derived.stun;
  const resist = actor.system.resistances?.includes?.("stun") ? 2 : 0;
  const threshold = base + mod + resist;
  const success = roll.total < threshold;
  const parts = [{ label: "Устойчивость", value: base }];
  if (mod) parts.push({ label: "Модификатор", value: mod });
  if (resist) parts.push({ label: "Сопротивление дезориентации", value: resist });
  if (!success && applyStatus) await actor.toggleStatusEffect("disoriented", { active: true });
  return saveCard(actor, {
    kind: "stun", title: "Испытание Устойчивости", reason, parts, threshold, die: roll.total, success,
    rolls: [roll], outcome: success ? outcomes.ok ?? "Держится на ногах" : outcomes.fail ?? "Дезориентирован"
  });
}

/**
 * Испытание против смерти. Порог — Уст до штрафа «при смерти» минус накопленный штраф,
 * Удача прибавляется к порогу. После броска штраф растёт на 1.
 * @param {Actor} actor
 * @param {object} [opts]
 * @param {number} [opts.luck=0]
 * @param {string} [opts.reason]
 */
export async function rollDeathSave(actor, { luck = 0, reason = "" } = {}) {
  if (!actor) return null;
  // Бессмертие высшего вампира: до −максимума ПЗ не умирает (PLAN 4.219)
  if (isImmortalPC(actor) && actor.system.hp.value >= immortalFloor(actor)) {
    ui.notifications.info(`${actor.name}: Бессмертие — испытание против смерти не нужно (до −${-immortalFloor(actor)} ПЗ).`);
    return null;
  }
  const sys = actor.system;
  const roll = await new Roll("1d10").evaluate();
  const penalty = sys.deathSaves?.penalty ?? 0;
  luck = Math.max(0, Math.min(luck, sys.luck?.value ?? 0));
  const threshold = sys.derived.stun - penalty + luck;
  // Адреналиновый эликсир: испытание удаётся само, штраф всё равно растёт
  const adrenaline = actor.effects.find(e => e.active && e.flags?.vedmak?.autoDeathSave);
  const success = roll.total < threshold || !!adrenaline;
  if (adrenaline) reason = [reason, `${adrenaline.name}: удаётся само`].filter(Boolean).join(" · ");
  const parts = [{ label: "Устойчивость", value: sys.derived.stun }];
  if (penalty) parts.push({ label: "Накопленный штраф", value: -penalty });
  if (luck) parts.push({ label: "Удача", value: luck });

  const update = { "system.deathSaves.penalty": penalty + 1 };
  if (luck) update["system.luck.value"] = sys.luck.value - luck;
  await actor.update(update);
  if (!success) await markDead(actor);

  return saveCard(actor, {
    kind: "death", title: "Испытание против смерти", reason, parts, threshold, die: roll.total, success,
    rolls: [roll], outcome: success ? "Жив — пока" : "Смерть"
  });
}

/** Отметить смерть: статус и поверженный участник боя. */
export async function markDead(actor) {
  await actor.toggleStatusEffect("dead", { active: true, overlay: true });
  if (actor.statuses.has("dying")) await actor.toggleStatusEffect("dying", { active: false });
  await Promise.all(game.combats.map(combat => {
    const ids = combat.combatants.filter(c => c.actor === actor && !c.defeated).map(c => ({ _id: c.id, defeated: true }));
    return ids.length ? combat.updateEmbeddedDocuments("Combatant", ids) : null;
  }));
}

/** Окно выбора Удачи перед испытанием против смерти. */
export async function deathSaveDialog(actor) {
  if (isImmortalPC(actor)) return rollDeathSave(actor);
  const luckMax = actor.system.luck?.value ?? 0;
  if (!luckMax) return rollDeathSave(actor);
  const sys = actor.system;
  const penalty = sys.deathSaves?.penalty ?? 0;
  const threshold = sys.derived.stun - penalty;
  const content = await renderTemplate("systems/vedmak/templates/dialog/save.hbs", {
    head: {
      title: "Против смерти", base: threshold, baseHint: "порог",
      subtitle: `${actor.name} · Устойчивость ${sys.derived.stun}${penalty ? ` − накопленный штраф ${penalty}` : ""}`,
      note: "Провал — смерть", noteWarn: true
    },
    threshold, luckMax, luckDots: luckDots(luckMax), luckNote: luckNote(0, luckMax),
    hint: "После каждого испытания штраф растёт на 1. Потраченная Удача не возвращается."
  });
  const luck = await foundry.applications.api.DialogV2.wait({
    window: { title: `Испытание против смерти: ${actor.name}` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog", "death-dialog"],
    position: { width: 440 },
    content,
    render: (event, dialog) => bindDialog(dialog, {
      extra: form => {
        const spent = Number(form.elements.luck?.value) || 0;
        const out = dialog.element.querySelector("[data-save-threshold]");
        const box = dialog.element.querySelector("[data-base] b");
        if (out) out.textContent = String(threshold + spent);
        if (box) box.textContent = String(threshold + spent);
      }
    }),
    buttons: [{ action: "roll", label: "Бросить", default: true,
      callback: (event, button) => Number(button.form.elements.luck.value) || 0 },
      { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  if (luck === "cancel" || luck === null) return null;
  return rollDeathSave(actor, { luck });
}

/**
 * Проверка Храбрости для снятия страха (ужаса): Воля + Храбрость + 1d10 против СЛ страха (по умолчанию 15).
 * При успехе статус «Страх» снимается. Поддерживает «Упрямство» людей.
 */
export async function rollFearSave(actor, { dc = null, reason = "", skipDialog = false } = {}) {
  if (!actor) return null;
  const fear = fearEffect(actor);
  const targetDc = Number(dc) || Number(fear?.getFlag("vedmak", "fearDc")) || FEAR_DEFAULT_DC;
  const src = resolveActor(fear?.getFlag("vedmak", "fearSource"));
  const will = actor.system.stats.will;
  const skill = actor.system.skills.courage;
  const parts = [
    { label: will.label, value: will.effective, always: true },
    { label: SKILLS.courage.label, value: skill.total, always: true }
  ];
  const sum = will.effective + skill.total + skill.penalty;
  if (skill.penalty) parts.push({ label: "Ранения и СД", value: skill.penalty });
  if (skill.base !== Math.max(0, sum)) parts.push({ label: "Ранения (множитель)", value: skill.base - sum });
  parts.push(...statusRollMods(actor, "skill", { skill: "courage" }));
  const res = await dialogCheck({
    actor, title: "Храбрость: преодолеть страх",
    subtitle: reason || (src ? `Страх перед ${src.name}` : "Страх"),
    parts, dc: targetDc, skipDialog, stubborn: stubbornOffer(actor, "courage")
  });
  if (res?.success && actor.statuses?.has("frightened")) {
    await actor.toggleStatusEffect("frightened", { active: false });
    ui.notifications.info(`${actor.name} преодолевает страх.`);
  }
  return res;
}
