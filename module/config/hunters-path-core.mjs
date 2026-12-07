// Лёгкое ядро настроек «Пути охотника» (вынесено из config/hunters-path.mjs ради code-splitting).

import { worldSetting } from "../util.mjs";

/** Ключ флага хоумрульных документов в компендиумах. */
export const HP_HOMEBREW_TAG = "huntersPath";

/** Нормализация названия для устойчивого поиска предметов. */
export const hpNorm = s => String(s ?? "")
  .toLowerCase()
  .replace(/ё/g, "е")
  .replace(/[«»"„“”]/g, "")
  .replace(/\s+/g, " ")
  .trim();

/** Включён ли хоумрул «Путь охотника» в текущем мире. */
export function hpEnabled() {
  return Boolean(worldSetting("huntersPath", false));
}

/** Доступен ли документ компендиума с учётом статуса хоумрула «Путь охотника» (и кросс-тегов alsoHomebrew). */
export function hpDocAllowed(docOrFlags) {
  const f = docOrFlags?.flags?.vedmak ?? docOrFlags ?? {};
  if (f.homebrew !== HP_HOMEBREW_TAG) return true;
  if (hpEnabled()) return true;
  if (Array.isArray(f.alsoHomebrew) && f.alsoHomebrew.length) {
    return f.alsoHomebrew.some(tag => Boolean(worldSetting(tag, false)));
  }
  return false;
}

/** Базовая СЛ рыбалки и бонусы приманок. */
export const HUNT_CONSTANTS = {
  fishingDc: 12,
  chumDcReduction: 3,
  muskTrackingBonus: 3,
  scentOfBloodPenalty: -2,
  twistFailRoll: 1
};

/** Настройки сложностей «Пути охотника» по умолчанию (хранятся в `huntersPathOpts`). */
export const HUNT_SETTINGS_DEFAULTS = {
  terrainDc: {
    forest: 10,
    plains: 10,
    water: 10,
    swamp: 12,
    mountains: 14,
    wasteland: 16
  },
  preyDc: {
    small: 12,
    medium: 14,
    large: 16
  },
  fishingDc: 12,
  harvestDc: {
    small: 10,
    medium: 10,
    large: 14,
    fish: 10
  },
  presets: [
    { key: "normal", label: "Обычная", mod: 0 },
    { key: "hard",   label: "Тяжёлая", mod: 4 },
    { key: "brutal", label: "Суровая", mod: 8 }
  ],
  defaultPreset: "normal",
  allowPlayerDcEdit: true
};

const clampDcVal = (v, fallback) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(40, n) : fallback;
};

const clampModVal = (v, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(-20, Math.min(30, n)) : fallback;
};

/** Актуальные настройки сложностей «Пути охотника» (слияние сохранённого с умолчаниями). */
export function huntOptions() {
  const saved = worldSetting("huntersPathOpts", null);
  const src = (saved && typeof saved === "object") ? saved : {};
  const terrainDc = {};
  for (const [k, def] of Object.entries(HUNT_SETTINGS_DEFAULTS.terrainDc)) {
    terrainDc[k] = clampDcVal(src.terrainDc?.[k], def);
  }
  const preyDc = {};
  for (const [k, def] of Object.entries(HUNT_SETTINGS_DEFAULTS.preyDc)) {
    preyDc[k] = clampDcVal(src.preyDc?.[k], def);
  }
  const harvestDc = {};
  for (const [k, def] of Object.entries(HUNT_SETTINGS_DEFAULTS.harvestDc)) {
    harvestDc[k] = clampDcVal(src.harvestDc?.[k], def);
  }
  const savedPresets = Array.isArray(src.presets) ? src.presets : [];
  const presets = HUNT_SETTINGS_DEFAULTS.presets.map((def, idx) => {
    const p = savedPresets.find(x => x?.key === def.key) ?? savedPresets[idx] ?? {};
    const label = String(p.label ?? "").trim() || def.label;
    return { key: def.key, label, mod: clampModVal(p.mod, def.mod) };
  });
  const defaultPreset = presets.some(p => p.key === src.defaultPreset)
    ? src.defaultPreset
    : HUNT_SETTINGS_DEFAULTS.defaultPreset;
  return {
    terrainDc,
    preyDc,
    fishingDc: clampDcVal(src.fishingDc, HUNT_SETTINGS_DEFAULTS.fishingDc),
    harvestDc,
    presets,
    defaultPreset,
    allowPlayerDcEdit: src.allowPlayerDcEdit === undefined ? HUNT_SETTINGS_DEFAULTS.allowPlayerDcEdit : Boolean(src.allowPlayerDcEdit)
  };
}

/** Вернуть активный уровень сложности из 3 пресетов. */
export function huntPreset(key = null) {
  const opts = huntOptions();
  return opts.presets.find(p => p.key === key)
    ?? opts.presets.find(p => p.key === opts.defaultPreset)
    ?? opts.presets[0];
}

/** Эффективная СЛ поиска дичи / выслеживания для местности и выбранного уровня сложности. */
export function huntTerrainDc(terrainKey, presetKey = null) {
  const opts = huntOptions();
  const base = opts.terrainDc[terrainKey] ?? HUNT_SETTINGS_DEFAULTS.terrainDc.forest;
  const preset = huntPreset(presetKey);
  return Math.max(1, base + preset.mod);
}

/** Эффективная СЛ добывания (охота по классу дичи или рыбалка) с учётом уровня сложности. */
export function huntEngageDc({ mode = "hunt", prey = "medium", presetKey = null } = {}) {
  const opts = huntOptions();
  const base = mode === "fish"
    ? opts.fishingDc
    : (opts.preyDc[prey] ?? HUNT_SETTINGS_DEFAULTS.preyDc.medium);
  const preset = huntPreset(presetKey);
  return Math.max(1, base + preset.mod);
}

/** Эффективная СЛ разделки с учётом уровня сложности. */
export function huntHarvestDc({ mode = "hunt", prey = "medium", presetKey = null } = {}) {
  const opts = huntOptions();
  const base = mode === "fish"
    ? opts.harvestDc.fish
    : (opts.harvestDc[prey] ?? HUNT_SETTINGS_DEFAULTS.harvestDc.medium);
  const preset = huntPreset(presetKey);
  return Math.max(1, base + preset.mod);
}

/** Может ли текущий пользователь менять уровень сложности и СЛ в окне охоты. */
export function canEditHuntDc() {
  return Boolean(game.user?.isGM || huntOptions().allowPlayerDcEdit);
}
