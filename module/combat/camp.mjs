// Привал у костра 2.0 и лагерь отряда (PLAN 4.296 + PLAN 4.368, Столп 3):
// Единый отдых партии с уходом Первой помощи (СЛ 14), учётом укрытия транспорта отряда (фургон/драккар/табор),
// распределением ночных ролей героев (вахты, готовка, перевязка, заточка, алхимия, добыча, глубокий сон),
// автопроверкой дозора против ночной засады, списанием пайков из сумок и багажника транспорта,
// отсчётом заживления критических ранений (стр. 173–174), очисткой токсичности и синхронизацией календаря и карты.

import { HEALING_DAYS } from "../config/combat.mjs";
import { renderTemplate, partyActors, ringHtml, refuse, defaultMessageMode, once } from "../util.mjs";
import { hpNorm } from "../config/hunters-path-core.mjs";
import { dateOf, partOfDay, currentWeather, weatherInfo, advance, advanceTo } from "../calendar/calendar.mjs";
import { detectCurrentPartyBiome } from "../map/continent-geo.mjs";
import { resolveActor } from "../core/sockets.mjs";
import { deleteEffectsSafe } from "../core/effect-lifecycle.mjs";
import { runPipeline } from "../core/pipeline.mjs";
import { playSound } from "../fx/sounds.mjs";
import { recoverResolveOnRest } from "./verbal.mjs";
import { aggregateDiseaseFlags } from "../config/diseases-flags.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { clearToxicPoison } from "../crafting/alchemy/potions.mjs";
import { ensureRareCss } from "../apps/lazy-ui.mjs";
import { healRate } from "./tree-abilities-core.mjs";
import {
  getPartyTransport,
  computeTransportSummary,
  countAllRations,
  consumeTransportSupplies
} from "../campaign/party-transport.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export const CAMP_MODES = {
  short:  { label: "Короткий привал",   hint: "1 час · передышка и Вын до максимума",          hours: 1,  days: 0, care: false, watch: false, exertion: false },
  night:  { label: "Ночёвка в лагере",  hint: "8 часов · 1 день отдыха, уход, ночные роли",    hours: 8,  days: 1, care: true,  watch: true,  exertion: false },
  tavern: { label: "Ночь в корчме",     hint: "до утра · 1 день отдыха, тепло (−1 СЛ ухода)",  hours: 9,  days: 1, care: true,  watch: false, exertion: false },
  days:   { label: "Длительный лагерь", hint: "несколько дней · лечение ран и восстановление", hours: 24, days: 2, care: true,  watch: true,  exertion: false }
};

/** Влияние погоды календаря на ночлег на природе (без укрытия корчмы или владения). */
export const WILD_WEATHER_MODS = {
  drizzle:  { careDcMod: 1, watchMod: 0,  note: "Морось: сырой лагерь (+1 к СЛ ухода Первой помощи)." },
  rain:     { careDcMod: 2, watchMod: -1, note: "Ливень: сыро и холодно, трудно держать костёр (+2 к СЛ ухода, −1 к Вниманию в дозоре)." },
  storm:    { careDcMod: 3, watchMod: -2, note: "Гроза: пронизывающий дождь и раскаты грома (+3 к СЛ ухода, −2 к Вниманию в дозоре)." },
  wind:     { careDcMod: 1, watchMod: -1, note: "Штормовой ветер: задувает костёр и скрадывает звуки (+1 к СЛ ухода, −1 к Вниманию в дозоре)." },
  snow:     { careDcMod: 1, watchMod: -1, note: "Снег: студёная ночёвка на природе (+1 к СЛ ухода, −1 к Вниманию в дозоре)." },
  blizzard: { careDcMod: 3, watchMod: -2, note: "Метель: суровый холод и буран на природе (+3 к СЛ ухода, −2 к Вниманию в дозоре)." },
  fog:      { careDcMod: 0, watchMod: -2, note: "Туман: плохая видимость вокруг лагеря (−2 к Вниманию в дозоре)." }
};

/** Ночные роли героев на привале (Campfire 2.0). */
export const CAMP_ROLES = {
  watch1:  { key: "watch1",  label: "1-я вахта (Внимание)",     short: "1-я вахта",   icon: "fa-solid fa-eye",         watchShift: 1, hint: "Первая треть ночи — бросок Внимания" },
  watch2:  { key: "watch2",  label: "2-я вахта (Внимание)",     short: "2-я вахта",   icon: "fa-solid fa-moon",        watchShift: 2, hint: "Глухая полночь — бросок Внимания" },
  watch3:  { key: "watch3",  label: "3-я вахта (Внимание)",     short: "3-я вахта",   icon: "fa-solid fa-sun",         watchShift: 3, hint: "Предрассветный час — бросок Внимания" },
  cook:    { key: "cook",    label: "Костёр и готовка",         short: "Готовка",     icon: "fa-solid fa-fire",        watchShift: 0, hint: "Жарит сырое мясо и дарит +1 к бодрости отряда" },
  medic:   { key: "medic",   label: "Перевязка ран",            short: "Перевязка",   icon: "fa-solid fa-heart-pulse", watchShift: 0, hint: "Уход за ранеными по Первой помощи (+2 к проверке ухода)" },
  craft:   { key: "craft",   label: "Заточка и латание",        short: "Заточка",     icon: "fa-solid fa-hammer",      watchShift: 0, hint: "Восстанавливает +1 надёжности/ПБ повреждённой вещи (+2 с ларём)" },
  alchemy: { key: "alchemy", label: "Медитация и варка",        short: "Алхимия",     icon: "fa-solid fa-flask",       watchShift: 0, hint: "Очистка токсичности и варка у костра (без штрафа со стойкой)" },
  forage:  { key: "forage",  label: "Охота / Собирательство",   short: "Добыча",      icon: "fa-solid fa-leaf",        watchShift: 0, hint: "Бросок Выживания (СЛ 13) за +1d3 походных пайков" },
  rest:    { key: "rest",    label: "Глубокий сон (+1 ПЗ)",     short: "Глубокий сон",icon: "fa-solid fa-bed",         watchShift: 0, hint: "Без дежурств: +1 ПЗ к восстановлению за день" }
};

const RAIN_SNOW_KEYS = new Set(["drizzle", "rain", "snow"]);

function fmtHours(hours, toDawn) {
  if (toDawn) return "до рассвета";
  if (hours >= 24 && hours % 24 === 0) {
    const d = hours / 24;
    return `${d} дн.`;
  }
  return `${hours} ч`;
}

/** Вычислить итоговые поправки погоды с учётом укрытия транспорта отряда. */
function computeEffectiveWeather(wxKey, isWild, trSummary, useTransport) {
  const raw = isWild ? (WILD_WEATHER_MODS[wxKey] ?? null) : null;
  if (!isWild || !useTransport || !trSummary) {
    return {
      careDcMod: raw?.careDcMod ?? 0,
      watchMod: raw?.watchMod ?? 0,
      rawCareDcMod: raw?.careDcMod ?? 0,
      rawWatchMod: raw?.watchMod ?? 0,
      note: raw?.note ?? "",
      shelterNote: ""
    };
  }
  let careDcMod = raw?.careDcMod ?? 0;
  let watchMod = raw?.watchMod ?? 0;
  const rawCare = careDcMod;
  const rawWatch = watchMod;

  if (careDcMod > 0) {
    if (trSummary.hasSleepBerths && RAIN_SNOW_KEYS.has(wxKey)) {
      careDcMod = 0;
    } else {
      careDcMod = Math.max(0, careDcMod - trSummary.shelterBonus);
    }
  }
  if (watchMod < 0 && trSummary.shelterBonus >= 2) {
    watchMod = Math.min(0, watchMod + 1);
  }

  const parts = [`Укрытие «${trSummary.name}» (+${trSummary.shelterBonus})`];
  if (rawCare > careDcMod) {
    parts.push(careDcMod === 0 ? "штраф погоды к уходу снят" : `штраф ухода +${rawCare} → +${careDcMod}`);
  }
  if (rawWatch < watchMod) {
    parts.push(`дозор ${rawWatch} → ${watchMod}`);
  }
  if (trSummary.sleepHpBonus > 0) {
    parts.push(`спальные полки +${trSummary.sleepHpBonus} ПЗ/дн.`);
  }
  if (trSummary.hasAlchBench) parts.push("алхим. стойка без штрафа");
  if (trSummary.hasToolRack) parts.push("кузнечный ларь");

  let note = raw?.note ?? "";
  if (raw && (rawCare !== careDcMod || rawWatch !== watchMod)) {
    const wx = weatherInfo(wxKey);
    const modBits = [];
    if (careDcMod > 0) modBits.push(`+${careDcMod} к СЛ ухода`);
    if (watchMod < 0) modBits.push(`−${Math.abs(watchMod)} к Вниманию в дозоре`);
    note = modBits.length
      ? `${wx.label} (смягчено укрытием «${trSummary.name}»): ${modBits.join(", ")}.`
      : `${wx.label}: укрытие «${trSummary.name}» полностью защищает лагерь от непогоды.`;
  }

  return {
    careDcMod,
    watchMod,
    rawCareDcMod: rawCare,
    rawWatchMod: rawWatch,
    note,
    shelterNote: parts.join(" · ")
  };
}

/** Найти всё сырое мясо у актёра (флаг `rawMeat` или название «Сырое мясо»). */
function findRawMeatItems(actor) {
  if (!actor?.items) return [];
  return actor.items.filter(item => {
    if ((Number(item.system?.quantity) || 0) <= 0) return false;
    if (item.flags?.vedmak?.rawMeat) return true;
    return hpNorm(item.name) === "сырое мясо";
  });
}

/** Приготовить сырое мясо на костре: превратить в «Жареное мясо» (рационы) и снять «Запах крови». */
async function cookActorRawMeat(actor) {
  const rawItems = findRawMeatItems(actor);
  if (!rawItems.length) return 0;
  const totalQty = rawItems.reduce((sum, i) => sum + Math.max(0, Math.floor(Number(i.system?.quantity) || 0)), 0);
  if (totalQty <= 0) return 0;
  await actor.deleteEmbeddedDocuments("Item", rawItems.map(i => i.id));
  const cookedName = "Жареное мясо";
  const existing = actor.items.find(i => i.type === "gear" && !i.system?.stored && hpNorm(i.name) === hpNorm(cookedName));
  if (existing) {
    await existing.update({ "system.quantity": (Number(existing.system?.quantity) || 0) + totalQty });
  } else {
    await actor.createEmbeddedDocuments("Item", [{
      name: cookedName,
      type: "gear",
      img: "icons/consumables/food/steak-cooked-grilled-brown.webp",
      system: {
        category: "food",
        quantity: totalQty,
        weight: 0.5,
        cost: 5,
        availability: "everywhere",
        description: "<p>Приготовлено на костре во время привала. Годится как походный паёк и не оставляет «Запаха крови».</p>"
      }
    }]);
  }
  return totalQty;
}

/** Починить 1 повреждённое оружие/щит/броню (заточка и латание на привале). */
async function repairOneCampItem(actor, party, points = 1) {
  const candidates = [actor, ...party.filter(a => a && a.id !== actor.id)];
  for (const target of candidates) {
    if (!game.user?.isGM && !target.isOwner) continue;
    for (const item of target.items ?? []) {
      const src = item._source?.system ?? item.system;
      const isShield = item.type === "armor" && Boolean(src?.isShield ?? item.system?.isShield);
      if (item.type === "weapon" || isShield) {
        const rel = src?.reliability ?? item.system?.reliability;
        const maxRel = Number(rel?.max ?? 0);
        const curRel = Number(rel?.value ?? maxRel);
        if (maxRel > 0 && curRel < maxRel) {
          const next = Math.min(maxRel, curRel + points);
          await item.update({ "system.reliability.value": next });
          const who = target.id === actor.id ? "" : ` (${target.name})`;
          return `Заточка: ${item.name}${who} (надёжн. ${curRel} → ${next}/${maxRel})`;
        }
      } else if (item.type === "armor" && (src?.sp || item.system?.sp)) {
        const srcSp = src?.sp ?? item.system.sp;
        for (const [loc, val] of Object.entries(srcSp)) {
          const maxSp = Number(val?.max ?? 0);
          const curSp = Number(val?.value ?? maxSp);
          if (maxSp > 0 && curSp < maxSp) {
            const next = Math.min(maxSp, curSp + points);
            await item.update({ [`system.sp.${loc}.value`]: next });
            const who = target.id === actor.id ? "" : ` (${target.name})`;
            return `Латание: ${item.name}${who} (ПБ ${curSp} → ${next}/${maxSp})`;
          }
        }
      }
    }
  }
  return "Оружие выправлено и смазано, ремни проверены";
}

/** Подобрать разумные ночные роли для отряда по умолчанию. */
function suggestCampRoles(allHeroes, mode) {
  const roles = new Map();
  if (!allHeroes.length) return roles;
  if (mode === "short" || mode === "tavern") {
    for (const a of allHeroes) roles.set(a.uuid, "rest");
    return roles;
  }

  const remaining = [...allHeroes];
  const takeBest = (scoreFn, roleKey) => {
    if (!remaining.length) return null;
    remaining.sort((a, b) => scoreFn(b) - scoreFn(a));
    const pick = remaining.shift();
    roles.set(pick.uuid, roleKey);
    return pick;
  };

  // Тяжело раненые (<50% ПЗ) по возможности отправляются в «Глубокий сон»
  const badlyHurt = remaining.filter(a => (a.system.hp?.value ?? 1) < (a.system.hp?.max ?? 1) * 0.5);
  if (badlyHurt.length < remaining.length) {
    for (const h of badlyHurt) {
      roles.set(h.uuid, "rest");
      const idx = remaining.indexOf(h);
      if (idx >= 0) remaining.splice(idx, 1);
    }
  }

  // Назначаем вахты по Вниманию (1-я, 2-я, 3-я — в зависимости от размера отряда)
  takeBest(a => a.system.skills?.awareness?.base ?? 0, "watch1");
  if (remaining.length >= 2) {
    takeBest(a => a.system.skills?.awareness?.base ?? 0, "watch2");
  }
  const anyHurt = allHeroes.some(a => (a.system.hp?.value ?? 0) < (a.system.hp?.max ?? 0));
  if (anyHurt && remaining.length >= 1) {
    takeBest(a => a.system.skills?.firstAid?.base ?? 0, "medic");
  }
  if (remaining.length >= 1) {
    takeBest(a => a.system.skills?.awareness?.base ?? 0, "watch3");
  }
  for (const a of remaining) {
    const s = a.system.skills ?? {};
    const scores = [
      ["forage", s.wilderness?.base ?? 0],
      ["craft", s.crafting?.base ?? 0],
      ["alchemy", s.alchemy?.base ?? 0]
    ].sort((x, y) => y[1] - x[1]);
    if (scores[0][1] >= 8) roles.set(a.uuid, scores[0][0]);
    else roles.set(a.uuid, "cook");
  }
  return roles;
}

/**
 * Применить отдых к одному персонажу по правилам корника (стр. 173–174).
 * @param {Actor} actor
 * @param {object} opts — { days, care, touch, exertion, clearToxicity, clearExpired, extraHpPerDay, extraNotes }
 */
export async function applyRestForActor(actor, {
  days = 1,
  care = true,
  touch = false,
  exertion = false,
  clearToxicity = true,
  clearExpired = true,
  campMode = "night",
  estateUuid = "",
  extraHpPerDay = 0,
  extraNotes = []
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

  const notes = Array.isArray(extraNotes) ? [...extraNotes] : [];
  const healedWounds = [];
  const tickingWounds = [];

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
      if (Number(extraHpPerDay) > 0) perDay += Math.floor(Number(extraHpPerDay));
      if (estRest) {
        perDay = Math.max(0, perDay + (estRest.hpPerDay ?? 0));
        if (estRest.note) notes.push(`Владение «${estate.name}»: ${estRest.note}`);
      }
    }
    const rate = healRate(actor);
    if (rate !== 1 && perDay) {
      perDay = Math.floor(perDay * rate);
      notes.push(rate < 1 ? "Практическая резня: раны заживают вдвое медленнее" : "Эффективная хирургия: раны заживают вдвое быстрее");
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

    if (clearToxicity && (sys.toxicity?.value ?? 0) > 0) {
      update["system.toxicity.value"] = 0;
      notes.push("Токсичность сброшена");
    }
    if (actor.getFlag("vedmak", "aim")) {
      await actor.unsetFlag("vedmak", "aim");
    }

    await actor.update(update, { vedmakToxicityChecked: true });

    if (clearToxicity || clearExpired) {
      if (await clearToxicPoison(actor)) notes.push("Отравление от токсичности прошло");
    }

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
    const voRec = await recoverResolveOnRest(actor, { mode: estate?.type === "estate" ? "estate" : campMode, days });
    if (voRec?.reduced) {
      notes.push(`Усталость духа: −${voRec.before} → −${voRec.after}`);
    }
  } else {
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
 * учесть укрытие транспорта, провести уход, ночные роли героев и вахты-против-засады,
 * опционально списать пайки и вывести чистую карточку в чат.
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
  roomCost = 0,
  roomPayer = "__each__",
  innName = "",
  cookRawMeat = false,
  useTransport = true,
  heroRoles = null,
  consumeRations = false,
  biomeKey = "",
  toChat = true
} = {}) {
  const m = CAMP_MODES[mode] ?? CAMP_MODES.night;
  const isWild = !estateUuid && (mode === "wild" || mode === "night" || mode === "days");
  const startWxKey = currentWeather().key;
  const startWx = weatherInfo(startWxKey);
  const trSummary = isWild && useTransport ? computeTransportSummary(getPartyTransport()) : null;
  const wxEff = computeEffectiveWeather(startWxKey, isWild, trSummary, Boolean(useTransport));

  const restDaysCount = mode === "short"
    ? 0
    : (mode === "days" ? Math.max(2, Math.min(30, Number(days ?? m.days) || 2)) : (m.days || 1));

  const actors = (actorUuids.length ? actorUuids.map(resolveActor) : partyActors())
    .filter(a => a?.type === "character" && (game.user.isGM || a.isOwner));
  if (!actors.length) {
    ui.notifications?.warn?.("Выберите хотя бы одного героя для привала.");
    return null;
  }

  // Нормализация ночных ролей героев
  const roleMap = new Map();
  const hasExplicitRoles = Boolean(heroRoles && typeof heroRoles === "object" && Object.keys(heroRoles).length);
  if (hasExplicitRoles) {
    for (const actor of actors) {
      const rKey = heroRoles[actor.uuid] ?? heroRoles[actor.id] ?? "";
      if (rKey && CAMP_ROLES[rKey]) roleMap.set(actor.uuid, rKey);
    }
  }
  const hasCookRole = [...roleMap.values()].includes("cook");
  const medicActors = actors.filter(a => roleMap.get(a.uuid) === "medic");

  // 1. Проверка ухода (Первая помощь, СЛ 14; в корчме — СЛ 13; в непогоду — с учётом укрытия транспорта)
  let careGranted = mode !== "short" && careMode !== "none";
  let careReport = null;
  const rolls = [];

  if (mode !== "short" && careMode === "roll") {
    const healer = resolveActor(healerUuid) ?? medicActors[0] ?? actors[0];
    const weatherDcMod = wxEff.careDcMod;
    const dc = (mode === "tavern" ? 13 : 14) + weatherDcMod;
    const wxTag = weatherDcMod ? ` (${startWx.label}: +${weatherDcMod} СЛ)` : "";
    const medicAssist = medicActors.some(a => a.uuid === healer.uuid) || medicActors.length > 0;
    const extraParts = medicAssist ? [{ label: "Перевязка ран", value: 2 }] : [];
    const res = await healer.rollSkill("firstAid", {
      dc,
      skipDialog: true,
      toChat: false,
      extraParts,
      subtitle: `Уход на привале (${m.label}${wxTag})`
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
          ? `${healer.name}: Первая помощь ${res.total} против СЛ ${dc}${wxTag}${medicAssist ? " (+2 перевязка)" : ""} — уход обеспечен.`
          : `${healer.name}: Первая помощь ${res.total} против СЛ ${dc}${wxTag}${medicAssist ? " (+2 перевязка)" : ""} — провал, естественного заживления ПЗ нет.`
      };
    }
  } else if (mode !== "short" && careMode === "auto") {
    careReport = {
      healer: "",
      success: true,
      text: touch ? "Уход и Лечащее прикосновение (+3 ПЗ/день)." : "Уход обеспечен (без броска)."
    };
  }

  // 2. Ночные вахты и автопроверка «дозор против засады»
  let watchReport = null;
  const watchShifts = [];
  let ambushRisk = false;
  let ambushWarning = "";

  if (m.watch) {
    const watchPenalty = wxEff.watchMod;
    const wxWatchTag = watchPenalty
      ? ` [${startWx.label} ${watchPenalty < 0 ? `−${Math.abs(watchPenalty)}` : `+${watchPenalty}`}]`
      : "";

    const assignedWatchers = actors
      .map(a => ({ actor: a, roleKey: roleMap.get(a.uuid) }))
      .filter(x => x.roleKey && CAMP_ROLES[x.roleKey]?.watchShift > 0)
      .sort((a, b) => CAMP_ROLES[a.roleKey].watchShift - CAMP_ROLES[b.roleKey].watchShift);

    if (assignedWatchers.length) {
      for (const { actor: guard, roleKey } of assignedWatchers) {
        const shiftCfg = CAMP_ROLES[roleKey];
        const res = await guard.rollSkill("awareness", {
          skipDialog: true,
          toChat: false,
          extraParts: watchPenalty ? [{ label: startWx.label, value: watchPenalty }] : [],
          subtitle: `Ночной дозор (${shiftCfg.short})`
        });
        if (res) {
          if (res.rolls?.length) rolls.push(...res.rolls);
          const low = Boolean(res.fumble || res.total < 12);
          watchShifts.push({
            shiftKey: roleKey,
            shiftLabel: shiftCfg.short,
            guard: guard.name,
            total: res.total,
            crit: !!res.crit,
            fumble: !!res.fumble,
            low
          });
        }
      }
      if (watchShifts.length) {
        const worst = [...watchShifts].sort((a, b) => a.total - b.total)[0];
        const badShifts = watchShifts.filter(s => s.low);
        if (isWild && badShifts.length) {
          ambushRisk = true;
          ambushWarning = `Слабый дозор (${badShifts.map(s => `${s.shiftLabel}: ${s.guard} — ${s.total}${s.fumble ? " провал!" : ""}`).join(", ")}) — риск ночной засады!`;
        }
        watchReport = {
          guard: watchShifts.map(s => s.guard).join(", "),
          total: worst.total,
          crit: watchShifts.some(s => s.crit),
          fumble: watchShifts.some(s => s.fumble),
          shifts: watchShifts,
          text: `Ночные вахты${wxWatchTag}: ${watchShifts.map(s => `${s.shiftLabel} — ${s.guard} (${s.total}${s.crit ? " крит!" : s.fumble ? " провал!" : ""})`).join(" · ")}.`
        };
      }
    } else if (watchUuid) {
      // Обратная совместимость: одиночный дозорный через watchUuid (например, bench camp-gm-harvest.js)
      const guard = resolveActor(watchUuid);
      if (guard) {
        const res = await guard.rollSkill("awareness", {
          skipDialog: true,
          toChat: false,
          extraParts: watchPenalty ? [{ label: startWx.label, value: watchPenalty }] : [],
          subtitle: "Ночной дозор на привале"
        });
        if (res) {
          if (res.rolls?.length) rolls.push(...res.rolls);
          const low = Boolean(res.fumble || res.total < 12);
          watchShifts.push({
            shiftKey: "watch1",
            shiftLabel: "Дозор",
            guard: guard.name,
            total: res.total,
            crit: !!res.crit,
            fumble: !!res.fumble,
            low
          });
          if (isWild && low) {
            ambushRisk = true;
            ambushWarning = `Дозорный ${guard.name} насторожился поздно (${res.total}${res.fumble ? " провал!" : ""}) — риск ночной засады!`;
          }
          watchReport = {
            guard: guard.name,
            total: res.total,
            crit: !!res.crit,
            fumble: !!res.fumble,
            text: `${guard.name} в дозоре: Внимание ${res.total}${wxWatchTag}${res.crit ? " (крит!)" : res.fumble ? " (провал!)" : ""}.`
          };
        }
      }
    } else if (hasExplicitRoles && isWild) {
      ambushRisk = true;
      ambushWarning = "Никто не выставлен на ночные вахты — лагерь без дозора уязвим для засады!";
    }
  }

  // 3. Сдвиг времени мира (синхронизирует сцену, погоду и карту Континента vedmak-map)
  let timeLabel = "";
  const hoursToAdvance = mode === "short" ? 1 : (mode === "days" ? restDaysCount * 24 : m.hours);
  if (advanceTime && game.user.isGM) {
    if (toDawn && (mode === "night" || mode === "wild" || mode === "tavern")) {
      await advanceTo("dawn");
      timeLabel = "до рассвета";
    } else {
      await advance(hoursToAdvance * 3600);
      timeLabel = fmtHours(hoursToAdvance, false);
    }
  }

  // 4. Оплата корчмы (если режим "tavern")
  const tavernPerNight = mode === "tavern" ? Math.max(0, Math.floor(Number(roomCost) || 0)) : 0;
  const tavernPerHero = tavernPerNight * Math.max(1, restDaysCount);
  const tavernNotesByUuid = new Map();

  if (mode === "tavern" && tavernPerHero > 0) {
    if (roomPayer && roomPayer !== "__each__") {
      const payer = resolveActor(roomPayer);
      const totalRoomCost = tavernPerHero * actors.length;
      if (payer?.type === "character" && (game.user.isGM || payer.isOwner)) {
        const have = Math.max(0, Math.floor(Number(payer.system?.money?.crowns ?? 0)));
        if (have >= totalRoomCost) {
          await payer.update({ "system.money.crowns": have - totalRoomCost });
          tavernNotesByUuid.set(payer.uuid, `Ночлег${innName ? ` (${innName})` : ""}: −${totalRoomCost} кр. за всех`);
        } else {
          ui.notifications?.warn?.(`У «${payer.name}» не хватило крон на корчму (${have} из ${totalRoomCost} кр.).`);
          tavernNotesByUuid.set(payer.uuid, `Корчма: не хватило ${totalRoomCost - have} кр.`);
        }
      }
    } else {
      for (const actor of actors) {
        const have = Math.max(0, Math.floor(Number(actor.system?.money?.crowns ?? 0)));
        if (have >= tavernPerHero) {
          await actor.update({ "system.money.crowns": have - tavernPerHero });
          tavernNotesByUuid.set(actor.uuid, `Ночлег${innName ? ` (${innName})` : ""}: −${tavernPerHero} кр.`);
        } else {
          ui.notifications?.warn?.(`У «${actor.name}» не хватило крон на комнату (${have} из ${tavernPerHero} кр.).`);
          tavernNotesByUuid.set(actor.uuid, `Корчма: не хватило ${tavernPerHero - have} кр.`);
        }
      }
    }
  }

  // 5. Восстановление героев + исполнение их ночных ролей
  const rows = [];
  const roleSummary = [];
  const shouldCookMeat = Boolean(cookRawMeat || hasCookRole);
  const transportSleepHp = (mode !== "short" && trSummary?.sleepHpBonus) ? trSummary.sleepHpBonus : 0;

  for (const actor of actors) {
    const roleKey = roleMap.get(actor.uuid) || "";
    const roleCfg = roleKey ? CAMP_ROLES[roleKey] : null;
    const extraNotes = [];
    let extraHpPerDay = transportSleepHp;

    if (transportSleepHp > 0 && mode !== "short" && careGranted) {
      extraNotes.push(`Спальные полки: +${transportSleepHp} ПЗ/дн.`);
    }

    let cookedQty = 0;
    if (shouldCookMeat) {
      cookedQty = await cookActorRawMeat(actor);
    }

    let roleDetail = "";
    if (roleCfg && mode !== "short") {
      if (roleKey === "rest") {
        extraHpPerDay += 1;
        roleDetail = "Глубокий сон (+1 ПЗ/дн.)";
        extraNotes.push(roleDetail);
      } else if (roleKey === "cook") {
        roleDetail = "Горячая еда у костра (+1 к бодрости отряда)";
        extraNotes.push(roleDetail);
      } else if (roleKey === "medic") {
        roleDetail = "Перевязка и уход за ранеными";
        extraNotes.push(roleDetail);
      } else if (roleKey === "craft") {
        const repairPts = trSummary?.hasToolRack ? 2 : 1;
        roleDetail = await repairOneCampItem(actor, actors, repairPts);
        extraNotes.push(roleDetail);
      } else if (roleKey === "alchemy") {
        roleDetail = trSummary?.hasAlchBench
          ? "Варка на алхим. стойке без штрафа"
          : "Медитация и полевая алхимия у костра";
        extraNotes.push(roleDetail);
      } else if (roleKey === "forage" && isWild) {
        const fRes = await actor.rollSkill("wilderness", {
          dc: 13,
          skipDialog: true,
          toChat: false,
          subtitle: "Охота и собирательство на привале"
        });
        if (fRes) {
          if (fRes.rolls?.length) rolls.push(...fRes.rolls);
          if (fRes.success) {
            const qRoll = await new Roll("1d3").evaluate();
            rolls.push(qRoll);
            const qty = Math.max(1, qRoll.total);
            const rationName = "Походный паёк (добыча)";
            const existing = actor.items.find(i => i.type === "gear" && !i.system?.stored && hpNorm(i.name) === hpNorm(rationName));
            if (existing) {
              await existing.update({ "system.quantity": (Number(existing.system?.quantity) || 0) + qty });
            } else {
              await actor.createEmbeddedDocuments("Item", [{
                name: rationName,
                type: "gear",
                img: "systems/vedmak/assets/fan/gear/f-meat-fried.webp",
                system: {
                  category: "food",
                  quantity: qty,
                  weight: 0.5,
                  cost: 4,
                  availability: "everywhere",
                  description: "<p>Свежая дичь, ягоды и коренья, добытые на привале.</p>"
                }
              }]);
            }
            roleDetail = `Добыча (${fRes.total} против СЛ 13): +${qty} пайк.`;
          } else {
            roleDetail = `Добыча (${fRes.total} против СЛ 13): пусто`;
          }
          extraNotes.push(roleDetail);
        }
      } else if (roleCfg.watchShift > 0) {
        const sh = watchShifts.find(s => s.shiftKey === roleKey && s.guard === actor.name);
        roleDetail = sh ? `${roleCfg.short}: Внимание ${sh.total}` : roleCfg.short;
      }
      if (roleDetail) {
        roleSummary.push({
          name: actor.name,
          roleKey,
          roleLabel: roleCfg.short,
          icon: roleCfg.icon,
          detail: roleDetail
        });
      }
    }

    const row = await applyRestForActor(actor, {
      days: restDaysCount,
      care: careGranted,
      touch: mode !== "short" && !!touch,
      exertion: mode !== "short" && mode !== "tavern" && !!exertion,
      clearToxicity: mode !== "short" && !!clearToxicity,
      clearExpired: true,
      campMode: mode === "wild" ? "night" : mode,
      estateUuid,
      extraHpPerDay,
      extraNotes
    });

    row.roleLabel = roleCfg?.short || "";
    row.roleIcon = roleCfg?.icon || "";
    if (tavernNotesByUuid.has(actor.uuid)) row.notes.push(tavernNotesByUuid.get(actor.uuid));
    if (cookedQty > 0) row.notes.push(`На костре: Жареное мясо ×${cookedQty} (запах крови снят)`);
    rows.push(row);
  }

  // 6. Списание пайков (герои + багажник транспорта) и фуража
  let rationReport = null;
  if (consumeRations && mode !== "short") {
    const supplyDays = Math.max(1, restDaysCount);
    const sup = await consumeTransportSupplies({
      days: supplyDays,
      includeFodder: Boolean(trSummary?.needsFodder),
      actors,
      toChat: false
    });
    const parts = [];
    if (sup.ok) {
      parts.push(`Списано пайков за ${supplyDays} дн.${sup.cargoUnitsSpent ? ` (из багажника ×${sup.cargoUnitsSpent})` : ""}.`);
    } else {
      const hungryNames = sup.hungry.map(h => h.name);
      if (hungryNames.length) parts.push(`Не хватило пайков: ${hungryNames.join(", ")}.`);
      if (sup.fodderMissing > 0) parts.push(`Не хватило фуража на ${sup.fodderMissing} дн.!`);
    }
    if (sup.fodderSpent > 0) parts.push(`Фураж −${sup.fodderSpent} дн. (ост. ${sup.fodderLeft} дн.).`);
    else if (sup.fodderDeferredToGm > 0) parts.push(`Фураж в запасе (${sup.fodderLeft} дн.; резерв ${sup.fodderDeferredToGm} дн. спишет ведущий).`);
    rationReport = {
      ok: sup.ok,
      text: parts.join(" "),
      hungryNames: sup.hungry.map(h => h.name),
      fodderSpent: sup.fodderSpent,
      fodderDeferredToGm: sup.fodderDeferredToGm ?? 0,
      fodderMissing: sup.fodderMissing
    };
  }

  const nowDate = dateOf();
  const part = partOfDay();
  const wx = weatherInfo(currentWeather().key);
  const loc = detectCurrentPartyBiome();
  const resolvedBiome = biomeKey || loc.biomeKey || "forest";
  const hasCoords = loc.lng !== null && loc.lat !== null && Number.isFinite(Number(loc.lng)) && Number.isFinite(Number(loc.lat));

  const transportCard = trSummary
    ? {
        name: trSummary.name,
        presetShort: trSummary.presetShort,
        icon: trSummary.icon,
        shelterBonus: trSummary.shelterBonus,
        sleepHpBonus: trSummary.sleepHpBonus,
        shelterNote: wxEff.shelterNote
      }
    : null;

  const summary = {
    mode,
    isWild,
    modeLabel: m.label,
    days: restDaysCount,
    timeLabel,
    dateLine: `${nowDate.dateLabel} · ${nowDate.timeLabel} (${part.label})`,
    weatherKey: startWxKey,
    weatherLabel: wx.label,
    weatherGlyph: wx.glyph,
    startWeatherGlyph: startWx.glyph,
    weatherNote: wxEff.note,
    weatherCareDcMod: wxEff.careDcMod,
    weatherWatchMod: wxEff.watchMod,
    locationLabel: [loc.realmName, loc.biome?.label].filter(Boolean).join(" · "),
    biomeKey: resolvedBiome,
    hasCoords,
    lng: hasCoords ? Number(loc.lng) : null,
    lat: hasCoords ? Number(loc.lat) : null,
    transportCard,
    careReport,
    watchReport,
    watchShifts,
    ambushRisk,
    ambushWarning,
    roleSummary,
    rationReport,
    rows,
    ringHtml: ringHtml()
  };

  playSound("camp");

  // Запись отметки о привале в летопись карты Континента
  const mapMod = game.modules?.get?.("vedmak-map");
  const mapApi = (mapMod?.active !== false && typeof mapMod?.api?.addChronicleEntry === "function")
    ? mapMod.api
    : (typeof game.vedmakMap?.addChronicleEntry === "function" ? game.vedmakMap : null);
  if (game.user?.isGM && mapApi) {
    try {
      const pos = mapApi.getPartyPosition?.() ?? game.vedmakMap?.getPartyPosition?.() ?? null;
      const lng = hasCoords
        ? Number(loc.lng)
        : (pos?.lng !== null && pos?.lng !== undefined && Number.isFinite(Number(pos.lng)) ? Number(pos.lng) : undefined);
      const lat = hasCoords
        ? Number(loc.lat)
        : (pos?.lat !== null && pos?.lat !== undefined && Number.isFinite(Number(pos.lat)) ? Number(pos.lat) : undefined);
      const placeSuffix = innName
        ? ` (${innName})`
        : (loc.realmName ? ` · ${loc.realmName}` : "");
      const entry = {
        title: `${m.label}${placeSuffix}`,
        dateLabel: nowDate.dateLabel,
        worldTime: game.time?.worldTime ?? 0,
        text: [
          `Отряд (${rows.length}): ${rows.map(r => r.name).join(", ")}.`,
          trSummary ? `Транспорт: ${trSummary.name} (укрытие +${trSummary.shelterBonus}).` : "",
          timeLabel ? `Время: ${timeLabel}.` : "",
          `Погода: ${startWx.label}.`,
          wxEff.note
        ].filter(Boolean).join(" "),
        showInTrail: false,
        gmOnly: false
      };
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        entry.lng = lng;
        entry.lat = lat;
      }
      await mapApi.addChronicleEntry(entry);
    } catch (err) {
      console.warn("vedmak | camp addChronicleEntry:", err);
    }
  }

  if (toChat) {
    const content = await renderTemplate("systems/vedmak/templates/chat/party-camp.hbs", summary);
    const campFlag = {
      mode,
      isWild,
      days: restDaysCount,
      count: rows.length,
      biome: resolvedBiome,
      ambushRisk
    };
    if (hasCoords) {
      campFlag.lng = Number(loc.lng);
      campFlag.lat = Number(loc.lat);
    }
    await ChatMessage.create({
      speaker: { alias: "Привал у костра" },
      content,
      rolls,
      flags: { vedmak: { camp: campFlag } }
    }, { messageMode: defaultMessageMode() });
  }

  return summary;
}

/** Кнопка «Ночная встреча» на карточке привала на природе (только ГМ). */
export async function handleCampNightEncounter(message, button) {
  if (!game.user?.isGM) return refuse("Генерировать ночную встречу может только ведущий.");
  const campFlag = message?.flags?.vedmak?.camp ?? null;
  const partyLoc = detectCurrentPartyBiome();
  const biome = button?.dataset?.biome
    || campFlag?.biome
    || partyLoc?.biomeKey
    || "forest";
  const parseCoord = v => (v !== undefined && v !== null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
  const lng = parseCoord(button?.dataset?.lng) ?? parseCoord(campFlag?.lng) ?? parseCoord(partyLoc?.lng);
  const lat = parseCoord(button?.dataset?.lat) ?? parseCoord(campFlag?.lat) ?? parseCoord(partyLoc?.lat);
  const mapMod = game.modules?.get?.("vedmak-map");
  const mapApi = (mapMod?.active !== false && typeof mapMod?.api?.rollRoadEncounter === "function")
    ? mapMod.api
    : (typeof game.vedmakMap?.rollRoadEncounter === "function" ? game.vedmakMap : null);
  if (mapApi) {
    try {
      const opts = { biome, biomeKey: biome };
      if (lng !== null && lat !== null) {
        opts.lng = lng;
        opts.lat = lat;
      }
      if (partyLoc?.realmId) opts.realmId = partyLoc.realmId;
      if (partyLoc?.realmName) opts.realmName = partyLoc.realmName;
      return await mapApi.rollRoadEncounter(opts);
    } catch (err) {
      console.warn("vedmak | campNightEncounter via vedmak-map:", err);
    }
  }
  return (game.vedmak?.encounters ?? game.vedmak?.encounter)?.open?.({ biome });
}

/* -------------------------------------------------------------------------- */
/*  Окно «Привал у костра 2.0» (ApplicationV2)                                */
/* -------------------------------------------------------------------------- */

export class PartyCampApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-party-camp",
    classes: ["vedmak", "vedmak-dialog", "check-dialog", "camp-dialog", "vd-camp-v2"],
    window: { title: "Привал у костра", icon: "fa-solid fa-fire", resizable: true },
    position: { width: 690, height: "auto" },
    actions: {
      confirmCamp: PartyCampApp.#onConfirmCamp,
      cancelCamp: PartyCampApp.#onCancelCamp,
      openTransport: PartyCampApp.#onOpenTransport,
      autoAssignRoles: PartyCampApp.#onAutoAssignRoles
    }
  };

  static PARTS = {
    body: {
      template: "systems/vedmak/templates/dialog/party-camp.hbs",
      scrollable: [".dlg-body"]
    }
  };

  #resolver = null;
  #settled = false;
  #opts = {};
  #allHeroes = [];
  #wxKey = "";
  #trSummary = null;

  constructor({ opts = {}, allHeroes = [], resolver = null } = {}) {
    super();
    this.#opts = opts;
    this.#allHeroes = allHeroes;
    this.#resolver = resolver;
  }

  #resolveOnce(val) {
    if (this.#settled) return;
    this.#settled = true;
    const fn = this.#resolver;
    this.#resolver = null;
    if (typeof fn === "function") fn(val);
  }

  async _onClose(options) {
    this.#resolveOnce(null);
    return super._onClose(options);
  }

  async _prepareContext() {
    const isGM = Boolean(game.user?.isGM);
    const {
      mode = "night",
      actorIds = null,
      actors = null,
      roomCost = null,
      innName = ""
    } = this.#opts;

    const allHeroes = this.#allHeroes;
    const passedActors = Array.isArray(actors)
      ? actors.map(a => (typeof a === "string" ? (game.actors.get(a) ?? resolveActor(a)) : a))
          .filter(a => a?.type === "character" && (isGM || a.isOwner))
      : [];

    let pickedSet;
    if (passedActors.length) {
      pickedSet = new Set(passedActors.map(a => a.id));
    } else if (actorIds) {
      pickedSet = new Set(actorIds);
    } else {
      pickedSet = new Set(allHeroes.filter(a => (a.system.hp?.value ?? 1) > 0 && !a.statuses?.has("dead")).map(a => a.id));
    }
    if (!pickedSet.size) allHeroes.forEach(a => pickedSet.add(a.id));

    const sortedHealers = [...allHeroes].sort((a, b) => (b.system.skills?.firstAid?.base ?? 0) - (a.system.skills?.firstAid?.base ?? 0));
    const defaultRoles = suggestCampRoles(allHeroes, mode);
    const roleOptions = Object.values(CAMP_ROLES);

    const nowDate = dateOf();
    const part = partOfDay();
    const curWxKey = currentWeather().key;
    this.#wxKey = curWxKey;
    const wx = weatherInfo(curWxKey);
    const loc = detectCurrentPartyBiome();
    const tr = getPartyTransport();
    const trSummary = tr ? computeTransportSummary(tr) : null;
    this.#trSummary = trSummary;
    const rations = countAllRations({ actors: allHeroes, transport: tr });

    const modes = Object.entries(CAMP_MODES).map(([key, v]) => ({ key, ...v, checked: key === mode }));

    const heroes = allHeroes.map(a => {
      const s = a.system;
      const treated = (a.itemTypes.critWound ?? []).filter(w => w.system.state === "treated" && w.system.level !== "deadly").length;
      const rawCrits = (a.itemTypes.critWound ?? []).filter(w => w.system.state !== "treated").length;
      const defaultRole = defaultRoles.get(a.uuid) || "rest";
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
        awareness: s.skills?.awareness?.base ?? 0,
        firstAid: s.skills?.firstAid?.base ?? 0,
        treated,
        rawCrits,
        hurt: s.hp.value < s.hp.max,
        roles: roleOptions.map(r => ({ ...r, selected: r.key === defaultRole }))
      };
    });

    const healers = sortedHealers.map((a, idx) => ({
      uuid: a.uuid,
      label: `${a.name} (Перв. помощь ${a.system.skills?.firstAid?.base ?? 0})`,
      selected: idx === 0
    }));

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

    const initialRoomCost = roomCost !== null && roomCost !== undefined
      ? Math.max(0, Math.floor(Number(roomCost) || 0))
      : 10;
    const roomPayers = [
      { uuid: "__each__", label: "Каждый платит сам", selected: true },
      ...allHeroes.map(a => ({
        uuid: a.uuid,
        label: `${a.name} (${Math.floor(Number(a.system?.money?.crowns ?? 0))} кр.)`,
        selected: false
      }))
    ];

    const rawMeatTotal = allHeroes.reduce(
      (sum, a) => sum + findRawMeatItems(a).reduce((s, i) => s + Math.max(0, Math.floor(Number(i.system?.quantity) || 0)), 0),
      0
    );

    const initWild = mode === "night" || mode === "days";
    const initWxEff = computeEffectiveWeather(curWxKey, initWild, trSummary, true);

    return {
      modes,
      heroes,
      healers,
      estates,
      roomPayers,
      initialRoomCost,
      innName,
      isTavernInit: mode === "tavern",
      rawMeatTotal,
      hasRawMeat: rawMeatTotal > 0,
      hasTransport: Boolean(trSummary),
      transport: trSummary,
      rations,
      hasRations: rations.totalUnits > 0,
      consumeRationsDefault: initWild && rations.totalUnits > 0,
      isGM,
      dateLine: `${nowDate.dateLabel} · ${nowDate.timeLabel} (${part.label})`,
      weatherLabel: wx.label,
      weatherGlyph: wx.glyph,
      weatherNote: initWxEff.note,
      shelterNote: initWxEff.shelterNote,
      locationLabel: [loc.realmName, loc.biome?.label].filter(Boolean).join(" · "),
      initialBadge: fmtHours(CAMP_MODES[mode]?.hours ?? 8, false)
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    if (!root) return;

    const wx = weatherInfo(this.#wxKey);
    const trSummary = this.#trSummary;

    const syncUi = () => {
      const curMode = root.querySelector('input[name="mode"]:checked')?.value || "night";
      const m = CAMP_MODES[curMode] ?? CAMP_MODES.night;
      const isShort = curMode === "short";
      const isDays = curMode === "days";
      const isTavern = curMode === "tavern";
      const hasEstate = Boolean(root.querySelector('select[name="estateUuid"]')?.value);
      const isWildUi = !hasEstate && (curMode === "night" || curMode === "days");
      const useTransport = Boolean(trSummary && root.querySelector('input[name="useTransport"]')?.checked);

      const daysEl = root.querySelector("[data-camp-days-row]");
      const tavernBox = root.querySelector("[data-camp-tavern-box]");
      const transportBox = root.querySelector("[data-camp-transport-box]");
      const careBox = root.querySelector("[data-camp-care-box]");
      const watchStrip = root.querySelector("[data-camp-watch-strip]");
      const dawnBox = root.querySelector("[data-camp-dawn-box]");
      const exertBox = root.querySelector("[data-camp-exertion-box]");
      const healerRow = root.querySelector("[data-camp-healer-row]");
      const rationsBox = root.querySelector("[data-camp-rations-box]");
      const badge = root.querySelector("[data-camp-badge]");
      const careMode = root.querySelector('select[name="careMode"]')?.value || "roll";

      if (daysEl) {
        daysEl.hidden = !isDays;
        const daysInp = daysEl.querySelector('input[name="days"]');
        if (daysInp) daysInp.disabled = !isDays;
      }
      if (tavernBox) tavernBox.hidden = !isTavern;
      if (transportBox) transportBox.hidden = !isWildUi;
      if (careBox) careBox.hidden = isShort;
      if (watchStrip) watchStrip.hidden = !m.watch;
      if (dawnBox) dawnBox.hidden = !(curMode === "night" || isTavern);
      if (exertBox) exertBox.hidden = isShort || isTavern;
      if (healerRow) healerRow.hidden = isShort || careMode !== "roll";
      if (rationsBox) rationsBox.hidden = isShort || isTavern;

      // Скрываем выбор ночной роли при коротком привале
      for (const rWrap of root.querySelectorAll("[data-camp-role-wrap]")) {
        rWrap.hidden = isShort;
      }

      // Пересчёт СЛ ухода с учётом погоды и укрытия транспорта
      const wxEff = computeEffectiveWeather(this.#wxKey, isWildUi, trSummary, useTransport);
      const dcSpan = root.querySelector("[data-camp-care-dc]");
      if (dcSpan) {
        const wildDc = 14 + wxEff.careDcMod;
        dcSpan.textContent = isTavern
          ? "СЛ 13 (уют)"
          : (isWildUi && wxEff.careDcMod ? `СЛ ${wildDc} (${wx.label})` : (useTransport && wxEff.rawCareDcMod > 0 ? "СЛ 14 (укрыто)" : "СЛ 14"));
      }
      const shelterLine = root.querySelector("[data-camp-shelter-note]");
      if (shelterLine) {
        shelterLine.textContent = wxEff.shelterNote || "";
        shelterLine.hidden = !wxEff.shelterNote || !useTransport || !isWildUi;
      }

      // Индикатор охвата вахт
      const watchText = root.querySelector("[data-camp-watch-summary]");
      if (watchText) {
        const shifts = { watch1: [], watch2: [], watch3: [] };
        for (const card of root.querySelectorAll(".camp-hero")) {
          const chk = card.querySelector('input[name="heroUuid"]');
          if (!chk?.checked) continue;
          const sel = card.querySelector("select[data-hero-role]");
          const nm = card.dataset.heroName || "";
          if (sel?.value && shifts[sel.value]) shifts[sel.value].push(nm);
        }
        const totalWatch = shifts.watch1.length + shifts.watch2.length + shifts.watch3.length;
        if (!totalWatch) {
          watchText.textContent = isWildUi
            ? "Дозор не назначен — высокий риск ночной засады!"
            : "Вахты не требуются";
          watchText.classList.toggle("is-warn", isWildUi);
        } else {
          const fmt = (lbl, arr) => `${lbl}: ${arr.length ? arr.join(", ") : "—"}`;
          watchText.textContent = [fmt("1-я", shifts.watch1), fmt("2-я", shifts.watch2), fmt("3-я", shifts.watch3)].join(" · ");
          watchText.classList.remove("is-warn");
        }
      }

      if (badge) {
        const toDawn = Boolean(root.querySelector('input[name="toDawn"]')?.checked) && (curMode === "night" || isTavern);
        const dVal = Math.max(2, Number(root.querySelector('input[name="days"]')?.value) || 2);
        badge.textContent = isShort ? "1 ч" : (isDays ? `${dVal} дн.` : fmtHours(m.hours, toDawn));
      }
    };

    root.addEventListener("change", syncUi);
    root.addEventListener("input", syncUi);
    syncUi();
  }

  static #onAutoAssignRoles() {
    const root = this.element;
    if (!root) return;
    const curMode = root.querySelector('input[name="mode"]:checked')?.value || "night";
    const activeUuids = new Set([...root.querySelectorAll('input[name="heroUuid"]:checked')].map(el => el.value));
    const chosen = this.#allHeroes.filter(a => activeUuids.has(a.uuid));
    const suggested = suggestCampRoles(chosen.length ? chosen : this.#allHeroes, curMode);
    for (const sel of root.querySelectorAll("select[data-hero-role]")) {
      const uuid = sel.dataset.heroRole;
      const roleKey = suggested.get(uuid);
      if (roleKey && CAMP_ROLES[roleKey]) sel.value = roleKey;
    }
    root.dispatchEvent(new Event("change", { bubbles: true }));
    playSound("ui-click");
  }

  static async #onOpenTransport() {
    const { PartyTransportApp } = await import("../apps/party-transport-app.mjs");
    PartyTransportApp.open();
  }

  static async #onConfirmCamp() {
    return once(this, "confirmCamp", async () => {
      const root = this.element;
      if (!root) return;
      const pickedMode = root.querySelector('input[name="mode"]:checked')?.value || "night";
      const actorUuids = [...root.querySelectorAll('input[name="heroUuid"]:checked')].map(el => el.value);
      if (!actorUuids.length) {
        ui.notifications?.warn?.("Выберите хотя бы одного героя для привала.");
        return;
      }
      const heroRoles = {};
      for (const sel of root.querySelectorAll("select[data-hero-role]")) {
        const uuid = sel.dataset.heroRole;
        if (uuid && actorUuids.includes(uuid) && sel.value) {
          heroRoles[uuid] = sel.value;
        }
      }
      const isWildOrDays = pickedMode === "night" || pickedMode === "days" || pickedMode === "wild";
      const cfg = {
        mode: pickedMode,
        actorUuids,
        days: pickedMode === "days" ? Math.max(2, Math.min(30, Number(root.querySelector('input[name="days"]')?.value) || 2)) : null,
        toDawn: Boolean(root.querySelector('input[name="toDawn"]')?.checked),
        advanceTime: Boolean(root.querySelector('input[name="advanceTime"]')?.checked),
        careMode: root.querySelector('select[name="careMode"]')?.value || "roll",
        healerUuid: root.querySelector('select[name="healerUuid"]')?.value || "",
        touch: Boolean(root.querySelector('input[name="touch"]')?.checked),
        exertion: Boolean(root.querySelector('input[name="exertion"]')?.checked),
        estateUuid: root.querySelector('select[name="estateUuid"]')?.value || "",
        clearToxicity: Boolean(root.querySelector('input[name="clearToxicity"]')?.checked),
        roomCost: Math.max(0, Math.floor(Number(root.querySelector('input[name="roomCost"]')?.value) || 0)),
        roomPayer: root.querySelector('select[name="roomPayer"]')?.value || "__each__",
        innName: this.#opts.innName || "",
        cookRawMeat: Boolean(root.querySelector('input[name="cookRawMeat"]')?.checked),
        useTransport: Boolean(root.querySelector('input[name="useTransport"]')?.checked),
        consumeRations: isWildOrDays && Boolean(root.querySelector('input[name="consumeRations"]')?.checked),
        biomeKey: this.#opts.biomeKey || "",
        heroRoles
      };

      const result = await executePartyCamp(cfg);
      this.#resolveOnce(result);
      await this.close();
    });
  }

  static async #onCancelCamp() {
    this.#resolveOnce(null);
    await this.close();
  }
}

/**
 * Открыть окно «Привал у костра 2.0» (ApplicationV2).
 * Возвращает Promise со сводкой `executePartyCamp` или `null` при отмене.
 * @param {object} [opts] — { mode, actorIds, actors, roomCost, innName, biomeKey }
 */
export async function openPartyCamp({
  mode = "night",
  actorIds = null,
  actors = null,
  roomCost = null,
  innName = "",
  biomeKey = ""
} = {}) {
  const isGM = Boolean(game.user?.isGM);
  const passedActors = Array.isArray(actors)
    ? actors.map(a => (typeof a === "string" ? (game.actors.get(a) ?? resolveActor(a)) : a))
        .filter(a => a?.type === "character" && (isGM || a.isOwner))
    : [];

  const baseParty = partyActors().filter(a => isGM || a.isOwner);
  const byId = new Map();
  for (const a of baseParty) byId.set(a.id, a);
  for (const a of passedActors) byId.set(a.id, a);
  if (!byId.size) {
    for (const a of game.actors ?? []) {
      if (a.type === "character" && (isGM || a.isOwner)) byId.set(a.id, a);
    }
  }
  const allHeroes = [...byId.values()];
  if (!allHeroes.length) {
    ui.notifications?.warn?.(isGM ? "В мире нет персонажей-героев для привала." : "У вас нет персонажа для привала.");
    return null;
  }
  await ensureRareCss();

  const existing = foundry.applications.instances.get(PartyCampApp.DEFAULT_OPTIONS.id);
  if (existing) await existing.close();

  return new Promise(resolve => {
    const app = new PartyCampApp({
      opts: { mode, actorIds, actors, roomCost, innName, biomeKey },
      allHeroes,
      resolver: resolve
    });
    app.render({ force: true });
  });
}
