// Лёгкий географический справочник Континента (синхронизирован с vedmak-map 1.7.1):
// чистые синхронные функции биомов и территорий соцстатуса без тяжёлых диалогов и сокетов continent-bridge.mjs.

import { worldSetting } from "../util.mjs";
import { REGIONS } from "../config/character.mjs";

/** Соответствие id держав и провинций карты Континента пяти территориям социального статуса корника (стр. 21). */
export const REALM_TO_SOCIAL_REGION = {
  // Земли Старших Народов и Островов
  skellige:      "skellige",
  dol_blathanna: "dolBlathanna",
  mahakam:       "mahakam",
  // Империя Нильфгаард и её провинции / вассалы
  nilfgaard:     "nilfgaard",
  vicovaro:      "nilfgaard",
  nazair:        "nilfgaard",
  metinna:       "nilfgaard",
  ebbing:        "nilfgaard",
  gemmera:       "nilfgaard",
  etolia:        "nilfgaard",
  geso:          "nilfgaard",
  maecht:        "nilfgaard",
  mag_turga:     "nilfgaard",
  salm:          "nilfgaard",
  attre:         "nilfgaard",
  toussaint:     "nilfgaard",
  rowan:         "nilfgaard",
  yurga:         "nilfgaard",
  // Королевства Севера и вольные земли
  temeria:       "north",
  velen:         "north",
  redania:       "north",
  kaedwen:       "north",
  aedirn:        "north",
  lyria:         "north",
  angren:        "north",
  kovir:         "north",
  cintra:        "north",
  verden:        "north",
  cidaris:       "north",
  novigrad:      "north",
  hengfors:      "north",
  sodden:        "north",
  brugge:        "north",
  kerack:        "north",
  redania_east:  "north",
  brokilon:      "north"
};

/**
 * Биомы Континента (синхронизированы с vedmak-map 1.7.1):
 *  - `match` — фильтр по полю `system.forage.where` компонентов при собирательстве;
 *  - `monsterHints` — ключевые слова и классы чудовищ для подбора случайных встреч по местности.
 */
export const CONTINENT_BIOMES = {
  brokilon: {
    label: "Древняя пуща (Брокилон)",
    match: /лес|пущ|рощ|дер|мх|куст|трав|повсюду/i,
    monsterClasses: ["relict", "beast", "hybrid", "insectoid"],
    monsterHints: /леш|древ|волк|медве|эндриаг|арахноморф|спригган|археспор|сильван|бес|чорт|вепрь/i
  },
  mountains: {
    label: "Горы, перевалы и пещеры",
    match: /гор|пещер|подзем|скал|руд|шахт|склон|повсюду/i,
    monsterClasses: ["draconid", "ogroid", "hybrid", "elementa", "beast"],
    monsterHints: /тролл|гарпи|виверн|грифон|василиск|циклоп|велик|голем|гаргул|дракон|медве|некер|мантикор|эрини/i
  },
  swamp: {
    label: "Болота, топи и речные заводи",
    match: /болот|топ|рек|берег|вод|влажн|пещер|повсюду/i,
    monsterClasses: ["necrophage", "insectoid", "relict", "specter"],
    monsterHints: /утоп|водн|болот|туман|баб|кикимор|гнилец|гул|альгул|призрак|полуноч|бес|яга|пиявк/i
  },
  coast: {
    label: "Морское побережье и острова",
    match: /мор|океан|побереж|берег|пляж|остров|рек|повсюду/i,
    monsterClasses: ["hybrid", "necrophage", "specter", "beast"],
    monsterHints: /сирен|эхидн|утоп|водн|кракен|призрак|моряк|пират|медве|берсерк|гарпи|эрини/i
  },
  desert: {
    label: "Пустыня Корат и выжженные пустоши",
    match: /пустын|сух|равнин|степ|скал|повсюду/i,
    monsterClasses: ["draconid", "insectoid", "elementa", "hybrid", "specter"],
    monsterHints: /мантикор|скорпион|виверн|василиск|ифрит|джинн|песчан|арахн|сколопендр|баргест|призрак/i
  },
  toussaint: {
    label: "Холмы, виноградники и рощи (Туссент)",
    match: /сад|луг|холм|лес|пол|дорог|равнин|повсюду/i,
    monsterClasses: ["vampire", "insectoid", "relict", "cursed", "hybrid"],
    monsterHints: /вампир|брукс|альп|гаркаин|фледер|катакан|экимм|сколопендр|археспор|шарлей|вихт|баргест|грифон/i
  },
  jungle: {
    label: "Зерриканские каньоны, саванны и джунгли",
    match: /лес|пущ|пустын|сух|скал|трав|куст|повсюду/i,
    monsterClasses: ["draconid", "insectoid", "hybrid", "beast"],
    monsterHints: /дракон|виверн|мантикор|василиск|кокатрикс|сколопендр|арахноморф|пантер|ящер|ослизг/i
  },
  steppe: {
    label: "Степи и предгорья Хакланда",
    match: /степ|равнин|пол|холм|сух|дорог|скал|повсюду/i,
    monsterClasses: ["beast", "hybrid", "necrophage", "draconid"],
    monsterHints: /волк|варг|грифон|мантикор|гул|альгул|полуден|баргест|разбой|налёт|виверн/i
  },
  taiga: {
    label: "Северная тайга и заснеженные кряжи",
    match: /лес|гор|скал|мх|пещер|склон|повсюду/i,
    monsterClasses: ["beast", "ogroid", "relict", "cursed", "specter"],
    monsterHints: /волк|медве|леш|вендиг|оборотен|тролл|велик|ледян|бес|чорт|призрак|некер/i
  },
  forest: {
    label: "Леса, луга и перелески",
    match: /лес|пол|луг|холм|равнин|дорог|сад|повсюду/i,
    monsterClasses: ["necrophage", "beast", "relict", "cursed", "insectoid"],
    monsterHints: /волк|некер|гул|альгул|эндриаг|полуден|призрак|леш|оборотен|грифон|разбой|бандит|баргест/i
  }
};

/** Человекочитаемые названия экзотических/пограничных регионов за пределами таблицы соцстатуса. */
export const EXOTIC_REALM_LABELS = {
  korath:     "Пустыня Корат",
  zerrikania: "Зеррикания",
  haakland:   "Предгорья Хакланда",
  ofir:       "Королевства Офира",
  hannu:      "Острова Ханну"
};

/** Определить территорию социального статуса по объекту или id державы карты Континента. */
export function socialRegionForRealm(realmOrId) {
  if (!realmOrId) return null;
  const id = String(typeof realmOrId === "string" ? realmOrId : (realmOrId.id || "")).toLowerCase();
  if (REALM_TO_SOCIAL_REGION[id]) return REALM_TO_SOCIAL_REGION[id];
  const bloc = String(typeof realmOrId === "object" ? (realmOrId.bloc || "") : "").toLowerCase();
  if (bloc === "nilfgaard") return "nilfgaard";
  if (bloc === "skellige") return "skellige";
  if (bloc === "north") return "north";
  const ru = String(typeof realmOrId === "object" ? (realmOrId.ru || "") : realmOrId).toLowerCase();
  if (/скеллиг/.test(ru)) return "skellige";
  if (/доль?\s+блатан/.test(ru)) return "dolBlathanna";
  if (/махакам/.test(ru)) return "mahakam";
  if (/нильфгаард|назаир|виковар|метинн|эббинг|геммер|этоли|гесо|мехт|маэхт|сальм|аттре|рован|туссент/.test(ru)) return "nilfgaard";
  if (/темери|велен|редани|каэдвен|аэдирн|лири|риви|ковир|повисс|цинтр|верден|цидарис|новиград|хенгфорс|содден|бругге|керак|брокилон|ангрен/.test(ru)) return "north";
  return null;
}

/**
 * Определить природный биом по координатам и державе карты Континента (синхронизировано с vedmak-map 1.7.1).
 * При загруженном Rust-WASM DEM (`game.vedmakMap.elevation`) дополнительно учитывает реальную высоту и море.
 */
export function detectContinentBiome(lng = 0, lat = 0, realmId = "") {
  const id = String(realmId || "").toLowerCase().trim();
  const x = Number(lng) || 0;
  const y = Number(lat) || 0;

  if (id === "brokilon") return "brokilon";
  if (id === "skellige" || id === "hannu") return "coast";
  if (id === "mahakam") return "mountains";
  if (id === "korath") return "desert";
  if (id === "zerrikania") return "jungle";
  if (id === "haakland") return "steppe";
  if (id === "toussaint") return "toussaint";
  if (id === "velen" || id === "angren") return "swamp";

  let elev = null;
  try {
    const api = game.vedmakMap?.elevation;
    if (api?.isReady?.()) elev = api.sample(x, y);
  } catch { /* ignore */ }

  if (id === "ofir") {
    if (elev && elev.classCode >= 5) return "mountains";
    return (y <= -17.5 || x <= -3.5 || (elev && elev.classCode <= 1)) ? "coast" : "desert";
  }
  if (id === "kovir" || id === "hengfors") {
    if (elev && elev.classCode <= 1) return "coast";
    if (elev && elev.classCode >= 5) return "mountains";
    return x <= -8.2 ? "coast" : "taiga";
  }

  const inSkellige = x <= -6.8 && y >= 1.4 && y <= 4.4;
  if (inSkellige) return "coast";
  if (elev) {
    if (elev.classCode <= 1) return "coast";
    if (elev.classCode >= 5 && !(x >= 5.2 && x <= 14.5 && y >= -14.4 && y <= 1.2)) return "mountains";
  }

  if (x >= -5.2 && x <= -3.3 && y >= 4.9 && y <= 6.9) return "brokilon";
  if (x <= -6.8 && y >= 1.4 && y <= 4.4) return "coast";
  if (y <= -14.4) return (x <= -2.0 || y <= -18.0) ? "coast" : "desert";
  if ((x >= 11.0 && y >= -6.5 && y <= 6.8) || (x >= 13.8 && y >= -14.4 && y <= 6.8)) return "jungle";
  if (x >= 5.0 && x <= 13.8 && y >= -14.4 && y <= 1.4) return "desert";
  if (x >= 7.2 && y >= 2.4) return "steppe";
  if (x >= 1.6 && x <= 5.0 && y >= 0.2 && y <= 3.1) return "toussaint";
  if ((x >= -5.6 && x <= -3.2 && y >= 7.8 && y <= 9.7) || (x >= 0.8 && x <= 4.8 && y >= 2.8 && y <= 5.8)) return "swamp";
  if ((x >= -0.3 && x <= 1.3 && y >= 6.5 && y <= 9.7) || y >= 15.6 || (x >= 5.2 && x <= 7.6 && y >= 1.5 && y <= 14.2)) return "mountains";
  if (y >= 12.2) return x <= -8.2 ? "coast" : "taiga";
  if (x <= -6.8) return "coast";
  return "forest";
}

/**
 * Определить текущий биом и регион отряда: сперва по фишке отряда на `vedmak-map`,
 * иначе по текущей территории социального статуса (`settings.region`).
 */
export function detectCurrentPartyBiome() {
  const pos = game.vedmakMap?.getPartyPosition?.() ?? null;
  if (pos && Number.isFinite(pos.lng) && Number.isFinite(pos.lat)) {
    const realmId = pos.realm?.id ?? pos.realmId ?? "";
    const realmName = pos.realm?.ru ?? EXOTIC_REALM_LABELS[realmId] ?? "";
    const biomeKey = detectContinentBiome(pos.lng, pos.lat, realmId);
    let elevation = null;
    try {
      const api = game.vedmakMap?.elevation;
      if (api?.isReady?.()) elevation = api.sample(pos.lng, pos.lat);
    } catch { /* ignore */ }
    return {
      biomeKey,
      biome: CONTINENT_BIOMES[biomeKey] ?? CONTINENT_BIOMES.forest,
      realmId,
      realmName,
      lng: pos.lng,
      lat: pos.lat,
      elevation,
      source: "map"
    };
  }
  const region = worldSetting("region", "north");
  const fallbackBiome = {
    skellige: "coast",
    mahakam: "mountains",
    dolBlathanna: "forest",
    nilfgaard: "toussaint",
    north: "forest"
  }[region] ?? "forest";
  return {
    biomeKey: fallbackBiome,
    biome: CONTINENT_BIOMES[fallbackBiome] ?? CONTINENT_BIOMES.forest,
    realmId: region,
    realmName: REGIONS[region]?.label ?? "Континент",
    lng: null,
    lat: null,
    elevation: null,
    source: "region"
  };
}

/** Регионы личного розыска (Дурная слава) — все ключевые юрисдикции Континента и Заморья. */
export const WANTED_REGIONS = [
  { key: "novigrad",      label: "Новиград" },
  { key: "redania",       label: "Редания" },
  { key: "temeria",       label: "Темерия" },
  { key: "velen",         label: "Велен" },
  { key: "nilfgaard",     label: "Нильфгаард" },
  { key: "skellige",      label: "Скеллиге" },
  { key: "toussaint",     label: "Туссент" },
  { key: "mahakam",       label: "Махакам" },
  { key: "kaedwen",       label: "Каэдвен" },
  { key: "aedirn",        label: "Аэдирн" },
  { key: "lyria",         label: "Лирия и Ривия" },
  { key: "kovir",         label: "Ковир" },
  { key: "hengfors",      label: "Хенгфорс" },
  { key: "brokilon",      label: "Брокилон" },
  { key: "cintra",        label: "Цинтра" },
  { key: "dol_blathanna", label: "Доль Блатанна" },
  { key: "zerrikania",    label: "Зеррикания" },
  { key: "ofir",          label: "Офир" }
];

/**
 * Свои регионы ведущего (настройка мира customWantedRegions, PLAN 4.303) дописываются в WANTED_REGIONS на месте: так
 * их видят все, кто список уже импортировал (лист, Розыск, карта). Повтор ключа и пустое название пропускаются.
 */
export function applyCustomWantedRegions(list) {
  for (let i = WANTED_REGIONS.length - 1; i >= 0; i--) if (WANTED_REGIONS[i].custom) WANTED_REGIONS.splice(i, 1);
  for (const r of Array.isArray(list) ? list : []) {
    const key = String(r?.key ?? "").trim().toLowerCase(), label = String(r?.label ?? "").trim();
    if (!key || !label || WANTED_REGIONS.some(x => x.key === key)) continue;
    WANTED_REGIONS.push({ key, label, custom: true });
  }
}
const regionLabelOf = key => WANTED_REGIONS.find(r => r.key === key)?.label;

/**
 * Полная таблица соответствия всех 36 канонических держав `vedmak-map` (и устаревших псевдонимов)
 * реальным юрисдикциям личного розыска (ни одна держава не проваливается ошибочно в `novigrad`).
 */
export const REALM_TO_WANTED_REGION = {
  // Свободный Север и независимые земли
  novigrad:      "novigrad",
  redania:       "redania",
  redania_east:  "redania",
  kaedwen:       "kaedwen",
  kovir:         "kovir",
  hengfors:      "hengfors",
  skellige:      "skellige",
  mahakam:       "mahakam",
  brokilon:      "brokilon",
  dol_blathanna: "dol_blathanna",
  dolblathanna:  "dol_blathanna",
  // Темерия, земли Яруги и Восточного Севера
  temeria:       "temeria",
  velen:         "velen",
  cidaris:       "temeria",
  kerack:        "temeria",
  verden:        "temeria",
  brugge:        "temeria",
  sodden:        "temeria",
  aedirn:        "aedirn",
  lyria:         "lyria",
  angren:        "lyria",
  // Империя Нильфгаард, Туссент, Цинтра и имперские провинции
  cintra:        "cintra",
  toussaint:     "toussaint",
  nilfgaard:     "nilfgaard",
  attre:         "nilfgaard",
  nazair:        "nilfgaard",
  metinna:       "nilfgaard",
  geso:          "nilfgaard",
  ebbing:        "nilfgaard",
  maecht:        "nilfgaard",
  salm:          "nilfgaard",
  gemmera:       "nilfgaard",
  etolia:        "nilfgaard",
  vicovaro:      "nilfgaard",
  rowan:         "nilfgaard",
  mag_turga:     "nilfgaard",
  yurga:         "nilfgaard",
  // Восток и Заморье
  zerrikania:    "zerrikania",
  korath:        "zerrikania",
  haakland:      "zerrikania",
  ofir:          "ofir",
  hannu:         "ofir"
};

/** Соотнести державу карты Континента (объект, id или русское название) с ключом юрисдикции розыска. */
export function wantedRegionForRealm(realmOrId) {
  if (!realmOrId) return null;
  const id = String(typeof realmOrId === "string" ? realmOrId : (realmOrId.id ?? realmOrId.realmId ?? "")).trim().toLowerCase();
  if (id && REALM_TO_WANTED_REGION[id]) return REALM_TO_WANTED_REGION[id];
  const ru = String(typeof realmOrId === "object" ? (realmOrId.ru ?? realmOrId.label ?? realmOrId.name ?? "") : realmOrId).trim().toLowerCase();
  if (id || ru) {
    const direct = WANTED_REGIONS.find(r =>
      (id && r.key === id)
      || (ru && (r.key === ru || String(r.label ?? "").trim().toLowerCase() === ru))
    );
    if (direct) return direct.key;
  }
  const bloc = String(typeof realmOrId === "object" ? (realmOrId.bloc ?? "") : "").trim().toLowerCase();
  if (bloc === "nilfgaard") return "nilfgaard";
  if (bloc === "skellige") return "skellige";
  if (bloc === "ofir") return "ofir";
  if (bloc === "east") return "zerrikania";
  if (/новиград/.test(ru)) return "novigrad";
  if (/редани/.test(ru)) return "redania";
  if (/темери|цидарис|керак|верден|бругге|содден/.test(ru)) return "temeria";
  if (/велен/.test(ru)) return "velen";
  if (/скеллиг/.test(ru)) return "skellige";
  if (/туссент/.test(ru)) return "toussaint";
  if (/махакам/.test(ru)) return "mahakam";
  if (/каэдвен/.test(ru)) return "kaedwen";
  if (/аэдирн/.test(ru)) return "aedirn";
  if (/лири|риви|ангрен/.test(ru)) return "lyria";
  if (/ковир|повисс/.test(ru)) return "kovir";
  if (/хенгфорс/.test(ru)) return "hengfors";
  if (/брокилон/.test(ru)) return "brokilon";
  if (/цинтр/.test(ru)) return "cintra";
  if (/доль?\s+блатан/.test(ru)) return "dol_blathanna";
  if (/зеррикани|корат|хакланд/.test(ru)) return "zerrikania";
  if (/офир|ханну/.test(ru)) return "ofir";
  if (/нильфгаард|аттре|назаир|метинн|гесо|эббинг|маэхт|мехт|сальм|геммер|этоли|виковар|рован/.test(ru)) return "nilfgaard";
  return null;
}

/** Человекочитаемое название региона розыска. */
export function wantedRegionLabel(regionKey) {
  const k = String(regionKey ?? "").trim().toLowerCase();
  return regionLabelOf(k) ?? regionLabelOf(REALM_TO_WANTED_REGION[k]) ?? String(regionKey ?? "");
}

/** Соответствие биомов карты Континента шести местностям «Пути охотника» (`HUNT_TERRAINS`). */
export const MAP_BIOME_TO_HUNT_TERRAIN = {
  brokilon:     "forest",
  forest:       "forest",
  north_wild:   "forest",
  taiga:        "forest",
  jungle:       "forest",
  woods:        "forest",
  steppe:       "plains",
  plains:       "plains",
  toussaint:    "plains",
  south_empire: "plains",
  meadow:       "plains",
  hills:        "plains",
  coast:        "water",
  water:        "water",
  river:        "water",
  lake:         "water",
  sea:          "water",
  sea_skellige: "water",
  shore:        "water",
  swamp:        "swamp",
  marsh:        "swamp",
  bog:          "swamp",
  mountains:    "mountains",
  mountain:     "mountains",
  cave:         "mountains",
  caves:        "mountains",
  desert:       "wasteland",
  desert_east:  "wasteland",
  wasteland:    "wasteland",
  ruins:        "wasteland",
  frontline:    "wasteland",
  winter:       "wasteland"
};

/** Преобразовать биом карты (`continent-geo.mjs`) в ключ местности «Пути охотника». */
export function mapBiomeToHuntTerrain(biomeKey = "") {
  const k = String(biomeKey ?? "").trim().toLowerCase();
  if (!k) return "forest";
  if (MAP_BIOME_TO_HUNT_TERRAIN[k]) return MAP_BIOME_TO_HUNT_TERRAIN[k];
  if (/гор|пещер|скал/.test(k)) return "mountains";
  if (/болот|топ/.test(k)) return "swamp";
  if (/степ|равнин|луг|холм/.test(k)) return "plains";
  if (/побереж|рек|озер|мор|вод/.test(k)) return "water";
  if (/руин|пустош|пустын|зим/.test(k)) return "wasteland";
  return "forest";
}

/**
 * Открыть окно «Пути охотника» (охота или рыбалка) с карты Континента в 1 клик,
 * автоматически подставив местность по биому карты и контекст точки.
 */
export function openMapHuntDialog({ biome = "", lng = null, lat = null, realmId = "", realmName = "", placeName = "", mode = "hunt", actor = null } = {}) {
  const huntMode = mode === "fish" ? "fish" : "hunt";
  let biomeKey = String(biome ?? "").trim().toLowerCase();
  let resolvedRealmName = String(realmName ?? "").trim();

  if (!biomeKey) {
    if (lng !== null && lat !== null && Number.isFinite(Number(lng)) && Number.isFinite(Number(lat))) {
      biomeKey = detectContinentBiome(Number(lng), Number(lat), realmId);
    } else if (realmId) {
      biomeKey = detectContinentBiome(0, 0, realmId);
    } else if (huntMode === "fish") {
      biomeKey = "water";
    } else {
      const partyLoc = detectCurrentPartyBiome();
      biomeKey = partyLoc?.biomeKey || "forest";
      if (!resolvedRealmName && partyLoc?.realmName) resolvedRealmName = partyLoc.realmName;
    }
  }

  const realmKey = String(realmId ?? "").trim().toLowerCase();
  if (!resolvedRealmName && realmKey && EXOTIC_REALM_LABELS[realmKey]) {
    resolvedRealmName = EXOTIC_REALM_LABELS[realmKey];
  }

  const terrain = mapBiomeToHuntTerrain(biomeKey);
  const openFn = game.vedmak?.hunting?.open;
  if (typeof openFn !== "function") return null;
  return openFn({
    actor,
    terrain,
    mode: huntMode,
    placeName: String(placeName ?? "").trim(),
    realmName: resolvedRealmName
  });
}
