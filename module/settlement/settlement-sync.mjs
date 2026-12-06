// Синхронные проверки и вспомогательные функции поселений (вынесены из settlement.mjs ради code-splitting).

import { canAfford, costLabel, buildingState, upgradeNodes, WEALTH } from "./rules.mjs";

/** Цена подписью. */
export const priceLabel = cost => costLabel(cost);

/** Актёр-постройка этого поселения по id (чужие и образцы — нет). */
export function buildingOf(actor, id) {
  const b = game.actors.get(id);
  return b?.type === "building" && b.system.settlement === actor.uuid ? b : null;
}

/** Хватает ли склада и казны: null — да, иначе {ok: false, why}. */
export function affordable(actor, cost) {
  const state = { stock: actor.system.stockMap, wealth: actor.system.wealth };
  if (canAfford(state, cost)) return null;
  const miss = cost.filter(c => (c.resource === WEALTH ? state.wealth : state.stock[c.resource] ?? 0) < c.qty).map(c => c.resource);
  return { ok: false, why: "Не хватает: " + miss.join(", ") + "." };
}

/** Можно ли заложить: уникальная — одна на поселение; хватает ли склада и казны на первый уровень. */
export function canBuild(actor, data) {
  if (!data || data.type !== "building") return { ok: false, why: "Это не постройка." };
  const b = buildingState(data);
  const first = b.levels[0];
  if (!first) return { ok: false, why: "У постройки нет ни одного уровня." };
  if (b.unique && actor.system.buildings.some(x => x.key === b.key)) return { ok: false, why: "Такая постройка уже есть." };
  return affordable(actor, first.cost) ?? { ok: true, cost: first.cost, weeks: first.weeks };
}

/**
 * Можно ли взять ступень прокачки: постройка готова и не строится, другой ступени в работе нет, уровень постройки
 * достаточен, предыдущая ступень ветки взята; хватает ли склада и казны поселения.
 * @returns {{ok: boolean, why?: string, node?: object}}
 */
export function canResearch(settlement, building, nodeId) {
  const b = buildingState(building);
  const node = upgradeNodes(b).find(x => x.id === nodeId);
  if (!node) return { ok: false, why: "Нет такой ступени." };
  if (b.upgrades.includes(node.id)) return { ok: false, why: "Уже взята." };
  if (!b.level) return { ok: false, why: "Сначала постройте." };
  if (b.constructing) return { ok: false, why: "Идёт стройка уровня." };
  if (b.level < node.level) return { ok: false, why: `Нужен ${node.level}-й уровень постройки.` };
  if (node.requires && !b.upgrades.includes(node.requires)) {
    const prev = upgradeNodes(b).find(x => x.id === node.requires);
    return { ok: false, why: `Сначала — «${prev?.name ?? "предыдущая ступень"}».` };
  }
  if (b.research.node) return { ok: false, why: "Другая ступень уже строится." };
  if (!settlement) return { ok: false, why: "Постройка не в поселении." };
  return affordable(settlement, node.cost) ?? { ok: true, node };
}

/** Есть ли что отменить (только последняя неделя, только ведущему). */
export function lastWeek(actor) {
  return game.user.isGM ? actor.getFlag("vedmak", "lastWeek") ?? null : null;
}
