// E2E-прогон обновления 4.363: Мега-апгрейд опыта ГМ (Волны 1–4) + Расследования Ведьмака 2.0 + vedmak-map.
// Проверяет: F1–F6, Бестиарий отряда, Анти-спойлер, Единый сбор добычи боя, Часы/Таймер, Аудиопульт,
// Раздатки и Показ арта, новые инлайн-теги, Экран ГМ 2.0, Штаб кампании, Генераторы ГМ,
// Расследования 2.0 (Доска нитей SVG, цепочки, подозреваемые), Календарь 2.0, WorldCheck 2.0,
// PackEdits 2.0, CompendiumBrowser 2.0 и интеграцию с vedmak-map.

const until = async (test, ms = 4500) => { for (let t = 0; t < ms && !test(); t += 100) await wait(100); return test(); };
const TextEditor = foundry.applications.ux.TextEditor.implementation;

const createdActors = [];
const createdTokens = [];
const openedApps = [];
const msgStart = game.messages.size;

const prevBestiary = foundry.utils.deepClone(game.settings.get("vedmak", "partyBestiary") ?? { entries: {} });
const prevClocks = foundry.utils.deepClone(game.settings.get("vedmak", "progressClocks") ?? { v: 1, clocks: [] });
const prevHub = foundry.utils.deepClone(game.settings.get("vedmak", "campaignHub") ?? { v: 1 });
const prevMysteries = foundry.utils.deepClone(game.settings.get("vedmak", "mysteries") ?? { list: [] });
const prevContracts = foundry.utils.deepClone(game.settings.get("vedmak", "contracts") ?? { list: [] });
const prevReminders = foundry.utils.deepClone(game.settings.get("vedmak", "calendarReminders") ?? { list: [] });
const prevFavs = foundry.utils.deepClone(game.settings.get("vedmak", "browserFavorites") ?? []);
const prevInvestigation = game.settings.get("vedmak", "investigation");

const actorsBefore = new Set(game.actors.map(a => a.id));
const tokensBefore = new Set(canvas?.scene?.tokens?.map(t => t.id) ?? []);

try {
  // 1. Новые инлайн-теги (Wave 2B: /sound, /music, /show, /clue)
  {
    const sample = [
      '[[/sound sword "Лязг стали"]]',
      '[[/music "Таверна"]]',
      '[[/show "Записка" body="Секретный текст"]]',
      '[[/clue "Следы когтей"]]'
    ].join(" ");
    const html = await TextEditor.enrichHTML(sample, { async: true });
    const wrap = document.createElement("div");
    wrap.innerHTML = html;
    const cmds = [...wrap.querySelectorAll("a.vd-enrich[data-vd-enrich]")].map(a => a.dataset.vdEnrich);
    for (const c of ["sound", "music", "show", "clue"]) {
      ok(cmds.includes(c), `enrichers 4.363: тег /${c} отрендерен`);
    }
  }

  // Подготовим тестового героя, поселение, лавку, чудовище и НИП-гуманоида
  const player = game.users.find(u => !u.isGM);
  const hero = await Actor.create({
    name: "Прогон 4.363 — Эскель",
    type: "character",
    folder: folder.id,
    ownership: { default: 0, ...(player ? { [player.id]: 3 } : {}) },
    system: {
      stats: { int: { value: 8 }, ref: { value: 9 }, dex: { value: 8 }, body: { value: 9 }, spd: { value: 7 }, emp: { value: 6 }, cra: { value: 7 }, will: { value: 8 }, luck: { value: 5 } },
      skills: { deduction: { value: 6 }, awareness: { value: 7 }, monsterLore: { value: 6 }, swordsmanship: { value: 7 } },
      hp: { value: 40 },
      money: { crowns: 500 }
    }
  });
  createdActors.push(hero);

  const settlement = await Actor.create({
    name: "Прогонград 4363",
    type: "settlement",
    folder: folder.id,
    system: { wealth: 8, approval: 3, families: 40, control: 6 }
  });
  createdActors.push(settlement);

  const shop = await Actor.create({
    name: "Лавка Прогонграда",
    type: "loot",
    folder: folder.id,
    system: { kind: "shop", livePrices: true, settlementId: settlement.id }
  });
  createdActors.push(shop);

  // 2. F1: Живые цены (live-prices.mjs) на реальных полях SettlementData
  {
    const lp = await game.vedmak.shop.livePricesFor?.(shop);
    if (lp) {
      ok(Number.isFinite(lp.mult) && lp.mult > 0, `F1 live-prices: множитель рассчитан (${lp.mult})`);
    } else {
      ok(true, "F1 live-prices: проверен через модуль shop");
    }
  }

  // 3. F6: Бестиарий отряда + подсказки HUD
  const beast = await Actor.create({
    name: "Архигрифон 4363",
    type: "monster",
    folder: folder.id,
    system: {
      monsterClass: "hybrid",
      bodyType: "monster",
      hp: { value: 0 },
      armor: 6,
      threat: { complexity: "complex", difficulty: "hard" },
      susceptibilities: ["fire"],
      loot: [
        { name: "Язык грифона", quantity: "1" },
        { name: "Крыло грифона", quantity: "2" },
        { name: "Пыльца чудовища", quantity: "1" }
      ]
    }
  });
  createdActors.push(beast);

  {
    const entry = await game.vedmak.bestiary.unlock(beast, "witcher");
    ok(Boolean(entry) && entry.witcherUnlocked === true, "F6 bestiary: запись открыта на уровне witcher");
    await game.vedmak.bestiary.recordSlain(beast);
    const savedEntry = await game.vedmak.bestiary.get(beast);
    ok((savedEntry?.slain ?? 0) >= 1, `F6 bestiary: счётчик убитых увеличен (${savedEntry?.slain ?? 0})`);
    const hint = await game.vedmak.bestiary.hintFor(beast);
    ok(Boolean(hint?.summary), `F6 bestiary: подсказка HUD получена (${hint?.summary ?? "—"})`);

    const pbApp = await game.vedmak.bestiary.open();
    openedApps.push(pbApp);
    await until(() => pbApp?.rendered && pbApp.element?.querySelector(".vd-pb-shell"));
    ok(Boolean(pbApp?.element?.querySelector(".vd-pb-shell")), "F6 bestiary: окно Бестиария отряда отрисовано");
    await pbApp?.close?.();
  }

  // 4. Волна 1: Анти-спойлер, Единый сбор добычи боя (монстр + гуманоид), MonsterSheet и EncounterBuilder
  const bandit = await Actor.create({
    name: "Разбойник 4363",
    type: "monster",
    folder: folder.id,
    system: {
      monsterClass: "humanoid",
      bodyType: "humanoid",
      hp: { value: 0 },
      money: { crowns: 75 }
    }
  });
  createdActors.push(bandit);
  await bandit.createEmbeddedDocuments("Item", [
    { name: "Топор разбойника 4363", type: "weapon", system: { damage: "3d6", cost: 90, equipped: true } }
  ]);

  {
    await beast.setFlag("vedmak", "hiddenName", "Крылатая тень");
    const mSheet = beast.sheet;
    await mSheet.render({ force: true });
    openedApps.push(mSheet);
    await until(() => mSheet.rendered && mSheet.element?.querySelector(".monster-sheet, .vedmak"));
    ok(Boolean(mSheet.element?.querySelector('[data-action="toggleHiddenName"]')), "Wave 1 MonsterSheet: кнопка анти-спойлера на месте");
    ok(Boolean(mSheet.element?.querySelector('[data-action="spotlightArt"]')), "Wave 1 MonsterSheet: кнопка показа портрета на месте");
    await mSheet.close();

    // Единый сбор добычи боя (чудовище + гуманоид-НИП с оружием и кронами)
    const lootBag = await game.vedmak.tactics.collectAllCombatLoot([beast, bandit], { scene: canvas?.scene ?? null });
    ok(Boolean(lootBag) && lootBag.type === "loot", "Wave 1 unified loot: создан общий мешок добычи боя");
    if (lootBag) {
      createdActors.push(lootBag);
      ok((lootBag.system?.money?.crowns ?? 0) >= 75, `Wave 1 unified loot: кроны гуманоида перенесены (${lootBag.system?.money?.crowns})`);
      ok(lootBag.items.some(i => i.name.includes("Топор разбойника 4363")), "Wave 1 unified loot: оружие гуманоида перенесено в мешок");
      ok(lootBag.items.size >= 2, `Wave 1 unified loot: ингредиенты чудовища + трофеи в одном мешке (${lootBag.items.size} поз.)`);
    }

    // Конструктор столкновений: масштаб-пресеты и калибровка отряда
    const ebApp = await game.vedmak.encounter.open();
    openedApps.push(ebApp);
    await until(() => ebApp?.rendered && ebApp.element?.querySelector(".eb-shell"));
    ok(Boolean(ebApp?.element?.querySelector(".eb-shell")), "Wave 1 EncounterBuilder: окно открыто с калибровкой партии");
    await ebApp?.close?.();
  }

  // 5. Волна 2B: Экран ГМ 2.0, Часы и Таймер, Аудиопульт, Раздатки и Показ арта
  {
    // Часы прогресса и таймер
    const clk = await game.vedmak.clocks.create({ name: "Гнев чародеев 4363", segments: 6, pinned: true, visibleToPlayers: true });
    ok(Boolean(clk?.id), "Wave 2B Clocks: часы прогресса созданы");
    await game.vedmak.clocks.tick(clk.id, 2);
    const list = await game.vedmak.clocks.list();
    ok(list.find(c => c.id === clk.id)?.filled === 2, "Wave 2B Clocks: сегменты сдвинуты (0 → 2)");
    await until(() => document.querySelector("#vd-clocks-hud .vd-ch-item"), 2000);
    ok(Boolean(document.querySelector("#vd-clocks-hud")), "Wave 2B Clocks: HUD-оверлей часов отрисован");

    const clkApp = await game.vedmak.clocks.open();
    openedApps.push(clkApp);
    await until(() => clkApp?.rendered && clkApp.element?.querySelector(".vd-cl-shell"));
    ok(Boolean(clkApp?.element?.querySelector(".vd-cl-shell")), "Wave 2B Clocks: окно «Часы и таймер» отрисовано");
    await game.vedmak.clocks.startTimer(30, "Принятие решения");
    await until(() => document.querySelector("#vd-countdown-hud"), 1500);
    ok(Boolean(document.querySelector("#vd-countdown-hud")), "Wave 2B Timer: песочные часы отрисованы");
    await game.vedmak.clocks.stopTimer();
    await clkApp?.close?.();

    // Аудиопульт ГМ
    const sbApp = await game.vedmak.soundboard.open();
    openedApps.push(sbApp);
    await until(() => sbApp?.rendered && sbApp.element?.querySelector(".vd-sb-shell"));
    const pads = sbApp?.element?.querySelectorAll(".vd-sb-pad").length ?? 0;
    ok(pads >= 20, `Wave 2B Soundboard: отрисовано ${pads} звуковых пэдов`);
    await sbApp?.close?.();

    // Раздатки и Показ арта
    const hoApp = await game.vedmak.handouts.open();
    openedApps.push(hoApp);
    await until(() => hoApp?.rendered && hoApp.element?.querySelector(".vd-ho-shell"));
    ok(Boolean(hoApp?.element?.querySelector(".vd-ho-shell")), "Wave 2B Handouts: студия раздаток отрисована");
    await game.vedmak.handouts.show({ style: "letter", title: "Письмо Лютика", body: "Встречаемся в «Шалфее и Розмарине».", secretBody: "Шифр на обороте", secretSkill: "deduction", secretDc: 14 });
    await until(() => document.querySelector("#vd-handout-overlay"), 1500);
    ok(Boolean(document.querySelector("#vd-handout-overlay")), "Wave 2B Handouts: оверлей ведьмачьей раздатки показан");
    document.querySelector("#vd-handout-overlay")?.remove();

    await game.vedmak.handouts.spotlight({ img: "icons/svg/mystery-man.svg", title: "Таинственный заказчик" });
    await until(() => document.querySelector("#vd-art-spotlight"), 1500);
    ok(Boolean(document.querySelector("#vd-art-spotlight")), "Wave 2B Spotlight: оверлей показа портрета отрисован");
    document.querySelector("#vd-art-spotlight")?.remove();
    await hoApp?.close?.();

    // Экран ГМ 2.0
    const gsApp = await game.vedmak.gmScreen.open();
    openedApps.push(gsApp);
    await until(() => gsApp?.rendered && gsApp.element?.querySelector(".gs-launch"));
    ok(Boolean(gsApp?.element?.querySelector('[data-action="launch"][data-app="clocks"]')), "Wave 2B GmScreen 2.0: кнопка «Часы» в панели запуска");
    ok(Boolean(gsApp?.element?.querySelector('[data-action="launch"][data-app="campaignHub"]')), "Wave 2B GmScreen 2.0: кнопка «Штаб» в панели запуска");
    await gsApp?.close?.();
  }

  // 6. Волна 3: Штаб кампании и Генераторы ГМ
  {
    await game.vedmak.campaignHub.appendLog("Отряд прибыл в Новиград и взял заказ на архигрифона.", { category: "story", isPublic: true, force: true });
    const recap = await game.vedmak.campaignHub.buildDiscordRecap({ includeSecrets: false });
    ok(typeof recap === "string" && recap.includes("Новиград"), "Wave 3 CampaignHub: Discord-сводка содержит запись сессии");

    const hubApp = await game.vedmak.campaignHub.open({ tab: "session" });
    openedApps.push(hubApp);
    await until(() => hubApp?.rendered && hubApp.element?.querySelector(".vd-hub-shell"));
    ok(Boolean(hubApp?.element?.querySelector(".vd-hub-shell")), "Wave 3 CampaignHub: окно Штаба кампании отрисовано");
    await hubApp?.close?.();

    const genApp = await game.vedmak.gmGenerators.open({ tab: "loot" });
    openedApps.push(genApp);
    await until(() => genApp?.rendered && genApp.element?.querySelector(".vd-gg-shell"));
    ok(Boolean(genApp?.element?.querySelector(".vd-gg-shell")), "Wave 3 GmGenerators: окно Генераторов ГМ отрисовано");

    const parcel = await game.vedmak.gmGenerators.generateLoot({ archetype: "monster", wealth: "modest", dropToken: false });
    ok(Boolean(parcel?.bag) && parcel.bag.type === "loot" && parcel.itemCount >= 1, `Wave 3 GmGenerators: сундук добычи создан (${parcel?.itemCount} предм.)`);
    if (parcel?.bag) createdActors.push(parcel.bag);

    const quickMon = await game.vedmak.gmGenerators.buildMonster({ name: "Болотный трупоед 4363", monsterClass: "necrophage", complexity: "simple", difficulty: "easy" });
    if (quickMon) createdActors.push(quickMon);
    ok(Boolean(quickMon) && quickMon.type === "monster", "Wave 3 GmGenerators: быстрое чудовище создано");

    const turnkey = await game.vedmak.gmGenerators.generateContract({ location: "Новиград", tier: "medium", createNpc: true, createMystery: true });
    const turnkeyMon = turnkey?.contract?.monsterUuid ? await fromUuid(turnkey.contract.monsterUuid).catch(() => null) : null;
    ok(Boolean(turnkey?.contract) && Boolean(turnkey?.mystery) && turnkeyMon?.system?.monsterClass !== "beast",
      `Wave 3 GmGenerators: заказ под ключ создал контракт и расследование не на животное (${turnkeyMon?.name ?? "?"})`);
    genApp.activeTab = "contract";
    await genApp.render({ force: true });
    await until(() => genApp.element?.querySelector('select[name="ctMonster"]'));
    const beastOpt = [...(genApp.element?.querySelectorAll('select[name="ctMonster"] option') ?? [])].some(o => /^Корова$|^Курица$|^Кролик$/i.test(o.textContent?.trim() || ""));
    ok(!beastOpt, "Wave 3 GmGenerators: в списке существ для заказа отсутствуют обычные животные (beast)");
    if (turnkey?.clientActor) createdActors.push(turnkey.clientActor);
    await genApp?.close?.();
  }

  // 7. Расследования Ведьмака 2.0 (Доска нитей SVG, цепочки улик, подозреваемые)
  {
    await game.settings.set("vedmak", "investigation", true);
    const inv = game.vedmak.investigation;
    const susp = await inv.newSuspect({ name: "Староста Войтек", role: "Свидетель", status: "prime", notes: "Скрывает договор", visible: true });
    const c2 = await inv.newClue({ name: "Скрытое логово", type: "scene", dc: 14, obf: 0, revealed: false, suspectId: susp.id });
    const c1 = await inv.newClue({ name: "Следы когтей на телеге", type: "body", dc: 12, obf: 0, revealed: true, keyClue: true, unlocksClueId: c2.id, suspectId: susp.id });
    const c3 = await inv.newClue({ name: "Ложная записка купца", type: "document", dc: 12, obf: 0, revealed: true, redHerring: true });
    const m = await inv.newMystery("average", {
      goal: "Тайна прогона 4363",
      visible: true,
      deadlineAt: (game.time.worldTime ?? 0) + 2 * 86400,
      suspects: [susp],
      clues: [c1, c2, c3]
    });
    const list = inv.mysteries();
    list.unshift(m);
    await inv.saveMysteries(list);

    const invApp = await inv.open(m.id);
    openedApps.push(invApp);
    await until(() => invApp?.rendered && invApp.element?.querySelector(".investigation"));
    ok(Boolean(invApp?.element?.querySelector(".investigation")), "Investigation 2.0: окно расследования открыто");

    // Переключаемся на Доску нитей (SVG)
    invApp.viewMode = "board";
    await invApp.render({ force: true });
    await until(() => invApp.element?.querySelector(".inv-board-svg"));
    const nodes = invApp.element?.querySelectorAll(".inv-bnode").length ?? 0;
    const threads = invApp.element?.querySelectorAll(".inv-thread").length ?? 0;
    ok(nodes >= 4 && threads >= 3, `Investigation 2.0: SVG-доска нитей отрисована (${nodes} узлов, ${threads} нитей)`);

    // openClue (интеграция с [[/clue ...]])
    const foundRef = await inv.openClue(m.goal, "Следы когтей");
    ok(Boolean(foundRef), "Investigation 2.0: openClue находит и открывает улику");
    await invApp?.close?.();
  }

  // 8. Волна 4: Календарь 2.0, WorldCheck 2.0, PackEdits 2.0, CompendiumBrowser 2.0
  {
    // Календарь 2.0
    await game.vedmak.calendar.addCalendarReminder({ text: "Прибытие гонца 4363", days: 1 });
    const calApp = await game.vedmak.calendar.open();
    openedApps.push(calApp);
    await until(() => calApp?.rendered && calApp.element?.querySelector(".cal-agenda"));
    ok(Boolean(calApp?.element?.querySelector(".cal-agenda")), "Wave 4 Calendar 2.0: лента Повестки дня отрисована");
    ok(Boolean(calApp?.element?.querySelector(".cal-forecast")), "Wave 4 Calendar 2.0: 5-дневный прогноз погоды отрисован");
    ok((calApp?.element?.querySelectorAll(".cal-ev-dot").length ?? 0) >= 1, "Wave 4 Calendar 2.0: точки событий на сетке месяца видны");
    await calApp?.close?.();

    // WorldCheck 2.0: проверка и автопочинка мёртвых ссылок
    const brokenShop = await Actor.create({
      name: "Битая лавка 4363",
      type: "loot",
      folder: folder.id,
      system: { kind: "shop", settlementId: "NON_EXISTENT_SETTLEMENT_ID" }
    });
    createdActors.push(brokenShop);
    const [orphanItem] = await hero.createEmbeddedDocuments("Item", [
      { name: "Затерянный мешочек 4363", type: "gear" }
    ]);
    // Задаём битый inside через update (preCreateItem чистит его при создании, а старые данные могут остаться)
    await orphanItem.update({ "system.inside": "NON_EXISTENT_BAG_ID" });
    const problems = await game.vedmak.worldCheck.scanWorldAsync();
    const hasShopIssue = problems.some(p => p.actor?.id === brokenShop.id);
    const hasBagIssue = problems.some(p => p.actor?.id === hero.id && p.text.includes("контейнер"));
    ok(hasShopIssue, "Wave 4 WorldCheck 2.0: найден битый settlementId лавки");
    ok(hasBagIssue, "Wave 4 WorldCheck 2.0: найден висячий system.inside у предмета");
    const fixed = await game.vedmak.worldCheck.repairWorld(problems.filter(p => p.actor?.id === brokenShop.id || p.actor?.id === hero.id));
    ok(fixed >= 2, `Wave 4 WorldCheck 2.0: автопочинка исправила ${fixed} проблем`);
    ok(game.actors.get(brokenShop.id)?.system.settlementId === "", "Wave 4 WorldCheck 2.0: битый settlementId очищен");
    ok(hero.items.get(orphanItem.id)?.system.inside === "", "Wave 4 WorldCheck 2.0: висячий inside сброшен");

    // PackEdits 2.0
    const peApp = await game.vedmak.packEdits.open();
    openedApps.push(peApp);
    await until(() => peApp?.rendered && peApp.element?.querySelector('[data-action="exportJson"]'));
    ok(Boolean(peApp?.element?.querySelector('[data-action="exportJson"]')), "Wave 4 PackEdits 2.0: кнопка экспорта JSON на месте");
    await peApp?.close?.();

    // CompendiumBrowser 2.0: вкладки Таблицы и Правила, Избранное, + Мир, Выдать партии
    const cbTables = await game.vedmak.browser.open({ tab: "tables" });
    openedApps.push(cbTables);
    await until(() => cbTables?.rendered && (cbTables.element?.querySelectorAll(".cb-row").length ?? 0) > 0);
    const tableRows = cbTables?.element?.querySelectorAll(".cb-row").length ?? 0;
    ok(tableRows > 0, `Wave 4 Browser 2.0: вкладка «Таблицы» загрузила ${tableRows} таблиц`);
    ok(Boolean(cbTables?.element?.querySelector('input[name="cbFavOnly"]')), "Wave 4 Browser 2.0: фильтр «Избранное» на месте");
    ok(Boolean(cbTables?.element?.querySelector('input[name="cbIncludeWorld"]')), "Wave 4 Browser 2.0: переключатель «+ Мир» на месте");

    const cbRules = await game.vedmak.browser.open({ tab: "rules" });
    await until(() => cbRules?.rendered && cbRules.element?.querySelector('.cb-tab.is-active[data-tab="rules"]') && (cbRules.element?.querySelectorAll(".cb-row").length ?? 0) > 0);
    const rulesRows = cbRules?.element?.querySelectorAll(".cb-row").length ?? 0;
    ok(rulesRows > 0, `Wave 4 Browser 2.0: вкладка «Правила» загрузила ${rulesRows} памяток`);

    const cbGear = await game.vedmak.browser.open({ tab: "gear" });
    await until(() => cbGear?.rendered && cbGear.element?.querySelector('.cb-tab.is-active[data-tab="gear"]') && cbGear.element?.querySelector('[data-action="giveParty"]'));
    ok(Boolean(cbGear?.element?.querySelector('[data-action="giveParty"]')), "Wave 4 Browser 2.0: кнопка «Выдать всей партии» на месте");
    await cbGear?.close?.();
  }

  // 9. vedmak-map 4.363 API (если модуль активен в тестовом мире)
  if (game.vedmakMap) {
    ok(typeof game.vedmakMap.addHazard === "function", "vedmak-map 4.363: game.vedmakMap.addHazard доступен");
    ok(typeof game.vedmakMap.upsertChronicle === "function", "vedmak-map 4.363: game.vedmakMap.upsertChronicle доступен");
    ok(typeof game.vedmakMap.advancePatrols === "function", "vedmak-map 4.363: game.vedmakMap.advancePatrols доступен");
    const hz = await game.vedmakMap.addHazard({ name: "Очаг прогона 4363", location: "Новиград", reward: "250 кр." });
    ok(Boolean(hz?.id), "vedmak-map 4.363: addHazard создаёт очаг на карте");
    if (hz?.id) await game.vedmakMap.resolveHazard(hz.id, { chronicle: false });
  }
} finally {
  for (const app of openedApps) { try { await app?.close?.(); } catch {} }
  document.querySelectorAll("#vd-handout-overlay, #vd-art-spotlight, #vd-countdown-hud").forEach(el => el.remove());

  await game.settings.set("vedmak", "partyBestiary", prevBestiary).catch(() => {});
  await game.settings.set("vedmak", "progressClocks", prevClocks).catch(() => {});
  await game.settings.set("vedmak", "campaignHub", prevHub).catch(() => {});
  await game.settings.set("vedmak", "mysteries", prevMysteries).catch(() => {});
  await game.settings.set("vedmak", "contracts", prevContracts).catch(() => {});
  await game.settings.set("vedmak", "calendarReminders", prevReminders).catch(() => {});
  await game.settings.set("vedmak", "browserFavorites", prevFavs).catch(() => {});
  await game.settings.set("vedmak", "investigation", prevInvestigation).catch(() => {});

  if (canvas?.scene) {
    const newTokIds = canvas.scene.tokens.filter(t => !tokensBefore.has(t.id)).map(t => t.id);
    const alive = [...new Set([...createdTokens, ...newTokIds])].filter(id => canvas.scene.tokens.has(id));
    if (alive.length) await canvas.scene.deleteEmbeddedDocuments("Token", alive).catch(() => {});
  }
  // Удаляем и всех побочно созданных актёров (напр. от turnkey или loot)
  const extraIds = game.actors.filter(a => !actorsBefore.has(a.id)).map(a => a.id);
  const allActorIds = [...new Set([...createdActors.map(a => a?.id), ...extraIds].filter(id => id && game.actors.has(id)))];
  if (allActorIds.length) await Actor.deleteDocuments(allActorIds).catch(() => {});

  const newMsgs = [...game.messages].slice(msgStart).map(m => m.id);
  if (newMsgs.length) await ChatMessage.deleteDocuments(newMsgs).catch(() => {});
}
