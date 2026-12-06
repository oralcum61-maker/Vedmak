// Синхронные проверки и списки отрядов (вынесены из army.mjs ради code-splitting).

import { GEAR } from "../config/army.mjs";
import { RANKS } from "../config/unit-upgrades.mjs";
import { unitState, unitNodes } from "./rules.mjs";

const r1 = n => Math.round(n * 10) / 10;

/** Отряды поселения. */
export function settlementUnits(settlement) {
  return game.actors.filter(a => a.type === "unit" && a.system.settlement === settlement.uuid);
}

/** Сложить одинаковые ресурсы в списке цены (оружие и броня могут требовать один ресурс, например Железо). */
export function mergeCost(cost) {
  const byRes = new Map();
  for (const c of cost) byRes.set(c.resource, r1((byRes.get(c.resource) ?? 0) + c.qty));
  return [...byRes].map(([resource, qty]) => ({ resource, qty }));
}

/** Хватает ли склада поселения на список [{resource, qty}]: null — да, иначе строка «чего не хватает». */
export function missingStock(settlement, cost) {
  const stock = settlement.system.stockMap;
  const miss = mergeCost(cost).filter(c => (stock[c.resource] ?? 0) < c.qty)
    .map(c => `${c.resource} ${r1(c.qty - (stock[c.resource] ?? 0))}`);
  return miss.length ? miss.join(", ") : null;
}

/**
 * Можно ли начать ступень обучения: нет другой в работе, звание, оружие и броня достаточны, предыдущая ступень ветки
 * освоена; хватает ли склада родного поселения.
 * @returns {{ok: boolean, why?: string, node?: object}}
 */
export function canTrain(unit, nodeId) {
  const u = unitState(unit);
  const node = unitNodes(u).find(x => x.id === nodeId);
  if (!node) return { ok: false, why: "Нет такой ступени." };
  if (u.upgrades.includes(node.id)) return { ok: false, why: "Уже освоена." };
  if (u.rank < node.rank) return { ok: false, why: `Нужно звание «${RANKS[node.rank].label}».` };
  if (u.weapons < node.weapons) return { ok: false, why: `Нужно оружие «${GEAR.weapons.tiers[node.weapons].label}».` };
  if (u.armor < node.armor) return { ok: false, why: `Нужна броня «${GEAR.armor.tiers[node.armor].label}».` };
  if (node.requires && !u.upgrades.includes(node.requires)) {
    const prev = unitNodes(u).find(x => x.id === node.requires);
    return { ok: false, why: `Сначала — «${prev?.name ?? "предыдущая ступень"}».` };
  }
  if (u.research.node) return { ok: false, why: "Другая ступень уже осваивается." };
  const home = unit.system.settlementActor;
  if (!home) return { ok: false, why: "Нет родного поселения — учиться негде." };
  const miss = missingStock(home, node.cost);
  return miss ? { ok: false, why: `На складе не хватает: ${miss}.` } : { ok: true, node };
}
