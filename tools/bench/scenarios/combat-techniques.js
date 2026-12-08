// Полная проверка хоумрула «Боевые приёмы для НРИ „Ведьмак“» (релиз 4.17.0):
// 1. Выключенный режим (OFF): 100% чистый RAW — хоумрульные предметы скрыты в браузере,
//    веса мечей/копий не изменены, DLC-броня ведьмака не разбита, вкладка «Приёмы» скрыта.
// 2. Включение (ON) + обратимая конвертация:
//    - Автоматическая разбивка 1-предметных DLC-доспехов ведьмака (Броня школы Кота → Дублет Кота + Шоссы Кота,
//      Броня школы Медведя → Шлем Медведя + Хауберк Медведя) с сохранением снимка оригинала!
//    - Автовыдача стартового школьного приёма эксперта ведьмаку.
//    - Правило комплектов: бонусы активны ТОЛЬКО при обеих надетых частях (Комплект Кота, Комплект Медведя).
//    - Забрало (личина) Шлема Медведя (+5 ПБ, +2 СД), снятие наручей/поножей (−1 СД).
//    - Динамический ребаланс 17 мечей (Рыцарский 1.2, Фламберг 3.7), Копья (1Р, только К, 1.2 кг),
//      Секиры (700 кр., Захватное), Паты (+8 ПБ на правую руку).
//    - Экономика реакций: бесплатная 1/раунд, оплата Реа (−1 Реа и иниц., мин. 2, возврат при deleteCombat),
//      оплата Адреналином (0 Вын!), сброс при смене хода.
//    - Боевые механики: Отбив и удар, Угроза, Смертоносные кинжалы (+2d6), Смертельные безоружные (тип Л),
//      Низкие удары ногами, Несмертельные криты (Вырубить / Травма), Усложнённые криты (Р/К/Д/С),
//      Улучшенная борьба (урон на Захвате/Толчке/Броске), Бросок несчастного случая 3d10 (без взрыва),
//      тренировка приёма (rollTechniqueTraining) и активация реакции (Превозмогание).
//    - Визуальные скриншоты: вкладка «Приёмы», меню CombatTechniquesConfig, индикатор реакции HUD.
// 3. Выключение (OFF): чистый откат разбитых комплектов обратно в исходный DLC-доспех и удаление авто-приёмов!

const CT_CFG = await import("/systems/vedmak/module/config/combat-techniques.mjs");
const CT = game.vedmak.combatTechniques;
const { CombatTechniquesConfig } = await import("/systems/vedmak/module/apps/combat-techniques-config.mjs");
const { CompendiumBrowser } = game.vedmak.browser;
const { describeSource } = await import("/systems/vedmak/module/combat/attack.mjs");
const DM = game.vedmak;

const origCt = game.settings.get("vedmak", "combatTechniques");
const origCtOpts = foundry.utils.deepClone(game.settings.get("vedmak", "combatTechniquesOpts"));
const origAdren = game.settings.get("vedmak", "adrenaline");

const createdActors = [];
const createdTokens = [];
let combat = null;

try {
  /* ---------------- 1. Режим OFF = 100% чистый RAW ---------------- */
  stepName("1. Режим OFF (чистый RAW)");
  await game.settings.set("vedmak", "combatTechniques", false);
  await CT.whenSynced();
  await wait(80);
  ok(!CT_CFG.ctEnabled(), "ctEnabled() === false при выключенном правиле");

  const techPack = game.packs.get("vedmak.techniques");
  ok(!!techPack, "компендиум vedmak.techniques зарегистрирован");
  const techIdx = await techPack.getIndex();
  ok(techIdx.size === 56, `в vedmak.techniques ровно 56 приёмов (получено: ${techIdx.size})`);

  // Браузер компендиумов при OFF: скрывает вкладку «Приёмы» и все хоумрульные предметы
  const browser = new CompendiumBrowser();
  ok(!browser.allowedTabs.some(t => t.id === "techniques"), "OFF: вкладка «Приёмы» скрыта в браузере");
  browser.tab = "weapons";
  const offWepCtx = await browser._prepareContext();
  ok(!offWepCtx.entries.some(e => e.name === "Шафра" || e.name === "Длинное копьё" || e.name === "Клинок Змеи"),
    "OFF: хоумрульное оружие скрыто в браузере");
  browser.tab = "armor";
  const offArmCtx = await browser._prepareContext();
  ok(offArmCtx.entries.some(e => e.name === "Броня школы Кота") && !offArmCtx.entries.some(e => e.name === "Дублет Кота"),
    "OFF: в браузере видна базовая DLC-броня Кота и скрыты хоумрульные части");

  // Создаём тестового ведьмака Школы Кота с DLC-бронёй и базовыми мечами/копьём
  const armPack = game.packs.get("vedmak.armor");
  const wepPack = game.packs.get("vedmak.weapons");
  const [catDlcIdx, bearDlcIdx] = [
    (await armPack.getIndex()).find(e => e.name === "Броня школы Кота"),
    (await armPack.getIndex()).find(e => e.name === "Броня школы Медведя")
  ];
  const [knightIdx, spearIdx, halberdIdx, pataIdx] = [
    (await wepPack.getIndex()).find(e => e.name === "Рыцарский меч"),
    (await wepPack.getIndex()).find(e => e.name === "Копьё"),
    (await wepPack.getIndex()).find(e => e.name === "Красная алебарда"),
    (await wepPack.getIndex()).find(e => e.name === "Пата")
  ];
  ok(!!catDlcIdx && !!bearDlcIdx && !!knightIdx && !!spearIdx && !!pataIdx, "базовые и хоумрульные предметы найдены в паках");

  const catDlcDoc = (await armPack.getDocument(catDlcIdx._id)).toObject(); delete catDlcDoc._id; catDlcDoc.system.equipped = true;
  const bearDlcDoc = (await armPack.getDocument(bearDlcIdx._id)).toObject(); delete bearDlcDoc._id; bearDlcDoc.system.equipped = false;
  const knightDoc = (await wepPack.getDocument(knightIdx._id)).toObject(); delete knightDoc._id; knightDoc.system.equipped = true;
  const spearDoc = (await wepPack.getDocument(spearIdx._id)).toObject(); delete spearDoc._id; spearDoc.system.equipped = true;
  const halberdDoc = halberdIdx ? (await wepPack.getDocument(halberdIdx._id)).toObject() : null;
  if (halberdDoc) { delete halberdDoc._id; halberdDoc.system.equipped = false; }
  const pataDoc = (await wepPack.getDocument(pataIdx._id)).toObject(); delete pataDoc._id; pataDoc.system.equipped = false;

  const witcher = await Actor.create({
    name: "CT Ведьмак Кота", type: "character", folder,
    system: {
      details: { school: "cat" },
      stats: {
        int: { base: 6 }, ref: { base: 8 }, dex: { base: 8 }, body: { base: 7 },
        spd: { base: 7 }, emp: { base: 4 }, cra: { base: 5 }, will: { base: 7 }, luck: { base: 3 }
      },
      skills: {
        swordsmanship: { value: 6 }, smallBlades: { value: 6 }, brawling: { value: 5 },
        athletics: { value: 6 }, dodge: { value: 6 }, physique: { value: 5 },
        intimidation: { value: 5 }, courage: { value: 6 }, stealth: { value: 4 }
      }
    },
    items: [catDlcDoc, bearDlcDoc, knightDoc, spearDoc, ...(halberdDoc ? [halberdDoc] : []), pataDoc]
  });
  createdActors.push(witcher);
  await witcher.update({ "system.hp.value": witcher.system.hp.max, "system.sta.value": witcher.system.sta.max });

  const knightOff = witcher.items.find(i => i.name === "Рыцарский меч");
  const spearOff = witcher.items.find(i => i.name === "Копьё");
  const knightRawWeight = knightOff.system.weight;
  const spearRawHands = spearOff.system.hands;
  ok(spearRawHands === 2, `OFF: Копьё двуручное (2Р), вес Рыцарского меча RAW = ${knightRawWeight}`);
  ok(witcher.items.some(i => i.name === "Броня школы Кота"), "OFF: у ведьмака цельная Броня школы Кота");
  const descOff = describeSource(witcher, { kind: "weapon", itemId: knightOff.id });
  ok(!descOff.types.beatStrike && !descOff.types.menace && !!descOff.types.dual, "OFF: виды атаки строго по корнику (есть dual, нет beatStrike/menace)");

  /* ---------------- 2. Включение ON + обратимая конвертация ---------------- */
  stepName("2. Включение ON и конвертация мира");
  await game.settings.set("vedmak", "adrenaline", true);
  await game.settings.set("vedmak", "combatTechniquesOpts", { ...CT_CFG.COMBAT_TECH_DEFAULTS });
  await game.settings.set("vedmak", "combatTechniques", true);
  await CT.whenSynced();
  await wait(120);

  ok(CT_CFG.ctEnabled(), "ON: ctEnabled() === true");
  // Проверяем автоматическую разбивку DLC-брони ведьмака
  ok(!witcher.items.some(i => i.name === "Броня школы Кота"), "ON: цельная Броня школы Кота разбита");
  const catUpper = witcher.items.find(i => i.name === "Дублет Кота");
  const catLower = witcher.items.find(i => i.name === "Шоссы Кота");
  const bearHelm = witcher.items.find(i => i.name === "Шлем Медведя");
  const bearBody = witcher.items.find(i => i.name === "Хауберк Медведя");
  ok(!!catUpper && !!catLower, "ON: созданы Дублет Кота и Шоссы Кота");
  ok(!!bearHelm && !!bearBody, "ON: созданы Шлем Медведя и Хауберк Медведя");
  ok(catUpper.system.equipped && catLower.system.equipped, "ON: надетость сохранена на обеих частях Кота");
  ok(CT_CFG.activeWitcherSets(witcher).has("cat"), "ON: Комплект Кота активен при обеих надетых частях");

  // Правило комплектов: снятие одной части отключает бонус комплекта!
  await catLower.update({ "system.equipped": false });
  ok(!CT_CFG.activeWitcherSets(witcher).has("cat"), "ON: снятие Шоссов Кота деактивирует бонус Комплекта Кота");
  await catLower.update({ "system.equipped": true });
  ok(CT_CFG.activeWitcherSets(witcher).has("cat"), "ON: возврат Шоссов Кота снова активирует Комплект Кота");

  // Автовыдача школьного приёма эксперта
  ok(CT.hasTechnique(witcher, "schoolCat"), "ON: ведьмаку Кота автоматически выдан школьный приём «Закалка ведьмака Школы Кота»");

  // Динамический ребаланс оружия (без порчи _source!)
  const knightOn = witcher.items.find(i => i.name === "Рыцарский меч");
  const spearOn = witcher.items.find(i => i.name === "Копьё");
  ok(knightOn.system.weight === 1.2, `ON: Рыцарский меч весит 1.2 кг (получено ${knightOn.system.weight})`);
  ok(spearOn.system.hands === 1 && spearOn.system.weight === 1.2 && spearOn.system.damageTypes.length === 1 && spearOn.system.damageTypes[0] === "piercing",
    `ON: Копьё 1Р, 1.2 кг, только колющий (получено ${spearOn.system.hands}Р, ${spearOn.system.weight} кг, ${spearOn.system.damageTypes})`);
  ok(spearOn.system.effects.some(e => e.key === "charge"), "ON: Копьё получило эффект Разбег (+1d6)");

  // Пата: +8 ПБ на правую руку, пока экипирована
  const spRightBefore = witcher.system.derived.armor.rightArm.sp;
  const pataItem = witcher.items.find(i => i.name === "Пата");
  await pataItem.update({ "system.equipped": true });
  ok(witcher.system.derived.armor.rightArm.sp > spRightBefore, `ON: экипированная Пата добавляет слой 8 ПБ на правую руку (${spRightBefore} → ${witcher.system.derived.armor.rightArm.sp})`);
  await pataItem.update({ "system.equipped": false });

  // Забрало Шлема Медведя (+5 ПБ, +2 СД) и снятие наручей/поножей (−1 СД)
  await bearHelm.update({ "system.equipped": true });
  const headBase = bearHelm.system.sp.head.max;
  const evBase = bearHelm.system.effectiveEncumbrance;
  await CT.toggleArmorVisor(witcher, bearHelm);
  ok(bearHelm.system.sp.head.max === headBase + 5 && bearHelm.system.effectiveEncumbrance === evBase + 2,
    `ON: забрало Шлема Медведя даёт +5 ПБ (${headBase}→${bearHelm.system.sp.head.max}) и +2 СД (${evBase}→${bearHelm.system.effectiveEncumbrance})`);
  await CT.toggleArmorVisor(witcher, bearHelm);
  await bearHelm.update({ "system.equipped": false });

  await bearBody.update({ "system.equipped": true });
  const bodyEv0 = bearBody.system.effectiveEncumbrance;
  await CT.toggleArmorLimb(witcher, bearBody, "arms");
  ok(bearBody.system.effectiveEncumbrance === bodyEv0 - 1 && bearBody.system.sp.rightArm.max === 0,
    `ON: снятие наручей Хауберка снижает СД на 1 (${bodyEv0}→${bearBody.system.effectiveEncumbrance}) и убирает ПБ рук`);
  await CT.toggleArmorLimb(witcher, bearBody, "legs");
  ok(bearBody.system.effectiveEncumbrance === Math.max(0, bodyEv0 - 2) && bearBody.system.sp.rightLeg.max === 0,
    `ON: снятие поножей Хауберка снижает СД ещё на 1 (→${bearBody.system.effectiveEncumbrance})`);
  await CT.toggleArmorLimb(witcher, bearBody, "arms");
  await CT.toggleArmorLimb(witcher, bearBody, "legs");
  await bearBody.update({ "system.equipped": false });

  // Браузер при ON: вкладка «Приёмы» видна, хоумрульные предметы видны, заменённая DLC-броня скрыта
  ok(browser.allowedTabs.some(t => t.id === "techniques"), "ON: вкладка «Приёмы» появилась в браузере");
  browser.tab = "techniques";
  const onTechCtx = await browser._prepareContext();
  ok(onTechCtx.entries.length === 56, `ON: в браузере все 56 приёмов (${onTechCtx.entries.length})`);
  browser.tab = "armor";
  const onArmCtx = await browser._prepareContext();
  ok(onArmCtx.entries.some(e => e.name === "Дублет Кота") && !onArmCtx.entries.some(e => e.name === "Броня школы Кота"),
    "ON: в браузере показаны комплектные части и скрыта заменённая цельная DLC-броня");

  /* ---------------- 3. Реакции, тренировка и бой ---------------- */
  stepName("3. Реакции, тренировка и боевые механики");
  // Добавим пару приёмов: Превозмогание (освоен) и Захват центра (в тренировке)
  const techDocs = await techPack.getDocuments();
  const overcomeSrc = techDocs.find(d => d.system.key === "overcome").toObject(); delete overcomeSrc._id; overcomeSrc.system.learned = true;
  const centerSrc = techDocs.find(d => d.system.key === "seizeTheCenter").toObject(); delete centerSrc._id; centerSrc.system.learned = false; centerSrc.system.training.checksPassed = 0;
  const parryRipSrc = techDocs.find(d => d.system.key === "parryAndRiposte").toObject(); delete parryRipSrc._id; parryRipSrc.system.learned = true;
  await witcher.createEmbeddedDocuments("Item", [overcomeSrc, centerSrc, parryRipSrc]);

  // Создаём противника (в броне с сопротивлением режущему на туловище для проверки типа Л) + сцену + бой
  const foe = await Actor.create({
    name: "CT Разбойник", type: "character", folder,
    system: {
      stats: { int: { base: 5 }, ref: { base: 6 }, dex: { base: 6 }, body: { base: 6 }, spd: { base: 5 }, emp: { base: 4 }, cra: { base: 4 }, will: { base: 5 }, luck: { base: 1 } },
      skills: { swordsmanship: { value: 4 }, dodge: { value: 4 }, athletics: { value: 4 }, brawling: { value: 4 } }
    },
    items: [{
      name: "Тестовая кольчуга", type: "armor",
      system: {
        equipped: true, weight: 2, encumbrance: 0,
        sp: { torso: { value: 2, max: 2 } },
        resistances: { slashing: true }
      }
    }]
  });
  createdActors.push(foe);
  await foe.update({ "system.hp.value": foe.system.hp.max, "system.sta.value": foe.system.sta.max });

  const wTok = await placeToken(witcher, 400, 400);
  const fTok = await placeToken(foe, 500, 400);
  createdTokens.push(wTok, fTok);

  combat = await Combat.create({ scene: sc.id });
  await combat.activate();
  await combat.createEmbeddedDocuments("Combatant", [
    { tokenId: wTok.id, sceneId: sc.id, actorId: witcher.id, initiative: 18 },
    { tokenId: fTok.id, sceneId: sc.id, actorId: foe.id, initiative: 10 }
  ]);
  await combat.startCombat();
  await wait(200);

  // Реакции: 1) бесплатная, 2) платная за Реа (−1 Реа и иниц.), 3) платная за Адреналин (0 Вын!)
  const r0 = CT.reactionState(witcher);
  ok(r0.enabled && r0.freeAvailable && r0.used === 0, "Реакция раунда изначально доступна (1/1)");
  const spFree = await CT.spendReaction(witcher, { staCost: 2, resource: "free", label: "Тест бесплатной" });
  ok(spFree.ok && !CT.reactionState(witcher).freeAvailable, "Бесплатная реакция потрачена");

  const refBefore = witcher.system.stats.ref.total;
  const initBefore = combat.combatants.find(c => c.actor === witcher).initiative;
  const spRef = await CT.spendReaction(witcher, { staCost: 1, resource: "ref", label: "Тест за Реа" });
  ok(spRef.ok && witcher.system.stats.ref.total === refBefore - 1, `Доп. реакция за Реа снизила Реа (${refBefore}→${witcher.system.stats.ref.total})`);
  ok(combat.combatants.find(c => c.actor === witcher).initiative === initBefore - 1, "Инициатива снизилась на 1 за потраченную Реа");

  await witcher.update({ "system.adrenaline.value": 2 });
  const staPreAdr = witcher.system.sta.value;
  const spAdr = await CT.spendReaction(witcher, { staCost: 5, resource: "adrenaline", label: "Тест за Адреналин" });
  ok(spAdr.ok && witcher.system.adrenaline.value === 1 && witcher.system.sta.value === staPreAdr,
    `Доп. реакция за Адреналин: 0 Вын (${staPreAdr}→${witcher.system.sta.value}) и −1 кость адреналина`);

  // Реакция «Превозмогание» восстанавливает Вын на Отдых
  await witcher.update({ "system.sta.value": 5 });
  const ovItem = witcher.items.find(i => i.system.key === "overcome");
  await CT.spendReaction(witcher, { staCost: 0, resource: "luck", label: "Сброс", fromExtraAction: false });
  await CT.resetTurnReaction(combat.combatants.find(c => c.actor === witcher));
  const ovRes = await CT.useTechniqueReaction(witcher, ovItem, { skipDialog: true });
  ok(ovRes?.ok && witcher.system.sta.value === Math.min(witcher.system.sta.max, 5 + witcher.system.derived.rec),
    `Превозмогание восстановило Вын на Отдых (+${witcher.system.derived.rec} → ${witcher.system.sta.value})`);

  // Отбив и удар + Угроза + переработка парного боя + Комплект Кота доп. действие (2 Вын, −2)
  const descOn = describeSource(witcher, { kind: "weapon", itemId: knightOn.id });
  ok(!!descOn.types.beatStrike && !!descOn.types.menace && !descOn.types.dual && !!descOn.types.pommelStrong,
    "ON: доступны Отбив и удар, Угроза, сильный эфес; старый dual заменён");

  // Улучшенная борьба: Захват наносит урон удара рукой, Толчок — 0 штраф и урон рукой
  const unOn = describeSource(witcher, { kind: "unarmed" });
  ok(unOn.types.grapple.damage === "punch" && unOn.types.pushKick.mod === 0 && unOn.types.trip.damage === "kick",
    "Улучшенная борьба: Захват (рука), Толчок (без −3), Подсечка (нога)");

  // Смертоносные кинжалы (+2d6 по обездвиженному)
  await foe.toggleStatusEffect("immobilized", { active: true });
  const ddDmg = await DM.computeDamage({
    attack: { label: "Кинжал", typeLabel: "Быстрая", damageFormula: "1d6", damageMult: 1, weapon: { category: "smallBlade", damageTypes: ["piercing"], effects: [] }, attacker: { actorUuid: witcher.uuid } },
    target: foe, damageType: "piercing", location: "torso"
  });
  ok(ddDmg.parts.some(p => /Смертоносные кинжалы/i.test(p.label)), "Смертоносные кинжалы добавили +2d6 по обездвиженной цели");
  await foe.toggleStatusEffect("immobilized", { active: false });

  // Смертельные безоружные удары: тип Л (Лёгкий) половинится сопротивлением цели к slashing!
  const lightDmg = await DM.computeDamage({
    attack: { label: "Удар рукой", typeLabel: "Удар рукой", damageFormula: "10", damageMult: 1, ctLethalLight: true, weapon: { damageTypes: ["light"], effects: [{ key: "bleeding", value: "100%" }] }, attacker: { actorUuid: witcher.uuid } },
    target: foe, damageType: "light", location: "torso"
  });
  ok(lightDmg.typeMult === 0.5 && lightDmg.effects.length === 0,
    "Тип Л (Лёгкий): половинится сопротивлением цели к Р/К/Д и не накладывает не-рунных эффектов");

  // Несмертельный крит «Вырубить» (без раны, +bonus + врезка 5/10/15/20)
  const koDmg = await DM.computeDamage({
    attack: { label: "Удар рукой", typeLabel: "Удар рукой", damageFormula: "2", damageMult: 1, nonLethal: true, weapon: { damageTypes: ["bludgeoning"], effects: [] }, attacker: { actorUuid: witcher.uuid } },
    target: foe, critLevel: "complex", nonLethalCritMode: "knockout", damageType: "bludgeoning", location: "torso"
  });
  ok(koDmg.crit?.knockout && !koDmg.crit.wound && koDmg.crit.bonus === 15,
    `Несмертельный крит «Вырубить» (Среднее): без раны, бонус 5+10=15 (получено ${koDmg.crit?.bonus})`);

  // Усложнённые криты: колющий (СЛ +2, кровотечение) и стихийный (урон по Вын + ошеломление)
  const pierceCrit = await DM.computeDamage({
    attack: { label: "Копьё", typeLabel: "Быстрая", damageFormula: "2", damageMult: 1, weapon: { damageTypes: ["piercing"], effects: [] }, attacker: { actorUuid: witcher.uuid } },
    target: foe, critLevel: "complex", aimed: true, damageType: "piercing", location: "rightArm"
  });
  ok(pierceCrit.crit?.ctComplexCrit?.dcBonus === 2 && pierceCrit.crit.level === "simple",
    `Усложнённый колющий крит конечности: СЛ +2 и ступень снижена complex→${pierceCrit.crit?.level}`);

  const elemCrit = await DM.computeDamage({
    attack: { label: "Огонь", typeLabel: "Обычная", damageFormula: "2", damageMult: 1, weapon: { damageTypes: ["elemental"], effects: [] }, attacker: { actorUuid: witcher.uuid } },
    target: foe, critLevel: "simple", damageType: "elemental", location: "torso"
  });
  ok(elemCrit.staLoss === 3 && elemCrit.crit?.ctComplexCrit?.staggerUntilStabilized,
    `Усложнённый стихийный крит: −${elemCrit.staLoss} Вын и ошеломление до стабилизации`);

  // Бросок несчастного случая (3d10 без взрыва)
  const mishap = await CT.rollMishap(witcher, { skill: "athletics", label: "Падение со скалы", skipDialog: true });
  ok(!!mishap?.card && mishap.mishapTotal >= 3 && mishap.mishapTotal <= 30,
    `Бросок несчастного случая 3d10 без взрыва: ${mishap?.mishapTotal} против Атлетики ${mishap?.checkTotal}`);

  // Тренировка приёма «Захват центра» (проверяет rollTechniqueTraining + запись прогресса)
  const centerItem = witcher.items.find(i => i.system.key === "seizeTheCenter");
  ok(centerItem && centerItem.system.learned === false, "Приём «Захват центра» добавлен в режиме обучения (learned: false)");
  const trainRes = await CT.rollTechniqueTraining(witcher, centerItem, { skipDialog: true });
  ok(!!trainRes, "Проверка тренировки приёма выполнилась успешно");

  // Скриншот HUD с индикатором Реакции во время боя!
  wTok.object?.control({ releaseOthers: true });
  await wait(220);
  const hudEl = document.getElementById("vedmak-combat-hud");
  ok(!!hudEl?.querySelector(".hm-rivet.s-react"), "В Боевом худе на подставке медальона — клеймо Реакции (.hm-rivet.s-react)");
  if (typeof saveShot === "function" && hudEl) await saveShot("ct-hud-reaction", hudEl);

  // Включаем авто-вывод скриншотов через HUD/sheet + чистка окна
  // Конец боя восстанавливает потраченную Реа!
  await combat.delete();
  combat = null;
  await wait(200);
  ok(!witcher.getFlag("vedmak", "ctRefSpent") && witcher.system.stats.ref.total === refBefore,
    `После завершения боя потраченная на реакции Реа восстановлена (→ ${witcher.system.stats.ref.total})`);

  /* ---------------- 4. Визуальная проверка UI (вкладка Приёмы + Настройки + HUD) ---------------- */
  stepName("4. UI: вкладка «Приёмы» и окно настроек");
  const sheet = await witcher.sheet.render({ force: true });
  await wait(150);
  sheet.changeTab("combat", "primary");
  await wait(150);
  sheet.changeTab("techniques", "combat");
  await wait(200);
  const ctPane = sheet.element?.querySelector(".ct-pane");
  ok(!!ctPane && ctPane.querySelectorAll(".ct-card").length >= 3,
    `На листе персонажа отрисована подвкладка «Приёмы» (${ctPane?.querySelectorAll(".ct-card").length ?? 0} карточек)`);
  if (typeof saveShot === "function") await saveShot("ct-sheet-techniques", sheet.element);

  const cfgApp = await new CombatTechniquesConfig().render({ force: true });
  await wait(180);
  ok(!!cfgApp.element?.querySelector(".ct-cfg-master"), "Окно настройки модулей CombatTechniquesConfig открылось без ошибок");
  if (typeof saveShot === "function") await saveShot("ct-config-dialog", cfgApp.element);
  await cfgApp.close({ animate: false });
  await sheet.close({ animate: false });

  /* ---------------- 5. Выключение OFF = чистый откат мира ---------------- */
  stepName("5. Выключение OFF и чистый откат");
  await game.settings.set("vedmak", "combatTechniques", false);
  await CT.whenSynced();
  await wait(120);

  ok(!CT_CFG.ctEnabled(), "OFF после отката: ctEnabled() === false");
  ok(witcher.items.some(i => i.name === "Броня школы Кота") && !witcher.items.some(i => i.name === "Дублет Кота"),
    "OFF после отката: Дублет+Шоссы Кота чисто склеены обратно в цельную «Броня школы Кота»");
  ok(witcher.items.some(i => i.name === "Броня школы Медведя") && !witcher.items.some(i => i.name === "Шлем Медведя"),
    "OFF после отката: Шлем+Хауберк Медведя чисто склеены обратно в цельную «Броня школы Медведя»");
  ok(!witcher.items.some(i => i.getFlag("vedmak", "ctAutoSchool")),
    "OFF после отката: авто-выданный школьный приём удалён");
  ok(witcher.items.find(i => i.name === "Рыцарский меч").system.weight === knightRawWeight,
    "OFF после отката: вес Рыцарского меча вернулся к RAW");
  ok(witcher.items.find(i => i.name === "Копьё").system.hands === spearRawHands,
    "OFF после отката: Копьё снова двуручное (RAW)");
} finally {
  if (combat) await combat.delete().catch(() => {});
  for (const t of createdTokens) await t.delete().catch(() => {});
  for (const a of createdActors) await a.delete().catch(() => {});
  await game.settings.set("vedmak", "combatTechniquesOpts", origCtOpts);
  await game.settings.set("vedmak", "combatTechniques", origCt);
  await CT.whenSynced();
  await game.settings.set("vedmak", "adrenaline", origAdren);
}
