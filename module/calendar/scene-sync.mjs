// Календарь на сцене (PLAN 4.266): тьма по времени суток и погода. Сцену меняет один ведущий (активный) — тьма плавно
// перетекает (`animateDarkness`), погода включается эффектом Foundry. Сцены-помещения исключаются флагом в настройках
// сцены (вкладка «Окружение»). Молнии грозы — у каждого клиента, только на экране, без изменения документа.

import { SYSTEM_ID } from "../util.mjs";
import { WEATHER } from "./config.mjs";
import { darknessAt, currentWeather, sceneFollowsCalendar } from "./calendar.mjs";

/** Тьма меняется документом, только если сдвинулась заметно — ход времени не пишет сцену каждые пять секунд. */
const DARK_STEP = 0.015;

const isLeadGM = () => game.user.isGM && game.users.activeGM?.id === game.user.id;

/** Свои эффекты погоды: морось (дождь слабее) и штормовой ветер (листья почти по горизонтали). */
export function registerWeatherEffects() {
  const W = CONFIG.weatherEffects;
  if (W.rain && !W.vedmakDrizzle) {
    const d = foundry.utils.deepClone(W.rain);
    d.id = "vedmakDrizzle"; d.label = "Морось";
    // Легче ливня: бледнее, струи короче и медленнее. Плотность (intensity) — полная: ниже ~0.9 шейдер дождя не рисует
    // капель вовсе (так было при intensity 0.45 — «морось без анимации»)
    for (const e of d.effects ?? []) Object.assign(e.config ?? {}, { opacity: 0.24, intensity: 1, strength: 0.8, speed: 0.13 });
    W.vedmakDrizzle = d;
  }
  if (W.leaves && !W.vedmakWind) {
    const w = foundry.utils.deepClone(W.leaves);
    w.id = "vedmakWind"; w.label = "Штормовой ветер";
    for (const e of w.effects ?? []) for (const p of e.particles ?? []) {
      Object.assign(p, { count: 140, lifetime: 4000, velocity: { speed: [420, 720], angle: [8, 22] }, rotation: { speed: [300, 600] }, alpha: [0.35, 0.75] });
    }
    W.vedmakWind = w;
  }
}

/** Привести сцену к календарю: тьма и погода. animate — мс плавного перехода тьмы (0 — сразу). */
export async function syncScene(scene, { animate = null, force = false } = {}) {
  if (!isLeadGM() || !scene || !sceneFollowsCalendar(scene)) return;
  const w = currentWeather();
  const darkness = darknessAt(game.time.worldTime, w.key);
  const effect = WEATHER[w.key]?.effect ?? "";
  const update = {};
  const dark = scene.environment?.darknessLevel ?? 0;
  if (force || Math.abs(dark - darkness) >= DARK_STEP) update["environment.darknessLevel"] = darkness;
  if ((scene.weather ?? "") !== effect && (!effect || CONFIG.weatherEffects[effect])) update.weather = effect;
  if (!Object.keys(update).length) return;
  const diff = Math.abs(dark - darkness);
  const ms = animate ?? (diff > 0.25 ? 4000 : diff > 0.06 ? 2500 : 1500);
  await scene.update(update, ms ? { animateDarkness: ms } : {});
}

/** Сцены, за которыми следят: активная и те, что открыты у игроков. */
function watchedScenes() {
  const ids = new Set([game.scenes.active?.id, ...game.users.filter(u => u.active).map(u => u.viewedScene)].filter(Boolean));
  return [...ids].map(id => game.scenes.get(id)).filter(Boolean);
}

export const syncAll = opts => Promise.all(watchedScenes().map(s => syncScene(s, opts)))
  .catch(err => console.error("vedmak | календарь: сцена", err));

/* ------------------------------ Молнии ------------------------------ */

let flashTimer = null;

function lightningOn() {
  const scene = canvas?.scene;
  return !!scene && scene.weather === "rainStorm" && sceneFollowsCalendar(scene) && WEATHER[currentWeather().key]?.lightning
    && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function flash() {
  const el = document.createElement("div");
  el.className = "vedmak-lightning";
  // Двойная вспышка бывает чаще одиночной: вторая — короче
  if (Math.random() < 0.6) el.classList.add("double");
  document.body.append(el);
  setTimeout(() => el.remove(), 1400);
}

function scheduleLightning() {
  if (!lightningOn()) {
    clearTimeout(flashTimer); flashTimer = null;
    return;
  }
  // Таймер уже запущен — не сбрасываем его каждые 5 с при идущем времени календаря
  if (flashTimer) return;
  flashTimer = setTimeout(() => {
    flashTimer = null;
    if (lightningOn()) { flash(); scheduleLightning(); }
  }, 7000 + Math.random() * 16000);
}

/* ------------------------------ Настройки сцены ------------------------------ */

/** Флажок «Время суток и погода по календарю» на вкладке «Окружение» настроек сцены. */
function addSceneConfigField(app, element) {
  const root = element instanceof HTMLElement ? element : element?.[0];
  const tab = root?.querySelector('.tab[data-tab="environment"]') ?? root?.querySelector('.tab[data-tab="basics"]');
  if (!tab || tab.querySelector(".vedmak-calendar-flag")) return;
  const on = app.document?.getFlag(SYSTEM_ID, "calendar") !== false;
  const group = document.createElement("div");
  group.className = "form-group vedmak-calendar-flag";
  group.innerHTML = `<label>Время суток и погода по календарю</label>
    <div class="form-fields"><input type="checkbox" name="flags.${SYSTEM_ID}.calendar" ${on ? "checked" : ""}></div>
    <p class="hint">Сцена под открытым небом: тьма меняется с часом мира, погода — из календаря «Ведьмака». Снимите для помещений и подземелий.</p>`;
  tab.prepend(group);
}

/* ------------------------------ Регистрация ------------------------------ */

export function registerSceneSync() {
  Hooks.on("vedmakCalendarChanged", () => { if (isLeadGM()) syncAll(); scheduleLightning(); });
  Hooks.on("canvasReady", () => { if (isLeadGM()) syncScene(canvas.scene, { animate: 0 }); scheduleLightning(); });
  Hooks.on("canvasTearDown", () => { clearTimeout(flashTimer); flashTimer = null; });
  Hooks.on("updateScene", (scene, changed) => {
    if (isLeadGM() && (changed.active || foundry.utils.hasProperty(changed, `flags.${SYSTEM_ID}.calendar`))) syncScene(scene, { animate: 0 });
    if (scene === canvas?.scene && ("weather" in changed || changed.flags)) scheduleLightning();
  });
  Hooks.on("renderSceneConfig", addSceneConfigField);
}
