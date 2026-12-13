// Ленивые точки входа и тонкие диспетчеры сокетов/хуков для Королевства (поселения, постройки, отряды, события, карта),
// Конструктора столкновений, Расследований и Моста карты Континента (vedmak-map).

import { registerGMHandler, registerLazyGMHandler, registerBroadcast } from "../core/sockets.mjs";
import { indexedBuildings } from "../data/actor/settlement.mjs";
import { registerLazyChatAction } from "../core/chat-actions.mjs";
import { compareRu } from "../util.mjs";
import { playSound } from "../fx/sounds.mjs";
import { priceOf, resourceIcon, orderCost, WEALTH } from "../config/settlement-core.mjs";
import { unitTree, kindBranch } from "../config/unit-upgrades.mjs";
import { priceLabel, buildingOf, canBuild, canResearch, lastWeek } from "../settlement/settlement-sync.mjs";
import { settlementUnits, canTrain } from "../army/army-sync.mjs";
import * as CONTINENT_GEO from "../map/continent-geo.mjs";
import {
  ensureRareCss, lazyOpenHandle, lazySettingsMenu,
  openBattleLazy, openBattleFromSceneLazy
} from "./lazy-ui.mjs";

const SYS = "vedmak";

/* -------------------------------------------------------------------------- */
/*  Поселения: справочник построек, движок, события, шаблоны, карта и звуки   */
/* -------------------------------------------------------------------------- */

let resourcesModPromise = null;
export function preloadResourcesConfig() {
  return (resourcesModPromise ??= import("../config/resources.mjs"));
}

let settlementCfgMod = null;
let settlementCfgPromise = null;
export function preloadSettlementConfig() {
  if (settlementCfgMod) return Promise.resolve(settlementCfgMod);
  return (settlementCfgPromise ??= Promise.all([
    import("../config/settlement.mjs"),
    preloadResourcesConfig()
  ]).then(([m]) => (settlementCfgMod = m)));
}

let settlementModPromise = null;
const loadSettlement = () => (settlementModPromise ??= Promise.all([
  import("../settlement/settlement.mjs"),
  preloadResourcesConfig()
]).then(([m]) => m));

let settlementEventsPromise = null;
const loadSettlementEvents = () => (settlementEventsPromise ??= import("../settlement/events.mjs"));

let settlementTemplatesPromise = null;
const loadSettlementTemplates = () => (settlementTemplatesPromise ??= import("../settlement/templates.mjs"));

let buildingsModPromise = null;
const loadBuildings = () => (buildingsModPromise ??= import("../settlement/buildings.mjs"));

/** Синхронный список шаблонов поселений (без импорта templates.mjs). */
export function settlementTemplatesList() {
  let all = {};
  try { all = game.settings.get(SYS, "settlementTemplates") ?? {}; } catch { /* настройки ещё нет */ }
  return Object.values(all).filter(t => t?.id).sort((a, b) => compareRu(a.name, b.name));
}

export function registerTemplateSettingLazy() {
  game.settings.register(SYS, "settlementTemplates", { scope: "world", config: false, type: Object, default: {} });
}

export const settlementTemplatesLazyApi = {
  registerTemplateSetting: registerTemplateSettingLazy,
  templates: settlementTemplatesList,
  templateOf: (...args) => loadSettlementTemplates().then(m => m.templateOf(...args)),
  saveTemplate: (...args) => loadSettlementTemplates().then(m => m.saveTemplate(...args)),
  deleteTemplate: (...args) => loadSettlementTemplates().then(m => m.deleteTemplate(...args)),
  createFromTemplate: (...args) => loadSettlementTemplates().then(m => m.createFromTemplate(...args)),
  askNewSettlement: (...args) => loadSettlementTemplates().then(m => m.askNewSettlement(...args))
};

/** Синхронное состояние поселения для условий событий (events.mjs). */
function eventStateSync(actor) {
  const sys = actor.system;
  const sum = sys.summary;
  return {
    month: sys.month, season: sys.calendar.season, siege: sys.siege.units.length > 0, approval: sys.approval,
    families: sys.families, militia: sys.militia, trade: sum.trade, control: sum.control, defense: sum.defense,
    keys: new Set(sys.buildings.filter(b => b.level >= 1).map(b => b.key))
  };
}

export const settlementEventsLazyApi = {
  eventState: eventStateSync,
  eventChance: () => { try { return Number(game.settings.get(SYS, "settlementEvents")); } catch { return 40; } },
  decide: (...args) => loadSettlementEvents().then(m => m.decide(...args)),
  autoResolve: (...args) => loadSettlementEvents().then(m => m.autoResolve(...args)),
  rollMonthEvent: (...args) => loadSettlementEvents().then(m => m.rollMonthEvent(...args)),
  makeDecision: (...args) => loadSettlementEvents().then(m => m.makeDecision(...args)),
  addEvent: (...args) => loadSettlementEvents().then(m => m.addEvent(...args)),
  postPending: (...args) => loadSettlementEvents().then(m => m.postPending(...args)),
  removeModifier: (...args) => loadSettlementEvents().then(m => m.removeModifier(...args)),
  decisionView: (...args) => loadSettlementEvents().then(m => m.decisionView(...args)),
  checkBase: (...args) => loadSettlementEvents().then(m => m.checkBase(...args)),
  canChoose: (...args) => loadSettlementEvents().then(m => m.canChoose(...args))
};

export const settlementConfigLazy = {
  priceOf,
  resourceIcon,
  orderCost,
  buildingItemData: key => {
    if (settlementCfgMod) return settlementCfgMod.buildingItemData(key);
    throw new Error("vedmak | Справочник построек ещё не загружен; дождитесь открытия листа или создания поселения.");
  }
};

export const settlementLazyApi = {
  priceLabel,
  buildingOf,
  canBuild,
  canResearch,
  lastWeek,
  buildingSource: (...args) => loadSettlement().then(m => m.buildingSource(...args)),
  createBuildings: (...args) => loadSettlement().then(m => m.createBuildings(...args)),
  build: (...args) => loadSettlement().then(m => m.build(...args)),
  upgrade: (...args) => loadSettlement().then(m => m.upgrade(...args)),
  research: (...args) => loadSettlement().then(m => m.research(...args)),
  cancelResearch: (...args) => loadSettlement().then(m => m.cancelResearch(...args)),
  placeOrder: (...args) => loadSettlement().then(m => m.placeOrder(...args)),
  cancelOrder: (...args) => loadSettlement().then(m => m.cancelOrder(...args)),
  addRoute: (...args) => loadSettlement().then(m => m.addRoute(...args)),
  removeRoute: (...args) => loadSettlement().then(m => m.removeRoute(...args)),
  trade: (...args) => loadSettlement().then(m => m.trade(...args)),
  demolish: (...args) => loadSettlement().then(m => m.demolish(...args)),
  setWorkers: (...args) => loadSettlement().then(m => m.setWorkers(...args)),
  setStock: (...args) => loadSettlement().then(m => m.setStock(...args)),
  moveWealth: (...args) => loadSettlement().then(m => m.moveWealth(...args)),
  advanceWeek: (...args) => loadSettlement().then(m => m.advanceWeek(...args)),
  advanceAll: (...args) => loadSettlement().then(m => m.advanceAll(...args)),
  askWeek: (...args) => loadSettlement().then(m => m.askWeek(...args)),
  weekPreview: (...args) => loadSettlement().then(m => m.weekPreview(...args)),
  undoWeek: (...args) => loadSettlement().then(m => m.undoWeek(...args)),
  reportHtml: (...args) => loadSettlement().then(m => m.reportHtml(...args)),
  archiveChronicle: (...args) => loadSettlement().then(m => m.archiveChronicle(...args)),
  moveChronicle: (...args) => loadSettlement().then(m => m.moveChronicle(...args)),
  openChronicle: (...args) => loadSettlement().then(m => m.openChronicle(...args)),
  weekCardData: (...args) => loadSettlement().then(m => m.weekCardData(...args)),
  events: settlementEventsLazyApi,
  templates: settlementTemplatesLazyApi,
  config: settlementConfigLazy
};

function refreshSettlementsLocal(uuids = null) {
  for (const a of game.actors ?? []) {
    if (a.type !== "settlement" || (uuids && !uuids.has(a.uuid))) continue;
    a.reset();
    if (a.sheet?.rendered) a.sheet.render();
  }
}

export function registerSettlementLazy() {
  registerGMHandler("settlementBuild", async (data, userId) => (await loadSettlement()).buildForUser(data, userId));
  registerGMHandler("settlementDemolish", async (data, userId) => (await loadSettlement()).demolishForUser(data, userId));

  // Постройки-актёры: пересчёт, стартовые постройки и ленивые миграции (только если в мире есть поселения/постройки)
  Hooks.once("ready", async () => {
    const hasRealm = game.actors.some(a => a.type === "settlement" || a.type === "building")
      || game.items.some(i => i.type === "building");
    if (!hasRealm) return;
    preloadSettlementConfig();
    refreshSettlementsLocal();
    try {
      const m = await loadBuildings();
      await m.migrateBuildingItems();
      await m.fillBuildingTrees();
      await m.syncBuildingDefense();
    } catch (err) { console.error("vedmak | перенос построек", err); }
  });

  const was = new Map();
  let pending = null;
  const queue = uuid => {
    if (!uuid) return;
    if (!pending) {
      pending = new Set();
      queueMicrotask(() => { const uuids = pending; pending = null; refreshSettlementsLocal(uuids); });
    }
    pending.add(uuid);
  };
  const touched = doc => {
    if (doc.type !== "building") return;
    if (doc.system.settlement) queue(doc.system.settlement);
    if (was.has(doc.id)) { queue(was.get(doc.id)); was.delete(doc.id); }
  };
  const managerTouched = (doc, changes) => {
    if (doc.type !== "character" || (changes && !["system.skills", "system.stats", "name"].some(k => foundry.utils.hasProperty(changes, k)))) return;
    // Аудит R3 (PERF-2): только постройки из индекса (в мире без построек — ничего не обходим)
    for (const b of indexedBuildings()) if (b.system.manager === doc.uuid) queue(b.system.settlement);
  };
  Hooks.on("preUpdateActor", (doc, changes) => {
    if (doc.type === "building" && foundry.utils.hasProperty(changes, "system.settlement")) was.set(doc.id, doc.system.settlement);
  });
  Hooks.on("createActor", (doc, options, userId) => {
    if (doc.type === "settlement" || doc.type === "building") {
      preloadSettlementConfig().catch(err => console.error("vedmak | settlement config", err));
    }
    touched(doc);
    if (doc.type === "settlement" && userId === game.user.id && options.vedmakStarter !== false && game.user.isGM) {
      loadBuildings().then(m => m.starterBuildings(doc)).catch(err => console.error("vedmak | стартовые постройки", err));
    }
  });
  Hooks.on("createItem", item => {
    if (item.type === "resource") preloadResourcesConfig().catch(err => console.error("vedmak | resources", err));
  });
  Hooks.on("updateActor", (doc, changes) => {
    touched(doc);
    managerTouched(doc, changes);
    if (doc.type === "settlement" && "ownership" in changes && game.users.activeGM === game.user) {
      const ownership = foundry.utils.deepClone(doc.ownership);
      const updates = doc.system.buildingActors.map(b => ({ _id: b.id, ownership }));
      if (updates.length) Actor.implementation.updateDocuments(updates, { diff: false, recursive: false });
    }
  });
  Hooks.on("deleteActor", doc => { touched(doc); managerTouched(doc); });

  // События месяца: тонкие хуки без загрузки events.mjs и config/settlement-events.mjs
  const known = new Map();
  Hooks.on("deleteActor", actor => known.delete(actor.id)); // аудит R3 (PERF-3)
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const f = message.getFlag(SYS, "settlementEvent");
    if (!f) return;
    const actor = fromUuidSync(f.uuid);
    const open = actor?.system.decisions.some(x => x.id === f.decision);
    const box = html.querySelector(".se-choices");
    if (!box) return;
    if (!open) { box.outerHTML = `<p class="note se-done">Решено.</p>`; return; }
    for (const b of box.querySelectorAll("button[data-se-choice]")) {
      if (!actor.isOwner) { b.disabled = true; b.dataset.tooltip = "Решает правитель — владелец поселения"; continue; }
      b.addEventListener("click", async ev => {
        ev.preventDefault();
        const btns = [...box.querySelectorAll("button")];
        btns.forEach(x => { x.disabled = true; });
        const { decide } = await loadSettlementEvents();
        const res = await decide(actor, f.decision, Number(b.dataset.seChoice));
        if (!res && actor.system.decisions.some(x => x.id === f.decision)) {
          btns.forEach(x => { x.disabled = false; });
        }
      });
    }
  });
  Hooks.on("updateActor", (actor, changes, _options, userId) => {
    if (actor.type !== "settlement" || !foundry.utils.hasProperty(changes, "system.decisions")) return;
    const ids = new Set(actor.system.decisions.map(d => d.id));
    for (const m of game.messages.contents.slice(-60)) {
      const f = m.getFlag(SYS, "settlementEvent");
      if (f?.uuid === actor.uuid && !ids.has(f.decision)) ui.chat?.updateMessage(m);
    }
    const seen = known.get(actor.id) ?? new Set();
    const fresh = actor.system.decisions.filter(d => !seen.has(d.id));
    if (userId !== game.user.id && fresh.length && !game.user.isGM && actor.isOwner) {
      loadSettlementEvents().then(m => m.notifyPending(actor, fresh));
    }
    known.set(actor.id, ids);
    ui.actors?.render();
  });
  Hooks.once("ready", () => {
    const toNotify = [];
    for (const a of game.actors) if (a.type === "settlement") {
      known.set(a.id, new Set(a.system.decisions.map(d => d.id)));
      if (a.system.decisions.length && !game.user.isGM && a.isOwner) toNotify.push(a);
    }
    if (toNotify.length) {
      loadSettlementEvents().then(m => { for (const a of toNotify) m.notifyPending(a); });
    }
  });
  Hooks.on("renderActorDirectory", (_app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    for (const a of game.actors) {
      if (a.type !== "settlement" || !a.system.decisions?.length) continue;
      const li = root?.querySelector(`[data-entry-id="${a.id}"]`);
      if (!li || li.querySelector(".vd-pending")) continue;
      const mark = document.createElement("i");
      mark.className = "vd-pending fa-solid fa-scroll";
      mark.dataset.tooltip = "Ждёт решения правителя";
      (li.querySelector(".entry-name, .document-name") ?? li).append(mark);
    }
  });

  // Звуки королевства по событиям документов (бывший realm-fx.mjs registerRealmFx)
  Hooks.on("preUpdateActor", (actor, changes, options) => {
    if (actor.type === "building") {
      options.vedmakRealm = { level: actor.system.level, ups: actor.system.upgrades.length, constructing: actor.system.constructing };
    } else if (actor.type === "settlement" && foundry.utils.hasProperty(changes, "system.week")) {
      options.vedmakRealm = { week: actor.system.week, month: actor.system.month };
    } else if (actor.type === "unit") {
      options.vedmakRealm = { training: actor.system.training, ups: actor.system.upgrades.length, rank: actor.system.rank };
    }
  });
  Hooks.on("updateActor", (actor, changes, options) => {
    if (!actor.isOwner) return;
    const wasState = options.vedmakRealm;
    if (actor.type === "settlement" && foundry.utils.hasProperty(changes, "system.week")) {
      playSound("ui-turn");
    } else if (actor.type === "building" && wasState) {
      if (actor.system.level > wasState.level || actor.system.upgrades.length > wasState.ups) playSound("ui-success", { delay: 350 });
    } else if (actor.type === "unit" && wasState) {
      if (actor.system.training > wasState.training || actor.system.upgrades.length > wasState.ups || actor.system.rank > wasState.rank) playSound("ui-success", { delay: 350 });
    }
  });
}

/* -------------------------------------------------------------------------- */
/*  Поселения на карте PIXI (fx/realm-map.mjs)                                */
/* -------------------------------------------------------------------------- */

let realmMapMod = null;
let realmMapPromise = null;
const loadRealmMap = () => (realmMapPromise ??= import("../fx/realm-map.mjs").then(m => (realmMapMod = m)));

export function drawRealmMapLazy() {
  if (realmMapMod) return realmMapMod.drawRealmMap();
  return loadRealmMap().then(m => m.drawRealmMap());
}

export function registerRealmMapLazy() {
  const townOfToken = token => {
    const a = game.actors.get(token?.document?.actorId ?? token?.actorId);
    return a?.type === "settlement" ? a : null;
  };
  const hasTownsOnScene = () => (canvas?.tokens?.placeables ?? []).some(t => !!townOfToken(t));
  const queueDraw = () => {
    if (realmMapMod) return realmMapMod.queueRealmMap();
    if (!hasTownsOnScene()) return;
    loadRealmMap().then(m => m.queueRealmMap());
  };

  game.settings.register(SYS, "realmMap", {
    name: "Королевство: поселения на карте",
    hint: "Над жетоном поселения — семьи, одобрение, казна и тревоги; между жетонами — стрелки караванов с грузом.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: val => {
      if (realmMapMod) return val ? realmMapMod.queueRealmMap() : realmMapMod.drawRealmMap();
      if (hasTownsOnScene()) loadRealmMap().then(m => (val ? m.queueRealmMap() : m.drawRealmMap()));
    }
  });

  const lastPos = new Map();
  Hooks.on("canvasReady", () => { lastPos.clear(); queueDraw(); });
  Hooks.on("canvasTearDown", () => { lastPos.clear(); realmMapMod?.resetRealmMap(); });
  const isRealm = doc => ["settlement", "building", "unit"].includes(doc?.type);
  for (const hook of ["createActor", "updateActor", "deleteActor"]) {
    Hooks.on(hook, doc => { if (isRealm(doc) && (hasTownsOnScene() || realmMapMod)) queueDraw(); });
  }
  Hooks.on("refreshToken", token => {
    if (!townOfToken(token)) return;
    const sig = `${Math.round(token.x)}|${Math.round(token.y)}|${token.w}|${token.h}|${token.visible ? 1 : 0}`;
    if (lastPos.get(token.id) === sig) return;
    lastPos.set(token.id, sig);
    queueDraw();
  });
  for (const hook of ["createToken", "deleteToken"]) {
    Hooks.on(hook, doc => {
      if (doc.parent === canvas.scene && (townOfToken(doc) || lastPos.has(doc.id))) {
        lastPos.delete(doc.id);
        loadRealmMap().then(m => m.queueRealmMap());
      }
    });
  }
}

/* -------------------------------------------------------------------------- */
/*  Войско и осада (army/army.mjs)                                            */
/* -------------------------------------------------------------------------- */

let armyModPromise = null;
const loadArmy = () => (armyModPromise ??= import("../army/army.mjs"));

export const armyLazyApi = {
  settlementUnits,
  canTrain,
  WEALTH,
  recruit: (...args) => loadArmy().then(m => m.recruit(...args)),
  disband: (...args) => loadArmy().then(m => m.disband(...args)),
  removeUnit: (...args) => loadArmy().then(m => m.removeUnit(...args)),
  equip: (...args) => loadArmy().then(m => m.equip(...args)),
  train: (...args) => loadArmy().then(m => m.train(...args)),
  marchOut: (...args) => loadArmy().then(m => m.marchOut(...args)),
  returnHome: (...args) => loadArmy().then(m => m.returnHome(...args)),
  besiege: (...args) => loadArmy().then(m => m.besiege(...args)),
  liftSiege: (...args) => loadArmy().then(m => m.liftSiege(...args)),
  clearBesieging: (...args) => loadArmy().then(m => m.clearBesieging(...args)),
  stopTraining: (...args) => loadArmy().then(m => m.stopTraining(...args)),
  unitsWeek: (...args) => loadArmy().then(m => m.unitsWeek(...args)),
  battle: openBattleLazy,
  battleAt: openBattleFromSceneLazy
};

export function registerArmyLazy() {
  registerGMHandler("armyRecruit", async (data, userId) => (await loadArmy()).handleArmyRecruit(data, userId));
  registerGMHandler("armyRemove", async (data, userId) => (await loadArmy()).handleArmyRemove(data, userId));
  registerGMHandler("siegeUpdate", async (data, userId) => (await loadArmy()).handleSiegeUpdate(data, userId));
  registerBroadcast("armyRecruited", ({ uuid, userId }, senderId) => {
    // Аудит R3 (SEC-17): открывать лист по рассылке только от ГМ
    if (userId !== game.user.id || !game.users.get(senderId)?.isGM) return;
    const open = () => fromUuidSync(uuid)?.sheet.render(true);
    if (fromUuidSync(uuid)) open(); else setTimeout(open, 500);
  });

  Hooks.on("preCreateActor", (actor, data) => {
    if (actor.type !== "unit") return;
    if (!data.system?.branches?.length) actor.updateSource({ "system.branches": unitTree(data.system?.kind ?? "infantry") });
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
    const needActors = game.actors.some(a => a.type === "unit" && (!a.system.branches.length || !a.prototypeToken.actorLink));
    const needTokens = !needActors && game.scenes.some(s => s.tokens.some(t => !t.actorLink && game.actors.get(t.actorId)?.type === "unit"));
    if (needActors || needTokens) await (await loadArmy()).runUnitReadyMigrations();
  });

  // Осада на карте: грузит army.mjs и realm-dialog.mjs только если отряд в походе подошёл к чужому поселению
  const declined = new Set();
  const asking = new Set();
  Hooks.on("moveToken", async (tokenDoc, movement, _options, user) => {
    if ((user?.id ?? user) !== game.user.id) return;
    const unit = tokenDoc.actor;
    if (unit?.type !== "unit" || !unit.system.campaign || unit.system.besieging || !unit.isOwner) return;
    const scene = tokenDoc.parent;
    const size = scene.grid.size ?? 100;
    const reach = size * 2;
    const at = movement?.destination ?? tokenDoc;
    const myLvl = at.level ?? tokenDoc.level ?? null;
    const c = { x: at.x + (tokenDoc.width * size) / 2, y: at.y + (tokenDoc.height * size) / 2 };
    const townOf = t => game.actors.get(t.actorId) ?? t.actor;
    const near = scene.tokens.find(t => townOf(t)?.type === "settlement" && townOf(t).uuid !== unit.system.settlement
      && (!myLvl || !t.level || t.level === myLvl)
      && Math.hypot(t.x + (t.width * size) / 2 - c.x, t.y + (t.height * size) / 2 - c.y) <= reach + (Math.max(t.width, t.height) * size) / 2);
    if (!near) { for (const k of [...declined]) if (k.startsWith(unit.uuid)) declined.delete(k); return; }
    const town = townOf(near);
    const key = `${unit.uuid}|${town.uuid}`;
    if (declined.has(key) || asking.has(key)) return;
    asking.add(key);
    try {
      const [, { realmConfirm }, { besiege }] = await Promise.all([ensureRareCss(), import("./realm-dialog.mjs"), loadArmy()]);
      const ok = await realmConfirm("walls", {
        title: "Под стенами",
        head: { img: town.img, name: town.name, sub: ["под стенами", unit.name], danger: true },
        text: `«${unit.name}» подошёл к «${town.name}». Начать осаду?`
      });
      if (ok) await besiege(unit, town);
      else declined.add(key);
    } finally {
      asking.delete(key);
    }
  });
}

/* -------------------------------------------------------------------------- */
/*  Конструктор столкновений (apps/encounter-builder.mjs)                     */
/* -------------------------------------------------------------------------- */

let encounterModPromise = null;
const loadEncounter = () => (encounterModPromise ??= import("./encounter-builder.mjs"));

export function openEncounterBuilderLazy(opts = {}) {
  return lazyOpenHandle(() => Promise.all([ensureRareCss(), loadEncounter()]).then(([, m]) => m.openEncounterBuilder(opts)));
}

export const encounterLazyApi = {
  EncounterBuilder: lazySettingsMenu(() => loadEncounter().then(m => m.EncounterBuilder)),
  open: openEncounterBuilderLazy,
  evaluate: (...args) => loadEncounter().then(m => m.evaluateEncounter(...args)),
  spawn: (...args) => loadEncounter().then(m => m.spawnEncounter(...args))
};

/* -------------------------------------------------------------------------- */
/*  Расследования (investigation/investigation.mjs)                           */
/* -------------------------------------------------------------------------- */

let invModPromise = null;
const loadInv = () => (invModPromise ??= import("../investigation/investigation.mjs"));

export function registerInvestigationHandlersLazy() {
  registerGMHandler("invEvidence", async (data, userId) => (await loadInv()).handleInvEvidence(data, userId));
  registerGMHandler("invHint", async (data, userId) => (await loadInv()).handleInvHint(data, userId));
  registerGMHandler("invJoin", async (data, userId) => (await loadInv()).handleInvJoin(data, userId));
}

export const investigationLazyApi = {
  mysteries: () => { try { return foundry.utils.deepClone(game.settings.get(SYS, "mysteries")?.list ?? []); } catch { return []; } },
  saveMysteries: (...args) => loadInv().then(m => m.saveMysteries(...args)),
  newMystery: (...args) => loadInv().then(m => m.newMystery(...args)),
  newClue: (...args) => loadInv().then(m => m.newClue(...args)),
  newSuspect: (...args) => loadInv().then(m => m.newSuspect(...args)),
  resetDailyTries: (...args) => loadInv().then(m => m.resetDailyTries(...args)),
  placeCluePin: (...args) => loadInv().then(m => m.placeCluePin(...args)),
  evidenceCheck: (...args) => loadInv().then(m => m.evidenceCheck(...args)),
  interrogationDuel: (...args) => loadInv().then(m => m.interrogationDuel(...args)),
  deductionHint: (...args) => loadInv().then(m => m.deductionHint(...args)),
  obstacle: (...args) => loadInv().then(m => m.obstacle(...args)),
  restFocus: (...args) => loadInv().then(m => m.restFocus(...args)),
  setFocus: (...args) => loadInv().then(m => m.setFocus(...args)),
  open: (mysteryId = null) => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./investigation-app.mjs")]).then(([, m]) => m.InvestigationApp.open(mysteryId))),
  openClue: (mRef, cRef) => Promise.all([ensureRareCss(), import("./investigation-app.mjs")]).then(([, m]) => m.openClueByRef(mRef, cRef))
};

/* -------------------------------------------------------------------------- */
/*  Мост карты Континента (map/continent-bridge.mjs)                          */
/* -------------------------------------------------------------------------- */

let bridgeMod = null;
let bridgeModPromise = null;
const loadBridge = () => (bridgeModPromise ??= import("../map/continent-bridge.mjs").then(m => {
  bridgeMod = m;
  m.registerContinentBridge();
  Object.assign(continentLazyApi, m, {
    registerContinentBridge: () => Promise.resolve(m.registerContinentBridge())
  });
  return m;
}));

export const continentLazyApi = {
  ...CONTINENT_GEO,
  syncRegionFromRealm: (...args) => loadBridge().then(m => m.syncRegionFromRealm(...args)),
  openMapForageDialog: (...args) => loadBridge().then(m => m.openMapForageDialog(...args)),
  createMysteryFromContract: (...args) => loadBridge().then(m => m.createMysteryFromContract(...args)),
  spawnContractEncounter: (...args) => loadBridge().then(m => m.spawnContractEncounter(...args)),
  consumeTravelRations: (...args) => loadBridge().then(m => m.consumeTravelRations(...args)),
  detectPartyTravelPace: (...args) => (bridgeMod ? bridgeMod.detectPartyTravelPace(...args) : { paceKey: "ride", reason: "по умолчанию верхом" }),
  getSettlementMapSummary: (...args) => (bridgeMod ? bridgeMod.getSettlementMapSummary(...args) : null),
  openBiomeAmbushScene: (...args) => import("../map/biome-scenes.mjs").then(m => m.openBiomeAmbushScene(...args)),
  resolveBiomeScene: (...args) => import("../map/biome-scenes.mjs").then(m => m.resolveBiomeScene(...args)),
  openBiomeSceneConfigDialog: () => import("../map/biome-scenes.mjs").then(m => m.openBiomeSceneConfigDialog()),
  registerContinentBridge: () => loadBridge().then(m => m.registerContinentBridge())
};

export function registerContinentBridgeLazy() {
  registerLazyGMHandler("syncMapRegion", loadBridge);
  registerLazyGMHandler("finishContractHaggle", loadBridge);
  registerLazyChatAction("mapEncounterBuilder", loadBridge);
  registerLazyChatAction("mapBiomeAmbush", loadBridge);
  registerLazyChatAction("haggleContract", loadBridge);

  Hooks.once("ready", () => {
    if (game.modules.get("vedmak-map")?.active) {
      loadBridge();
    }
  });
}
