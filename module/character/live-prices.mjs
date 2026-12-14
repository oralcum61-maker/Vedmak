// «Живые цены Континента» (PLAN 4.362 + PLAN 4.368):
// Прозрачный расчёт ценовых поправок умной лавки и досье поселений карты в зависимости от:
//  1. Состояния привязанного поселения (`settlement` — война, осада, голод, кризис или процветание);
//  2. Динамических зон фронта, осады, блокады, оккупации и очагов карты `vedmak-map` (`getWarState`);
//  3. Региональной специфики Континента (Махакам — сталь, Туссент — алхимия, Скеллиге — флот, Дол Блатанна — травы);
//  4. Активных праздников и ярмарок календаря «Ведьмака» (Беллетейн, Ламмас, Мидаэте, Саовине и др.).
// Объединяется с личной репутацией у фракции, личным розыском и торгом за визит.

import { worldSetting, normName } from "../util.mjs";
import { REGIONS } from "../config/character.mjs";
import { townAlerts } from "../settlement/alerts.mjs";
import { CONTENT_LEVEL } from "../config/settlement-core.mjs";
import { socialRegionForRealm } from "../map/continent-geo.mjs";
import { dateOf, holidaysOn } from "../calendar/calendar.mjs";

export const LIVE_PRICE_REALMS = {
  "":            "Авто (текущая территория)",
  north:         "Северные королевства",
  mahakam:       "Махакам (кузницы краснолюдов)",
  toussaint:     "Туссент (виноградники и алхимия)",
  nilfgaard:     "Нильфгаард (имперские тракты)",
  skellige:      "Острова Скеллиге (морской ввоз)",
  dolBlathanna:  "Дол Блатанна (травы Старших)",
  frontline:     "Прифронтовая полоса (военный дефицит)"
};

const WAR_TIER_DEFAULTS = {
  besieged:  { pricePct: 30, buybackPct: 15, label: "Осада" },
  blockade:  { pricePct: 25, buybackPct: 10, label: "Блокада / эмбарго" },
  frontline: { pricePct: 20, buybackPct: 10, label: "Прифронтовая полоса" },
  occupied:  { pricePct: 15, buybackPct: 5,  label: "Оккупация" },
  raids:     { pricePct: 15, buybackPct: 5,  label: "Набеги / партизаны" },
  patrol:    { pricePct: 10, buybackPct: 0,  label: "Военные заставы" }
};

const CANON_FRONTLINE_REALMS = new Set([
  "temeria", "velen", "aedirn", "lyria", "sodden", "brugge", "cintra", "verden", "angren", "redania_east"
]);

function roundToFive(n) {
  return Math.round(n / 5) * 5;
}

function classifyItemKind(item) {
  if (!item) return "general";
  if (item.type === "weapon" || item.type === "armor") return "martial";
  if (item.type === "alchemical") return "alchemy";
  if (item.type === "component") return "component";
  const cat = String(item.system?.category ?? "").toLowerCase();
  const nm = normName(item.name);
  if (cat === "food" || cat === "drink" || /паек|паёк|хлеб|мясо|вино|пиво|провиз|сыр|еда/.test(nm)) return "food";
  if (cat === "vehicle" || /лодк|корабл|драккар|парус|якор|весл|канат/.test(nm)) return "naval";
  return "general";
}

function unpackMapSlice(raw, fallback) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object") {
    if (raw.continent !== undefined) return raw.continent;
    const vals = Object.values(raw);
    if (vals.length) return vals[0];
  }
  return fallback;
}

/**
 * Получить военное положение точки/державы с карты `vedmak-map`.
 * Приоритет: лёгкий синхронный API `game.vedmakMap.getWarState(...)`, с безопасным резервным чтением настроек.
 */
function resolveMapWarState({ realmId = "", placeName = "", lng = NaN, lat = NaN } = {}) {
  const rawRealm = String(realmId ?? "").trim();
  const lowRealm = rawRealm.toLowerCase();
  const cleanPlace = String(placeName ?? "").trim();

  if (lowRealm === "frontline") {
    return {
      active: true,
      status: "frontline",
      intensity: 2,
      controller: "contested",
      priceDeltaPct: 20,
      buybackDeltaPct: 10,
      label: "Прифронтовая полоса"
    };
  }

  try {
    const mapApi = game.vedmakMap;
    if (typeof mapApi?.getWarState === "function") {
      const ws = mapApi.getWarState({ realmId: rawRealm, placeName: cleanPlace, lng, lat });
      // Если клиентские viewPrefs (bordersMode/showFrontline) подавили канонический фронт в getWarState,
      // не принимаем ложный статус "peace" — продолжаем к авторитетным мировым настройкам карты ниже.
      if (ws && typeof ws === "object" && (ws.active || !lowRealm || !CANON_FRONTLINE_REALMS.has(lowRealm))) {
        return ws;
      }
    }

    const mapMod = game.modules?.get("vedmak-map");
    if (!mapMod?.active) return null;

    const pNorm = normName(cleanPlace);
    const rNorm = normName(rawRealm);

    // 1. Срез `warZones` (явные зоны фронта/осады/блокады/оккупации)
    const wzList = unpackMapSlice(game.settings?.get?.("vedmak-map", "warZones"), []);
    if (Array.isArray(wzList) && wzList.length) {
      const matched = wzList.filter(z => {
        if (!z || z.deleted) return false;
        if (!game.user?.isGM && z.gmOnly) return false;
        if (lowRealm && String(z.realmId ?? "").toLowerCase() === lowRealm) return true;
        if (pNorm.length >= 3 && (normName(z.name).includes(pNorm) || normName(z.desc).includes(pNorm))) return true;
        return false;
      });
      if (matched.length) {
        const top = matched[0];
        const tier = WAR_TIER_DEFAULTS[top.kind] ?? WAR_TIER_DEFAULTS.frontline;
        const intensity = Math.max(1, Math.min(3, Number(top.intensity) || 2));
        const hasCustom = top.priceModPct !== null && top.priceModPct !== undefined && top.priceModPct !== "" && Number.isFinite(Number(top.priceModPct));
        const priceDeltaPct = hasCustom ? Math.round(Number(top.priceModPct)) : roundToFive(tier.pricePct * (intensity === 3 ? 1.35 : intensity === 1 ? 0.75 : 1));
        return {
          active: true,
          status: top.kind || "frontline",
          intensity,
          controller: top.controller || "contested",
          priceDeltaPct,
          buybackDeltaPct: tier.buybackPct,
          label: `${tier.label} · ${top.name || rawRealm}`
        };
      }
    }

    // 2. Срез `hazards` (очаги категории "war")
    const hazList = unpackMapSlice(game.settings?.get?.("vedmak-map", "hazards"), []);
    if (Array.isArray(hazList) && hazList.length) {
      const hitHz = hazList.find(h => {
        if (!h || h.category !== "war" || h.deleted) return false;
        if (!game.user?.isGM && h.gmOnly) return false;
        const hay = `${normName(h.name)} ${normName(h.desc)}`;
        return (pNorm.length >= 3 && hay.includes(pNorm)) || (rNorm.length >= 3 && hay.includes(rNorm));
      });
      if (hitHz) {
        return {
          active: true,
          status: "raids",
          intensity: Number(hitHz.skulls) >= 4 ? 3 : 2,
          controller: "contested",
          priceDeltaPct: Number(hitHz.skulls) >= 4 ? 20 : 15,
          buybackDeltaPct: 5,
          label: `Зона боёв · ${hitHz.name}`
        };
      }
    }

    // 3. Правки политических границ (`realmsOverrides`) — только авторитетные мировые настройки карты
    // (клиентские `viewPrefs` вроде `bordersMode`/`showFrontline` никогда не влияют на цены лавок).
    const overrides = unpackMapSlice(game.settings?.get?.("vedmak-map", "realmsOverrides"), {}) || {};
    const ov = overrides[lowRealm] ?? overrides[rawRealm] ?? null;
    if (ov && !ov.deleted && (game.user?.isGM || !ov.gmOnly)) {
      if (ov.bloc === "contested") {
        return { active: true, status: "frontline", intensity: 2, controller: "contested", priceDeltaPct: 20, buybackDeltaPct: 10, label: `Спорная зона (${ov.ru || rawRealm})` };
      }
      if (ov.bloc === "occupied") {
        return { active: true, status: "occupied", intensity: 1, controller: "south", priceDeltaPct: 15, buybackDeltaPct: 5, label: `Оккупация (${ov.ru || rawRealm})` };
      }
      if (ov.bloc && ["north", "neutral", "nilfgaard", "vassal", "east", "ofir"].includes(ov.bloc)) {
        return { active: false, status: "peace", intensity: 0, controller: "neutral", priceDeltaPct: 0, buybackDeltaPct: 0, label: "" };
      }
    }

    if (lowRealm && CANON_FRONTLINE_REALMS.has(lowRealm)) {
      return {
        active: true,
        status: "frontline",
        intensity: 2,
        controller: "contested",
        priceDeltaPct: 20,
        buybackDeltaPct: 10,
        label: "Прифронтовая полоса (1272)"
      };
    }
  } catch {
    return null;
  }
  return null;
}

function getActiveCalendarFestival() {
  try {
    const d = dateOf();
    const list = holidaysOn(d.year, d.month, d.day);
    return Array.isArray(list) && list.length ? list[0] : null;
  } catch {
    return null;
  }
}

function applyWarPriceModifier({ warState, item, itemKind, chips }) {
  if (!warState?.active) return { markupDelta: 0, buybackDelta: 0 };
  const status = String(warState.status || "frontline");
  const tier = WAR_TIER_DEFAULTS[status] ?? WAR_TIER_DEFAULTS.frontline;
  const basePct = Number.isFinite(Number(warState.priceDeltaPct)) && Number(warState.priceDeltaPct) !== 0
    ? Math.round(Number(warState.priceDeltaPct))
    : tier.pricePct;

  let pct = basePct;
  if (item) {
    if (status === "besieged" || status === "frontline") {
      pct = ["martial", "food", "alchemy"].includes(itemKind) ? basePct : roundToFive(basePct * 0.5);
    } else if (status === "blockade") {
      pct = ["alchemy", "component", "naval", "general"].includes(itemKind) ? basePct : roundToFive(basePct * 0.75);
    } else {
      pct = ["martial", "food"].includes(itemKind) ? basePct : roundToFive(basePct * 0.65);
    }
  }
  const buybackDelta = Number.isFinite(Number(warState.buybackDeltaPct))
    ? Math.round(Number(warState.buybackDeltaPct))
    : tier.buybackPct;

  if (pct !== 0 || buybackDelta !== 0) {
    chips.push({
      label: warState.label || tier.label,
      pct,
      tone: pct >= 20 ? "danger" : (pct > 0 ? "warn" : "ok")
    });
  }
  return { markupDelta: pct, buybackDelta };
}

function applyFestivalPriceModifier({ festival, item, itemKind, chips }) {
  if (!festival) return { markupDelta: 0, buybackDelta: 0 };
  const fid = String(festival.id ?? "").toLowerCase();
  const fname = String(festival.name ?? "Праздник").trim();

  if (fid === "saovine") {
    if (!item || ["alchemy", "component"].includes(itemKind)) {
      chips.push({ label: `${fname} (спрос на алхимию)`, pct: 10, tone: "warn" });
      return { markupDelta: 10, buybackDelta: 0 };
    }
    return { markupDelta: 0, buybackDelta: 0 };
  }
  if (fid === "midaete") {
    if (!item || ["component", "alchemy"].includes(itemKind)) {
      const pct = item ? -10 : -5;
      chips.push({ label: `${fname} (сбор трав)`, pct, tone: "ok" });
      return { markupDelta: pct, buybackDelta: 0 };
    }
    return { markupDelta: 0, buybackDelta: 0 };
  }
  if (["lammas", "belleteyn", "velen", "midinvaerne"].includes(fid) || festival.custom) {
    if (!item || ["general", "food"].includes(itemKind)) {
      chips.push({ label: `Ярмарка: ${fname}`, pct: -5, tone: "ok" });
      return { markupDelta: -5, buybackDelta: 0 };
    }
  }
  return { markupDelta: 0, buybackDelta: 0 };
}

function evaluateMarketModifiers({
  sett = null,
  rawRealm = "",
  placeName = "",
  lng = NaN,
  lat = NaN,
  item = null
} = {}) {
  const chips = [];
  let markupDelta = 0;
  let buybackDelta = 0;
  const itemKind = classifyItemKind(item);

  // 1. Привязанное поселение (`settlement`): реальные поля SettlementData (`siege.units`, `forecast.shortages`, `summary`, `approval`) + `townAlerts`
  if (sett?.type === "settlement") {
    const alerts = (townAlerts(sett) ?? []).map(a => String(typeof a === "string" ? a : (a?.title ?? a?.text ?? "")));
    const sys = sett.system ?? {};
    const sum = sys.summary ?? {};
    const shortages = sys.forecast?.shortages ?? [];
    const hasSiegeOrWar = (sys.siege?.units?.length ?? 0) > 0
      || alerts.some(a => /осад|войн|штурм|блокад/i.test(a));
    const hasFamine = shortages.some(s => /еда|food|провиз|зерн/i.test(String(s.resource ?? "")))
      || alerts.some(a => /не хватит.*(еда|провиз|зерн)|голод/i.test(a));
    const hasUnrest = (Number(sum.revolt) || 0) >= 20
      || alerts.some(a => /бунт|не хватит/i.test(a));

    if (hasSiegeOrWar) {
      const pct = (!item || ["martial", "food", "alchemy"].includes(itemKind)) ? 25 : 15;
      markupDelta += pct;
      buybackDelta += 10;
      chips.push({ label: `Осада / война (${sett.name})`, pct, tone: "danger" });
    } else if (hasFamine) {
      const pct = (!item || itemKind === "food") ? 30 : 10;
      markupDelta += pct;
      chips.push({ label: `Дефицит провианта (${sett.name})`, pct, tone: "warn" });
    } else if (hasUnrest) {
      markupDelta += 15;
      chips.push({ label: `Нестабильность (${sett.name})`, pct: 15, tone: "warn" });
    } else {
      const appr = Number(sys.approval) || 0;
      const trade = Number(sum.trade) || 0;
      if (appr >= CONTENT_LEVEL || trade >= 5) {
        markupDelta -= 10;
        buybackDelta += 5;
        chips.push({ label: `Процветание (${sett.name})`, pct: -10, tone: "ok" });
      }
    }
  }

  // 2. Военное положение с карты (`vedmak-map`) и региональная специфика Континента
  const effRegion = rawRealm || worldSetting("region", "north") || "north";
  const socialReg = LIVE_PRICE_REALMS[effRegion] ? effRegion : (socialRegionForRealm(effRegion) || effRegion);
  const warState = resolveMapWarState({ realmId: rawRealm || effRegion, placeName, lng, lat });

  if (warState?.active) {
    const wMod = applyWarPriceModifier({ warState, item, itemKind, chips });
    markupDelta += wMod.markupDelta;
    buybackDelta += wMod.buybackDelta;
  } else if (socialReg === "mahakam") {
    if (!item || itemKind === "martial") {
      markupDelta -= 10;
      chips.push({ label: "Махакам (сталь и латы)", pct: -10, tone: "ok" });
    }
  } else if (socialReg === "toussaint") {
    if (!item || ["alchemy", "food"].includes(itemKind)) {
      markupDelta -= 10;
      chips.push({ label: "Туссент (вина и алхимия)", pct: -10, tone: "ok" });
    }
  } else if (socialReg === "skellige") {
    if (item && itemKind === "naval") {
      markupDelta -= 10;
      chips.push({ label: "Скеллиге (снасти)", pct: -10, tone: "ok" });
    } else if (!item || itemKind === "alchemy") {
      markupDelta += 10;
      chips.push({ label: "Скеллиге (морской ввоз)", pct: 10, tone: "warn" });
    }
  } else if (socialReg === "dolBlathanna") {
    if (!item || itemKind === "component") {
      markupDelta -= 10;
      chips.push({ label: "Дол Блатанна (травы)", pct: -10, tone: "ok" });
    }
  } else if (socialReg === "nilfgaard") {
    markupDelta -= 5;
    chips.push({ label: "Имперские тракты", pct: -5, tone: "ok" });
  }

  // 3. Активные праздники и ярмарки календаря Континента
  const festival = getActiveCalendarFestival();
  if (festival) {
    const fMod = applyFestivalPriceModifier({ festival, item, itemKind, chips });
    markupDelta += fMod.markupDelta;
    buybackDelta += fMod.buybackDelta;
  }

  // Если живые цены включены, но поправок нет — всё равно показываем понятный бейдж
  if (!chips.length) {
    const rLbl = LIVE_PRICE_REALMS[effRegion] ?? REGIONS[socialReg]?.label ?? "Континент";
    chips.push({ label: `Рынок спокоен (${rLbl.split("(")[0].trim()})`, pct: 0, tone: "muted" });
  }

  return { markupDelta, buybackDelta, chips, warState, festival };
}

/**
 * Рассчитать живые модификаторы цены для лавки (и опционально конкретного товара).
 * @returns {{ enabled: boolean, markupDelta: number, buybackDelta: number, chips: Array<{label: string, pct: number, tone: string}> }}
 */
export function computeLivePriceModifiers(storage, item = null) {
  if (!storage || storage.system?.kind !== "shop" || !storage.system?.livePrices) {
    return { enabled: false, markupDelta: 0, buybackDelta: 0, chips: [] };
  }
  const settId = String(storage.system.settlementId ?? "").trim();
  const sett = settId ? game.actors?.get(settId) : null;
  const rawRealm = String(storage.system.mapRealmId ?? "").trim();
  const placeName = String(storage.flags?.vedmak?.mapPlaceName || storage.flags?.vedmak?.mapPlace || "").trim();
  const res = evaluateMarketModifiers({ sett, rawRealm, placeName, item });
  return {
    enabled: true,
    markupDelta: res.markupDelta,
    buybackDelta: res.buybackDelta,
    chips: res.chips
  };
}

/**
 * Предпросмотр состояния рынка для карточки поселения на карте `vedmak-map` (PLAN 4.368).
 * Возвращает чипы поправок, итоговые множители цен и выкупа, военную сводку и активный праздник.
 */
export function previewPlaceMarket({
  placeName = "",
  realmId = "",
  tier = 3,
  settlementActor = null,
  lng = NaN,
  lat = NaN
} = {}) {
  const cleanName = String(placeName ?? "").trim();
  let sett = settlementActor?.type === "settlement" ? settlementActor : null;
  if (!sett && cleanName) {
    const norm = normName(cleanName);
    sett = game.actors?.find?.(a => a.type === "settlement" && normName(a.name) === norm) ?? null;
  }
  const res = evaluateMarketModifiers({
    sett,
    rawRealm: String(realmId ?? "").trim(),
    placeName: cleanName,
    lng,
    lat,
    item: null
  });
  const buyPct = Math.max(50, Math.min(250, 100 + res.markupDelta));
  const sellPct = Math.max(20, Math.min(90, 50 + res.buybackDelta));
  return {
    chips: res.chips,
    buyMult: Number((buyPct / 100).toFixed(2)),
    sellMult: Number((sellPct / 100).toFixed(2)),
    buyPct,
    sellPct,
    markupDelta: res.markupDelta,
    buybackDelta: res.buybackDelta,
    warState: res.warState,
    festival: res.festival,
    tier
  };
}
