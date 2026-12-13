// Лёгкая оболочка листа отряда (PLAN 4.187, 4.198): тяжёлая реализация подгружается лениво из unit-sheet-impl.mjs.

import { ensureRareCss } from "../apps/lazy-ui.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

let implCls = null;
let implPromise = null;
function loadImpl() {
  if (implCls) return Promise.resolve(implCls);
  return (implPromise ??= import("./unit-sheet-impl.mjs").then(m => {
    implCls = m.UnitSheetImpl;
    for (const [k, desc] of Object.entries(Object.getOwnPropertyDescriptors(implCls.prototype))) {
      if (k !== "constructor" && !(k in UnitSheet.prototype)) {
        Object.defineProperty(UnitSheet.prototype, k, desc);
      }
    }
    return implCls;
  }));
}

const act = name => async function (event, target) {
  const Cls = implCls ?? await loadImpl();
  return Cls.DEFAULT_OPTIONS.actions[name].call(this, event, target);
};

export class UnitSheet extends HandlebarsApplicationMixin(ActorSheetV2) {

  static DEFAULT_OPTIONS = {
    classes: ["vedmak", "sheet", "actor", "settlement", "realm-sheet", "unit"],
    position: { width: 860, height: 820 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      unitTab: act("unitTab"),
      equip: act("equip"),
      drill: act("drill"),
      disband: act("disband"),
      clearCommander: act("clearCommander"),
      openActor: act("openActor"),
      battle: act("battle"),
      march: act("march"),
      returnHome: act("returnHome"),
      besiege: act("besiege"),
      liftSiege: act("liftSiege"),
      train: act("train"),
      stopTraining: act("stopTraining"),
      grant: act("grant"),
      treeEdit: act("treeEdit"),
      treeAdd: act("treeAdd"),
      treeDel: act("treeDel")
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/actor/unit-sheet.hbs", scrollable: [".rs-scroll"] }
  };

  tab = "unit";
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

  async _onDropActor(event, actor) {
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._onDropActor.call(this, event, actor);
  }
}
