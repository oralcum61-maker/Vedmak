// НИП-гуманоид со снаряжением и ремеслом как у персонажа (PLAN 4.358): у гуманоида (класс «Гуманоиды» или таблица
// частей тела «Гуманоид») на вкладке «Снаряжение» кошелёк, нагрузка, обмен, починка, разборка и татуировки; есть
// вкладка «Ремесло» (алхимия, рецепты, компоненты, усиления, вживление); на «Бою» — подвкладка боевых приёмов (хоумрул).
// У чудовища — по-прежнему «Атаки» без кошелька, ремесла, починки/разборки/татуировок и приёмов. Лист персонажа не изменился.
const until = async (test, ms = 4000) => { for (let t = 0; t < ms && !(await test()); t += 100) await wait(100); return test(); };
const ct0 = game.settings.get("vedmak", "combatTechniques");
const sheets = [];
const open = async actor => {
  const sh = actor.sheet; await sh.render({ force: true }); await wait(800);
  sheets.push(sh); return sh;
};
const navTab = (sh, id) => sh.element.querySelector(`nav.sheet-tabs [data-tab="${id}"], nav.tabs [data-group="primary"][data-tab="${id}"]`);
const tabLabel = sh => navTab(sh, "gear")?.textContent.trim();
window.__noAutoDialog = true;
try {
  await game.settings.set("vedmak", "combatTechniques", true);
  const bandit = await Actor.create({ name: "Прогон: разбойник", type: "monster", folder: folder.id,
    system: { monsterClass: "humanoid", bodyType: "monster", stats: { cra: { value: 9 }, emp: { value: 8 }, int: { value: 7 } },
      skills: { crafting: { value: 8 }, fineArts: { value: 8 } } } });
  const wolf = await Actor.create({ name: "Прогон: волк", type: "monster", folder: folder.id,
    system: { monsterClass: "beast", bodyType: "monster" } });
  const ghoulish = await Actor.create({ name: "Прогон: вампир в людском облике", type: "monster", folder: folder.id,
    system: { monsterClass: "vampire", bodyType: "humanoid" } });

  stepName("данные");
  ok(bandit.system.money && bandit.system.money.crowns === 0, "у НИП есть кошелёк в данных (кроны 0)");
  ok(bandit.system.isHumanoid && ghoulish.system.isHumanoid && !wolf.system.isHumanoid,
    "гуманоид — по классу «Гуманоиды» или по таблице «Гуманоид»; волк — нет");

  stepName("кошелёк, починка, разборка и татуировка гуманоида");
  const wpnPack = game.packs.get("vedmak.weapons");
  const recPack = game.packs.get("vedmak.recipes");
  const alchPack = game.packs.get("vedmak.alchemy");
  const compPack = game.packs.get("vedmak.components");
  const enhPack = game.packs.get("vedmak.enhancements");
  const allWpns = await wpnPack.getDocuments();
  const allRecs = await recPack.getDocuments();
  // Оружие, у которого есть чертёж в компендиуме (для реальной починки и разборки)
  const wpnWithRec = allWpns.find(w => (w.system.reliability?.max ?? 0) > 1
    && allRecs.some(r => (r.system?.result?.name ?? "").trim().toLowerCase() === w.name.trim().toLowerCase() && (r.system.components?.length ?? 0) > 0))
    ?? allWpns[0];
  const whiteHoney = (await alchPack.getDocuments()).find(a => /белый м[её]д/i.test(a.name)) ?? (await alchPack.getDocuments())[0];
  const sampleComp = (await compPack.getDocuments()).find(c => !!c.system.substance) ?? (await compPack.getDocuments())[0];
  const sampleEnh = (await enhPack.getDocuments())[0];
  const sampleRec = allRecs[0];
  const createdItems = await bandit.createEmbeddedDocuments("Item", [
    { ...wpnWithRec.toObject(), _id: undefined, system: { ...wpnWithRec.toObject().system, reliability: { value: 1, max: Math.max(5, wpnWithRec.system.reliability?.max ?? 5) } } },
    { ...wpnWithRec.toObject(), _id: undefined },
    { name: "Татуировка Волка", type: "gear", system: { category: "tattoo", effect: "+1 к Запугиванию", tattoo: { applied: false, dc: 12, tier: "novice", tries: 0 } } },
    { ...whiteHoney.toObject(), _id: undefined },
    { ...sampleRec.toObject(), _id: undefined },
    { ...sampleComp.toObject(), _id: undefined },
    { ...sampleEnh.toObject(), _id: undefined }
  ]);
  const [brokenSword, spareSword, tatItem, honeyItem] = createdItems;
  await wolf.createEmbeddedDocuments("Item", [
    { ...wpnWithRec.toObject(), _id: undefined },
    { name: "Татуировка Волка", type: "gear", system: { category: "tattoo", tattoo: { applied: false, dc: 12 } } }
  ]);

  const sh = await open(bandit);
  sh.changeTab("gear", "primary"); await wait(500);
  ok(tabLabel(sh) === "Снаряжение", `вкладка гуманоида — «Снаряжение» (${tabLabel(sh)})`);
  const purse = sh.element.querySelector(".gear-tab .purse");
  ok(!!purse, "на вкладке — кошелёк");
  ok(!!purse?.querySelector('[data-action="moneyExchange"]'), "есть «Обмен»");
  ok(!purse?.querySelector('[data-action="openBank"]'), "банка у НИП нет (счета — только у персонажей)");
  ok(!!purse?.querySelector(".load .load-track"), "есть нагрузка");
  ok(typeof sh.options.actions.moneyExchange === "function", "действие обмена подключено к листу НИП");
  ok(!!sh.element.querySelector(`.gear-tab [data-item-id="${brokenSword.id}"] [data-action="repairItem"]`), "у оружия гуманоида есть кнопка починки");
  ok(!!sh.element.querySelector(`.gear-tab [data-item-id="${brokenSword.id}"] [data-action="disassembleItem"]`), "у оружия гуманоида есть кнопка разборки");
  ok(!!sh.element.querySelector(`.gear-tab [data-item-id="${tatItem.id}"] [data-action="applyTattoo"]`), "у татуировки гуманоида есть кнопка нанесения");
  const crownsInput = purse?.querySelector('input[name="system.money.crowns"]');
  ok(!!crownsInput, "поле крон в кошельке");
  if (crownsInput) {
    crownsInput.value = "150";
    crownsInput.dispatchEvent(new Event("change", { bubbles: true }));
    ok(await until(() => bandit.system.money.crowns === 150), `кроны сохраняются (${bandit.system.money.crowns})`);
  }

  stepName("реальные починка, разборка и татуировка на гуманоиде");
  const CRAFT = await import("/systems/vedmak/module/crafting/craft.mjs");
  const TAT = await import("/systems/vedmak/module/crafting/tattoo.mjs");
  window.__noAutoDialog = false;
  await surely(() => CRAFT.repair(bandit, brokenSword));
  ok(brokenSword.system.reliability.value === brokenSword.system.reliability.max,
    `починка восстановила надёжность оружия НИП (${brokenSword.system.reliability.value}/${brokenSword.system.reliability.max})`);
  const compsBefore = bandit.itemTypes.component.length;
  window.__noAutoDialog = true;
  const hDis = Hooks.once("renderDialogV2", app => setTimeout(() => app.element?.querySelector('[data-action="yes"]')?.click(), 80));
  await CRAFT.disassemble(bandit, spareSword);
  Hooks.off("renderDialogV2", hDis);
  window.__noAutoDialog = false;
  ok(!bandit.items.has(spareSword.id) && bandit.itemTypes.component.length > compsBefore,
    `разборка разобрала оружие НИП на компоненты (${compsBefore} → ${bandit.itemTypes.component.length})`);
  await surely(() => TAT.applyTattoo(bandit, tatItem));
  ok(tatItem.system.tattoo.applied === true && !!tatItem.system.tattoo.location,
    `татуировка нанесена на НИП без ошибки по репутации (${tatItem.system.tattoo.location})`);
  ok(await TAT.removeTattoo(bandit, tatItem) && !bandit.items.has(tatItem.id), "снятие/удаление татуировки с НИП работает без ошибки");
  window.__noAutoDialog = true;

  stepName("вкладка «Ремесло» у гуманоида");
  ok(!!navTab(sh, "craft"), "у гуманоида есть вкладка «Ремесло»");
  sh.changeTab("craft", "primary"); await wait(600);
  const craftTab = () => sh.element.querySelector(".craft-tab");
  ok(!!craftTab()?.querySelector(".bench"), "на «Ремесле» НИП отрисован верстак");
  ok(!!craftTab()?.querySelector('[data-action="implant"]'), "на верстаке НИП есть гнёзда вживления");
  ok(!!craftTab()?.querySelector(`.alch-card[data-item-id="${honeyItem.id}"]`), "алхимия видна на подвкладке «Алхимия»");
  // Раскрытие карточки по щелчку + ленивые подвкладки + поиск + Белый мёд без ошибки по toxicity
  const alchCard = craftTab()?.querySelector(`.alch-card[data-item-id="${honeyItem.id}"]`);
  alchCard?.click();
  ok(alchCard?.classList.contains("open"), "щелчок раскрывает карточку «Ремесла» у НИП");
  craftTab()?.querySelector('[data-group="craft"][data-tab="recipes"]')?.click(); await wait(500);
  ok(!!craftTab()?.querySelector(".recipes-pane .recipe-card"), "подвкладка «Чертежи и формулы» подгружается");
  craftTab()?.querySelector('[data-group="craft"][data-tab="components"]')?.click(); await wait(500);
  ok(!!craftTab()?.querySelector(".components-pane .gear-tile"), "подвкладка «Компоненты» подгружается");
  craftTab()?.querySelector('[data-group="craft"][data-tab="enhancements"]')?.click(); await wait(500);
  ok(!!craftTab()?.querySelector(".enh-pane .enh-card"), "подвкладка «Усиления» подгружается");
  const ALCH = await import("/systems/vedmak/module/crafting/alchemy.mjs");
  window.__noAutoDialog = false;
  await ALCH.useAlchemical(bandit, honeyItem);
  ok(true, "применение алхимии (Белый мёд) на НИП проходит без ошибки по toxicity");
  window.__noAutoDialog = true;

  stepName("приёмы гуманоида");
  sh.changeTab("combat", "primary"); await wait(500);
  const techLink = () => sh.element.querySelector('.combat-tab [data-group="combat"][data-tab="techniques"]');
  ok(!!techLink(), "на «Бою» — подвкладка «Приёмы»");
  const pack = game.packs.get("vedmak.techniques");
  const tech = (await pack.getDocuments())[0];
  ok(!!tech, `в компендиуме есть приём (${tech?.name})`);
  await sh._onDropItem(new DragEvent("drop"), tech); await wait(800);
  ok(bandit.itemTypes.technique?.length === 1, `приём перенесён на НИП (${bandit.itemTypes.technique?.length ?? 0})`);
  sh.changeTab("combat", "primary"); await wait(300);
  techLink()?.click(); await wait(600);
  ok(!!sh.element.querySelector(`.combat-tab .tab.pane[data-tab="techniques"] .ct-card[data-item-id="${bandit.itemTypes.technique?.[0]?.id}"]`),
    "приём виден карточкой на подвкладке");

  stepName("вес монет");
  const coinsOn = game.settings.get("vedmak", "coinWeight");
  await game.settings.set("vedmak", "coinWeight", true);
  bandit.reset();
  const carriedWith = bandit.system.derived.carried;
  await game.settings.set("vedmak", "coinWeight", coinsOn);
  bandit.reset();
  ok(carriedWith > 0, `с настройкой «Вес монет» монеты НИП входят в нагрузку (${carriedWith} кг)`);

  stepName("гуманоид по таблице частей тела");
  const gh = await open(ghoulish);
  gh.changeTab("gear", "primary"); await wait(500);
  ok(!!gh.element.querySelector(".gear-tab .purse") && tabLabel(gh) === "Снаряжение" && !!navTab(gh, "craft"),
    "класс «Вампиры» с таблицей «Гуманоид» — есть кошелёк, «Снаряжение» и «Ремесло»");

  stepName("чудовище без кошелька, ремесла и починки");
  const ws = await open(wolf);
  ws.changeTab("gear", "primary"); await wait(500);
  ok(tabLabel(ws) === "Атаки", `у чудовища вкладка — «Атаки» (${tabLabel(ws)})`);
  ok(!navTab(ws, "craft"), "у чудовища нет вкладки «Ремесло»");
  ok(!ws.element.querySelector(".gear-tab .purse"), "у чудовища кошелька нет");
  ok(!ws.element.querySelector('.gear-tab [data-action="repairItem"]')
    && !ws.element.querySelector('.gear-tab [data-action="disassembleItem"]')
    && !ws.element.querySelector('.gear-tab [data-action="applyTattoo"]'),
    "у чудовища нет кнопок починки, разборки и татуировок");
  ws.changeTab("combat", "primary"); await wait(500);
  ok(!ws.element.querySelector('.combat-tab [data-group="combat"][data-tab="techniques"]'), "у чудовища нет подвкладки «Приёмы»");

  stepName("смена класса на ходу");
  await wolf.update({ "system.monsterClass": "humanoid" }); await wait(700);
  ws.changeTab("craft", "primary"); await wait(600);
  ok(!!navTab(ws, "craft") && !!ws.element.querySelector(".craft-tab .bench"), "волк стал гуманоидом — открылась вкладка «Ремесло»");
  await wolf.update({ "system.monsterClass": "beast" }); await wait(700);
  ok(!navTab(ws, "craft") && ws.tabGroups.primary === "stats", "снова чудовище — «Ремесло» скрыто, активная вкладка вернулась на «Параметры»");

  stepName("лист персонажа");
  const hero = await Actor.create({ name: "Прогон: герой с кошельком", type: "character", folder: folder.id });
  const hs = await open(hero);
  hs.changeTab("gear", "primary"); await wait(500);
  const hp = hs.element.querySelector(".gear-tab .purse");
  ok(!!hp && !!hp.querySelector('[data-action="moneyExchange"]'), "у персонажа кошелёк и «Обмен» на месте");
  ok(typeof hs.options.actions.moneyExchange === "function" && typeof hs.options.actions.craftRecipe === "function"
    && typeof hs.options.actions.repairItem === "function" && typeof hs.options.actions.applyTattoo === "function",
    "обмен, ремесло, починка и татуировки у персонажа подключены (из общей основы листа)");
  hs.changeTab("craft", "primary"); await wait(500);
  ok(!!hs.element.querySelector(".craft-tab .bench"), "у персонажа вкладка «Ремесло» работает как раньше");
} finally {
  window.__noAutoDialog = false;
  for (const s of sheets) await s.close().catch(() => {});
  await game.settings.set("vedmak", "combatTechniques", ct0);
}
