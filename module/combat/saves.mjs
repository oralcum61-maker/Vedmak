// Испытания: Устойчивости (стр. 47), против смерти (стр. 162) и Храбрость против страха.
// Уст/смерть: успех — если d10 МЕНЬШЕ порога.

import { SKILLS } from "../config/skills.mjs";
import { CRIT_LEVELS, HEALING_DAYS } from "../config/combat.mjs";
import { dialogCheck } from "../dice/check.mjs";
import { bindDialog, luckDots, luckNote } from "../dice/dialog-ui.mjs";
import { renderTemplate, partyActors, esc } from "../util.mjs";
import { defaultMessageMode, resolveActor, markDead, asGM, registerGMHandler, userOwnsAny } from "./common.mjs";
import { findRecentMessage } from "../core/sockets.mjs";
import { isImmortalPC, immortalFloor } from "./immortality-core.mjs";
import { statusRollMods, fearEffect } from "./statuses.mjs";
import { antivenomMatches, cleanPoisonMeta } from "../crafting/alchemy-triggers.mjs";
import { stubbornOffer } from "../character/stubborn.mjs";
import { ctOpt } from "../config/combat-techniques.mjs";
import { hasTechnique } from "./combat-techniques.mjs";
import { bleedStopDc, clearBloodyWounds, healDays } from "./tree-abilities-core.mjs";

// markDead переехала в common.mjs (разрыв цикла с immortality.mjs); прежний адрес сохранён для сценариев и макросов
export { markDead };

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
export async function rollDeathSave(actor, { luck = 0, reason = "", trackPenalty = true } = {}) {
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
  const phoenixBonus = actor.effects.some(e => e.active && e.flags?.vedmak?.phoenixDeathBonus) ? 10 : 0;
  const threshold = sys.derived.stun - penalty + luck + phoenixBonus;
  // Адреналиновый эликсир: испытание удаётся само, штраф всё равно растёт
  const adrenaline = actor.effects.find(e => e.active && e.flags?.vedmak?.autoDeathSave);
  const success = roll.total < threshold || !!adrenaline;
  if (adrenaline) reason = [reason, `${adrenaline.name}: удаётся само`].filter(Boolean).join(" · ");
  const parts = [{ label: "Устойчивость", value: sys.derived.stun }];
  if (phoenixBonus) parts.push({ label: "Отвар из феникса", value: phoenixBonus });
  if (penalty) parts.push({ label: "Накопленный штраф", value: -penalty });
  if (luck) parts.push({ label: "Удача", value: luck });

  const update = {};
  if (trackPenalty) update["system.deathSaves.penalty"] = penalty + 1;
  if (luck) update["system.luck.value"] = sys.luck.value - luck;
  if (Object.keys(update).length) await actor.update(update);
  if (!success) await markDead(actor);

  return saveCard(actor, {
    kind: "death", title: "Испытание против смерти", reason, parts, threshold, die: roll.total, success,
    rolls: [roll], outcome: success ? "Жив — пока" : "Смерть"
  });
}

/**
 * Вернуть пороги испытаний Уст и против смерти к значениям по умолчанию:
 * сбрасывает накопленный штраф испытаний против смерти и ручную правку Уст.
 * @param {Actor} actor
 * @returns {Promise<boolean>}
 */
export async function resetSaveThresholds(actor) {
  if (!actor) return false;
  const patch = {};
  const deathPenalty = Number(actor.system.deathSaves?.penalty) || 0;
  const stunBonus = Number(actor._source?.system?.bonus?.stun) || 0;
  if (deathPenalty !== 0) patch["system.deathSaves.penalty"] = 0;
  if (stunBonus !== 0) patch["system.bonus.stun"] = 0;
  if (!Object.keys(patch).length) return false;
  await actor.update(patch);
  ui.notifications?.info?.(`${actor.name}: пороги испытаний возвращены по умолчанию.`);
  return true;
}

/**
 * Испытание Ловкости при свежей «Потере хвоста» (1d10 ≤ Лвк; провал → сбит с ног).
 */
export async function rollTailBalanceSave(actor, { reason = "Потеря хвоста: равновесие" } = {}) {
  if (!actor) return null;
  const roll = await new Roll("1d10").evaluate();
  const threshold = Number(actor.system.stats?.dex?.effective ?? actor.system.stats?.dex?.total ?? 0);
  const success = roll.total <= threshold;
  if (!success) await actor.toggleStatusEffect("prone", { active: true });
  return saveCard(actor, {
    kind: "tailBalance", title: "Испытание Лвк (потеря хвоста)", reason,
    parts: [{ label: "Ловкость (1d10 ≤ Лвк)", value: threshold }],
    threshold, die: roll.total, success, rolls: [roll],
    outcome: success ? "Удержал равновесие" : "Падает (сбит с ног)"
  });
}

/** Окно выбора Удачи перед испытанием против смерти. */
export async function deathSaveDialog(actor) {
  // Аудит R3 (MECH-6): ниже порога бессмертия вампир бросает как все — с выбором Удачи
  if (isImmortalPC(actor) && actor.system.hp.value >= immortalFloor(actor)) return rollDeathSave(actor);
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

/** Снять состояния захвата («В захвате» и «Обездвижен») с актора. */
export async function clearGrappleStatuses(actor) {
  if (!actor) return false;
  const removed = [];
  for (const st of ["grappled", "immobilized"]) {
    if (actor.statuses?.has(st)) {
      await actor.toggleStatusEffect(st, { active: false });
      removed.push(CONFIG.statusEffects.find(e => e.id === st)?.name ?? st);
    }
  }
  if (removed.length) ui.notifications?.info?.(`${actor.name} вырывается из захвата (снято: ${removed.join(", ")}).`);
  return removed.length > 0;
}

/**
 * Вырваться из захвата (RAW стр. 163–164): Борьба или Атлетика (что выше) против Борьбы удерживающего.
 * Если в окне введена СЛ и бросок успешен — «В захвате» и «Обездвижен» снимаются автоматически;
 * если СЛ пуста (встречный бросок) — на карточке появляется кнопка «Освободиться (снять захват)».
 */
export async function escapeGrapple(actor, { skipDialog = false, dc = null } = {}) {
  if (!actor) return null;
  const brawlBase = actor.system.skills?.brawling?.base ?? 0;
  const athBase = actor.system.skills?.athletics?.base ?? 0;
  const skillKey = athBase > brawlBase ? "athletics" : "brawling";
  const hasGrapple = !!(actor.statuses?.has("grappled") || actor.statuses?.has("immobilized"));
  const res = await actor.rollSkill(skillKey, {
    dc,
    editDc: true,
    skipDialog,
    subtitle: "Вырваться из захвата (против Борьбы удерживающего)",
    intro: '<p class="hint">Введите итог Борьбы удерживающего в поле СЛ, чтобы автоматически снять «В захвате» и «Обездвижен», или оставьте поле пустым для встречного сравнения.</p>',
    buttons: hasGrapple ? [{ action: "clearGrapple", label: "Освободиться (снять захват)" }] : []
  });
  if (!res) return null;
  if (res.dc !== null && res.success) {
    await clearGrappleStatuses(actor);
    if (hasTechnique(actor, "combatWrestling")) {
      ui.notifications?.info?.(`${actor.name} (Боевая борьба): вырвавшись из захвата, наносит противнику урон удара рукой (${actor.system.derived?.punch ?? "1d6"}) по случайной части тела!`);
    }
  }
  return res;
}

/**
 * Попытка снять боевое состояние по правилам корника (стр. 161):
 *  - burning: действие потушить огонь (сразу снимает статус);
 *  - bleeding: Первая помощь СЛ 15;
 *  - poisoned: Стойкость СЛ 15;
 *  - frozen: Сила СЛ 16;
 *  - grappled: вырваться (Борьба или Атлетика);
 *  - disoriented: испытание Уст (полный ход);
 *  - nauseated: d10 < Тел (каждые 3 раунда, провал — раунд рвоты).
 */
export async function clearStatusCheck(actor, statusId, { skipDialog = false } = {}) {
  if (!actor || !statusId) return null;
  if (statusId === "grappled") return escapeGrapple(actor, { skipDialog });
  if (!actor.statuses?.has(statusId)) {
    ui.notifications?.info?.(`${actor.name}: состояние уже снято.`);
    return null;
  }
  if (statusId === "burning") {
    await actor.toggleStatusEffect("burning", { active: false });
    return saveCard(actor, {
      kind: "status", title: "Потушить огонь", reason: "Действие в ход",
      immune: true, success: true, outcome: "Пламя сбито — горение снято"
    });
  }
  if (statusId === "disoriented") {
    const card = await rollStunSave(actor, {
      reason: "Выход из дезориентации (полный ход)",
      applyStatus: false,
      outcomes: { ok: "Приходит в себя — дезориентация снята", fail: "Всё ещё дезориентирован" }
    });
    if (card?.flags?.vedmak?.save?.success && actor.statuses.has("disoriented")) {
      await actor.toggleStatusEffect("disoriented", { active: false });
    }
    return card;
  }
  if (statusId === "nauseated") {
    const roll = await new Roll("1d10").evaluate();
    const body = actor.system.stats?.body?.total ?? 5;
    const success = roll.total < body;
    return saveCard(actor, {
      kind: "nausea", title: "Тошнота", reason: "Каждые 3 раунда: d10 меньше Тел",
      parts: [{ label: "Телосложение", value: body }], threshold: body, die: roll.total,
      success, rolls: [roll],
      outcome: success ? "Сдержал тошноту — действует как обычно" : "Приступ рвоты — теряет этот раунд"
    });
  }
  const MAP = {
    bleeding: { skill: "firstAid",  dc: 15, subtitle: "Остановить кровотечение (действие)", done: "Кровотечение остановлено" },
    poisoned: { skill: "endurance", dc: 15, subtitle: "Преодолеть отравление (действие)",   done: "Яд побеждён — отравление снято" },
    frozen:   { skill: "physique",  dc: 16, subtitle: "Сломать лёд (действие)",             done: "Лёд разбит — замораживание снято" }
  };
  const cfg = MAP[statusId];
  if (!cfg) return null;
  let skillKey = cfg.skill;
  let dc = cfg.dc;
  let subtitle = cfg.subtitle;
  const extraParts = [];

  // «Поцелуй» (Расширенная алхимия): некритическое кровотечение — Стойкость СЛ 10 вместо Первой помощи СЛ 15
  if (statusId === "bleeding") {
    // «Кровавая рана» Медика: Первая помощь со СЛ его проверки (PLAN 4.353)
    dc = bleedStopDc(actor, dc);
    if (dc > 15) subtitle = `Остановить кровотечение «Кровавой раны» (действие, СЛ ${dc})`;
    const kiss = dc > 15 ? null : actor.effects.find(e => e.active && e.flags?.vedmak?.kissBleedDc);
    if (kiss) {
      skillKey = "endurance";
      dc = Number(kiss.flags.vedmak.kissBleedDc) || 10;
      subtitle = `${kiss.name}: остановить кровотечение (Стойкость СЛ ${dc})`;
    }
  }
  // Зангвебарский яд / «Чёрная кровь» (СЛ 20) и специфическое противоядие (+5 к Стойкости именно против этого яда)
  if (statusId === "poisoned") {
    const meta = actor.effects.find(e => e.active && e.flags?.vedmak?.poisonMeta)?.flags?.vedmak?.poisonMeta ?? null;
    if (meta?.dc) {
      dc = Math.max(dc, Number(meta.dc) || dc);
      subtitle = `${meta.name || "Яд"}: Стойкость СЛ ${dc}`;
    }
    const poisonEffs = actor.effects.filter(e => e.active && e.statuses?.has("poisoned"));
    const toxicOnly = poisonEffs.length > 0 && poisonEffs.every(e => e.flags?.vedmak?.toxicPoison);
    const av = actor.effects.find(e => {
      const sup = e.active && e.flags?.vedmak?.poisonSuppressed;
      return sup?.enduranceBonus && antivenomMatches(sup, meta, { toxicOnly, allowGeneral: false });
    });
    if (av) {
      extraParts.push({ label: `${av.name} (противоядие)`, value: Number(av.flags.vedmak.poisonSuppressed.enduranceBonus) || 5 });
    }
  }

  const res = await actor.rollSkill(skillKey, { dc, subtitle, extraParts, skipDialog });
  if (res?.success && actor.statuses.has(statusId)) {
    await actor.toggleStatusEffect(statusId, { active: false });
    // Снять мета-эффект яда (Кринфридское −2, Бурое ×2 кровотечение, Зангвебарский / Чёрная кровь СЛ 20)
    if (statusId === "poisoned") await cleanPoisonMeta(actor);
    if (statusId === "bleeding") await clearBloodyWounds(actor);
    ui.notifications?.info?.(`${actor.name}: ${cfg.done}.`);
  }
  return res;
}

/* --------------------- Стабилизация и лечение критических ранений --------------------- */

const VALID_WOUND_STATES = new Set(["fresh", "stabilized", "treated"]);
const HEAL_CHECK_TITLE_RE = /перв\w*\s+помощ|лечащ\w*\s+прикосновен|рук[аи]\s+целител|сотворен\w*\s+заклинан|магическ\w*\s+лечен/i;

function isPureD10Roll(r) {
  if (!r) return false;
  const f = String(r.formula ?? "").replace(/\s+/g, "").toLowerCase();
  if (f !== "1d10" && f !== "1d10x10") return false;
  if ((r.terms?.length ?? 1) !== 1) return false;
  const dice = r.dice ?? [];
  if (dice.length !== 1) return false;
  const die = dice[0];
  if (die.faces !== 10 || die.number !== 1) return false;
  const active = (die.results ?? []).filter(x => x.active !== false);
  if (!active.length || active.some(x => !Number.isInteger(x.result) || x.result < 1 || x.result > 10)) return false;
  return active.reduce((s, x) => s + x.result, 0) === Number(r.total);
}

registerGMHandler("updateCritWound", async ({ actorUuid, itemId, state, healingDays }, userId) => {
  const patient = resolveActor(actorUuid);
  const wound = patient?.items?.get(itemId);
  if (!wound || wound.type !== "critWound") return;
  const user = game.users.get(userId);
  if (!user?.active) return;
  if (!VALID_WOUND_STATES.has(state)) return;

  const patch = { "system.state": state };
  if (healingDays !== undefined && healingDays !== null) {
    const days = Number(healingDays);
    if (!Number.isInteger(days) || days < 0 || days > 30) return;
    patch["system.healingDays"] = days;
  }

  // Не-ГМ: разрешаем только на своём актёре ИЛИ при наличии свежего верифицированного броска лечения в ChatMessage
  if (!user.isGM && !userOwnsAny(userId, patient)) {
    if (state === "fresh") return;
    const cutoff = Date.now() - 120_000;
    const lvl = CRIT_LEVELS[wound.system.level || "simple"];
    const minDc = lvl
      ? (state === "treated" ? Math.min(lvl.treatDC, lvl.magicDC) : Math.max(5, lvl.stabilizeDC - 5))
      : 5;
    const proof = await findRecentMessage(m => {
      if (m.author?.id !== userId || (m.timestamp ?? 0) < cutoff) return false;
      if (!m.rolls?.length) return false;
      const f = m.flags?.vedmak;
      if (f?.critTreatApplied) return false;
      const chk = f?.check;
      if (!chk?.success || !HEAL_CHECK_TITLE_RE.test(String(chk.title ?? ""))) return false;
      const speakerActor = (m.speaker?.scene && m.speaker?.token
        ? game.scenes?.get(m.speaker.scene)?.tokens?.get(m.speaker.token)?.actor
        : null) ?? (m.speaker?.actor ? game.actors.get(m.speaker.actor) : null);
      if (!speakerActor || !userOwnsAny(userId, speakerActor)) return false;
      const ct = f?.critTreat;
      if (!ct || ct.patientUuid !== patient.uuid || ct.itemId !== wound.id) return false;
      if ((state === "treated") !== (ct.mode === "treat")) return false;
      if (!Number.isFinite(chk.dc) || chk.dc < minDc) return false;
      const mainRoll = m.rolls[0];
      if (!isPureD10Roll(mainRoll)) return false;
      const natural = Number(mainRoll.dice?.[0]?.results?.[0]?.result);
      if (!Number.isFinite(natural) || !Number.isFinite(chk.base)) return false;
      if (natural === 1 && !isPureD10Roll(m.rolls[1])) return false;
      if (natural !== 1 && m.rolls.length !== 1) return false;
      if (Array.isArray(chk.parts)) {
        const sum = chk.parts.reduce((s, p) => s + (Number(p?.value) || 0), 0) + (Number(chk.luck) || 0);
        if (sum !== chk.base) return false;
      }
      const hh = hasHealingHands(speakerActor)
        ? (speakerActor.system.profession.system.definingSkill.value ?? 0) + (speakerActor.system.stats?.cra?.effective ?? 0)
        : 0;
      const maxBase = Math.max(hh, speakerActor.system.skills?.firstAid?.base ?? 0, speakerActor.system.skills?.spellCasting?.base ?? 0)
        + (speakerActor.system.luck?.max ?? 10) + 15;
      if (chk.base > maxBase) return false;
      const realTotal = natural === 1
        ? Math.max(Math.min(chk.base, 0), chk.base - Number(m.rolls[1].total))
        : chk.base + Number(mainRoll.total);
      if (!(realTotal > chk.dc)) return false;
      return true;
    });
    if (!proof) {
      return console.warn(`vedmak | отклонён updateCritWound без подтверждённого броска лечения от ${user.name ?? userId}`);
    }
    await proof.setFlag("vedmak", "critTreatApplied", true);
  }
  await wound.update(patch);
}, {
  serialKey: ({ actorUuid, itemId }) => (actorUuid && itemId ? `${actorUuid}:${itemId}` : null)
});

/** Есть ли у персонажа определяющий навык Медика «Лечащее прикосновение». */
function hasHealingHands(actor) {
  return /лечащ\w*\s+прикосновен/i.test(actor?.system?.profession?.system?.definingSkill?.name ?? "");
}

/**
 * Стабилизировать или вылечить критическое ранение в один клик (стр. 158, 173–174).
 * Автоматически подбирает лучшего лекаря отряда, учитывает СЛ по тяжести и бонусы алхимии,
 * при успехе переводит рану в `stabilized` / `treated` и считает дни заживления.
 */
export async function treatCritWound(patient, woundItem, mode = "stabilize", { healer = null, skipDialog = false } = {}) {
  if (!patient || !woundItem || woundItem.type !== "critWound") return null;
  const levelKey = woundItem.system.level || "simple";
  const lvl = CRIT_LEVELS[levelKey];
  if (!lvl) return null;
  const isTreat = mode === "treat";
  if (!isTreat && woundItem.system.state !== "fresh") {
    ui.notifications?.info?.(`«${woundItem.name}» уже стабилизировано или вылечено.`);
    return null;
  }
  if (isTreat && woundItem.system.state === "treated") {
    ui.notifications?.info?.(`«${woundItem.name}» уже вылечено.`);
    return null;
  }

  // Кандидаты-лекари: доступные текущему пользователю герои (у ГМ — вся партия + сам пациент)
  const rawPool = healer
    ? [healer]
    : game.user.isGM
      ? [...new Set([patient, ...partyActors()].filter(a => a?.type === "character" || a === patient))]
      : [...new Set([
          ...(game.user.character ? [game.user.character] : []),
          ...game.actors.filter(a => a.type === "character" && a.isOwner),
          ...(patient.isOwner ? [patient] : [])
        ])];
  if (!rawPool.length) {
    ui.notifications?.warn?.("Нет доступного персонажа для оказания помощи.");
    return null;
  }

  const scoreHealer = a => {
    const hh = hasHealingHands(a) ? (a.system.profession.system.definingSkill.value + (a.system.stats?.cra?.effective ?? 0)) : 0;
    const fa = a.system.skills?.firstAid?.base ?? 0;
    const sp = a.system.skills?.spellCasting?.base ?? 0;
    return isTreat ? Math.max(hh + 50, sp, fa) : Math.max(hh + 10, fa);
  };
  const candidates = [...rawPool].sort((a, b) => scoreHealer(b) - scoreHealer(a));

  // Снижение СЛ стабилизации от алхимии (например, адреналиновый эликсир −5) + усложнённые колющие криты (+2 СЛ)
  const stabBonus = !isTreat && patient.effects.some(e => e.active && e.flags?.vedmak?.autoDeathSave) ? -5 : 0;
  const complexDc = ctOpt("complexCrits") ? (Number(woundItem.flags?.vedmak?.ctComplexCrit?.dcBonus) || 0) : 0;
  let pickedHealer = candidates[0];
  let method = isTreat ? (hasHealingHands(pickedHealer) ? "healingHands" : ((pickedHealer.system.skills?.spellCasting?.base ?? 0) > (pickedHealer.system.skills?.firstAid?.base ?? 0) ? "magic" : "firstAid")) : "firstAid";
  let extraDc = 0;

  if (!skipDialog) {
    const healerOpts = candidates.map(a => {
      const hh = hasHealingHands(a) ? ` · Леч. прик. ${(a.system.profession.system.definingSkill.value ?? 0) + (a.system.stats?.cra?.effective ?? 0)}` : "";
      const fa = a.system.skills?.firstAid?.base ?? 0;
      return `<option value="${esc(a.uuid)}"${a === pickedHealer ? " selected" : ""}>${esc(a.name)} (Перв. помощь ${fa}${hh})</option>`;
    }).join("");
    const methodBlock = isTreat
      ? `<div class="form-group"><label>Способ лечения</label><select name="method">
          <option value="healingHands"${method === "healingHands" ? " selected" : ""}>Лечащее прикосновение (СЛ ${lvl.treatDC + complexDc}, ${lvl.treatRounds} р.)</option>
          <option value="magic"${method === "magic" ? " selected" : ""}>Магическое лечение (СЛ ${lvl.magicDC + complexDc}, ${lvl.magicCount} закл.)</option>
          <option value="firstAid"${method === "firstAid" ? " selected" : ""}>Первая помощь (СЛ ${lvl.treatDC + complexDc}, по решению ведущего)</option>
        </select></div>`
      : "";
    const dcBase = isTreat ? lvl.treatDC + complexDc : Math.max(5, lvl.stabilizeDC + stabBonus + complexDc);
    const chosen = await foundry.applications.api.DialogV2.wait({
      window: { title: `${isTreat ? "Лечение" : "Стабилизация"}: ${woundItem.name}`, icon: "fa-solid fa-kit-medical" },
      classes: ["vedmak", "vedmak-dialog", "check-dialog"],
      position: { width: 460 },
      content: `<div class="vedmak-roll-dialog">
        <header class="dlg-head">
          <div class="dlg-ident">
            <span class="dlg-title">${isTreat ? "Лечение критического ранения" : "Стабилизация критического ранения"}</span>
            <span class="dlg-sub">${esc(patient.name)} · ${esc(woundItem.name)} (${esc(lvl.label)})</span>
          </div>
          <div class="dlg-base"><span class="cap">СЛ</span><b>${dcBase}</b></div>
        </header>
        <div class="dlg-body">
          <div class="form-group"><label>Кто оказывает помощь</label><select name="healerUuid">${healerOpts}</select></div>
          ${methodBlock}
          <div class="form-group"><label>Поправка к СЛ (например, +3 от гавенкарского болта)</label><input type="number" name="extraDc" value="0" step="1"></div>
          ${stabBonus ? `<p class="hint">Эликсир снижает СЛ стабилизации на ${Math.abs(stabBonus)}.</p>` : ""}
          ${complexDc ? `<p class="hint">Колющее критическое ранение (хоумрул): СЛ стабилизации и лечения +${complexDc}.</p>` : ""}
        </div>
      </div>`,
      buttons: [
        {
          action: "roll", label: isTreat ? "Лечить" : "Стабилизировать", default: true,
          callback: (e, btn) => {
            const f = btn.form.elements;
            return {
              healerUuid: f.healerUuid.value,
              method: f.method?.value ?? "firstAid",
              extraDc: Number(f.extraDc?.value) || 0
            };
          }
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!chosen || chosen === "cancel") return null;
    pickedHealer = resolveActor(chosen.healerUuid) ?? pickedHealer;
    method = chosen.method;
    extraDc = chosen.extraDc;
  }

  const baseDc = isTreat
    ? (method === "magic" ? lvl.magicDC : lvl.treatDC) + complexDc
    : Math.max(5, lvl.stabilizeDC + stabBonus + complexDc);
  const dc = Math.max(5, baseDc + extraDc);
  const subtitle = `${isTreat ? "Лечение" : "Стабилизация"}: ${woundItem.name} (${patient.name})`;

  let res = null;
  const treatFlags = {
    critTreat: {
      patientUuid: patient.uuid,
      itemId: woundItem.id,
      mode: isTreat ? "treat" : "stabilize",
      method,
      healerUuid: pickedHealer.uuid
    }
  };
  if (method === "healingHands" && hasHealingHands(pickedHealer)) {
    res = await pickedHealer.rollDefining({ dc, subtitle, skipDialog, flags: treatFlags });
  } else if (method === "magic") {
    res = await pickedHealer.rollSkill("spellCasting", { dc, subtitle, skipDialog, flags: treatFlags });
  } else {
    res = await pickedHealer.rollSkill("firstAid", { dc, subtitle, skipDialog, flags: treatFlags });
  }
  if (!res) return null;

  if (res.success) {
    const nextState = isTreat ? "treated" : "stabilized";
    let healingDays;
    if (isTreat) {
      const body = Math.max(3, Math.min(13, patient.system.stats?.body?.raw ?? 5));
      const idx = ["simple", "complex", "difficult"].indexOf(levelKey);
      healingDays = idx >= 0 ? HEALING_DAYS[body][idx] : 0;
      // «Практическая резня» — вдвое дольше, «Эффективная хирургия» — вдвое быстрее (PLAN 4.354)
      if (healingDays) healingDays = healDays(patient, healingDays);
    }
    if (patient.isOwner) {
      const patch = { "system.state": nextState };
      if (healingDays !== undefined) patch["system.healingDays"] = healingDays;
      await woundItem.update(patch);
    } else {
      await asGM("updateCritWound", { actorUuid: patient.uuid, itemId: woundItem.id, state: nextState, healingDays });
    }
    const msg = isTreat
      ? `Ранение «${woundItem.name}» у ${patient.name} вылечено${healingDays ? ` (штрафы пройдут через ${healingDays} дн.)` : ""}.`
      : `Ранение «${woundItem.name}» у ${patient.name} стабилизировано.`;
    ui.notifications?.info?.(msg);
  }
  return res;
}
