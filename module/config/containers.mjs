// Контейнеры инвентаря (PLAN 4.313): сумки, рюкзаки, сундуки — снаряжение, в которое кладут другие вещи персонажа.
// Здесь — чистая логика без интерфейса (её читает расчёт веса в data/actor/common.mjs); действия и окна —
// character/containers.mjs.
//
// Вещь лежит в контейнере, если её `system.inside` — id контейнера того же актёра. Контейнер — снаряжение с
// `system.container.mode`: "on" — да, "off" — нет, "" — по названию (сумка, рюкзак, сундук…). Вложенность — один
// уровень: контейнер не кладут в другой контейнер.
// Вес содержимого умножается на `container.weightPct` (100 — как есть, 50 — вдвое легче, 0 — невесомо); контейнер «не
// при себе» (сундук дома, сума на лошади) уносит из переносимого веса и всё, что в нём.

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
