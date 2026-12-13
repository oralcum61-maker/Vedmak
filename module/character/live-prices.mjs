// «Живые цены Континента» (PLAN 4.362):
// Прозрачный расчёт ценовых поправок умной лавки в зависимости от:
//  1. Состояния привязанного поселения (`settlement` — война, осада, голод, кризис или процветание);
//  2. Близости державы к активной линии фронта / угрозам карты `vedmak-map`;
//  3. Региональной специфики Континента (Махакам — сталь, Туссент — алхимия, Скеллиге — флот, Дол Блатанна — травы);
// Объединяется с личной репутацией у фракции, личным розыском и торгом за визит.

import { worldSetting, normName } from "../util.mjs";
import { REGIONS } from "../config/character.mjs";
import { townAlerts } from "../settlement/alerts.mjs";
import { CONTENT_LEVEL } from "../config/settlement-core.mjs";
import { socialRegionForRealm } from "../map/continent-geo.mjs";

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

function isFrontlineRealmOnMap(realmId) {
  if (!realmId) return false;
  if (realmId === "frontline") return true;
  try {
    const mapMod = game.modules?.get("vedmak-map");
    if (!mapMod?.active) return false;
    const low = String(realmId).toLowerCase();
    // 1. Проверяем реальный срез `hazards` в vedmak-map (очаги категории "war")
    const hazSlice = game.settings?.get?.("vedmak-map", "hazards");
    const hazList = Array.isArray(hazSlice) ? hazSlice : (Array.isArray(hazSlice?.continent) ? hazSlice.continent : []);
    if (hazList.some(h => h?.category === "war" && !h?.resolved && normName(h?.realm || h?.name || "").includes(low))) {
      return true;
    }
    // 2. Прифронтовые державы Третьей Северной войны (проверяем флаг фронта в viewPrefs или по умолчанию активен)
    const prefs = game.settings?.get?.("vedmak-map", "viewPrefs");
    if (prefs && prefs.warFront === false) return false;
    return ["temeria", "velen", "aedirn", "lyria", "sodden", "brugge", "cintra", "redania_east"].includes(low);
  } catch {
    return false;
  }
}

/**
 * Рассчитать живые модификаторы цены для лавки (и опционально конкретного товара).
 * @returns {{ enabled: boolean, markupDelta: number, buybackDelta: number, chips: Array<{label: string, pct: number, tone: string}> }}
 */
export function computeLivePriceModifiers(storage, item = null) {
  if (!storage || storage.system?.kind !== "shop" || !storage.system?.livePrices) {
    return { enabled: false, markupDelta: 0, buybackDelta: 0, chips: [] };
  }

  const chips = [];
  let markupDelta = 0;
  let buybackDelta = 0;
  const itemKind = classifyItemKind(item);

  // 1. Привязанное поселение (`settlement`): реальные поля SettlementData (`siege.units`, `forecast.shortages`, `summary`, `approval`) + `townAlerts` (`string[]`)
  const settId = String(storage.system.settlementId ?? "").trim();
  const sett = settId ? game.actors?.get(settId) : null;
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

  // 2. Регион / держава карты (или текущая территория мира)
  const rawRealm = String(storage.system.mapRealmId ?? "").trim();
  const effRegion = rawRealm || worldSetting("region", "north") || "north";
  const socialReg = LIVE_PRICE_REALMS[effRegion] ? effRegion : (socialRegionForRealm(effRegion) || effRegion);

  if (effRegion === "frontline" || isFrontlineRealmOnMap(rawRealm)) {
    const pct = (!item || ["martial", "food", "alchemy"].includes(itemKind)) ? 20 : 10;
    markupDelta += pct;
    chips.push({ label: "Прифронтовая полоса", pct, tone: "danger" });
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
  } else if (socialReg === "nilfgaard" && !item) {
    markupDelta -= 5;
    chips.push({ label: "Имперские тракты", pct: -5, tone: "ok" });
  }

  // Если живые цены включены, но поправок нет — всё равно показываем понятный бейдж
  if (!chips.length) {
    const rLbl = LIVE_PRICE_REALMS[effRegion] ?? REGIONS[socialReg]?.label ?? "Континент";
    chips.push({ label: `Рынок спокоен (${rLbl.split("(")[0].trim()})`, pct: 0, tone: "muted" });
  }

  return { enabled: true, markupDelta, buybackDelta, chips };
}
