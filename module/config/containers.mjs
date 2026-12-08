// Контейнеры инвентаря (PLAN 4.313): сумки, рюкзаки, сундуки — снаряжение, в которое кладут другие вещи персонажа.
// Здесь — чистая логика без интерфейса (её читает расчёт веса в data/actor/common.mjs); действия и окна —
// character/containers.mjs.
//
// Вещь лежит в контейнере, если её `system.inside` — id контейнера того же актёра. Контейнер — снаряжение с
// `system.container.mode`: "on" — да, "off" — нет, "" — по названию (сумка, рюкзак, сундук…). Вложенность — один
// уровень: контейнер не кладут в другой контейнер.
// Вес содержимого умножается на `container.weightPct` (100 — как есть, 50 — вдвое легче, 0 — невесомо); контейнер «не
// при себе» (сундук дома, сума на лошади) уносит из переносимого веса и всё, что в нём.

/**
 * Размер вещи (PLAN 4.332) — её «Скрытность» (config/items.mjs → CONCEALMENT): те же слова, что в описаниях ёмкостей
 * корника — «маленьких», «небольших», «крупных» предметов; «не спрятать» — громоздкое. Больше число — крупнее.
 */
export const SIZE_ORDER = { tiny: 0, small: 1, large: 2, none: 3 };
/** Предел размера у контейнера: "" — любые вещи. */
export const CONTAINER_SIZES = {
  "": "Любые вещи",
  tiny: "Не крупнее маленьких (в карман)",
  small: "Не крупнее небольших (под куртку)",
  large: "Не крупнее крупных (под плащ)"
};
/** Короткая подпись предела для панели контейнера. */
export const SIZE_SHORT = { tiny: "маленькие", small: "до небольших", large: "до крупных" };

/**
 * Ёмкости по их описаниям в книгах (PLAN 4.332): вместимость, кг, и предел размера. Ключ — название в нижнем регистре.
 * Компендиум получает их через tools/pack-overrides.mjs, вещи в мире — разовой правкой (migrations.mjs) и хуком при
 * создании (character/containers.mjs), если у вещи раздел «Контейнер» не трогали.
 */
export const CONTAINER_PRESETS = {
  "корзина":                   { capacity: 15, maxSize: "small" },  // «вместит 15 кг небольших предметов»
  "поясная сумка":             { capacity: 5, maxSize: "tiny" },    // «5 кг маленьких предметов»
  "мешок":                     { capacity: 20, maxSize: "tiny" },   // «20 кг маленьких предметов»
  "наплечная сумка":           { capacity: 30, maxSize: "small" },  // «30 кг небольших предметов»
  "потайной карман":           { capacity: 5, maxSize: "tiny" },    // «5 кг маленьких предметов»
  "деревянный сундук":         { capacity: 30, maxSize: "small" },  // «30 кг небольших вещей»
  "большой деревянный сундук": { capacity: 50, maxSize: "large" },  // «50 кг крупных предметов»
  "скрытый сундук":            { capacity: 30, maxSize: "small" },  // «до 30 кг маленьких и небольших предметов»
  "перемётная сума":           { capacity: 50, maxSize: "small" },  // «в каждое из двух отделений 25 кг… небольшого или среднего»
  "военная перемётная сума":   { capacity: 100, maxSize: "small" }, // «в каждое из двух отделений 50 кг…»
  "чехол для лука":            { capacity: 0, maxSize: "" },        // «для лука и колчана со стрелами»
  "плащ с карманами":          { capacity: 0, maxSize: "tiny" },    // «шесть потайных карманов»
  "потайное отделение":        { capacity: 80, maxSize: "" },       // повозка: «товары весом до 80 кг»
  "хранилище":                 { capacity: 80, maxSize: "" },       // повозка: «предметы весом до 80 кг»
  "выдвижной желоб":           { capacity: 1, maxSize: "" }         // повозка: «до 1 кг предметов»
};

const normName = s => String(s ?? "").trim().toLocaleLowerCase("ru").replace(/ё/g, "е").replace(/\s+/g, " ");
const PRESET_BY_NAME = new Map(Object.entries(CONTAINER_PRESETS).map(([k, v]) => [normName(k), v]));
/** Предустановка ёмкости по названию вещи (или null); «е» и «ё» не различаются. */
export const containerPreset = item => PRESET_BY_NAME.get(normName(item?.name)) ?? null;

/** Раздел «Контейнер» вещи не трогали руками — значения по умолчанию модели. */
export function containerUntouched(c) {
  return !c || ((c.mode ?? "") === "" && (Number(c.weightPct ?? 100) === 100) && !Number(c.capacity) && !(c.maxSize ?? ""));
}

/** Размер вещи числом (неизвестный — как «не спрятать»: громоздкое). */
export const itemSize = item => SIZE_ORDER[item?.system?.concealment] ?? SIZE_ORDER.none;

/** Влезает ли вещь в контейнер по размеру. */
export function fitsSize(item, container) {
  const max = container?.system?.container?.maxSize ?? "";
  if (!max || !(max in SIZE_ORDER)) return true;
  return itemSize(item) <= SIZE_ORDER[max];
}

/** Что по названию считается контейнером, пока у вещи не выставлено «да/нет» руками. */
export const CONTAINER_NAME_RE = /(сумк|сума(?![а-яё])|сумы(?![а-яё])|мешок|мешк|рюкзак|котомк|сундук|ларец|ларц|ящик|корзин|короб|торб|ранец|ранц|переметн|перемётн|вьюк|баул|сундуч)/i;

/** Вещь — контейнер? */
export function isContainer(item) {
  if (item?.type !== "gear") return false;
  const mode = item.system?.container?.mode ?? "";
  if (mode === "on") return true;
  if (mode === "off") return false;
  return CONTAINER_NAME_RE.test(String(item.name ?? ""));
}

/** Контейнер, в котором лежит вещь (того же актёра), или null — вещь лежит сама по себе. */
export function containerOf(item, actor = item?.parent) {
  const id = item?.system?.inside;
  if (!id || !actor?.items || id === item.id) return null;
  const c = actor.items.get(id);
  if (!c || !isContainer(c) || c.system?.inside) return null;
  return c;
}

/** Доля веса содержимого контейнера: 0…1. */
export function containerFactor(container) {
  const pct = Number(container?.system?.container?.weightPct);
  return Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) / 100 : 1;
}

/**
 * Сколько вещь весит на персонаже, кг: вес × количество, с поправкой контейнера; 0 — не при себе
 * (сама или её контейнер). Контейнер в контейнере не бывает — один уровень.
 */
export function carriedItemWeight(item, actor = item?.parent) {
  const s = item?.system;
  const w = Number(s?.weight);
  if (!Number.isFinite(w) || w <= 0 || s?.stored) return 0;
  const c = containerOf(item, actor);
  if (c?.system?.stored) return 0;
  return w * (s.quantity ?? 1) * (c ? containerFactor(c) : 1);
}

/** Вещь не при себе — сама или вместе со своим контейнером. */
export function isAway(item, actor = item?.parent) {
  if (item?.system?.stored) return true;
  return !!containerOf(item, actor)?.system?.stored;
}

/** Содержимое контейнера: вещи, сырой вес (без поправки) и вес с поправкой. */
export function containerContents(container, actor = container?.parent) {
  const items = (actor?.items ?? []).filter(i => i.id !== container.id && i.system?.inside === container.id);
  let raw = 0;
  for (const i of items) {
    const w = Number(i.system?.weight);
    if (Number.isFinite(w) && w > 0) raw += w * (i.system.quantity ?? 1);
  }
  raw = Math.round(raw * 10) / 10;
  return { items, raw, carried: Math.round(raw * containerFactor(container) * 10) / 10 };
}
