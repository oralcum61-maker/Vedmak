// Лёгкий набор типов эффектов прокачки построек (вынесен из building-upgrades.mjs, чтобы DataModel и rules.mjs
// не тянули 52 КБ деревьев встроенных построек при старте мира).

/**
 * Эффекты ступени. resource — ресурс (пусто — все); value — число; formula — бросок (у новой строки выработки ещё per и
 * period). kind: "dice" — бросок за каждый уровень постройки, "num" — прибавка, "row" — строка выработки, "flag" — включает.
 */
export const BUILDING_EFFECTS = {
  produce: { label: "Выработка", kind: "dice", resource: true, hint: "К выработке ресурса (пусто — каждого) — бросок за каждый уровень постройки, каждую неделю" },
  produceAdd: { label: "Новая выработка", kind: "row", resource: true, hint: "Новая строка выработки: бросок за постройку или за семью" },
  // Новое сырьё и новое содержание (PLAN 4.256): ступень, которой нужно ещё сырьё или которая сама что-то ест
  consumeAdd: { label: "Новое сырьё", kind: "row", resource: true, hint: "Новая строка сырья: что постройка берёт со склада для работы — бросок за постройку или за семью" },
  upkeepAdd: { label: "Новое содержание", kind: "row", resource: true, hint: "Новая строка содержания: что постройка съедает сама — бросок за постройку или за семью" },
  consume: { label: "Экономия сырья", kind: "dice", resource: true, hint: "Сырья (пусто — всякого) уходит меньше на бросок за каждый уровень постройки" },
  upkeep: { label: "Дешёвое содержание", kind: "dice", resource: true, hint: "Содержание (пусто — всё) меньше на бросок за каждый уровень постройки" },
  families: { label: "Рабочие места", kind: "num", hint: "Больше семей можно поставить работать" },
  housing: { label: "Жильё", kind: "num", hint: "Больше семей живёт" },
  control: { label: "Контроль", kind: "num", hint: "Прибавка к Контролю (каждый — −5% к шансу бунта)" },
  storage: { label: "Склад", kind: "num", hint: "Прибавка к вместимости склада по каждому ресурсу" },
  drill: { label: "Тренировка", kind: "num", hint: "Прибавка к скорости тренировки отрядов" },
  taxes: { label: "Налоги", kind: "num", hint: "Прибавка к множителю налога (0,5 — ещё полналога)" },
  approval: { label: "Одобрение в месяц", kind: "num", hint: "В конце каждого месяца одобрение растёт на столько" },
  revolt: { label: "Тише бунт", kind: "dice", hint: "В конце месяца шанс бунта меньше на бросок за каждый уровень постройки" },
  arrival: { label: "Слава о поселении", kind: "dice", hint: "В конце месяца шанс прихода семей больше на бросок за каждый уровень постройки" },
  trade: { label: "Торговля", kind: "flag", hint: "Купцы заезжают — можно торговать на листе поселения" },
  defense: { label: "Укрепления", kind: "num", hint: "Прибавка защитникам в битве у стен поселения" }
};

/** Эффект-бросок (kind «dice»): его бросок. Старые данные хранили проценты в value — переводятся как в справочнике. */
export function effectDice(e) {
  const f = String(e?.formula ?? "").trim();
  const v = Number(e?.value) || 0;
  if (v > 0 && (!f || f === "1")) return pctToDice(v, e.type === "revolt" || e.type === "arrival");
  return f;
}

/** Проценты → бросок (перевод PLAN 4.200): выработка и сырьё 10 % — 1d2 … 30 % — 1d8; шансы 5 — 1d6, 10 — 2d6. */
export function pctToDice(v, chance = false) {
  if (chance) return `${Math.max(1, Math.round(v / 5))}d6`;
  if (v <= 5) return "1";
  if (v <= 10) return "1d2";
  if (v <= 15) return "1d3";
  if (v <= 20) return "1d4";
  if (v <= 25) return "1d6";
  if (v <= 30) return "1d8";
  return `${Math.ceil(v / 30)}d8`;
}
