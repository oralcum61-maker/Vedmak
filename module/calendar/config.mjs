// Календарь мира (PLAN 4.266): месяцы, дни недели, времена года, праздники, погода и солнце.
// Месяцы и времена года — как у поселений (config/settlement.mjs): год Северных королевств — обычные двенадцать месяцев,
// а праздники — старшие, эльфские, о которых помнят и люди (Имбаэлк, Беллетейн, Саовине…). Високосных лет нет.

import { MONTHS } from "../config/settlement-core.mjs";

/** Год, с которого считается время мира: 0 секунд — полночь 1 января этого года. Корник: ~1272 г., Третья Северная война. */
export const START_YEAR = 1272;

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** Родительный падеж — для даты «14 мая». */
export const MONTHS_OF = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
export const WEEKDAYS = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
export const WEEKDAYS_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

/** Календарь мира для Foundry (CONFIG.time.worldCalendarConfig): время мира, эффекты и сроки идут по нему. */
export const CALENDAR_CONFIG = {
  name: "Календарь Континента",
  description: "Год Северных королевств: двенадцать месяцев, семь дней недели, без високосных лет.",
  years: { yearZero: START_YEAR, firstWeekday: 0, leapYear: null },
  months: {
    values: MONTHS.map((name, i) => ({ name, abbreviation: name.slice(0, 3), ordinal: i + 1, days: DAYS_IN_MONTH[i] }))
  },
  days: {
    values: WEEKDAYS.map((name, i) => ({ name, abbreviation: WEEKDAYS_SHORT[i], ordinal: i + 1, isRestDay: i === 6 })),
    daysPerYear: 365, hoursPerDay: 24, minutesPerHour: 60, secondsPerMinute: 60
  },
  seasons: {
    values: [
      { name: "Весна", monthStart: 3, monthEnd: 5 },
      { name: "Лето", monthStart: 6, monthEnd: 8 },
      { name: "Осень", monthStart: 9, monthEnd: 11 },
      { name: "Зима", monthStart: 12, monthEnd: 2 }
    ]
  }
};
export const DAYS_PER_MONTH = DAYS_IN_MONTH;
export const SEASON_KEYS = ["spring", "summer", "autumn", "winter"];

/**
 * Праздники колеса года — восемь старших праздников, которые знают и эльфы, и люди Севера (сага Сапковского).
 * month — 1…12, day — число. Описание — пара фраз для карточки в чате.
 */
export const FESTIVALS = [
  { id: "imbaelk", name: "Имбаэлк", month: 2, day: 1, glyph: "fa-solid fa-seedling",
    text: "Праздник пробуждения: зима отступает, у очагов зажигают свечи и ждут первых ягнят." },
  { id: "birke", name: "Бирке", month: 3, day: 21, glyph: "fa-solid fa-scale-balanced",
    text: "Весеннее равноденствие: день равен ночи, в деревнях украшают берёзы." },
  { id: "belleteyn", name: "Беллетейн", month: 5, day: 1, glyph: "fa-solid fa-fire",
    text: "Майская ночь костров: молодёжь прыгает через огонь, в лесах — гулянья до рассвета." },
  { id: "midaete", name: "Мидаэте", month: 6, day: 21, glyph: "fa-solid fa-sun",
    text: "Летнее солнцестояние, самый длинный день: собирают травы — их сила сегодня в зените." },
  { id: "lammas", name: "Ламмас", month: 8, day: 1, glyph: "fa-solid fa-wheat-awn",
    text: "Праздник первого хлеба: пекут каравай из нового зерна, на ярмарках — торг и песни." },
  { id: "velen", name: "Велен", month: 9, day: 21, glyph: "fa-solid fa-scale-balanced",
    text: "Осеннее равноденствие: дожинки, свадьбы и расчёты по долгам до зимы." },
  { id: "saovine", name: "Саовине", month: 10, day: 31, glyph: "fa-solid fa-ghost",
    text: "Ночь, когда граница миров истончается: поминают мёртвых и не ходят по лесу в одиночку." },
  { id: "midinvaerne", name: "Мидинваэрне", month: 12, day: 21, glyph: "fa-solid fa-snowflake",
    text: "Зимнее солнцестояние, самая длинная ночь — Йуле: жгут полено и пируют до рассвета." }
];

/**
 * Погода. effect — эффект погоды Foundry на сцене (CONFIG.weatherEffects, свои — vedmak*); dark — сколько тьмы прибавляет
 * днём (тучи); ranged — поправка к атакам дальним оружием. Корник, «Песнь небес» (друид-мастер): ясно, облачно, ливень,
 * штормовой ветер (−2 к Ловкости при стрельбе), гроза — по правилам; туман, морось, снег, метель и листопад — для сцены.
 */
export const WEATHER = {
  clear:    { label: "Ясно",             glyph: "fa-solid fa-sun",                effect: "",               dark: 0 },
  cloudy:   { label: "Облачно",          glyph: "fa-solid fa-cloud",              effect: "",               dark: 0.12 },
  fog:      { label: "Туман",            glyph: "fa-solid fa-smog",               effect: "fog",            dark: 0.15 },
  drizzle:  { label: "Морось",           glyph: "fa-solid fa-cloud-rain",         effect: "vedmakDrizzle",  dark: 0.12 },
  rain:     { label: "Ливень",           glyph: "fa-solid fa-cloud-showers-heavy", effect: "rain",          dark: 0.2 },
  storm:    { label: "Гроза",            glyph: "fa-solid fa-cloud-bolt",         effect: "rainStorm",      dark: 0.3, lightning: true },
  wind:     { label: "Штормовой ветер", short: "Ветер", glyph: "fa-solid fa-wind",               effect: "vedmakWind",     dark: 0.06, ranged: -2,
    hint: "Стрельба — −2 к Ловкости (корник, «Песнь небес»)" },
  snow:     { label: "Снег",             glyph: "fa-solid fa-snowflake",          effect: "snow",           dark: 0.1 },
  blizzard: { label: "Метель",           glyph: "fa-solid fa-icicles",            effect: "blizzard",       dark: 0.25 },
  leaves:   { label: "Листопад",         glyph: "fa-solid fa-leaf",               effect: "leaves",         dark: 0.02 }
};

/** Погода по времени года — веса для случайной погоды на день. */
export const SEASON_WEATHER = {
  winter: { clear: 20, cloudy: 28, snow: 25, blizzard: 10, fog: 12, wind: 5 },
  spring: { clear: 30, cloudy: 25, drizzle: 20, rain: 10, fog: 10, storm: 5 },
  summer: { clear: 45, cloudy: 18, drizzle: 5, rain: 10, storm: 12, wind: 10 },
  autumn: { clear: 15, cloudy: 25, drizzle: 15, rain: 15, fog: 15, wind: 5, leaves: 10 }
};

/**
 * Солнце на широте Северных королевств (~50°): восход и закат в часах. Самый короткий день — Мидинваэрне,
 * самый длинный — Мидаэте; между ними — по косинусу.
 */
export const SUN = { summer: { rise: 4.4, set: 21.2 }, winter: { rise: 8.1, set: 16.1 }, solsticeDay: 171 };
/** Сумерки — сколько часов до и после восхода и заката идёт плавный переход. */
export const TWILIGHT_HOURS = 0.75;
/** Скорость хода времени: секунд мира за секунду игры. */
export const FLOW_SPEEDS = [
  { speed: 1, label: "как наяву" },
  { speed: 10, label: "×10" },
  { speed: 60, label: "минута за секунду" },
  { speed: 300, label: "5 минут за секунду" },
  { speed: 900, label: "15 минут за секунду" }
];
/** Лунный месяц, дни. Полнолуние приходится на этот день отсчёта (0 — 1 января первого года). */
export const MOON = { period: 29.53, fullAt: 12 };
export const MOON_PHASES = ["Новолуние", "Растущий серп", "Первая четверть", "Растущая луна", "Полнолуние", "Убывающая луна", "Последняя четверть", "Убывающий серп"];
