// Лёгкая оболочка листа поселения (PLAN 4.183, 4.185, 4.198): тяжёлая реализация и справочники
// подгружаются лениво из settlement-sheet-impl.mjs только при первом открытии листа.

import { ensureRareCss } from "../apps/lazy-ui.mjs";
import { preloadSettlementConfig } from "../apps/lazy-realm.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

let implCls = null;
let implPromise = null;
function loadImpl() {
  if (implCls) return Promise.resolve(implCls);
  return (implPromise ??= Promise.all([import("./settlement-sheet-impl.mjs"), preloadSettlementConfig()]).then(([m]) => {
    implCls = m.SettlementSheetImpl;
    for (const [k, desc] of Object.entries(Object.getOwnPropertyDescriptors(implCls.prototype))) {
      if (k !== "constructor" && !(k in SettlementSheet.prototype)) {
        Object.defineProperty(SettlementSheet.prototype, k, desc);
      }
    }
    return implCls;
  }));
}

const act = name => async function (event, target) {
  const Cls = implCls ?? await loadImpl();
  return Cls.DEFAULT_OPTIONS.actions[name].call(this, event, target);
};

export class SettlementSheet extends HandlebarsApplicationMixin(ActorSheetV2) {

  static DEFAULT_OPTIONS = {
    classes: ["vedmak", "sheet", "actor", "settlement"],
    position: { width: 900, height: 860 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      settlementTab: act("settlementTab"),
      week: act("week"),
      build: act("build"),
      upgrade: act("upgrade"),
      demolish: act("demolish"),
      workers: act("workers"),
      wealth: act("wealth"),
      trade: act("trade"),
      tradeStep: act("tradeStep"),
      catalog: act("catalog"),
      editBuilding: act("editBuilding"),
      approval: act("approval"),
      addResource: act("addResource"),
      removeResource: act("removeResource"),
      recruit: act("recruit"),
      unitDrill: act("unitDrill"),
      openUnit: act("openUnit"),
      battle: act("battle"),
      library: act("library"),
      addRoute: act("addRoute"),
      removeRoute: act("removeRoute"),
      liftSiege: act("liftSiege"),
      decide: act("decide"),
      addEvent: act("addEvent"),
      removeModifier: act("removeModifier"),
      openChronicle: act("openChronicle"),
      moveChronicle: act("moveChronicle"),
      undoWeek: act("undoWeek"),
      saveTemplate: act("saveTemplate")
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/actor/settlement-sheet.hbs", scrollable: [".rs-scroll"] }
  };

  tab = "economy";
  showCatalog = false;
  tradeQty = 5;

  async render(...args) {
    await Promise.all([ensureRareCss(), loadImpl()]);
    return super.render(...args);
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._prepareContext.call(this, options, context);
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    await implCls?.prototype._onFirstRender?.call(this, context, options);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    await implCls?.prototype._onRender?.call(this, context, options);
  }

  async _onDrop(event) {
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._onDrop.call(this, event, e => super._onDrop(e));
  }

  async _onDropActor(event, actor) {
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._onDropActor.call(this, event, actor);
  }

  async _onDropItem(event, item) {
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._onDropItem.call(this, event, item);
  }
}
