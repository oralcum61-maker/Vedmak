// Часы календаря (PLAN 4.266): табличка слева сверху под нексусом — небесный диск, время, дата, погода, праздник.
// Видна всем. Ведущему при наведении — быстрые кнопки времени и ход часов; щелчок по табличке — окно календаря.

import { setting } from "../util.mjs";
import {
  dateOf, daylight, sunTimes, moonOf, partOfDay, currentWeather, weatherInfo, holidaysOn, advance, flowState, setFlow, flowLabel
} from "../calendar/calendar.mjs";
import { skySvg, moonSvg } from "../calendar/glyphs.mjs";
import { bindTimeWheel } from "../calendar/time-wheel.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class CalendarClock extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-calendar-clock",
    classes: ["vedmak", "cal-clock"],
    window: { frame: false, positioned: false },
    actions: {
      open: CalendarClock.#onOpen,
      step: CalendarClock.#onStep,
      flow: CalendarClock.#onFlow
    }
  };

  static PARTS = { body: { template: "systems/vedmak/templates/apps/calendar-clock.hbs" } };

  static #lastSig = null;

  static get instance() { return foundry.applications.instances.get("vedmak-calendar-clock"); }

  static #displaySig() {
    const t = game.time.worldTime, d = dateOf(t), flow = flowState();
    const w = currentWeather().key;
    const fest = holidaysOn(d.year, d.month, d.day).map(f => f.name).join(",");
    return `${d.year}|${d.month}|${d.day}|${d.hour}:${d.minute}|${w}|${fest}|${flow.on ? 1 : 0}|${flow.speed}|${game.paused ? 1 : 0}`;
  }

  /** Показать, перерисовать или убрать — по настройке клиента. */
  static refresh({ force = false } = {}) {
    const want = setting("calendarClock", true) && game.ready;
    const app = CalendarClock.instance;
    if (!want) {
      CalendarClock.#lastSig = null;
      app?.close();
      document.getElementById("vedmak-calendar-clock")?.remove();
      return;
    }
    const sig = CalendarClock.#displaySig();
    if (!force && app?.rendered && app.element?.isConnected && sig === CalendarClock.#lastSig) return;
    CalendarClock.#lastSig = sig;
    (app ?? new CalendarClock()).render({ force: true });
  }

  _onClose(options) {
    super._onClose?.(options);
    CalendarClock.#lastSig = null;
  }

  _insertElement(element) {
    const column = document.getElementById("ui-left-column-2");
    const nexus = document.getElementById("vedmak-nexus");
    if (nexus?.parentElement) nexus.after(element);
    else if (column) column.prepend(element);
    else document.body.append(element);
    return element;
  }

  async _prepareContext() {
    const t = game.time.worldTime, d = dateOf(t), sun = sunTimes(d.doy), moon = moonOf(d.dayIndex);
    const w = weatherInfo(currentWeather().key), flow = flowState();
    const fest = holidaysOn(d.year, d.month, d.day);
    return {
      gm: game.user.isGM, d, part: partOfDay(t), hh: String(d.hour).padStart(2, "0"), mm: String(d.minute).padStart(2, "0"), weather: w, fest, flow, flowLabel: flowLabel(flow.speed),
      sky: skySvg(d.hour + d.minute / 60, sun, daylight(t), moon.phase), moon, moonSvg: moonSvg(moon.phase, 14)
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    bindTimeWheel(this.element);
  }

  static #onOpen() { game.vedmak.calendar.open(); }
  static #onStep(event, target) { event.stopPropagation(); advance(Number(target.dataset.sec) || 0); }
  static #onFlow(event) { event.stopPropagation(); const f = flowState(); setFlow({ on: !f.on }); }

  static registerHooks() {
    let pending = null;
    const later = () => { clearTimeout(pending); pending = setTimeout(() => CalendarClock.refresh(), 120); };
    Hooks.on("vedmakCalendarChanged", later);
    Hooks.on("canvasReady", later);
    Hooks.on("pauseGame", later);
    Hooks.once("ready", () => CalendarClock.refresh());
  }
}
