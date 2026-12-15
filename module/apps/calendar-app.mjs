// Окно календаря (PLAN 4.266). Слева — сегодня: небо, час, солнце и луна, управление временем (ведущему); посередине —
// месяц сеткой с праздниками и луной; справа — погода и праздники года. Игрок видит всё, но менять ничего не может.
// Перерисовка — по хуку vedmakCalendarChanged; если ведущий печатает в поле, часть с полем не перерисовывается.

import { refuse, esc, setting } from "../util.mjs";
import { WEATHER, SEASON_WEATHER, FESTIVALS, FLOW_SPEEDS, MONTHS_OF, WEEKDAYS_SHORT, TWILIGHT_HOURS } from "../calendar/config.mjs";
import { MONTHS } from "../config/settlement-core.mjs";
import {
  dateOf, timeOf, monthGrid, sunTimes, daylight, moonOf, partOfDay, holidaysOn, holidaysOfYear, currentWeather, weatherInfo,
  setWeather, rollWeather, advance, advanceTo, setDate, flowState, setFlow, saveHoliday, deleteHoliday, toggleFestival,
  announceDay, sceneFollowsCalendar, DAY, seasonOf,
  calendarReminders, addCalendarReminder, deleteCalendarReminder, formatRemainingTime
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
      selectDay: CalendarApp.#onSelectDay,
      goDay: CalendarApp.#onGoDay,
      addDayReminder: CalendarApp.#onAddDayReminder,
      settlementWeek: CalendarApp.#onSettlementWeek,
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
      addReminder: CalendarApp.#onAddReminder,
      deleteReminder: CalendarApp.#onDeleteReminder,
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
  /** Выбранный день (dayIndex) для ленты повестки дня; null — сегодня. */
  selectedDay = null;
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
    const eventsByDay = this.#collectDayEvents();
    const selDi = Number.isInteger(this.selectedDay) ? this.selectedDay : d.dayIndex;
    // Сетка месяца: день, праздники, луна, события мира, сегодня
    const weeks = monthGrid(page.year, page.month).map(week => week.map(day => {
      if (!day) return { empty: true };
      const di = Math.floor(timeOf({ year: page.year, month: page.month, day }) / DAY);
      const m = moonOf(di);
      const fest = holidaysOn(page.year, page.month, day);
      const evs = eventsByDay.get(di) ?? [];
      const evDots = [...new Set(evs.map(e => e.kind))].slice(0, 3);
      const evTip = evs.length ? evs.slice(0, 4).map(e => `• ${e.label}`).join("\n") + (evs.length > 4 ? `\n+${evs.length - 4} ещё` : "") : "";
      const tipParts = [fest.map(f => f.name).join(", "), m.full || m.new ? m.label : "", evTip].filter(Boolean);
      return {
        day, dayIndex: di, today: di === d.dayIndex, selected: di === selDi, past: di < d.dayIndex,
        fest, festName: fest[0]?.name ?? "", festMore: fest.length > 1 ? fest.length - 1 : 0,
        festTip: fest.map(f => f.name).join(", "),
        evCount: evs.length, evDots, evTip, fullTip: tipParts.join(" · "),
        moon: m.full || m.new ? { label: m.label, svg: moonSvg(m.phase, 12) } : null
      };
    }));
    const selDate = dateOf(selDi * DAY + 12 * 3600);
    const selFest = holidaysOn(selDate.year, selDate.month, selDate.day);
    const selEvents = eventsByDay.get(selDi) ?? [];
    const selMoon = moonOf(selDi);
    const hasSettlements = !!game.actors?.some(a => a.type === "settlement");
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
      selectedDayInfo: {
        dayIndex: selDi,
        year: selDate.year,
        month: selDate.month,
        day: selDate.day,
        isToday: selDi === d.dayIndex,
        dateLabel: selDate.dateLabel,
        weekdayLabel: selDate.weekdayLabel,
        moonLabel: selMoon.label,
        fest: selFest,
        events: selEvents
      },
      weather: { ...wi, auto: w.auto },
      weathers: Object.entries(WEATHER).map(([key, v]) => ({ key, ...v, active: key === w.key })),
      forecast5: this.#forecast5(d),
      hasSettlements,
      holidays: this.#holidays(page.year, d),
      editing: this.editing ? { ...this.editing, months: MONTHS.map((label, i) => ({ value: i + 1, label, selected: i + 1 === Number(this.editing.month) })) } : null,
      scene: scene ? { name: scene.name, follows: sceneFollowsCalendar(scene) } : null,
      festivalCount: FESTIVALS.length
    };
  }

  /** Собрать события мира по дню (dayIndex): таймеры ГМа, дедлайны расследований/заказов, слухи, заказы лавок, постройки владений. */
  #collectDayEvents() {
    const map = new Map();
    const isGM = !!game.user?.isGM;
    const push = (worldTime, ev) => {
      if (worldTime == null || worldTime === "") return;
      const wt = Number(worldTime);
      if (!Number.isFinite(wt)) return;
      const di = Math.floor(wt / DAY);
      const arr = map.get(di) ?? [];
      arr.push({ ...ev, timeLabel: dateOf(wt).timeLabel });
      map.set(di, arr);
    };

    if (isGM) {
      for (const r of calendarReminders()) {
        push(r.dueAt, { kind: "rem", icon: "fa-solid fa-bell", label: r.text, done: !!r.triggered });
      }
      try {
        for (const r of game.settings.get("vedmak", "diplomatRumors")?.list ?? []) {
          if (!r.notified && r.deliverAt != null && r.deliverAt !== "" && Number.isFinite(Number(r.deliverAt))) {
            push(r.deliverAt, { kind: "rumor", icon: "fa-solid fa-envelope", label: `Слух фракции: ${r.factionName || r.title || "донесение"}` });
          }
        }
      } catch { /* ignore */ }
    }

    try {
      for (const m of game.settings.get("vedmak", "mysteries")?.list ?? []) {
        if (m.solved || m.deadlineAt == null || m.deadlineAt === "" || !Number.isFinite(Number(m.deadlineAt))) continue;
        if (!isGM && !m.visible) continue;
        push(m.deadlineAt, { kind: "inv", icon: "fa-solid fa-magnifying-glass", label: `Дедлайн тайны: ${m.goal || "Расследование"}` });
      }
    } catch { /* ignore */ }

    try {
      for (const c of game.settings.get("vedmak", "contracts")?.list ?? []) {
        if (c.status === "done" || c.status === "failed") continue;
        const dDays = Math.floor(Number(c.deadlineDays) || 0);
        if (dDays > 0 && c.createdAt != null && c.createdAt !== "" && Number.isFinite(Number(c.createdAt))) {
          push(Number(c.createdAt) + dDays * DAY, { kind: "ctr", icon: "fa-solid fa-scroll", label: `Срок заказа: ${c.title || "Заказ"}` });
        }
      }
    } catch { /* ignore */ }

    for (const a of game.actors ?? []) {
      if (a.type === "loot" && Array.isArray(a.system?.orders)) {
        for (const o of a.system.orders) {
          if (o.status === "pending" && o.readyAt != null && o.readyAt !== "" && Number.isFinite(Number(o.readyAt))) {
            push(o.readyAt, { kind: "order", icon: "fa-solid fa-hammer", label: `Заказ готов (${a.name}): ${o.itemName || o.name || "изделие"}` });
          }
        }
      } else if (a.type === "estate" && (isGM || a.isOwner)) {
        for (const add of a.system?.additions ?? []) {
          if (add.status === "building" && add.finishAt != null && add.finishAt !== "" && Number.isFinite(Number(add.finishAt))) {
            push(add.finishAt, { kind: "estate", icon: "fa-solid fa-landmark", label: `${a.name}: постройка готова` });
          }
        }
        for (const fort of a.system?.fortifications ?? []) {
          if (fort.status === "building" && fort.finishAt != null && fort.finishAt !== "" && Number.isFinite(Number(fort.finishAt))) {
            push(fort.finishAt, { kind: "estate", icon: "fa-solid fa-chess-rook", label: `${a.name}: укрепление готово` });
          }
        }
        const nextHarvest = a.system?.harvest?.nextAt;
        if (nextHarvest != null && nextHarvest !== "" && Number.isFinite(Number(nextHarvest)) && (Number(nextHarvest) !== 0 || a.system?.isRural)) {
          push(nextHarvest, { kind: "estate", icon: "fa-solid fa-wheat-awn", label: `${a.name}: сбор урожая` });
        }
      }
    }

    return map;
  }

  /** Детерминированный прогноз погоды на 5 следующих дней по сезонным весам. */
  #forecast5(d) {
    const out = [];
    for (let i = 1; i <= 5; i++) {
      const di = d.dayIndex + i;
      const fd = dateOf(di * DAY + 12 * 3600);
      const table = SEASON_WEATHER[seasonOf(fd.month)] ?? SEASON_WEATHER.spring;
      const entries = Object.entries(table);
      const total = entries.reduce((s, [, w]) => s + w, 0);
      const hash = (((di + 17) * 2654435761) >>> 0) % Math.max(1, total);
      let acc = 0, pick = "clear";
      for (const [k, w] of entries) { acc += w; if (hash < acc) { pick = k; break; } }
      const wi = weatherInfo(pick);
      out.push({
        day: fd.day,
        weekday: fd.weekdayShort,
        dateLabel: fd.dateLabel,
        key: pick,
        label: wi.short || wi.label,
        fullLabel: wi.label,
        glyph: wi.glyph
      });
    }
    return out;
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

  async _onRender(context, options) {
    await super._onRender?.(context, options);
    const today = this.element.querySelector('[data-application-part="today"]');
    if (today && (!options.parts || options.parts.includes("today"))) {
      bindTimeWheel(today);
      // Свой сдвиг помнится, даже если ведущий только поменял поля и нажал другую кнопку
      today.querySelector(".cal-shift")?.addEventListener("change", () => {
        const n = Math.round(Number(today.querySelector('[name="cal-shift-n"]')?.value) || 0);
        this.shift = { n: Math.max(1, Math.min(999, n || 1)), unit: Number(today.querySelector('[name="cal-shift-u"]')?.value) || 3600 };
      });
    }
    const side = this.element.querySelector('[data-application-part="side"]');
    if (side && (!options.parts || options.parts.includes("side"))) {
      this.#renderReminders(side);
      const sceneLbl = side.querySelector(".cal-scene");
      if (sceneLbl && !setting("calendarScenes", true)) {
        sceneLbl.classList.add("is-disabled");
        sceneLbl.setAttribute("aria-disabled", "true");
        sceneLbl.dataset.tooltip = "Отключено в настройках мира («Календарь: время суток и погода на сценах»)";
      }
    }
  }

  /** Вставить компактную секцию «Напоминания и таймеры ГМа» в правую колонку Календаря. */
  #renderReminders(side) {
    if (!game.user.isGM) return;
    const scroll = side.querySelector(".cal-scroll");
    if (!scroll) return;
    scroll.querySelector(".cal-rem-sec")?.remove();
    const now = game.time?.worldTime ?? 0;
    const list = calendarReminders();
    const activeCount = list.filter(r => !r.triggered).length;
    const rowsHtml = list.length
      ? list.map(r => {
          const dd = dateOf(r.dueAt);
          const remLabel = r.triggered ? "сработало" : formatRemainingTime(r.dueAt, now);
          return `<li class="cal-rem${r.triggered ? " is-done" : ""}">
            <div class="cal-rem-main">
              <span class="cal-rem-txt">${esc(r.text)}</span>
              <span class="cal-rem-meta"><b>${esc(remLabel)}</b> · ${esc(dd.dateLabel)}, ${esc(dd.timeLabel)}</span>
            </div>
            <button type="button" class="rs-x cal-rem-del" data-action="deleteReminder" data-id="${esc(r.id)}" aria-label="Удалить таймер" data-tooltip="Удалить напоминание"><i class="fa-solid fa-trash"></i></button>
          </li>`;
        }).join("")
      : `<li class="cal-hint">Нет активных таймеров.</li>`;

    const sec = document.createElement("div");
    sec.className = "cal-rem-sec";
    sec.innerHTML = `
      <div class="cal-ctl-h cal-rem-h"><h3>Таймеры ГМа</h3><span>${activeCount ? `активных: ${activeCount}` : "шёпот по сроку"}</span></div>
      <div class="cal-rem-form">
        <input type="text" name="rem-text" placeholder="Событие, встреча, истечение срока…" aria-label="Текст напоминания">
        <div class="cal-rail cal-rem-when">
          <input type="number" name="rem-val" value="1" min="1" max="999" aria-label="Через сколько">
          <select name="rem-unit" aria-label="Единица времени">
            <option value="days" selected>дней</option>
            <option value="hours">часов</option>
          </select>
          <button type="button" class="cal-rem-add" data-action="addReminder" data-tooltip="Добавить напоминание"><i class="fa-solid fa-plus" aria-hidden="true"></i></button>
        </div>
      </div>
      <ul class="cal-rems">${rowsHtml}</ul>
    `;
    sec.querySelector('input[name="rem-text"]')?.addEventListener("keydown", ev => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        CalendarApp.#onAddReminder.call(this);
      }
    });
    const holsHead = scroll.querySelector(".cal-hols-h");
    if (holsHead) holsHead.before(sec);
    else scroll.append(sec);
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
    const readNum = n => {
      const raw = el.querySelector(`[name="cal-${n}"]`)?.value;
      if (raw === undefined || raw === null || String(raw).trim() === "") return NaN;
      return Number(raw);
    };
    const year = readNum("year");
    const month = readNum("month");
    const day = readNum("day");
    if (!Number.isFinite(year) || year <= 0) return refuse("Укажите корректный год.");
    if (!Number.isFinite(month) || month < 1 || month > 12) return refuse("Укажите корректный месяц (1–12).");
    if (!Number.isFinite(day) || day < 1 || day > 31) return refuse("Укажите корректное число месяца.");
    const parts = { year: Math.round(year), month: Math.round(month), day: Math.round(day) };
    const rawTime = String(el.querySelector('[name="cal-time"]')?.value ?? "").trim();
    if (rawTime) {
      const m = rawTime.match(/^(\d{1,2}):(\d{2})$/);
      if (!m) return refuse("Укажите корректное время в формате ЧЧ:ММ.");
      const hour = Number(m[1]), minute = Number(m[2]);
      if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
        return refuse("Укажите корректное время (00:00–23:59).");
      }
      parts.hour = hour;
      parts.minute = minute;
    }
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

  static #onToday() { this.page = null; this.selectedDay = null; this.render({ parts: ["month", "side"] }); }

  /** Щелчок по дню в сетке: выбрать день для Повестки дня (Shift+клик у ГМ сразу переносит время). */
  static async #onSelectDay(event, target) {
    const di = Number(target.dataset.dayIndex);
    if (!Number.isFinite(di)) return;
    this.selectedDay = di;
    if (event?.shiftKey && game.user.isGM) {
      await CalendarApp.#onGoDay.call(this, event, target);
      return;
    }
    this.render({ parts: ["month"] });
  }

  /** Ведущему — перенести время на выбранный день, оставив час. */
  static async #onGoDay(event, target) {
    if (!game.user.isGM) return;
    const d = dateOf(), p = this.page ?? { year: d.year, month: d.month };
    const year = Number(target.dataset.year) || p.year;
    const month = Number(target.dataset.month) || p.month;
    const day = Number(target.dataset.day);
    if (!day) return;
    const ok = await foundry.applications.api.DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: "Перейти на день" },
      content: `<p>Перевести время мира на <b>${day} ${MONTHS_OF[month - 1]} ${year}</b>, ${d.timeLabel}?</p>`
        + `<p class="hint">Эликсиры, масла и прочее, что идёт по времени мира, отсчитают этот срок.</p>`
    });
    if (ok) {
      this.selectedDay = null;
      await setDate({ year, month, day });
    }
  }

  /** Быстро создать таймер ГМа на конкретный выбранный день. */
  static async #onAddDayReminder(event, target) {
    if (!game.user.isGM) return;
    const di = Number(target.dataset.dayIndex);
    if (!Number.isFinite(di)) return;
    const d = dateOf(di * DAY + 9 * 3600);
    const text = await foundry.applications.api.DialogV2.prompt({
      window: { title: `Таймер на ${d.dateLabel}` },
      classes: ["vedmak", "vedmak-dialog"],
      content: `<div class="form-group"><label>Что произойдёт ${esc(d.dateLabel)}?</label><input type="text" name="text" placeholder="Прибытие каравана, дедлайн, встреча…" autofocus></div>`,
      ok: { label: "Добавить", callback: (_e, btn) => btn.form.elements.text?.value?.trim() || "" },
      rejectClose: false
    });
    if (!text) return;
    await addCalendarReminder({ text, dueAt: di * DAY + 9 * 3600 });
    this.render({ parts: ["month", "side"] });
  }

  /** Промотать 1 неделю (+7 дней) и открыть Совет правителей для расчёта поселений. */
  static async #onSettlementWeek() {
    if (!game.user.isGM) return;
    const ok = await foundry.applications.api.DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: "Неделя поселений" },
      content: `<p>Перевести время мира вперёд на <b>7 дней</b> и открыть Совет правителей?</p>`
    });
    if (!ok) return;
    await advance(7 * DAY);
    game.vedmak?.council?.open?.();
  }

  /* ------------------------------ Погода ------------------------------ */

  static #onWeather(event, target) { if (game.user.isGM) setWeather(target.dataset.key, { auto: false, announce: false }); }
  static #onRollWeather() { if (game.user.isGM) rollWeather({ announce: true }); }
  static #onAutoWeather() { if (game.user.isGM) setWeather(currentWeather().key, { auto: !currentWeather().auto }); }
  static #onAnnounce() { if (game.user.isGM) announceDay(); }

  static async #onSceneToggle() {
    const scene = canvas?.scene;
    if (!game.user.isGM || !scene) return;
    if (!setting("calendarScenes", true)) {
      ui.notifications.warn("Синхронизация сцен с календарём отключена в настройках мира («Календарь: время суток и погода на сценах»).");
      this.render({ parts: ["side"] });
      return;
    }
    const next = scene.getFlag?.("vedmak", "calendar") === false;
    await scene.setFlag("vedmak", "calendar", next);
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
    const ok = await foundry.applications.api.DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"], window: { title: "Удалить праздник" },
      content: `<p>Удалить праздник «${esc(h?.name ?? "")}»?</p>` });
    if (ok) await deleteHoliday(target.dataset.id);
  }

  static #onToggleFestival(event, target) { if (game.user.isGM) toggleFestival(target.dataset.id); }

  static async #onAddReminder() {
    if (!game.user.isGM) return;
    const sec = this.element?.querySelector(".cal-rem-sec");
    const text = sec?.querySelector('input[name="rem-text"]')?.value?.trim() ?? "";
    if (!text) return refuse("Введите текст напоминания.");
    const val = Math.max(1, Math.min(999, Math.round(Number(sec?.querySelector('input[name="rem-val"]')?.value) || 1)));
    const unit = sec?.querySelector('select[name="rem-unit"]')?.value || "days";
    await addCalendarReminder({ text, days: unit === "days" ? val : 0, hours: unit === "hours" ? val : 0 });
    this.render({ parts: ["side"] });
  }

  static async #onDeleteReminder(event, target) {
    if (!game.user.isGM) return;
    const id = target.dataset.id;
    if (id) await deleteCalendarReminder(id);
    this.render({ parts: ["side"] });
  }

  static registerHooks() {
    let pending = null;
    Hooks.on("vedmakCalendarChanged", () => {
      clearTimeout(pending);
      pending = setTimeout(() => foundry.applications.instances.get("vedmak-calendar")?.refreshSafely(), 150);
    });
    Hooks.on("canvasReady", () => foundry.applications.instances.get("vedmak-calendar")?.refreshSafely());
  }
}
