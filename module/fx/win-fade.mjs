// Плавное закрытие окон системы без пролага (перенесено из VtM20e):
// Стандартное закрытие Foundry сжимает рамку по высоте за 250 мс — каждый кадр перерисовывая фактуру стали.
// Здесь окно в простое после открытия выносится в свой слой (will-change: opacity, .vd-win-layer), а при закрытии
// затухает на GPU за 145 мс без перекладки, после чего Foundry убирает окно сразу (animate: false).
// Только opacity: transform на корне окна сломал бы position: fixed внутри (выпадающие списки и подсказки).

import { motionOn as uiMotionOn } from "../util.mjs";

// Здесь строже, чем в остальном интерфейсе: и системная настройка «уменьшить движение» отключает анимацию
const motionOn = () => uiMotionOn() && !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
const idle = f => (window.requestIdleCallback ?? (g => setTimeout(g, 200)))(f, { timeout: 1500 });

const SKIP_CLASSES = ["vedmak-hud", "cal-clock", "vd-nexus"]; // аудит R3 (MECH-10): настоящие классы часов и Нексуса
const isFadeWindow = el => !!el?.classList?.contains("vedmak") && !SKIP_CLASSES.some(c => el.classList.contains(c));

/** Пометить рамочное окно ядра/модулей классом .vd-core-win (вместо глобального CSS :has(> .window-header)). */
function markCoreWindow(el, hasFrame = null) {
  if (!el?.classList?.contains("application")) return;
  const framed = hasFrame !== null ? !!hasFrame : !!el.querySelector(":scope > .window-header");
  const isCore = framed && !el.classList.contains("vedmak") && !el.classList.contains("vedmak-hud");
  el.classList.toggle("vd-core-win", isCore);
}

function markExistingCoreWindows() {
  for (const el of document.querySelectorAll(".application")) markCoreWindow(el);
}

/** Вынести окно в свой слой композитинга в простое (первая растеризация не на щелчке закрытия). */
export function layerWindow(el) {
  if (!isFadeWindow(el) || el.classList.contains("vd-win-layer")) return;
  idle(() => { if (el.isConnected) el.classList.add("vd-win-layer"); });
}

/** Плавное GPU-затухание окна перед снятием из DOM; возвращает параметры close с animate: false. */
export async function fadeOut(app, options = {}) {
  const el = app?.element;
  if (options.animate === false || !el?.isConnected || app.minimized || !motionOn() || !isFadeWindow(el)) return options;
  if (app._vdFading) {
    await app._vdFading;
    return { ...options, animate: false };
  }
  el.classList.add("vd-win-layer");
  app._vdFading = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 145, easing: "ease-in", fill: "forwards" })
    .finished.catch(() => {});
  await app._vdFading;
  app._vdFading = null;
  return { ...options, animate: false };
}

let installed = false;

/** Подключить плавное закрытие для всех ApplicationV2-окон системы «Ведьмак» (листы, диалоги, справочники). */
export function registerWinFade() {
  if (installed) return;
  installed = true;
  markExistingCoreWindows();
  Hooks.once("ready", markExistingCoreWindows);
  Hooks.on("renderApplicationV2", app => {
    if (app) {
      app._vdFadeGen = (app._vdFadeGen || 0) + 1;
      // Если окно заново открыли во время затухания, возвращаем видимость
      if (app._vdFading && app.element) {
        for (const a of app.element.getAnimations?.() ?? []) a.cancel();
        app.element.style.opacity = "";
      }
      markCoreWindow(app.element, app.hasFrame);
    }
    layerWindow(app?.element);
  });
  const AppV2 = foundry.applications?.api?.ApplicationV2;
  if (!AppV2?.prototype?.close || AppV2.prototype.close._vdFadeWrapped) return;
  const origClose = AppV2.prototype.close;
  async function vedmakFadeClose(options = {}) {
    const gen = this._vdFadeGen || 0;
    if (isFadeWindow(this.element)) options = await fadeOut(this, options);
    // Окно переоткрыли, пока шло затухание — не закрываем новое окно!
    if ((this._vdFadeGen || 0) !== gen) return this;
    return origClose.call(this, options);
  }
  vedmakFadeClose._vdFadeWrapped = true;
  AppV2.prototype.close = vedmakFadeClose;
}
