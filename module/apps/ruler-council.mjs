// Лёгкая оболочка Совета правителя (PLAN 4.203): кнопка в боковой панели и тревоги работают на старте,
// а тяжёлая реализация окна подгружается лениво из ruler-council-impl.mjs при первом открытии.

import { esc } from "../util.mjs";
import { setWorldSetting } from "../core/sockets.mjs";
import { townAlerts } from "../settlement/alerts.mjs";
import { ensureRareCss } from "./lazy-ui.mjs";
import { preloadSettlementConfig } from "./lazy-realm.mjs";

export { townAlerts };

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const SYS = "vedmak";

/** UUID поселений совета (настройка мира). */
export function councilIds() {
  try { return game.settings.get(SYS, "councilTowns") ?? []; } catch { return []; }
}

/** Поселения совета, которые видит пользователь, — в порядке добавления. */
export function councilTowns() {
  return councilIds().map(id => fromUuidSync(id)).filter(a => a?.type === "settlement" && a.visible);
}

export async function setCouncil(ids) {
  if (!game.user.isGM) return;
  await setWorldSetting("councilTowns", [...new Set(ids)]);
}

/** Добавить поселения в совет (только ведущий). */
export async function addToCouncil(...actors) {
  if (!game.user.isGM) return;
  const add = actors.filter(a => a?.type === "settlement").map(a => a.uuid);
  if (add.length) await setCouncil([...councilIds(), ...add]);
}

let implCls = null;
let implPromise = null;
function loadImpl() {
  if (implCls) return Promise.resolve(implCls);
  return (implPromise ??= Promise.all([import("./ruler-council-impl.mjs"), preloadSettlementConfig()]).then(([m]) => {
    implCls = m.RulerCouncilImpl;
    for (const [k, desc] of Object.entries(Object.getOwnPropertyDescriptors(implCls.prototype))) {
      if (k !== "constructor" && !(k in RulerCouncil.prototype)) {
        Object.defineProperty(RulerCouncil.prototype, k, desc);
      }
    }
    return implCls;
  }));
}

const act = name => async function (event, target) {
  const Cls = implCls ?? await loadImpl();
  return Cls.DEFAULT_OPTIONS.actions[name].call(this, event, target);
};

export class RulerCouncil extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-council",
    classes: ["vedmak", "vedmak-dialog", "ruler-council"],
    window: { title: "Совет правителя", icon: "fa-solid fa-crown", resizable: true },
    position: { width: 980, height: 720 },
    actions: {
      openActor: act("openActor"),
      week: act("week"),
      weekAll: act("weekAll"),
      newTown: act("newTown"),
      addTown: act("addTown"),
      removeTown: act("removeTown"),
      worldCheck: act("worldCheck"),
      openBattle: act("openBattle"),
      openResources: act("openResources")
    }
  };

  static PARTS = { body: { template: "systems/vedmak/templates/apps/ruler-council.hbs", scrollable: [".rc-list"] } };

  static open() {
    const app = foundry.applications.instances.get("vedmak-council") ?? new RulerCouncil();
    app.render({ force: true });
    return app;
  }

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

/** Кнопка «Совет правителя» в боковой панели актёров. */
export function registerCouncilUi() {
  game.settings.register(SYS, "councilTowns", {
    name: "Поселения совета правителя", scope: "world", config: false, type: Array, default: [],
    onChange: () => {
      const app = foundry.applications.instances.get("vedmak-council"); if (app?.rendered) app.render();
      for (const btn of document.querySelectorAll(".vd-council")) paintAlerts(btn);
    }
  });
  Hooks.on("renderActorDirectory", (app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector(".directory-header .header-actions") ?? root?.querySelector(".directory-header");
    if (!header || header.querySelector(".vd-council")) return;
    if (!councilTowns().length && !game.user.isGM) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-council";
    btn.innerHTML = '<i class="fa-solid fa-crown"></i> Совет правителя';
    btn.addEventListener("click", () => RulerCouncil.open());
    header.append(btn);
    paintAlerts(btn);
  });
  const again = foundry.utils.debounce(() => {
    const app = foundry.applications.instances.get("vedmak-council"); if (app?.rendered) app.render();
    for (const btn of document.querySelectorAll(".vd-council")) paintAlerts(btn);
  }, 200);
  Hooks.on("deleteActor", doc => {
    if (doc.type === "settlement" && game.user.isGM && game.users.activeGM?.isSelf && councilIds().includes(doc.uuid)) {
      setCouncil(councilIds().filter(x => x !== doc.uuid)).catch(err => console.warn("vedmak | councilTowns", err));
    }
  });
  for (const hook of ["updateActor", "createActor", "deleteActor"]) Hooks.on(hook, doc => { if (["settlement", "building", "unit", "estate"].includes(doc.type)) again(); });
}

/** Тревоги королевства (PLAN 4.242): по видимым поселениям. */
export function realmAlerts() {
  return councilTowns().flatMap(a => townAlerts(a).map(t => `${a.name}: ${t}`));
}

/** Значок тревог на кнопке Совета. */
function paintAlerts(btn) {
  const list = realmAlerts();
  let badge = btn.querySelector(".vd-council-badge");
  if (!list.length) { badge?.remove(); btn.removeAttribute("data-tooltip"); return; }
  if (!badge) { badge = document.createElement("b"); badge.className = "vd-council-badge"; btn.append(badge); }
  badge.textContent = String(list.length);
  btn.dataset.tooltip = list.map(esc).join("<br>");
}
