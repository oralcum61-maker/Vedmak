// Привал и лагерь отряда (PLAN 4.296): единый отдых партии с уходом Первой помощи (СЛ 14),
// отсчётом заживления критических ранений (стр. 173–174), очисткой токсичности и истёкших эффектов,
// ночным дозором и синхронизацией времени с Календарём Континента и картой vedmak-map.

import { HEALING_DAYS } from "../config/combat.mjs";
import { renderTemplate, partyActors, ringHtml } from "../util.mjs";
import { dateOf, partOfDay, currentWeather, weatherInfo, advance, advanceTo } from "../calendar/calendar.mjs";
import { detectCurrentPartyBiome } from "../map/continent-geo.mjs";
import { postCard } from "../core/cards.mjs";
import { resolveActor } from "../core/sockets.mjs";
import { deleteEffectsSafe } from "../core/effect-lifecycle.mjs";
import { runPipeline } from "../core/pipeline.mjs";
import { playSound } from "../fx/sounds.mjs";
import { recoverResolveOnRest } from "./verbal.mjs";
import { aggregateDiseaseFlags } from "../config/diseases-flags.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { clearToxicPoison } from "../crafting/alchemy/potions.mjs";
import { ensureRareCss } from "../apps/lazy-ui.mjs";

const { DialogV2 } = foundry.applications.api;

export const CAMP_MODES = {
  short:  { label: "Короткий привал",  hint: "1 час · передышка и Вын до максимума",         hours: 1,  days: 0, care: false, watch: false, exertion: false },
  night:  { label: "Ночёвка в лагере", hint: "8 часов · 1 день отдыха, уход, дозор",           hours: 8,  days: 1, care: true,  watch: true,  exertion: false },
  tavern: { label: "Ночь в корчме",    hint: "до утра · 1 день отдыха, тепло (−1 СЛ ухода)",   hours: 9,  days: 1, care: true,  watch: false, exertion: false },
  days:   { label: "Длительный лагерь", hint: "несколько дней · лечение ран и восстановление", hours: 24, days: 2, care: true,  watch: true,  exertion: false }
};

function fmtHours(hours, toDawn) {
  if (toDawn) return "до рассвета";
  if (hours >= 24 && hours % 24 === 0) {
    const d = hours / 24;
    return `${d} дн.`;
  }
  return `${hours} ч`;
}

/**
 * Применить отдых к одному персонажу по правилам корника (стр. 173–174).
 * @param {Actor} actor
 * @param {object} opts — { days, care, touch, exertion, clearToxicity, clearExpired }
 */
export async function applyRestForActor(actor, {
  days = 1,
  care = true,
  touch = false,
  exertion = false,
  clearToxicity = true,
  clearExpired = true,
  campMode = "night",
  estateUuid = ""
} = {}) {
  if (!actor) return null;
  if (!game.user.isGM && !actor.isOwner) {
    const hp = actor.system.hp?.value ?? 0;
    const sta = actor.system.sta?.value ?? 0;
    return {
      uuid: actor.uuid, name: actor.name, img: actor.img,
      hpBefore: hp, hpAfter: hp, hpMax: actor.system.hp?.max ?? hp, hpDelta: 0,
      staBefore: sta, staAfter: sta, staMax: actor.system.sta?.max ?? sta, staDelta: 0,
      healedWounds: [], tickingWounds: [],
      notes: ["Нет прав на изменение персонажа — пропущен."]
    };
  }
  if (actor.statuses?.has("dead")) {
    const hp = actor.system.hp?.value ?? 0;
    const sta = actor.system.sta?.value ?? 0;
    return {
      uuid: actor.uuid, name: actor.name, img: actor.img,
      hpBefore: hp, hpAfter: hp, hpMax: actor.system.hp?.max ?? hp, hpDelta: 0,
      staBefore: sta, staAfter: sta, staMax: actor.system.sta?.max ?? sta, staDelta: 0,
      healedWounds: [], tickingWounds: [],
      notes: ["Персонаж мёртв — отдых не применяется."]
    };
  }

  const notes = [];
  const healedWounds = [];
  const tickingWounds = [];

  // Сначала снимаем истёкшие/алхимические эффекты (через deleteEffectsSafe — с откатом баффов к ПЗ/Вын),
  // чтобы максимумы ПЗ и Вын для отдыха считались уже без истёкших эликсиров.
  // Эффект «Спячка» берсерка оставляем до шага восстановления, где он расходуется этим отдыхом.
  if (clearExpired) {
    const expiredIds = actor.effects
      .filter(e => {
        if (days > 0 && e.flags?.vedmak?.bearHibernate) return false;
        return e.duration?.expired || (days > 0 && clearToxicity && e.flags?.vedmak?.alchemy && !e.flags?.vedmak?.permanent);
      })
      .map(e => e.id);
    if (expiredIds.length) {
      const live = expiredIds.filter(id => actor.effects.has(id));
      if (live.length) {
        try { await deleteEffectsSafe(actor, live, { vedmakToxicityChecked: true }); }
        catch { /* уже снят */ }
        notes.push(`Истекло эффектов: ${live.length}`);
      }
    }
  }

  const sys = actor.system;
  const hpBefore = sys.hp?.value ?? 0;
  const hpMax = sys.hp?.max ?? hpBefore;
  const staBefore = sys.sta?.value ?? 0;
  const staMax = sys.sta?.max ?? staBefore;
  const rec = sys.derived?.rec ?? 0;

  const df = aggregateDiseaseFlags(actor);
  const estate = (ccEnabled("propertyHoldings") && estateUuid) ? resolveActor(estateUuid) : null;
  const estRest = estate?.type === "estate" ? (estate.system?.derived?.restBonuses ?? null) : null;

  const update = {};
  let staAfter = staBefore;
  if (!df.noRest) {
    update["system.sta.value"] = staMax;
    staAfter = staMax;
  } else {
    notes.push("Болезнь (Плясовая чума): сон не восстанавливает Вын и ПЗ");
  }
  let hpAfter = hpBefore;

  if (days > 0) {
    const disinfected = actor.effects.find(e => e.flags?.vedmak?.disinfected);
    const hibernate = actor.effects.find(e => e.active && e.flags?.vedmak?.bearHibernate);
    let perDay = 0;
    if (df.noNaturalHeal || df.noRest) {
      perDay = 0;
      notes.push("Болезнь препятствует естественному восстановлению ПЗ");
    } else if (care) {
      perDay = exertion ? Math.floor(rec / 2) : rec;
      if (touch) perDay += 3;
      if (disinfected) perDay += 2;
      if (estRest) {
        perDay = Math.max(0, perDay + (estRest.hpPerDay ?? 0));
        if (estRest.note) notes.push(`Владение «${estate.name}»: ${estRest.note}`);
      }
    }
    const sleepDay = hibernate && !(df.noNaturalHeal || df.noRest) ? 2 * (perDay || rec) : 0;
    const healed = hibernate ? sleepDay + perDay * (days - 1) : perDay * days;
    hpAfter = Math.min(hpMax, hpBefore + healed);
    update["system.hp.value"] = hpAfter;
    if (hibernate && !(df.noNaturalHeal || df.noRest)) {
      notes.push(`Спячка: +${healed} ПЗ`);
    } else if (!care && hpBefore < hpMax && !(df.noNaturalHeal || df.noRest)) {
      notes.push("Без ухода ПЗ не восстановились");
    }

    // Очистка токсичности и прицеливания после полноценного сна
    if (clearToxicity && (sys.toxicity?.value ?? 0) > 0) {
      update["system.toxicity.value"] = 0;
      notes.push("Токсичность сброшена");
    }
    if (actor.getFlag("vedmak", "aim")) {
      await actor.unsetFlag("vedmak", "aim");
    }

    await actor.update(update, { vedmakToxicityChecked: true });

    // Явно проверяем снятие токсичного отравления (выше vedmakToxicityChecked подавил хук)
    if (clearToxicity || clearExpired) {
      if (await clearToxicPoison(actor)) notes.push("Отравление от токсичности прошло");
    }

    // Отсчёт дней заживления вылеченных критических ранений (смертельные — навсегда)
    const done = [];
    for (const wound of actor.itemTypes.critWound ?? []) {
      if (wound.system.state !== "treated" || wound.system.level === "deadly") continue;
      let leftDays = wound.system.healingDays;
      if (!leftDays) {
        const body = Math.max(3, Math.min(13, sys.stats?.body?.raw ?? 5));
        const idx = ["simple", "complex", "difficult"].indexOf(wound.system.level);
        leftDays = HEALING_DAYS[body]?.[idx] ?? 0;
      }
      if (disinfected && !wound.flags?.vedmak?.disinfected) {
        leftDays = Math.max(0, leftDays - 2);
        await wound.setFlag("vedmak", "disinfected", true);
      }
      if (hibernate) leftDays = Math.max(0, leftDays - 2);
      const left = leftDays - days;
      if (left <= 0) {
        done.push(wound);
        healedWounds.push(wound.name);
      } else {
        await wound.update({ "system.healingDays": left });
        tickingWounds.push(`${wound.name} (${left} дн.)`);
      }
    }
    if (done.length) {
      await actor.deleteEmbeddedDocuments("Item", done.map(w => w.id));
    }
    if (hibernate) {
      await hibernate.delete();
      notes.push("Спячка завершена");
    }
    if (disinfected && !(actor.itemTypes.critWound ?? []).length && hpAfter >= hpMax) {
      await disinfected.delete();
      notes.push("Обработка снята");
    }
    const voRec = await recoverResolveOnRest(actor, { mode: campMode, days });
    if (voRec?.reduced) {
      notes.push(`Усталость духа: −${voRec.before} → −${voRec.after}`);
    }
  } else {
    // Короткий привал (1 час): Вын полностью, прицеливание сброшено
    if (actor.getFlag("vedmak", "aim")) await actor.unsetFlag("vedmak", "aim");
    if (estRest?.shortStaNote) notes.push(`Владение «${estate.name}»: ${estRest.shortStaNote}`);
    if (Object.keys(update).length) await actor.update(update);
    if (clearExpired) {
      if (await clearToxicPoison(actor)) notes.push("Отравление от токсичности прошло");
    }
  }

  const result = {
    uuid: actor.uuid,
    name: actor.name,
    img: actor.img,
    hpBefore,
    hpAfter,
    hpMax,
    hpDelta: hpAfter - hpBefore,
    staBefore,
    staAfter,
    staMax,
    staDelta: staAfter - staBefore,
    healedWounds,
    tickingWounds,
    notes
  };
  await runPipeline("camp.rest", { actor, days, campMode, care, clearToxicity, clearExpired, estate, notes, result });
  return result;
}

/**
 * Выполнить привал отряда: сдвинуть время (синхронизируя календарь и vedmak-map),
 * опционально выполнить проверку ухода и ночного дозора, восстановить выбранных героев и вывести карточку в чат.
 */
export async function executePartyCamp({
  mode = "night",
  actorUuids = [],
  days = null,
  toDawn = false,
  advanceTime = true,
  careMode = "auto",
  healerUuid = "",
  touch = false,
  exertion = false,
  watchUuid = "",
  clearToxicity = true,
  estateUuid = "",
  toChat = true
} = {}) {
  const m = CAMP_MODES[mode] ?? CAMP_MODES.night;
  const restDaysCount = mode === "short" ? 0 : Math.max(1, Number(days ?? m.days) || 1);
  const actors = (actorUuids.length ? actorUuids.map(resolveActor) : partyActors())
    .filter(a => a?.type === "character" && (game.user.isGM || a.isOwner));
  if (!actors.length) {
    ui.notifications?.warn?.("Выберите хотя бы одного героя для привала.");
    return null;
  }

  // 1. Проверка ухода (Первая помощь, СЛ 14; в корчме — СЛ 13)
  let careGranted = mode !== "short" && careMode !== "none";
  let careReport = null;
  const rolls = [];

  if (mode !== "short" && careMode === "roll") {
    const healer = resolveActor(healerUuid) ?? actors[0];
    const dc = mode === "tavern" ? 13 : 14;
    const res = await healer.rollSkill("firstAid", {
      dc,
      skipDialog: true,
      toChat: false,
      subtitle: `Уход на привале (${m.label})`
    });
    if (res) {
      if (res.rolls?.length) rolls.push(...res.rolls);
      careGranted = !!res.success;
      careReport = {
        healer: healer.name,
        total: res.total,
        dc,
        success: !!res.success,
        text: res.success
          ? `${healer.name}: Первая помощь ${res.total} против СЛ ${dc} — уход обеспечен.`
          : `${healer.name}: Первая помощь ${res.total} против СЛ ${dc} — провал, естественного заживления ПЗ нет.`
      };
    }
  } else if (mode !== "short" && careMode === "auto") {
    careReport = {
      healer: "",
      success: true,
      text: touch ? "Уход и Лечащее прикосновение (+3 ПЗ/день)." : "Уход обеспечен (без броска)."
    };
  }

  // 2. Ночной дозор (Внимание)
  let watchReport = null;
  if (m.watch && watchUuid) {
    const guard = resolveActor(watchUuid);
    if (guard) {
      const res = await guard.rollSkill("awareness", {
        skipDialog: true,
        toChat: false,
        subtitle: "Ночной дозор на привале"
      });
      if (res) {
        if (res.rolls?.length) rolls.push(...res.rolls);
        watchReport = {
          guard: guard.name,
          total: res.total,
          crit: !!res.crit,
          fumble: !!res.fumble,
          text: `${guard.name} в дозоре: Внимание ${res.total}${res.crit ? " (крит!)" : res.fumble ? " (провал!)" : ""}.`
        };
      }
    }
  }

  // 3. Сдвиг времени мира (синхронизирует сцену, погоду и карту Континента vedmak-map)
  let timeLabel = "";
  const hoursToAdvance = mode === "short" ? 1 : (mode === "days" ? restDaysCount * 24 : m.hours);
  if (advanceTime && game.user.isGM) {
    if (toDawn && (mode === "night" || mode === "tavern")) {
      await advanceTo("dawn");
      timeLabel = "до рассвета";
    } else {
      await advance(hoursToAdvance * 3600);
      timeLabel = fmtHours(hoursToAdvance, false);
    }
  }

  // 4. Применяем восстановление каждому выбранному герою
  const rows = [];
  for (const actor of actors) {
    const row = await applyRestForActor(actor, {
      days: restDaysCount,
      care: careGranted,
      touch: mode !== "short" && !!touch,
      exertion: mode !== "short" && mode !== "tavern" && !!exertion,
      clearToxicity: mode !== "short" && !!clearToxicity,
      clearExpired: true,
      campMode: mode,
      estateUuid
    });
    rows.push(row);
  }

  const nowDate = dateOf();
  const part = partOfDay();
  const wx = weatherInfo(currentWeather().key);
  const loc = detectCurrentPartyBiome();

  const summary = {
    mode,
    modeLabel: m.label,
    days: restDaysCount,
    timeLabel,
    dateLine: `${nowDate.dateLabel} · ${nowDate.timeLabel} (${part.label})`,
    weatherLabel: wx.label,
    weatherGlyph: wx.glyph,
    locationLabel: [loc.realmName, loc.biome?.label].filter(Boolean).join(" · "),
    careReport,
    watchReport,
    rows,
    ringHtml: ringHtml()
  };

  playSound("camp");

  if (toChat) {
    await postCard({
      template: "systems/vedmak/templates/chat/party-camp.hbs",
      data: summary,
      actor: null,
      speaker: { alias: "Привал отряда" },
      rolls,
      flags: { camp: { mode, days: restDaysCount, count: rows.length } }
    });
  }

  return summary;
}

/**
 * Открыть окно «Привал / Лагерь отряда».
 * @param {object} [opts] — { mode, actorIds }
 */
export async function openPartyCamp({ mode = "night", actorIds = null } = {}) {
  const allHeroes = partyActors();
  if (!allHeroes.length) {
    ui.notifications?.warn?.("В мире нет персонажей-героев для привала.");
    return null;
  }
  await ensureRareCss();
  const pickedSet = actorIds ? new Set(actorIds) : new Set(allHeroes.filter(a => (a.system.hp?.value ?? 1) > 0 && !a.statuses?.has("dead")).map(a => a.id));
  if (!pickedSet.size) allHeroes.forEach(a => pickedSet.add(a.id));

  // Лучший лекарь по Первой помощи и лучший дозорный по Вниманию
  const sortedHealers = [...allHeroes].sort((a, b) => (b.system.skills?.firstAid?.base ?? 0) - (a.system.skills?.firstAid?.base ?? 0));
  const sortedGuards = [...allHeroes].sort((a, b) => (b.system.skills?.awareness?.base ?? 0) - (a.system.skills?.awareness?.base ?? 0));

  const nowDate = dateOf();
  const part = partOfDay();
  const wx = weatherInfo(currentWeather().key);
  const loc = detectCurrentPartyBiome();

  const modes = Object.entries(CAMP_MODES).map(([key, v]) => ({ key, ...v, checked: key === mode }));
  const heroes = allHeroes.map(a => {
    const s = a.system;
    const treated = (a.itemTypes.critWound ?? []).filter(w => w.system.state === "treated" && w.system.level !== "deadly").length;
    const rawCrits = (a.itemTypes.critWound ?? []).filter(w => w.system.state !== "treated").length;
    return {
      uuid: a.uuid,
      id: a.id,
      name: a.name,
      img: a.img,
      checked: pickedSet.has(a.id),
      hp: `${s.hp.value}/${s.hp.max}`,
      sta: `${s.sta.value}/${s.sta.max}`,
      rec: s.derived?.rec ?? 0,
      tox: s.toxicity?.value ?? 0,
      treated,
      rawCrits,
      hurt: s.hp.value < s.hp.max
    };
  });

  const healers = sortedHealers.map((a, idx) => ({
    uuid: a.uuid,
    label: `${a.name} (Перв. помощь ${a.system.skills?.firstAid?.base ?? 0})`,
    selected: idx === 0
  }));
  const guards = [
    { uuid: "", label: "Без проверки дозора", selected: mode !== "night" },
    ...sortedGuards.map((a, idx) => ({
      uuid: a.uuid,
      label: `${a.name} (Внимание ${a.system.skills?.awareness?.base ?? 0})`,
      selected: mode === "night" && idx === 0
    }))
  ];

  const heroUuidSet = new Set(allHeroes.map(a => a.uuid));
  const estates = ccEnabled("propertyHoldings")
    ? game.actors.filter(a => a.type === "estate" && a.testUserPermission(game.user, "OBSERVER"))
        .map(e => {
          const owned = Array.isArray(e.system?.owners) && e.system.owners.some(u => heroUuidSet.has(u));
          return {
            uuid: e.uuid,
            owned,
            label: `${owned ? "★ " : ""}${e.name}${e.system?.derived?.restBonuses?.note ? ` (${e.system.derived.restBonuses.note})` : ""}`
          };
        })
        .sort((a, b) => Number(b.owned) - Number(a.owned))
    : [];

  const content = await renderTemplate("systems/vedmak/templates/dialog/party-camp.hbs", {
    modes,
    heroes,
    healers,
    guards,
    estates,
    isGM: game.user.isGM,
    dateLine: `${nowDate.dateLabel} · ${nowDate.timeLabel} (${part.label})`,
    weatherLabel: wx.label,
    weatherGlyph: wx.glyph,
    locationLabel: [loc.realmName, loc.biome?.label].filter(Boolean).join(" · "),
    initialBadge: fmtHours(CAMP_MODES[mode]?.hours ?? 8, false)
  });

  const cfg = await DialogV2.wait({
    window: { title: "Привал отряда", icon: "fa-solid fa-campground" },
    classes: ["vedmak", "vedmak-dialog", "check-dialog", "camp-dialog"],
    position: { width: 580 },
    content,
    render: (event, dialog) => {
      const root = dialog.element;
      if (!root) return;
      const syncUi = () => {
        const curMode = root.querySelector('input[name="mode"]:checked')?.value || "night";
        const m = CAMP_MODES[curMode] ?? CAMP_MODES.night;
        const isShort = curMode === "short";
        const isDays = curMode === "days";
        const isTavern = curMode === "tavern";
        const daysEl = root.querySelector("[data-camp-days-row]");
        const careBox = root.querySelector("[data-camp-care-box]");
        const watchBox = root.querySelector("[data-camp-watch-box]");
        const dawnBox = root.querySelector("[data-camp-dawn-box]");
        const exertBox = root.querySelector("[data-camp-exertion-box]");
        const healerRow = root.querySelector("[data-camp-healer-row]");
        const badge = root.querySelector("[data-camp-badge]");
        const careMode = root.querySelector('select[name="careMode"]')?.value || "roll";
        if (daysEl) daysEl.hidden = !isDays;
        if (careBox) careBox.hidden = isShort;
        if (watchBox) watchBox.hidden = !m.watch;
        if (dawnBox) dawnBox.hidden = !(curMode === "night" || isTavern);
        if (exertBox) exertBox.hidden = isShort || isTavern;
        if (healerRow) healerRow.hidden = isShort || careMode !== "roll";
        const dcSpan = root.querySelector("[data-camp-care-dc]");
        if (dcSpan) dcSpan.textContent = isTavern ? "СЛ 13 (уют)" : "СЛ 14";
        if (badge) {
          const toDawn = !!root.querySelector('input[name="toDawn"]')?.checked && (curMode === "night" || isTavern);
          const dVal = Math.max(1, Number(root.querySelector('input[name="days"]')?.value) || 2);
          badge.textContent = isShort ? "1 ч" : (isDays ? `${dVal} дн.` : fmtHours(m.hours, toDawn));
        }
      };
      root.addEventListener("change", syncUi);
      root.addEventListener("input", syncUi);
      syncUi();
    },
    buttons: [
      {
        action: "camp",
        label: "Разбить лагерь",
        default: true,
        callback: (event, button) => {
          const form = button.form;
          const f = form.elements;
          const actorUuids = [...form.querySelectorAll('input[name="heroUuid"]:checked')].map(el => el.value);
          return {
            mode: form.querySelector('input[name="mode"]:checked')?.value || "night",
            actorUuids,
            days: Math.max(1, Math.min(30, Number(f.days?.value) || 2)),
            toDawn: !!f.toDawn?.checked,
            advanceTime: !!f.advanceTime?.checked,
            careMode: f.careMode?.value || "roll",
            healerUuid: f.healerUuid?.value || "",
            touch: !!f.touch?.checked,
            exertion: !!f.exertion?.checked,
            watchUuid: f.watchUuid?.value || "",
            estateUuid: f.estateUuid?.value || "",
            clearToxicity: !!f.clearToxicity?.checked
          };
        }
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });

  if (!cfg || cfg === "cancel") return null;
  return executePartyCamp(cfg);
}
