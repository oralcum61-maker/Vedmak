// Действия ополчений и армий (PLAN 4.187): набор (из Ополчения, из семей, наёмники), роспуск, снаряжение со склада
// поселения (оружие и броня — отдельно, PLAN 4.198), командир, обучение (ступени веток неделями на плацу), неделя отрядов
// поселения (еда, плата, тренировка, опыт, боевой дух). Битва — apps/battle-app.mjs.

import { UNIT_KINDS, TRAINING, ORIGINS, FAMILY_SOLDIERS, MERCENARY, MAX_GEAR, GEAR } from "../config/army.mjs";
import { FOOD, WEALTH } from "../config/settlement.mjs";
import { RANKS, unitTree, kindBranch } from "../config/unit-upgrades.mjs";
import { unitState, unitWeek, equipCost, unitFood, unitPay, unitNodes } from "./rules.mjs";
import { asGM, registerGMHandler, userOwnsAny, broadcast, registerBroadcast } from "../combat/common.mjs";
import { playSound } from "../fx/sounds.mjs";
import { refuse, serialByKey } from "../util.mjs";
import { realmConfirm } from "../apps/realm-dialog.mjs";

const r3 = n => Math.round(n * 1000) / 1000;
const r1 = n => Math.round(n * 10) / 10;

/** Отряды поселения. */
export function settlementUnits(settlement) {
  return game.actors.filter(a => a.type === "unit" && a.system.settlement === settlement.uuid);
}

/** Сложить одинаковые ресурсы в списке цены (оружие и броня могут требовать один ресурс, например Железо). */
function mergeCost(cost) {
  const byRes = new Map();
  for (const c of cost) byRes.set(c.resource, r1((byRes.get(c.resource) ?? 0) + c.qty));
  return [...byRes].map(([resource, qty]) => ({ resource, qty }));
}

/** Хватает ли склада поселения на список [{resource, qty}]: null — да, иначе строка «чего не хватает». */
function missing(settlement, cost) {
  const stock = settlement.system.stockMap;
  const miss = mergeCost(cost).filter(c => (stock[c.resource] ?? 0) < c.qty)
    .map(c => `${c.resource} ${r1(c.qty - (stock[c.resource] ?? 0))}`);
  return miss.length ? miss.join(", ") : null;
}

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
    await asGM("armyRecruit", { settlementUuid: settlement.uuid, origin, count, kind, name });
    if (origin === "mercenary") playSound("ui-coin");
    ui.notifications.info(`«${data.name}» набран — отряд появится в папке «Войско».`);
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
 * Убрать отряд (роспуск — с возвратом людей в поселение, удаление — без). Удалять актёров игроку Foundry не даёт:
 * роспуск у игрока возвращал людей, а удаление падало — бойцы удваивались. У игрока это делает ведущий.
 */
export async function removeUnit(unit, { returnPeople = false } = {}) {
  const home = unit.system.settlementActor;
  const needHome = returnPeople && home && !home.isOwner;
  if (!needHome && (game.user.isGM || (game.user.can("ACTOR_CREATE") && unit.canUserModify(game.user, "delete")))) {
    return dropUnit(unit, returnPeople);
  }
  if (!game.users.activeGM) return refuse("Убрать отряд можно, когда ведущий в игре.");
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
  const miss = missing(home, node.cost);
  return miss ? { ok: false, why: `На складе не хватает: ${miss}.` } : { ok: true, node };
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
  if (home && need) {
    if (!home.isOwner) return refuse(`Брать припасы со склада «${home.name}» может владелец поселения.`);
    const have = home.system.stockMap[FOOD] ?? 0;
    if (have < need) return refuse(`На складе «${home.name}» еды ${have}, нужно ${need}.`);
    await home.update({ [`system.stock.${FOOD}`]: r1(have - need) });
  }
  await unit.update({ "system.campaign": true, "system.drilling": false, "system.supplies": r1(unit.system.supplies + need) });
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
  if (target?.type !== "settlement" || target.uuid === unit.system.settlement) return;
  if (unit.system.besieging) await liftSiege(unit);
  await updateSiege(target, { action: "add", unitUuid: unit.uuid });
  await unit.update({ "system.besieging": target.uuid });
}

/** Снять осаду этого отряда (или всю — по поселению: liftSiege(null, settlement)). */
export async function liftSiege(unit, settlement = null) {
  const target = settlement ?? (unit?.system.besieging ? fromUuidSync(unit.system.besieging) : null);
  if (target?.type === "settlement") {
    const was = [...target.system.siege.units];
    await updateSiege(target, settlement ? { action: "clear" } : { action: "remove", unitUuid: unit.uuid });
    if (settlement) await clearBesieging(was, target.uuid);
  }
  if (unit) await unit.update({ "system.besieging": "" });
}

/** Отрядам из списка uuid, что ещё осаждают поселение town, — отметку осады снять (свои — сразу, разом). */
export async function clearBesieging(uuids, town) {
  const updates = uuids.map(u => fromUuidSync(u)).filter(a => a?.type === "unit" && a.isOwner && a.system.besieging === town)
    .map(a => ({ _id: a.id, "system.besieging": "" }));
  if (updates.length) await Actor.implementation.updateDocuments(updates);
}

const siegeQueues = new Map();

/** Применить действие осады к поселению атомарно: своё — сразу, чужое — через ведущего. */
async function applySiegeAction(target, { action, unitUuid }) {
  return serialByKey(siegeQueues, target.uuid, async () => {
    const cur = [...(target.system.siege?.units ?? [])];
    const units = action === "clear" ? []
      : action === "add" ? [...new Set([...cur, unitUuid])]
      : cur.filter(u => u !== unitUuid);
    const data = { "system.siege.units": units, ...(units.length ? {} : { "system.siege.weeks": 0 }) };
    await target.update(data);
  });
}

async function updateSiege(target, payload) {
  if (target.isOwner) return applySiegeAction(target, payload);
  return asGM("siegeUpdate", { targetUuid: target.uuid, ...payload });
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

/**
 * Дерево обучения (PLAN 4.198): новый отряд получает его сам; смена рода войск меняет ветку рода (освоенное в ней
 * забывается); отрядам, набранным до обучения, ведущий проставляет дерево при загрузке мира.
 */
export function registerUnitHooks() {
  // Набор игроком-правителем: проверка, списание и создание отряда идут атомарно на клиенте ведущего
  registerGMHandler("armyRecruit", async ({ settlementUuid, origin, count, kind, name }, userId) => serialByKey(recruitQueues, settlementUuid, async () => {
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
    if (unit && userId !== game.user.id) broadcast("armyRecruited", { uuid: unit.uuid, userId });
    return unit;
  }));
  registerGMHandler("armyRemove", async ({ uuid, returnPeople }, userId) => {
    const unit = await fromUuid(uuid);
    if (unit?.type !== "unit" || !userOwnsAny(userId, unit)) return;
    // Вернуть людей на склад/в семьи поселения можно только владельцу родного поселения (или ведущему)
    const canReturn = !!returnPeople && userOwnsAny(userId, unit.system.settlementActor);
    await dropUnit(unit, canReturn);
  });
  registerBroadcast("armyRecruited", ({ uuid, userId }) => {
    if (userId !== game.user.id) return;
    const open = () => fromUuidSync(uuid)?.sheet.render(true);
    // Рассылка может обогнать сам документ — тогда чуть позже
    if (fromUuidSync(uuid)) open(); else setTimeout(open, 500);
  });
  registerGMHandler("siegeUpdate", async ({ targetUuid, action, unitUuid }, userId) => {
    const target = await fromUuid(targetUuid);
    if (target?.type !== "settlement") return;
    const isGM = !!game.users.get(userId)?.isGM;
    if (action === "clear") {
      if (!isGM && !userOwnsAny(userId, target)) return;
      return applySiegeAction(target, { action: "clear" });
    }
    if (action !== "add" && action !== "remove") return;
    const unit = await fromUuid(unitUuid);
    if (unit?.type !== "unit" || (!isGM && !userOwnsAny(userId, unit))) return;
    if (action === "add" && target.uuid === unit.system.settlement) return;
    return applySiegeAction(target, { action, unitUuid: unit.uuid });
  });
  Hooks.on("preCreateActor", (actor, data) => {
    if (actor.type !== "unit") return;
    if (!data.system?.branches?.length) actor.updateSource({ "system.branches": unitTree(data.system?.kind ?? "infantry") });
    // Жетон отряда всегда связан с актёром (PLAN 4.210): потери и дух из битвы — на жетоне те же, что на листе
    actor.updateSource({ "prototypeToken.actorLink": true });
  });
  Hooks.on("preCreateToken", (token, data) => {
    if (token.actor?.type === "unit" && !data.actorLink && game.actors.get(data.actorId)) token.updateSource({ actorLink: true });
  });
  Hooks.on("preUpdateActor", (actor, changes) => {
    const kind = foundry.utils.getProperty(changes, "system.kind");
    if (actor.type !== "unit" || !kind || kind === actor.system.kind) return;
    const old = new Set((actor.system.branches.find(b => b.id === "kind")?.nodes ?? []).map(n => n.id));
    const branches = foundry.utils.deepClone(actor._source.system.branches).filter(b => b.id !== "kind");
    branches.push(kindBranch(kind));
    foundry.utils.setProperty(changes, "system.branches", branches);
    foundry.utils.setProperty(changes, "system.upgrades", actor.system.upgrades.filter(id => !old.has(id)));
    if (old.has(actor.system.research.node)) foundry.utils.setProperty(changes, "system.research", { node: "", progress: 0 });
  });
  Hooks.once("ready", async () => {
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
  });
}

/**
 * Отряд на карте (PLAN 4.203): жетон отряда в походе подошёл вплотную (две клетки) к жетону чужого поселения — тому, кто
 * двигал, предлагается осада.
 */
export function registerMapSiege() {
  const declined = new Set();
  const asking = new Set();
  Hooks.on("moveToken", async (tokenDoc, movement, options, user) => {
    // Четвёртый аргумент — пользователь (документ), не его id
    if ((user?.id ?? user) !== game.user.id) return;
    const unit = tokenDoc.actor;
    if (unit?.type !== "unit" || !unit.system.campaign || unit.system.besieging || !unit.isOwner) return;
    const scene = tokenDoc.parent;
    const reach = (scene.grid.size ?? 100) * 2;
    // В хуке документ ещё на старом месте — середина по концу пути; поселение — актёр мира (жетон может быть не связан)
    const size = scene.grid.size ?? 100;
    const at = movement?.destination ?? tokenDoc;
    const c = { x: at.x + (tokenDoc.width * size) / 2, y: at.y + (tokenDoc.height * size) / 2 };
    const townOf = t => game.actors.get(t.actorId) ?? t.actor;
    const near = scene.tokens.find(t => townOf(t)?.type === "settlement" && townOf(t).uuid !== unit.system.settlement
      && Math.hypot(t.x + (t.width * size) / 2 - c.x, t.y + (t.height * size) / 2 - c.y) <= reach + (Math.max(t.width, t.height) * size) / 2);
    if (!near) { for (const k of [...declined]) if (k.startsWith(unit.uuid)) declined.delete(k); return; }
    const town = townOf(near);
    // Отказались — не спрашивать на каждом шаге у тех же стен (пока отряд не отойдёт); вопрос открыт — второго не надо
    const key = `${unit.uuid}|${town.uuid}`;
    if (declined.has(key) || asking.has(key)) return;
    asking.add(key);
    const ok = await realmConfirm("walls", { title: "Под стенами", head: { img: town.img, name: town.name, sub: ["под стенами", unit.name], danger: true }, text: `«${unit.name}» подошёл к «${town.name}». Начать осаду?` })
      .finally(() => asking.delete(key));
    if (ok) await besiege(unit, town);
    else declined.add(key);
  });
}
