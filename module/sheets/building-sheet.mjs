// Лёгкая оболочка листа постройки (PLAN 4.198): тяжёлая реализация подгружается лениво из building-sheet-impl.mjs.

import { ensureRareCss } from "../apps/lazy-ui.mjs";
import { preloadSettlementConfig } from "../apps/lazy-realm.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

let implCls = null;
let implPromise = null;
function loadImpl() {
  if (implCls) return Promise.resolve(implCls);
  return (implPromise ??= Promise.all([import("./building-sheet-impl.mjs"), preloadSettlementConfig()]).then(([m]) => {
    implCls = m.BuildingSheetImpl;
    for (const [k, desc] of Object.entries(Object.getOwnPropertyDescriptors(implCls.prototype))) {
      if (k !== "constructor" && !(k in BuildingSheet.prototype)) {
        Object.defineProperty(BuildingSheet.prototype, k, desc);
      }
    }
    return implCls;
  }));
}

const act = name => async function (event, target) {
  const Cls = implCls ?? await loadImpl();
  return Cls.DEFAULT_OPTIONS.actions[name].call(this, event, target);
};

export class BuildingSheet extends HandlebarsApplicationMixin(ActorSheetV2) {

  static DEFAULT_OPTIONS = {
    classes: ["vedmak", "sheet", "actor", "settlement", "realm-sheet", "building"],
    position: { width: 880, height: 820 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      buildingTab: act("buildingTab"),
      research: act("research"),
      cancelResearch: act("cancelResearch"),
      grant: act("grant"),
      treeEdit: act("treeEdit"),
      treeAdd: act("treeAdd"),
      treeDel: act("treeDel"),
      openActor: act("openActor"),
      clearManager: act("clearManager"),
      cancelOrder: act("cancelOrder"),
      editLevel: act("editLevel"),
      blAdd: act("blAdd"),
      blDelete: act("blDelete"),
      blLevelAdd: act("blLevelAdd"),
      blLevelDelete: act("blLevelDelete")
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/actor/building-sheet.hbs", scrollable: [".rs-scroll"] }
  };

  tab = "overview";
  editing = null;
  treeEdit = false;

  async render(...args) {
    await Promise.all([ensureRareCss(), loadImpl()]);
    return super.render(...args);
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._prepareContext.call(this, options, context);
  }

  _processFormData(event, form, formData) {
    const data = super._processFormData(event, form, formData);
    return implCls ? implCls.prototype._patchFormData.call(this, data) : data;
  }

  async _onRender(context, options) {
    await super._onRender?.(context, options);
    await implCls?.prototype._onRender?.call(this, context, options);
  }

  async _onDropItem(event, item) {
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._onDropItem.call(this, event, item);
  }

  async _onDropActor(event, actor) {
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._onDropActor.call(this, event, actor);
  }
}
