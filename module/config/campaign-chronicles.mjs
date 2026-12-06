// «Хроники и своды Континента» (модули #1–#6, Adalwulf of Aedirn) —
// нулевой слой (без импортов): ключи настроек мира, проверка активности, фильтрация компендиумов и детектор контрабанды.

const SYS = "vedmak";

/** Ключи флагов flags.vedmak.homebrew для 6 системных модулей кампании. */
export const CC_HOMEBREW_TAGS = {
  medicsLedger: "medicsLedger",
  wantedHeat: "wantedHeat",
  diplomatsLedger: "diplomatsLedger",
  propertyHoldings: "propertyHoldings",
  massCombatSiege: "massCombatSiege",
  continentalBank: "continentalBank"
};

export const CC_ALL_TAGS = new Set(Object.values(CC_HOMEBREW_TAGS));

/** Нормализация названия для устойчивого сравнения. */
export const ccNorm = s => String(s ?? "")
  .toLowerCase()
  .replace(/ё/g, "е")
  .replace(/[«»"„“”]/g, "")
  .replace(/\s+/g, " ")
  .trim();

/** Включён ли один из 6 модулей Хроник Континента в текущем мире. */
export function ccEnabled(key) {
  try { return Boolean(globalThis.game?.settings?.get(SYS, key)); } catch { return false; }
}

/** Прочитать под-настройку модуля (с безопасным откатом к defaultValue). */
export function ccOpt(key, defaultValue = false) {
  try {
    const v = globalThis.game?.settings?.get(SYS, key);
    return v === undefined ? defaultValue : v;
  } catch {
    return defaultValue;
  }
}

/** Доступен ли документ компендиума с учётом 6 переключателей «Хроник Континента». */
export function ccDocAllowed(docOrFlags) {
  const f = docOrFlags?.flags?.vedmak ?? docOrFlags ?? {};
  const tag = f.homebrew;
  if (!tag || !CC_ALL_TAGS.has(tag)) return true;
  if (ccEnabled(tag)) return true;
  if (Array.isArray(f.alsoHomebrew) && f.alsoHomebrew.length) {
    return f.alsoHomebrew.some(t => ccEnabled(t));
  }
  return false;
}

/** Базовые предметы из существующих компендиумов, считающиеся контрабандой при включённом wantedHeat. */
export const IMPLICIT_CONTRABAND_NAMES = new Set([
  "фисштех",
  "черный яд",
  "хлороформ",
  "дыхание суккуба",
  "зеркало желаний"
]);

/** Является ли предмет контрабандой (явный флаг flags.vedmak.contraband или канонический словарь при wantedHeat). */
export function isContrabandItem(item) {
  if (!item || !ccEnabled("wantedHeat")) return false;
  if (item.flags?.vedmak?.contraband) return true;
  return IMPLICIT_CONTRABAND_NAMES.has(ccNorm(item.name));
}

/** Есть ли у актёра предмет с контрабандой (в инвентаре, не в обозе). */
export function actorContrabandItems(actor) {
  if (!actor?.items || !ccEnabled("wantedHeat")) return [];
  return [...actor.items].filter(i => !i.system?.stored && (Number(i.system?.quantity ?? 1) > 0) && isContrabandItem(i));
}

/** Есть ли у актёра потайной карман (для защиты контрабанды при обыске). */
export function actorHasHiddenPocket(actor) {
  if (!actor?.items) return false;
  return [...actor.items].some(i => !i.system?.stored && /потайной карман|секретный карман/i.test(i.name ?? ""));
}
