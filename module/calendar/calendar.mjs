// Календарь мира (PLAN 4.266): дата и время по времени мира Foundry, солнце и луна, праздники, погода, ход времени.
// Всё, что уже живёт по времени мира (эликсиры, масла, магия на срок, зоны, воскрешение, «день» расследований), идёт
// по этому календарю само. Менять время, погоду и праздники может только ведущий; игроки видят часы и окно календаря.
// Сцены (тьма и погода) — module/calendar/scene-sync.mjs, окно — apps/calendar-app.mjs, часы — apps/calendar-clock.mjs.

import { SYSTEM_ID, setting, postCard, esc } from "../util.mjs";
import { setWorldSetting } from "../core/sockets.mjs";
import {
  CALENDAR_CONFIG, START_YEAR, DAYS_PER_MONTH, MONTHS_OF, WEEKDAYS, WEEKDAYS_SHORT, SEASON_KEYS, FESTIVALS, WEATHER,
  SEASON_WEATHER, SUN, TWILIGHT_HOURS, MOON, MOON_PHASES, FLOW_SPEEDS
} from "./config.mjs";
import { MONTHS, SEASONS } from "../config/settlement-core.mjs";
import { isIndoorLevel, tokenLevelId } from "../core/levels.mjs";

export const DAY = 86400;
const HOUR = 3600;
const YEAR_DAYS = 365;

/* ------------------------------ Дата ------------------------------ */

/** Номер дня от начала отсчёта (0 — 1 января START_YEAR). */
export const dayIndex = (t = game.time.worldTime) => Math.floor(t / DAY);

/** Месяц и число по дню года (0…364). */
function monthDay(doy) {
  let m = 0, d = doy;
  while (m < 11 && d >= DAYS_PER_MONTH[m]) { d -= DAYS_PER_MONTH[m]; m++; }
  return { month: m + 1, day: d + 1 };
}

/** Первый день месяца — день года (0…364). */
const monthStart = month => DAYS_PER_MONTH.slice(0, month - 1).reduce((a, b) => a + b, 0);

/** Время года по месяцу — ключ (winter, spring, summer, autumn). */
export function seasonOf(month) {
  if (month === 12 || month <= 2) return "winter";
  if (month <= 5) return "spring";
  if (month <= 8) return "summer";
  return "autumn";
}

const pad = n => String(n).padStart(2, "0");

/**
 * Дата и время по секундам мира.
 * @returns {{t, dayIndex, year, month, day, doy, hour, minute, weekday, season, monthLabel, dateLabel, timeLabel, weekdayLabel}}
 */
export function dateOf(t = game.time.worldTime) {
  const di = Math.floor(t / DAY);
  const yi = Math.floor(di / YEAR_DAYS);
  const doy = di - yi * YEAR_DAYS;
  const { month, day } = monthDay(doy);
  const sec = t - di * DAY;
  const hour = Math.floor(sec / HOUR), minute = Math.floor((sec % HOUR) / 60);
  const weekday = ((di % 7) + 7) % 7;
  const year = START_YEAR + yi;
  return {
    t, dayIndex: di, year, month, day, doy, hour, minute, weekday, season: seasonOf(month),
    monthLabel: MONTHS[month - 1], monthOf: MONTHS_OF[month - 1], seasonLabel: SEASONS[seasonOf(month)],
    dateLabel: `${day} ${MONTHS_OF[month - 1]} ${year}`, timeLabel: `${pad(hour)}:${pad(minute)}`,
    weekdayLabel: WEEKDAYS[weekday], weekdayShort: WEEKDAYS_SHORT[weekday]
  };
}

/** Секунды мира по дате (год, месяц 1…12, число, часы, минуты). Нечисловые поля безопасно заменяются на дефолт. */
export function timeOf({ year = START_YEAR, month = 1, day = 1, hour = 0, minute = 0 } = {}) {
  const num = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  const y = Math.round(num(year, START_YEAR));
  const m = Math.min(12, Math.max(1, Math.round(num(month, 1))));
  const d = Math.min(DAYS_PER_MONTH[m - 1], Math.max(1, Math.round(num(day, 1))));
  const h = Math.min(23, Math.max(0, Math.round(num(hour, 0))));
  const min = Math.min(59, Math.max(0, Math.round(num(minute, 0))));
  const days = (y - START_YEAR) * YEAR_DAYS + monthStart(m) + (d - 1);
  return days * DAY + h * HOUR + min * 60;
}

/** Сетка месяца для окна: недели по семь клеток (пустые — null). */
export function monthGrid(year, month) {
  const first = timeOf({ year, month, day: 1 });
  const lead = dateOf(first).weekday;
  const cells = Array(lead).fill(null);
  for (let d = 1; d <= DAYS_PER_MONTH[month - 1]; d++) cells.push(d);
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/* ------------------------------ Солнце и луна ------------------------------ */

/** Восход и закат (часы) в этот день года. */
export function sunTimes(doy) {
  const k = (1 + Math.cos(2 * Math.PI * (doy - SUN.solsticeDay) / YEAR_DAYS)) / 2;   // 1 — Мидаэте, 0 — Мидинваэрне
  const rise = SUN.winter.rise + (SUN.summer.rise - SUN.winter.rise) * k;
  const set = SUN.winter.set + (SUN.summer.set - SUN.winter.set) * k;
  return { rise, set };
}

const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

/** Сколько дневного света: 1 — день, 0 — ночь, между — сумерки (плавно). */
export function daylight(t = game.time.worldTime) {
  const d = dateOf(t);
  const h = d.hour + d.minute / 60 + (t % 60) / 3600;
  const { rise, set } = sunTimes(d.doy);
  const up = smooth((h - (rise - TWILIGHT_HOURS)) / (2 * TWILIGHT_HOURS));
  const down = 1 - smooth((h - (set - TWILIGHT_HOURS)) / (2 * TWILIGHT_HOURS));
  return Math.min(up, down);
}

/** Часть суток словами — для часов и карточек. */
export function partOfDay(t = game.time.worldTime) {
  const d = dateOf(t), h = d.hour + d.minute / 60;
  const { rise, set } = sunTimes(d.doy);
  if (Math.abs(h - rise) <= TWILIGHT_HOURS) return { key: "dawn", label: "Рассвет" };
  if (Math.abs(h - set) <= TWILIGHT_HOURS) return { key: "dusk", label: "Сумерки" };
  if (h > rise && h < set) return h < 12 ? { key: "morning", label: "Утро" } : h < 17 ? { key: "day", label: "День" } : { key: "evening", label: "Вечер" };
  return h >= set || h < 1 ? { key: "night", label: "Ночь" } : { key: "late", label: "Глухая ночь" };
}

/** Тьма на сцене под открытым небом: ночь — по настройке, днём тучи и ненастье прибавляют свою. */
export function darknessAt(t = game.time.worldTime, weatherKey = currentWeather().key) {
  const night = Math.min(1, Math.max(0, Number(setting("calendarNight", 0.85)) || 0));
  const light = daylight(t);
  const cloud = WEATHER[weatherKey]?.dark ?? 0;
  return Math.round(Math.min(1, night * (1 - light) + cloud * light) * 1000) / 1000;
}

/** Луна: фаза 0…1 (0 — новолуние, 0.5 — полнолуние), номер из восьми и подпись. */
export function moonOf(di = dayIndex()) {
  const phase = ((((di - MOON.fullAt) / MOON.period) + 0.5) % 1 + 1) % 1;
  const index = Math.round(phase * 8) % 8;
  // Полнолуние и новолуние — один день: ближайший к самой фазе (полдня в обе стороны)
  const full = Math.abs(phase - 0.5) * MOON.period < 0.5;
  const nw = Math.min(phase, 1 - phase) * MOON.period < 0.5;
  return { phase, index, label: full ? MOON_PHASES[4] : nw ? MOON_PHASES[0] : MOON_PHASES[index], full, new: nw };
}

/* ------------------------------ Праздники ------------------------------ */

/** Свои праздники мира (настройка) — {id, name, month, day, text, year?}; year — только в этом году. */
export const customHolidays = () => setting("calendarHolidays", []) ?? [];

/** Праздники на дату: колесо года и свои. */
export function holidaysOn(year, month, day) {
  const own = customHolidays().filter(h => h.month === month && h.day === day && (!h.year || h.year === year))
    .map(h => ({ ...h, custom: true, glyph: "fa-solid fa-star" }));
  const hidden = new Set(setting("calendarHiddenFestivals", []) ?? []);
  return [...FESTIVALS.filter(f => f.month === month && f.day === day && !hidden.has(f.id)), ...own];
}

/** Праздники года по порядку — для списка в окне. */
export function holidaysOfYear(year) {
  const hidden = new Set(setting("calendarHiddenFestivals", []) ?? []);
  const list = [
    ...FESTIVALS.map(f => ({ ...f, hidden: hidden.has(f.id) })),
    ...customHolidays().filter(h => !h.year || h.year === year).map(h => ({ ...h, custom: true, glyph: "fa-solid fa-star" }))
  ];
  return list.sort((a, b) => a.month - b.month || a.day - b.day);
}

export async function saveHoliday(h) {
  if (!game.user.isGM) return null;
  const list = [...customHolidays()];
  const i = list.findIndex(x => x.id === h.id);
  const clean = { id: h.id || foundry.utils.randomID(), name: String(h.name ?? "").trim() || "Праздник",
    month: Math.min(12, Math.max(1, Number(h.month) || 1)), day: Math.max(1, Number(h.day) || 1),
    text: String(h.text ?? "").trim(), year: h.year ? Number(h.year) : null };
  clean.day = Math.min(clean.day, DAYS_PER_MONTH[clean.month - 1]);
  if (i >= 0) list[i] = clean; else list.push(clean);
  await setWorldSetting("calendarHolidays", list);
  return clean;
}

export async function deleteHoliday(id) {
  if (!game.user.isGM) return;
  await setWorldSetting("calendarHolidays", customHolidays().filter(h => h.id !== id));
}

/** Скрыть или вернуть праздник колеса года. */
export async function toggleFestival(id) {
  if (!game.user.isGM) return;
  const hidden = new Set(setting("calendarHiddenFestivals", []) ?? []);
  if (hidden.has(id)) hidden.delete(id); else hidden.add(id);
  await setWorldSetting("calendarHiddenFestivals", [...hidden]);
}

/* ------------------------------ Напоминания и таймеры ГМа ------------------------------ */

/** Список таймеров/напоминаний ГМа из настройки мира `calendarReminders`. */
export function calendarReminders() {
  try {
    return foundry.utils.deepClone(game.settings.get(SYSTEM_ID, "calendarReminders")?.list ?? []);
  } catch {
    return [];
  }
}

/** Сохранить список напоминаний ГМа (только ведущий). */
export async function saveCalendarReminders(list) {
  if (!game.user?.isGM) return;
  const sorted = [...(Array.isArray(list) ? list : [])].sort((a, b) => (Number(a.dueAt) || 0) - (Number(b.dueAt) || 0));
  await setWorldSetting("calendarReminders", { list: sorted });
}

/** Добавить напоминание ГМа («через N дней/часов» или на конкретный `dueAt`). */
export async function addCalendarReminder({ text = "", dueAt = null, days = 0, hours = 0 } = {}) {
  if (!game.user?.isGM) return null;
  const now = game.time?.worldTime ?? 0;
  const cleanText = String(text ?? "").trim() || "Напоминание ведущего";
  let targetAt = (dueAt !== null && dueAt !== undefined && Number.isFinite(Number(dueAt)))
    ? Math.round(Number(dueAt))
    : Math.round(now + Math.max(0, Number(days) || 0) * DAY + Math.max(0, Number(hours) || 0) * HOUR);
  if (targetAt <= now) targetAt = now + DAY;
  const item = {
    id: foundry.utils.randomID(),
    text: cleanText,
    createdAt: now,
    dueAt: targetAt,
    triggered: false
  };
  const list = calendarReminders();
  list.push(item);
  await saveCalendarReminders(list);
  return item;
}

/** Удалить напоминание ГМа по id. */
export async function deleteCalendarReminder(id) {
  if (!game.user?.isGM || !id) return;
  await saveCalendarReminders(calendarReminders().filter(r => r.id !== id));
}

/** Отформатировать оставшееся время до метки `dueAt` в компактную русскую строку. */
export function formatRemainingTime(dueAt, now = game.time?.worldTime ?? 0) {
  const diff = Math.round((Number(dueAt) || 0) - now);
  if (diff <= 0) return "пора";
  const d = Math.floor(diff / DAY);
  const h = Math.floor((diff % DAY) / HOUR);
  const m = Math.ceil((diff % HOUR) / 60);
  if (d > 0 && h > 0) return `через ${d} дн. ${h} ч`;
  if (d > 0) return `через ${d} дн.`;
  if (h > 0) return `через ${h} ч`;
  return `через ${Math.max(1, m)} мин`;
}

/* ------------------------------ Погода ------------------------------ */

/** Погода сейчас: {key, auto, day} — day — день, на который её выбросили. */
export function currentWeather() {
  const w = setting("calendarWeather", null) ?? {};
  return { key: WEATHER[w.key] ? w.key : "clear", auto: w.auto ?? true, day: w.day ?? null };
}

export const weatherInfo = key => ({ key, ...(WEATHER[key] ?? WEATHER.clear) });

/** Задать погоду (ведущий). auto — менять ли её самой каждый день. */
export async function setWeather(key, { auto, announce = false } = {}) {
  if (!game.user.isGM || !WEATHER[key]) return;
  const cur = currentWeather();
  await setWorldSetting("calendarWeather", { key, auto: auto ?? cur.auto, day: dayIndex() });
  if (announce) announceDay({ weatherOnly: true });
}

/** Случайная погода по времени года. Не та же, что сейчас, чаще остаётся: ненастье держится. */
export function rollWeatherKey(season = dateOf().season, previous = null) {
  const table = { ...SEASON_WEATHER[season] };
  if (previous && table[previous]) table[previous] *= 1.6;
  const total = Object.values(table).reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (const [k, w] of Object.entries(table)) { if ((r -= w) <= 0) return k; }
  return "clear";
}

export async function rollWeather({ announce = true } = {}) {
  const key = rollWeatherKey(dateOf().season, currentWeather().key);
  await setWeather(key, { announce });
  return key;
}

/** Поправка к атаке дальним оружием от погоды на сцене атакующего (штормовой ветер −2; на крытом этаже не действует). */
export function weatherAttackParts(actor, src) {
  if (!src?.isRanged) return [];
  const scene = actor?.token?.parent ?? canvas?.scene;
  const tokDoc = actor?.token
    ?? scene?.tokens?.find(t => t.actorId === actor?.id && !t.hidden)
    ?? actor?.getActiveTokens?.()[0]?.document ?? null;
  const sc = tokDoc?.parent ?? scene;
  if (!sc || !sceneFollowsCalendar(sc)) return [];
  const lvlId = tokDoc ? tokenLevelId(tokDoc) : canvas?.level?.id;
  if (lvlId && isIndoorLevel(sc, lvlId)) return [];
  const w = weatherInfo(currentWeather().key);
  return w.ranged ? [{ label: `Погода: ${w.label.toLowerCase()}`, value: w.ranged }] : [];
}

/** Сцена под открытым небом следует календарю: общая настройка и флаг сцены (по умолчанию — да). */
export function sceneFollowsCalendar(scene) {
  return !!scene && setting("calendarScenes", true) && scene.getFlag?.(SYSTEM_ID, "calendar") !== false;
}

/* ------------------------------ Время ------------------------------ */

/** Сдвинуть время мира (ведущий). */
export async function advance(seconds) {
  const s = Number(seconds);
  if (!game.user.isGM || !Number.isFinite(s) || !s) return;
  const delta = Math.round(s);
  if (!delta) return;
  await game.time.advance(delta);
}

/** Поставить дату и время (ведущий). */
export async function setDate(parts = {}) {
  if (!game.user.isGM) return;
  const p = parts && typeof parts === "object" ? parts : {};
  for (const k of ["year", "month", "day", "hour", "minute"]) {
    if (p[k] !== undefined && !Number.isFinite(Number(p[k]))) {
      ui.notifications?.warn?.("Некорректная дата или время.");
      return;
    }
  }
  const cur = dateOf();
  const next = timeOf({ year: cur.year, month: cur.month, day: cur.day, hour: cur.hour, minute: cur.minute, ...p });
  if (!Number.isFinite(next)) {
    ui.notifications?.warn?.("Некорректная дата или время.");
    return;
  }
  await game.time.set(next);
}

/** До ближайшего момента: рассвета, полудня, заката, полуночи (часы). */
export async function advanceTo(target) {
  const now = Number(game.time.worldTime);
  if (!Number.isFinite(now)) return;
  const d = dateOf(now);
  const hourOf = doy => { const s = sunTimes(doy); return { dawn: s.rise, noon: 12, dusk: s.set, midnight: 24 }[target]; };
  const hNow = hourOf(d.doy);
  if (!Number.isFinite(hNow)) return;
  let base = d.dayIndex * DAY, at = base + hNow * HOUR;
  if (at <= now + 59) { base += DAY; at = base + hourOf((d.doy + 1) % YEAR_DAYS) * HOUR; }
  await advance(Math.round(at - now));
}

/* ------------------------------ Ход времени ------------------------------ */

const TICK_MS = 5000;
const MAX_TICK_REAL_MS = 10000;
const SLEEP_JUMP_MS = 60000;
let ticker = null, tickerGen = 0;

/** Ход времени: {on, speed} — speed — секунд мира за секунду (60 — минута в секунду). */
export const flowState = () => ({ on: false, speed: 60, ...(setting("calendarFlow", {}) ?? {}) });
export const flowLabel = speed => FLOW_SPEEDS.find(f => f.speed === speed)?.label ?? `×${speed}`;

export async function setFlow(patch) {
  if (!game.user.isGM) return;
  await setWorldSetting("calendarFlow", { ...flowState(), ...patch });
}

/**
 * Часы мира идут у одного ведущего (активного), пока игра не на паузе и не идёт бой (в бою время ведут раунды).
 * Мастер может открыть мир в двух вкладках — обе «активный ведущий». Чтобы время не бежало вдвое, вкладка уступает ход,
 * если с её прошлого тика время сдвинул кто-то другой; тики со случайной добавкой, чтобы вкладки не шли в ногу.
 * Сдвиг считается по прошедшему настоящему времени — добавка темп не сбивает.
 */
function restartTicker() {
  clearTimeout(ticker); ticker = null;
  const gen = ++tickerGen;
  if (!game.user.isGM || game.users.activeGM?.id !== game.user.id) return;
  if (!flowState().on) return;
  let expected = game.time.worldTime, last = Date.now();
  const tick = async () => {
    if (gen !== tickerGen) return;                          // таймер перезапущен — эта цепочка лишняя
    const f = flowState(), now = Date.now(), rawReal = now - last;
    last = now;
    try {
      if (!f.on || game.paused || game.combats?.active?.started) expected = game.time.worldTime;
      else if (rawReal <= 0 || rawReal > SLEEP_JUMP_MS) expected = game.time.worldTime; // скачок после сна ОС / заморозки вкладки — пропускаем
      else if (game.time.worldTime !== expected) expected = game.time.worldTime;   // ходит другая вкладка или ведущий руками
      else {
        const real = Math.min(rawReal, MAX_TICK_REAL_MS);
        const sec = Math.round((Number(f.speed) || 0) * real / 1000);
        if (Number.isFinite(sec) && sec > 0) {
          expected = game.time.worldTime + sec;
          await game.time.advance(sec);
        }
      }
    } catch (err) { console.error("vedmak | календарь", err); }
    if (gen === tickerGen && flowState().on) ticker = setTimeout(tick, TICK_MS + Math.random() * 600);
  };
  ticker = setTimeout(tick, TICK_MS + Math.random() * 600);
}

/* ------------------------------ Новый день: погода и праздник ------------------------------ */

/** Карточка дня в чат: дата, погода, луна, праздники. */
export async function announceDay({ weatherOnly = false } = {}) {
  if (!game.user.isGM || !setting("calendarAnnounce", true)) return;
  const d = dateOf(), w = weatherInfo(currentWeather().key), moon = moonOf(d.dayIndex);
  const fest = weatherOnly ? [] : holidaysOn(d.year, d.month, d.day);
  const rows = [`<p class="cal-card-w"><i class="${w.glyph}"></i> <b>${esc(w.label)}</b>${w.hint ? ` — ${esc(w.hint)}` : ""}</p>`];
  if (!weatherOnly && (moon.full || moon.new)) rows.push(`<p><i class="fa-solid fa-moon"></i> ${esc(moon.label)}</p>`);
  for (const f of fest) rows.push(`<p class="cal-card-f"><i class="${f.glyph}"></i> <b>${esc(f.name)}</b>${f.text ? ` — ${esc(f.text)}` : ""}</p>`);
  await postCard(null, weatherOnly ? "Погода переменилась" : `${d.day} ${MONTHS_OF[d.month - 1]}`, rows.join(""), {
    subtitle: `${d.weekdayLabel}, ${d.year} · ${d.seasonLabel}`, icon: fest.length ? fest[0].glyph : w.glyph, cls: "cal-card",
    messageMode: "public", flags: { [SYSTEM_ID]: { calendar: true } }
  });
}

/** Сменился день (ведущий): новая погода, если она меняется сама, и карточка дня. */
async function onNewDay(fromDay, toDay) {
  if (toDay <= fromDay) return;
  const w = currentWeather();
  if (w.auto) {
    const key = rollWeatherKey(dateOf().season, w.key);
    await setWorldSetting("calendarWeather", { key, auto: true, day: toDay });
  }
  await announceDay();
}

/* ------------------------------ Регистрация ------------------------------ */

/** Календарь Foundry (init): время мира, сроки эффектов и Foundry-подписи дат — по календарю Континента. */
export function configureCalendar() {
  CONFIG.time.worldCalendarConfig = foundry.utils.deepClone(CALENDAR_CONFIG);
}

export function registerCalendarSettings() {
  const refresh = () => Hooks.callAll("vedmakCalendarChanged");
  game.settings.register(SYSTEM_ID, "calendarWeather", { scope: "world", config: false, type: Object, default: { key: "clear", auto: true, day: null }, onChange: refresh });
  game.settings.register(SYSTEM_ID, "calendarHolidays", { scope: "world", config: false, type: Array, default: [], onChange: refresh });
  game.settings.register(SYSTEM_ID, "calendarHiddenFestivals", { scope: "world", config: false, type: Array, default: [], onChange: refresh });
  game.settings.register(SYSTEM_ID, "calendarFlow", { scope: "world", config: false, type: Object, default: { on: false, speed: 60 },
    onChange: () => { restartTicker(); refresh(); } });
  game.settings.register(SYSTEM_ID, "calendarScenes", {
    name: "Календарь: время суток и погода на сценах",
    hint: "Сцены под открытым небом темнеют ночью и светлеют днём, показывают погоду из календаря. Сцену-помещение можно исключить в её настройках (вкладка «Окружение»).",
    scope: "world", config: true, type: Boolean, default: true, onChange: refresh
  });
  game.settings.register(SYSTEM_ID, "calendarNight", {
    name: "Календарь: тьма ночью",
    hint: "Насколько темнеет сцена в полночь: 1 — непроглядная тьма, 0 — светло как днём.",
    scope: "world", config: true, type: Number, range: { min: 0.3, max: 1, step: 0.05 }, default: 0.85, onChange: refresh
  });
  game.settings.register(SYSTEM_ID, "calendarAnnounce", {
    name: "Календарь: карточка нового дня",
    hint: "С наступлением нового дня — карточка в чат: погода, праздник, полнолуние.",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "calendarClock", {
    name: "Календарь: часы на экране",
    hint: "Табличка с датой, временем, луной и погодой в левом верхнем углу.",
    scope: "client", config: true, type: Boolean, default: true, onChange: refresh
  });
}

export function registerCalendarHooks() {
  Hooks.once("ready", restartTicker);
  Hooks.on("userConnected", () => restartTicker());
  Hooks.on("updateWorldTime", (worldTime, delta) => {
    Hooks.callAll("vedmakCalendarChanged");
    if (!game.user.isGM || game.users.activeGM?.id !== game.user.id || !delta) return;
    const to = dayIndex(worldTime), from = dayIndex(worldTime - delta);
    if (to !== from) onNewDay(from, to).catch(err => console.error("vedmak | календарь: новый день", err));
  });
}
