// «Межсезонье и Наставники» (Downtime & Training, корник стр. 60 + PLAN 4.362):
// Проведение N дней/недель между приключениями для всего отряда с единым сдвигом календаря,
// обучением у наставника, заработком по профессии, лечением ран, починкой снаряжения,
// алхимической заготовкой, процентами банка и публикацией общей летописи в чат.

import { SYSTEM_ID, esc, partyActors, refuse, compareRu, plural } from "../util.mjs";
import { SKILLS } from "../config/skills.mjs";
import { DAY, advance as advanceCalendar, dateOf } from "../calendar/calendar.mjs";
import { applyRestForActor } from "../combat/camp.mjs";
import { buildSkillParts } from "../core/skill-parts.mjs";
import { performCheck } from "../dice/check.mjs";
import { postCard } from "../core/cards.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { playSound } from "../fx/sounds.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export const DOWNTIME_ACTIVITIES = {
  mentor:  { label: "Обучение у наставника",     icon: "fa-graduation-cap" },
  work:    { label: "Заработок по профессии",    icon: "fa-coins" },
  heal:    { label: "Отдых и лечение ран",       icon: "fa-heart-pulse" },
  repair:  { label: "Починка снаряжения отряда", icon: "fa-hammer" },
  alchemy: { label: "Заготовка алхимии",         icon: "fa-flask" },
  layLow:  { label: "Залечь на дно (−Розыск)",   icon: "fa-user-secret" },
  research:{ label: "Изучение улик и Фокус",     icon: "fa-magnifying-glass" },
  free:    { label: "Свободные дела / заметка",  icon: "fa-feather" }
};

const SETTLEMENT_WAGE = {
  village: { label: "Деревня (×0.75)", basePerDay: 9 },
  town:    { label: "Городок (×1.0)",  basePerDay: 15 },
  city:    { label: "Столица (×1.4)",  basePerDay: 22 }
};

function heroDefiningSkill(actor) {
  const profSys = actor?.system?.profession?.system;
  const def = profSys?.definingSkill;
  if (typeof def === "string" && SKILLS[def]) return def;
  if (def && typeof def === "object") {
    if (typeof def.key === "string" && SKILLS[def.key]) return def.key;
    const defName = String(def.name ?? "").trim().toLowerCase();
    if (defName) {
      const matched = Object.entries(SKILLS).find(([, cfg]) => String(cfg?.label ?? "").trim().toLowerCase() === defName)?.[0];
      if (matched) return matched;
    }
  }
  const profSkills = Array.isArray(profSys?.skills) ? profSys.skills.filter(k => SKILLS[k]) : [];
  if (profSkills.length) {
    let bestProf = profSkills[0];
    let bestProfVal = -1;
    for (const k of profSkills) {
      const cur = Number(actor?.system?.skills?.[k]?.value) || 0;
      if (cur > bestProfVal) { bestProfVal = cur; bestProf = k; }
    }
    if (bestProfVal > 0) return bestProf;
  }
  let best = "business";
  let bestVal = -1;
  for (const [k, v] of Object.entries(actor?.system?.skills ?? {})) {
    const cur = Number(v?.value) || 0;
    if (SKILLS[k] && cur > bestVal) { bestVal = cur; best = k; }
  }
  return best;
}

/** Починить все повреждённые оружия/броню/щиты у списка актёров; вернуть число отремонтированных предметов. */
async function repairPartyGear(targets, budget) {
  let repaired = 0;
  const names = [];
  let left = Math.max(1, budget);
  for (const a of targets) {
    const updates = [];
    for (const item of a.items) {
      if (left <= 0) break;
      const src = item._source?.system ?? item.system;
      const isShield = item.type === "armor" && Boolean(src?.isShield ?? item.system?.isShield);
      if (item.type === "weapon" || isShield) {
        const rel = src?.reliability ?? item.system?.reliability;
        const maxRel = Number(rel?.max ?? 0);
        const curRel = Number(rel?.value ?? maxRel);
        if (maxRel > 0 && curRel < maxRel) {
          updates.push({ _id: item.id, "system.reliability.value": maxRel });
          repaired++; left--; names.push(`${item.name} (${a.name})`);
        }
      } else if (item.type === "armor" && (src?.sp || item.system?.sp)) {
        const srcSp = src?.sp ?? item.system.sp;
        const patch = { _id: item.id };
        let dirty = false;
        for (const [loc, val] of Object.entries(srcSp)) {
          const maxSp = Number(val?.max ?? 0);
          const curSp = Number(val?.value ?? maxSp);
          if (maxSp > 0 && curSp < maxSp) {
            patch[`system.sp.${loc}.value`] = maxSp;
            dirty = true;
          }
        }
        if (dirty) {
          updates.push(patch);
          repaired++; left--; names.push(`${item.name} (${a.name})`);
        }
      }
    }
    if (updates.length) await a.updateEmbeddedDocuments("Item", updates);
  }
  return { repaired, names };
}

/**
 * Провести межсезонье по плану:
 * @param {object} plan — { days, settlementSize, advanceTime, tickBank, entries: [{ actorId, activity, skill, mentorRank, feePerDay, autoRank, note }] }
 */
export async function executeDowntime(plan = {}) {
  if (!game.user?.isGM) return refuse("Проводить межсезонье может только ведущий.");
  const days = Math.max(1, Math.min(90, Math.round(Number(plan.days) || 7)));
  const sizeKey = SETTLEMENT_WAGE[plan.settlementSize] ? plan.settlementSize : "town";
  const wageCfg = SETTLEMENT_WAGE[sizeKey];
  const entries = Array.isArray(plan.entries) ? plan.entries : [];
  if (!entries.length) return refuse("Выберите хотя бы одного героя для межсезонья.");

  const party = entries.map(e => game.actors.get(e.actorId)).filter(Boolean);
  const startDate = dateOf();
  const reportRows = [];

  for (const e of entries) {
    const actor = game.actors.get(e.actorId);
    if (!actor) continue;
    const act = DOWNTIME_ACTIVITIES[e.activity] ? e.activity : "heal";

    if (act === "mentor") {
      const skKey = SKILLS[e.skill] ? e.skill : "swordsmanship";
      const skLabel = SKILLS[skKey].label;
      const curRank = Number(actor.system.skills?.[skKey]?.value ?? 0);
      const mentorRank = Math.max(1, Math.min(10, Math.round(Number(e.mentorRank) || 7)));
      const feePerDay = Math.max(0, Math.round(Number(e.feePerDay) || 0));
      const totalFee = feePerDay * days;

      // Списание платы наставнику
      const crowns = Number(actor.system.money?.crowns ?? 0);
      let paid = 0;
      let effectiveDays = days;
      if (totalFee > 0) {
        if (crowns >= totalFee) {
          paid = totalFee;
          await actor.update({ "system.money.crowns": crowns - paid });
        } else {
          effectiveDays = Math.floor(crowns / Math.max(1, feePerDay));
          paid = effectiveDays * feePerDay;
          if (paid > 0) await actor.update({ "system.money.crowns": crowns - paid });
        }
      }

      if (effectiveDays <= 0) {
        reportRows.push({ actor: actor.name, icon: "fa-graduation-cap", text: `<b>Обучение (${esc(skLabel)}):</b> не хватило крон на оплату наставника (${feePerDay} кр./день).` });
        continue;
      }

      const eduParts = buildSkillParts(actor, "education");
      const check = await performCheck({ actor, title: `Обучение: ${skLabel}`, parts: eduParts, dc: 14, toChat: false });
      const bonusDay = check.success ? Math.max(1, Math.floor(effectiveDays / 5)) : 0;
      const capLimit = Math.max(0, mentorRank - curRank);
      const earnedPts = effectiveDays + bonusDay;

      const prevMap = foundry.utils.deepClone(actor.getFlag?.(SYSTEM_ID, "mentorProgress") ?? {});
      let pool = (Number(prevMap[skKey]) || 0) + earnedPts;
      let gainedRanks = 0;
      let gainedIp = 0;

      if (e.autoRank && capLimit > 0) {
        let rankNow = curRank;
        const mult = SKILLS[skKey]?.difficult ? 2 : 1;
        while (gainedRanks < capLimit) {
          const need = Math.max(1, (rankNow === 0 ? 1 : rankNow) * mult);
          if (pool < need) break;
          pool -= need;
          rankNow++;
          gainedRanks++;
        }
        prevMap[skKey] = pool;
        const upd = { [`flags.${SYSTEM_ID}.mentorProgress`]: prevMap };
        if (gainedRanks > 0) upd[`system.skills.${skKey}.value`] = curRank + gainedRanks;
        await actor.update(upd);
      } else {
        // Начисление учебных О.У. (1 О.У. за 2 дня занятий + бонус за успешную проверку Обучения)
        gainedIp = Math.max(1, Math.floor(earnedPts / 2));
        const curIp = Number(actor.system.improvementPoints?.value ?? 0);
        const curTot = Number(actor.system.improvementPoints?.total ?? 0);
        await actor.update({
          "system.improvementPoints.value": curIp + gainedIp,
          "system.improvementPoints.total": curTot + gainedIp
        });
      }

      const restRes = await applyRestForActor(actor, { days: Math.max(1, Math.floor(days / 2)), care: false, clearToxicity: true });
      const detail = gainedRanks > 0
        ? `навык <b>${esc(skLabel)} ${curRank} → ${curRank + gainedRanks}</b> (остаток прогресса: ${pool} дн.)`
        : gainedIp > 0
          ? `получено <b>+${gainedIp} О.У.</b> на тренировку «${esc(skLabel)}»`
          : `накоплен прогресс по «${esc(skLabel)}»: <b>${pool}</b> дн.${capLimit <= 0 ? " (наставник не выше вашего уровня)" : ""}`;
      reportRows.push({
        actor: actor.name,
        icon: "fa-graduation-cap",
        text: `<b>Наставник (${effectiveDays} дн.${paid ? `, −${paid} кр.` : ""}):</b> Обучение ${check.total} vs СЛ 14 — ${detail}.${restRes?.hpDelta > 0 ? ` (+${restRes.hpDelta} ПЗ)` : ""}`
      });
      continue;
    }

    if (act === "work") {
      const skKey = SKILLS[e.skill] ? e.skill : heroDefiningSkill(actor);
      const skLabel = SKILLS[skKey].label;
      const parts = buildSkillParts(actor, skKey);
      const check = await performCheck({ actor, title: `Заработок: ${skLabel}`, parts, dc: 14, toChat: false });
      const margin = check.total - 14;
      const mult = check.success ? (1 + Math.min(1.5, Math.max(0, margin) * 0.1)) : 0.45;
      const earned = Math.max(days * 2, Math.round(wageCfg.basePerDay * days * mult));
      const curCrowns = Number(actor.system.money?.crowns ?? 0);
      await actor.update({ "system.money.crowns": curCrowns + earned });
      reportRows.push({
        actor: actor.name,
        icon: "fa-coins",
        text: `<b>Заработок (${esc(skLabel)}, ${check.total} vs СЛ 14):</b> заработано <b>+${earned} кр.</b> за ${days} ${plural(days, "день", "дня", "дней")}.`
      });
      continue;
    }

    if (act === "heal") {
      const rest = await applyRestForActor(actor, {
        days, care: true, touch: false, exertion: false, clearToxicity: true, clearExpired: true, campMode: "inn"
      });
      const notes = [];
      if (rest?.hpDelta > 0) notes.push(`+${rest.hpDelta} ПЗ`);
      if (rest?.staDelta > 0) notes.push(`+${rest.staDelta} Вын`);
      if (rest?.healedWounds?.length) notes.push(`зажили раны: ${rest.healedWounds.join(", ")}`);
      reportRows.push({
        actor: actor.name,
        icon: "fa-heart-pulse",
        text: `<b>Отдых и лечение (${days} дн.):</b> ${notes.length ? esc(notes.join("; ")) : "полное восстановление сил и снятие токсичности"}.`
      });
      continue;
    }

    if (act === "repair") {
      const parts = buildSkillParts(actor, "crafting");
      const check = await performCheck({ actor, title: "Починка снаряжения отряда", parts, dc: 14, toChat: false });
      const budget = check.success ? Math.max(2, days * 2) : Math.max(1, Math.floor(days / 2));
      const rep = await repairPartyGear(party, budget);
      reportRows.push({
        actor: actor.name,
        icon: "fa-hammer",
        text: `<b>Починка отряда (Ремесло ${check.total} vs СЛ 14):</b> ${rep.repaired > 0 ? `отремонтировано <b>${rep.repaired}</b> предм. (${esc(rep.names.slice(0, 4).join(", "))}${rep.names.length > 4 ? "…" : ""})` : "повреждённого оружия и брони у отряда не нашлось"}.`
      });
      continue;
    }

    if (act === "alchemy") {
      const parts = buildSkillParts(actor, "alchemy");
      const check = await performCheck({ actor, title: "Заготовка алхимии", parts, dc: 14, toChat: false });
      const formulas = actor.items.filter(i => i.type === "recipe" && i.system?.isFormula);
      const chosen = (e.formulaId ? formulas.find(f => f.id === e.formulaId) : null) ?? formulas[0] ?? null;
      const maxBatches = check.success ? Math.max(1, Math.min(6, Math.ceil(days / 2))) : 0;
      let brewedText = "неудачная варка — время и реагенты потрачены впустую";
      if (maxBatches > 0 && chosen) {
        const { findItemData, giveItem, substanceItems } = await import("../crafting/craft.mjs");
        const resultName = String(chosen.system.result?.name || chosen.name || "").trim();
        const resultType = chosen.system.result?.type || "alchemical";
        const itemData = resultName ? await findItemData(resultName, resultType).catch(() => null) : null;
        if (!itemData || !itemData.name) {
          brewedText = `не удалось определить предмет по формуле «${esc(chosen.name)}» — реагенты и кроны не списаны`;
        } else {
          const subsNeed = chosen.system.substanceList ?? [];
          let crafted = 0;
          let spentCrowns = 0;
          const reagentCost = Math.max(15, Number(chosen.system.surcharge) || 25);
          for (let b = 0; b < maxBatches; b++) {
            const hasAllSubs = subsNeed.length > 0 && subsNeed.every(([sk, need]) =>
              substanceItems(actor, sk).reduce((s, i) => s + (i.system.quantity ?? 1), 0) >= need
            );
            if (hasAllSubs) {
              const updates = [], deletes = [];
              for (const [sk, needRaw] of subsNeed) {
                let left = needRaw;
                for (const it of substanceItems(actor, sk)) {
                  if (left <= 0) break;
                  const have = it.system.quantity ?? 1;
                  const take = Math.min(have, left);
                  left -= take;
                  if (have - take <= 0) deletes.push(it.id);
                  else updates.push({ _id: it.id, "system.quantity": have - take });
                }
              }
              if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
              if (deletes.length) await actor.deleteEmbeddedDocuments("Item", deletes);
              crafted++;
            } else {
              const curMoney = Number(actor.system.money?.crowns ?? 0);
              if (curMoney >= reagentCost) {
                await actor.update({ "system.money.crowns": curMoney - reagentCost });
                spentCrowns += reagentCost;
                crafted++;
              } else {
                break;
              }
            }
          }
          if (crafted > 0) {
            await giveItem(actor, itemData, crafted);
            brewedText = `сварено <b>${esc(itemData.name)} ×${crafted}</b>${spentCrowns ? ` (докуплены реагенты: −${spentCrowns} кр.)` : " (из своих субстанций)"}`;
          } else {
            brewedText = `не хватило ни субстанций, ни крон (${reagentCost} кр./порция) на «${esc(resultName)}»`;
          }
        }
      } else if (maxBatches > 0) {
        const curCrowns = Number(actor.system.money?.crowns ?? 0);
        const bonus = maxBatches * 10;
        await actor.update({ "system.money.crowns": curCrowns + bonus });
        brewedText = `собраны и проданы травяные настойки (<b>+${bonus} кр.</b>)`;
      }
      reportRows.push({
        actor: actor.name,
        icon: "fa-flask",
        text: `<b>Алхимия (${check.total} vs СЛ 14):</b> ${brewedText}.`
      });
      continue;
    }

    if (act === "layLow") {
      if (ccEnabled("wantedHeat")) {
        const { detectCurrentWantedRegion, adjustHeat, regionLabel } = await import("../campaign/wanted.mjs");
        const rKey = detectCurrentWantedRegion();
        const drop = -Math.max(1, Math.floor(days / 5));
        await adjustHeat(rKey, drop, `Затаился в межсезонье (${days} дн.)`, { actor, silent: true });
        reportRows.push({
          actor: actor.name,
          icon: "fa-user-secret",
          text: `<b>Залёг на дно (${days} дн.):</b> Дурная слава в регионе «${esc(regionLabel(rKey))}» снижена на <b>${Math.abs(drop)}</b>.`
        });
      } else {
        reportRows.push({ actor: actor.name, icon: "fa-user-secret", text: "<b>Залёг на дно:</b> модуль «Розыск» выключен." });
      }
      continue;
    }

    if (act === "research") {
      const { restFocus } = await import("../investigation/investigation.mjs");
      await restFocus(actor).catch(() => {});
      const parts = buildSkillParts(actor, "deduction");
      const check = await performCheck({ actor, title: "Изучение улик (межсезонье)", parts, dc: 14, toChat: false });
      reportRows.push({
        actor: actor.name,
        icon: "fa-magnifying-glass",
        text: `<b>Изучение дела (Дедукция ${check.total} vs СЛ 14):</b> Фокус восстановлен${check.success ? "; систематизированы записи (+зацепка ведущего)" : ""}.`
      });
      continue;
    }

    // free
    await applyRestForActor(actor, { days: Math.max(1, Math.floor(days / 2)), care: false, clearToxicity: true });
    reportRows.push({
      actor: actor.name,
      icon: "fa-feather",
      text: `<b>Свободные дела:</b> ${esc(e.note || "отдых, припасы и личные дела в поселении")}.`
    });
  }

  if (plan.advanceTime !== false) {
    await advanceCalendar(days * DAY);
  }
  let bankNote = "";
  if (plan.tickBank && days >= 28 && ccEnabled("continentalBank")) {
    try {
      const { accrueMonthlyBankInterest } = await import("../campaign/banking.mjs");
      const { setWorldSetting } = await import("../core/sockets.mjs");
      const months = Math.floor(days / 28);
      for (let i = 0; i < months; i++) await accrueMonthlyBankInterest({ apply: true });
      // Фиксируем месяц в chroniclePulseState, чтобы Пульс не предложил начислить % повторно
      const curPulse = foundry.utils.deepClone(game.settings.get(SYSTEM_ID, "chroniclePulseState") ?? {});
      const nowD = dateOf();
      curPulse.lastBankMonth = `${nowD.year}-${nowD.month}`;
      await setWorldSetting("chroniclePulseState", curPulse).catch(() => {});
      bankNote = `Начислены банковские проценты за ${months} ${plural(months, "месяц", "месяца", "месяцев")}.`;
    } catch (err) { console.warn("vedmak | downtime bank tick:", err); }
  }
  const endDate = dateOf();
  playSound("ui-coin");

  const listHtml = reportRows.map(r => `<li><i class="fa-solid ${r.icon}" aria-hidden="true"></i> <b>${esc(r.actor)}:</b> ${r.text}</li>`).join("");
  const dtTitle = `Межсезонье: ${days} ${plural(days, "день", "дня", "дней")}`;
  const dtSub = `${startDate.label ?? `${startDate.day}.${startDate.month}.${startDate.year}`} → ${endDate.label ?? `${endDate.day}.${endDate.month}.${endDate.year}`} · ${wageCfg.label}`;
  const dtBody = `<ul class="vd-dt-report">${listHtml}</ul>`
    + (bankNote ? `<p class="hint" style="margin-top:6px"><i class="fa-solid fa-landmark"></i> ${esc(bankNote)}</p>` : "");
  await postCard(null, dtTitle, dtBody, {
    subtitle: dtSub,
    icon: "fa-solid fa-hourglass-half",
    cls: "vd-downtime-card",
    speaker: { alias: "Летопись межсезонья" }
  });

  return { days, rows: reportRows, bankNote };
}

/* -------------------------------------------------------------------------- */
/*  Окно «Межсезонье и Наставники» (ApplicationV2)                            */
/* -------------------------------------------------------------------------- */

export class DowntimeApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-downtime",
    classes: ["vedmak", "vd-tool-win", "vd-downtime"],
    window: { title: "Межсезонье и Наставники", icon: "fa-solid fa-hourglass-half", resizable: true },
    position: { width: 840, height: 660 },
    actions: {
      setDays: DowntimeApp.#onSetDays,
      runDowntime: DowntimeApp.#onRunDowntime
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/downtime.hbs", scrollable: [".vd-dt-scroll"] }
  };

  #busy = false;

  constructor(options = {}) {
    super(options);
    this.days = Math.max(1, Number(options.days) || 7);
    this.settlementSize = options.settlementSize || "town";
    this.advanceTime = true;
    this.tickBank = true;
    this.heroPlans = new Map();
  }

  static open(options = {}) {
    if (!game.user?.isGM) {
      ui.notifications.warn("Проводить межсезонье может только ведущий.");
      return null;
    }
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (existing) {
      Promise.resolve(existing.render({ force: true }))
        .then(() => { if (existing.rendered) existing.bringToFront?.(); })
        .catch(() => {});
      return existing;
    }
    const app = new this(options);
    app.render({ force: true });
    return app;
  }

  #readForm() {
    const el = this.element;
    if (!el) return;
    const daysVal = Number(el.querySelector('input[name="days"]')?.value);
    if (Number.isFinite(daysVal) && daysVal >= 1) this.days = Math.min(90, Math.round(daysVal));
    this.settlementSize = el.querySelector('select[name="settlementSize"]')?.value || this.settlementSize;
    this.advanceTime = !!el.querySelector('input[name="advanceTime"]')?.checked;
    this.tickBank = !!el.querySelector('input[name="tickBank"]')?.checked;

    for (const row of el.querySelectorAll("[data-hero-id]")) {
      const id = row.dataset.heroId;
      this.heroPlans.set(id, {
        enabled: !!row.querySelector('[data-f="enabled"]')?.checked,
        activity: row.querySelector('[data-f="activity"]')?.value || "heal",
        skill: row.querySelector('[data-f="skill"]')?.value || "swordsmanship",
        mentorRank: Number(row.querySelector('[data-f="mentorRank"]')?.value) || 7,
        feePerDay: Number(row.querySelector('[data-f="feePerDay"]')?.value) || 0,
        autoRank: !!row.querySelector('[data-f="autoRank"]')?.checked,
        formulaId: row.querySelector('[data-f="formulaId"]')?.value || "",
        note: row.querySelector('[data-f="note"]')?.value || ""
      });
    }
  }

  async _prepareContext() {
    const skillOpts = Object.entries(SKILLS)
      .map(([k, v]) => ({ key: k, label: v.label }))
      .sort((a, b) => compareRu(a.label, b.label));

    const heroes = partyActors().map(a => {
      const saved = this.heroPlans.get(a.id) ?? {
        enabled: true,
        activity: "mentor",
        skill: heroDefiningSkill(a),
        mentorRank: 7,
        feePerDay: 5,
        autoRank: true,
        formulaId: "",
        note: ""
      };
      const formulas = a.items
        .filter(i => i.type === "recipe" && i.system?.isFormula)
        .map(f => ({ id: f.id, name: f.system.result?.name || f.name, selected: f.id === saved.formulaId }));
      const progress = a.getFlag?.(SYSTEM_ID, "mentorProgress")?.[saved.skill] ?? 0;
      return {
        id: a.id,
        name: a.name,
        img: a.img,
        crowns: a.system.money?.crowns ?? 0,
        hp: `${a.system.hp?.value ?? 0}/${a.system.hp?.max ?? 0}`,
        plan: saved,
        progress,
        activities: Object.entries(DOWNTIME_ACTIVITIES).map(([k, v]) => ({ key: k, label: v.label, selected: k === saved.activity })),
        skills: skillOpts.map(s => ({ ...s, rank: a.system.skills?.[s.key]?.value ?? 0, selected: s.key === saved.skill })),
        formulas,
        isMentor: saved.activity === "mentor",
        isWork: saved.activity === "work",
        isAlchemy: saved.activity === "alchemy",
        isFree: saved.activity === "free"
      };
    });

    const curDate = dateOf();
    return {
      days: this.days,
      curDateLabel: curDate.label ?? `${curDate.day}.${curDate.month}.${curDate.year}`,
      settlementSize: this.settlementSize,
      settlements: Object.entries(SETTLEMENT_WAGE).map(([k, v]) => ({ key: k, label: v.label, selected: k === this.settlementSize })),
      advanceTime: this.advanceTime,
      tickBank: this.tickBank,
      bankEnabled: ccEnabled("continentalBank"),
      heroes
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;
    if (!el) return;
    for (const sel of el.querySelectorAll('[data-f="activity"]')) {
      sel.addEventListener("change", () => {
        this.#readForm();
        this.render();
      });
    }
  }

  static #onSetDays(_ev, target) {
    this.#readForm();
    this.days = Math.max(1, Number(target.dataset.days) || 7);
    this.render();
  }

  static async #onRunDowntime() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      this.#readForm();
      const entries = [];
      for (const a of partyActors()) {
        const p = this.heroPlans.get(a.id);
        if (p && !p.enabled) continue;
        entries.push({ actorId: a.id, ...(p ?? { activity: "heal" }) });
      }
      const res = await executeDowntime({
        days: this.days,
        settlementSize: this.settlementSize,
        advanceTime: this.advanceTime,
        tickBank: this.tickBank,
        entries
      });
      if (res) this.render();
    } finally {
      this.#busy = false;
    }
  }
}
