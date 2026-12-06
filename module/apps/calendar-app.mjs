// Окно календаря (PLAN 4.266). Слева — сегодня: небо, час, солнце и луна, управление временем (ведущему); посередине —
// месяц сеткой с праздниками и луной; справа — погода и праздники года. Игрок видит всё, но менять ничего не может.
// Перерисовка — по хуку vedmakCalendarChanged; если ведущий печатает в поле, часть с полем не перерисовывается.

import { refuse, esc } from "../util.mjs";
import { WEATHER, FESTIVALS, FLOW_SPEEDS, MONTHS_OF, WEEKDAYS_SHORT, TWILIGHT_HOURS } from "../calendar/config.mjs";
import { MONTHS } from "../config/settlement-core.mjs";
import {
  dateOf, timeOf, monthGrid, sunTimes, daylight, moonOf, partOfDay, holidaysOn, holidaysOfYear, currentWeather, weatherInfo,
  setWeather, rollWeather, advance, advanceTo, setDate, flowState, setFlow, saveHoliday, deleteHoliday, toggleFestival,
  announceDay, sceneFollowsCalendar, DAY
} from "../calendar/calendar.mjs";
import { syncAll } from "../calendar/scene-sync.mjs";
import { skySvg, moonSvg, dialSvg } from "../calendar/glyphs.mjs";
import { bindTimeWheel } from "../calendar/time-wheel.mjs";
import { openPartyCamp } from "../combat/camp.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const fmtHour = h => {
  const total = Math.round(h * 60);
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(((total % 60) + 60) % 60).padStart(2, "0")}`;
};
const pad2 = n => String(n).padStart(2, "0");

// Шаги времени по строкам: минуты, часы, дни — назад и вперёд
const DIAL = [
  { label: "Минуты", unit: 60, steps: [15, 5, 1], word: "мин" },
  { label: "Часы", unit: 3600, steps: [6, 3, 1], word: "ч" },
  { label: "Дни", unit: 86400, steps: [7, 1], word: "дн", tip: { 7: "Неделя" } }
].map(r => ({
  label: r.label,
  back: r.steps.map(n => ({ sec: -n * r.unit, text: `−${n}`, aria: `Назад на ${n} ${r.word}`, tip: r.tip?.[n] ? `${r.tip[n]} назад` : "" })),
  fwd: [...r.steps].reverse().map(n => ({ sec: n * r.unit, text: `+${n}`, aria: `Вперёд на ${n} ${r.word}`, tip: r.tip?.[n] ? `${r.tip[n]} вперёд` : "" }))
}));
// Короткие подписи скоростей для рейки; полная — в подсказке
const SPEED_SHORT = { 1: "×1", 10: "×10", 60: "×60", 300: "×300", 900: "×900" };
const daysWord = n => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? "день" : a >= 2 && a <= 4 && (b < 12 || b > 14) ? "дня" : "дней"; };
const SHIFT_UNITS = [{ sec: 60, label: "минут" }, { sec: 3600, label: "часов" }, { sec: 86400, label: "дней" }, { sec: 604800, label: "недель" }];

export class CalendarApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-calendar",
    classes: ["vedmak", "vedmak-dialog", "cal-app"],
    window: { title: "Календарь", icon: "fa-solid fa-calendar-days", resizable: true },
    position: { width: 1140, height: 770 },
    actions: {
      step: CalendarApp.#onStep,
      to: CalendarApp.#onTo,
      flow: CalendarApp.#onFlow,
      speed: CalendarApp.#onSpeed,
      setTime: CalendarApp.#onSetTime,
      shift: CalendarApp.#onShift,
      page: CalendarApp.#onPage,
      today: CalendarApp.#onToday,
      goDay: CalendarApp.#onGoDay,
      weather: CalendarApp.#onWeather,
      rollWeather: CalendarApp.#onRollWeather,
      autoWeather: CalendarApp.#onAutoWeather,
      announce: CalendarApp.#onAnnounce,
      sceneToggle: CalendarApp.#onSceneToggle,
      addHoliday: CalendarApp.#onAddHoliday,
      editHoliday: CalendarApp.#onEditHoliday,
      saveHoliday: CalendarApp.#onSaveHoliday,
      cancelHoliday: CalendarApp.#onCancelHoliday,
      deleteHoliday: CalendarApp.#onDeleteHoliday,
      toggleFestival: CalendarApp.#onToggleFestival,
      camp: CalendarApp.#onCamp
    }
  };

  static PARTS = {
    today: { template: "systems/vedmak/templates/apps/calendar/today.hbs" },
    month: { template: "systems/vedmak/templates/apps/calendar/month.hbs" },
    side: { template: "systems/vedmak/templates/apps/calendar/side.hbs", scrollable: [".cal-scroll"] }
  };

  /** Листаемый месяц: {year, month}; null — текущий. */
  page = null;
  /** Праздник в правке: объект или null. */
  editing = null;
  /** Свой сдвиг времени: сколько и чего (секунд в единице) — помнится между перерисовками. */
  shift = { n: 2, unit: 3600 };

  static open() {
    const app = foundry.applications.instances.get("vedmak-calendar") ?? new CalendarApp();
    app.render({ force: true });
    return app;
  }

  async _prepareContext() {
    const t = game.time.worldTime, d = dateOf(t), sun = sunTimes(d.doy), moon = moonOf(d.dayIndex), light = daylight(t);
    const page = this.page ?? { year: d.year, month: d.month };
    const w = currentWeather(), wi = weatherInfo(w.key), flow = flowState();
    // Сетка месяца: день, праздники, луна, сегодня
    const weeks = monthGrid(page.year, page.month).map(week => week.map(day => {
      if (!day) return { empty: true };
      const di = Math.floor(timeOf({ year: page.year, month: page.month, day }) / DAY);
      const m = moonOf(di);
      const fest = holidaysOn(page.year, page.month, day);
      return { day, today: di === d.dayIndex, past: di < d.dayIndex, fest, festName: fest[0]?.name ?? "", festMore: fest.length > 1 ? fest.length - 1 : 0,
        festTip: fest.map(f => f.name).join(", "),
        moon: m.full || m.new ? { label: m.label, svg: moonSvg(m.phase, 12) } : null };
    }));
    const scene = canvas?.scene;
    return {
      gm: game.user.isGM, d, part: partOfDay(t), hh: pad2(d.hour), mm: pad2(d.minute),
      shift: { n: this.shift.n, units: SHIFT_UNITS.map(u => ({ ...u, selected: u.sec === this.shift.unit })) },
      sky: skySvg(d.hour + d.minute / 60, sun, light, moon.phase), dial: dialSvg(d.hour + d.minute / 60, sun, TWILIGHT_HOURS),
      steps: DIAL,
      sunrise: fmtHour(sun.rise), sunset: fmtHour(sun.set), dayLength: fmtHour(sun.set - sun.rise),
      moon, moonSvg: moonSvg(moon.phase, 26),
      flow, flowLabel: FLOW_SPEEDS.find(s => s.speed === flow.speed)?.label ?? `×${flow.speed}`,
      speeds: FLOW_SPEEDS.map(s => ({ ...s, short: SPEED_SHORT[s.speed] ?? `×${s.speed}`, selected: s.speed === flow.speed })),
      months: MONTHS.map((label, i) => ({ value: i + 1, label, selected: i + 1 === d.month })),
      page, pageLabel: `${MONTHS[page.month - 1]} ${page.year}`, pageMonth: MONTHS[page.month - 1], weeks, weekdays: WEEKDAYS_SHORT,
      isCurrentPage: page.year === d.year && page.month === d.month,
      weather: { ...wi, auto: w.auto },
      weathers: Object.entries(WEATHER).map(([key, v]) => ({ key, ...v, active: key === w.key })),
      holidays: this.#holidays(page.year, d),
      editing: this.editing ? { ...this.editing, months: MONTHS.map((label, i) => ({ value: i + 1, label, selected: i + 1 === Number(this.editing.month) })) } : null,
      scene: scene ? { name: scene.name, follows: sceneFollowsCalendar(scene) } : null,
      festivalCount: FESTIVALS.length
    };
  }

  /** Праздники года: когда, прошёл ли, сколько дней до ближайшего. */
  #holidays(year, d) {
    let nextMarked = false;
    return holidaysOfYear(year).map(h => {
      const until = Math.floor(timeOf({ year, month: h.month, day: h.day }) / DAY) - d.dayIndex;
      const next = !nextMarked && until > 0;
      if (next) nextMarked = true;
      return { ...h, when: `${h.day} ${MONTHS_OF[h.month - 1]}`, today: until === 0, past: until < 0,
        soon: next ? `через ${until} ${daysWord(until)}` : "" };
    });
  }

  /** Перерисовать, не трогая часть, где ведущий сейчас печатает. */
  refreshSafely() {
    if (!this.rendered) return;
    const focus = this.element.querySelector("input:focus, textarea:focus, select:focus");
    const part = focus?.closest("[data-application-part]")?.dataset.applicationPart;
    const parts = Object.keys(this.constructor.PARTS).filter(p => p !== part);
    this.render({ parts });
  }

  /* ------------------------------ Время ------------------------------ */

  _onRender(context, options) {
    super._onRender?.(context, options);
    const today = this.element.querySelector('[data-application-part="today"]');
    if (!today || (options.parts && !options.parts.includes("today"))) return;
    bindTimeWheel(today);
    // Свой сдвиг помнится, даже если ведущий только поменял поля и нажал другую кнопку
    today.querySelector(".cal-shift")?.addEventListener("change", () => {
      const n = Math.round(Number(today.querySelector('[name="cal-shift-n"]')?.value) || 0);
      this.shift = { n: Math.max(1, Math.min(999, n || 1)), unit: Number(today.querySelector('[name="cal-shift-u"]')?.value) || 3600 };
    });
  }

  static #onStep(event, target) { if (game.user.isGM) advance(Number(target.dataset.sec) || 0); }
  /** Свой сдвиг: число × единица, назад или вперёд. */
  static #onShift(event, target) {
    if (!game.user.isGM) return;
    const n = Math.max(1, Math.min(999, Math.round(Number(this.element.querySelector('[name="cal-shift-n"]')?.value) || 0)));
    const unit = Number(this.element.querySelector('[name="cal-shift-u"]')?.value) || 3600;
    this.shift = { n, unit };
    advance(n * unit * (Number(target.dataset.dir) || 1));
  }
  static #onTo(event, target) { if (game.user.isGM) advanceTo(target.dataset.to); }
  static #onFlow() { if (game.user.isGM) setFlow({ on: !flowState().on }); }
  static #onSpeed(event, target) { if (game.user.isGM) setFlow({ speed: Number(target.dataset.speed) || 60 }); }
  static #onCamp() { if (game.user.isGM) openPartyCamp(); }

  static async #onSetTime() {
    if (!game.user.isGM) return;
    const el = this.element;
    const val = n => Number(el.querySelector(`[name="cal-${n}"]`)?.value);
    const [hour, minute] = String(el.querySelector('[name="cal-time"]')?.value ?? "").split(":").map(Number);
    const parts = { year: val("year"), month: val("month"), day: val("day") };
    if (Number.isFinite(hour)) Object.assign(parts, { hour, minute: minute || 0 });
    if (!(parts.year > 0)) return refuse("Укажите год.");
    await setDate(parts);
    this.page = null;
  }

  /* ------------------------------ Месяц ------------------------------ */

  static #onPage(event, target) {
    const d = dateOf(), p = this.page ?? { year: d.year, month: d.month };
    let { year, month } = p;
    month += Number(target.dataset.dir) || 0;
    if (month < 1) { month = 12; year--; }
    if (month > 12) { month = 1; year++; }
    this.page = { year, month };
    this.render({ parts: ["month", "side"] });
  }

  static #onToday() { this.page = null; this.render({ parts: ["month", "side"] }); }

  /** Щелчок по дню: ведущему — перенести время на этот день, оставив час. */
  static async #onGoDay(event, target) {
    if (!game.user.isGM) return;
    const d = dateOf(), p = this.page ?? { year: d.year, month: d.month };
    const day = Number(target.dataset.day);
    if (!day) return;
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Перейти на день" },
      content: `<p>Перевести время мира на <b>${day} ${MONTHS_OF[p.month - 1]} ${p.year}</b>, ${d.timeLabel}?</p>`
        + `<p class="hint">Эликсиры, масла и прочее, что идёт по времени мира, отсчитают этот срок.</p>`
    });
    if (ok) await setDate({ year: p.year, month: p.month, day });
  }

  /* ------------------------------ Погода ------------------------------ */

  static #onWeather(event, target) { if (game.user.isGM) setWeather(target.dataset.key, { auto: false, announce: false }); }
  static #onRollWeather() { if (game.user.isGM) rollWeather({ announce: true }); }
  static #onAutoWeather() { if (game.user.isGM) setWeather(currentWeather().key, { auto: !currentWeather().auto }); }
  static #onAnnounce() { if (game.user.isGM) announceDay(); }

  static async #onSceneToggle() {
    const scene = canvas?.scene;
    if (!game.user.isGM || !scene) return;
    await scene.setFlag("vedmak", "calendar", !sceneFollowsCalendar(scene));
    if (sceneFollowsCalendar(scene)) syncAll({ animate: 1500 });
    this.render({ parts: ["side"] });
  }

  /* ------------------------------ Праздники ------------------------------ */

  static #onAddHoliday() {
    if (!game.user.isGM) return;
    const d = dateOf(), p = this.page ?? { year: d.year, month: d.month };
    this.editing = { id: "", name: "", month: p.month, day: p.month === d.month ? d.day : 1, text: "", year: null };
    this.render({ parts: ["side"] });
  }

  static #onEditHoliday(event, target) {
    if (!game.user.isGM) return;
    const year = (this.page ?? dateOf()).year;
    const h = holidaysOfYear(year).find(x => x.id === target.dataset.id && x.custom);
    if (h) { this.editing = { ...h }; this.render({ parts: ["side"] }); }
  }

  static async #onSaveHoliday() {
    if (!game.user.isGM) return;
    const f = this.element.querySelector(".cal-hol-form");
    const get = n => f?.querySelector(`[name="${n}"]`);
    const once = get("hol-once")?.checked;
    const d = dateOf(), p = this.page ?? { year: d.year, month: d.month };
    await saveHoliday({ id: this.editing?.id, name: get("hol-name")?.value, month: get("hol-month")?.value, day: get("hol-day")?.value,
      text: get("hol-text")?.value, year: once ? p.year : null });
    this.editing = null;
  }

  static #onCancelHoliday() { this.editing = null; this.render({ parts: ["side"] }); }

  static async #onDeleteHoliday(event, target) {
    if (!game.user.isGM) return;
    const year = (this.page ?? dateOf()).year;
    const h = holidaysOfYear(year).find(x => x.id === target.dataset.id);
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "Удалить праздник" },
      content: `<p>Удалить праздник «${esc(h?.name ?? "")}»?</p>` });
    if (ok) await deleteHoliday(target.dataset.id);
  }

  static #onToggleFestival(event, target) { if (game.user.isGM) toggleFestival(target.dataset.id); }

  static registerHooks() {
    let pending = null;
    Hooks.on("vedmakCalendarChanged", () => {
      clearTimeout(pending);
      pending = setTimeout(() => foundry.applications.instances.get("vedmak-calendar")?.refreshSafely(), 150);
    });
    Hooks.on("canvasReady", () => foundry.applications.instances.get("vedmak-calendar")?.refreshSafely());
  }
}
