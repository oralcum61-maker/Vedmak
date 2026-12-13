// Лёгкая оболочка листа хранилища и умной лавки (`loot`): реализация и shop.mjs подгружаются лениво при открытии листа.

import { ensureRareCss } from "../apps/lazy-ui.mjs";
import { guardLockedActions } from "./view-only.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

const VIEW_ACTIONS = new Set([
  "take", "takeAll", "takeMoney", "itemEdit", "itemPost",
  "sellItem", "sellBatch", "orderRepair", "orderCraft", "claimOrder", "haggleVisit", "expandedHaggle"
]);

let implCls = null;
let implPromise = null;
function loadImpl() {
  if (implCls) return Promise.resolve(implCls);
  return (implPromise ??= import("./loot-sheet-impl.mjs").then(m => {
    implCls = m.LootSheetImpl;
    for (const [k, desc] of Object.entries(Object.getOwnPropertyDescriptors(implCls.prototype))) {
      if (k !== "constructor" && !(k in LootSheet.prototype)) {
        Object.defineProperty(LootSheet.prototype, k, desc);
      }
    }
    return implCls;
  }));
}

const act = name => async function (event, target) {
  const Cls = implCls ?? await loadImpl();
  return Cls.DEFAULT_OPTIONS.actions[name].call(this, event, target);
};

export class LootSheet extends HandlebarsApplicationMixin(ActorSheetV2) {

  static DEFAULT_OPTIONS = {
    classes: ["vedmak", "sheet", "actor", "storage"],
    position: { width: 690, height: 740 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      take: act("take"),
      takeAll: act("takeAll"),
      takeMoney: act("takeMoney"),
      splitCoins: act("splitCoins"),
      postToTable: act("postToTable"),
      itemEdit: act("itemEdit"),
      itemDelete: act("itemDelete"),
      itemPost: act("itemPost"),
      stockShop: act("stockShop"),
      sellItem: act("sellItem"),
      sellBatch: act("sellBatch"),
      orderRepair: act("orderRepair"),
      orderCraft: act("orderCraft"),
      claimOrder: act("claimOrder"),
      cancelOrder: act("cancelOrder"),
      haggleVisit: act("haggleVisit"),
      expandedHaggle: act("expandedHaggle"),
      resetHaggle: act("resetHaggle")
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/actor/loot-sheet.hbs", scrollable: [".st-scroll"] }
  };

  get limitedView() {
    return !this.document.testUserPermission(game.user, "OBSERVER");
  }

  async render(...args) {
    await Promise.all([ensureRareCss(), loadImpl()]);
    return super.render(...args);
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._prepareContext.call(this, options, context);
  }

  async _onRender(context, options) {
    await super._onRender?.(context, options);
    await implCls?.prototype._onRender?.call(this, context, options);
  }

  _attachFrameListeners() {
    super._attachFrameListeners();
    guardLockedActions(this, VIEW_ACTIONS);
    if (this.element.dataset.vdLootSearchGuard) return;
    this.element.dataset.vdLootSearchGuard = "1";
    this.element.addEventListener("change", event => {
      if (event.target instanceof Element && event.target.matches("input[data-loot-search]")) {
        event.stopPropagation();
      }
    }, true);
    this.element.addEventListener("keydown", event => {
      if (event.key === "Enter" && event.target instanceof Element && event.target.matches("input[data-loot-search]")) {
        event.preventDefault();
      }
    });
  }

  _canDragDrop() {
    return !this.limitedView;
  }

  async _onDropItem(event, item) {
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._onDropItem.call(this, event, item, (e, i) => super._onDropItem(e, i));
  }
}
