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
