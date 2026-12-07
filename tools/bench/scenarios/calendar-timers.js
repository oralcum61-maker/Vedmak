// Сквозная проверка Календаря Континента (calendar.mjs) и таймеров ГМа в Пульсе Календаря (chronicle-pulse.mjs):
// дата/время, сезонные sunTimes (зима vs лето), смена погоды, праздники, сдвиг времени мира,
// создание/удаление calendarReminders и реальное срабатывание таймера с шёпотом ГМу.

const cal = game.vedmak.calendar;
const SETTING_KEYS = [
  "calendarWeather", "calendarHolidays", "calendarHiddenFestivals",
  "calendarReminders", "calendarAnnounce", "calendarFlow"
];
const origSettings = Object.fromEntries(
  SETTING_KEYS.map(k => [k, foundry.utils.deepClone(game.settings.get("vedmak", k))])
);
const origWorldTime = game.time.worldTime;
const msgIdsBefore = new Set(game.messages.contents.map(m => m.id));

const until = async (fn, ms = 4000) => {
  for (let t = 0; t < ms; t += 100) {
    if (fn()) return true;
    await wait(100);
  }
  return !!fn();
};

try {
  // Отключаем публичную карточку смены дня, чтобы не засорять чат при тестовых перескоках
  await game.settings.set("vedmak", "calendarAnnounce", false);
  await game.settings.set("vedmak", "calendarFlow", { on: false, speed: 60 });

  /* ------------------------------------------------------------------------ */
  /*  1. Чтение даты, сезонов и сезонные sunTimes (зима vs лето)              */
  /* ------------------------------------------------------------------------ */
  stepName("1. Календарь: дата и сезонные sunTimes");

  const tSummer = cal.timeOf({ year: 1272, month: 6, day: 21, hour: 12, minute: 30 });
  const dSummer = cal.dateOf(tSummer);
  ok(
    dSummer.year === 1272 && dSummer.month === 6 && dSummer.day === 21
      && dSummer.hour === 12 && dSummer.minute === 30 && dSummer.season === "summer",
    `Дата летнего солнцестояния (Мидаэте) читается точно: ${dSummer.dateLabel} ${dSummer.timeLabel} (${dSummer.season})`
  );

  const tWinter = cal.timeOf({ year: 1272, month: 12, day: 21, hour: 12, minute: 0 });
  const dWinter = cal.dateOf(tWinter);
  ok(
    dWinter.year === 1272 && dWinter.month === 12 && dWinter.day === 21 && dWinter.season === "winter",
    `Дата зимнего солнцестояния (Мидинваэрне) читается точно: ${dWinter.dateLabel} (${dWinter.season})`
  );

  const sunSummer = cal.sunTimes(dSummer.doy);
  const sunWinter = cal.sunTimes(dWinter.doy);
  const summerLen = sunSummer.set - sunSummer.rise;
  const winterLen = sunWinter.set - sunWinter.rise;
  ok(
    sunSummer.rise < sunWinter.rise && sunSummer.set > sunWinter.set && summerLen - winterLen > 6,
    `Сезонные sunTimes: лето ${sunSummer.rise.toFixed(1)}–${sunSummer.set.toFixed(1)} (${summerLen.toFixed(1)} ч) длиннее зимы ${sunWinter.rise.toFixed(1)}–${sunWinter.set.toFixed(1)} (${winterLen.toFixed(1)} ч)`
  );

  const tWinterNight = cal.timeOf({ year: 1272, month: 12, day: 21, hour: 2, minute: 0 });
  ok(
    cal.daylight(tSummer) === 1 && cal.daylight(tWinterNight) === 0,
    `Световой день: полдень=${cal.daylight(tSummer)}, глухая ночь=${cal.daylight(tWinterNight)}`
  );
  ok(
    cal.partOfDay(tSummer).key === "day" && cal.partOfDay(tWinterNight).key === "late",
    `Часть суток: полдень=${cal.partOfDay(tSummer).label}, 02:00=${cal.partOfDay(tWinterNight).label}`
  );
  const moon = cal.moonOf(dSummer.dayIndex);
  ok(
    moon.phase >= 0 && moon.phase < 1 && typeof moon.label === "string" && moon.label.length > 0,
    `Фаза луны рассчитывается корректно (${moon.label}, phase=${moon.phase.toFixed(2)})`
  );

  /* ------------------------------------------------------------------------ */
  /*  2. Погода: смена, метаданные и сезонный бросок                          */
  /* ------------------------------------------------------------------------ */
  stepName("2. Календарь: погода");

  await cal.setWeather("storm", { auto: false, announce: false });
  const wStorm = cal.currentWeather();
  ok(
    wStorm.key === "storm" && wStorm.auto === false && cal.weatherInfo("storm").dark > cal.weatherInfo("clear").dark,
    `Погода установлена: ${cal.weatherInfo(wStorm.key).label} (dark=${cal.weatherInfo("storm").dark})`
  );

  await cal.setWeather("wind", { auto: false, announce: false });
  ok(
    cal.currentWeather().key === "wind" && cal.weatherInfo("wind").ranged === -2,
    "Штормовой ветер установлен и даёт −2 к стрельбе"
  );

  const winterRoll = cal.rollWeatherKey("winter", "snow");
  ok(
    typeof winterRoll === "string" && Boolean(cal.weatherInfo(winterRoll)?.label),
    `Сезонный бросок погоды зимой вернул корректный ключ: ${winterRoll}`
  );

  /* ------------------------------------------------------------------------ */
  /*  3. Праздники колеса года и пользовательские праздники                   */
  /* ------------------------------------------------------------------------ */
  stepName("3. Календарь: праздники");

  ok(
    cal.holidaysOn(1272, 6, 21).some(f => f.id === "midaete")
      && cal.holidaysOn(1272, 10, 31).some(f => f.id === "saovine"),
    "Праздники колеса года (Мидаэте 21 июня, Саовине 31 октября) находятся точно"
  );

  await cal.toggleFestival("midaete");
  ok(!cal.holidaysOn(1272, 6, 21).some(f => f.id === "midaete"), "toggleFestival скрыл Мидаэте");
  await cal.toggleFestival("midaete");
  ok(cal.holidaysOn(1272, 6, 21).some(f => f.id === "midaete"), "Повторный toggleFestival вернул Мидаэте");

  const customHol = await cal.saveHoliday({
    name: "Прогон: День ведьмака",
    month: 4,
    day: 15,
    text: "Праздник в Каэр Морхене",
    year: 1272
  });
  ok(
    !!customHol?.id
      && cal.holidaysOn(1272, 4, 15).some(h => h.id === customHol.id)
      && !cal.holidaysOn(1273, 4, 15).some(h => h.id === customHol.id),
    "Пользовательский праздник сохраняется на указанный год и не попадает в чужой год"
  );
  await cal.deleteHoliday(customHol.id);
  ok(!cal.holidaysOn(1272, 4, 15).some(h => h.id === customHol.id), "deleteHoliday удалил пользовательский праздник");

  /* ------------------------------------------------------------------------ */
  /*  4. Сдвиг времени мира (`setDate`, `advance`, `advanceTo`)               */
  /* ------------------------------------------------------------------------ */
  stepName("4. Календарь: сдвиг времени мира");

  await cal.setDate({ year: 1272, month: 5, day: 10, hour: 8, minute: 0 });
  await wait(120);
  const dStart = cal.dateOf();
  ok(
    dStart.year === 1272 && dStart.month === 5 && dStart.day === 10 && dStart.hour === 8 && dStart.minute === 0,
    `setDate выставил точную дату: ${dStart.dateLabel} ${dStart.timeLabel}`
  );

  const wtBefore = game.time.worldTime;
  await cal.advance(2 * 3600);
  await wait(120);
  ok(
    game.time.worldTime === wtBefore + 7200 && cal.dateOf().hour === 10,
    `advance(+2 ч) сдвинул время мира точно на 7200 с (${cal.dateOf().timeLabel})`
  );

  await cal.advanceTo("noon");
  await wait(120);
  ok(
    cal.dateOf().hour === 12 && cal.dateOf().minute === 0,
    `advanceTo("noon") довёл часы ровно до полудня (${cal.dateOf().timeLabel})`
  );

  /* ------------------------------------------------------------------------ */
  /*  5. Таймеры ГМа (`calendarReminders`) и Пульс Календаря                  */
  /* ------------------------------------------------------------------------ */
  stepName("5. Таймеры ГМа и срабатывание в chronicle-pulse.mjs");

  await game.settings.set("vedmak", "calendarReminders", { list: [] });
  const now0 = game.time.worldTime;
  const remDrop = await cal.addCalendarReminder({ text: "Удаляемый таймер 5C", hours: 5 });
  const remFire = await cal.addCalendarReminder({ text: "Таймер 5C: караван у ворот Новиграда", hours: 2 });
  ok(
    !!remDrop?.id && !!remFire?.id
      && cal.calendarReminders().length === 2
      && remFire.triggered === false
      && remFire.dueAt === now0 + 2 * 3600,
    `Добавлены 2 таймера ГМа; срок срабатывания точен (+2 ч = ${remFire?.dueAt})`
  );
  ok(
    cal.formatRemainingTime(remFire.dueAt, now0).includes("2 ч"),
    `formatRemainingTime показывает оставшееся время («${cal.formatRemainingTime(remFire.dueAt, now0)}»)`
  );

  await cal.deleteCalendarReminder(remDrop.id);
  ok(
    cal.calendarReminders().length === 1 && cal.calendarReminders()[0].id === remFire.id,
    "deleteCalendarReminder удалил только выбранный таймер"
  );

  // Сдвигаем время мира через срок таймера (+3 ч) → chronicle-pulse.mjs должен сработать и прислать шёпот ГМу
  await cal.advance(3 * 3600);
  const findPulseMsg = () => game.messages.contents.find(m =>
    !msgIdsBefore.has(m.id)
    && m.flags?.vedmak?.chroniclePulse
    && m.content?.includes("Таймер 5C: караван у ворот Новиграда")
  );
  const fired = await until(
    () => cal.calendarReminders().find(r => r.id === remFire.id)?.triggered === true && !!findPulseMsg(),
    5000
  );
  const pulseMsg = findPulseMsg();
  ok(fired && !!pulseMsg, "Пульс Календаря сработал по таймеру ГМа и отправил карточку в чат");
  ok(
    Array.isArray(pulseMsg?.whisper) && pulseMsg.whisper.length > 0 && pulseMsg.content?.includes("pulseDeleteReminder"),
    "Карточка таймера отправлена шёпотом ГМу с кнопкой удаления таймера"
  );

  await cal.deleteCalendarReminder(remFire.id);
  ok(cal.calendarReminders().length === 0, "Сработавший таймер чисто удалён из настройки calendarReminders");
} finally {
  if (game.time.worldTime !== origWorldTime) {
    if (typeof game.time.set === "function") await game.time.set(origWorldTime).catch(() => {});
    else await game.time.advance(origWorldTime - game.time.worldTime).catch(() => {});
  }
  for (const [k, v] of Object.entries(origSettings)) {
    await game.settings.set("vedmak", k, v).catch(() => {});
  }
  const newMsgs = game.messages.contents.filter(m => !msgIdsBefore.has(m.id)).map(m => m.id);
  if (newMsgs.length) await ChatMessage.deleteDocuments(newMsgs).catch(() => {});
  await clearChat();
}
