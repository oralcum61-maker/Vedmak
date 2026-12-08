// Полная проверка двух опциональных хоумрулов Spysander Looner (релиз 4.18.0):
//  Часть I  — «Критические ранения хвоста и крыльев» (critTailsWings)
//  Часть II — «Расширенная алхимия» (performanceEnhancing + 4 под-опции)
// Проверяется режим OFF (чистый RAW), включение ON, все основные механики, интерфейс настроек/листов и откат.

const COMBAT_CFG = await import("/systems/vedmak/module/config/combat.mjs");
const PE_CFG = await import("/systems/vedmak/module/config/performance-enhancing.mjs");
const { statusRollMods } = await import("/systems/vedmak/module/combat/statuses.mjs");
const { rollTailBalanceSave } = await import("/systems/vedmak/module/combat/saves.mjs");
const { CompendiumBrowser } = game.vedmak.browser;
const ALCH = game.vedmak.alchemy;
const CRAFT = game.vedmak.crafting;

const orig = {
  critTailsWings: game.settings.get("vedmak", "critTailsWings"),
  performanceEnhancing: game.settings.get("vedmak", "performanceEnhancing"),
  huntersPath: game.settings.get("vedmak", "huntersPath"),
  peAltBlizzard: game.settings.get("vedmak", "peAltBlizzard"),
  peAltMaribor: game.settings.get("vedmak", "peAltMaribor"),
  peSplitTrollDecoction: game.settings.get("vedmak", "peSplitTrollDecoction"),
  peAlcohestism: game.settings.get("vedmak", "peAlcohestism")
};

const createdActors = [];

async function getPackDoc(packId, name) {
  const pack = game.packs.get(packId);
  if (!pack) return null;
  const idx = await pack.getIndex();
  const hit = idx.find(e => e.name === name);
  if (!hit) return null;
  const obj = (await pack.getDocument(hit._id)).toObject();
  delete obj._id;
  return obj;
}

function mkAttack(attacker, weapon) {
  return {
    attacker: { actorUuid: attacker.uuid },
    weapon: {
      id: weapon.id, name: weapon.name, category: weapon.system.category, skill: weapon.system.skill,
      silverDamage: weapon.system.silverDamage, effects: weapon.system.effects,
      oil: weapon.system.activeOil, oilExtra: weapon.flags?.vedmak?.oilExtra ?? null
    },
    damageFormula: weapon.system.damage || "2d6",
    damageMult: 1,
    isRanged: weapon.system.isRanged
  };
}

try {
  /* ======================================================================== */
  /*  1. Режим OFF = 100% чистый RAW                                          */
  /* ======================================================================== */
  stepName("1. Режим OFF (чистый RAW)");
  await game.settings.set("vedmak", "critTailsWings", false);
  await game.settings.set("vedmak", "performanceEnhancing", false);
  await game.settings.set("vedmak", "huntersPath", false);
  await game.settings.set("vedmak", "peAltBlizzard", false);
  await game.settings.set("vedmak", "peAltMaribor", false);
  await game.settings.set("vedmak", "peSplitTrollDecoction", true);
  await game.settings.set("vedmak", "peAlcohestism", false);
  await wait(80);

  ok(!COMBAT_CFG.critTailsWingsEnabled(), "OFF: critTailsWingsEnabled() === false");
  ok(!PE_CFG.peEnabled(), "OFF: peEnabled() === false");

  // Компендиумы содержат все 113 новых документов, но при OFF они скрыты в браузере
  CompendiumBrowser.clearCache();
  const browser = new CompendiumBrowser();
  browser.tab = "alchemy";
  const offAlch = (await browser._prepareContext()).entries;
  ok(!offAlch.some(e => e.name === "Аргентия" || e.name === "Отвар из феникса" || e.name === "Общее противоядие"),
    "OFF: хоумрульная алхимия скрыта в браузере");
  browser.tab = "components";
  const offComp = (await browser._prepareContext()).entries;
  ok(!offComp.some(e => e.name === "Кровь"), "OFF: компонент «Кровь» скрыт в браузере");
  browser.tab = "recipes";
  const offRec = (await browser._prepareContext()).entries;
  ok(!offRec.some(e => e.name === "Формула: «Волк»" || e.name === "Формула: Общее противоядие"),
    "OFF: хоумрульные формулы скрыты в браузере");

  // Создаём чудовище с крыльями и хвостом (виверна) и ведьмака с веткой Мутант/Медитация
  const wyvern = await Actor.create({
    name: "CH Виверна", type: "monster", folder,
    system: {
      monsterClass: "draconid",
      anatomy: "auto",
      armor: 6,
      stats: { int: { base: 3 }, ref: { base: 9 }, dex: { base: 8 }, body: { base: 10 }, spd: { base: 8 }, emp: { base: 2 }, cra: { base: 2 }, will: { base: 6 }, luck: { base: 0 } },
      hp: { value: 60, max: 60 },
      sta: { value: 40, max: 40 },
      abilities: [
        { name: "Полёт (скорость 16 м)", text: "Летает на крыльях." },
        { name: "Удар хвостом", text: "Бьёт ядовитым хвостом." }
      ]
    }
  });
  createdActors.push(wyvern);

  // OFF: таблица критов и зоны попадания — чистый RAW (без отдельной зоны wing и с crit: "leg" на tail)
  const rawLocs = COMBAT_CFG.locationsForActor(wyvern);
  ok(!rawLocs.wing && rawLocs.tail?.crit === "leg", "OFF: у виверны стандартная RAW-таблица (нет wing, tail.crit === 'leg')");
  const rawWound = COMBAT_CFG.critWoundFor("simple", 5, "fourWingsWithTail");
  ok(typeof rawWound === "string" && !/wing|tail/i.test(rawWound), `OFF: critWoundFor игнорирует анатомию (получено: ${rawWound})`);

  const witcherProf = await getPackDoc("vedmak.professions", "Ведьмак");
  const witcherRace = await getPackDoc("vedmak.races", "Ведьмак");
  ok(!!witcherProf && !!witcherRace, "раса и профессия Ведьмака загружены из компендиумов");
  // Прокачаем способности Ведьмака: Трансмутация = 10, Крепкий желудок = 6, Медитация = 5
  for (const b of witcherProf.system.branches ?? []) {
    for (const a of b.abilities ?? []) {
      if (PE_CFG.peNorm(a.name) === "трансмутация") a.value = 10;
      if (PE_CFG.peNorm(a.name) === "крепкий желудок") a.value = 6;
      if (PE_CFG.peNorm(a.name) === "медитация") a.value = 5;
    }
  }

  const steelSword = await getPackDoc("vedmak.weapons", "Стальной ведьмачий меч");
  const silverSword = await getPackDoc("vedmak.weapons", "Серебряный ведьмачий меч");
  const surgicalKit = await getPackDoc("vedmak.gear", "Хирургические инструменты");
  const swallowFormula = await getPackDoc("vedmak.recipes", "Формула: «Ласточка»") ?? await getPackDoc("vedmak.recipes", "Формула: Ласточка");
  const trollFormula = await getPackDoc("vedmak.recipes", "Формула: Отвар из тролля");
  ok(!!steelSword && !!silverSword && !!surgicalKit && !!trollFormula, "базовые предметы ведьмака найдены");
  steelSword.system.equipped = true;
  silverSword.system.equipped = true;

  const witcher = await Actor.create({
    name: "CH Ведьмак Тест", type: "character", folder,
    system: {
      stats: {
        int: { base: 7 }, ref: { base: 8 }, dex: { base: 8 }, body: { base: 10 },
        spd: { base: 7 }, emp: { base: 4 }, cra: { base: 8 }, will: { base: 8 }, luck: { base: 3 }
      },
      skills: {
        swordsmanship: { value: 6 }, brawling: { value: 5 },
        firstAid: { value: 6 }, endurance: { value: 6 }, alchemy: { value: 6 },
        dodge: { value: 5 }, athletics: { value: 5 }
      }
    },
    items: [witcherRace, witcherProf, steelSword, silverSword, surgicalKit, trollFormula, ...(swallowFormula ? [swallowFormula] : [])]
  });
  createdActors.push(witcher);
  await witcher.update({ "system.hp.value": witcher.system.hp.max, "system.sta.value": witcher.system.sta.max });

  // OFF: Формула Отвара из тролля — базовый Мутаген скального тролля; кнопка Забора крови скрыта
  const trollRecOff = witcher.items.find(i => i.type === "recipe" && i.name === "Формула: Отвар из тролля");
  ok(trollRecOff.system.components.some(c => c.name === "Мутаген скального тролля"),
    "OFF: Формула Отвара из тролля использует базовый «Мутаген скального тролля»");

  await witcher.sheet.render({ force: true });
  await wait(120);
  witcher.sheet.changeTab("craft", "primary");
  await wait(120);
  ok(!witcher.sheet.element.querySelector("[data-action='drawBlood']"),
    "OFF: кнопка «Забор крови» скрыта во вкладке Ремесло");
  await witcher.sheet.close({ animate: false });

  await wyvern.sheet.render({ force: true });
  await wait(120);
  ok(!wyvern.sheet.element.querySelector("select[name='system.anatomy']"),
    "OFF: селектор анатомии скрыт на листе чудовища");
  await wyvern.sheet.close({ animate: false });

  /* ======================================================================== */
  /*  2. Часть I: Критические ранения хвоста и крыльев (ON)                   */
  /* ======================================================================== */
  stepName("2. Часть I: Криты хвоста и крыльев (ON)");
  await game.settings.set("vedmak", "critTailsWings", true);
  await wait(80);
  ok(COMBAT_CFG.critTailsWingsEnabled(), "ON: critTailsWingsEnabled() === true");

  // Проверяем все 8 новых критов в CONFIG.VEDMAK.CRIT_WOUNDS
  const newCritKeys = [
    "sprainedWing", "fracturedWing", "compoundWingFracture", "dismemberedWing",
    "sprainedTail", "fracturedTail", "compoundTailFracture", "dismemberedTail"
  ];
  ok(newCritKeys.every(k => !!COMBAT_CFG.CRIT_WOUNDS[k]), "Все 8 критов хвоста и крыльев зарегистрированы в CRIT_WOUNDS");

  // Автоопределение анатомии и ручной выбор
  ok(wyvern.system.effectiveAnatomy === "fourWingsWithTail",
    `Виверна авто-определена как fourWingsWithTail (получено: ${wyvern.system.effectiveAnatomy})`);
  const onLocs = COMBAT_CFG.locationsForActor(wyvern);
  ok(!!onLocs.wing && !!onLocs.tail, "ON: у крылато-хвостатой виверны доступны прицельные зоны wing и tail");
  const humanLocs = COMBAT_CFG.locationsForActor(witcher);
  ok(!humanLocs.wing && !humanLocs.tail, "ON: у гуманоида (ведьмака) зон wing/tail нет");

  // Все 6 таблиц анатомии 2d6 (critWoundFor возвращает строковый ключ раны)
  ok(COMBAT_CFG.critWoundFor("simple", 5, "fourWingsWithTail") === "sprainedWing", "fourWingsWithTail simple 5 → sprainedWing");
  ok(COMBAT_CFG.critWoundFor("complex", 2, "fourWingsWithTail") === "fracturedTail", "fourWingsWithTail complex 2 → fracturedTail");
  ok(COMBAT_CFG.critWoundFor("difficult", 4, "fourWingsNoTail") === "compoundWingFracture", "fourWingsNoTail difficult 4 → compoundWingFracture");
  ok(COMBAT_CFG.critWoundFor("deadly", 2, "sixWithTail") === "dismemberedTail", "sixWithTail deadly 2 → dismemberedTail");
  ok(COMBAT_CFG.critWoundFor("deadly", 5, "fourWingsWithTail") === "dismemberedWing", "fourWingsWithTail deadly 5 → dismemberedWing");

  // Селектор анатомии виден на листе чудовища
  await wyvern.sheet.render({ force: true });
  await wait(120);
  ok(!!wyvern.sheet.element.querySelector("select[name='system.anatomy']"),
    "ON: селектор «Анатомия (криты 2d6)» виден на листе чудовища");
  await wyvern.sheet.close({ animate: false });

  // Эффекты ранений крыла и хвоста + испытание равновесия dismemberedTail
  const [tailWound, wingWound] = await wyvern.createEmbeddedDocuments("Item", [
    { name: "Отсечённый хвост", type: "critWound", system: { wound: "dismemberedTail", location: "tail", state: "fresh" } },
    { name: "Вывихнутое крыло", type: "critWound", system: { wound: "sprainedWing", location: "wing", state: "fresh" } }
  ]);
  ok(wyvern.system.derived.crit.tailBalanceSave === true && wyvern.system.derived.crit.tailDisabled === true,
    "dismemberedTail выставляет derived.crit.tailBalanceSave и tailDisabled");
  ok(wyvern.system.derived.crit.flight < 0 && wyvern.system.derived.crit.wingAction < 0,
    `sprainedWing даёт штрафы полёта (${wyvern.system.derived.crit.flight}) и крыльев (${wyvern.system.derived.crit.wingAction})`);
  const balMsg = await rollTailBalanceSave(wyvern);
  ok(!!balMsg, "rollTailBalanceSave() создаёт карточку испытания равновесия в чате");
  await wyvern.deleteEmbeddedDocuments("Item", [tailWound.id, wingWound.id]);

  /* ======================================================================== */
  /*  3. Часть II: Расширенная алхимия — компендиумы, Забор крови, Противоядия*/
  /* ======================================================================== */
  stepName("3. Часть II: Компендиумы, Забор крови, Противоядия, Алкагестизм");
  await game.settings.set("vedmak", "performanceEnhancing", true);
  await game.settings.set("vedmak", "peSplitTrollDecoction", true);
  await wait(100);
  ok(PE_CFG.peEnabled(), "ON: peEnabled() === true");

  // Браузер компендиумов показывает хоумрульный контент
  browser.tab = "alchemy";
  const onAlch = (await browser._prepareContext()).entries;
  ok(onAlch.some(e => e.name === "Аргентия")
    && onAlch.some(e => e.name === "Отвар из феникса")
    && onAlch.some(e => e.name === "Отвар из скального тролля")
    && onAlch.some(e => e.name === "Общее противоядие"),
    `ON: хоумрульная алхимия видна в браузере (всего ${onAlch.length} записей)`);
  browser.tab = "components";
  const onComp = (await browser._prepareContext()).entries;
  ok(onComp.some(e => e.name === "Кровь"), "ON: компонент «Кровь» виден в браузере");
  browser.tab = "recipes";
  const onRec = (await browser._prepareContext()).entries;
  ok(onRec.some(e => e.name === "Формула: «Волк»") && onRec.some(e => e.name === "Формула: Общее противоядие"),
    `ON: хоумрульные формулы видны в браузере (всего ${onRec.length} записей)`);

  // Разделение отваров тролля (peSplitTrollDecoction)
  witcher.prepareData();
  const trollRecOn = witcher.items.find(i => i.type === "recipe" && i.name === "Формула: Отвар из тролля");
  ok(trollRecOn.system.dc === 18 && trollRecOn.system.components.some(c => c.name === "Мутаген тролля"),
    "peSplitTrollDecoction ON: Формула Отвара из тролля динамически перенастроена на «Мутаген тролля» (СЛ 18)");

  await game.settings.set("vedmak", "peSplitTrollDecoction", false);
  await wait(80);
  browser.tab = "alchemy";
  const noSplitAlch = (await browser._prepareContext()).entries;
  ok(!noSplitAlch.some(e => e.name === "Отвар из скального тролля"),
    "peSplitTrollDecoction OFF: «Отвар из скального тролля» скрыт в браузере");
  await game.settings.set("vedmak", "peSplitTrollDecoction", true);
  await wait(80);

  // Алкагестизм (peAlcohestism)
  await game.settings.set("vedmak", "peAlcohestism", true);
  await wait(60);
  if (swallowFormula) {
    const swRec = witcher.items.find(i => i.type === "recipe" && /ласточк/i.test(i.name));
    const swReq = CRAFT.requirements(witcher, swRec);
    ok(swReq.components.some(c => /крепкий алкоголь/i.test(c.name)),
      "peAlcohestism ON: формула эликсира требует «Крепкий алкоголь (или Алкагест)»");
  }
  const trollReqAlc = CRAFT.requirements(witcher, trollRecOn);
  ok(trollReqAlc.components.some(c => c.name === "Алкагест") && !trollReqAlc.components.some(c => c.name === "Крепкий алкоголь"),
    "peAlcohestism ON: формула отвара заменяет «Крепкий алкоголь» на «Алкагест»");
  await game.settings.set("vedmak", "peAlcohestism", false);
  await wait(60);

  // Кнопка «Забор крови» во вкладке Ремесло + механика drawBlood
  await witcher.sheet.render({ force: true });
  await wait(120);
  witcher.sheet.changeTab("craft", "primary");
  await wait(120);
  ok(!!witcher.sheet.element.querySelector("[data-action='drawBlood']"),
    "ON: кнопка «Забор крови» отображается во вкладке Ремесло");
  await witcher.sheet.close({ animate: false });

  const wyvHpBefore = wyvern.system.hp.value;
  const dbMsg = await ALCH.drawBlood(witcher, wyvern, { skipDialog: true, mod: 25 });
  ok(!!dbMsg?.flags?.vedmak?.alchemy?.drawBlood?.success, "Забор крови прошёл успешно (СЛ 10 + 6 = 16)");
  ok(wyvern.system.hp.value === wyvHpBefore - 5, `Забор крови нанёс цели ровно 5 урона (${wyvHpBefore} → ${wyvern.system.hp.value})`);
  const bloodItem = witcher.items.find(i => i.type === "component" && i.name === "Кровь");
  ok((bloodItem?.system.quantity ?? 0) >= 1, "Забор крови выдал актёру компонент «Кровь» ×1");

  // Противоядия: обычный провал НЕ тратит дозу, успех тратит и вешает poisonSuppressed (+5 к Стойкости)
  const specAvDoc = await getPackDoc("vedmak.alchemy", "Противоядие: Чёрный яд");
  specAvDoc.system.quantity = 3;
  const [specAv] = await witcher.createEmbeddedDocuments("Item", [specAvDoc]);
  // Для теста обычного провала без фамбла временно зададим фиксированный d10 = 5 (не 1 и не 10)
  let failChecked = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    const qtyBefore = specAv.system.quantity;
    const m = await ALCH.applyPreparation(witcher, specAv, { skipDialog: true, targetActor: witcher, mod: -30 });
    const f = m?.flags?.vedmak?.alchemy?.antivenom;
    if (f && !f.success && !f.fumble) {
      ok(specAv.system.quantity === qtyBefore, "Противоядие: обычный провал НЕ тратит дозу");
      failChecked = true;
      break;
    }
  }
  ok(failChecked, "Противоядие: проверен ветвь обычного провала (без фамбла)");

  const qtyBeforeOk = specAv.system.quantity;
  const avOkMsg = await ALCH.applyPreparation(witcher, specAv, { skipDialog: true, targetActor: witcher, mod: 25 });
  ok(!!avOkMsg?.flags?.vedmak?.alchemy?.antivenom?.success && specAv.system.quantity === qtyBeforeOk - 1,
    "Противоядие: успех тратит ровно 1 дозу");
  const supEff = witcher.effects.find(e => e.active && e.flags?.vedmak?.poisonSuppressed);
  ok(supEff?.flags?.vedmak?.poisonSuppressed?.enduranceBonus === 5,
    "Специфическое противоядие вешает poisonSuppressed с +5 к Стойкости");
  if (supEff) await supEff.delete();

  /* ======================================================================== */
  /*  4. Аргентия, яды на клинок, эликсиры, отвары и Трансмутация СЛ 18       */
  /* ======================================================================== */
  stepName("4. Аргентия, яды, эликсиры, отвары и Трансмутация СЛ 18");
  const wSilver = witcher.items.find(i => i.type === "weapon" && i.name === "Серебряный ведьмачий меч");
  const wSteel = witcher.items.find(i => i.type === "weapon" && i.name === "Стальной ведьмачий меч");

  const alchNames = [
    "Аргентия", "Зангвебарский яд", "«Грач»", "«Тиара»", "«Ива»", "«Волк»", "«Росомаха»",
    "Отвар из скального тролля", "Отвар из куролиска", "«Пурга»", "«Лес Марибора»",
    "«Белая чайка»", "«Чёрная чайка»"
  ];
  const alchDocs = (await Promise.all(alchNames.map(n => getPackDoc("vedmak.alchemy", n))))
    .filter(Boolean)
    .map(d => ({ ...d, system: { ...d.system, quantity: 3 } }));
  ok(alchDocs.length === alchNames.length, `Все ${alchNames.length} тестовых алхимических предметов найдены в паке (${alchDocs.length})`);
  await witcher.createEmbeddedDocuments("Item", alchDocs);
  const byAlch = name => witcher.items.find(i => i.type === "alchemical" && i.name === name);
  const [argentia, zangPoison, rook, tiara, willow, wolf, wolverine, rockTroll, cockatrice, blizzard, maribor, whiteGull, blackSeagull] =
    alchNames.map(byAlch);

  // Аргентия на серебряный меч → +1d6 серебра в computeDamage
  await ALCH.applyOil(witcher, argentia, { skipDialog: true, weaponId: wSilver.id });
  ok(wSilver.system.oil.target === "argentia" && wSilver.flags?.vedmak?.oilExtra?.grantSilver === true,
    "Аргентия наложена на серебряный меч с флагом grantSilver");
  const argDmg = await game.vedmak.computeDamage({
    attack: mkAttack(witcher, wSilver), target: wyvern, damageType: "slashing", location: "torso", margin: 2
  });
  ok(argDmg.parts.some(p => /аргентия/i.test(p.label)),
    "computeDamage прибавляет бонус Аргентии (+1d6) к серебряному урону");

  // Зангвебарский яд на стальной меч → poisonDc: 20
  await ALCH.applyPreparation(witcher, zangPoison, { skipDialog: true, weaponId: wSteel.id });
  ok(wSteel.flags?.vedmak?.coat?.poisonDc === 20, "Зангвебарский яд записал coat.poisonDc === 20");

  // Эликсиры: Грач (+1 точн), Тиара (+2 блок/парир), Ива (игнор контролей), Волк (×2 крит), Росомаха (ignoreDying + +1d6 <=1/2 ПЗ)
  await ALCH.drink(witcher, rook, { skipDialog: true });
  ok(witcher.system.fx.accuracy === 1, `«Грач»: system.fx.accuracy === ${witcher.system.fx.accuracy}`);

  await ALCH.drink(witcher, tiara, { skipDialog: true });
  ok(witcher.system.fx.blockParry === 2, `«Тиара»: system.fx.blockParry === ${witcher.system.fx.blockParry}`);

  await ALCH.drink(witcher, willow, { skipDialog: true });
  await witcher.toggleStatusEffect("prone", { active: true });
  const willowEff = witcher.effects.find(e => /ива/i.test(e.name));
  const willowMods = statusRollMods(witcher, "attack");
  ok(!willowMods.some(m => /сбит с ног/i.test(m.label)),
    `«Ива»: игнорирует штраф состояния «Сбит с ног» (eff=${!!willowEff}, active=${willowEff?.active}, flag=${JSON.stringify(willowEff?.flags?.vedmak?.ignoreControlPenalties)}, mods=${JSON.stringify(willowMods)})`);
  await witcher.toggleStatusEffect("prone", { active: false });

  // Сбрасываем накопленную токсичность перед следующими эликсирами (при >100% передоз блокирует эффекты по корнику)
  await witcher.deleteEmbeddedDocuments("ActiveEffect", witcher.effects.map(e => e.id));
  await ALCH.drink(witcher, wolverine, { skipDialog: true });
  ok(witcher.system.fx.ignoreWound >= 1 && witcher.system.fx.ignoreDying >= 1,
    "«Росомаха»: активны ignoreWound и ignoreDying");
  await witcher.update({ "system.hp.value": Math.floor(witcher.system.hp.max / 2) });
  const wolvDmg = await game.vedmak.computeDamage({
    attack: mkAttack(witcher, wSteel), target: wyvern, damageType: "slashing", location: "torso", margin: 2
  });
  ok(wolvDmg.parts.some(p => /росомаха/i.test(p.label)),
    "«Росомаха»: при ПЗ ≤ ½ макс. добавляет +1d6 к урону ближнего боя");

  await witcher.deleteEmbeddedDocuments("ActiveEffect", witcher.effects.map(e => e.id));
  await ALCH.drink(witcher, wolf, { skipDialog: true });
  const wolfDmg = await game.vedmak.computeDamage({
    attack: mkAttack(witcher, wSteel), target: wyvern, critLevel: "simple", damageType: "slashing", location: "torso", margin: 8
  });
  ok(wolfDmg.crit && wolfDmg.crit.bonus === 6, `«Волк»: удваивает доп. урон лёгкого крита (3 → ${wolfDmg.crit?.bonus})`);

  // Почистим эффекты перед отварами
  await witcher.deleteEmbeddedDocuments("ActiveEffect", witcher.effects.map(e => e.id));
  await witcher.update({ "system.hp.value": witcher.system.hp.max });

  // Трансмутация СЛ 18: Отвар из скального тролля (body 10 + Трансмутация 10 + d10 >= 18 → почти всегда успех; повторим на случай крит-единицы)
  let transmOk = false;
  let lastRockEff = null;
  for (let i = 0; i < 3; i++) {
    await witcher.deleteEmbeddedDocuments("ActiveEffect", witcher.effects.map(e => e.id));
    await ALCH.drink(witcher, rockTroll, { skipDialog: true, transmutate: true });
    lastRockEff = witcher.effects.find(e => e.name === "Отвар из скального тролля");
    if (lastRockEff?.flags?.vedmak?.transmuted) { transmOk = true; break; }
  }
  ok(transmOk && witcher.system.fx.sp >= 8,
    `Трансмутация (СЛ 18) на Отваре из скального тролля дала +8 ПБ (transmOk=${transmOk}, fx.sp=${witcher.system.fx.sp}, changes=${JSON.stringify(lastRockEff?.system?.changes)}, lvl=${CRAFT.abilityLevel(witcher, "Трансмутация")})`);

  // Белая чайка (с Медитацией 5 продлевает таймер активного отвара; пьём до второго отвара, чтобы не превысить 130% токсичности)
  const durBefore = witcher.effects.find(e => e.name === "Отвар из скального тролля")?.duration?.value ?? 0;
  await ALCH.drink(witcher, whiteGull, { skipDialog: true });
  const durAfter = witcher.effects.find(e => e.name === "Отвар из скального тролля")?.duration?.value ?? 0;
  ok(durAfter === durBefore + 300, `«Белая чайка» (Медитация 5) приостановила длительность отвара (+300 мин: ${durBefore} → ${durAfter})`);

  // Отвар из куролиска удваивает эффект масла (на свежую токсичность)
  await witcher.deleteEmbeddedDocuments("ActiveEffect", witcher.effects.map(e => e.id));
  await ALCH.drink(witcher, cockatrice, { skipDialog: true, transmutate: false });
  const beastOilDoc = await getPackDoc("vedmak.alchemy", "Масло против драконидов");
  if (beastOilDoc) {
    const [dracOil] = await witcher.createEmbeddedDocuments("Item", [beastOilDoc]);
    await ALCH.applyOil(witcher, dracOil, { skipDialog: true, weaponId: wSteel.id });
    ok(wSteel.flags?.vedmak?.oilExtra?.doubleOil === true, "Отвар из куролиска выставил doubleOil на масле");
    const cockDmg = await game.vedmak.computeDamage({
      attack: mkAttack(witcher, wSteel), target: wyvern, damageType: "slashing", location: "torso", margin: 2
    });
    ok(cockDmg.parts.some(p => p.value === 10 && /куролиск/i.test(p.label)),
      "Отвар из куролиска удваивает урон масла по дракониду (+10)");
  }

  // Чёрная чайка (с Крепким желудком 6 вешает 12-часовой blackSeagull)
  await ALCH.drink(witcher, blackSeagull, { skipDialog: true });
  const bsEff = witcher.effects.find(e => e.flags?.vedmak?.blackSeagull);
  ok(bsEff?.flags?.vedmak?.blackSeagull?.ironStomach === 6, "«Чёрная чайка» активировала режим 12-часового сна с паузой DoT");

  // Альтернативные Пурга и Лес Марибора
  await witcher.deleteEmbeddedDocuments("ActiveEffect", witcher.effects.map(e => e.id));
  await game.settings.set("vedmak", "peAltBlizzard", true);
  await game.settings.set("vedmak", "peAltMaribor", true);
  await wait(60);
  const refBefore = witcher.system.stats.ref.effective;
  const staMaxBefore = witcher.system.sta.max;
  if (blizzard) {
    await ALCH.drink(witcher, blizzard, { skipDialog: true });
    const blEff = witcher.effects.find(e => /пурга/i.test(e.name));
    ok(blEff?.flags?.vedmak?.alchemy?.toxicity === 50 && witcher.system.stats.ref.effective === refBefore + 2,
      `Альтернативная «Пурга»: токс. 50% и +2 Реа сразу (${refBefore} → ${witcher.system.stats.ref.effective}, tox=${blEff?.flags?.vedmak?.alchemy?.toxicity}, active=${blEff?.active}, changes=${JSON.stringify(blEff?.system?.changes)})`);
  }
  if (maribor) {
    await ALCH.drink(witcher, maribor, { skipDialog: true });
    const mEff = witcher.effects.find(e => /марибор/i.test(e.name));
    ok(mEff?.flags?.vedmak?.alchemy?.toxicity === 50 && witcher.system.sta.max === staMaxBefore + 30,
      `Альтернативный «Лес Марибора»: токс. 50% и +30 Вын (${staMaxBefore} → ${witcher.system.sta.max})`);
  }

  /* ======================================================================== */
  /*  5. Окно настроек «Гравюра»: новые переключатели и парная карточка PE    */
  /* ======================================================================== */
  stepName("5. Окно настроек: криты хвоста/крыльев и карточка «Расширенная алхимия»");
  const settingsApp = await game.vedmak.openSettings();
  await wait(200);
  const sysTab = document.querySelector("#settings-config section[data-category='system']");
  ok(!!sysTab?.querySelector("input[name='vedmak.critTailsWings']"),
    "В настройках есть переключатель «Критические ранения хвоста и крыльев»");
  const peSpot = sysTab?.querySelector(".vd-hb-card[data-hb='performanceEnhancing']");
  ok(!!peSpot && /Опций включено: \d из 4/.test(peSpot.querySelector(".vd-hb-sum")?.textContent ?? ""),
    `Карточка «Расширенная алхимия»: переключатель и состояние 4 доп. опций (${peSpot?.querySelector(".vd-hb-sum")?.textContent})`);
  ok(peSpot.classList.contains("is-active"), "Карточка «Расширенная алхимия» подсвечена активной");
  await settingsApp.close({ animate: false });

} finally {
  if (game.settings.sheet?.rendered) await game.settings.sheet.close({ animate: false }).catch(() => {});
  for (const [k, v] of Object.entries(orig)) {
    await game.settings.set("vedmak", k, v).catch(() => {});
  }
  for (const a of createdActors) {
    await a.delete().catch(() => {});
  }
  CompendiumBrowser.clearCache();
}
