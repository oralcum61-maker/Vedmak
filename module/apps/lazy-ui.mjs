// Лёгкие точки входа для редких окон и стилей (Code-Splitting под Radmin VPN):
// регистрируют кнопки, хуки, ленивую загрузку vedmak-rare.min.css и меню настроек без жадной загрузки тяжёлых приложений при старте мира.

import { registerGMHandler, registerLazyGMHandler, registerBroadcast, resolveActor } from "../core/sockets.mjs";
import { registerLazyChatAction } from "../core/chat-actions.mjs";
import { esc, partyActors, renderTemplate, serialByKey, setting } from "../util.mjs";
import { ctEnabled } from "../config/combat-techniques.mjs";

const { ApplicationV2 } = foundry.applications.api;
const SYS = "vedmak";

/**
 * Кешированный ленивый загрузчик промиса с автосбросом при ошибке сети/импорта,
 * чтобы кратковременный обрыв связи не «ломал» кнопку до перезагрузки F5.
 */
export function cachedLoader(fn) {
  let promise = null;
  return () => {
    if (!promise) {
      promise = Promise.resolve().then(fn).catch(err => {
        promise = null;
        throw err;
      });
    }
    return promise;
  };
}

/* -------------------------------------------------------------------------- */
/*  Ленивая загрузка vedmak-rare.min.css (0 FOUC, идемпотентный промис)        */
/* -------------------------------------------------------------------------- */

let rareCssPromise = null;
let rareCssLoaded = false;

/**
 * Однократно подключить `styles/vedmak-rare.min.css` и дождаться загрузки.
 * Повторные вызовы возвращают тот же промис; после загрузки `isRareCssLoaded()` возвращает true.
 */
export function ensureRareCss() {
  if (rareCssPromise) return rareCssPromise;
  const existing = document.querySelector('link[data-vedmak-rare], link[href*="vedmak-rare.min.css"]');
  if (existing) {
    if (existing.sheet) {
      rareCssLoaded = true;
      rareCssPromise = Promise.resolve();
      return rareCssPromise;
    }
    rareCssPromise = new Promise(resolve => {
      existing.addEventListener("load", () => { rareCssLoaded = true; resolve(); }, { once: true });
      existing.addEventListener("error", () => { rareCssPromise = null; resolve(); }, { once: true });
    });
    return rareCssPromise;
  }
  rareCssPromise = new Promise(resolve => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    const rel = "systems/vedmak/styles/vedmak-rare.min.css";
    link.href = globalThis.foundry?.utils?.getRoute ? foundry.utils.getRoute(rel) : rel;
    link.dataset.vedmakRare = "1";
    link.onload = () => { rareCssLoaded = true; resolve(); };
    link.onerror = () => { link.remove(); rareCssPromise = null; resolve(); };
    document.head.append(link);
  });
  return rareCssPromise;
}

/**
 * Обернуть `Cls.prototype.render`, чтобы до первой отрисовки редкого листа/окна
 * обязательно подгрузился `vedmak-rare.min.css` (без вспышки нестилизованного DOM).
 */
export function withRareCss(Cls, extraLoader = null) {
  if (!Cls?.prototype || Cls.prototype._vdRareWrapped) return Cls;
  const origRender = Cls.prototype.render;
  if (typeof origRender !== "function") return Cls;
  Cls.prototype._vdRareWrapped = true;
  Cls.prototype.render = function (...args) {
    if (rareCssLoaded && !extraLoader) return origRender.apply(this, args);
    const waitAll = extraLoader
      ? Promise.all([ensureRareCss(), extraLoader()])
      : ensureRareCss();
    return waitAll.then(() => origRender.apply(this, args));
  };
  return Cls;
}

/** Подгрузить редкие стили, если в чате отрендерилась карточка редкого модуля (неделя поселения, битва, охота, экран ведущего). */
export function registerRareChatCssHook() {
  const RARE_CARD_SEL = ".vedmak-card.settlement-week, .vedmak-card.settlement-event, .vedmak-card.battle-round, .vedmak-card.hp-card, .vedmak-card.gs-reward-card, .vedmak-card .gmc-rows, .vedmak-card .gmt-lines, .vedmak-card.vd-cn-card, .vedmak-card.lifepath-roll, .vedmak-card .lp-chat-row, .vedmak-card .vd-chat-acts, .vedmak-card.vd-swarm-card, .vedmak-card.vd-tloot-card, .vedmak-card.vd-clock-card, .vedmak-card .vd-pcheck-live, .vedmak-card.eb-chat-card, .vedmak-card .vd-dt-report, .vedmak-card .vd-tc-ul, .vedmak-card .vd-tc-warn, .vedmak-card .inv-reveal";
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    if (!root) return;
    const vf = message?.flags?.[SYS];
    if (!rareCssLoaded && (vf || root.firstElementChild?.classList?.contains("vedmak-card"))) {
      if (root.querySelector?.(RARE_CARD_SEL)) ensureRareCss();
    }
    const promptState = vf?.gmPromptCheck;
    const oldPromptCard = promptState ? root.querySelector?.(".vedmak-card.gs-prompt-card") : null;
    if (oldPromptCard && (Array.isArray(promptState.heroes) || promptState.results)) {
      import("./gm-quick-actions.mjs").then(({ renderLivePromptCheckHtml }) => {
        if (!oldPromptCard.isConnected) return;
        const tpl = document.createElement("template");
        tpl.innerHTML = renderLivePromptCheckHtml(promptState);
        const fresh = tpl.content.firstElementChild;
        if (fresh) oldPromptCard.replaceWith(fresh);
      }).catch(() => {});
    }
  });
}

/* -------------------------------------------------------------------------- */
/*  Прокси-дескриптор для ленивого открытия окон (совместим с sync и await)    */
/* -------------------------------------------------------------------------- */

/**
 * Возвращает thenable-прокси, который при `await` разворачивается в реальный экземпляр окна,
 * а при синхронном использовании (например, `const app = open(); await wait(...); app.close()`)
 * прозрачно делегирует свойства и методы в загруженное окно (и ставит в очередь ранние вызовы).
 */
export function lazyOpenHandle(loader, { queuedMethods = [] } = {}) {
  const state = { app: null, tail: null };
  const queuedSet = new Set(["render", "close", ...queuedMethods]);
  const ready = Promise.resolve().then(loader).then(
    app => {
      state.app = app ?? null;
      return app;
    },
    err => {
      console.error("vedmak | ошибка ленивого открытия окна", err);
      throw err;
    }
  );
  state.tail = ready;
  return new Proxy({}, {
    get(_target, prop) {
      if (prop === "then") return (onFulfilled, onRejected) => state.tail.then(onFulfilled, onRejected);
      if (prop === "catch") return onRejected => state.tail.catch(onRejected);
      if (prop === "finally") return onFinally => state.tail.finally(onFinally);
      if (state.app) {
        const v = state.app[prop];
        return typeof v === "function" ? v.bind(state.app) : v;
      }
      if (prop === "rendered") return false;
      if (queuedSet.has(prop)) {
        return (...args) => {
          const next = state.tail.then(app => app?.[prop]?.(...args));
          state.tail = next.then(
            () => state.app,
            err => {
              console.error(`vedmak | ошибка отложенного вызова «${String(prop)}»`, err);
              if (!state.app) throw err;
              return state.app;
            }
          );
          return next;
        };
      }
      return undefined;
    },
    set(_target, prop, value) {
      if (state.app) { state.app[prop] = value; return true; }
      state.tail = state.tail.then(
        app => { if (app) app[prop] = value; return app; },
        err => {
          console.error(`vedmak | ошибка отложенной записи «${String(prop)}»`, err);
          throw err;
        }
      );
      return true;
    }
  });
}

/* -------------------------------------------------------------------------- */
/*  Ленивые меню настроек и конструктор-заглушка                               */
/* -------------------------------------------------------------------------- */

/**
 * Создать лёгкий класс-заглушку для `game.settings.registerMenu`: настоящий класс окна загружается
 * динамическим `import()` только когда ведущий нажимает кнопку меню в настройках.
 * `restricted` — окно меняет настройки мира (хоумрулы, валюты, школы, чистка): без права «Изменять настройки»
 * оно не открывается и через `game.vedmak` из консоли — Foundry скрывает такие меню, но класс доступен всем.
 */
export function lazySettingsMenu(loader, { restricted = false } = {}) {
  return class LazySettingsMenu extends ApplicationV2 {
    constructor(options = {}) {
      super(options);
      this._lazyOptions = options;
    }

    async render(...args) {
      if (restricted && !game.user?.can?.("SETTINGS_MODIFY")) {
        ui.notifications.warn("Эти настройки меняет только ведущий.");
        return this;
      }
      const [, AppClass] = await Promise.all([ensureRareCss(), loader()]);
      const targetId = this._lazyOptions?.id ?? AppClass.DEFAULT_OPTIONS?.id;
      const existing = targetId
        ? foundry.applications.instances.get(targetId)
        : null;
      const app = existing ?? new AppClass(this._lazyOptions);
      return app.render(...args);
    }
  };
}

/* -------------------------------------------------------------------------- */
/*  Игры в таверне и Расследования                                             */
/* -------------------------------------------------------------------------- */

/** Кнопка «Игры в таверне» в журнале и ленивый сокет `tavernUpdate` (грузит tavern-app.mjs только по требованию). */
export function registerTavernUiLazy() {
  registerGMHandler("tavernUpdate", async (data, userId) => {
    const { handleTavernUpdate } = await import("./tavern-app.mjs");
    return handleTavernUpdate(data, userId);
  }, {
    serialKey: data => resolveActor(data?.uuid)?.uuid ?? (data?.uuid ? String(data.uuid) : null)
  });

  Hooks.on("renderJournalDirectory", (_app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector(".directory-header .header-actions") ?? root?.querySelector(".directory-header");
    if (!header || header.querySelector(".vd-tavern")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-tavern";
    btn.innerHTML = '<i class="fa-solid fa-beer-mug-empty"></i> Игры в таверне';
    btn.addEventListener("click", () => Promise.all([ensureRareCss(), import("./tavern-app.mjs")]).then(([, m]) => m.TavernApp.open()));
    header.append(btn);
  });
}

/** Кнопка «Расследования» в журнале и автообновление открытого окна без жадной загрузки investigation-app.mjs. */
export function registerInvestigationUiLazy() {
  Hooks.on("renderJournalDirectory", (_app, html) => {
    if (!game.settings.get(SYS, "investigation")) return;
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector(".directory-header .header-actions") ?? root?.querySelector(".directory-header");
    if (!header || header.querySelector(".vd-investigation")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-investigation";
    btn.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i> Расследования';
    btn.addEventListener("click", () => Promise.all([ensureRareCss(), import("./investigation-app.mjs")]).then(([, m]) => m.InvestigationApp.open()));
    header.append(btn);
  });

  Hooks.on("updateActor", (actor, changes) => {
    if (actor.type !== "character" || !foundry.utils.hasProperty(changes, "system.focus")) return;
    const app = foundry.applications.instances.get("vedmak-investigation");
    if (!app?.rendered) return;
    const active = document.activeElement;
    if (active && app.element?.contains(active) && active.matches?.("input, textarea, select")) return;
    app.render();
  });
}

/* -------------------------------------------------------------------------- */
/*  Настройки системы (settings-ui.mjs)                                        */
/* -------------------------------------------------------------------------- */

const ensureSettingsUiLoaded = cachedLoader(() => import("./settings-ui.mjs").then(m => {
  m.registerSettingsUi();
  return m;
}));

/** Открыть окно настроек сразу на вкладке системы «Ведьмак: НРИ» (ленивая загрузка CSS и settings-ui.mjs). */
export async function openSystemSettingsLazy() {
  const [, m] = await Promise.all([ensureRareCss(), ensureSettingsUiLoaded()]);
  return m.openSystemSettings();
}

/** Открыть окно настройки хоумрула по id из реестра (PLAN 4.310): `game.vedmak.homebrews.open("medicsLedger")`. */
export async function openHomebrewLazy(featureId) {
  const m = await ensureSettingsUiLoaded();
  return m.openHomebrew(featureId);
}

/** Кнопка в боковой панели «Настройки» и обёртка SettingsConfig.render до первого показа. */
export function registerSettingsUiLazy() {
  Hooks.on("renderSettings", (_app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    const sec = root?.querySelector("section.settings");
    if (!sec || sec.querySelector(".vd-open-sys-settings")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-open-sys-settings";
    btn.innerHTML = `<i class="fa-solid fa-shield-halved" aria-hidden="true"></i> Настройки «${esc(game.system?.title ?? "Ведьмак: НРИ")}»`;
    btn.addEventListener("click", () => openSystemSettingsLazy());
    const configureBtn = sec.querySelector("button[data-app='configure']");
    if (configureBtn) configureBtn.before(btn);
    else sec.append(btn);
  });

  const SettingsConfigCls = foundry.applications?.settings?.SettingsConfig;
  if (SettingsConfigCls) withRareCss(SettingsConfigCls, ensureSettingsUiLoaded);
}

/* -------------------------------------------------------------------------- */
/*  Экран ведущего (gm-screen.mjs)                                             */
/* -------------------------------------------------------------------------- */

const loadGmScreen = cachedLoader(() => import("./gm-screen.mjs"));

export function openGmScreenLazy() {
  if (!game.user.isGM) return null;
  return lazyOpenHandle(() => Promise.all([ensureRareCss(), loadGmScreen()]).then(([, m]) => m.GmScreen.open()));
}

export function toggleGmScreenLazy() {
  const existing = foundry.applications.instances.get("vedmak-gm-screen");
  if (existing?.rendered) return existing.close();
  return openGmScreenLazy();
}

export const gmScreenLazyApi = {
  partyActors,
  GmScreen: lazySettingsMenu(() => loadGmScreen().then(m => m.GmScreen)),
  open: openGmScreenLazy,
  toggle: toggleGmScreenLazy,
  grantPartyReward: (...args) => loadGmScreen().then(m => m.grantPartyReward(...args)),
  rollBiomeEncounter: (...args) => loadGmScreen().then(m => m.rollBiomeEncounter(...args)),
  groupCheck: (...args) => loadGmScreen().then(m => m.groupCheck(...args)),
  drawDeep: (...args) => loadGmScreen().then(m => m.drawDeep(...args)),
  rollToGm: (...args) => loadGmScreen().then(m => m.rollToGm(...args))
};

export function registerGmScreenLazy() {
  game.settings.register(SYS, "gmNotes", { scope: "world", config: false, type: String, default: "" });
  registerLazyChatAction("gmRevealTable", loadGmScreen);
  registerLazyChatAction("gmCopyToSceneNotes", loadGmScreen);
  game.keybindings.register(SYS, "gmScreen", {
    name: "Экран ведущего",
    hint: "Открыть или закрыть экран ведущего: герои, тайные проверки, справочник, генераторы, заметки.",
    editable: [{ key: "KeyG", modifiers: ["Shift"] }],
    restricted: true,
    onDown: () => { toggleGmScreenLazy(); return true; }
  });
  Hooks.on("getSceneControlButtons", controls => {
    const tokens = controls.tokens ?? controls.token;
    if (!tokens?.tools || !game.user.isGM) return;
    tokens.tools.vedmakGmScreen = {
      name: "vedmakGmScreen", title: "Экран ведущего (Shift+G)", icon: "fa-solid fa-book-open-reader",
      order: 99, button: true, visible: true, onChange: () => openGmScreenLazy()
    };
  });
  Hooks.on("renderActorDirectory", (_app, html) => {
    if (!game.user.isGM) return;
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector(".directory-header .header-actions") ?? root?.querySelector(".directory-header");
    if (!header || header.querySelector(".vd-gm-screen")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-gm-screen";
    btn.dataset.tooltip = "Экран ведущего (Shift+G): герои, тайные проверки, справочник, генераторы, заметки";
    btn.innerHTML = '<i class="fa-solid fa-book-open-reader"></i> Экран ведущего';
    btn.addEventListener("click", () => toggleGmScreenLazy());
    header.append(btn);
  });
  let gmPartyTimer = null;
  const again = () => {
    const app = foundry.applications.instances.get("vedmak-gm-screen");
    if (!app?.rendered) return;
    clearTimeout(gmPartyTimer);
    gmPartyTimer = setTimeout(() => {
      gmPartyTimer = null;
      if (app.rendered) app.render({ parts: ["party"] });
    }, 120);
  };
  const GS_IGNORED = new Set(["notes", "biography", "lifepath", "details"]);
  const relevantActorChange = ch => {
    if (!ch || typeof ch !== "object") return true;
    const keys = Object.keys(ch);
    if (keys.length && keys.every(k => {
      if (k === "system") return Object.keys(ch.system ?? {}).every(sk => GS_IGNORED.has(sk));
      if (k.startsWith("system.")) return GS_IGNORED.has(k.split(".")[1]);
      if (k.startsWith("flags.vedmak.")) return k.includes("ipLog") || k.endsWith("packEdit");
      return false;
    })) return false;
    return true;
  };
  Hooks.on("updateActor", (doc, changes) => { if (doc.type === "character" && relevantActorChange(changes)) again(); });
  for (const hook of ["createActor", "deleteActor"]) Hooks.on(hook, doc => { if (doc.type === "character") again(); });
  for (const hook of ["createItem", "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
    Hooks.on(hook, doc => { if (doc.parent?.type === "character") again(); });
  }
}

/* -------------------------------------------------------------------------- */
/*  Каталог компендиумов (compendium-browser.mjs)                              */
/* -------------------------------------------------------------------------- */

let browserClass = null;
const loadCompendiumBrowser = cachedLoader(() => import("./compendium-browser.mjs").then(m => {
  browserClass = m.CompendiumBrowser;
  return m;
}));

const BROWSER_TAB_STUBS = [
  { id: "weapons", pack: "vedmak.weapons", docType: "Item", label: "Оружие" },
  { id: "armor", pack: "vedmak.armor", docType: "Item", label: "Броня" },
  { id: "gear", pack: "vedmak.gear", docType: "Item", label: "Снаряжение" },
  { id: "alchemy", pack: "vedmak.alchemy", docType: "Item", label: "Алхимия" },
  { id: "magic", pack: "vedmak.magic", docType: "Item", label: "Магия" },
  { id: "recipes", pack: "vedmak.recipes", docType: "Item", label: "Рецепты" },
  { id: "components", pack: "vedmak.components", docType: "Item", label: "Компоненты" },
  { id: "enhancements", pack: "vedmak.enhancements", docType: "Item", label: "Усиления" },
  { id: "bestiary", pack: "vedmak.bestiary", docType: "Actor", label: "Бестиарий", gmOnly: true },
  { id: "races", pack: "vedmak.races", docType: "Item", label: "Расы" },
  { id: "professions", pack: "vedmak.professions", docType: "Item", label: "Профессии" },
  { id: "techniques", pack: "vedmak.techniques", docType: "Item", label: "Приёмы", ctOnly: true }
];

export class LazyCompendiumBrowser {
  tab = "weapons";
  query = "";
  sort = "name";
  filters = {};
  targetActor = null;
  #real = null;

  constructor(options = {}) {
    if (browserClass) return new browserClass(options);
    this._options = options;
  }

  static clearCache(tabId = null) {
    if (browserClass) return browserClass.clearCache(tabId);
    loadCompendiumBrowser().then(m => m.CompendiumBrowser.clearCache(tabId));
  }

  static async loadTab(tabId) {
    const m = await loadCompendiumBrowser();
    return m.CompendiumBrowser.loadTab(tabId);
  }

  get allowedTabs() {
    if (this.#real) return this.#real.allowedTabs;
    const isGM = !!game.user?.isGM;
    const ctOn = ctEnabled();
    return BROWSER_TAB_STUBS.filter(t => (!t.gmOnly || isGM) && (!t.ctOnly || ctOn));
  }

  async #ensureReal() {
    if (!this.#real) {
      const m = await loadCompendiumBrowser();
      this.#real = new m.CompendiumBrowser(this._options);
    }
    this.#real.tab = this.tab;
    this.#real.query = this.query;
    this.#real.sort = this.sort;
    this.#real.filters = this.filters;
    this.#real.targetActor = this.targetActor;
    return this.#real;
  }

  async _prepareContext(...args) {
    const real = await this.#ensureReal();
    return real._prepareContext(...args);
  }

  async render(...args) {
    const [, real] = await Promise.all([ensureRareCss(), this.#ensureReal()]);
    return real.render(...args);
  }

  async close(...args) {
    return this.#real?.close(...args);
  }
}

export function openCompendiumBrowserLazy(opts = {}) {
  return lazyOpenHandle(() => Promise.all([ensureRareCss(), loadCompendiumBrowser()]).then(([, m]) => m.openCompendiumBrowser(opts)));
}

/* -------------------------------------------------------------------------- */
/*  Доска заказов, Банк, Осада, Календарь, Битва                               */
/* -------------------------------------------------------------------------- */

export function openContractBoardLazy(opts = {}) {
  return lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./contract-board.mjs")]).then(([, m]) => m.ContractBoardApp.open(opts)));
}

export function openSiegeLazy(opts = {}) {
  return lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./siege-app.mjs")]).then(([, m]) => m.SiegeApp.open(opts)));
}

export const LazySiegeApp = lazySettingsMenu(() => import("./siege-app.mjs").then(m => m.SiegeApp));

export function openCalendarLazy() {
  return lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./calendar-app.mjs")]).then(([, m]) => m.CalendarApp.open()));
}

export function registerCalendarAppUiLazy() {
  let pending = null;
  Hooks.on("vedmakCalendarChanged", () => {
    clearTimeout(pending);
    pending = setTimeout(() => foundry.applications.instances.get("vedmak-calendar")?.refreshSafely(), 150);
  });
  Hooks.on("canvasReady", () => foundry.applications.instances.get("vedmak-calendar")?.refreshSafely());
}

export function openBattleLazy(units = []) {
  return lazyOpenHandle(
    () => Promise.all([ensureRareCss(), import("./battle-app.mjs")]).then(([, m]) => m.BattleApp.open(units)),
    { queuedMethods: ["add", "syncField"] }
  );
}

export function openBattleFromSceneLazy(scene, point, opts = {}) {
  return lazyOpenHandle(
    () => Promise.all([ensureRareCss(), import("./battle-app.mjs")]).then(([, m]) => m.BattleApp.fromScene(scene, point, opts)),
    { queuedMethods: ["add", "syncField"] }
  );
}

/** Лёгкий слушатель столкновения отрядов на карте: грузит battle-app.mjs только когда отряд-жетон действительно сошёлся с врагом. */
export function registerMapBattleLazy() {
  const showText = ({ scene, token, text, danger } = {}, senderId) => {
    if (!senderId || !game.users.get(senderId)?.isGM) return;
    if (canvas?.scene?.id !== scene) return;
    const t = canvas.tokens?.get(token);
    if (!t) return;
    canvas.interface?.createScrollingText(t.center, text, {
      anchor: CONST.TEXT_ANCHOR_POINTS.TOP, fontSize: 30,
      fill: danger ? 0xe0856f : 0xd9d2c3, stroke: 0x101113, strokeThickness: 4, jitter: 0.25
    });
  };
  registerBroadcast("battleText", showText);

  const tokenCenter = (t, at = t.movement?.destination ?? t) => {
    const size = t.parent?.grid?.size ?? 100;
    return {
      x: at.x + (t.width * size) / 2,
      y: at.y + (t.height * size) / 2,
      elevation: at.elevation ?? t.elevation ?? 0,
      level: at.level ?? t.level ?? null
    };
  };
  const inContact = (a, b, ca) => {
    const la = ca.level ?? a.level ?? null;
    const lb = b.level ?? null;
    if (la && lb && la !== lb) return false;
    const size = a.parent?.grid?.size ?? 100;
    const cb = tokenCenter(b);
    return Math.hypot(ca.x - cb.x, ca.y - cb.y) <= ((a.width + b.width) * size) / 2 + size * 0.6;
  };
  const SECRET = () => CONST.TOKEN_DISPOSITIONS.SECRET;
  const foes = (a, b) => a.disposition !== b.disposition && a.disposition !== SECRET() && b.disposition !== SECRET();

  const declined = new Set();
  const asking = new Set();

  Hooks.on("moveToken", async (tokenDoc, movement, _operation, user) => {
    if (tokenDoc.actor?.type !== "unit" || !(tokenDoc.actor.system.soldiers > 0)) return;
    const gm = game.users.activeGM === game.user;
    const mover = (user?.id ?? user) === game.user.id;
    if (!gm && !mover) return;
    const scene = tokenDoc.parent;
    const here = tokenCenter(tokenDoc, movement?.destination ?? tokenDoc);
    const enemies = scene.tokens.filter(t => t.id !== tokenDoc.id && (gm || !t.hidden) && t.actor?.type === "unit" && t.actor.system.soldiers > 0
      && foes(tokenDoc, t) && inContact(tokenDoc, t, here));
    for (const key of [...declined]) if (key.includes(tokenDoc.id) && !enemies.some(e => key.includes(e.id))) declined.delete(key);
    if (!enemies.length) return;
    if (!gm) {
      if (!game.users.activeGM) return ui.notifications.warn("Отряды сошлись, но ведущего нет в игре — битву начать некому.");
      return ui.notifications.info(`«${tokenDoc.name}» сошёлся с «${enemies.map(e => e.name).join("», «")}» — ведущему предложено начать битву.`);
    }
    const app = foundry.applications.instances.get("vedmak-battle");
    if (app?.field?.scene === scene.id && app.rendered) { setTimeout(() => { if (app.rendered) { app.syncField(); app.render(); } }, 600); return; }
    const key = [tokenDoc.id, ...enemies.map(e => e.id)].sort().join("|");
    if (declined.has(key) || asking.has(key)) return;
    asking.add(key);
    try {
      const [, { FIELD_CELLS, BattleApp }, { realmConfirm }] = await Promise.all([
        ensureRareCss(),
        import("./battle-app.mjs"),
        import("./realm-dialog.mjs")
      ]);
      const ok = await realmConfirm("clash", {
        title: "Отряды сошлись",
        head: { img: tokenDoc.texture?.src, name: "Отряды сошлись", sub: [tokenDoc.name, "против", enemies.map(e => e.name).join(", ")] },
        text: `«${tokenDoc.name}» сошёлся с «${enemies.map(e => e.name).join("», «")}». Начать битву на этом месте?`,
        hint: `В бою — все отряды в ${FIELD_CELLS} клетках; местность — из региона сцены.`
      });
      if (!ok) { declined.add(key); return; }
      const b = tokenCenter(enemies[0]);
      BattleApp.fromScene(scene, { x: (here.x + b.x) / 2, y: (here.y + b.y) / 2, elevation: here.elevation, level: here.level }, { attacker: tokenDoc });
    } finally {
      asking.delete(key);
    }
  });
}

/* -------------------------------------------------------------------------- */
/*  Правки компендиумов системы (pack-edits.mjs)                               */
/* -------------------------------------------------------------------------- */

const PACK_EDIT_STORES = {
  Item: { name: "vedmak-edits-items", label: "Правки компендиумов: предметы" },
  Actor: { name: "vedmak-edits-actors", label: "Правки компендиумов: актёры" },
  JournalEntry: { name: "vedmak-edits-journal", label: "Правки компендиумов: журналы" },
  RollTable: { name: "vedmak-edits-tables", label: "Правки компендиумов: таблицы" }
};
const PACK_MOVE_ONLY = new Set(["_id", "sort", "folder", "_stats"]);
const packEditStorePending = new Map();
const packEditPending = new Map();
const packEditWriteQueues = new Map();

const loadPackEdits = cachedLoader(() => import("./pack-edits.mjs"));

export const packEditsLazyApi = {
  restoreEdits: (...args) => loadPackEdits().then(m => m.restoreEdits(...args)),
  diffCopy: (...args) => loadPackEdits().then(m => m.diffCopy(...args)),
  adoptFromCopy: (...args) => loadPackEdits().then(m => m.adoptFromCopy(...args)),
  forgetEdit: (...args) => loadPackEdits().then(m => m.forgetEdit(...args)),
  open: () => lazyOpenHandle(() => Promise.all([ensureRareCss(), loadPackEdits()]).then(([, m]) => new m.PackEditsApp().render({ force: true })))
};

export function registerPackEditsLazy() {
  game.settings.registerMenu(SYS, "packEditsMenu", {
    name: "Правки компендиумов",
    label: "Правки компендиумов",
    hint: "Правки, новые и удалённые записи в компендиумах системы сохраняются в мире и возвращаются после обновления системы. Здесь — список, «забыть» и перенос правок из копии компендиума.",
    icon: "fa-solid fa-box-archive",
    type: lazySettingsMenu(() => loadPackEdits().then(m => m.PackEditsApp), { restricted: true }),
    restricted: true
  });

  const Compendiums = () => foundry.documents.collections?.CompendiumCollection ?? globalThis.CompendiumCollection;
  const isSystemPack = pack => pack?.metadata.packageType === "system" && pack.metadata.packageName === SYS;
  const topOf = doc => { let d = doc; while (d?.parent) d = d.parent; return d; };

  const storeFor = async type => {
    const s = PACK_EDIT_STORES[type];
    if (!s) return null;
    const found = game.packs.find(p => p.metadata.packageType === "world" && p.metadata.name === s.name);
    if (found || !game.user.isGM) return found ?? null;
    if (!packEditStorePending.has(type)) {
      const p = Compendiums().createCompendium({ type, label: s.label, name: s.name, packageType: "world" })
        .finally(() => packEditStorePending.delete(type));
      packEditStorePending.set(type, p);
    }
    return packEditStorePending.get(type);
  };

  const writeCopy = (type, data) => serialByKey(packEditWriteQueues, `${type}:${data._id}`, async () => {
    const store = await storeFor(type);
    if (!store) return null;
    const Cls = CONFIG[type].documentClass;
    const old = await store.getDocument(data._id);
    const backup = old ? old.toObject() : null;
    if (old) await old.delete({ vedmakPackEdit: true });
    try {
      return await Cls.create(data, { pack: store.collection, keepId: true, vedmakPackEdit: true });
    } catch (err) {
      if (backup) {
        await Cls.create(backup, { pack: store.collection, keepId: true, vedmakPackEdit: true })
          .catch(rbErr => console.error("vedmak | откат копии правки компендиума", rbErr));
      }
      throw err;
    }
  });

  const touched = (doc, { deleted = false, options = {}, userId, change = null } = {}) => {
    if (options.vedmakPackEdit || userId !== game.user.id) return;
    const top = topOf(doc);
    if (!top?.pack || !isSystemPack(game.packs.get(top.pack)) || !PACK_EDIT_STORES[top.documentName]) return;
    if (change && doc === top && Object.keys(change).every(k => PACK_MOVE_ONLY.has(k))) return;
    const key = top.uuid;
    clearTimeout(packEditPending.get(key)?.timer);
    const type = top.documentName;
    const data = deleted && doc === top ? {
      _id: top.id, name: `${top.name} (удалена)`, type: top.type ?? undefined, img: top.img ?? undefined,
      flags: { [SYS]: { packEdit: { pack: top.pack, deleted: true, at: Date.now(), by: game.user.name } } }
    } : null;
    packEditPending.set(key, {
      timer: setTimeout(() => {
        packEditPending.delete(key);
        const snap = data ?? (() => {
          const d = top.toObject();
          foundry.utils.setProperty(d, `flags.${SYS}.packEdit`, {
            pack: top.pack, sysModified: top._stats?.modifiedTime ?? null, at: Date.now(), by: game.user.name
          });
          return d;
        })();
        writeCopy(type, snap).catch(err => console.error("vedmak | копия правки компендиума", err));
      }, 500)
    });
  };

  for (const type of ["Item", "Actor", "JournalEntry", "RollTable", "ActiveEffect", "JournalEntryPage", "TableResult"]) {
    Hooks.on(`create${type}`, (doc, options, userId) => touched(doc, { options, userId }));
    Hooks.on(`update${type}`, (doc, change, options, userId) => touched(doc, { options, userId, change }));
    Hooks.on(`delete${type}`, (doc, options, userId) => touched(doc, { options, userId, deleted: true }));
  }

  Hooks.once("ready", () => {
    if (!game.user.isGM || game.users.activeGM !== game.user) return;
    const storeNames = new Set(Object.values(PACK_EDIT_STORES).map(s => s.name));
    const hasEditsStore = game.packs.some(p => p.metadata.packageType === "world" && storeNames.has(p.metadata.name));
    if (!hasEditsStore) return;
    setTimeout(async () => {
      try {
        const { restoreEdits } = await loadPackEdits();
        const done = await restoreEdits();
        if (!done.length) return;
        ui.notifications.info(`Правки компендиумов возвращены после обновления системы: ${done.length}.`);
        const content = await renderTemplate("systems/vedmak/templates/chat/pack-edits.hbs", { done });
        await ChatMessage.create({ content, whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id), speaker: { alias: "Правки компендиумов" } });
      } catch (err) { console.error("vedmak | возврат правок компендиумов", err); }
    }, 2000);
  });
}

/* -------------------------------------------------------------------------- */
/*  Проверка мира (world-check.mjs) и Нексус сцен (scene-nexus.mjs)           */
/* -------------------------------------------------------------------------- */

let worldCheckMod = null;
const loadWorldCheck = cachedLoader(() => import("./world-check.mjs").then(m => {
  worldCheckMod = m;
  return m;
}));

export const worldCheckLazyApi = {
  scanWorld: () => {
    if (worldCheckMod) return worldCheckMod.scanWorld();
    loadWorldCheck().catch(err => console.error("vedmak | worldCheck", err));
    return [];
  },
  scanWorldAsync: () => loadWorldCheck().then(m => m.scanWorld()),
  repairWorld: (...args) => loadWorldCheck().then(m => m.repairWorld(...args)),
  askWorldCheck: (...args) => Promise.all([ensureRareCss(), loadWorldCheck()]).then(([, m]) => m.askWorldCheck(...args)),
  registerWorldCheck: registerWorldCheckLazy
};

export function registerWorldCheckLazy() {
  game.settings.register(SYS, "worldCheckOnLoad", {
    name: "Королевство: проверять мир при загрузке",
    hint: "Ведущему — предупреждение, если отряды, постройки, караваны или осада ссылаются на удалённых актёров. Починка — Совет правителя → «Проверить мир».",
    scope: "client", config: true, type: Boolean, default: true
  });
  Hooks.once("ready", () => {
    if (!game.user.isGM) return;
    const checkOnLoad = game.users.activeGM === game.user && game.settings.get(SYS, "worldCheckOnLoad");
    loadWorldCheck().then(m => {
      if (!checkOnLoad) return;
      setTimeout(() => {
        const n = m.scanWorld().filter(p => p.fix).length;
        if (n) ui.notifications.warn(`Проверка мира: неполадок в королевстве — ${n}. Совет правителя → «Проверить мир».`);
      }, 3000);
    }).catch(err => console.error("vedmak | worldCheck", err));
  });
}

let nexusMod = null;
const loadSceneNexus = cachedLoader(() => import("./scene-nexus.mjs").then(m => {
  nexusMod = m;
  m.SceneNexus.registerHooks();
  return m;
}));

const NEXUS_SEPARATORS = ["-", "—", "–", ":"];
function sceneNexusShort(name, prefixes = []) {
  const low = name.toLowerCase();
  for (const p of prefixes) {
    if (!low.startsWith(p.toLowerCase())) continue;
    const rest = name.slice(p.length).trimStart();
    if (!NEXUS_SEPARATORS.includes(rest[0])) continue;
    const tail = rest.slice(1).trim();
    if (tail) return tail[0].toUpperCase() + tail.slice(1);
  }
  return name;
}

export const sceneNexusLazyApi = {
  get instance() { return nexusMod?.SceneNexus?.instance ?? null; },
  refresh: () => loadSceneNexus().then(m => m.SceneNexus.refresh()),
  schedule: () => loadSceneNexus().then(m => m.SceneNexus.schedule()),
  short: (name, prefixes) => (nexusMod?.SceneNexus?.short ?? sceneNexusShort)(name, prefixes),
  swapLevels: (...args) => loadSceneNexus().then(m => m.SceneNexus.swapLevels(...args)),
  transferPartyToScene: (scene, opts) => loadSceneNexus().then(m => m.transferPartyToScene(scene, opts)),
  open: () => loadSceneNexus().then(m => {
    m.SceneNexus.instance.open = true;
    m.SceneNexus.refresh();
    return m.SceneNexus.instance;
  })
};

export function registerSceneNexusLazy() {
  registerLazyGMHandler("nexusTravel", loadSceneNexus);
  Hooks.once("ready", () => {
    if (setting("sceneNexus", true)) {
      loadSceneNexus().catch(err => console.error("vedmak | SceneNexus", err));
    }
  });
}

/* -------------------------------------------------------------------------- */
/*  Студия этажей и слоёв + PIXI «Калька» (apps/scene-studio.mjs, лениво)     */
/* -------------------------------------------------------------------------- */

const loadSceneStudio = cachedLoader(() => Promise.all([
  ensureRareCss(),
  import("./scene-studio.mjs")
]).then(([, m]) => m));

export function openSceneStudioLazy(opts = {}) {
  return lazyOpenHandle(() => loadSceneStudio().then(m => m.SceneStudioApp.open(opts)));
}

export function toggleSceneStudioLazy(opts = {}) {
  const existing = foundry.applications.instances.get("vedmak-scene-studio");
  if (existing?.rendered) {
    existing.close();
    return null;
  }
  return openSceneStudioLazy(opts);
}

export const sceneStudioLazyApi = {
  open: opts => openSceneStudioLazy(opts),
  toggle: opts => toggleSceneStudioLazy(opts),
  openCompact: () => openSceneStudioLazy({ compact: true }),
  undo: () => import("./scene-workshop-undo.mjs").then(m => m.undoSceneAction(canvas?.scene)),
  redo: () => import("./scene-workshop-undo.mjs").then(m => m.redoSceneAction(canvas?.scene)),
  stopCanvasMode: () => import("./scene-workshop-grid.mjs").then(m => m.stopActiveCanvasMode()),
  get instance() { return foundry.applications.instances.get("vedmak-scene-studio") ?? null; },
  onion: {
    getState: () => import("./scene-onion.mjs").then(m => m.getOnionState()),
    setState: patch => import("./scene-onion.mjs").then(m => m.setOnionState(patch)),
    toggle: () => import("./scene-onion.mjs").then(m => m.toggleOnion()),
    reset: () => import("./scene-onion.mjs").then(m => m.resetOnionState()),
    redraw: () => import("./scene-onion.mjs").then(m => m.redrawOnion()),
    destroy: () => import("./scene-onion.mjs").then(m => m.destroyOnion()),
    nudge: (lvl, patch) => import("./scene-onion.mjs").then(m => m.nudgeLevelTexture(lvl, patch))
  },
  los: {
    toggle: () => import("./scene-onion.mjs").then(m => m.toggleLos3D()),
    draw: (a, b) => import("./scene-onion.mjs").then(m => m.drawLos3D(a, b)),
    clear: () => import("./scene-onion.mjs").then(m => m.clearLos3D())
  }
};

/* -------------------------------------------------------------------------- */
/*  Инструменты кампании 4.362: Кузница НИП, Межсезонье, Погоня, Поход, Том   */
/* -------------------------------------------------------------------------- */

export const npcForgeLazyApi = {
  open: opts => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./npc-forge.mjs")]).then(([, m]) => m.NpcForgeApp.open(opts))),
  generate: opts => import("./npc-forge.mjs").then(m => m.generateNpcBlueprint(opts)),
  create: (bp, opts) => import("./npc-forge.mjs").then(m => m.createForgedNpc(bp, opts))
};

export const downtimeLazyApi = {
  open: opts => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./downtime-app.mjs")]).then(([, m]) => m.DowntimeApp.open(opts))),
  execute: plan => import("./downtime-app.mjs").then(m => m.executeDowntime(plan))
};

export const chaseStealthLazyApi = {
  open: opts => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./chase-stealth.mjs")]).then(([, m]) => m.ChaseStealthApp.open(opts))),
  runChaseRound: st => import("./chase-stealth.mjs").then(m => m.runChaseRound(st)),
  runStealthChecks: (st, id) => import("./chase-stealth.mjs").then(m => m.runStealthChecks(st, id)),
  triggerAlarm: st => import("./chase-stealth.mjs").then(m => m.triggerStealthAlarm(st))
};

export const travelLazyApi = {
  open: opts => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./travel-planner.mjs")]).then(([, m]) => m.TravelPlannerApp.open(opts))),
  executeDay: st => import("./travel-planner.mjs").then(m => m.executeTravelDay(st)),
  countRations: actors => import("./travel-planner.mjs").then(m => m.countPartyRationDays(actors)),
  openAmbush: opts => import("../map/biome-scenes.mjs").then(m => m.openBiomeAmbushScene(opts)),
  configBiomes: () => import("../map/biome-scenes.mjs").then(m => m.openBiomeSceneConfigDialog())
};

export const tomeProceduresLazyApi = {
  open: (actor, opts) => Promise.all([ensureRareCss(), import("../crafting/tome-procedures.mjs")]).then(([, m]) => m.openTomeProcedureDialog(actor, opts)),
  runSlot: (actor, recipe, opts) => Promise.all([ensureRareCss(), import("../crafting/tome-procedures.mjs")]).then(([, m]) => m.runSlotProcedure(actor, recipe, opts)),
  runMutation: (actor, opts) => Promise.all([ensureRareCss(), import("../crafting/tome-procedures.mjs")]).then(([, m]) => m.runMutationProcedure(actor, opts))
};

export const partyBestiaryLazyApi = {
  open: opts => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./party-bestiary-app.mjs")]).then(([, m]) => m.PartyBestiaryApp.open(opts))),
  unlock: (monster, kind, opts) => import("../campaign/party-bestiary.mjs").then(m => m.unlockBestiaryEntry(monster, kind, opts)),
  list: opts => import("../campaign/party-bestiary.mjs").then(m => m.listBestiaryEntries(opts)),
  get: key => import("../campaign/party-bestiary.mjs").then(m => m.getBestiaryEntry(key)),
  hintFor: monster => import("../campaign/party-bestiary.mjs").then(m => m.bestiaryHudHintFor(monster)),
  recordSlain: monsters => import("../campaign/party-bestiary.mjs").then(m => m.recordBestiarySlain(monsters))
};

/** Регистрация Бестиария отряда: сокет + кнопка в Журнале (видна и игрокам, и ведущему). */
export function registerPartyBestiaryUiLazy() {
  registerLazyGMHandler("partyBestiaryOp", () => import("../campaign/party-bestiary.mjs").then(m => {
    m.registerPartyBestiary();
    return m;
  }));
  Hooks.on("renderJournalDirectory", (_app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector(".directory-header .header-actions") ?? root?.querySelector(".directory-header");
    if (!header || header.querySelector(".vd-bestiary-btn")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-bestiary-btn";
    btn.innerHTML = '<i class="fa-solid fa-book-skull"></i> Бестиарий';
    btn.dataset.tooltip = "Бестиарий отряда: изученные чудовища, слабости, масла, знаки и заметки";
    btn.addEventListener("click", () => partyBestiaryLazyApi.open());
    header.append(btn);
  });
}

/* -------------------------------------------------------------------------- */
/*  Живые инструменты ГМ 4.363: Часы/Таймер, Аудиопульт, Раздатки и Показ     */
/* -------------------------------------------------------------------------- */

export const clocksLazyApi = {
  open: () => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./clocks-timers.mjs")]).then(([, m]) => m.ClocksTimersApp.open())),
  create: opts => import("./clocks-timers.mjs").then(m => m.createClock(opts)),
  tick: (id, delta) => import("./clocks-timers.mjs").then(m => m.tickClock(id, delta)),
  delete: id => import("./clocks-timers.mjs").then(m => m.deleteClock(id)),
  list: () => import("./clocks-timers.mjs").then(m => m.readClocksStore().clocks),
  startTimer: (sec, label) => Promise.all([ensureRareCss(), import("./clocks-timers.mjs")]).then(([, m]) => m.startCountdownTimer(sec, label)),
  stopTimer: () => import("./clocks-timers.mjs").then(m => m.stopCountdownTimer())
};

export const soundboardLazyApi = {
  open: () => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./soundboard.mjs")]).then(([, m]) => m.SoundboardApp.open())),
  play: key => import("./soundboard.mjs").then(m => m.broadcastGmSound(key)),
  playPlaylist: (ref, opts) => import("./soundboard.mjs").then(m => m.playMoodPlaylist(ref, opts))
};

export const ritualMasterLazyApi = {
  open: (actor, ritual) => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("../magic/ritual-master.mjs")]).then(([, m]) => m.openRitualMaster(actor, ritual))),
  parsePrep: text => import("../magic/ritual-master.mjs").then(m => m.parsePreparationSeconds(text))
};

export const atmosphereLazyApi = {
  open: opts => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./atmosphere-director.mjs")]).then(([, m]) => m.openAtmosphereDirector(opts))),
  quickShowLocationCard: opts => Promise.all([ensureRareCss(), import("./atmosphere-director.mjs")]).then(([, m]) => m.quickShowLocationCard(opts)),
  syncClientAmbient: sceneId => Promise.all([ensureRareCss(), import("./atmosphere-director.mjs")]).then(([, m]) => m.syncClientAmbientFromSetting(sceneId)),
  stopAmbient: () => import("../fx/ambient-engine.mjs").then(m => m.ambientEngine.stop())
};

export const handoutsLazyApi = {
  open: () => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./handouts-spotlight.mjs")]).then(([, m]) => m.HandoutsSpotlightApp.open())),
  show: opts => Promise.all([ensureRareCss(), import("./handouts-spotlight.mjs")]).then(([, m]) => m.showWitcherHandout(opts)),
  spotlight: opts => Promise.all([ensureRareCss(), import("./handouts-spotlight.mjs")]).then(([, m]) => m.showArtSpotlight(opts))
};

export const campaignHubLazyApi = {
  open: opts => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./campaign-hub.mjs")]).then(([, m]) => m.CampaignHubApp.open(opts))),
  openEndSession: () => Promise.all([ensureRareCss(), import("./campaign-hub.mjs")]).then(([, m]) => m.openEndSessionWizard()),
  launchBeat: id => Promise.all([ensureRareCss(), import("./campaign-hub.mjs")]).then(([, m]) => m.launchSessionBeatById(id)),
  appendLog: (text, opts) => import("./campaign-hub.mjs").then(m => m.appendSessionLog(text, opts)),
  buildDiscordRecap: opts => import("./campaign-hub.mjs").then(m => m.buildDiscordRecap(opts)),
  listNpcs: opts => import("./campaign-hub.mjs").then(m => m.listNpcDirectory(opts))
};

export const commandPaletteLazyApi = {
  open: q => Promise.all([ensureRareCss(), import("./command-palette.mjs")]).then(([, m]) => m.openCommandPalette(q)),
  close: () => import("./command-palette.mjs").then(m => m.closeCommandPalette()),
  toggle: () => Promise.all([ensureRareCss(), import("./command-palette.mjs")]).then(([, m]) => m.toggleCommandPalette()),
  query: q => import("./command-palette.mjs").then(m => m.queryCommandPalette(q))
};

export const verbalDuelLazyApi = {
  open: opts => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./verbal-duel-app.mjs")]).then(([, m]) => m.openVerbalDuelTracker(opts))),
  toggle: opts => Promise.all([ensureRareCss(), import("./verbal-duel-app.mjs")]).then(([, m]) => {
    const existing = foundry.applications.instances.get("vedmak-verbal-duel");
    return existing?.rendered ? existing.close() : m.openVerbalDuelTracker(opts);
  }),
  hasActor: actor => Boolean(actor && foundry.applications.instances.get("vedmak-verbal-duel")?.participantUuids?.has(actor.uuid)),
  isActive: actor => {
    const app = foundry.applications.instances.get("vedmak-verbal-duel");
    return Boolean(app?.rendered && (!actor || app.participantUuids?.has(actor.uuid)));
  }
};

const loadGmQuick = () => Promise.all([ensureRareCss(), import("./gm-quick-actions.mjs")]).then(([, m]) => m);

export const gmQuickLazyApi = {
  improvNpc: (role, opts) => loadGmQuick().then(m => m.quickImprovNpc(role, opts)),
  shareLoot: opts => loadGmQuick().then(m => m.openShareLootDialog(opts)),
  postLoot: opts => loadGmQuick().then(m => m.postTableLootCard(opts)),
  promptCheck: opts => loadGmQuick().then(m => m.openQuickCheckPrompt(opts)),
  postCheck: opts => loadGmQuick().then(m => m.postLiveCheckPrompt(opts))
};

export const gmGeneratorsLazyApi = {
  open: opts => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./gm-generators.mjs")]).then(([, m]) => m.GmGeneratorsApp.open(opts))),
  generateLoot: opts => import("./gm-generators.mjs").then(m => m.generateLootParcel(opts)),
  scaleMonster: (uuid, opts) => import("./gm-generators.mjs").then(m => m.scaleMonsterActor(uuid, opts)),
  buildMonster: opts => import("./gm-generators.mjs").then(m => m.buildQuickMonster(opts)),
  generateContract: opts => import("./gm-generators.mjs").then(m => m.generateTurnkeyContract(opts))
};

/** Лёгкая регистрация сокетов вещания (звуки, таймер, раздатки, арт) + Ctrl+K палитра + быстрые действия ГМ + автомузыка боя. */
export function registerGmLiveToolsLazy() {
  // Командная палитра (Ctrl+K) — для ведущего (окна, сцены, слэш-команды) и для игрока (оружие, магия, зелья, окна)
  game.keybindings.register(SYS, "commandPalette", {
    name: "Командная палитра (ГМ / игрок)",
    hint: "Быстрый поиск и запуск: ведущему — окна, сцены, актёры, карта и слэш-команды; игроку — оружие, магия, зелья, навыки и доступные окна.",
    editable: [{ key: "KeyK", modifiers: ["Control"] }],
    restricted: false,
    onDown: () => { commandPaletteLazyApi.toggle(); return true; }
  });

  // Ленивые кнопки чата и сокеты для «⚡ Прохожий», «Добыча на стол» и живых проверок
  for (const act of ["quickNpcSpawn", "quickNpcSave", "quickNpcReroll", "claimTableLootShare", "claimTableLootItem", "distributeAllTableLoot"]) {
    registerLazyChatAction(act, loadGmQuick);
  }
  registerLazyChatAction("mapArrivalTitleCard", () => Promise.all([ensureRareCss(), import("./atmosphere-director.mjs")]).then(([, m]) => {
    m.registerAtmosphereChatActions();
    return m;
  }));
  registerLazyGMHandler("tableLootClaim", loadGmQuick);
  registerLazyGMHandler("recordPromptCheck", loadGmQuick);
  registerLazyGMHandler("decodeHandoutSecret", () => import("./handouts-spotlight.mjs"));

  registerBroadcast("gmSound", (data, senderId) => {
    if (!senderId || !game.users.get(senderId)?.isGM) return;
    if (data?.key) import("../fx/sounds.mjs").then(m => m.playSound(data.key)).catch(() => {});
  });
  registerBroadcast("combatNextUp", (data, senderId) => {
    if (!senderId || !game.users.get(senderId)?.isGM) return;
    if (!data?.userIds?.includes?.(game.user?.id)) return;
    if (!setting("combatNextUpAlert", true)) return;
    import("../fx/sounds.mjs").then(m => m.playSound("ui-success")).catch(() => {});
    const who = data.name ? ` (${data.name})` : "";
    ui.notifications?.info?.(data.nudge
      ? `Ведущий напоминает: сейчас ваш ход${who}!`
      : `Приготовьтесь: ваш ход следующий${who}!`);
  });
  registerBroadcast("gmTimer", (data, senderId) => {
    if (!senderId || !game.users.get(senderId)?.isGM) return;
    Promise.all([ensureRareCss(), import("./clocks-timers.mjs")]).then(([, m]) => m.handleTimerBroadcast(data, senderId)).catch(() => {});
  });
  registerBroadcast("artSpotlight", (data, senderId) => {
    if (!senderId || !game.users.get(senderId)?.isGM) return;
    Promise.all([ensureRareCss(), import("./handouts-spotlight.mjs")]).then(([, m]) => m.renderArtSpotlightOverlay(data)).catch(() => {});
  });
  registerBroadcast("witcherHandout", (data, senderId) => {
    if (!senderId || !game.users.get(senderId)?.isGM) return;
    Promise.all([ensureRareCss(), import("./handouts-spotlight.mjs")]).then(([, m]) => m.renderHandoutOverlay(data)).catch(() => {});
  });
  registerBroadcast("gmAmbient", (data, senderId) => {
    if (!senderId || !game.users.get(senderId)?.isGM) return;
    Promise.all([ensureRareCss(), import("./atmosphere-director.mjs")]).then(([, m]) => m.handleAmbientBroadcast(data, senderId)).catch(() => {});
  });
  registerBroadcast("gmTitleCard", (data, senderId) => {
    if (!senderId || !game.users.get(senderId)?.isGM) return;
    Promise.all([ensureRareCss(), import("./atmosphere-director.mjs")]).then(([, m]) => m.handleTitleCardBroadcast(data, senderId)).catch(() => {});
  });
  registerBroadcast("gmMedallionTremor", (data, senderId) => {
    if (!senderId || !game.users.get(senderId)?.isGM) return;
    Promise.all([ensureRareCss(), import("./atmosphere-director.mjs")]).then(([, m]) => m.handleMedallionBroadcast(data, senderId)).catch(() => {});
  });

  const syncAmbientIfActive = (sceneId = null, forceSync = false) => {
    try {
      const st = game.settings.get(SYS, "atmosphereDirector");
      const anyPlaying = Boolean(st?.allAmbient?.playing || (Array.isArray(st?.groups) && st.groups.some(g => g?.ambient?.playing)));
      if (!anyPlaying && !forceSync) return;
      Promise.all([ensureRareCss(), import("./atmosphere-director.mjs")]).then(([, m]) => m.syncClientAmbientFromSetting(sceneId)).catch(() => {});
    } catch {}
  };

  Hooks.once("ready", () => {
    // Показываем закреплённые часы сразу при входе (если они есть)
    try {
      const store = game.settings.get(SYS, "progressClocks");
      if (store?.clocks?.some(c => c.pinned && (game.user.isGM || c.visibleToPlayers))) {
        Promise.all([ensureRareCss(), import("./clocks-timers.mjs")]).then(([, m]) => m.renderClocksHud()).catch(() => {});
      }
      const ap = game.settings.get(SYS, "combatAutoPlaylist");
      if (game.user.isGM && ap?.enabled) {
        import("./soundboard.mjs").then(m => m.registerCombatAudioHooks()).catch(() => {});
      }
      syncAmbientIfActive(canvas?.scene?.id ?? null);
    } catch {}
  });
  Hooks.on("canvasReady", () => {
    const pillPresent = Boolean(document.getElementById("vd-ambient-pill"));
    syncAmbientIfActive(canvas?.scene?.id ?? null, pillPresent);
  });
  // Также подхватываем включение автомузыки во время сессии без перезагрузки
  Hooks.on("combatStart", () => {
    if (!game.users.activeGM?.isSelf) return;
    try {
      if (game.settings.get(SYS, "combatAutoPlaylist")?.enabled) {
        import("./soundboard.mjs").then(m => {
          const newlyBound = m.registerCombatAudioHooks();
          if (newlyBound) {
            const cfg = m.readAutoPlaylistConfig();
            if (cfg.combatPlaylistId) m.playMoodPlaylist(cfg.combatPlaylistId);
          }
        }).catch(() => {});
      }
    } catch {}
  });

  // Кнопка «Показать портрет игрокам» в TokenHUD (только ГМ)
  Hooks.on("renderTokenHUD", (hud, html) => {
    if (!game.user?.isGM) return;
    const root = html instanceof HTMLElement ? html : html?.[0];
    const col = root?.querySelector(".col.right");
    if (!col || col.querySelector(".vd-spotlight-hud")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "control-icon vd-spotlight-hud";
    btn.dataset.tooltip = "Показать портрет этого существа/НИП игрокам";
    btn.innerHTML = '<i class="fa-solid fa-image"></i>';
    btn.addEventListener("click", ev => {
      ev.preventDefault();
      ev.stopPropagation();
      const tok = hud?.object;
      const actor = tok?.actor;
      if (!actor) return;
      const alias = String(actor.getFlag("vedmak", "hiddenName") || "").trim();
      handoutsLazyApi.spotlight({
        img: actor.img || tok.document?.texture?.src,
        title: alias || tok.name,
        subtitle: "",
        actorUuid: actor.uuid
      });
    });
    col.append(btn);
  });

  // Авто-летопись сессии: при включённой записи фиксирует итоги боёв и выдачи наград
  Hooks.on("deleteCombat", combat => {
    if (!game.users.activeGM?.isSelf || !combat?.started || !(combat.round >= 1)) return;
    try {
      if (!game.settings.get(SYS, "campaignHub")?.log?.recording) return;
      const foes = [...combat.combatants].filter(c => c.actor?.type === "monster" && (c.defeated || (c.actor.system?.hp?.value ?? 1) <= 0)).map(c => c.name);
      const text = `Завершён бой (${combat.round} р.)${foes.length ? ` — повержены: ${foes.slice(0, 6).join(", ")}` : ""}.`;
      import("./campaign-hub.mjs").then(m => m.appendSessionLog(text, { category: "combat", isPublic: true })).catch(() => {});
    } catch {}
  });
  Hooks.on("createChatMessage", msg => {
    if (!game.users.activeGM?.isSelf) return;
    const rw = msg?.flags?.[SYS]?.reward;
    if (!rw) return;
    try {
      if (!game.settings.get(SYS, "campaignHub")?.log?.recording) return;
      const bits = [rw.totalIp ? `О.У. (${rw.totalIp})` : "", rw.coins ? `монеты (${rw.coins} ${rw.currency || ""})` : ""].filter(Boolean);
      if (bits.length) {
        import("./campaign-hub.mjs").then(m => m.appendSessionLog(`Выдана награда отряду: ${bits.join(", ")}.`, { category: "reward", isPublic: true })).catch(() => {});
      }
    } catch {}
  });
}

/** Кнопка «Кузница НИП» в каталоге актёров (только ведущему). */
export function registerCampaignToolsUiLazy() {
  Hooks.on("renderActorDirectory", (_app, html) => {
    if (!game.user?.isGM) return;
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector(".directory-header .header-actions") ?? root?.querySelector(".directory-header");
    if (!header || header.querySelector(".vd-npc-forge-btn")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-npc-forge-btn";
    btn.innerHTML = '<i class="fa-solid fa-user-plus"></i> Кузница НИП';
    btn.dataset.tooltip = "Генератор живых гуманоидных НИП с инвентарём, приёмами и Картой связей";
    btn.addEventListener("click", () => npcForgeLazyApi.open());
    header.append(btn);
  });
}

/* -------------------------------------------------------------------------- */
/*  Ведьмачьи фолианты, свитки, каменные таблички и дневники (PLAN 4.367)     */
/* -------------------------------------------------------------------------- */

const loadTomes = () => Promise.all([ensureRareCss(), import("../campaign/tomes.mjs")]).then(([, m]) => {
  m.registerTomes();
  return m;
});

export const tomesLazyApi = {
  create: opts => loadTomes().then(m => m.createWitcherTome(opts)),
  openCreate: opts => loadTomes().then(m => m.openCreateTomeDialog(opts)),
  list: () => loadTomes().then(m => m.listVisibleTomes()),
  openFromItem: item => loadTomes().then(m => m.openTomeFromItem(item)),
  show: (journal, opts) => loadTomes().then(m => m.showTomeToPlayers(journal, opts)),
  giveAsItem: (journal, actor) => loadTomes().then(m => m.giveTomeAsItem(journal, actor)),
  giveTornScrap: (journal, page, actor) => loadTomes().then(m => m.giveTornPageAsItem(journal, page, actor)),
  restoreTornScrap: item => loadTomes().then(m => m.restoreTornPageFromItem(item)),
  convertJournal: (journal, preset) => loadTomes().then(m => m.convertJournalToTome(journal, preset)),
  createContractNotice: (contract, opts) => loadTomes().then(m => m.createContractNoticeTome(contract, opts)),
  exportJson: journal => loadTomes().then(m => m.exportTomeToJson(journal)),
  importJson: (raw, opts) => loadTomes().then(m => m.importTomeFromJson(raw, opts)),
  savePreset: (label, cfg) => loadTomes().then(m => m.saveCustomTomePreset(label, cfg)),
  deletePreset: key => loadTomes().then(m => m.deleteCustomTomePreset(key)),
  presets: () => loadTomes().then(m => m.allTomePresets()),
  openLibrary: () => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./tome-library-app.mjs")]).then(([, m]) => m.openTomeLibrary())),
  createFromTemplate: (templateId, opts) => Promise.all([ensureRareCss(), import("./tome-library-app.mjs")]).then(([, m]) => m.createTomeFromTemplate(templateId, opts)),
  appendImagePage: (journal, opts) => loadTomes().then(m => m.appendImagePageToTome(journal, opts))
};

export const partyJournalLazyApi = {
  open: opts => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./party-journal.mjs")]).then(([, m]) => m.openPartyJournal(opts)))
};

export const playerTradeLazyApi = {
  open: opts => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./player-trade.mjs")]).then(([, m]) => m.openPlayerTrade(opts)))
};

export const partyTransportLazyApi = {
  open: () => lazyOpenHandle(() => Promise.all([ensureRareCss(), import("./party-transport-app.mjs")]).then(([, m]) => m.PartyTransportApp.open())),
  get: () => import("../campaign/party-transport.mjs").then(m => m.getPartyTransport()),
  summary: t => import("../campaign/party-transport.mjs").then(m => m.computeTransportSummary(t)),
  create: (presetKey, overrides) => import("../campaign/party-transport.mjs").then(m => m.createPartyTransport(presetKey, overrides)),
  switchPreset: presetKey => import("../campaign/party-transport.mjs").then(m => m.switchTransportPreset(presetKey)),
  createCargo: () => import("../campaign/party-transport.mjs").then(m => m.createTransportCargoActor()),
  countRations: actors => import("../campaign/party-transport.mjs").then(m => m.countAllRations(actors)),
  consumeSupplies: opts => import("../campaign/party-transport.mjs").then(m => m.consumeTransportSupplies(opts)),
  toggleUpgrade: (key, opts) => import("../campaign/party-transport.mjs").then(m => m.toggleTransportUpgrade(key, opts)),
  adjustHp: delta => import("../campaign/party-transport.mjs").then(m => m.adjustTransportHp(delta)),
  repairSkill: actor => import("../campaign/party-transport.mjs").then(m => m.repairTransportWithSkill(actor)),
  repairCrowns: actor => import("../campaign/party-transport.mjs").then(m => m.repairTransportForCrowns(actor))
};

export const trophiesLazyApi = {
  equipTrophy: (actor, itemId) => import("../campaign/trophies.mjs").then(m => m.equipTrophy(actor, itemId)),
  unequipTrophy: actor => import("../campaign/trophies.mjs").then(m => m.unequipTrophy(actor)),
  preserveTrophy: (actor, itemId, opts) => import("../campaign/trophies.mjs").then(m => m.preserveTrophy(actor, itemId, opts)),
  activeTrophyFor: actor => import("../campaign/trophies.mjs").then(m => m.activeTrophyFor(actor)),
  trophyFreshness: (item, nowSec) => import("../campaign/trophies.mjs").then(m => m.trophyFreshness(item, nowSec)),
  buildTrophyContext: actor => import("../campaign/trophies.mjs").then(m => m.buildTrophyContext(actor))
};

export const wantedPostersLazyApi = {
  openDialog: opts => Promise.all([ensureRareCss(), import("../campaign/wanted-posters.mjs")]).then(([, m]) => m.openWantedPosterDialog(opts)),
  list: () => import("../campaign/wanted-posters.mjs").then(m => m.wantedPosters()),
  buildFromActor: (actor, regionKey, overrides) => import("../campaign/wanted-posters.mjs").then(m => m.buildWantedPosterFromActor(actor, regionKey, overrides))
};

/** Лёгкая регистрация сокетов фолиантов/обмена, кнопок в Журнале и очистки loreVault при удалении записей. */
export function registerTomesUiLazy() {
  registerLazyGMHandler("vedmakTomeOp", () => import("../campaign/tomes.mjs").then(m => {
    m.registerTomes();
    return m;
  }));

  registerLazyGMHandler("playerTradeOp", () => import("./player-trade.mjs").then(m => {
    m.registerPlayerTradeSockets();
    return m;
  }));

  registerBroadcast("playerTradeSync", (data, senderId) => {
    if (!senderId || !game.users.get(senderId)?.isGM) return;
    Promise.all([ensureRareCss(), import("./player-trade.mjs")]).then(([, m]) => {
      m.registerPlayerTradeSockets();
      m.handleTradeSync(data, senderId);
    }).catch(() => {});
  });

  registerBroadcast("vedmakTomeShow", (data, senderId) => {
    if (!senderId || !game.users.get(senderId)?.isGM) return;
    loadTomes().then(m => m.handleTomeShowBroadcast(data, senderId)).catch(() => {});
  });

  Hooks.on("renderJournalDirectory", (_app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector(".directory-header .header-actions") ?? root?.querySelector(".directory-header");
    if (!header) return;
    if (!header.querySelector(".vd-pjournal-btn")) {
      const pjBtn = document.createElement("button");
      pjBtn.type = "button";
      pjBtn.className = "vd-pjournal-btn";
      pjBtn.innerHTML = '<i class="fa-solid fa-compass"></i> Журнал отряда';
      pjBtn.dataset.tooltip = "Журнал ведьмака: задания, глоссарий НИП, найденные фолианты и летопись пути";
      pjBtn.addEventListener("click", () => partyJournalLazyApi.open());
      header.append(pjBtn);
    }
    if (!game.user?.isGM) return;
    if (!header.querySelector(".vd-tome-create-btn")) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "vd-tome-create-btn";
      btn.innerHTML = '<i class="fa-solid fa-book-open"></i> + Фолиант';
      btn.dataset.tooltip = "Создать ведьмачий фолиант, свиток с печатью, каменную табличку или полевой дневник";
      btn.addEventListener("click", () => tomesLazyApi.openCreate());
      header.append(btn);
    }
    if (!header.querySelector(".vd-tome-lib-btn")) {
      const libBtn = document.createElement("button");
      libBtn.type = "button";
      libBtn.className = "vd-tome-lib-btn";
      libBtn.innerHTML = '<i class="fa-solid fa-book-bookmark"></i> Шаблоны';
      libBtn.dataset.tooltip = "Библиотека 16 готовых ведьмачьих фолиантов, свитков, стел и дневников";
      libBtn.addEventListener("click", () => tomesLazyApi.openLibrary());
      header.append(libBtn);
    }
  });

  // Контекстное меню Журналов (Foundry v14): в 1 клик оформить любой существующий JournalEntry как фолиант / свиток / табличку
  Hooks.on("getJournalEntryContextOptions", (_app, options) => {
    if (!Array.isArray(options)) return;
    options.push({
      name: "Открыть как ведьмачий фолиант",
      icon: '<i class="fa-solid fa-book-open"></i>',
      condition: li => {
        if (!game.user?.isGM) return false;
        const el = li instanceof HTMLElement ? li : li?.[0];
        const id = el?.dataset?.entryId || el?.dataset?.documentId;
        return Boolean(id && game.journal?.has(id));
      },
      callback: li => {
        const el = li instanceof HTMLElement ? li : li?.[0];
        const id = el?.dataset?.entryId || el?.dataset?.documentId;
        const doc = id ? game.journal?.get(id) : null;
        if (doc) tomesLazyApi.convertJournal(doc);
      }
    });
  });

  // Автоочистка зашифрованных страниц в loreVault при удалении Журнала или Страницы
  Hooks.on("deleteJournalEntry", journal => {
    if (!game.users.activeGM?.isSelf) return;
    if (!journal?.flags?.[SYS]?.tome) return;
    import("../campaign/tomes.mjs").then(m => m.pruneJournalVault(journal.id)).catch(() => {});
  });
  Hooks.on("deleteJournalEntryPage", page => {
    if (!game.users.activeGM?.isSelf) return;
    const vKey = page?.flags?.[SYS]?.tomePage?.gate?.vaultKey;
    if (!vKey) return;
    import("../campaign/tomes.mjs").then(m => m.deleteVaultEntry(vKey)).catch(() => {});
  });

  // Автовыдача права Наблюдателя игроку-владельцу персонажа при перетаскивании предмета-книги в инвентарь
  Hooks.on("createItem", async item => {
    if (!game.users.activeGM?.isSelf) return;
    const actor = item?.parent;
    if (!actor || actor.documentName !== "Actor") return;
    const uuid = String(item.flags?.[SYS]?.tomeUuid ?? item.flags?.[SYS]?.tomePageFrag?.journalUuid ?? "").trim();
    if (!uuid) return;
    const journal = await fromUuid(uuid).catch(() => null);
    if (!journal || journal.documentName !== "JournalEntry") return;
    const owners = game.users.filter(u => !u.isGM && actor.testUserPermission(u, "OWNER"));
    if (!owners.length) return;
    const own = foundry.utils.deepClone(journal.ownership ?? {});
    let changed = false;
    for (const u of owners) {
      if ((own[u.id] ?? 0) < CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER) {
        own[u.id] = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
        changed = true;
      }
    }
    if (changed) await journal.update({ ownership: own }).catch(() => {});
  });
}
