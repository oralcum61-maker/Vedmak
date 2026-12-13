// Лёгкая оболочка листа владения (`estate`, модуль #4): тяжёлая реализация подгружается лениво из estate-sheet-impl.mjs.

import { ensureRareCss } from "../apps/lazy-ui.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

let implCls = null;
let implPromise = null;
function loadImpl() {
  if (implCls) return Promise.resolve(implCls);
  return (implPromise ??= import("./estate-sheet-impl.mjs").then(m => {
    implCls = m.EstateSheetImpl;
    for (const [k, desc] of Object.entries(Object.getOwnPropertyDescriptors(implCls.prototype))) {
      if (k !== "constructor" && !(k in EstateSheet.prototype)) {
        Object.defineProperty(EstateSheet.prototype, k, desc);
      }
    }
    return implCls;
  }));
}

const act = name => async function (event, target) {
  const Cls = implCls ?? await loadImpl();
  return Cls.DEFAULT_OPTIONS.actions[name].call(this, event, target);
};

export class EstateSheet extends HandlebarsApplicationMixin(ActorSheetV2) {

  static DEFAULT_OPTIONS = {
    classes: ["vedmak", "sheet", "actor", "estate-sheet"],
    position: { width: 880, height: 740 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      switchTab: act("switchTab"),
      pickCompartment: act("pickCompartment"),
      addAddition: act("addAddition"),
      finishAddition: act("finishAddition"),
      deleteAddition: act("deleteAddition"),
      addFortification: act("addFortification"),
      finishFortification: act("finishFortification"),
      repairFortification: act("repairFortification"),
      deleteFortification: act("deleteFortification"),
      addTrap: act("addTrap"),
      toggleTrap: act("toggleTrap"),
      deleteTrap: act("deleteTrap"),
      addStaff: act("addStaff"),
      deleteStaff: act("deleteStaff"),
      linkStaffNpc: act("linkStaffNpc"),
      unlinkStaffNpc: act("unlinkStaffNpc"),
      openStaffNpc: act("openStaffNpc"),
      addOwner: act("addOwner"),
      removeOwner: act("removeOwner"),
      openOwner: act("openOwner"),
      resetBaseUpkeep: act("resetBaseUpkeep"),
      payUpkeep: act("payUpkeep"),
      rollHarvest: act("rollHarvest"),
      rollEvent: act("rollEvent"),
      buyAesthetic: act("buyAesthetic"),
      hostFeast: act("hostFeast"),
      investRuin: act("investRuin"),
      moveCompartment: act("moveCompartment"),
      itemEdit: act("itemEdit"),
      itemDelete: act("itemDelete"),
      rollMirror: act("rollMirror"),
      startSiege: act("startSiege"),
      editKpi: act("editKpi")
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/actor/estate-sheet.hbs", scrollable: [".vd-est-scroll"] }
  };

  estState = { tab: "overview", compartment: "general" };

  async render(...args) {
    await Promise.all([ensureRareCss(), loadImpl()]);
    return super.render(...args);
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._prepareContext.call(this, options, context);
  }

  async _onDropItem(event, item) {
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._onDropItem.call(this, event, item);
  }

  async _onDropActor(event, actor) {
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._onDropActor.call(this, event, actor);
  }

  async _onRender(context, options) {
    await super._onRender?.(context, options);
    await implCls?.prototype?._onRender?.call(this, context, options);
  }

  _processFormData(event, form, formData) {
    const data = super._processFormData(event, form, formData);
    return implCls?.prototype?._normalizeSubmitData
      ? implCls.prototype._normalizeSubmitData.call(this, data)
      : data;
  }
}
