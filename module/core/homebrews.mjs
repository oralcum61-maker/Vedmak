// Слой 1 (ядро инфраструктуры): единый нормализатор строк и единый фильтр хоумрулов для компендиумов,
// браузера, лавок, мастера создания и поиска предметов.

import { ctEnabled, ctOpt, CT_HOMEBREW_TAG, REPLACED_DLC_ARMORS, WITCHER_SWORD_OVERRIDES } from "../config/combat-techniques.mjs";
import { peEnabled, peOpt, PE_HOMEBREW_TAG } from "../config/performance-enhancing.mjs";
import { hpEnabled, HP_HOMEBREW_TAG } from "../config/hunters-path-core.mjs";
import { voEnabled, VO_HOMEBREW_TAG } from "../config/verbal-overhaul-core.mjs";
import { ccEnabled, CC_ALL_TAGS } from "../config/campaign-chronicles.mjs";

/** Каноническая нормализация русских названий (без регистра, ё→е, без кавычек и лишних пробелов). */
export const normKey = s => String(s ?? "")
  .toLowerCase()
  .replace(/ё/g, "е")
  .replace(/[«»"„“”]/g, "")
  .replace(/\s+/g, " ")
  .trim();

const REPLACED_DLC_NORM = new Set([...REPLACED_DLC_ARMORS].map(normKey));
const WITCHER_SWORD_NORM = new Set(Object.keys(WITCHER_SWORD_OVERRIDES).map(normKey));

/** Активен ли конкретный тег хоумрула (flags.vedmak.homebrew / alsoHomebrew). */
export function isHomebrewTagEnabled(tag) {
  if (!tag) return true;
  if (tag === CT_HOMEBREW_TAG) return ctEnabled();
  if (tag === PE_HOMEBREW_TAG) return peEnabled();
  if (tag === HP_HOMEBREW_TAG) return hpEnabled();
  if (tag === VO_HOMEBREW_TAG) return voEnabled();
  if (CC_ALL_TAGS.has(tag)) return ccEnabled(tag);
  return true;
}

/**
 * Единая проверка доступности документа компендиума с учётом ВСЕХ активных хоумрулов,
 * кросс-тегов `alsoHomebrew`, под-опции `peSplitTroll` и заменённой ведьмачьей экипировки `witcherSetGear`.
 * @param {object} docOrFlags — документ, индексная запись или объект flags.vedmak
 * @param {object} [opts]
 * @param {boolean} [opts.filterReplaced=false] — скрывать ли заменённую DLC-броню/мечи при witcherSetGear
 * @param {string} [opts.name] — явное имя документа (если передан только объект флагов)
 * @param {string} [opts.type] — явный тип документа ("armor" | "weapon" | ...)
 */
export function isCompendiumDocAllowed(docOrFlags, { filterReplaced = false, name = "", type = "" } = {}) {
  const f = docOrFlags?.flags?.vedmak ?? docOrFlags ?? {};
  const tag = f.homebrew ?? docOrFlags?.homebrew ?? "";
  if (tag) {
    const also = Array.isArray(f.alsoHomebrew)
      ? f.alsoHomebrew
      : (Array.isArray(docOrFlags?.alsoHomebrew) ? docOrFlags.alsoHomebrew : []);
    if (!isHomebrewTagEnabled(tag) && !also.some(isHomebrewTagEnabled)) return false;
    if (tag === PE_HOMEBREW_TAG && (f.peSplitTroll || docOrFlags?.peSplitTroll) && !peOpt("splitTrollDecoction")) {
      return false;
    }
  }
  if (filterReplaced && ctOpt("witcherSetGear")) {
    const nm = normKey(name || docOrFlags?.name);
    const tp = type || docOrFlags?.type || "";
    const isCtDoc = tag === CT_HOMEBREW_TAG;
    if (!isCtDoc && tp === "armor" && REPLACED_DLC_NORM.has(nm)) return false;
    if (!isCtDoc && tp === "weapon" && WITCHER_SWORD_NORM.has(nm)) return false;
  }
  return true;
}
