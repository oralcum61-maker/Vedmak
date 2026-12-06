// Лёгкие точки входа для редких окон (Code-Splitting под Radmin VPN):
// регистрируют кнопки, хуки и меню настроек без жадной загрузки тяжёлых приложений при старте мира.

import { registerGMHandler, resolveActor } from "../core/sockets.mjs";

const { ApplicationV2 } = foundry.applications.api;

/** Кнопка «Игры в таверне» в журнале и ленивый сокет `tavernUpdate` (грузит tavern-app.mjs только по требованию). */
export function registerTavernUiLazy() {
  registerGMHandler("tavernUpdate", async (data, userId) => {
    const { handleTavernUpdate } = await import("./tavern-app.mjs");
    return handleTavernUpdate(data, userId);
  }, {
    serialKey: data => resolveActor(data?.uuid)?.uuid ?? (data?.uuid ? String(data.uuid) : null)
  });

  Hooks.on("renderJournalDirectory", (app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector(".directory-header .header-actions") ?? root?.querySelector(".directory-header");
    if (!header || header.querySelector(".vd-tavern")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-tavern";
    btn.innerHTML = '<i class="fa-solid fa-beer-mug-empty"></i> Игры в таверне';
    btn.addEventListener("click", () => import("./tavern-app.mjs").then(m => m.TavernApp.open()));
    header.append(btn);
  });
}

/** Кнопка «Расследования» в журнале и автообновление открытого окна без жадной загрузки investigation-app.mjs. */
export function registerInvestigationUiLazy() {
  Hooks.on("renderJournalDirectory", (app, html) => {
    if (!game.settings.get("vedmak", "investigation")) return;
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector(".directory-header .header-actions") ?? root?.querySelector(".directory-header");
    if (!header || header.querySelector(".vd-investigation")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-investigation";
    btn.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i> Расследования';
    btn.addEventListener("click", () => import("./investigation-app.mjs").then(m => m.InvestigationApp.open()));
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

/**
 * Создать лёгкий класс-заглушку для `game.settings.registerMenu`: настоящий класс окна загружается
 * динамическим `import()` только когда ведущий нажимает кнопку меню в настройках.
 */
export function lazySettingsMenu(loader) {
  return class LazySettingsMenu extends ApplicationV2 {
    async render(...args) {
      const AppClass = await loader();
      const existing = AppClass.DEFAULT_OPTIONS?.id
        ? foundry.applications.instances.get(AppClass.DEFAULT_OPTIONS.id)
        : null;
      const app = existing ?? new AppClass();
      return app.render(...args);
    }
  };
}
