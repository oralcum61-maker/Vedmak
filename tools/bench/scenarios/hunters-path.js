// Глубокая проверка:
//  1) Сквозная переключаемость ON → OFF → ON всех 4 хоумрулов без F5 (веса, броня, формулы, токены, UI, выпадающие списки);
//  2) Автовыдача производных формул противоядий (DERIVED_ANTIVENOM_BY_POISON) и бейдж «Трансм. СЛ 18»;
//  3) Полный цикл 4-го хоумрула «Путь охотника» (huntersPath): компендиумы, общая «Кровь», 3 фазы охоты/рыбалки,
//     «Чудовищный поворот» 1d10 со ссылками бестиария, «Звериный мускус» (+3), «Прикормка» (−3 СЛ),
//     таблица добычи 1d10 + кнопка чата data-vedmak="huntClaimLoot", автоматический «Запах крови» (−2 Скрытность).

const origSettings = {
  combatTechniques: game.settings.get("vedmak", "combatTechniques"),
  combatTechniquesOpts: foundry.utils.deepClone(game.settings.get("vedmak", "combatTechniquesOpts")),
  critTailsWings: game.settings.get("vedmak", "critTailsWings"),
  performanceEnhancing: game.settings.get("vedmak", "performanceEnhancing"),
  peSplitTrollDecoction: game.settings.get("vedmak", "peSplitTrollDecoction"),
  huntersPath: game.settings.get("vedmak", "huntersPath"),
  huntersPathOpts: foundry.utils.deepClone(game.settings.get("vedmak", "huntersPathOpts"))
};

const { CompendiumBrowser } = game.vedmak.browser;
const { HuntingApp, rollTrackingPhase, rollEngagementPhase, rollHarvestPhase, claimHuntLoot } = game.vedmak.hunting;

const getPackDoc = async (packId, name) => {
  const pack = game.packs.get(packId);
  const hit = (await pack.getIndex()).find(e => e.name === name);
  return hit ? (await pack.getDocument(hit._id)).toObject() : null;
};

let hunter = null;
let monster = null;
let unlinkedTok = null;

try {
  // Сбрасываем все 4 хоумрула в OFF (чистый RAW)
  await game.settings.set("vedmak", "combatTechniques", false);
  await game.settings.set("vedmak", "critTailsWings", false);
  await game.settings.set("vedmak", "performanceEnhancing", false);
  await game.settings.set("vedmak", "huntersPath", false);
  await wait(250);

  /* ======================================================================== */
  /*  1. Настройки: 11 хоумрулов, метки «Хоумрул», сворачивание под-опций PE  */
  /* ======================================================================== */
  stepName("1. Окно настроек: хоумрулы и сворачивание PE");
  const settingsApp = await game.vedmak.openSettings();
  await wait(240);
  const sysTab = document.querySelector("#settings-config section[data-category='system']");
  const hbRows = [...(sysTab?.querySelectorAll(".form-group.is-homebrew-master") ?? [])];
  ok(hbRows.length === 11, `Все 11 хоумрулов отмечены как is-homebrew-master (${hbRows.length})`);
  const hbTags = [...(sysTab?.querySelectorAll(".vd-hb-tag") ?? [])];
  ok(hbTags.length === 11, `На всех 11 хоумрулах стоит бейдж «Хоумрул» (${hbTags.length})`);
  const dupWord = hbRows.some(r => /\(хоумрул\)/i.test(r.querySelector("label")?.textContent ?? ""));
  ok(!dupWord, "В заголовках хоумрулов нет дубля «(хоумрул)» рядом с бейджем");

  // С 4.310 доп. опции хоумрула — в его окне «Настроить», а не в форме окна настроек
  const peSpot = sysTab?.querySelector(".vd-hb-card[data-hb='performanceEnhancing']");
  ok(!!peSpot?.querySelector("button[data-hb-open='performanceEnhancing']"), "У «Расширенной алхимии» карточка с кнопкой «Настроить»");
  ok(!sysTab?.querySelector("[name='vedmak.peAlcohestism']"), "Доп. опции «Расширенной алхимии» не в форме окна настроек");
  const hpCard = sysTab?.querySelector(".vd-hb-card[data-hb='huntersPath']");
  ok(!!hpCard && !sysTab.querySelector("button[data-key='vedmak.huntersPathMenu']") && /Вылазка по умолчанию/.test(hpCard.textContent),
    `«Путь охотника»: меню сложностей ушло в окно хоумрула, на карточке — вылазка по умолчанию (${hpCard?.querySelector(".vd-hb-sum")?.textContent})`);
  await settingsApp.close({ animate: false });
  const peWin = await game.vedmak.homebrews.open("performanceEnhancing");
  await wait(240);
  ok(!!peWin?.element?.querySelector("[name='opt.peAlcohestism']") && peWin.element.querySelectorAll("[name^='opt.']").length === 4,
    "Окно «Расширенной алхимии» показывает её 4 доп. опции");
  await peWin?.close({ animate: false });

  /* ======================================================================== */
  /*  2. Переключаемость ON → OFF без F5: WeaponData, ArmorData, RecipeData   */
  /* ======================================================================== */
  stepName("2. Переключаемость ON → OFF без F5 (предметы и токены)");

  const witcherRace = await getPackDoc("vedmak.races", "Ведьмак");
  const witcherProf = await getPackDoc("vedmak.professions", "Ведьмак");
  const longswordDoc = await getPackDoc("vedmak.weapons", "Рыцарский меч");
  const wolfArmorDoc = await getPackDoc("vedmak.armor", "Броня школы Волка")
    ?? await getPackDoc("vedmak.armor", "Броня Школы Волка")
    ?? (await (async () => {
      const p = game.packs.get("vedmak.armor");
      const idx = await p.getIndex();
      const hit = idx.find(e => /волк/i.test(e.name) && /брон|доспех/i.test(e.name) && !/наруч|понож|перчат|штаны|куртка|верх|низ/i.test(e.name));
      return hit ? (await p.getDocument(hit._id)).toObject() : null;
    })());
  const trollFormulaDoc = await getPackDoc("vedmak.recipes", "Формула: Отвар из тролля");
  const trollDecoctionDoc = await getPackDoc("vedmak.alchemy", "Отвар из тролля");
  const rawMeatDoc = await getPackDoc("vedmak.gear", "Сырое мясо");

  ok(!!longswordDoc && !!trollFormulaDoc && !!trollDecoctionDoc && !!rawMeatDoc,
    "Загружены эталонные предметы из компендиумов (меч, формула/отвар тролля, сырое мясо)");

  // Зададим профессии Трансмутацию = 3 для проверки бейджа «Трансм. СЛ 18»
  if (witcherProf?.system?.branches) {
    for (const br of witcherProf.system.branches) {
      for (const ab of br.abilities ?? []) {
        if (/трансмутац/i.test(ab.name)) ab.value = 3;
      }
    }
  }

  hunter = await Actor.create({
    name: "Геральт Охотник (тест 4.19)",
    type: "character",
    folder: folder.id,
    system: {
      details: { school: "wolf" },
      stats: {
        int: { base: 7 }, ref: { base: 8 }, dex: { base: 8 },
        body: { base: 8 }, spd: { base: 7 }, emp: { base: 5 },
        cra: { base: 6 }, will: { base: 7 }, luck: { base: 5 }
      },
      skills: {
        wilderness: { value: 6 }, awareness: { value: 5 },
        archery: { value: 6 }, crossbow: { value: 5 },
        physique: { value: 6 }, athletics: { value: 5 },
        firstAid: { value: 6 }, crafting: { value: 5 },
        stealth: { value: 5 }, alchemy: { value: 6 }
      }
    }
  });

  const seedItems = [witcherRace, witcherProf, longswordDoc, trollFormulaDoc, trollDecoctionDoc, rawMeatDoc]
    .filter(Boolean).map(d => { const c = foundry.utils.deepClone(d); delete c._id; return c; });
  if (wolfArmorDoc) { const c = foundry.utils.deepClone(wolfArmorDoc); delete c._id; seedItems.push(c); }
  await hunter.createEmbeddedDocuments("Item", seedItems);

  const sword = hunter.items.find(i => i.name === "Рыцарский меч");
  const rawSwordWeight = sword.system.weight;
  const trollFormula = hunter.items.find(i => i.name === "Формула: Отвар из тролля");
  const rawTrollComp = trollFormula.system.components.map(c => c.name).join(", ");
  ok(rawSwordWeight > 1.2, `RAW вес «Рыцарского меча» = ${rawSwordWeight} кг`);
  ok(/скального тролля/i.test(rawTrollComp), `RAW «Формула: Отвар из тролля» требует «Мутаген скального тролля» (${rawTrollComp})`);

  // Включаем Combat Techniques → вес меча меняется, броня школы Волка разбивается
  await game.settings.set("vedmak", "combatTechniques", true);
  await game.vedmak.combatTechniques.whenSynced();
  await wait(150);
  ok(sword.system.weight === 1.2, `При combatTechniques=ON вес «Рыцарского меча» = ${sword.system.weight} кг (ожидалось 1.2)`);
  const splitPiecesOn = hunter.items.filter(i => i.flags?.vedmak?.ctSplitGroup || i.flags?.vedmak?.ctSplitOrigin);
  if (wolfArmorDoc) {
    ok(splitPiecesOn.length >= 2, `DLC-доспех Школы Волка разбился на ${splitPiecesOn.length} части`);
    // Проверим отключение под-опции witcherSetGear при активном мастере combatTechniques
    const nextOpts = { ...game.settings.get("vedmak", "combatTechniquesOpts"), witcherSetGear: false };
    await game.settings.set("vedmak", "combatTechniquesOpts", nextOpts);
    await game.vedmak.combatTechniques.syncWorldForCombatTechniques(true, { revertArmorsOnly: true });
    await wait(350);
    const splitPiecesAfterSubOff = hunter.items.filter(i => i.flags?.vedmak?.ctSplitGroup || i.flags?.vedmak?.ctSplitOrigin);
    const hasTechStill = hunter.itemTypes.technique.length > 0;
    ok(splitPiecesAfterSubOff.length === 0 && hasTechStill,
      `Отключение под-опции witcherSetGear склеило броню обратно (частей=${splitPiecesAfterSubOff.length}), оставив приёмы (${hunter.itemTypes.technique.length})`);
    // Вернём witcherSetGear=true перед полным OFF
    await game.settings.set("vedmak", "combatTechniquesOpts", { ...nextOpts, witcherSetGear: true });
  }

  // Выключаем Combat Techniques → вес меча СРАЗУ возвращается к RAW без F5!
  await game.settings.set("vedmak", "combatTechniques", false);
  await game.vedmak.combatTechniques.whenSynced();
  await wait(150);
  ok(sword.system.weight === rawSwordWeight, `При combatTechniques=OFF вес «Рыцарского меча» сразу откатился к ${sword.system.weight} кг (без F5)`);

  // Непривязанный токен чудовища + critTailsWings ON ↔ OFF + ItemSheet gating
  stepName("3. Криты хвоста/крыльев: непривязанный токен, сетка 2×2 и ItemSheet");
  const griffinDoc = await getPackDoc("vedmak.bestiary", "Грифон");
  if (griffinDoc) {
    const gData = foundry.utils.deepClone(griffinDoc);
    delete gData._id;
    gData.folder = folder.id;
    gData.name = "Грифон (тест 4.19)";
    monster = await Actor.create(gData);
  } else {
    monster = await Actor.create({
      name: "Грифон (тест 4.19)", type: "monster", folder: folder.id,
      system: { bodyType: "monster", monsterClass: "hybrid", anatomy: "auto" }
    });
  }
  const td = await monster.getTokenDocument({ x: 800, y: 800, actorLink: false });
  [unlinkedTok] = await sc.createEmbeddedDocuments("Token", [td.toObject()]);
  await wait(150);
  const tokActor = unlinkedTok.actor;
  const { locationsForActor } = await import("/systems/vedmak/module/config/combat.mjs");
  await tokActor.sheet.render({ force: true });
  await wait(200);
  ok(!locationsForActor(tokActor).wing && !tokActor.sheet.element?.querySelector(".vm-def-grid.has-anatomy"),
    "При critTailsWings=OFF у непривязанного токена нет «Крыла» и сетка 3-колоночная");

  // Ручное крит-ранение: при OFF в выпадающих списках не должно быть крыльевых/хвостовых критов
  const [testCrit] = await hunter.createEmbeddedDocuments("Item", [{ name: "Тестовая рана", type: "critWound" }]);
  await testCrit.sheet.render({ force: true });
  await wait(180);
  const locOptsOff = [...testCrit.sheet.element.querySelectorAll("select[name='system.location'] option")].map(o => o.value);
  const catOptsOff = [...testCrit.sheet.element.querySelectorAll("select[name='system.wound'] option")].map(o => o.textContent);
  ok(!locOptsOff.includes("wing"), "При critTailsWings=OFF в ItemSheet скрыта локация «Крыло»");
  ok(!catOptsOff.some(t => /крыл|хвост/i.test(t)), "При critTailsWings=OFF в ItemSheet скрыты крит-ранения крыла/хвоста");

  // Включаем critTailsWings → непривязанный токен и ItemSheet обновляются сами!
  await game.settings.set("vedmak", "critTailsWings", true);
  await wait(300);
  ok(!!locationsForActor(tokActor).wing && !!tokActor.sheet.element?.querySelector(".vm-def-grid.has-anatomy"),
    `При critTailsWings=ON непривязанный токен и его открытый лист сразу обновились (анатомия: ${tokActor.system.effectiveAnatomy}, сетка 2×2)`);
  const locOptsOn = [...testCrit.sheet.element.querySelectorAll("select[name='system.location'] option")].map(o => o.value);
  const catOptsOn = [...testCrit.sheet.element.querySelectorAll("select[name='system.wound'] option")].map(o => o.textContent);
  ok(locOptsOn.includes("wing") && catOptsOn.some(t => /крыл|хвост/i.test(t)), "При critTailsWings=ON в открытом ItemSheet появились «Крыло» и 8 ран");
  await testCrit.sheet.close({ animate: false });
  await testCrit.delete();

  // Выключаем critTailsWings → непривязанный токен и его открытый лист откатываются
  await game.settings.set("vedmak", "critTailsWings", false);
  await wait(250);
  ok(!locationsForActor(tokActor).wing && !tokActor.sheet.element?.querySelector(".vm-def-grid.has-anatomy"),
    "При critTailsWings=OFF непривязанный токен и его лист откатились к RAW");
  await tokActor.sheet.close({ animate: false });

  /* ======================================================================== */
  /*  4. Расширенная алхимия: откат формулы тролля, авто-противоядие, бейдж   */
  /* ======================================================================== */
  stepName("4. Расширенная алхимия: откат формулы, авто-противоядие и Трансм. СЛ 18");
  await game.settings.set("vedmak", "peSplitTrollDecoction", true);
  await game.settings.set("vedmak", "performanceEnhancing", true);
  await wait(250);
  const splitTrollComp = trollFormula.system.components.map(c => c.name).join(", ");
  ok(splitTrollComp.includes("Мутаген тролля") && !splitTrollComp.includes("скального"),
    `При PE=ON + splitTroll=ON формула тролля переключилась на «Мутаген тролля» (${splitTrollComp})`);

  // Автовыдача формулы противоядия при получении формулы яда (DERIVED_ANTIVENOM_BY_POISON)
  const blackVenomFormula = await getPackDoc("vedmak.recipes", "Формула: Чёрный яд");
  ok(!!blackVenomFormula, "Найдена «Формула: Чёрный яд» в компендиуме");
  if (blackVenomFormula) {
    const c = foundry.utils.deepClone(blackVenomFormula); delete c._id;
    await hunter.createEmbeddedDocuments("Item", [c]);
    await wait(350);
    const derivedAntivenom = hunter.itemTypes.recipe.find(r => /Противоядие:\s*Ч[её]рный яд/i.test(r.name));
    ok(!!derivedAntivenom, `Добавление «Формула: Чёрный яд» автоматически открыло «${derivedAntivenom?.name}»`);
  }

  // Бейдж «Трансм. СЛ 18» на карточке отвара
  await hunter.sheet.render({ force: true });
  await wait(200);
  hunter.sheet.changeTab("craft", "primary");
  await wait(220);
  const transmBadge = hunter.sheet.element?.querySelector(".craft-tab .alch-transm");
  ok(!!transmBadge && /Трансм\.\s*СЛ\s*18/.test(transmBadge.textContent), "На карточке отвара виден бейдж «Трансм. СЛ 18» при Трансмутации > 0");
  await hunter.sheet.close({ animate: false });

  // Выключаем PE → формула тролля СРАЗУ откатывается к RAW без F5!
  await game.settings.set("vedmak", "performanceEnhancing", false);
  await wait(250);
  const revertedTrollComp = trollFormula.system.components.map(c => c.name).join(", ");
  ok(/скального тролля/i.test(revertedTrollComp), `При PE=OFF формула тролля сразу откатилась к «Мутаген скального тролля» (${revertedTrollComp})`);

  /* ======================================================================== */
  /*  5. Путь охотника (OFF = чистый RAW, shared Кровь, затем ON)             */
  /* ======================================================================== */
  stepName("5. Путь охотника: OFF (RAW) и видимость компендиумов");
  const stealthRaw = hunter.system.skills.stealth.base;
  ok(!hunter.system.derived.scentOfBlood, "При huntersPath=OFF наличие «Сырого мяса» НЕ включает «Запах крови»");

  CompendiumBrowser.clearCache();
  const alchOff = await CompendiumBrowser.loadTab("alchemy");
  const recOff = await CompendiumBrowser.loadTab("recipes");
  const compOff = await CompendiumBrowser.loadTab("components");
  ok(!alchOff.some(e => e.name === "Звериный мускус" || e.name === "Прикормка"),
    "При huntersPath=OFF «Звериный мускус» и «Прикормка» скрыты в Браузере");
  ok(!recOff.some(e => e.name === "Формула: Звериный мускус" || e.name === "Чертёж: Прикормка"),
    "При huntersPath=OFF рецепты «Пути охотника» скрыты в Браузере");
  ok(!compOff.some(e => e.name === "Кровь"),
    "При PE=OFF и huntersPath=OFF компонент «Кровь» скрыт в Браузере");

  // Отказ rollTrackingPhase при OFF
  const refused = await rollTrackingPhase(hunter, { terrain: "forest" });
  ok(refused === null, "При huntersPath=OFF rollTrackingPhase возвращает null (отказ)");

  // Включаем huntersPath=ON (при PE=OFF!) → общая «Кровь» и 4 документа появляются!
  stepName("6. Путь охотника: ON, «Запах крови», общая «Кровь» и окно Охоты");
  await game.settings.set("vedmak", "huntersPath", true);
  await wait(250);

  const alchOn = await CompendiumBrowser.loadTab("alchemy");
  const recOn = await CompendiumBrowser.loadTab("recipes");
  const compOn = await CompendiumBrowser.loadTab("components");
  ok(alchOn.some(e => e.name === "Звериный мускус") && alchOn.some(e => e.name === "Прикормка"),
    "При huntersPath=ON «Звериный мускус» и «Прикормка» доступны в Браузере");
  ok(recOn.some(e => e.name === "Формула: Звериный мускус") && recOn.some(e => e.name === "Чертёж: Прикормка"),
    "При huntersPath=ON «Формула: Звериный мускус» и «Чертёж: Прикормка» доступны в Браузере");
  ok(compOn.some(e => e.name === "Кровь"),
    "При PE=OFF + huntersPath=ON общий компонент «Кровь» доступен для чертежа «Прикормки»");

  // Автоматический «Запах крови»
  ok(hunter.system.derived.scentOfBlood === true, "При huntersPath=ON наличие «Сырого мяса» сразу включило «Запах крови»");
  ok(hunter.system.skills.stealth.base === stealthRaw - 2,
    `Скрытность автоматически снижена на −2 (${stealthRaw} → ${hunter.system.skills.stealth.base})`);

  // Убираем сырое мясо в обоз (stored: true) → штраф исчезает!
  const meatItem = hunter.items.find(i => i.name === "Сырое мясо");
  await meatItem.update({ "system.stored": true });
  await wait(120);
  ok(hunter.system.derived.scentOfBlood === false && hunter.system.skills.stealth.base === stealthRaw,
    `Уборка «Сырого мяса» в обоз (stored=true) сняла «Запах крови» и вернула Скрытность (${hunter.system.skills.stealth.base})`);

  // Лист персонажа: кнопка «Охота» на вкладке «Навыки» и «Охота и рыбалка» в «Ремесло → Компоненты»
  await hunter.sheet.render({ force: true });
  await wait(180);
  hunter.sheet.changeTab("skills", "primary");
  await wait(160);
  ok(!!hunter.sheet.element?.querySelector("[data-action='openHunting']"), "На вкладке «Навыки» появилась кнопка «Охота»");
  await hunter.sheet.close({ animate: false });

  // Экран ведущего: кнопка «Охота» в режиме «Дорога» (или «Все»)
  const gmApp = game.vedmak.gmScreen.open();
  await wait(260);
  gmApp?.element?.querySelector("[data-action='setTableMode'][data-mode='travel']")?.click();
  await wait(240);
  ok(!!gmApp?.element?.querySelector("button[data-app='hunting']"), "На «Экране ведущего» появилась кнопка «Охота»");
  await gmApp?.close({ animate: false });

  // Открываем HuntingApp и проверяем вёрстку + 3 уровня сложности и настройки СЛ мира
  const huntApp = game.vedmak.hunting.open(hunter);
  await wait(240);
  const hEl = document.getElementById("vedmak-hunting");
  ok(!!hEl && hEl.querySelectorAll(".hp-phase").length === 3, "Окно «Путь охотника» открылось со всеми 3 фазами");
  const diffSel = hEl?.querySelector("select[name='difficulty']");
  ok(!!diffSel && diffSel.options.length === 3, `В окне охоты есть выпадающий список сложности из 3 пунктов (${diffSel?.options.length ?? 0})`);

  // Проверяем правку базовых СЛ поиска/охоты в настройках системы + переключение пресета «Тяжёлая (+4)»
  const customOpts = foundry.utils.deepClone(origSettings.huntersPathOpts);
  customOpts.terrainDc.forest = 15;
  customOpts.preyDc.medium = 18;
  customOpts.presets = [
    { key: "normal", label: "Обычная", mod: 0 },
    { key: "hard", label: "Тяжёлая", mod: 4 },
    { key: "brutal", label: "Суровая", mod: 8 }
  ];
  await game.settings.set("vedmak", "huntersPathOpts", customOpts);
  await wait(200);
  // Выставляем Лес явно, если биом по умолчанию другой
  const terSel = document.querySelector("#vedmak-hunting select[name='terrain']");
  if (terSel && terSel.value !== "forest") {
    terSel.value = "forest";
    terSel.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(140);
  }
  const forestNorm = Number(document.querySelector("#vedmak-hunting input[name='trackDc']")?.value);
  const medNorm = Number(document.querySelector("#vedmak-hunting input[name='engageDc']")?.value);
  ok(forestNorm === 15 && medNorm === 18,
    `Настройки системы изменили базовые СЛ охоты и поиска дичи (Лес=${forestNorm}, Обычный зверь=${medNorm})`);
  const dSel2 = document.querySelector("#vedmak-hunting select[name='difficulty']");
  dSel2.value = "hard";
  dSel2.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(160);
  const forestHard = Number(document.querySelector("#vedmak-hunting input[name='trackDc']")?.value);
  const medHard = Number(document.querySelector("#vedmak-hunting input[name='engageDc']")?.value);
  ok(forestHard === 19 && medHard === 22,
    `Пресет «Тяжёлая (+4)» сразу сдвинул СЛ поиска и добывания (Лес=${forestHard}, Обычный зверь=${medHard})`);
  // Возвращаем стандартные настройки СЛ перед проверкой классических фаз (Прикормка 12 → 9)
  await game.settings.set("vedmak", "huntersPathOpts", origSettings.huntersPathOpts);
  await wait(160);

  /* ======================================================================== */
  /*  7. Все 3 фазы: Выслеживание + Поворот, Добывание + Прикормка, Разделка  */
  /* ======================================================================== */
  stepName("7. Все 3 фазы охоты/рыбалки, приманки и выдача добычи");
  const muskDoc = await getPackDoc("vedmak.alchemy", "Звериный мускус");
  const chumDoc = await getPackDoc("vedmak.alchemy", "Прикормка");
  await hunter.createEmbeddedDocuments("Item", [muskDoc, chumDoc].map(d => { const c = foundry.utils.deepClone(d); delete c._id; return c; }));

  // Фаза 1: Выслеживание с мускусом (+3) + принудительный «Чудовищный поворот» (1d10 = 1)
  const ph1 = await surely(() => rollTrackingPhase(hunter, {
    mode: "hunt", terrain: "forest", lighting: "dusk", skill: "wilderness", useMusk: true, forceTwistRoll: 1
  }));
  ok(ph1.muskSpent === true && !hunter.items.find(i => i.name === "Звериный мускус"),
    "Фаза 1: «Звериный мускус» израсходован и дал +3 к выслеживанию");
  ok(ph1.monsterTwist === true && ph1.card.content.includes("Compendium.vedmak.bestiary.Actor.BwYPQW6DWPNqoNjd"),
    "Фаза 1: на 1d10 = 1 сработал «Чудовищный поворот» со ссылкой @UUID на Волка из бестиария");
  ok(ph1.card.flags?.vedmak?.hunting?.phase === 1, "Флаги карточки Фазы 1 сохранены в flags.vedmak.hunting");

  // Фаза 2: Рыбалка с «Прикормкой» (СЛ 12 → 9)
  const ph2 = await surely(() => rollEngagementPhase(hunter, {
    mode: "fish", skill: "physique", useChum: true
  }));
  ok(ph2.chumSpent === true && ph2.dc === 9 && !hunter.items.find(i => i.name === "Прикормка"),
    `Фаза 2 (рыбалка): «Прикормка» израсходована и снизила СЛ с 12 до ${ph2.dc}`);

  // Фаза 3: Разделка + Таблица добычи (1d10 = 10 — Трофейное качество) + клик по кнопке чата data-vedmak="huntClaimLoot"
  await meatItem.delete();
  const ph3 = await surely(() => rollHarvestPhase(hunter, {
    mode: "hunt", prey: "large", skill: "firstAid", forceLootRoll: 10
  }));
  ok(ph3.check.success && ph3.lootTier?.key === "trophy",
    `Фаза 3: успешная разделка, 1d10 = 10 → «${ph3.lootTier?.label}»`);
  ok(ph3.loot.some(l => l.name === "Сырое мясо") && ph3.loot.some(l => l.name === "Шкура" && l.quantity === 2)
    && ph3.loot.some(l => l.name === "Охотничий трофей"),
    "Таблица добычи 10 сформировала Сырое мясо + Шкура ×2 + Охотничий трофей");
  ok(ph3.card.content.includes('data-vedmak="huntClaimLoot"'), "В карточке чата есть кнопка data-vedmak=\"huntClaimLoot\"");

  // Нажимаем реальную кнопку чата (как игрок/ведущий в UI)!
  const until = async (fn, ms = 3000, step = 100) => {
    const end = Date.now() + ms;
    let val = fn();
    while (!val && Date.now() < end) {
      await wait(step);
      val = fn();
    }
    return val;
  };
  const claimBtn = await until(
    () => ui.chat.element?.querySelector(`[data-message-id="${ph3.card.id}"] [data-vedmak="huntClaimLoot"]`),
    3000
  );
  ok(!!claimBtn, "Кнопка «Добавить добычу в инвентарь» найдена в ChatLog");
  claimBtn?.click();
  await until(() => ph3.card.flags?.vedmak?.hunting?.claimed === true && hunter.items.find(i => i.name === "Сырое мясо"), 3000);

  const gotMeat = hunter.items.find(i => i.name === "Сырое мясо");
  const gotHide = hunter.items.find(i => i.name === "Шкура");
  const gotTrophy = hunter.items.find(i => i.name === "Охотничий трофей");
  ok(!!gotMeat && !!gotHide && gotHide.system.quantity >= 2 && !!gotTrophy,
    `Клик по кнопке чата выдал добычу: мясо ×${gotMeat?.system.quantity}, шкура ×${gotHide?.system.quantity}, трофей ×${gotTrophy?.system.quantity}`);
  ok(ph3.card.flags?.vedmak?.hunting?.claimed === true, "Карточка разделки помечена как claimed (защита от повторной выдачи)");
  ok(hunter.system.derived.scentOfBlood === true && hunter.system.skills.stealth.base === stealthRaw - 2,
    "Полученное с разделки «Сырое мясо» автоматически активировало «Запах крови» (−2 Скрытность)");

  /* ======================================================================== */
  /*  8. Чистое выключение huntersPath=OFF                                    */
  /* ======================================================================== */
  stepName("8. Чистое выключение huntersPath=OFF");
  await game.settings.set("vedmak", "huntersPath", false);
  await wait(250);
  ok(!document.getElementById("vedmak-hunting"), "При выключении huntersPath открытое окно «Путь охотника» закрылось само");
  ok(hunter.system.derived.scentOfBlood === false && hunter.system.skills.stealth.base === stealthRaw,
    `При выключении huntersPath «Запах крови» сразу снялся (Скрытность = ${hunter.system.skills.stealth.base})`);
  const alchOffAgain = await CompendiumBrowser.loadTab("alchemy");
  ok(!alchOffAgain.some(e => e.name === "Звериный мускус"), "После выключения «Звериный мускус» снова скрыт в Браузере");

} finally {
  // Возвращаем все настройки мира и убираем тестовые документы
  for (const app of [...foundry.applications.instances.values()]) {
    if (["vedmak-hunting", "vedmak-gm-screen", "settings-config", "vedmak-ct-config"].includes(app.id) && app.rendered) {
      await app.close({ animate: false }).catch(() => {});
    }
  }
  await game.settings.set("vedmak", "huntersPathOpts", origSettings.huntersPathOpts);
  await game.settings.set("vedmak", "huntersPath", origSettings.huntersPath);
  await game.settings.set("vedmak", "peSplitTrollDecoction", origSettings.peSplitTrollDecoction);
  await game.settings.set("vedmak", "performanceEnhancing", origSettings.performanceEnhancing);
  await game.settings.set("vedmak", "critTailsWings", origSettings.critTailsWings);
  await game.settings.set("vedmak", "combatTechniquesOpts", origSettings.combatTechniquesOpts);
  await game.settings.set("vedmak", "combatTechniques", origSettings.combatTechniques);
  await game.vedmak.combatTechniques.whenSynced();
  await wait(250);
  if (unlinkedTok) await unlinkedTok.delete().catch(() => {});
  if (hunter) await hunter.delete().catch(() => {});
  if (monster) await monster.delete().catch(() => {});
  await clearChat();
}
