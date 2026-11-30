// Единый браузер компендиумов (module/apps/compendium-browser.mjs): вкладки, поиск, фильтры
// (оружие/серебро, магия/огонь, бестиарий), выдача предмета и покупка со списанием крон.
const { CompendiumBrowser, openCompendiumBrowser } = await import("/systems/vedmak/module/apps/compendium-browser.mjs");
const until = async (test, ms = 5000) => { for (let t = 0; t < ms && !test(); t += 100) await wait(100); return test(); };

const hero = await Actor.create({
  name: "Прогон: браузер — покупатель",
  type: "character",
  folder: folder.id,
  system: { money: { crowns: 2500 } }
});
const msgCount0 = game.messages.size;
let app = null;

try {
  stepName("открытие и оружие (серебро)");
  app = openCompendiumBrowser({ tab: "weapons", actor: hero });
  await until(() => app.rendered && app.element?.querySelectorAll(".cb-row").length > 0);
  const allWeapons = app.element.querySelectorAll(".cb-row").length;
  ok(allWeapons > 50, `вкладка «Оружие» загружена (${allWeapons})`);

  // Фильтр «Серебро»
  const silverBox = app.element.querySelector('input[data-filter="silver"]');
  ok(!!silverBox, "фильтр «Серебро» присутствует");
  silverBox.checked = true;
  silverBox.dispatchEvent(new Event("change", { bubbles: true }));
  const silverRows = [...app.element.querySelectorAll(".cb-row")].filter(r => !r.hidden);
  ok(silverRows.length > 0 && silverRows.length < allWeapons, `фильтр серебра оставил ${silverRows.length} из ${allWeapons}`);
  ok(silverRows.every(r => r.textContent.includes("Серебро")), "все видимые строки — серебряное оружие");

  // Быстрый поиск без перерисовки окна
  const search = app.element.querySelector('input[name="cbSearch"]');
  const firstName = silverRows[0].querySelector(".cb-name")?.textContent?.trim() ?? "";
  search.value = firstName.slice(0, 6);
  search.dispatchEvent(new Event("input", { bubbles: true }));
  const searched = [...app.element.querySelectorAll(".cb-row")].filter(r => !r.hidden);
  ok(searched.length > 0 && searched.length <= silverRows.length && app.element.querySelector('input[name="cbSearch"]') === search,
    `поиск «${search.value}» без перерисовки окна: найдено ${searched.length}`);

  stepName("магия (стихия огонь)");
  app.element.querySelector('[data-action="selectTab"][data-tab="magic"]')?.click();
  await until(() => app.tab === "magic" && app.element?.querySelector('select[data-filter="element"]'));
  app.element.querySelector('[data-action="resetFilters"]')?.click();
  const allMagic = app.element.querySelectorAll(".cb-row").length;
  const elSel = app.element.querySelector('select[data-filter="element"]');
  elSel.value = "fire";
  elSel.dispatchEvent(new Event("change", { bubbles: true }));
  const fireRows = [...app.element.querySelectorAll(".cb-row")].filter(r => !r.hidden);
  ok(fireRows.length > 0 && fireRows.length < allMagic, `фильтр стихии «Огонь» оставил ${fireRows.length} из ${allMagic}`);
  ok(fireRows.every(r => r.textContent.includes("Огонь")), "все видимые заклинания — стихии Огонь");

  stepName("бестиарий (ведущий)");
  const bestiaryTab = app.element.querySelector('[data-action="selectTab"][data-tab="bestiary"]');
  ok(!!bestiaryTab, "вкладка «Бестиарий» видна ведущему");
  bestiaryTab.click();
  await until(() => app.tab === "bestiary" && app.element?.querySelectorAll('.cb-row[data-doc-type="Actor"]').length > 100);
  const monsterCount = app.element.querySelectorAll('.cb-row[data-doc-type="Actor"]').length;
  ok(monsterCount >= 100, `бестиарий загружен (${monsterCount} существ)`);
  ok(!!app.element.querySelector('[data-action="spawnActor"]'), "у существ бестиария есть кнопка «На сцену»");

  stepName("выдача и покупка");
  app.element.querySelector('[data-action="selectTab"][data-tab="weapons"]')?.click();
  await until(() => app.tab === "weapons" && app.element?.querySelectorAll('.cb-row[data-doc-type="Item"]').length > 0);
  app.element.querySelector('[data-action="resetFilters"]')?.click();

  // Выдача первого оружия
  const firstRow = app.element.querySelector(".cb-row");
  const giveName = firstRow?.querySelector(".cb-name")?.textContent?.trim();
  const items0 = hero.items.size;
  firstRow?.querySelector('[data-action="giveItem"]')?.click();
  await until(() => hero.items.size > items0);
  ok(hero.items.some(i => i.name === giveName), `«Выдать»: «${giveName}» добавлено персонажу`);

  // Покупка предмета по доступной цене со списанием крон
  const entries = await CompendiumBrowser.loadTab("weapons");
  const affordable = entries.find(e => e.cost > 0 && e.cost <= 1000 && e.name !== giveName);
  ok(!!affordable, `найден предмет с ценой для покупки: ${affordable?.name} (${affordable?.cost} кр.)`);
  const crownsBefore = hero.system.money.crowns;
  const items1 = hero.items.size;
  const buyRow = app.element.querySelector(`.cb-row[data-uuid="${affordable.uuid}"]`);
  buyRow?.querySelector('[data-action="buyItem"]')?.click();
  await until(() => hero.items.size > items1 && hero.system.money.crowns < crownsBefore);
  const expectedCrowns = crownsBefore - Math.ceil(affordable.cost);
  ok(hero.system.money.crowns === expectedCrowns, `кроны списаны верно: ${crownsBefore} → ${hero.system.money.crowns} (ожидалось ${expectedCrowns})`);
  ok(hero.items.some(i => i.name === affordable.name), `купленный предмет «${affordable.name}» в инвентаре`);
} finally {
  await app?.close();
  const newMsgs = game.messages.contents.slice(msgCount0).map(m => m.id).filter(id => game.messages.has(id));
  if (newMsgs.length) await ChatMessage.implementation.deleteDocuments(newMsgs);
  if (game.actors.has(hero.id)) await hero.delete();
}
