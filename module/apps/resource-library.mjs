// Лёгкая оболочка Библиотеки ресурсов (PLAN 4.201): реализация подгружается лениво из resource-library-impl.mjs.

import { ensureRareCss } from "./lazy-ui.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Тип данных перетаскивания ресурса (лист поселения принимает его в _onDrop). */
export const RESOURCE_DRAG = "VedmakResource";

let implCls = null;
let implPromise = null;
function loadImpl() {
  if (implCls) return Promise.resolve(implCls);
  return (implPromise ??= import("./resource-library-impl.mjs").then(m => {
    implCls = m.ResourceLibraryImpl;
    for (const [k, desc] of Object.entries(Object.getOwnPropertyDescriptors(implCls.prototype))) {
      if (k !== "constructor" && !(k in ResourceLibrary.prototype)) {
        Object.defineProperty(ResourceLibrary.prototype, k, desc);
      }
    }
    return implCls;
  }));
}

const act = name => async function (event, target) {
  const Cls = implCls ?? await loadImpl();
  return Cls.DEFAULT_OPTIONS.actions[name].call(this, event, target);
};

export class ResourceLibrary extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-resources",
    classes: ["vedmak", "vedmak-dialog", "resource-library"],
    window: { title: "Библиотека ресурсов", icon: "fa-solid fa-boxes-stacked", resizable: true },
    position: { width: 780, height: 700 },
    actions: {
      add: act("add"),
      category: act("category"),
      create: act("create"),
      openItem: act("openItem")
    }
  };

  static PARTS = { body: { template: "systems/vedmak/templates/apps/resource-library.hbs", scrollable: [".rl-list"] } };

  static open(settlement = null) {
    const app = foundry.applications.instances.get("vedmak-resources") ?? new ResourceLibrary();
    if (settlement) app.target = settlement.uuid;
    app.render({ force: true });
    return app;
  }

  target = null;
  category = "";
  query = "";

  async render(...args) {
    await Promise.all([ensureRareCss(), loadImpl()]);
    return super.render(...args);
  }

  async _prepareContext(options) {
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._prepareContext.call(this, options);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    await implCls?.prototype._onRender?.call(this, context, options);
  }
}
