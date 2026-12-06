// Слой 1 (ядро инфраструктуры): курсоры системы (assets/cursors), наблюдение за курсором ожидания
// и общие SVG-градиенты кованого металла для значков листов.

import { SYSTEM_ID } from "../util.mjs";

/**
 * Градиенты кованого металла для значков листа (части брони, инструменты, гнёзда): один раз на страницу,
 * а не в шаблоне вкладки — в скрытой вкладке и при нескольких открытых листах ссылки url(#…) путались.
 */
export function injectMetalDefs() {
  if (document.getElementById("vd-metal-ok")) return;
  const stops = c => c.map(([o, color]) => `<stop offset="${o}" stop-color="${color}"/>`).join("");
  const grad = (id, c) => `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">${stops(c)}</linearGradient>`;
  document.body.insertAdjacentHTML("beforeend", `<svg class="vd-defs" width="0" height="0" aria-hidden="true"><defs>${
    grad("vd-metal-ok", [[0, "#f6f2ea"], [.45, "#b3ada2"], [.7, "#74706a"], [1, "#3e3d3a"]])}${
    grad("vd-metal-worn", [[0, "#b9b4aa"], [.45, "#7d7972"], [.7, "#4f4d49"], [1, "#2c2b29"]])}${
    grad("vd-metal-broken", [[0, "#f08a72"], [.45, "#c4452f"], [.7, "#7a2414"], [1, "#3a120a"]])}</defs></svg>`);
}

/**
 * Курсоры системы (assets/cursors, 32 × 32): переменная → файл, точка клика, системный запасной.
 * Первые восемь — переменные самого Foundry v14 (CONFIG.cursors), остальные — свои переменные под курсоры ядра.
 */
export const CURSORS = {
  default: ["default", 2, 2, "default"], "default-down": ["default-down", 2, 2, "default"],
  pointer: ["pointer", 11, 2, "pointer"], "pointer-down": ["pointer-down", 11, 2, "pointer"],
  grab: ["grab", 16, 13, "grab"], "grab-down": ["grabbing", 16, 13, "grabbing"],
  text: ["text", 16, 16, "text"], "text-down": ["text", 16, 16, "text"],
  help: ["help", 2, 2, "help"], "not-allowed": ["not-allowed", 2, 2, "not-allowed"],
  progress: ["progress", 2, 2, "progress"], wait: ["wait", 16, 16, "wait"],
  crosshair: ["crosshair", 16, 16, "crosshair"], move: ["move", 16, 16, "move"], "zoom-in": ["zoom-in", 13, 13, "zoom-in"],
  "ew-resize": ["ew-resize", 16, 16, "ew-resize"], "ns-resize": ["ns-resize", 16, 16, "ns-resize"],
  "nwse-resize": ["nwse-resize", 16, 16, "nwse-resize"], "nesw-resize": ["nesw-resize", 16, 16, "nesw-resize"]
};

/** Применить/снять переменные тематических курсоров на body и на холсте сцены. */
export function applyCursor(on) {
  document.body.classList.toggle("vedmak-cursor", on);
  const url = (file, x, y) => `url("${foundry.utils.getRoute(`systems/vedmak/assets/cursors/${file}.svg`)}") ${x} ${y}`;
  for (const [key, [file, x, y, fallback]] of Object.entries(CURSORS)) {
    if (on) document.body.style.setProperty(`--cursor-${key}`, `${url(file, x, y)}, ${fallback}`);
    else document.body.style.removeProperty(`--cursor-${key}`);
  }
  const styles = canvas?.app?.renderer?.events?.cursorStyles;
  if (!styles) return;
  for (const key of Object.keys(CURSORS)) {
    const mode = key === "grab-down" ? "grabbing" : key;
    if (on) styles[mode] = `var(--cursor-${key})`;
    else if (!(key in CONFIG.cursors)) delete styles[mode];
  }
}

/**
 * Курсор ожидания: Foundry ставит `cursor: wait | progress` прямо в стиль body — переводим в классы для CSS,
 * чтобы избежать дорогого селектора `body[style*="cursor: wait"] *`.
 */
export function watchBusyCursor() {
  const body = document.body;
  let waitStyle = null;
  const sync = () => {
    const cursor = body.style.cursor;
    const waiting = cursor === "wait";
    body.classList.toggle("vd-wait", waiting);
    body.classList.toggle("vd-progress", cursor === "progress");
    if (waiting && !waitStyle) {
      waitStyle = document.createElement("style");
      waitStyle.id = "vd-wait-cursor";
      waitStyle.textContent = "body.vedmak-cursor.vd-wait * { cursor: var(--cursor-wait) !important; }";
      document.head.append(waitStyle);
    } else if (!waiting && waitStyle) {
      waitStyle.remove();
      waitStyle = null;
    }
  };
  new MutationObserver(sync).observe(body, { attributes: true, attributeFilter: ["style"] });
  sync();
}

/** Зарегистрировать хуки курсоров на canvasReady и ready. */
export function registerCursorHooks() {
  Hooks.on("canvasReady", () => applyCursor(!!game.settings.get(SYSTEM_ID, "themedCursor")));
  Hooks.once("ready", watchBusyCursor);
}
