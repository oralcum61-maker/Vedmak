// Привал и лагерь отряда (PLAN 4.296): единый отдых партии с уходом Первой помощи (СЛ 14),
// отсчётом заживления критических ранений (стр. 173–174), очисткой токсичности и истёкших эффектов,
// ночным дозором и синхронизацией времени с Календарём Континента и картой vedmak-map.

import { HEALING_DAYS } from "../config/combat.mjs";
import { renderTemplate, partyActors, ringHtml, esc, refuse, defaultMessageMode } from "../util.mjs";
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
import { healRate } from "./tree-abilities.mjs";

const { DialogV2 } = foundry.applications.api;

export const CAMP_MODES = {
  short:  { label: "Короткий привал",  hint: "1 час · передышка и Вын до максимума",         hours: 1,  days: 0, care: false, watch: false, exertion: false },
  night:  { label: "Ночёвка в лагере", hint: "8 часов · 1 день отдыха, уход, дозор",           hours: 8,  days: 1, care: true,  watch: true,  exertion: false },
  tavern: { label: "Ночь в корчме",    hint: "до утра · 1 день отдыха, тепло (−1 СЛ ухода)",   hours: 9,  days: 1, care: true,  watch: false, exertion: false },
  days:   { label: "Длительный лагерь", hint: "несколько дней · лечение ран и восстановление", hours: 24, days: 2, care: true,  watch: true,  exertion: false }
};

/** Влияние погоды календаря на ночлег на природе (без укрытия корчмы или владения). */
const WILD_WEATHER_MODS = {
  drizzle:  { careDcMod: 1, watchMod: 0,  note: "Морось: сырой лагерь (+1 к СЛ ухода Первой помощи)." },
  rain:     { careDcMod: 2, watchMod: -1, note: "Ливень: сыро и холодно, трудно держать костёр (+2 к СЛ ухода, −1 к Вниманию в дозоре)." },
  storm:    { careDcMod: 3, watchMod: -2, note: "Гроза: пронизывающий дождь и раскаты грома (+3 к СЛ ухода, −2 к Вниманию в дозоре)." },
  wind:     { careDcMod: 1, watchMod: -1, note: "Штормовой ветер: задувает костёр и скрадывает звуки (+1 к СЛ ухода, −1 к Вниманию в дозоре)." },
  snow:     { careDcMod: 1, watchMod: -1, note: "Снег: студёная ночёвка на природе (+1 к СЛ ухода, −1 к Вниманию в дозоре)." },
  blizzard: { careDcMod: 3, watchMod: -2, note: "Метель: суровый холод и буран на природе (+3 к СЛ ухода, −2 к Вниманию в дозоре)." },
  fog:      { careDcMod: 0, watchMod: -2, note: "Туман: плохая видимость вокруг лагеря (−2 к Вниманию в дозоре)." }
};

function fmtHours(hours, toDawn) {
  if (toDawn) return "до рассвета";
  if (hours >= 24 && hours % 24 === 0) {
    const d = hours / 24;
    return `${d} дн.`;
  }
  return `${hours} ч`;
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
    // «Практическая резня» ×½, «Эффективная хирургия» ×2 (PLAN 4.354)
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
    const voRec = await recoverResolveOnRest(actor, { mode: estate?.type === "estate" ? "estate" : campMode, days });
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
  roomCost = 0,
  roomPayer = "__each__",
  innName = "",
  cookRawMeat = false,
  toChat = true
} = {}) {
  const m = CAMP_MODES[mode] ?? CAMP_MODES.night;
  const isWild = !estateUuid && (mode === "wild" || mode === "night" || mode === "days");
  const startWxKey = currentWeather().key;
  const startWx = weatherInfo(startWxKey);
  const weatherMod = isWild ? (WILD_WEATHER_MODS[startWxKey] ?? null) : null;
  const restDaysCount = mode === "short"
    ? 0
    : (mode === "days" ? Math.max(2, Math.min(30, Number(days ?? m.days) || 2)) : (m.days || 1));
  const actors = (actorUuids.length ? actorUuids.map(resolveActor) : partyActors())
    .filter(a => a?.type === "character" && (game.user.isGM || a.isOwner));
  if (!actors.length) {
    ui.notifications?.warn?.("Выберите хотя бы одного героя для привала.");
    return null;
  }

  // 1. Проверка ухода (Первая помощь, СЛ 14; в корчме — СЛ 13; в непогоду на природе — поправка СЛ)
  let careGranted = mode !== "short" && careMode !== "none";
  let careReport = null;
  const rolls = [];

  if (mode !== "short" && careMode === "roll") {
    const healer = resolveActor(healerUuid) ?? actors[0];
    const weatherDcMod = weatherMod?.careDcMod ?? 0;
    const dc = (mode === "tavern" ? 13 : 14) + weatherDcMod;
    const wxTag = weatherDcMod ? ` (${startWx.label}: +${weatherDcMod} СЛ)` : "";
    const res = await healer.rollSkill("firstAid", {
      dc,
      skipDialog: true,
      toChat: false,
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
          ? `${healer.name}: Первая помощь ${res.total} против СЛ ${dc}${wxTag} — уход обеспечен.`
          : `${healer.name}: Первая помощь ${res.total} против СЛ ${dc}${wxTag} — провал, естественного заживления ПЗ нет.`
      };
    }
  } else if (mode !== "short" && careMode === "auto") {
    careReport = {
      healer: "",
      success: true,
      text: touch ? "Уход и Лечащее прикосновение (+3 ПЗ/день)." : "Уход обеспечен (без броска)."
    };
  }

  // 2. Ночной дозор (Внимание; в непогоду на природе учитывается штраф видимости/ветра)
  let watchReport = null;
  if (m.watch && watchUuid) {
    const guard = resolveActor(watchUuid);
    if (guard) {
      const watchPenalty = weatherMod?.watchMod ?? 0;
      const res = await guard.rollSkill("awareness", {
        skipDialog: true,
        toChat: false,
        extraParts: watchPenalty ? [{ label: startWx.label, value: watchPenalty }] : [],
        subtitle: "Ночной дозор на привале"
      });
      if (res) {
        if (res.rolls?.length) rolls.push(...res.rolls);
        const wxWatchTag = watchPenalty ? ` [${startWx.label} ${watchPenalty < 0 ? `−${Math.abs(watchPenalty)}` : `+${watchPenalty}`}]` : "";
        watchReport = {
          guard: guard.name,
          total: res.total,
          crit: !!res.crit,
          fumble: !!res.fumble,
          text: `${guard.name} в дозоре: Внимание ${res.total}${wxWatchTag}${res.crit ? " (крит!)" : res.fumble ? " (провал!)" : ""}.`
        };
      }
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

  // 4. Применяем восстановление каждому выбранному герою (+ оплата корчмы и готовка сырого мяса)
  const rows = [];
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

  for (const actor of actors) {
    let cookedQty = 0;
    if (cookRawMeat) {
      cookedQty = await cookActorRawMeat(actor);
    }
    const row = await applyRestForActor(actor, {
      days: restDaysCount,
      care: careGranted,
      touch: mode !== "short" && !!touch,
      exertion: mode !== "short" && mode !== "tavern" && !!exertion,
      clearToxicity: mode !== "short" && !!clearToxicity,
      clearExpired: true,
      campMode: mode === "wild" ? "night" : mode,
      estateUuid
    });
    if (tavernNotesByUuid.has(actor.uuid)) row.notes.push(tavernNotesByUuid.get(actor.uuid));
    if (cookedQty > 0) row.notes.push(`На костре: Жареное мясо ×${cookedQty} (запах крови снят)`);
    rows.push(row);
  }

  const nowDate = dateOf();
  const part = partOfDay();
  const wx = weatherInfo(currentWeather().key);
  const loc = detectCurrentPartyBiome();
  const weatherNote = weatherMod?.note ?? "";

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
    weatherNote,
    weatherCareDcMod: weatherMod?.careDcMod ?? 0,
    weatherWatchMod: weatherMod?.watchMod ?? 0,
    locationLabel: [loc.realmName, loc.biome?.label].filter(Boolean).join(" · "),
    careReport,
    watchReport,
    rows,
    ringHtml: ringHtml()
  };

  playSound("camp");

  // Запись отметки о привале в летопись карты Континента (если активен vedmak-map и доступен addChronicleEntry)
  const mapMod = game.modules?.get?.("vedmak-map");
  const mapApi = (mapMod?.active !== false && typeof mapMod?.api?.addChronicleEntry === "function")
    ? mapMod.api
    : (typeof game.vedmakMap?.addChronicleEntry === "function" ? game.vedmakMap : null);
  if (game.user?.isGM && mapApi) {
    try {
      const pos = mapApi.getPartyPosition?.() ?? game.vedmakMap?.getPartyPosition?.() ?? null;
      const lng = loc.lng !== null && Number.isFinite(Number(loc.lng))
        ? Number(loc.lng)
        : (pos?.lng !== null && pos?.lng !== undefined && Number.isFinite(Number(pos.lng)) ? Number(pos.lng) : undefined);
      const lat = loc.lat !== null && Number.isFinite(Number(loc.lat))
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
          timeLabel ? `Время: ${timeLabel}.` : "",
          `Погода: ${startWx.label}.`,
          weatherNote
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
    let content = await renderTemplate("systems/vedmak/templates/chat/party-camp.hbs", summary);
    if (isWild && weatherNote && content.includes('<ul class="camp-card-rows">')) {
      const wxHtml = `<p class="note camp-card-note"><i class="${esc(startWx.glyph)}" aria-hidden="true"></i> ${esc(weatherNote)}</p>\n    `;
      content = content.replace('<ul class="camp-card-rows">', `${wxHtml}<ul class="camp-card-rows">`);
    }
    const hasCoords = loc.lng !== null && loc.lat !== null && Number.isFinite(Number(loc.lng)) && Number.isFinite(Number(loc.lat));
    if (isWild) {
      const encBtnHtml = `<div class="vd-chat-acts vd-gm-only"><button type="button" class="vd-chat-btn" data-vedmak="campNightEncounter" data-biome="${esc(loc.biomeKey || "forest")}"${hasCoords ? ` data-lng="${esc(loc.lng)}" data-lat="${esc(loc.lat)}"` : ""}><i class="fa-solid fa-moon" aria-hidden="true"></i> Ночная встреча</button></div>`;
      const idx = content.lastIndexOf("</div>");
      const bodyEnd = idx > 0 ? content.lastIndexOf("</div>", idx - 1) : -1;
      if (bodyEnd >= 0) {
        content = `${content.slice(0, bodyEnd)}${encBtnHtml}${content.slice(bodyEnd)}`;
      }
    }
    const campFlag = { mode, isWild, days: restDaysCount, count: rows.length, biome: loc.biomeKey || "forest" };
    if (hasCoords) {
      campFlag.lng = Number(loc.lng);
      campFlag.lat = Number(loc.lat);
    }
    await ChatMessage.create({
      speaker: { alias: "Привал отряда" },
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

/**
 * Открыть окно «Привал / Лагерь отряда».
 * @param {object} [opts] — { mode, actorIds, actors, roomCost, innName }
 */
export async function openPartyCamp({ mode = "night", actorIds = null, actors = null, roomCost = null, innName = "" } = {}) {
  const isGM = !!game.user?.isGM;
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

  let pickedSet;
  if (passedActors.length) {
    pickedSet = new Set(passedActors.map(a => a.id));
  } else if (actorIds) {
    pickedSet = new Set(actorIds);
  } else {
    pickedSet = new Set(allHeroes.filter(a => (a.system.hp?.value ?? 1) > 0 && !a.statuses?.has("dead")).map(a => a.id));
  }
  if (!pickedSet.size) allHeroes.forEach(a => pickedSet.add(a.id));

  // Лучший лекарь по Первой помощи и лучший дозорный по Вниманию
  const sortedHealers = [...allHeroes].sort((a, b) => (b.system.skills?.firstAid?.base ?? 0) - (a.system.skills?.firstAid?.base ?? 0));
  const sortedGuards = [...allHeroes].sort((a, b) => (b.system.skills?.awareness?.base ?? 0) - (a.system.skills?.awareness?.base ?? 0));

  const nowDate = dateOf();
  const part = partOfDay();
  const curWxKey = currentWeather().key;
  const wx = weatherInfo(curWxKey);
  const wxMod = WILD_WEATHER_MODS[curWxKey] ?? null;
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

  let content = await renderTemplate("systems/vedmak/templates/dialog/party-camp.hbs", {
    modes,
    heroes,
    healers,
    guards,
    estates,
    isGM,
    dateLine: `${nowDate.dateLabel} · ${nowDate.timeLabel} (${part.label})`,
    weatherLabel: wx.label,
    weatherGlyph: wx.glyph,
    locationLabel: [loc.realmName, loc.biome?.label].filter(Boolean).join(" · "),
    initialBadge: fmtHours(CAMP_MODES[mode]?.hours ?? 8, false)
  });

  // Секция оплаты ночлега в корчме (показывается только в режиме "tavern") + готовка сырого мяса на костре
  const initialRoomCost = roomCost !== null && roomCost !== undefined
    ? Math.max(0, Math.floor(Number(roomCost) || 0))
    : 10;
  const payerOpts = [
    `<option value="__each__" selected>Каждый платит сам</option>`,
    ...allHeroes.map(a => `<option value="${esc(a.uuid)}">${esc(a.name)} (${Math.floor(Number(a.system?.money?.crowns ?? 0))} кр.)</option>`)
  ].join("");
  const tavernBlock = `<section class="camp-sec" data-camp-tavern-box${mode === "tavern" ? "" : " hidden"}>
    <div class="camp-sec-h"><span class="cap">Ночлег в корчме${innName ? ` · ${esc(innName)}` : ""}</span><small>0 — бесплатно</small></div>
    <div class="camp-grid2 camp-care-grid">
      <label class="camp-field">
        <span class="cap">Цена комнаты (кр./ночь)</span>
        <input type="number" name="roomCost" value="${initialRoomCost}" min="0" step="1">
      </label>
      <label class="camp-field">
        <span class="cap">Кто оплачивает</span>
        <select name="roomPayer">${payerOpts}</select>
      </label>
    </div>
  </section>`;

  const rawMeatTotal = allHeroes.reduce(
    (sum, a) => sum + findRawMeatItems(a).reduce((s, i) => s + Math.max(0, Math.floor(Number(i.system?.quantity) || 0)), 0),
    0
  );
  const meatBlock = rawMeatTotal > 0
    ? `<section class="camp-sec" data-camp-meat-box>
      <label class="plate"><input type="checkbox" name="cookRawMeat" checked>
        <span class="plate-text">Приготовить сырое мясо на костре (снимает «Запах крови»)</span>
        <b class="plate-value">×${rawMeatTotal}</b></label>
    </section>`
    : "";

  const anchor = '<section class="camp-sec" data-camp-care-box>';
  if (content.includes(anchor)) {
    content = content.replace(anchor, `${tavernBlock}${meatBlock}${anchor}`);
  }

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
        const tavernBox = root.querySelector("[data-camp-tavern-box]");
        const careBox = root.querySelector("[data-camp-care-box]");
        const watchBox = root.querySelector("[data-camp-watch-box]");
        const dawnBox = root.querySelector("[data-camp-dawn-box]");
        const exertBox = root.querySelector("[data-camp-exertion-box]");
        const healerRow = root.querySelector("[data-camp-healer-row]");
        const badge = root.querySelector("[data-camp-badge]");
        const careMode = root.querySelector('select[name="careMode"]')?.value || "roll";
        if (daysEl) {
          daysEl.hidden = !isDays;
          const daysInp = daysEl.querySelector('input[name="days"]');
          if (daysInp) daysInp.disabled = !isDays;
        }
        if (tavernBox) tavernBox.hidden = !isTavern;
        if (careBox) careBox.hidden = isShort;
        if (watchBox) watchBox.hidden = !m.watch;
        if (dawnBox) dawnBox.hidden = !(curMode === "night" || isTavern);
        if (exertBox) exertBox.hidden = isShort || isTavern;
        if (healerRow) healerRow.hidden = isShort || careMode !== "roll";
        const dcSpan = root.querySelector("[data-camp-care-dc]");
        if (dcSpan) {
          const hasEstate = !!root.querySelector('select[name="estateUuid"]')?.value;
          const isWildUi = !hasEstate && (curMode === "night" || curMode === "days");
          const wildDc = 14 + (isWildUi && wxMod ? wxMod.careDcMod : 0);
          dcSpan.textContent = isTavern
            ? "СЛ 13 (уют)"
            : (isWildUi && wxMod?.careDcMod ? `СЛ ${wildDc} (${wx.label})` : "СЛ 14");
        }
        if (badge) {
          const toDawn = !!root.querySelector('input[name="toDawn"]')?.checked && (curMode === "night" || isTavern);
          const dVal = Math.max(2, Number(root.querySelector('input[name="days"]')?.value) || 2);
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
          const pickedMode = form.querySelector('input[name="mode"]:checked')?.value || "night";
          return {
            mode: pickedMode,
            actorUuids,
            days: pickedMode === "days" ? Math.max(2, Math.min(30, Number(f.days?.value) || 2)) : null,
            toDawn: !!f.toDawn?.checked,
            advanceTime: !!f.advanceTime?.checked,
            careMode: f.careMode?.value || "roll",
            healerUuid: f.healerUuid?.value || "",
            touch: !!f.touch?.checked,
            exertion: !!f.exertion?.checked,
            watchUuid: f.watchUuid?.value || "",
            estateUuid: f.estateUuid?.value || "",
            clearToxicity: !!f.clearToxicity?.checked,
            roomCost: Math.max(0, Math.floor(Number(f.roomCost?.value) || 0)),
            roomPayer: f.roomPayer?.value || "__each__",
            innName,
            cookRawMeat: !!f.cookRawMeat?.checked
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
