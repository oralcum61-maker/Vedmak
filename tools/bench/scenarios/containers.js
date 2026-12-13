// Контейнеры инвентаря (PLAN 4.313): сумки, рюкзаки, сундуки; вес вещей внутри с поправкой контейнера, вместимость,
// «не при себе» вместе с содержимым; панель «Сумки и сундуки», бросок на контейнер, поля в листе предмета.
// Меню правой кнопкой у вещей в сумке и у карточек «Ремесла» (PLAN 4.315).
const CT = game.vedmak.containers;
const until = async (fn, ms = 3000) => { for (let t = 0; t < ms; t += 80) { if (fn()) return true; await wait(80); } return !!fn(); };
const hero = await Actor.create({ name: "Прогон: Сумки", type: "character", folder: folder.id });
const carried = () => hero.system.derived.carried;
try {
  const made = await hero.createEmbeddedDocuments("Item", [
    { name: "Рюкзак", type: "gear", system: { weight: 1 } },
    { name: "Окованный ларь", type: "gear", system: { weight: 10, container: { mode: "on", weightPct: 50 } } },
    { name: "Меч прогона", type: "weapon", system: { weight: 3 } },
    { name: "Верёвка прогона", type: "gear", system: { weight: 1, quantity: 2 } },
    { name: "Отвар прогона", type: "alchemical", system: { weight: 0.5 } }
  ]);
  // Порядок возвращённых документов не обязан совпадать с порядком создания — берём по имени
  const byName = n => made.find(i => i.name === n);
  const [pack, chest, sword, rope, potion] = ["Рюкзак", "Окованный ларь", "Меч прогона", "Верёвка прогона", "Отвар прогона"].map(byName);
  ok(CT.isContainer(pack) && CT.isContainer(chest) && !CT.isContainer(rope) && !CT.isContainer(sword),
    "Рюкзак — контейнер по названию, ларь — включён руками, верёвка и меч — нет");
  const base = carried();
  ok(Math.abs(base - 16.5) < 0.05, `Без контейнеров вес 1 + 10 + 3 + 2 + 0,5 = 16,5 (${base})`);

  await CT.putInto(hero, sword, pack);
  ok(CT.containerOf(sword)?.id === pack.id && Math.abs(carried() - 16.5) < 0.05, `Меч в рюкзаке, вес тот же (${carried()})`);
  await CT.putInto(hero, rope, chest);
  ok(Math.abs(carried() - 15.5) < 0.05, `Верёвка в ларе с поправкой 50 %: 2 кг → 1 (${carried()})`);
  await pack.update({ "system.container.weightPct": 0 });
  ok(Math.abs(carried() - 12.5) < 0.05, `Рюкзак с поправкой 0 %: меч невесом (${carried()})`);
  await pack.update({ "system.container.weightPct": 100 });

  await chest.update({ "system.stored": true });
  ok(Math.abs(carried() - 4.5) < 0.05, `Ларь не при себе: уходит вместе с верёвкой (${carried()})`);
  await chest.update({ "system.stored": false });

  await pack.update({ "system.container.capacity": 3 });
  const before = potion.system.inside;
  await CT.putInto(hero, potion, pack);
  ok(hero.items.get(potion.id).system.inside === before, "Сверх вместимости (3 кг из 3) отвар не влез");
  await pack.update({ "system.container.capacity": 0 });
  await CT.putInto(hero, chest, pack);
  ok(!hero.items.get(chest.id).system.inside, "Контейнер с вещами в другой контейнер не кладут");

  // Лист: вещи в сумке не в общих списках, а в панели «Сумки и сундуки»
  const sheet = hero.sheet;
  await sheet.render({ force: true });
  await until(() => sheet.rendered);
  sheet.changeTab?.("gear", "primary");
  await sheet.render();
  await until(() => sheet.element.querySelector(".gear-tab .bag-rack"));
  const el = sheet.element;
  const bags = [...el.querySelectorAll(".bag-rack .bag")];
  ok(bags.length === 2, `Панель: 2 контейнера (${bags.length})`);
  const packEl = el.querySelector(`.bag[data-container-id="${pack.id}"]`);
  ok(packEl?.querySelector(`.bag-item[data-item-id="${sword.id}"]`) && !el.querySelector(`.gear-item[data-item-id="${sword.id}"]`),
    "Меч показан в рюкзаке, а не в списке оружия");
  ok(/Верёвка прогона/.test(el.querySelector(`.bag[data-container-id="${chest.id}"]`)?.textContent ?? "")
    && /вес ×50%/.test(el.querySelector(`.bag[data-container-id="${chest.id}"] .bag-meta`)?.textContent ?? ""),
    "В ларе верёвка, подпись поправки веса ×50%");

  // Бросок вещи на контейнер и с контейнера на вкладку
  await sheet._onDropItem({ target: packEl }, hero.items.get(potion.id));
  ok(hero.items.get(potion.id).system.inside === pack.id, "Отвар, брошенный на рюкзак, лёг в него");
  await until(() => el.querySelector(".gear-tab .bag-rack"));
  await sheet._onDropItem({ target: sheet.element.querySelector(".gear-tab .gear-rack") }, hero.items.get(potion.id));
  ok(!hero.items.get(potion.id).system.inside, "Брошенный на вкладку отвар достан из рюкзака");

  // Меню правой кнопкой у вещи в сумке
  await until(() => sheet.element.querySelector(`.bag-item[data-item-id="${sword.id}"]`));
  const row = sheet.element.querySelector(`.bag-item[data-item-id="${sword.id}"]`);
  row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
  const labels = [...document.querySelectorAll(".vd-item-menu > a span")].map(s => s.textContent);
  ok(labels.includes("Достать") && labels.includes("Править") && labels.includes("Удалить"),
    `Меню вещи в сумке: ${labels.join(", ")}`);
  [...document.querySelectorAll(".vd-item-menu > a")].find(a => a.textContent === "Достать")?.click();
  await until(() => !hero.items.get(sword.id).system.inside);
  ok(!hero.items.get(sword.id).system.inside, "«Достать» из меню вынимает меч");

  // Взять в руки вещь из сумки — выходит из сумки сама
  await CT.putInto(hero, sword, pack);
  await hero.items.get(sword.id).update({ "system.equipped": true });
  ok(!hero.items.get(sword.id).system.inside, "Меч, взятый в руки, сам вышел из рюкзака");

  // Удалили контейнер — вещи остаются у персонажа
  await CT.putInto(hero, potion, pack);
  await pack.delete();
  await until(() => !hero.items.get(potion.id)?.system.inside);
  ok(hero.items.get(potion.id) && !hero.items.get(potion.id).system.inside, "Рюкзак удалён — отвар остался у персонажа");

  // Лист предмета: поля контейнера у снаряжения, «Лежит в» у вещи
  await chest.sheet.render({ force: true });
  await until(() => chest.sheet.element?.querySelector('[name="system.container.weightPct"]'));
  ok(!!chest.sheet.element.querySelector('[name="system.container.mode"]') && !!chest.sheet.element.querySelector('[name="system.container.weightPct"]'),
    "Лист ларя: «Контейнер», «Вес содержимого, %», «Вместимость»");
  await chest.sheet.close();
  const ropeNow = hero.items.get(rope.id);
  await ropeNow.sheet.render({ force: true });
  await until(() => ropeNow.sheet.element?.querySelector('[name="system.inside"]'));
  ok(ropeNow.sheet.element?.querySelector('[name="system.inside"]')?.value === chest.id, "Лист верёвки: «Лежит в» — ларь");
  await ropeNow.sheet.close();

  // «Ремесло»: меню правой кнопкой у алхимии — действие карточки и «Править», «В чат», «Удалить»
  sheet.changeTab?.("craft", "primary");
  await sheet.render();
  await until(() => sheet.element.querySelector(`.craft-tab [data-item-id="${potion.id}"]`), 4000);
  const card = sheet.element.querySelector(`.craft-tab [data-item-id="${potion.id}"]`);
  ok(!!card, "Отвар есть на вкладке «Ремесло»");
  if (card) {
    card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 320, clientY: 320 }));
    const craftLabels = [...document.querySelectorAll(".vd-item-menu > a span")].map(s => s.textContent);
    ok(["Править", "В чат", "Удалить"].every(l => craftLabels.includes(l)), `Меню карточки «Ремесла»: ${craftLabels.join(", ")}`);
    ok(craftLabels.includes("Положить в сумку, рюкзак или сундук"), "В меню «Ремесла» есть «Положить в сумку…» (ларь у персонажа)");
    [...document.querySelectorAll(".vd-item-menu > a")].find(a => a.textContent === "Править")?.click();
    const p = hero.items.get(potion.id);
    ok(await until(() => p.sheet?.rendered), "«Править» из меню открывает лист отвара");
    await p.sheet?.close();
  }
  await sheet.close();

  // 4.332: вещь в контейнере — не в «Ремесле»; «не при себе» в дело не идёт; предел размера; ёмкости по описаниям
  {
    const CFG = await import("/systems/vedmak/module/config/containers.mjs");
    const CR = await import("/systems/vedmak/module/crafting/craft.mjs");
    const [comp] = await hero.createEmbeddedDocuments("Item", [{ name: "Прогон: Вербена", type: "component", system: { weight: 0.1, quantity: 4, concealment: "tiny" } }]);
    const bag = hero.items.find(i => i.name === "Окованный ларь");
    ok(CR.countNamed(hero, "Прогон: Вербена") === 4, "компонент при себе считается для ремесла (4)");
    await CT.putInto(hero, comp, bag);
    ok(CR.countNamed(hero, "Прогон: Вербена") === 4, "в ларе, который несут, — тоже считается");
    await sheet.render(true);
    sheet.changeTab?.("craft", "primary");
    sheet.changeTab?.("components", "craft");
    await sheet.render();
    await until(() => sheet.element.querySelector(`.craft-tab [data-item-id="${comp.id}"]`), 4000);
    ok(!!sheet.element.querySelector(`.craft-tab [data-item-id="${comp.id}"]`), "компонент в носимом ларе показан на вкладке «Ремесло»");
    sheet.changeTab?.("gear", "primary");
    await sheet.render();
    await until(() => sheet.element.querySelector(`.bag [data-item-id="${comp.id}"]`), 4000);
    ok(!!sheet.element.querySelector(`.bag [data-item-id="${comp.id}"]`), "…он виден в панели ларя на «Снаряжении»");
    await bag.update({ "system.stored": true });
    sheet.changeTab?.("craft", "primary");
    sheet.changeTab?.("components", "craft");
    await sheet.render();
    await until(() => sheet.element.querySelector(".craft-tab"), 4000);
    await wait(250);
    ok(!sheet.element.querySelector(`.craft-tab [data-item-id="${comp.id}"]`), "ларь не при себе — компонент скрыт на вкладке «Ремесло»");
    ok(CR.countNamed(hero, "Прогон: Вербена") === 0 && !CR.buildCraftInventoryIndex(hero).byName.has("прогон: вербена"),
      "ларь не при себе — компонент в дело не идёт");
    await bag.update({ "system.stored": false });
    await sheet.close();

    // Размер: «Скрытность» вещи против предела контейнера
    const [pouch, big] = await createInOrder(hero, "Item", [
      { name: "Поясная сумка", type: "gear", system: { weight: 0.1 } },
      { name: "Прогон: Бочонок", type: "gear", system: { weight: 2, concealment: "large" } }
    ]);
    ok(pouch.system.container.mode === "on" && pouch.system.container.capacity === 5 && pouch.system.container.maxSize === "tiny",
      `«Поясная сумка» при создании получила ёмкость по описанию (${JSON.stringify(pouch.system.container)}`
      // однажды не сработало в параллельном прогоне (PLAN 4.340): хуки создания и что знает справочник
      + `; хуков preCreateItem ${Hooks.events.preCreateItem?.length}, предустановка ${JSON.stringify((await import("/systems/vedmak/module/config/containers.mjs")).containerPreset(pouch))})`);
    await CT.putInto(hero, big, pouch);
    ok(!hero.items.get(big.id).system.inside, "крупный бочонок в поясную сумку не влез (по размеру)");
    const vial = hero.items.find(i => i.name === "Отвар прогона");
    await vial.update({ "system.concealment": "tiny", "system.inside": "" });
    await CT.putInto(hero, vial, pouch);
    ok(hero.items.get(vial.id).system.inside === pouch.id, "маленький отвар в поясную сумку влез");
    ok(CFG.fitsSize(big, bag) && !CFG.fitsSize(big, pouch), "fitsSize: в ларь без предела — да, в поясную сумку — нет");
    const fromPack = (await game.packs.get("vedmak.gear")?.getDocuments({ name: "Наплечная сумка" }))?.[0];
    ok(fromPack?.system.container?.capacity === 30 && fromPack.system.container.maxSize === "small",
      `в компендиуме «Наплечная сумка» — 30 кг небольших предметов (${JSON.stringify(fromPack?.system.container)})`);
  }
} finally {
  document.querySelector(".vd-item-menu")?.remove();
  await hero.delete();
}
