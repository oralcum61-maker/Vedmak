// Универсальные Часы прогресса (Progress Clocks) и синхронизированный Таймер-песочные часы (PLAN 4.363).
// Часы хранятся в настройке мира `progressClocks`, отображаются в компактном HUD поверх канваса
// (публичные — всем, тайные — только ГМ) и могут тикать при смене дня календаря или запускать волну/карточку при заполнении.

import { SYSTEM_ID, esc, refuse } from "../util.mjs";
import { setWorldSetting, broadcast, registerBroadcast } from "../core/sockets.mjs";
import { playSound } from "../fx/sounds.mjs";
import { postCard } from "../core/cards.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export const CLOCKS_SETTING = "progressClocks";

export const CLOCK_COLORS = {
  crimson: { label: "Кровь / Угроза", fill: "#b8432c", stroke: "#f09a86" },
  gold:    { label: "Золото / Цель",  fill: "#c9a352", stroke: "#f5dc96" },
  emerald: { label: "Травы / Удача",  fill: "#5d8e46", stroke: "#b7dc9a" },
  violet:  { label: "Магия / Хаос",   fill: "#7c65b8", stroke: "#cbbef5" },
  steel:   { label: "Сталь / Поиск",  fill: "#6c7b8c", stroke: "#cfdbe8" }
};

export function readClocksStore() {
  try {
    const raw = game.settings.get(SYSTEM_ID, CLOCKS_SETTING);
    if (raw && Array.isArray(raw.clocks)) return foundry.utils.deepClone(raw);
  } catch {}
  return { v: 1, clocks: [] };
}

export async function saveClocksStore(store) {
  if (!game.user?.isGM) return;
  await setWorldSetting(CLOCKS_SETTING, { v: 1, clocks: store.clocks ?? [] });
}

/** Построить SVG-циферблат часов (4 / 6 / 8 / 10 / 12 сегментов). */
export function renderClockSvg(segments, filled, colorKey = "crimson", size = 56) {
  const segs = Math.max(2, Math.min(12, Number(segments) || 4));
  const fill = Math.max(0, Math.min(segs, Number(filled) || 0));
  const pal = CLOCK_COLORS[colorKey] ?? CLOCK_COLORS.crimson;
  const cx = 50, cy = 50, r = 44;
  const wedges = [];
  for (let i = 0; i < segs; i++) {
    const a0 = (-90 + (i * 360) / segs) * (Math.PI / 180);
    const a1 = (-90 + ((i + 1) * 360) / segs) * (Math.PI / 180);
    const x0 = (cx + r * Math.cos(a0)).toFixed(2);
    const y0 = (cy + r * Math.sin(a0)).toFixed(2);
    const x1 = (cx + r * Math.cos(a1)).toFixed(2);
    const y1 = (cy + r * Math.sin(a1)).toFixed(2);
    const large = (360 / segs) > 180 ? 1 : 0;
    const isOn = i < fill;
    wedges.push(`<path d="M ${cx} ${cy} L ${x0} ${y0} A ${r} ${r} 0 ${large} 1 ${x1} ${y1} Z" fill="${isOn ? pal.fill : "#141518"}" stroke="#060708" stroke-width="2.4" opacity="${isOn ? "0.95" : "0.9"}"/>`);
  }
  return `<svg class="vd-clock-svg" viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true">
    <circle cx="50" cy="50" r="47" fill="#090a0c" stroke="${fill >= segs ? pal.stroke : "#6d6658"}" stroke-width="3"/>
    ${wedges.join("")}
    <circle cx="50" cy="50" r="9" fill="#0b0c0f" stroke="${pal.stroke}" stroke-width="1.6"/>
  </svg>`;
}

/** Создать новые часы прогресса (только ГМ). */
export async function createClock({
  name = "Счётчик угрозы",
  segments = 6,
  filled = 0,
  color = "crimson",
  visibleToPlayers = true,
  pinned = true,
  autoDayTick = false,
  onFillNote = "",
  linkedWave = ""
} = {}) {
  if (!game.user?.isGM) return refuse("Создавать часы может только ведущий.");
  const store = readClocksStore();
  const clock = {
    id: foundry.utils.randomID(),
    name: String(name || "Счётчик").trim().slice(0, 80),
    segments: [4, 6, 8, 10, 12].includes(Number(segments)) ? Number(segments) : 6,
    filled: Math.max(0, Math.min(Number(segments) || 6, Number(filled) || 0)),
    color: CLOCK_COLORS[color] ? color : "crimson",
    visibleToPlayers: Boolean(visibleToPlayers),
    pinned: Boolean(pinned),
    autoDayTick: Boolean(autoDayTick),
    onFillNote: String(onFillNote ?? "").trim().slice(0, 240),
    linkedWave: String(linkedWave ?? "").trim().slice(0, 80)
  };
  store.clocks.push(clock);
  await saveClocksStore(store);
  renderClocksHud();
  return clock;
}

/** Сдвинуть заполнение часов на delta (±1). При достижении максимума — уведомление/волна. */
export async function tickClock(id, delta = 1) {
  if (!game.user?.isGM) return null;
  const store = readClocksStore();
  const c = store.clocks.find(x => x.id === id);
  if (!c) return null;
  const prev = Number(c.filled) || 0;
  const next = Math.max(0, Math.min(c.segments, prev + (Number(delta) || 0)));
  if (next === prev) return c;
  c.filled = next;
  await saveClocksStore(store);
  playSound(delta > 0 ? "ui-turn" : "ui-click");
  if (next >= c.segments && prev < c.segments) {
    playSound("monster-roar");
    await postCard(null, `${c.name} — заполнено!`, c.onFillNote ? `<p>${esc(c.onFillNote)}</p>` : "", {
      subtitle: `${c.filled} / ${c.segments} сегментов`,
      icon: "fa-solid fa-clock",
      cls: "vd-clock-card",
      speaker: { alias: "Часы судьбы" },
      messageMode: c.visibleToPlayers ? "public" : "gm"
    });
    if (c.linkedWave && canvas?.scene) {
      import("./scene-workshop-director.mjs").then(m => m.spawnSceneWaveByName?.(canvas.scene, c.linkedWave)).catch(() => {});
    }
  }
  renderClocksHud();
  return c;
}

export async function deleteClock(id) {
  if (!game.user?.isGM) return false;
  const store = readClocksStore();
  const next = store.clocks.filter(c => c.id !== id);
  if (next.length === store.clocks.length) return false;
  store.clocks = next;
  await saveClocksStore(store);
  renderClocksHud();
  return true;
}

export async function updateClockField(id, patch) {
  if (!game.user?.isGM) return null;
  const store = readClocksStore();
  const c = store.clocks.find(x => x.id === id);
  if (!c) return null;
  Object.assign(c, patch);
  c.filled = Math.max(0, Math.min(c.segments, Number(c.filled) || 0));
  await saveClocksStore(store);
  renderClocksHud();
  return c;
}

/* -------------------------------------------------------------------------- */
/*  Компактный HUD Часов поверх канваса (#vd-clocks-hud)                      */
/* -------------------------------------------------------------------------- */

export function renderClocksHud() {
  if (!game?.ready) return;
  const gm = Boolean(game.user?.isGM);
  const clocks = readClocksStore().clocks.filter(c => c.pinned && (gm || c.visibleToPlayers));
  const existing = document.getElementById("vd-clocks-hud");
  if (!clocks.length) {
    existing?.remove();
    return;
  }
  const host = existing ?? Object.assign(document.createElement("aside"), { id: "vd-clocks-hud", className: "vd-clocks-hud" });
  host.innerHTML = clocks.map(c => `
    <div class="vd-ch-item${c.filled >= c.segments ? " full" : ""}${!c.visibleToPlayers ? " secret" : ""}" data-clock-id="${esc(c.id)}" data-tooltip="${esc(c.name)}: ${c.filled}/${c.segments}${gm ? " (ЛКМ +1, ПКМ −1)" : ""}">
      ${renderClockSvg(c.segments, c.filled, c.color, 44)}
      <div class="vd-ch-meta">
        <b>${esc(c.name)}</b>
        <small>${c.filled} / ${c.segments}${!c.visibleToPlayers ? " · тайно" : ""}</small>
      </div>
    </div>`).join("");
  if (gm && !host.dataset.bound) {
    host.dataset.bound = "1";
    host.addEventListener("click", ev => {
      const it = ev.target.closest("[data-clock-id]");
      if (it) tickClock(it.dataset.clockId, 1);
    });
    host.addEventListener("contextmenu", ev => {
      const it = ev.target.closest("[data-clock-id]");
      if (!it) return;
      ev.preventDefault();
      tickClock(it.dataset.clockId, -1);
    });
  }
  if (!existing) document.body.append(host);
}

/* -------------------------------------------------------------------------- */
/*  Синхронизированный Таймер обратного отсчёта (песочные часы)                */
/* -------------------------------------------------------------------------- */

let activeTimer = null;
let timerInterval = null;
let timerHideTimeout = null;

function clearTimerHandles() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
  if (timerHideTimeout) { clearTimeout(timerHideTimeout); timerHideTimeout = null; }
}

function renderTimerHud() {
  const existing = document.getElementById("vd-countdown-hud");
  if (!activeTimer) {
    clearTimerHandles();
    existing?.remove();
    return;
  }
  const leftMs = Math.max(0, activeTimer.endAt - Date.now());
  const leftSec = Math.ceil(leftMs / 1000);
  const done = leftSec <= 0;
  // После истечения таймера DOM уже в финальном состоянии — не пересобираем его повторно
  if (done && activeTimer.chimed && existing?.classList.contains("done")) return;
  const mm = String(Math.floor(leftSec / 60)).padStart(2, "0");
  const ss = String(leftSec % 60).padStart(2, "0");
  const pct = activeTimer.durationSec > 0 ? Math.max(0, Math.min(100, (leftMs / (activeTimer.durationSec * 1000)) * 100)) : 0;
  const urgent = leftSec <= 10 && leftSec > 0;
  const timeText = done ? "00:00" : `${mm}:${ss}`;
  const lblText = activeTimer.label || "Время пошло!";
  let el = existing;
  if (!el) {
    el = Object.assign(document.createElement("aside"), { id: "vd-countdown-hud", className: "vd-countdown-hud" });
    el.innerHTML = `
      <div class="vd-cd-row">
        <i class="fa-solid fa-hourglass-half"></i>
        <span class="vd-cd-lbl"></span>
        <b class="vd-cd-time"></b>
        ${game.user?.isGM ? `<button type="button" class="vd-cd-x" data-act="stop" title="Остановить таймер"><i class="fa-solid fa-xmark"></i></button>` : ""}
      </div>
      <div class="vd-cd-bar"><span></span></div>`;
    el.querySelector(".vd-cd-lbl").textContent = lblText;
    if (game.user?.isGM) {
      el.querySelector('[data-act="stop"]')?.addEventListener("click", () => stopCountdownTimer());
    }
    document.body.append(el);
  } else {
    const lblEl = el.querySelector(".vd-cd-lbl");
    if (lblEl && lblEl.textContent !== lblText) lblEl.textContent = lblText;
  }
  el.classList.toggle("urgent", urgent);
  el.classList.toggle("done", done);
  const timeEl = el.querySelector(".vd-cd-time");
  if (timeEl && timeEl.textContent !== timeText) timeEl.textContent = timeText;
  const barEl = el.querySelector(".vd-cd-bar > span");
  if (barEl) barEl.style.width = `${pct.toFixed(1)}%`;
  if (done && !activeTimer.chimed) {
    activeTimer.chimed = true;
    clearTimerHandles();
    playSound("monster-roar");
    const finishedTimer = activeTimer;
    timerHideTimeout = setTimeout(() => {
      timerHideTimeout = null;
      if (activeTimer === finishedTimer) {
        activeTimer = null;
        renderTimerHud();
      }
    }, 4500);
  }
}

export function handleTimerBroadcast(data, senderId = null) {
  if (!senderId || !game.users.get(senderId)?.isGM) return;
  if (!data || data.action === "stop") {
    activeTimer = null;
    clearTimerHandles();
    renderTimerHud();
    return;
  }
  if (data.action === "start") {
    clearTimerHandles();
    const durationSec = Math.max(1, Math.min(3600, Number(data.durationSec ?? data.seconds) || 60));
    activeTimer = {
      label: String(data.label || "Время на решение!").slice(0, 80),
      durationSec,
      endAt: Date.now() + durationSec * 1000,
      chimed: false
    };
    playSound("ui-turn");
    timerInterval = setInterval(renderTimerHud, 250);
    renderTimerHud();
  }
}

export function startCountdownTimer(seconds = 30, label = "Время на решение!") {
  if (!game.user?.isGM) return refuse("Запускать таймер может только ведущий.");
  const sec = Math.max(5, Math.min(3600, Number(seconds) || 30));
  const payload = { action: "start", seconds: sec, durationSec: sec, label: String(label || "Время на решение!") };
  handleTimerBroadcast(payload, game.user.id);
  broadcast("gmTimer", payload);
  return { ...payload, endAt: activeTimer?.endAt ?? (Date.now() + sec * 1000) };
}

export function stopCountdownTimer() {
  if (!game.user?.isGM) return;
  const payload = { action: "stop" };
  handleTimerBroadcast(payload, game.user.id);
  broadcast("gmTimer", payload);
}

let clocksRegistered = false;
export function registerClocksHooks() {
  if (clocksRegistered) return;
  clocksRegistered = true;
  registerBroadcast("gmTimer", (data, senderId) => handleTimerBroadcast(data, senderId));
  Hooks.once("ready", () => renderClocksHud());
}

/* -------------------------------------------------------------------------- */
/*  Окно «Часы прогресса и Таймер» (ApplicationV2)                            */
/* -------------------------------------------------------------------------- */

export class ClocksTimersApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-clocks-timers",
    classes: ["vedmak", "vd-tool-win", "vd-clocks-app"],
    window: { title: "Часы прогресса и Таймер", icon: "fa-solid fa-clock", resizable: true },
    position: { width: 720, height: 600 },
    actions: {
      createClock: ClocksTimersApp.#onCreateClock,
      tickUp: ClocksTimersApp.#onTickUp,
      tickDown: ClocksTimersApp.#onTickDown,
      toggleVisible: ClocksTimersApp.#onToggleVisible,
      togglePin: ClocksTimersApp.#onTogglePin,
      deleteClock: ClocksTimersApp.#onDeleteClock,
      startPresetTimer: ClocksTimersApp.#onStartPresetTimer,
      startCustomTimer: ClocksTimersApp.#onStartCustomTimer,
      stopTimer: ClocksTimersApp.#onStopTimer
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/clocks-timers.hbs", scrollable: [".vd-cl-list"] }
  };

  static open() {
    if (!game.user?.isGM) return refuse("Управление часами и таймером доступно только ведущему.");
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (existing) { existing.render({ force: true }); existing.bringToFront?.(); return existing; }
    const app = new this();
    app.render({ force: true });
    return app;
  }

  async _prepareContext() {
    const store = readClocksStore();
    return {
      clocks: store.clocks.map(c => ({
        ...c,
        svg: renderClockSvg(c.segments, c.filled, c.color, 58),
        full: c.filled >= c.segments,
        colorLabel: CLOCK_COLORS[c.color]?.label ?? c.color
      })),
      colors: Object.entries(CLOCK_COLORS).map(([key, v]) => ({ key, label: v.label })),
      segmentsList: [4, 6, 8, 10, 12],
      timerActive: Boolean(activeTimer),
      timerPresets: [
        { sec: 15, label: "15 сек" },
        { sec: 30, label: "30 сек" },
        { sec: 60, label: "1 мин" },
        { sec: 120, label: "2 мин" },
        { sec: 300, label: "5 мин" }
      ]
    };
  }

  static async #onCreateClock() {
    const root = this.element;
    const name = String(root?.querySelector('input[name="clkName"]')?.value ?? "").trim() || "Новый счётчик";
    const segments = Number(root?.querySelector('select[name="clkSegs"]')?.value) || 6;
    const color = root?.querySelector('select[name="clkColor"]')?.value || "crimson";
    const visibleToPlayers = Boolean(root?.querySelector('input[name="clkPublic"]')?.checked);
    const autoDayTick = Boolean(root?.querySelector('input[name="clkAutoDay"]')?.checked);
    const onFillNote = String(root?.querySelector('input[name="clkNote"]')?.value ?? "").trim();
    await createClock({ name, segments, color, visibleToPlayers, autoDayTick, onFillNote, pinned: true });
    this.render();
  }

  static async #onTickUp(_ev, target) { await tickClock(target.dataset.id, 1); this.render(); }
  static async #onTickDown(_ev, target) { await tickClock(target.dataset.id, -1); this.render(); }

  static async #onToggleVisible(_ev, target) {
    const c = readClocksStore().clocks.find(x => x.id === target.dataset.id);
    if (!c) return;
    await updateClockField(c.id, { visibleToPlayers: !c.visibleToPlayers });
    this.render();
  }

  static async #onTogglePin(_ev, target) {
    const c = readClocksStore().clocks.find(x => x.id === target.dataset.id);
    if (!c) return;
    await updateClockField(c.id, { pinned: !c.pinned });
    this.render();
  }

  static async #onDeleteClock(_ev, target) {
    await deleteClock(target.dataset.id);
    this.render();
  }

  static #onStartPresetTimer(_ev, target) {
    const sec = Number(target.dataset.sec) || 30;
    const lbl = String(this.element?.querySelector('input[name="tmrLabel"]')?.value ?? "").trim() || "Время на решение!";
    startCountdownTimer(sec, lbl);
    this.render();
  }

  static #onStartCustomTimer() {
    const sec = Number(this.element?.querySelector('input[name="tmrSec"]')?.value) || 45;
    const lbl = String(this.element?.querySelector('input[name="tmrLabel"]')?.value ?? "").trim() || "Время на решение!";
    startCountdownTimer(sec, lbl);
    this.render();
  }

  static #onStopTimer() {
    stopCountdownTimer();
    this.render();
  }
}
