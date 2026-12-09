// Окна, куда автотесты не заходили (PLAN 4.342; карта — отчёт run.mjs --css-usage, 4.340): календарь, жизненный путь
// в «Дневнике» (летопись и карточки правки), окна «Офира» (вживление, татуировка), окна бросков (проверка, атака,
// сотворение, защита) и карточки чата (проверка, атака, защита). Каждое окно открывается, в нём есть главное,
// закрывается без ошибок.
const until = async (fn, ms = 3000) => { for (let t = 0; t < ms; t += 80) { if (fn()) return true; await wait(80); } return !!fn(); };
window.__noAutoDialog = true;
const vdDialogs = () => [...foundry.applications.instances.values()].filter(a => a.rendered && a.element?.classList.contains("vedmak-dialog"));
/** Открыть окно вызовом fn (не дожидаясь его итога), проверить check(element) и закрыть. */
async function inDialog(label, fn, check) {
  const before = new Set(vdDialogs());
  const pending = Promise.resolve().then(fn).catch(e => log(`${label}: ${e.message}`));
  let app = null;
  await until(() => (app = vdDialogs().find(a => !before.has(a))), 8000);
  ok(!!app, `${label}: окно открылось`);
  if (!app) return;
  await wait(250);
  const res = check(app.element);
  ok(res === true, `${label}: ${typeof res === "string" ? res : "в окне есть главное"}`);
  await app.close();
  await Promise.race([pending, wait(3000)]);
}
const cardOf = msg => ui.chat.element?.querySelector(`[data-message-id="${msg?.id}"]`);

try {
  stepName("персонажи");
  const hero = await Actor.create({ name: "Прогон: окна", type: "character", folder: folder.id,
    system: { stats: { ref: { base: 7 }, will: { base: 7 }, emp: { base: 6 } }, bonus: { vigor: 5 },
      skills: { brawling: { value: 4 }, dodge: { value: 4 }, courage: { value: 3 }, spellCasting: { value: 4 }, fineArts: { value: 4 } } } });
  const foe = await Actor.create({ name: "Прогон: окна, цель", type: "character", folder: folder.id,
    system: { stats: { ref: { base: 6 } }, skills: { dodge: { value: 3 } } } });
  const target = { actorUuid: foe.uuid, tokenUuid: null, name: foe.name };

  // ---------------------------------------------------------------- Календарь
  stepName("календарь");
  await game.vedmak.ensureRareCss();
  const { CalendarApp } = await import("/systems/vedmak/module/apps/calendar-app.mjs");
  const cal = CalendarApp.open();
  await until(() => cal.rendered && cal.element?.querySelector(".cal-cell"), 6000);
  const cells = cal.element?.querySelectorAll(".cal-cell").length ?? 0;
  ok(cells >= 28, `календарь: сетка месяца (${cells} дней)`);
  ok(!!cal.element?.querySelector(".cal-astro, .cal-astro-sky"), "календарь: небесное колесо");
  const monthText = () => cal.element?.querySelector('[data-action="page"]')?.parentElement?.querySelector("h2")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const m0 = monthText();
  cal.element?.querySelector('[data-action="page"][data-dir="1"]')?.click();
  await until(() => monthText() && monthText() !== m0, 3000);
  const m1 = monthText();
  ok(!!m0 && m1 !== m0 && cal.element?.querySelectorAll(".cal-cell").length >= 28, `календарь: листание месяца (${m0} → ${m1})`);
  await cal.close();

  // ---------------------------------------------------------------- Жизненный путь в «Дневнике»
  stepName("жизненный путь");
  const LP = await import("/systems/vedmak/module/character/lifepath.mjs");
  const rolls = {};
  const opts = { witcher: false, age: 25, region: "north", race: "human" };
  LP.rollLifepathRest(rolls, opts);
  await hero.update({ "system.lifepath": LP.writeLifepath({ rolls, ...opts }) });
  await hero.sheet.render({ force: true });
  await until(() => hero.sheet.rendered, 5000);
  hero.sheet.changeTab("bio", "primary", { force: true });
  await until(() => hero.sheet.element?.querySelector(".lp-story"), 5000);
  const blocks = hero.sheet.element?.querySelectorAll(".lp-story > *").length ?? 0;
  ok(blocks > 0, `«Дневник»: жизненный путь летописью (${blocks} блоков)`);
  hero.sheet.element?.querySelector('[data-action="lifepathEdit"]')?.click();
  await until(() => hero.sheet.element?.querySelector(".lp-cards .lp-card"), 5000);
  const lpCards = hero.sheet.element?.querySelectorAll(".lp-cards .lp-card").length ?? 0;
  ok(lpCards > 0, `«Дневник»: правка — карточки разделов (${lpCards})`);
  ok(!!hero.sheet.element?.querySelector(".lp-cards [data-action='lifepathReroll']"), "«Дневник»: у строк правки — кость переброса");
  hero.sheet.element?.querySelector('[data-action="lifepathEdit"]')?.click();
  await until(() => hero.sheet.element?.querySelector(".lp-story"), 5000);
  ok(!hero.sheet.element?.querySelector(".lp-cards"), "«Дневник»: правка закрыта — снова летопись");
  await hero.sheet.close();

  // ---------------------------------------------------------------- «Офир»: вживление и татуировка
  stepName("Офир");
  await inDialog("вживление", () => game.vedmak.implant(hero), el => {
    const tiles = el.querySelectorAll(".imp2 input[type=radio], .imp2 [data-key]").length;
    return tiles > 3 || `плитки выбора камня не найдены (${tiles})`;
  });
  const T = await import("/systems/vedmak/module/crafting/tattoo.mjs");
  const [ink] = await createInOrder(hero, "Item", [{ name: "Прогон: тату окна", type: "gear", system: { category: "tattoo",
    effect: "Прогон.", tattoo: { tier: "veryEasy", dc: 12, achievement: "прогон", size: 0.5 } } }]);
  await inDialog("татуировка", () => T.applyTattoo(hero, ink), el =>
    el.classList.contains("tattoo-window") && el.querySelectorAll("footer button, .form-footer button").length > 0 || "нет кнопки «Нанести»");
  ok(!hero.items.get(ink.id)?.system.tattoo.applied, "окно татуировки закрыто без нанесения");

  // ---------------------------------------------------------------- Окна бросков
  stepName("окна бросков");
  await inDialog("проверка навыка", () => hero.rollSkill("courage"), el =>
    !!el.querySelector("[data-total-roll], .tot-roll, .vd-medal") || "нет итога броска");
  await inDialog("атака", () => game.vedmak.attack(hero, { kind: "unarmed" }, { targets: [target] }), el =>
    el.querySelectorAll("select, input, [data-action]").length > 2 || "нет выбора атаки");
  const [spell] = await createInOrder(hero, "Item", [{ name: "Прогон: копьё окна", type: "spell",
    system: { kind: "spell", element: "earth", level: "novice", staCost: 2, range: "10 м", duration: "Мгновенное", defense: "dodge",
      automation: { damage: "2d6", damageType: "bludgeoning", statuses: [] } } }]);
  await inDialog("сотворение", () => game.vedmak.castSpell(hero, spell, { targets: [target] }), el =>
    el.classList.contains("cast-dialog") || el.querySelector("[name], [data-total-roll]") ? true : "окно сотворения пустое");

  // ---------------------------------------------------------------- Карточки чата
  stepName("карточки чата");
  window.__noAutoDialog = false;
  const checkMsg = await surely(() => hero.rollSkill("courage", { skipDialog: true, dc: 10 }));
  await wait(400);
  const lastCheck = checkMsg?.id ? checkMsg : game.messages.contents.at(-1);
  ok(!!cardOf(lastCheck)?.querySelector(".vedmak-card"), "карточка проверки в чате");
  const atk = await surely(() => game.vedmak.attack(hero, { kind: "unarmed" }, { skipDialog: true, targets: [target] }));
  await until(() => cardOf(atk), 5000);
  ok(!!cardOf(atk)?.querySelector(".vedmak-card"), "карточка атаки в чате");
  ok(!!cardOf(atk)?.querySelector("[data-vedmak]"), "у карточки атаки — кнопки (защита, урон)");
  const DEF = await import("/systems/vedmak/module/combat/defense.mjs");
  window.__noAutoDialog = true;
  await inDialog("защита", () => DEF.defend(atk, target, "dodge"), el => !!el.querySelector("[data-total-roll], .vd-medal, select, input") || "окно защиты пустое");
  window.__noAutoDialog = false;
  const defMsg = await DEF.defend(atk, target, "dodge", { skipDialog: true });
  await until(() => cardOf(defMsg), 5000);
  ok(!!cardOf(defMsg)?.querySelector(".vedmak-card"), "карточка защиты в чате");
} finally {
  window.__noAutoDialog = false;
}
