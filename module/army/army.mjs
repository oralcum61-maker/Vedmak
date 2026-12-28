// Действия ополчений и армий (PLAN 4.187): набор (из Ополчения, из семей, наёмники), роспуск, снаряжение со склада
// поселения (оружие и броня — отдельно, PLAN 4.198), командир, обучение (ступени веток неделями на плацу), неделя отрядов
// поселения (еда, плата, тренировка, опыт, боевой дух). Битва — apps/battle-app.mjs.

import { UNIT_KINDS, TRAINING, ORIGINS, FAMILY_SOLDIERS, MERCENARY, MAX_GEAR, GEAR } from "../config/army.mjs";
import { FOOD, WEALTH } from "../config/settlement-core.mjs";
import { unitTree } from "../config/unit-upgrades.mjs";
import { unitState, unitWeek, equipCost, unitFood, unitPay } from "./rules.mjs";
import { settlementUnits, mergeCost, missingStock as missing, canTrain } from "./army-sync.mjs";
export { settlementUnits, canTrain };
import { asGM, userOwnsAny, broadcast } from "../core/sockets.mjs";
import { playSound } from "../fx/sounds.mjs";
import { refuse, serialByKey } from "../util.mjs";
import { realmConfirm } from "../apps/realm-dialog.mjs";

const r3 = n => Math.round(n * 1000) / 1000;
const r1 = n => Math.round(n * 10) / 10;

/** Изменения склада для списания цены. */
function takeUpdate(settlement, cost) {
  const stock = settlement.system.stockMap;
  const update = {};
  for (const c of mergeCost(cost)) update[`system.stock.${c.resource}`] = Math.max(0, r1((stock[c.resource] ?? 0) - c.qty));
  return update;
}

/** Списать со склада поселения. */
async function take(settlement, cost) {
  const update = takeUpdate(settlement, cost);
  if (Object.keys(update).length) await settlement.update(update);
}

/** Проверить и собрать списание для набора (используется и локально, и на стороне ведущего). */
function planRecruit(settlement, { origin, count }) {
  const sys = settlement.system;
  let soldiers = count, update = {};
  if (origin === "militia") {
    if (sys.militia < count) return { error: `В Ополчении только ${sys.militia}.` };
    update["system.militia"] = sys.militia - count;
  } else if (origin === "families") {
    if (sys.summary.idle < count) return { error: `Без дела только ${sys.summary.idle} сем. — снимите семьи с работы.` };
    update["system.families"] = sys.families - count;
    soldiers = count * FAMILY_SOLDIERS;
  } else if (origin === "mercenary") {
    const price = r3(count * MERCENARY.hire);
    if (sys.wealth < price) return { error: `Найм стоит ${price} Богатства, в казне ${sys.wealth}.` };
    update["system.wealth"] = r3(sys.wealth - price);
  } else return { error: "" };
  return { soldiers, update };
}

function newUnitData(settlement, { origin, soldiers, kind, name }) {
  if (!UNIT_KINDS[kind]) kind = "infantry";
  const merc = origin === "mercenary";
  return {
    name: name || `${UNIT_KINDS[kind].label}: ${settlement.name}`, type: "unit", img: UNIT_KINDS[kind].img,
    system: { kind, origin, soldiers, training: merc ? MERCENARY.training : 0, weapons: merc ? MERCENARY.weapons : 0,
      armor: merc ? MERCENARY.armor : 0, morale: merc ? MERCENARY.morale : TRAINING[0].morale, settlement: settlement.uuid,
      branches: unitTree(kind) },
    prototypeToken: { name: name || UNIT_KINDS[kind].label, actorLink: true, disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY }
  };
}

/**
 * Набор: origin — militia (count бойцов из Ополчения), families (count семей — по 5 бойцов), mercenary (count
 * наёмников за Богатство). В новый отряд (kind, name) или в существующий того же происхождения: новички должны быть
 * снаряжены как отряд — снаряжение берётся со склада. Выучка отряда — средняя (новички — новобранцы, наёмники — солдаты).
 */
export async function recruit(settlement, { origin, count, kind = "infantry", name = "", unit = null }) {
  if (!settlement?.isOwner) return refuse("Набирать войско может владелец поселения.");
  count = Math.floor(Number(count) || 0);
  if (count <= 0) return null;
  const plan = planRecruit(settlement, { origin, count });
  if (plan.error !== undefined) return plan.error ? refuse(plan.error) : null;
  const { soldiers, update } = plan;

  if (unit) {
    if (!unit.isOwner) return refuse(`Пополнить «${unit.name}» может владелец отряда.`);
    if (unit.system.origin !== origin) return refuse(`«${unit.name}» набран иначе (${ORIGINS[unit.system.origin].label.toLowerCase()}) — наберите новый отряд.`);
    const gear = origin === "mercenary" ? [] : [...equipCost(unit.system.kind, "weapons", 0, unit.system.weapons, soldiers),
      ...equipCost(unit.system.kind, "armor", 0, unit.system.armor, soldiers)];
    const miss = missing(settlement, gear);
    if (miss) return refuse(`Новичков нечем снарядить как отряд: не хватает ${miss}.`);
    await settlement.update({ ...takeUpdate(settlement, gear), ...update });
    const was = unit.system.soldiers;
    const recruitTrain = origin === "mercenary" ? MERCENARY.training : 0;
    const training = was ? Math.floor((unit.system.training * was + recruitTrain * soldiers) / (was + soldiers)) : recruitTrain;
    await unit.update({ "system.soldiers": was + soldiers, "system.training": training });
    if (origin === "mercenary") playSound("ui-coin");
    return unit;
  }
  // Актёров создаёт только ведущий: списание и создание у игрока идут атомарно на клиенте ведущего
  if (!game.user.isGM && !game.users.activeGM) return refuse("Набрать новый отряд можно, когда ведущий в игре.");
  const data = newUnitData(settlement, { origin, soldiers, kind, name });
  if (!game.user.isGM) {
    const res = await asGM("armyRecruit", { settlementUuid: settlement.uuid, origin, count, kind, name });
    if (!res) return refuse("Не удалось набрать отряд.");
    if (origin === "mercenary") playSound("ui-coin");
    ui.notifications.info(`«${res.name || data.name}» набран — отряд появится в папке «Войско».`);
    return null;
  }
  await settlement.update(update);
  if (origin === "mercenary") playSound("ui-coin");
  return createUnit(settlement, data);
}

/** Создать актёра-отряд (ведущий): папка «Войско», права — как у поселения. */
async function createUnit(settlement, data) {
  const folder = game.folders.find(f => f.type === "Actor" && f.name === "Войско")
    ?? await Folder.create({ name: "Войско", type: "Actor", color: "#7a3b2e" });
  return Actor.create({ ...data, folder: folder.id, ownership: foundry.utils.deepClone(settlement.ownership) });
}

/** Распустить отряд: ополченцы — в Ополчение, семьи — по домам, наёмники уходят. */
export async function disband(unit) {
  const back = { militia: "Бойцы вернутся в Ополчение поселения.", families: `Семьи вернутся домой (${Math.floor(unit.system.soldiers / FAMILY_SOLDIERS)} сем.).`,
    mercenary: "Наёмники уйдут." }[unit.system.origin] ?? "";
  const ok = await realmConfirm("disband", { title: `Распустить: ${unit.name}`,
    head: { img: unit.img, name: unit.name, sub: ["распустить отряд", `бойцов ${unit.system.soldiers}`] }, text: `${back} Снаряжение не вернётся на склад.`.trim() });
  if (!ok) return;
  return removeUnit(unit, { returnPeople: true });
}

/**
 * Убрать отряд (роспуск — с возвратом людей в поселение, удаление — без). Всегда через activeGM с серверной
 * блокировкой, чтобы параллельный роспуск/удаление не удвоили возврат людей.
 */
export async function removeUnit(unit, { returnPeople = false } = {}) {
  if (!unit || unit.type !== "unit") return null;
  if (!unit.isOwner && !game.user?.isGM) return refuse(`Убрать «${unit.name}» может владелец отряда или ведущий.`);
  if (!game.users.activeGM && !game.user?.isGM) return refuse("Убрать отряд можно, когда ведущий в игре.");
  return asGM("armyRemove", { uuid: unit.uuid, returnPeople });
}

/** Удалить актёра-отряд, затем (если роспуск) вернуть людей: сначала снять осаду и удалить — при отказе люди не удвоятся. */
async function dropUnit(unit, returnPeople) {
  const home = unit.system.settlementActor;
  const { origin, soldiers, besieging } = unit.system;
  if (besieging) await liftSiege(unit);
  await unit.delete();
  if (!returnPeople || !home) return;
  if (origin === "militia") await home.update({ "system.militia": home.system.militia + soldiers });
  if (origin === "families") await home.update({ "system.families": home.system.families + Math.floor(soldiers / FAMILY_SOLDIERS) });
}

/**
 * Снарядить отряд по дорожке track («weapons» — оружие, «armor» — броня) до ступени tier: на каждого бойца — по роду
 * войск, со склада родного поселения.
 */
export async function equip(unit, track, tier) {
  const sys = unit.system;
  if (!GEAR[track]) return;
  tier = Math.max(0, Math.min(MAX_GEAR, tier));
  if (tier <= sys[track]) return;
  const home = sys.settlementActor;
  if (!home) return refuse("У отряда нет родного поселения — снаряжение берётся с его склада.");
  if (!home.isOwner) return refuse(`Брать снаряжение со склада «${home.name}» может владелец поселения.`);
  if (!unit.isOwner) return refuse(`Снарядить «${unit.name}» может владелец отряда.`);
  const cost = equipCost(sys.kind, track, sys[track], tier, sys.soldiers);
  const miss = missing(home, cost);
  if (miss) return refuse(`На складе «${home.name}» не хватает: ${miss}.`);
  await take(home, cost);
  playSound("ui-coin");
  await unit.update({ [`system.${track}`]: tier });
  ui.notifications.info(`«${unit.name}»: ${GEAR[track].label.toLowerCase()} — ${GEAR[track].tiers[tier].label.toLowerCase()}.`);
}

/** Начать ступень обучения: цена со склада поселения сразу; недели — на плацу (отряд должен тренироваться). */
export async function train(unit, nodeId) {
  const check = canTrain(unit, nodeId);
  if (!check.ok) return refuse(check.why);
  const home = unit.system.settlementActor;
  if (!home?.isOwner) return refuse(`Оплатить обучение со склада «${home?.name ?? "поселения"}» может владелец поселения.`);
  if (!unit.isOwner) return refuse(`Обучать «${unit.name}» может владелец отряда.`);
  await take(home, check.node.cost);
  playSound("ui-coin");
  if (!check.node.weeks) await unit.update({ "system.upgrades": [...unit.system.upgrades, nodeId] });
  else await unit.update({ "system.research": { node: nodeId, progress: 0 }, "system.drilling": true });
  return check.node;
}

/**
 * В поход (PLAN 4.203): припасы на weeks недель — еда со склада родного поселения; в походе отряд ест их, а не склад.
 */
export async function marchOut(unit, weeks) {
  if (!unit.isOwner) return refuse(`Отправить «${unit.name}» в поход может владелец отряда.`);
  const home = unit.system.settlementActor;
  weeks = Math.max(0, Math.floor(Number(weeks) || 0));
  const need = r1(unitFood(unitState(unit)) * weeks);
  let taken = 0;
  if (need > 0) {
    if (!home) return refuse("У отряда нет родного поселения — припасы взять неоткуда. Укажите 0 недель, чтобы выступить с текущими припасами.");
    if (!home.isOwner) return refuse(`Брать припасы со склада «${home.name}» может владелец поселения.`);
    const have = home.system.stockMap[FOOD] ?? 0;
    if (have < need) return refuse(`На складе «${home.name}» еды ${have}, нужно ${need}.`);
    await home.update({ [`system.stock.${FOOD}`]: r1(have - need) });
    taken = need;
  }
  await unit.update({ "system.campaign": true, "system.drilling": false, "system.supplies": r1(unit.system.supplies + taken) });
}

/** Домой: остаток припасов — на склад родного поселения; осада, если была, снимается. */
export async function returnHome(unit) {
  if (!unit.isOwner) return refuse(`Вернуть «${unit.name}» домой может владелец отряда.`);
  if (unit.system.besieging) await liftSiege(unit);
  const home = unit.system.settlementActor;
  const left = unit.system.supplies;
  if (home && left) {
    if (home.isOwner) await home.update({ [`system.stock.${FOOD}`]: r1((home.system.stockMap[FOOD] ?? 0) + left) });
    else ui.notifications.warn(`Остаток припасов (${left}) не возвращён на склад «${home.name}»: нет прав владельца поселения.`);
  }
  await unit.update({ "system.campaign": false, "system.supplies": 0 });
}

/**
 * Осадить поселение (отряд в походе): отряд — в осаде поселения; поля и промыслы там стоят, купцы и новые семьи не
 * приходят, одобрение падает каждый месяц. Битва у стен — с укреплениями поселения.
 */
export async function besiege(unit, target) {
  if (!unit.isOwner) return refuse(`Повести «${unit.name}» на осаду может владелец отряда.`);
  if (!unit.system.campaign) return refuse("Осадить можно только из похода.");
  if (target?.type !== "settlement" || target.uuid === unit.system.settlement) return null;
  if (unit.system.besieging) await liftSiege(unit);
  const [, res] = await Promise.all([
    unit.update({ "system.besieging": target.uuid }),
    asGM("siegeUpdate", { targetUuid: target.uuid, action: "add", unitUuid: unit.uuid })
  ]);
  if (!res?.ok) {
    await unit.update({ "system.besieging": "" }).catch(() => {});
    return null;
  }
  return res;
}

/** Снять осаду этого отряда (или всю — по поселению: liftSiege(null, settlement)). */
export async function liftSiege(unit, settlement = null) {
  const target = settlement ?? (unit?.system.besieging ? fromUuidSync(unit.system.besieging) : null);
  if (target?.type === "settlement") {
    const was = [...target.system.siege.units];
    const res = await asGM("siegeUpdate", {
      targetUuid: target.uuid,
      ...(settlement ? { action: "clear", uuids: was } : { action: "remove", unitUuid: unit.uuid })
    });
    if (!res?.ok) return null;
  }
  if (unit && (unit.isOwner || game.user?.isGM) && unit.system.besieging) {
    await unit.update({ "system.besieging": "" });
  }
  return true;
}

/** Отрядам из списка uuid, что ещё осаждают поселение town, — отметку осады снять (для не-ГМ — через activeGM). */
export async function clearBesieging(uuids, town) {
  const list = [...new Set((uuids ?? []).filter(Boolean))];
  if (!list.length) return;
  const targets = list.map(u => fromUuidSync(u)).filter(a => a?.type === "unit" && a.system.besieging === town);
  if (!targets.length) return;
  if (!game.user?.isGM && targets.some(a => !a.isOwner)) {
    await asGM("siegeUpdate", { targetUuid: town, action: "clearUnits", uuids: targets.map(a => a.uuid) });
    return;
  }
  const updates = targets.filter(a => a.isOwner).map(a => ({ _id: a.id, "system.besieging": "" }));
  if (updates.length) await Actor.implementation.updateDocuments(updates);
}

const siegeQueues = new Map();

/** Применить действие осады к поселению атомарно на activeGM. */
async function applySiegeAction(target, { action, unitUuid, extraUuids = [] }) {
  return serialByKey(siegeQueues, target.uuid, async () => {
    const cur = [...(target.system.siege?.units ?? [])];
    if (action === "clearUnits") {
      await clearBesieging(extraUuids, target.uuid);
      return { ok: true, units: cur };
    }
    const units = action === "clear" ? []
      : action === "add" ? [...new Set([...cur, unitUuid])]
      : cur.filter(u => u !== unitUuid);
    const data = { "system.siege.units": units, ...(units.length ? {} : { "system.siege.weeks": 0 }) };
    await target.update(data);
    if (action === "clear") {
      const allUuids = [...new Set([...cur, ...(Array.isArray(extraUuids) ? extraUuids : [])])];
      if (allUuids.length) await clearBesieging(allUuids, target.uuid);
    }
    return { ok: true, units };
  });
}

/** Бросить ступень обучения (потраченное не возвращается). */
export async function stopTraining(unit) {
  if (unit.system.research.node) await unit.update({ "system.research": { node: "", progress: 0 } });
}

/**
 * Неделя отрядов поселения (вызывает ход поселения): еда со склада, плата наёмникам из казны, тренировка (нужен плац
 * или казарма), боевой дух. Меняет данные поселения после недели (stock, wealth) — возвращает их и строки отчёта.
 */
export async function unitsWeek(settlement, { stock, wealth, drill, rand = Math.random }) {
  const units = settlementUnits(settlement);
  const lines = [];
  if (!units.length) return { stock, wealth, lines };
  const states = new Map(units.map(a => [a.id, unitState(a)]));
  const foods = new Map(units.map(a => [a.id, unitFood(states.get(a.id), rand)]));
  // Дома отряды едят со склада поселения, в походе — свои припасы (PLAN 4.203)
  const home = units.filter(a => !a.system.campaign);
  const needFood = home.reduce((s, a) => s + foods.get(a.id), 0);
  const food = Math.min(stock[FOOD] ?? 0, needFood);
  const fedHome = needFood ? food / needFood : 1;
  stock = { ...stock, [FOOD]: r1((stock[FOOD] ?? 0) - food) };
  const updates = [];
  for (const actor of units) {
    const u = states.get(actor.id);
    const pay = unitPay(u, rand);
    const paid = !pay || wealth >= pay;
    if (pay && paid) wealth = r3(wealth - pay);
    let fed = fedHome;
    const update = { _id: actor.id };
    if (actor.system.campaign) {
      const need = foods.get(actor.id);
      const eat = Math.min(actor.system.supplies, need);
      fed = need ? eat / need : 1;
      update["system.supplies"] = r1(actor.system.supplies - eat);
    }
    // Бежавший отряд теряет осаду ДО сброса флага routed, чтобы порядок хода в advanceAll не оставлял осаду
    if (actor.system.routed && actor.system.besieging) await liftSiege(actor);
    // В походе не тренируются: плаца нет
    const w = unitWeek(u, { fed, paid, drill: actor.system.campaign ? 0 : drill, rand });
    if (actor.system.campaign) w.notes.unshift(`в походе: припасов ${update["system.supplies"]}${fed < 1 ? " — кончились" : ""}`);
    Object.assign(update, { "system.training": w.training, "system.progress": w.progress, "system.morale": w.morale,
      "system.soldiers": w.soldiers, "system.routed": false, "system.xp": w.xp, "system.research": w.research, "system.upgrades": w.upgrades });
    updates.push(update);
    lines.push({ name: actor.name, notes: w.notes, food: foods.get(actor.id), pay });
  }
  await Actor.updateDocuments(updates);
  return { stock, wealth, lines, food: r1(needFood), fed: fedHome };
}

export { WEALTH };

const recruitQueues = new Map();

export async function handleArmyRecruit({ settlementUuid, origin, count, kind, name }, userId) {
  return serialByKey(recruitQueues, settlementUuid, async () => {
    const settlement = await fromUuid(settlementUuid);
    if (settlement?.type !== "settlement" || !userOwnsAny(userId, settlement)) return null;
    const rawCount = Number(count);
    const n = Number.isFinite(rawCount) ? Math.floor(rawCount) : 0;
    if (n <= 0 || n > 10000) return null;
    const plan = planRecruit(settlement, { origin, count: n });
    if (plan.error !== undefined) return null;
    const safeName = typeof name === "string" ? name.trim().slice(0, 80) : "";
    const data = newUnitData(settlement, { origin, soldiers: plan.soldiers, kind, name: safeName });
    await settlement.update(plan.update);
    const unit = await createUnit(settlement, data);
    // Лист — тому, кто набирал
    if (unit && userId !== game.user.id) broadcast("armyRecruited", { uuid: unit.uuid, userId }, { recipients: [userId] });
    return unit;
  });
}

const removingUnits = new Set();
const removeQueues = new Map();

export async function handleArmyRemove({ uuid, returnPeople }, userId) {
  if (!uuid || removingUnits.has(uuid)) return null;
  removingUnits.add(uuid);
  try {
    return await serialByKey(removeQueues, uuid, async () => {
      const unit = await fromUuid(uuid);
      if (unit?.type !== "unit" || !userOwnsAny(userId, unit)) return null;
      // Вернуть людей на склад/в семьи поселения можно только владельцу родного поселения (или ведущему)
      const canReturn = !!returnPeople && userOwnsAny(userId, unit.system.settlementActor);
      await dropUnit(unit, canReturn);
      return true;
    });
  } finally {
    removingUnits.delete(uuid);
  }
}

export async function handleSiegeUpdate({ targetUuid, action, unitUuid, uuids = [] }, userId) {
  const target = await fromUuid(targetUuid);
  if (target?.type !== "settlement") return null;
  const isGM = !!game.users.get(userId)?.isGM;
  if (action === "clearUnits") {
    if (!isGM) return null;
    return applySiegeAction(target, { action, extraUuids: uuids });
  }
  if (action === "clear") {
    if (!isGM) {
      const cur = [...(target.system.siege?.units ?? [])];
      if (!cur.length) return null;
      const resolved = await Promise.all(cur.map(u => fromUuid(u)));
      if (resolved.some(u => u?.type !== "unit" || !userOwnsAny(userId, u))) return null;
      return applySiegeAction(target, { action, extraUuids: [] });
    }
    return applySiegeAction(target, { action, extraUuids: uuids });
  }
  if (action !== "add" && action !== "remove") return null;
  const unit = await fromUuid(unitUuid);
  if (unit?.type !== "unit" || (!isGM && !userOwnsAny(userId, unit))) return null;
  if (action === "add" && target.uuid === unit.system.settlement) return null;
  return applySiegeAction(target, { action, unitUuid: unit.uuid });
}

export async function runUnitReadyMigrations() {
  if (!game.user.isGM || game.users.activeGM !== game.user) return;
  const updates = game.actors.filter(a => a.type === "unit" && !a.system.branches.length)
    .map(a => ({ _id: a.id, "system.branches": unitTree(a.system.kind) }));
  if (updates.length) await Actor.implementation.updateDocuments(updates);
  // Отряды, набранные вручную до 4.210: прототип и жетоны на сценах — связать с актёром
  const protos = game.actors.filter(a => a.type === "unit" && !a.prototypeToken.actorLink).map(a => ({ _id: a.id, "prototypeToken.actorLink": true }));
  if (protos.length) await Actor.implementation.updateDocuments(protos);
  for (const scene of game.scenes) {
    const toks = scene.tokens.filter(t => !t.actorLink && game.actors.get(t.actorId)?.type === "unit").map(t => ({ _id: t.id, actorLink: true }));
    if (toks.length) await scene.updateEmbeddedDocuments("Token", toks);
  }
}
