// «Походный журнал» — связка карты Континента (vedmak-map) с календарём, провиантом,
// розыском на границах, дорожными встречами, сценами засад по биому и ночным привалом (PLAN 4.362).

import { SYSTEM_ID, esc, partyActors, refuse, plural } from "../util.mjs";
import { DAY, advance as advanceCalendar, dateOf, currentWeather, weatherInfo, rollWeather } from "../calendar/calendar.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { postCard } from "../core/cards.mjs";
import { setWorldSetting } from "../core/sockets.mjs";
import { playSound } from "../fx/sounds.mjs";
import { ensureRareCss } from "./lazy-ui.mjs";
import {
  CONTINENT_BIOMES, wantedRegionForRealm, wantedRegionLabel, detectCurrentPartyBiome
} from "../map/continent-geo.mjs";
import {
  detectPartyTravelPace, consumeTravelRations, openMapForageDialog, openMapHuntDialog, syncRegionFromRealm
} from "../map/continent-bridge.mjs";
import { AMBUSH_BIOMES, openBiomeAmbushScene, openBiomeSceneConfigDialog } from "../map/biome-scenes.mjs";
import {
  TRANSPORT_SETTING_KEY,
  getPartyTransport,
  computeTransportSummary,
  countAllRations,
  consumeTransportSupplies
} from "../campaign/party-transport.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export const JOURNEY_PACES = {
  foot:  { label: "Пешком (24 км/д)",          kmDay: 24 },
  ride:  { label: "Верхом (36 км/д)",          kmDay: 36 },
  cart:  { label: "Обоз / телега (18 км/д)",   kmDay: 18 },
  fast:  { label: "Форсированный (55 км/д)",   kmDay: 55 },
  river: { label: "Речное судно (45 км/д)",    kmDay: 45 },
  ship:  { label: "Морской корабль (120 км/д)",kmDay: 120 }
};

/** Подобрать рекомендуемый темп с приоритетом активного транспорта отряда (с учётом упряжки/паруса и перегруза). */
export function detectTravelPaceWithTransport() {
  const tr = getPartyTransport();
  const summary = tr ? computeTransportSummary(tr) : null;
  if (summary) {
    const note = summary.speedNotesText ? `, ${summary.speedNotesText}` : "";
    return {
      paceKey: "transport",
      kmDay: summary.kmDay,
      reason: `${summary.name} (${summary.kmDay} км/д${note})`,
      transport: summary
    };
  }
  const base = detectPartyTravelPace();
  return { ...base, kmDay: JOURNEY_PACES[base.paceKey]?.kmDay ?? 24, transport: null };
}

function haversineKm(a, b) {
  const R = 6371.0088;
  const toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Нормализовать массив координат маршрута [[lng, lat], ...] для сохранения в настройке мира. */
function normalizeRouteCoords(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const p of raw) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const lng = Number(p[0]);
    const lat = Number(p[1]);
    if (Number.isFinite(lng) && Number.isFinite(lat)) {
      out.push([Number(lng.toFixed(4)), Number(lat.toFixed(4))]);
    }
  }
  return out.length >= 2 ? out : [];
}

/** Интерполировать точную координату [lng, lat] вдоль ломаной маршрута по доле пути 0..1. */
export function interpolateRoutePoint(coords, frac = 0) {
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const f = Math.max(0, Math.min(1, Number(frac) || 0));
  if (f <= 0) return [Number(coords[0][0]), Number(coords[0][1])];
  if (f >= 1) {
    const last = coords[coords.length - 1];
    return [Number(last[0]), Number(last[1])];
  }
  const cum = [0];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += haversineKm(coords[i - 1], coords[i]);
    cum.push(total);
  }
  if (total <= 1e-6) {
    const last = coords[coords.length - 1];
    return [Number(last[0]), Number(last[1])];
  }
  const target = f * total;
  let idx = 1;
  while (idx < cum.length - 1 && cum[idx] < target) idx++;
  const d0 = cum[idx - 1];
  const d1 = cum[idx];
  const segT = d1 > d0 ? (target - d0) / (d1 - d0) : 0;
  const a = coords[idx - 1];
  const b = coords[idx];
  return [
    Number((a[0] + (b[0] - a[0]) * segT).toFixed(4)),
    Number((a[1] + (b[1] - a[1]) * segT).toFixed(4))
  ];
}

function effectiveDailyKm(state) {
  let baseKm;
  if (state?.paceKey === "transport") {
    const tSummary = computeTransportSummary(getPartyTransport());
    baseKm = tSummary?.kmDay ?? JOURNEY_PACES.cart.kmDay;
  } else {
    const pace = JOURNEY_PACES[state?.paceKey] ?? JOURNEY_PACES.ride;
    baseKm = pace.kmDay;
  }
  const mult = Number.isFinite(Number(state?.speedMult)) && Number(state.speedMult) > 0
    ? Number(state.speedMult)
    : 1;
  return Math.max(4, Math.round(baseKm * mult * 10) / 10);
}

async function persistTravelJourney(state) {
  if (!game.user?.isGM || !state) return;
  const { onStepFraction, ...serializable } = state;
  await setWorldSetting("activeTravelJourney", serializable).catch(() => {});
}

/** Подсчитать реальный запас съестных припасов у отряда и в багажнике транспорта (в человеко-днях). */
export function countPartyRationDays(actors = partyActors()) {
  return countAllRations({ actors });
}

/** Собрать предупреждения о личном розыске героев вдоль указанных держав маршрута. */
export function scanRouteWantedAlerts(realmIds = []) {
  if (!ccEnabled("wantedHeat")) return [];
  const party = partyActors();
  if (!party.length) return [];
  const seenRegions = new Set();
  const alerts = [];
  const list = realmIds.length ? realmIds : ["temeria"];
  for (const rid of list) {
    const wk = wantedRegionForRealm(rid) || rid;
    if (!wk || seenRegions.has(wk)) continue;
    seenRegions.add(wk);
    const flagged = [];
    for (const h of party) {
      const heat = Number(h.system?.wanted?.[wk]?.heat ?? 0);
      if (heat >= 1) flagged.push(`${h.name} (Ур. ${Math.floor(heat)})`);
    }
    if (flagged.length) {
      alerts.push({ region: wk, label: wantedRegionLabel(wk), text: `${wantedRegionLabel(wk)}: ${flagged.join(", ")}` });
    }
  }
  return alerts;
}

const ROAD_EVENTS = {
  forest: [
    "Тихий переход по лесному тракту; на обочине свежие следы диких кабанов и старая межевая веха.",
    "В просвете меж сосен слышен хруст валежника — стая накеров или разбойники присматриваются к обозу!",
    "Навстречу идёт странствующий травник с тележкой: готов обменяться слухами и зельями."
  ],
  swamp: [
    "Смрадный туман стелется над гатью; лошади нервничают, в чёрной воде мелькают спины утопцев!",
    "Колесо или сапог вязнет в трясине — потеряно два часа, но у гнилого пня виднеются редкие болотные травы."
  ],
  mountains: [
    "Камнепад перекрыл узкий карниз — придётся расчищать тропу или искать обход под взором гарпий!",
    "Холодный горный ветер приносит запах дыма: за поворотом привал краснолюдского каравана."
  ],
  road: [
    "Разъезд местной стражи проверяет путевые грамоты и оглядывает вьюки на предмет контрабанды.",
    "Разбитая повозка на обочине: купец просит помочь починить ось и предупреждает о волках впереди."
  ],
  coast: [
    "Солёный шквал бьёт в борт; над рифами слышится тревожное пение сирен!",
    "Рыбацкая артель на берегу готова продать свежую рыбу и поделиться новостями порта."
  ],
  toussaint: [
    "Мимо проносится странствующий рыцарь со свитой; воздух пахнет виноградниками и лавандой.",
    "В придорожной роще обнаружены разодранные туши скота — в округе рыщет вампир или сколопендроморф!"
  ],
  desert: [
    "Знойная песчаная дымка съедает горизонт; воды уходит вдвое больше, на гребне дюны видны руины.",
    "У высохшего колодца привал каравана пряностей — можно пополнить фляги и узнать безопасную тропу."
  ]
};

/**
 * Провести 1 походный день: сдвиг календаря, погода, списание пайков, событие/встреча и шаг по карте Континента.
 */
export async function executeTravelDay(state) {
  if (!game.user?.isGM) return refuse("Вести походный журнал может только ведущий.");
  const activeTransport = getPartyTransport();
  const trSummary = activeTransport ? computeTransportSummary(activeTransport) : null;
  const paceLabel = state.paceKey === "transport" && trSummary
    ? `${trSummary.name} (${trSummary.kmDay} км/д)`
    : (JOURNEY_PACES[state.paceKey]?.label ?? JOURNEY_PACES.ride.label);
  const speedMult = Number.isFinite(Number(state.speedMult)) && Number(state.speedMult) > 0
    ? Number(state.speedMult)
    : 1;
  state.speedMult = speedMult;
  const effKmDay = effectiveDailyKm(state);
  const prevFrac = state.totalKm > 0 ? Math.max(0, Math.min(1, (Number(state.coveredKm) || 0) / state.totalKm)) : 0;
  const stepKm = Math.min(state.remainingKm, effKmDay);
  state.coveredKm = Math.min(state.totalKm, Math.round((state.coveredKm + stepKm) * 10) / 10);
  state.remainingKm = Math.max(0, Math.round((state.totalKm - state.coveredKm) * 10) / 10);
  state.dayNum = (Number(state.dayNum) || 0) + 1;
  state.totalSteps = Math.max(state.dayNum, Math.ceil(state.totalKm / effKmDay));

  const nextFrac = state.totalKm > 0 ? Math.max(0, Math.min(1, state.coveredKm / state.totalKm)) : 1;
  const arrived = state.remainingKm <= 0;
  const hasRouteCoords = Array.isArray(state.routeCoords) && state.routeCoords.length >= 2;
  const steppedPt = hasRouteCoords ? interpolateRoutePoint(state.routeCoords, nextFrac) : null;
  if (steppedPt) {
    state.lng = steppedPt[0];
    state.lat = steppedPt[1];
  }

  // 1. Двигаем фишки на vedmak-map (постоянный API stepTravelRoute, с фолбэком на onStepFraction)
  let mapRes = null;
  if (hasRouteCoords && typeof game.vedmakMap?.stepTravelRoute === "function") {
    try {
      mapRes = await game.vedmakMap.stepTravelRoute(state.routeCoords, prevFrac, nextFrac, {
        finish: arrived,
        clearPlanned: true,
        ...(state.mapId ? { mapId: state.mapId } : {}),
        trailLabel: `${state.startTitle || "Путь"} → ${state.destTitle || "Цель"} (день ${state.dayNum})`,
        fromName: state.dayNum === 1 ? (state.startTitle || "") : `День ${state.dayNum - 1}`,
        toName: arrived ? (state.destTitle || "") : `День ${state.dayNum} (${state.destTitle || "в пути"})`,
        paceLabel,
        days: 1
      });
      if (mapRes?.point && Number.isFinite(Number(mapRes.point[0])) && Number.isFinite(Number(mapRes.point[1]))) {
        state.lng = Number(mapRes.point[0]);
        state.lat = Number(mapRes.point[1]);
      }
    } catch (err) {
      console.warn("vedmak | travel stepTravelRoute:", err);
    }
  } else if (typeof state.onStepFraction === "function") {
    try { await state.onStepFraction(nextFrac, state); } catch (err) { console.warn("vedmak | travel map step:", err); }
  }

  // 2. Календарь + погода (при авто-погоде onNewDay календаря сам бросает погоду — не дублируем бросок)
  const hadAutoWeather = Boolean(currentWeather()?.auto);
  if (state.advanceTime !== false) {
    await advanceCalendar(DAY);
    if (state.rollWeatherEachDay && !hadAutoWeather) {
      await rollWeather({ announce: false }).catch(() => {});
    }
  } else if (state.rollWeatherEachDay) {
    await rollWeather({ announce: false }).catch(() => {});
  }
  const d = dateOf();
  const w = currentWeather();

  // 3. Списание пайков (герои + багажник транспорта отряда) и фуража
  let rationNote = "пайки не списывались";
  if (state.consumeRations !== false) {
    try {
      if (trSummary) {
        const sup = await consumeTransportSupplies({
          days: 1,
          includeFodder: Boolean(trSummary.needsFodder),
          toChat: false,
          placeName: state.destTitle || "В пути"
        });
        const bits = [];
        if (sup.hungry.length) {
          bits.push(`голод: ${sup.hungry.map(h => h.name).join(", ")}`);
        } else {
          bits.push(`списан паёк${sup.cargoUnitsSpent ? ` (из багажника ×${sup.cargoUnitsSpent})` : ""}`);
        }
        if (sup.fodderSpent > 0) bits.push(`фураж −${sup.fodderSpent} дн. (ост. ${sup.fodderLeft})`);
        else if (sup.fodderMissing > 0) bits.push("нет фуража для упряжки!");
        rationNote = bits.join(" · ");
      } else {
        await consumeTravelRations(1, { toChat: false, placeName: state.destTitle || "В пути" });
        rationNote = "списан суточный паёк отряда";
      }
    } catch { rationNote = "проверьте запас пайков"; }
  }

  // 4. Синхронизация державы (приоритет: фактическая держава от карты, иначе — запасной индекс по realmIds)
  const mapRealm = mapRes?.realm?.id ? mapRes.realm : null;
  if (mapRealm) {
    if (mapRealm.id !== state.lastRealmId) {
      state.lastRealmId = mapRealm.id;
      await syncRegionFromRealm(mapRealm, { notify: false }).catch(() => {});
    }
  } else if (state.realmIds?.length) {
    const rIdx = Math.min(state.realmIds.length - 1, Math.floor(nextFrac * state.realmIds.length));
    const curRealm = state.realmIds[rIdx];
    if (curRealm && curRealm !== state.lastRealmId) {
      state.lastRealmId = curRealm;
      await syncRegionFromRealm(curRealm, { notify: false }).catch(() => {});
    }
  }

  // 5. Проверка дорожной встречи (d10: >= 7 или >= 5 при фронте/опасной зоне)
  const encThreshold = state.crossesFront || state.warnings?.length ? 5 : 7;
  const encRoll = await new Roll("1d10").evaluate();
  const hasEncounter = encRoll.total >= encThreshold;
  const bKey = state.biomeKey || "forest";
  const pool = ROAD_EVENTS[bKey] ?? ROAD_EVENTS.forest;
  const eventText = hasEncounter
    ? pool[Math.floor(Math.random() * pool.length)]
    : "День прошёл спокойно, без засад и серьёзных происшествий.";

  const pinLng = steppedPt ? steppedPt[0] : Number(state.lng);
  const pinLat = steppedPt ? steppedPt[1] : Number(state.lat);
  const entry = {
    dayNum: state.dayNum,
    dateLabel: d.label ?? `${d.day}.${d.month}.${d.year}`,
    weather: weatherInfo(w?.key).label,
    stepKm: Math.round(stepKm),
    coveredKm: Math.round(state.coveredKm),
    remainingKm: Math.round(state.remainingKm),
    rationNote,
    encRoll: encRoll.total,
    hasEncounter,
    eventText,
    biomeKey: bKey,
    lng: Number.isFinite(pinLng) ? pinLng : 0,
    lat: Number.isFinite(pinLat) ? pinLat : 0
  };
  state.log.unshift(entry);
  try {
    await persistTravelJourney(state);
    if (game.vedmakMap?.upsertChronicle && Number.isFinite(pinLng) && Number.isFinite(pinLat)) {
      await game.vedmakMap.upsertChronicle({
        title: `Поход (день ${entry.dayNum}): ${state.destTitle}`,
        dateLabel: entry.dateLabel,
        lng: pinLng,
        lat: pinLat,
        text: `+${entry.stepKm} км · ${entry.weather} · ${entry.eventText}`,
        showInTrail: true
      }, state.mapId || undefined).catch(() => {});
    }
  } catch {}
  playSound(hasEncounter ? "ui-turn" : "ui-click");
  return entry;
}

/* -------------------------------------------------------------------------- */
/*  Окно «Походный журнал» (ApplicationV2)                                    */
/* -------------------------------------------------------------------------- */

export class TravelPlannerApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-travel-planner",
    classes: ["vedmak", "vd-tool-win", "vd-travel-planner"],
    window: { title: "Походный журнал Континента", icon: "fa-solid fa-route", resizable: true },
    position: { width: 820, height: 670 },
    actions: {
      stepDay: TravelPlannerApp.#onStepDay,
      finishRoute: TravelPlannerApp.#onFinishRoute,
      openAmbush: TravelPlannerApp.#onOpenAmbush,
      openBiomeCfg: TravelPlannerApp.#onOpenBiomeCfg,
      forageRoad: TravelPlannerApp.#onForageRoad,
      huntRoad: TravelPlannerApp.#onHuntRoad,
      campNight: TravelPlannerApp.#onCampNight,
      openTransport: TravelPlannerApp.#onOpenTransport,
      postLog: TravelPlannerApp.#onPostLog
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/travel-planner.hbs", scrollable: [".vd-tp-scroll"] }
  };

  #hookIds = [];
  #busy = false;

  constructor(routeData = {}) {
    super();
    const hasCustom = routeData && Object.keys(routeData).length > 0;
    let saved = null;
    if (!hasCustom) {
      try {
        const s = game.settings.get(SYSTEM_ID, "activeTravelJourney");
        if (s && typeof s === "object" && s.totalKm > 0) saved = foundry.utils.deepClone(s);
      } catch {}
    }
    if (saved) {
      const speedMult = Number.isFinite(Number(saved.speedMult)) && Number(saved.speedMult) > 0
        ? Math.round(Number(saved.speedMult) * 100) / 100
        : 1;
      const routeCoords = normalizeRouteCoords(saved.routeCoords);
      const effDaily = effectiveDailyKm({ paceKey: saved.paceKey, speedMult });
      const totalSteps = Number.isFinite(Number(saved.totalSteps)) && Number(saved.totalSteps) > 0
        ? Math.ceil(Number(saved.totalSteps))
        : Math.max(saved.dayNum || 1, Math.ceil((Number(saved.totalKm) || 60) / effDaily));
      this.journey = { ...saved, mapId: String(saved.mapId || ""), routeCoords, speedMult, totalSteps, onStepFraction: null };
      return;
    }
    const autoPace = detectTravelPaceWithTransport();
    const totalKm = Math.max(10, Math.round(Number(routeData.totalKm) || 90));
    const rawDet = routeData.biomeKey || detectCurrentPartyBiome?.() || "forest";
    const detectedBiome = typeof rawDet === "string" ? rawDet : (rawDet?.biomeKey || "forest");
    const explicitPaceValid = routeData.paceKey && (JOURNEY_PACES[routeData.paceKey] || (routeData.paceKey === "transport" && autoPace.transport));
    const paceKey = explicitPaceValid
      ? routeData.paceKey
      : (autoPace.paceKey === "transport" || JOURNEY_PACES[autoPace.paceKey] ? autoPace.paceKey : "ride");
    const speedMult = Number.isFinite(Number(routeData.speedMult)) && Number(routeData.speedMult) > 0
      ? Math.round(Number(routeData.speedMult) * 100) / 100
      : 1;
    const routeCoords = normalizeRouteCoords(routeData.routeCoords);
    const effDaily = effectiveDailyKm({ paceKey, speedMult });
    const totalSteps = Number.isFinite(Number(routeData.totalSteps)) && Number(routeData.totalSteps) > 0
      ? Math.ceil(Number(routeData.totalSteps))
      : Math.max(1, Math.ceil(totalKm / effDaily));
    const startPt = routeCoords.length >= 2 ? routeCoords[0] : null;
    this.journey = {
      mapId: String(routeData.mapId || ""),
      startTitle: routeData.startTitle || "Текущая стоянка",
      destTitle: routeData.destTitle || "Пункт назначения",
      totalKm,
      coveredKm: 0,
      remainingKm: totalKm,
      dayNum: 0,
      paceKey,
      paceReason: autoPace.reason || "",
      speedMult,
      totalSteps,
      routeCoords,
      biomeKey: AMBUSH_BIOMES[detectedBiome] ? detectedBiome : "forest",
      crossesFront: Boolean(routeData.crossesFront),
      warnings: Array.isArray(routeData.warnings) ? [...routeData.warnings] : [],
      realmIds: Array.isArray(routeData.realmIds) ? [...routeData.realmIds] : [],
      lastRealmId: "",
      advanceTime: true,
      consumeRations: true,
      rollWeatherEachDay: true,
      onStepFraction: typeof routeData.onStepFraction === "function" ? routeData.onStepFraction : null,
      lng: startPt ? startPt[0] : (routeData.lng ?? 0),
      lat: startPt ? startPt[1] : (routeData.lat ?? 0),
      log: []
    };
  }

  static open(routeData = {}) {
    if (!game.user?.isGM) {
      ui.notifications.warn("Походный журнал доступен только ведущему.");
      return null;
    }
    ensureRareCss();
    const hasCustom = routeData && Object.keys(routeData).length > 0;
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (existing) {
      if (hasCustom) {
        const fresh = new this(routeData);
        existing.journey = fresh.journey;
        persistTravelJourney(existing.journey);
      }
      Promise.resolve(existing.render({ force: true }))
        .then(() => { if (existing.rendered) existing.bringToFront?.(); })
        .catch(() => {});
      return existing;
    }
    const app = new this(routeData);
    if (hasCustom) persistTravelJourney(app.journey);
    app.render({ force: true });
    return app;
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const onTransportSetting = setting => {
      if (setting?.key === `${SYSTEM_ID}.${TRANSPORT_SETTING_KEY}` && this.rendered) this.render();
    };
    this.#hookIds.push(
      ["updateSetting", Hooks.on("updateSetting", onTransportSetting)],
      ["createSetting", Hooks.on("createSetting", onTransportSetting)],
      ["deleteSetting", Hooks.on("deleteSetting", onTransportSetting)]
    );
  }

  async _onClose(options) {
    for (const [hook, id] of this.#hookIds) Hooks.off(hook, id);
    this.#hookIds = [];
    return super._onClose(options);
  }

  async _prepareContext() {
    const st = this.journey;
    const transport = getPartyTransport();
    const transportSummary = transport ? computeTransportSummary(transport) : null;
    if (st.paceKey === "transport" && !transportSummary) {
      st.paceKey = "ride";
    }
    const effKmDay = effectiveDailyKm(st);
    const speedMult = Number.isFinite(Number(st.speedMult)) && Number(st.speedMult) > 0 ? Number(st.speedMult) : 1;
    const daysLeft = st.remainingKm > 0 ? Math.ceil(st.remainingKm / effKmDay) : 0;
    const totalSteps = Math.max(st.dayNum || 0, Math.ceil((Number(st.totalKm) || 0) / effKmDay), Number(st.totalSteps) || 1);
    const pct = st.totalKm > 0 ? Math.min(100, Math.round((st.coveredKm / st.totalKm) * 100)) : 100;
    const rations = countPartyRationDays();
    const wantedAlerts = scanRouteWantedAlerts(st.realmIds);
    const d = dateOf();
    const w = currentWeather();

    const paces = [
      ...(transportSummary
        ? [{
            key: "transport",
            label: `Транспорт: ${transportSummary.name} (${transportSummary.kmDay} км/д${transportSummary.overloaded ? ", перегруз ×0.75" : ""})`,
            selected: st.paceKey === "transport"
          }]
        : []),
      ...Object.entries(JOURNEY_PACES).map(([k, v]) => ({ key: k, label: v.label, selected: k === st.paceKey }))
    ];

    return {
      st,
      daysLeft,
      totalSteps,
      effKmDay: Math.round(effKmDay),
      speedMult: speedMult.toFixed(2),
      hasSpeedMult: Math.abs(speedMult - 1) > 0.01,
      hasRouteCoords: Array.isArray(st.routeCoords) && st.routeCoords.length >= 2,
      pct,
      arrived: st.remainingKm <= 0,
      rations,
      rationsLow: daysLeft > 0 && rations.daysAvailable < daysLeft,
      transport: transportSummary,
      hasTransport: Boolean(transportSummary),
      wantedAlerts,
      curDate: d.label ?? `${d.day}.${d.month}.${d.year}`,
      curWeather: weatherInfo(w?.key).label,
      paces,
      biomes: Object.entries(AMBUSH_BIOMES).map(([k, v]) => ({ key: k, label: v.label, selected: k === st.biomeKey }))
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;
    if (!el) return;
    el.querySelector('input[name="destTitle"]')?.addEventListener("change", ev => {
      this.journey.destTitle = ev.target.value.trim() || "Пункт назначения";
      persistTravelJourney(this.journey);
    });
    el.querySelector('input[name="totalKm"]')?.addEventListener("change", ev => {
      const next = Math.max(5, Math.round(Number(ev.target.value) || 60));
      this.journey.totalKm = next;
      this.journey.remainingKm = Math.max(0, next - this.journey.coveredKm);
      this.journey.totalSteps = Math.max(this.journey.dayNum || 1, Math.ceil(next / effectiveDailyKm(this.journey)));
      persistTravelJourney(this.journey);
      this.render();
    });
    el.querySelector('select[name="paceKey"]')?.addEventListener("change", ev => {
      this.journey.paceKey = ev.target.value;
      this.journey.totalSteps = Math.max(this.journey.dayNum || 1, Math.ceil(this.journey.totalKm / effectiveDailyKm(this.journey)));
      persistTravelJourney(this.journey);
      this.render();
    });
    el.querySelector('select[name="biomeKey"]')?.addEventListener("change", ev => {
      this.journey.biomeKey = ev.target.value;
      persistTravelJourney(this.journey);
    });
    for (const k of ["advanceTime", "consumeRations", "rollWeatherEachDay"]) {
      el.querySelector(`input[name="${k}"]`)?.addEventListener("change", ev => {
        this.journey[k] = !!ev.target.checked;
        persistTravelJourney(this.journey);
      });
    }
  }

  static async #onStepDay() {
    if (this.#busy) return;
    if (this.journey.remainingKm <= 0) {
      ui.notifications.info(`Отряд уже прибыл в «${this.journey.destTitle}»!`);
      return;
    }
    this.#busy = true;
    try {
      await executeTravelDay(this.journey);
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onFinishRoute() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      let guard = 0;
      while (this.journey.remainingKm > 0 && guard < 30) {
        guard++;
        const ev = await executeTravelDay(this.journey);
        if (ev?.hasEncounter) {
          ui.notifications.warn(`День ${ev.dayNum}: дорожная встреча — переход приостановлен!`);
          break;
        }
      }
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onOpenAmbush() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      await openBiomeAmbushScene({
        biomeKey: this.journey.biomeKey,
        realmName: this.journey.destTitle,
        pullParty: true,
        openBuilder: true
      });
    } finally {
      this.#busy = false;
    }
  }

  static async #onOpenBiomeCfg() {
    await openBiomeSceneConfigDialog();
  }

  static async #onForageRoad() {
    await openMapForageDialog({
      lng: this.journey.lng,
      lat: this.journey.lat,
      biomeKey: CONTINENT_BIOMES[this.journey.biomeKey] ? this.journey.biomeKey : "forest",
      realmName: this.journey.destTitle
    });
  }

  static async #onHuntRoad() {
    await openMapHuntDialog({
      lng: this.journey.lng,
      lat: this.journey.lat,
      biomeKey: CONTINENT_BIOMES[this.journey.biomeKey] ? this.journey.biomeKey : "forest",
      realmName: this.journey.destTitle
    });
  }

  static async #onCampNight() {
    const { openPartyCamp } = await import("../combat/camp.mjs");
    await openPartyCamp({ mode: "night", biomeKey: this.journey.biomeKey });
  }

  static async #onOpenTransport() {
    const { PartyTransportApp } = await import("./party-transport-app.mjs");
    PartyTransportApp.open();
  }

  static async #onPostLog() {
    if (this.#busy) return;
    const st = this.journey;
    if (!st.log.length) return ui.notifications.info("Журнал перехода ещё пуст.");
    this.#busy = true;
    try {
      const rows = [...st.log].reverse().map(e =>
        `<li><b>День ${e.dayNum} (${esc(e.dateLabel)}, ${esc(e.weather)}):</b> +${e.stepKm} км · ${esc(e.eventText)}</li>`
      ).join("");
      await postCard(
        null,
        `Поход: ${st.startTitle} → ${st.destTitle}`,
        `<ul class="vd-dt-report">${rows}</ul>`,
        {
          subtitle: `Пройдено ${Math.round(st.coveredKm)} / ${st.totalKm} км · ${st.dayNum} ${plural(st.dayNum, "день", "дня", "дней")}`,
          icon: "fa-solid fa-route",
          speaker: { alias: "Походный журнал" }
        }
      );
    } finally {
      this.#busy = false;
    }
  }
}
