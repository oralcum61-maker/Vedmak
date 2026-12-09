// Отпечаток вычисленных стилей: листы всех видов актёров (все вкладки), листы предметов, окно настроек ядра и худ.
// Сохраняется в results/style-snapshot.json. Запуск: node tools/bench/run.mjs tools/bench/style-snapshot.js; сравнение
// до и после правки CSS — node tools/bench/style-diff.mjs <до.json> <после.json>.
// Нужен, когда селекторы переписываются ради скорости (PLAN 4.167) или чистятся мёртвые стили (4.336, 4.338):
// внешне не должно меняться ничего.
const PROPS = ["cursor", "scrollbar-color", "scrollbar-width", "color", "background-color", "background-image", "font-family", "font-size",
  "font-weight", "padding", "margin", "border", "box-shadow", "text-shadow", "display", "opacity"];
const snap = {};
const take = (label, root) => {
  if (!root) return;
  const els = [root, ...root.querySelectorAll("*")];
  els.forEach((el, i) => {
    const cs = getComputedStyle(el);
    const key = `${label} ${i} ${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : ""}`;
    snap[key] = PROPS.map(p => cs.getPropertyValue(p)).join("|");
  });
};
/** Дождаться конца анимаций окна (появление вкладки — прозрачностью): иначе отпечаток ловит середину перехода. */
const settle = async el => {
  const anims = el?.getAnimations?.({ subtree: true }).filter(a => a.effect?.getTiming?.().iterations !== Infinity) ?? [];
  await Promise.race([Promise.all(anims.map(a => a.finished.catch(() => {}))), wait(2000)]);
  await wait(60);
};
/** Дождаться, пока окно дорисуется: число элементов не меняется 0,45 с (ленивые части — доска «Связей» и т. п.). */
const stable = async el => {
  let last = -1, same = 0;
  for (let t = 0; t < 5000 && same < 3; t += 150) {
    const n = el?.querySelectorAll("*").length ?? 0;
    same = n === last ? same + 1 : 0;
    last = n;
    await wait(150);
  }
  await settle(el);
};
/** Лист документа: каждая вкладка каждой группы по очереди. */
const takeSheet = async (doc, label) => {
  const sheet = doc.sheet;
  await sheet.render({ force: true });
  await wait(900);
  if (!sheet.element) return log(`${label}: лист не открылся`);
  const tabs = [...sheet.element.querySelectorAll("nav.sheet-tabs a[data-tab], nav.tabs a[data-tab]")]
    .map(t => ({ tab: t.dataset.tab, group: t.dataset.group || "primary" }));
  // Листы поселения, отряда и владения: вкладки — кнопки settlementTab / unitTab / switchTab, лист перерисовывается
  const BTN = '[data-action$="Tab"][data-tab]';
  const btnTabs = tabs.length ? [] : [...new Set([...sheet.element.querySelectorAll(BTN)].map(b => b.dataset.tab))];
  for (const tab of btnTabs) {
    sheet.element.querySelector(`${BTN}[data-tab="${tab}"]`)?.click();
    await wait(450);
    await stable(sheet.element);
    take(`${label}:${tab}`, sheet.element);
  }
  if (!tabs.length && !btnTabs.length) { await stable(sheet.element); take(label, sheet.element); }
  for (const { tab, group } of tabs) {
    try { sheet.changeTab(tab, group, { force: true }); } catch { continue; }
    await wait(350);
    await stable(sheet.element);
    take(`${label}:${tab}`, sheet.element);
  }
  await sheet.close();
};

// Персонаж — как в первом отпечатке (4.167)
const a = await Actor.create({ name: "Прогон: отпечаток", type: "character", folder: folder.id });
await takeSheet(a, "лист");

// Чудовище — из бестиария, с настоящим наполнением
const bestiary = game.packs.get("vedmak.bestiary");
const monsterId = bestiary.index.find(e => e.name === "Утопец")?._id ?? bestiary.index.contents[0]._id;
const monster = await game.actors.importFromCompendium(bestiary, monsterId, { folder: folder.id });
await takeSheet(monster, "чудовище");

// Поселение, отряд, постройка, владение, добыча
for (const [type, label, system] of [
  ["settlement", "поселение", {}],
  ["unit", "отряд", { kind: "infantry", soldiers: 20, training: 1, morale: 5 }],
  ["building", "постройка", {}],
  ["estate", "владение", {}],
  ["loot", "добыча", {}]
]) {
  const doc = await Actor.create({ name: `Прогон: отпечаток ${label}`, type, folder: folder.id, system });
  await takeSheet(doc, label);
}

// Предметы — по одному из компендиумов, чтобы листы были заполнены
const fromPack = async (pack, pick = () => true) => {
  const p = game.packs.get(`vedmak.${pack}`);
  const e = p?.index.find(pick);
  return e ? Item.create((await p.getDocument(e._id)).toObject(), { parent: a }) : null;
};
for (const [pack, label, pick] of [
  ["weapons", "оружие"], ["armor", "броня"], ["gear", "снаряжение", e => e.name === "Наплечная сумка"], ["magic", "заклинание"],
  ["alchemy", "алхимия"], ["components", "компонент"], ["recipes", "рецепт"], ["techniques", "приём"],
  ["professions", "профессия"], ["races", "раса"]
]) {
  const it = await fromPack(pack, pick);
  if (it) await takeSheet(it, `предмет:${label}`);
  else log(`предмет «${label}»: в ${pack} не нашёлся`);
}

// Окна бросков, «Офира», жизненный путь и карточки чата (PLAN 4.342) — кости с постоянным зерном, чтобы снимки совпадали
{
  let seed = 4242;
  const origRnd = CONFIG.Dice.randomUniform;
  CONFIG.Dice.randomUniform = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  window.__noAutoDialog = true;
  const vdDialogs = () => [...foundry.applications.instances.values()].filter(x => x.rendered && x.element?.classList.contains("vedmak-dialog"));
  const snapDialog = async (label, fn) => {
    const before = new Set(vdDialogs());
    const pending = Promise.resolve().then(fn).catch(() => null);
    let app = null;
    for (let t = 0; t < 8000 && !app; t += 100) { app = vdDialogs().find(x => !before.has(x)); if (!app) await wait(100); }
    if (!app) return log(`${label}: окно не открылось`);
    await wait(300);
    await stable(app.element);
    take(label, app.element);
    await app.close();
    await Promise.race([pending, wait(3000)]);
  };
  const cardOf = msg => ui.chat.element?.querySelector(`[data-message-id="${msg?.id}"]`);
  try {
    const foe = await Actor.create({ name: "Прогон: отпечаток, цель", type: "character", folder: folder.id });
    const target = { actorUuid: foe.uuid, tokenUuid: null, name: foe.name };
    await a.update({ "system.bonus.vigor": 5 });
    const [spell] = await createInOrder(a, "Item", [{ name: "Прогон: копьё отпечатка", type: "spell",
      system: { kind: "spell", element: "earth", level: "novice", staCost: 2, range: "10 м", duration: "Мгновенное", defense: "dodge",
        automation: { damage: "2d6", damageType: "bludgeoning", statuses: [] } } }]);
    const [ink] = await createInOrder(a, "Item", [{ name: "Прогон: тату отпечатка", type: "gear", system: { category: "tattoo",
      effect: "Прогон.", tattoo: { tier: "veryEasy", dc: 12, achievement: "прогон", size: 0.5 } } }]);
    await snapDialog("окно:проверка", () => a.rollSkill("courage"));
    await snapDialog("окно:атака", () => game.vedmak.attack(a, { kind: "unarmed" }, { targets: [target] }));
    await snapDialog("окно:сотворение", () => game.vedmak.castSpell(a, spell, { targets: [target] }));
    await snapDialog("окно:вживление", () => game.vedmak.implant(a));
    const T = await import("/systems/vedmak/module/crafting/tattoo.mjs");
    await snapDialog("окно:татуировка", () => T.applyTattoo(a, ink));

    // Жизненный путь в «Дневнике»: летопись и карточки правки
    const LP = await import("/systems/vedmak/module/character/lifepath.mjs");
    const rolls = {}, lpOpts = { witcher: false, age: 25, region: "north", race: "human" };
    LP.rollLifepathRest(rolls, lpOpts);
    await a.update({ "system.lifepath": LP.writeLifepath({ rolls, ...lpOpts }) });
    const waitFor = async sel => { for (let t = 0; t < 6000 && !a.sheet.element?.querySelector(sel); t += 100) await wait(100); };
    await a.sheet.render({ force: true });
    await wait(900);
    a.sheet.changeTab("bio", "primary", { force: true });
    await waitFor(".lp-story"); await stable(a.sheet.element);
    take("дневник:летопись", a.sheet.element?.querySelector(".lp-story"));
    a.sheet.element?.querySelector('[data-action="lifepathEdit"]')?.click();
    await waitFor(".lp-cards"); await stable(a.sheet.element);
    take("дневник:правка", a.sheet.element?.querySelector(".lp-cards"));
    await a.sheet.close();

    // Карточки чата: проверка, атака, защита
    window.__noAutoDialog = false;
    const before = game.messages.contents.length;
    await a.rollSkill("courage", { skipDialog: true, dc: 10 });
    await wait(500);
    take("чат:проверка", cardOf(game.messages.contents.slice(before).at(-1)));
    const atk = await game.vedmak.attack(a, { kind: "unarmed" }, { skipDialog: true, targets: [target] });
    await wait(500);
    take("чат:атака", cardOf(atk));
    const DEF = await import("/systems/vedmak/module/combat/defense.mjs");
    const defMsg = await DEF.defend(atk, target, "dodge", { skipDialog: true });
    await wait(500);
    take("чат:защита", cardOf(defMsg));
  } finally {
    CONFIG.Dice.randomUniform = origRnd;
    window.__noAutoDialog = false;
  }
}

const settings = new foundry.applications.settings.SettingsConfig(); await settings.render({ force: true }); await wait(1000);
await settle(settings.element);
take("настройки", settings.element); await settings.close();
const tok = await placeToken(a, 1200, 1000); tok.object.control({ releaseOthers: true }); await wait(1200);
take("худ", document.getElementById("vedmak-combat-hud"));
window.__styleSnap = snap;
const labels = new Set(Object.keys(snap).map(k => k.split(" ")[0].split(":").slice(0, 2).join(":")));
log(`отпечаток: ${Object.keys(snap).length} элементов, окон и вкладок — ${labels.size}`);
ok(Object.keys(snap).length > 2000, "отпечаток снят");
log("SNAP:" + JSON.stringify(snap));
