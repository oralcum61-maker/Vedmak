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
    await settle(sheet.element);
    take(`${label}:${tab}`, sheet.element);
  }
  if (!tabs.length && !btnTabs.length) { await settle(sheet.element); take(label, sheet.element); }
  for (const { tab, group } of tabs) {
    try { sheet.changeTab(tab, group, { force: true }); } catch { continue; }
    await wait(350);
    await settle(sheet.element);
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
