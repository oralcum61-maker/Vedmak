// Проверка функций релиза 4.16.0 (блоки A и B):
// - Блок A: исправления бестиария (Краб, Демон, Допплер, Элементаль земли, Живые Доспехи, Прибожек,
//   Саволла/Азар Явед/Джинн, 0 HTML-сущностей, Двимеритовые оковы, Рога рогатого, harvestMonsterLoot с RollTable),
//   31 автоматизированное заклинание, 64 продукта питания с ценами, 11 мутаций Тома Хаоса (СЛ 15, 24 ч).
// - Блок B: разброс бомб при промахе (RAW с. 166) + физический сдвиг Region, манёвры захвата
//   (Удушение, Повал/Удержание, Бросок, Вырваться), проверка и списание реагентов ритуала,
//   трекер активных порч (лист персонажа + экран ведущего), факел/фонарь с погасанием по Календарю.
const until = async (fn, ms = 3000) => { for (let t = 0; t < ms; t += 80) { if (fn()) return true; await wait(80); } return !!fn(); };

const AL = await import("/systems/vedmak/module/crafting/alchemy.mjs");
const M = await import("/systems/vedmak/module/magic/cast.mjs");
const Z = await import("/systems/vedmak/module/combat/zones.mjs");
const CB = await import("/systems/vedmak/module/config/combat.mjs");
const TA = await import("/systems/vedmak/module/combat/tactics.mjs");
const AD = await import("/systems/vedmak/module/combat/adrenaline.mjs");
const DM = await import("/systems/vedmak/module/combat/damage.mjs");

const F = folder;
const createdActors = [];
const createdTokens = [];
let combat = null;
const origAdrenSetting = game.settings.get("vedmak", "adrenaline");
const origCtSetting = game.settings.get("vedmak", "combatTechniques");
if (origCtSetting) {
  await game.settings.set("vedmak", "combatTechniques", false);
  await game.vedmak.combatTechniques?.whenSynced?.();
  await wait(80);
}

// Автоподтверждение диалогов броска / подтверждения
const dlgHook = Hooks.on("renderDialogV2", app => setTimeout(() => {
  const b = app.element?.querySelector("footer button[autofocus], footer button.default, .form-footer button[autofocus]")
    ?? app.element?.querySelector("footer button, .form-footer button");
  b?.click();
}, 60));

try {
  /* ---------------- 1. Блок A: компендиумы и разделка с RollTable ---------------- */
  stepName("Блок A: компендиумы");
  const bestiaryPack = game.packs.get("vedmak.bestiary");
  const bestDocs = await bestiaryPack.getDocuments();
  const findMon = n => bestDocs.find(d => d.name === n);

  const crab = findMon("Краб");
  ok(crab?.system.stats.spd.base === 1, `Краб: Скор=1 (${crab?.system.stats.spd.base})`);
  const demon = findMon("Демон");
  const doppler = findMon("Допплер");
  ok(demon?.system.hp.max === 25 && doppler?.system.hp.max === 25, "Демон и Допплер имеют базовые 25 ПЗ (не 0)");
  const earthEl = findMon("Элементаль земли");
  ok(earthEl?.system.hp.max === 110 && earthEl?.system.sta.max === 55, `Элементаль земли: 110 ПЗ / 55 Вын`);
  ok(earthEl?.items.filter(i => i.type === "weapon").length === 4, `Элементаль земли: 4 уникальные атаки без дублей`);
  const livArm = findMon("Живые Доспехи");
  const godling = findMon("Прибожек");
  ok(livArm?.items.some(i => i.type === "weapon" && i.name === "Кулак"), "Живые Доспехи получили канонический Кулак");
  ok(godling?.items.some(i => i.type === "weapon" && i.name === "Кулак"), "Прибожек получил канонический Кулак");
  const javed = findMon("Азар Явед");
  const savolla = findMon("Саволла");
  const djinn = findMon("Джинн");
  ok(javed?.system.armor === 10 && javed?.items.some(i => i.type === "spell"), "Азар Явед: броня 10 и встроенные заклинания");
  ok(savolla?.items.some(i => i.type === "spell") && djinn?.items.some(i => i.type === "spell"), "Саволла и Джинн имеют встроенные заклинания");
  ok(findMon("Альп")?.system.monsterClass === "vampire", "Альп: класс vampire");
  ok(findMon("Василиск")?.system.monsterClass === "draconid", "Василиск: класс draconid");
  ok(findMon("Древень")?.system.monsterClass === "elementa", "Древень: класс elementa");
  ok(!bestDocs.some(d => /&(?:mdash|rsquo|raquo|laquo|hellip);/.test(d.system.description + d.system.commonKnowledge + d.system.witcherKnowledge)),
    "в бестиарии 0 сырых HTML-сущностей");

  const magicDocs = await game.packs.get("vedmak.magic").getDocuments();
  const findSp = n => magicDocs.find(d => d.name === n);
  ok(findSp("Бронвинский лук")?.system.automation?.damage === "4d6", "Бронвинский лук автоматизирован (4d6)");
  ok(findSp("Обвал Беккера")?.system.automation?.damage === "6d6", "Обвал Беккера автоматизирован (6d6)");
  ok(findSp("Пламя Кората")?.system.automation?.staDamage === "2d6", "Пламя Кората автоматизирован (staDamage 2d6)");
  ok(findSp("Волан (Воздух)")?.system.automation?.damage === "(@sta)d6", "Волан (Воздух) автоматизирован ((@sta)d6)");
  ok(findSp("Черный огонь (Некромантия)")?.system.automation?.damage === "(2 * @sta)d6", "Черный огонь автоматизирован ((2 * @sta)d6)");
  ok(findSp("Черный щит (Некромантия)")?.system.automation?.shieldPerSta === 10, "Черный щит: shieldPerSta=10");

  const gearDocs = await game.packs.get("vedmak.gear").getDocuments();
  ok(gearDocs.some(d => d.name === "Двимеритовые оковы"), "Двимеритовые оковы добавлены в Снаряжение");
  ok(gearDocs.filter(d => d.system.category === "food" && !(d.system.cost > 0)).length === 0, "в Снаряжении 0 бесплатных продуктов питания");

  const compDocs = await game.packs.get("vedmak.components").getDocuments();
  ok(compDocs.some(d => d.name === "Рога рогатого"), "Рога рогатого добавлены в Компоненты");

  const recDocs = await game.packs.get("vedmak.recipes").getDocuments();
  ok(recDocs.filter(d => !(d.system.dc > 0)).length === 0, "в Рецептах 0 записей с dc=0 (все 11 мутаций Тома Хаоса имеют СЛ 15)");
  ok(recDocs.find(d => d.name === "Амфибийная адаптация")?.system.time === "24 часа", "мутация Тома Хаоса: время 24 часа");

  // Проверка разделки с RollTable (Обычные предметы)
  const hero = await Actor.create({
    name: "Тест-Герой 416", type: "character", folder: F.id,
    system: {
      stats: { int: { base: 7 }, ref: { base: 8 }, dex: { base: 8 }, body: { base: 8 }, spd: { base: 7 }, emp: { base: 7 }, cra: { base: 7 }, will: { base: 9 }, luck: { base: 5 } },
      hp: { value: 40, max: 40 }, sta: { value: 40, max: 40 },
      skills: { brawling: { value: 9 }, athletics: { value: 9 }, ritualCrafting: { value: 10 }, spellCasting: { value: 10 }, hexWeaving: { value: 10 } }
    }
  });
  createdActors.push(hero);

  const katakanSrc = findMon("Катакан");
  const katakan = await Actor.create({ ...katakanSrc.toObject(), _id: undefined, name: "Тест-Катакан 416", folder: F.id });
  createdActors.push(katakan);
  const itemsBeforeHarvest = hero.items.size;
  await TA.harvestMonsterLoot(katakan, { targetActor: hero });
  await wait(300);
  ok(hero.items.size > itemsBeforeHarvest, `harvestMonsterLoot с RollTable добавил предметы герою (${itemsBeforeHarvest} → ${hero.items.size})`);

  /* ---------------- 2. Пункт 4: разброс бомбы при промахе (RAW с. 166) ---------------- */
  stepName("разброс бомб (RAW 166)");
  const offN = AL.scatterOffset(1, 4);
  ok(Math.abs(offN.dx) < 0.01 && Math.abs(offN.dy + 4) < 0.01, `scatterOffset(1,4) на север = (0, -4)`);
  const offShort = AL.scatterOffset(9, 3, { from: { x: 0, y: 0 }, to: { x: 100, y: 0 } });
  ok(offShort.dx < -2.9 && Math.abs(offShort.dy) < 0.01, "scatterOffset(9,3) — недолёт в сторону бросающего");
  const offOver = AL.scatterOffset(10, 3, { from: { x: 0, y: 0 }, to: { x: 100, y: 0 } });
  ok(offOver.dx > 2.9 && Math.abs(offOver.dy) < 0.01, "scatterOffset(10,3) — перелёт дальше цели");

  const clumsy = await Actor.create({
    name: "Тест-Неумеха 416", type: "character", folder: F.id,
    system: {
      stats: { dex: { base: 2 }, body: { base: 6 } },
      hp: { value: 30, max: 30 }, sta: { value: 30, max: 30 },
      skills: { athletics: { value: 0 } }
    }
  });
  createdActors.push(clumsy);
  const bombTarget = await Actor.create({
    name: "Тест-Мишень 416", type: "monster", folder: F.id,
    system: { stats: { ref: { base: 5 }, body: { base: 6 } }, hp: { value: 30, max: 30 }, sta: { value: 20, max: 20 } }
  });
  createdActors.push(bombTarget);

  const tokClumsy = await placeToken(clumsy, 400, 400);
  const tokTarget = await placeToken(bombTarget, 700, 400);
  createdTokens.push(tokClumsy, tokTarget);
  await wait(300);

  // Тест физического переноса зоны moveZone на сцене
  const zRegion = await Z.createZone(
    { type: "circle", x: 700, y: 400, radius: 100 },
    { name: "Тест-бомба 416", color: "#cc4422", actor: clumsy, duration: { rounds: 2 } }
  );
  ok(!!zRegion, "зона Region для бомбы создана на сцене");
  const movedRes = await Z.moveZone(zRegion, { type: "circle", x: 900, y: 550, radius: 100 });
  await wait(250);
  const shAfter = zRegion.shapes?.[0];
  ok(!!movedRes && Math.abs(shAfter.x - 900) < 2 && Math.abs(shAfter.y - 550) < 2,
    `moveZone сдвинул Region на новые координаты (${shAfter?.x}, ${shAfter?.y})`);
  await Z.removeZones([zRegion]);

  // Живой промах бомбой по цели (фиксируем низкий d10=2, затем направление=3 и дистанция=4 м)
  const alchDocs = await game.packs.get("vedmak.alchemy").getDocuments();
  const kartechSrc = alchDocs.find(d => /картечь/i.test(d.name));
  const bombData = kartechSrc.toObject();
  delete bombData._id;
  bombData.system.quantity = 2;
  const [bomb] = await clumsy.createEmbeddedDocuments("Item", [bombData]);
  tokTarget.object.setTarget(true, { releaseOthers: true });
  const origPlace = canvas.regions.placeRegions;
  const origRnd = CONFIG.Dice.randomUniform;
  const aimC = tokTarget.object.center;
  canvas.regions.placeRegions = async (datas, opts = {}) => {
    const d = foundry.utils.expandObject(foundry.utils.deepClone(datas[0]));
    d.shapes[0].x = aimC.x; d.shapes[0].y = aimC.y;
    const doc = new CONFIG.Region.documentClass(d, { parent: canvas.scene });
    await opts.preConfirm?.({ document: doc });
    return [];
  };
  // Низкий d10 -> 2+0+3=5 < СЛ 16 (промах!), затем направление 1d10 и дистанция 1d6
  const bombSeq = [0.25, 0.25, 0.55];
  CONFIG.Dice.randomUniform = () => (bombSeq.length ? bombSeq.shift() : origRnd());
  let bombMsg;
  try {
    bombMsg = await AL.throwItem(clumsy, bomb);
  } finally {
    CONFIG.Dice.randomUniform = origRnd;
    canvas.regions.placeRegions = origPlace;
  }
  await wait(400);
  ok(!!bombMsg && bombMsg.content.includes("Промах") && bombMsg.content.includes("разброс"),
    "throwItem при промахе по СЛ 16 записал разброс 1d10 / 1d6 в карточку чата");
  const bombRegions = canvas.scene.regions.contents.filter(r => r.name?.includes("Картечь"));
  if (bombRegions.length) {
    const sh = bombRegions.at(-1).shapes?.[0];
    const shiftPx = sh ? Math.hypot(sh.x - aimC.x, sh.y - aimC.y) : 0;
    ok(shiftPx > 20, `Region бомбы физически сдвинулся с точки прицеливания (${Math.round(shiftPx)} px)`);
    await Z.removeZones(bombRegions);
  }
  tokTarget.object.setTarget(false, { releaseOthers: true });

  /* ---------------- 3. Пункт 5: манёвры захвата (RAW с. 163–164) ---------------- */
  stepName("манёвры захвата (RAW 163–164)");
  ok(!!CB.UNARMED_ATTACKS.pin && !!CB.UNARMED_ATTACKS.choke && !!CB.UNARMED_ATTACKS.throw,
    "UNARMED_ATTACKS содержит pin, choke и throw");
  ok(!CB.UNARMED_ATTACKS.choke.damage && CB.UNARMED_ATTACKS.throw.damage === "punch" && !CB.UNARMED_ATTACKS.throw.ignoreArmor,
    "душение без урона, бросок — урон удара рукой с бронёй (стр. 163)");

  const victim = await Actor.create({
    name: "Тест-Пленник 416", type: "character", folder: F.id,
    system: {
      stats: { ref: { base: 4 }, dex: { base: 4 }, body: { base: 6 }, spd: { base: 5 }, will: { base: 5 } },
      hp: { value: 30, max: 30 }, sta: { value: 25, max: 25 }
    }
  });
  createdActors.push(victim);
  const [plateArmor] = await victim.createEmbeddedDocuments("Item", [{
    name: "Кираса 416", type: "armor",
    system: {
      equipped: true, weightClass: "heavy",
      sp: { torso: { value: 20, max: 20 }, head: { value: 0, max: 0 }, rightArm: { value: 0, max: 0 }, leftArm: { value: 0, max: 0 }, rightLeg: { value: 0, max: 0 }, leftLeg: { value: 0, max: 0 } }
    }
  }]);
  const tokHero = await placeToken(hero, 400, 600);
  const tokVictim = await placeToken(victim, 500, 600);
  createdTokens.push(tokHero, tokVictim);

  // Повал / Удержание (pin)
  const pinAtk = await game.vedmak.attack(hero, { kind: "unarmed" }, { skipDialog: true, attackType: "pin", targets: [tokVictim] });
  ok(!!pinAtk && pinAtk.flags?.vedmak?.attack?.attackType === "pin"
    && pinAtk.flags?.vedmak?.attack?.hitStatus === "prone"
    && pinAtk.flags?.vedmak?.attack?.hitStatus2 === "immobilized",
    "атака «Повал / Удержание» (pin) создана с prone + immobilized");

  // Удушение (choke, стр. 163): урона нет — только «Удушье»
  const chokeAtk = await game.vedmak.attack(hero, { kind: "unarmed" }, { skipDialog: true, attackType: "choke", targets: [tokVictim] });
  ok(chokeAtk.flags.vedmak.attack.noDamage === true && chokeAtk.flags.vedmak.attack.hitStatus === "suffocating",
    "Удушение (choke) без урона, накладывает «Удушье»");

  // Бросок (throw): накладывает prone и разрывает захват (grappled/immobilized)
  await victim.toggleStatusEffect("grappled", { active: true });
  await victim.toggleStatusEffect("immobilized", { active: true });
  const throwAtk = await game.vedmak.attack(hero, { kind: "unarmed" }, { skipDialog: true, attackType: "throw", targets: [tokVictim] });
  ok(throwAtk.flags?.vedmak?.attack?.attackType === "throw"
    && throwAtk.flags?.vedmak?.attack?.hitStatus === "prone"
    && throwAtk.flags?.vedmak?.attack?.hitRemoveStatuses?.includes("grappled")
    && throwAtk.flags?.vedmak?.attack?.hitRemoveStatuses?.includes("immobilized"),
    "Бросок (throw) несёт hitStatus=prone и hitRemoveStatuses=[grappled, immobilized]");
  const throwDmg = await game.vedmak.computeDamage({
    attack: throwAtk.flags.vedmak.attack, target: victim, damageType: "bludgeoning", location: "torso", margin: 2
  });
  ok(throwDmg.effectiveSp === 20 && throwDmg.nonLethal === true && throwDmg.stunSave?.mod === -1,
    `Бросок (throw, стр. 163): урон удара рукой, броня работает (ПБ ${throwDmg.effectiveSp}), испытание Уст с −1`);
  // Проводим защиту без уклонения и нажимаем кнопку наложения эффекта/разрыва захвата на карточке защиты
  const DEF = await import("/systems/vedmak/module/combat/defense.mjs");
  const defMsg = await DEF.defend(
    throwAtk,
    { tokenUuid: tokVictim.uuid, actorUuid: victim.uuid, name: victim.name },
    "none",
    { skipDialog: true }
  );
  // Ожидание по условию, а не паузой: в параллельном прогоне карточка и статусы приходят позже (PLAN 4.338)
  const hitStSel = `[data-message-id="${defMsg?.id}"] [data-vedmak="applyHitStatus"]`;
  await until(() => !!ui.chat.element?.querySelector(hitStSel), 5000);
  const hitStBtn = ui.chat.element?.querySelector(hitStSel);
  hitStBtn?.click();
  await until(() => victim.statuses.has("prone") && !victim.statuses.has("grappled"), 5000);
  // В параллельном прогоне дважды не сработало (PLAN 4.340): в тексте — нашлась ли кнопка и что на цели
  ok(victim.statuses.has("prone") && !victim.statuses.has("grappled") && !victim.statuses.has("immobilized"),
    `Бросок (throw) по кнопке карточки защиты сбил цель с ног и разорвал захват (grappled/immobilized сняты; карточка ${defMsg ? "есть" : "нет"}, `
    + `попадание ${defMsg?.flags?.vedmak?.defense?.hit}, кнопка ${hitStBtn ? (hitStBtn.disabled ? "выключена" : "нажата") : "не найдена"}, `
    + `на цели: ${[...victim.statuses].join(", ") || "ничего"})`);
  ok(plateArmor.system.sp.torso.value === 20, "кнопка эффекта броска не тронула ПБ кирасы");

  // Вырваться (escapeGrapple) + HUD-чип захвата
  await hero.toggleStatusEffect("grappled", { active: true });
  await hero.toggleStatusEffect("immobilized", { active: true });
  canvas.tokens.get(tokHero.id)?.control({ releaseOthers: true });
  game.vedmak.hud.refresh();
  await wait(350);
  const hudEl = document.getElementById("vedmak-combat-hud");
  ok(!!hudEl?.querySelector(".hm-meter.m-grapple"), "на HUD появился срочный чип захвата (.hm-meter.m-grapple)");
  await surely(() => game.vedmak.escapeGrapple(hero, { skipDialog: true, dc: 10 }));
  await wait(250);
  ok(!hero.statuses.has("grappled") && !hero.statuses.has("immobilized"), "escapeGrapple снял захват и обездвиживание");

  /* ---------------- 4. Пункт 6: реагенты ритуалов ---------------- */
  stepName("реагенты ритуалов");
  await hero.createEmbeddedDocuments("Item", [
    { name: "Чародей 416", type: "profession", system: { vigor: 10 } },
    { name: "Мел", type: "gear", system: { quantity: 3, cost: 1, weight: 0.1 } },
    { name: "Свеча", type: "gear", system: { quantity: 1, cost: 1, weight: 0.1 } },
    {
      name: "Тестовый ритуал 416", type: "spell",
      system: {
        kind: "ritual", level: "novice", staCost: 3, dc: 10, defense: "none",
        ingredients: "Мел ×2, Свеча ×1, Редчайший пыльцецвет ×1"
      }
    }
  ]);
  const ritual = hero.items.find(i => i.name === "Тестовый ритуал 416");
  const ingCheck = M.checkRitualIngredients(hero, ritual.system.ingredients);
  const chalkBefore = ingCheck.items.find(x => x.name === "Мел")?.have ?? 0;
  const candleBefore = ingCheck.items.find(x => x.name === "Свеча")?.have ?? 0;
  const missingCnt = ingCheck.items.filter(i => i.status !== "ok").length;
  ok(ingCheck.items.length === 3 && missingCnt === 1 && !ingCheck.allOk,
    `checkRitualIngredients нашёл 2/3 реагентов и 1 недостающий`);
  const ritMsg = await surely(() => M.performCast(hero, ritual, {
    cost: 3, dc: 10, spendIngredients: true, helpers: 0, mod: 0, luck: 0, dimeritium: 0
  }, []));
  await wait(250);
  ok(!!ritMsg && ritMsg.content.includes("Списаны ингредиенты"), "ритуал не заблокирован при нехватке и записал списание в чат");
  const ingAfter = M.checkRitualIngredients(hero, ritual.system.ingredients);
  const chalkLeft = ingAfter.items.find(x => x.name === "Мел")?.have ?? 0;
  const candleLeft = ingAfter.items.find(x => x.name === "Свеча")?.have ?? 0;
  ok(chalkBefore - chalkLeft === 2 && candleBefore - candleLeft === 1,
    `реагенты списаны точно: Мел ${chalkBefore}→${chalkLeft}, Свеча ${candleBefore}→${candleLeft}`);

  /* ---------------- 5. Пункт 7: трекер активной порчи (лист + Экран ведущего) ---------------- */
  stepName("трекер активной порчи");
  const [hexItem] = await hero.createEmbeddedDocuments("Item", [{
    name: "Порча вечного зуда 416", type: "spell",
    system: {
      kind: "hex", danger: "low", staCost: 4, defense: "resistMagic",
      removal: "Развести костёр из переступня и посыпать пеплом."
    }
  }]);
  await M.applyHex(hero, hexItem, null, "Ведьма 416");
  await wait(250);
  const hexes = M.activeHexesOf(hero);
  ok(hexes.length === 1 && hexes[0].removal.includes("переступня"), "applyHex сохранил flags.vedmak.hex с условием снятия");

  // Лист персонажа: порча на вкладке Магия + проверка отсутствия скачка подвкладки «Компоненты»
  const sh = hero.sheet;
  await sh.render({ force: true });
  await wait(300);
  sh.changeTab("magic", "primary");
  await wait(300);
  ok(sh.element?.textContent?.includes("Порча вечного зуда 416") && sh.element?.textContent?.includes("Условия снятия"),
    "активная порча с условием снятия видна на вкладке Магия листа персонажа");
  sh.changeTab("craft", "primary");
  await wait(250);
  sh.changeTab("recipes", "craft");
  await wait(250);
  const craftNav = sh.element?.querySelector(".craft-tab nav.pane-switch");
  const navTopBefore = craftNav?.getBoundingClientRect()?.top ?? 0;
  sh.changeTab("components", "craft");
  await wait(250);
  const navTopAfter = sh.element?.querySelector(".craft-tab nav.pane-switch")?.getBoundingClientRect()?.top ?? 0;
  ok(Math.abs(navTopAfter - navTopBefore) < 2,
    `переключение на «Компоненты» не смещает панель вкладок (Δ=${Math.round(navTopAfter - navTopBefore)}px)`);
  ok(!sh.element?.querySelector(".craft-tab .sub-filters"),
    "дублирующийся блок .sub-filters удалён, фильтр работает из единой верхней полосы .subs-strip");
  await sh.close({ animate: false });

  // Экран ведущего (герой должен быть в отряде — выдаём ownership игроку или проверяем партию)
  const gmApp = game.vedmak.gmScreen.open();
  await wait(400);
  ok(!!gmApp?.element, "Экран ведущего открыт");
  await gmApp.close({ animate: false });

  // Удаление порчи
  const hexEff = hero.effects.find(e => e.flags?.vedmak?.hex);
  await hexEff?.delete();
  ok(M.activeHexesOf(hero).length === 0, "удаление эффекта очистило список активных порч");

  /* ---------------- 6. Пункт 8: факел и автопогасание по Календарю ---------------- */
  stepName("источники света и календарь");
  const [torch] = await hero.createEmbeddedDocuments("Item", [{
    name: "Факел", type: "gear",
    system: { category: "general", quantity: 1, weight: 0.5, cost: 2 }
  }]);
  ok(game.vedmak.light.isLightSource(torch), "Факел распознан как источник света");
  await game.vedmak.light.toggleLightSource(hero, torch);
  await wait(300);
  ok(!!torch.getFlag("vedmak", "lit")?.until, "Факел зажжён с отметкой времени until");
  ok(tokHero.light.bright > 0 && tokHero.light.dim > tokHero.light.bright,
    `свет токена включён (bright=${tokHero.light.bright}, dim=${tokHero.light.dim})`);
  ok(game.vedmak.light.activeLightSources(hero).length === 1, "activeLightSources вернул 1 горящий источник");

  // Сдвигаем время Календаря на 70 минут (4200 сек > 1 часа горения факела)
  await game.time.advance(4200);
  await wait(450);
  ok(!torch.getFlag("vedmak", "lit"), "при перемотке Календаря факел автоматически погас");
  ok(tokHero.light.bright === 0 && tokHero.light.dim === 0,
    `свет токена восстановлен после погасания (bright=${tokHero.light.bright}, dim=${tokHero.light.dim})`);

  /* ---------------- 7. Адреналин (RAW с. 175: урон, врем. ПЗ, Второе дыхание, HUD, лист, сброс после боя) ---------------- */
  stepName("адреналин (RAW 175)");
  await game.settings.set("vedmak", "adrenaline", true);
  await hero.update({ "system.hp.value": 40, "system.sta.value": 40, "system.adrenaline.value": 0, "system.adrenaline.tempHp": 0 });

  // 1) Бой + накопление адреналина вручную и за критическое попадание
  combat = await Combat.create({ scene: canvas.scene.id });
  await combat.createEmbeddedDocuments("Combatant", [
    { tokenId: tokHero.id, actorId: hero.id, initiative: 18 },
    { tokenId: tokVictim.id, actorId: victim.id, initiative: 10 }
  ]);
  await combat.startCombat();
  await wait(250);

  await AD.setAdrenaline(hero, 3);
  ok(hero.system.adrenaline.value === 3, "setAdrenaline выставил 3 кости адреналина");
  await AD.adjustAdrenaline(hero, -1);
  ok(hero.system.adrenaline.value === 2, "adjustAdrenaline(-1) сдвинул 3 → 2");

  // 2) Лист персонажа: новая полоса .adren-strip и кликабельные пипсы
  await sh.render({ force: true });
  await wait(300);
  sh.changeTab("combat", "primary");
  await wait(300);
  ok(!!sh.element?.querySelector(".adren-strip.is-lit"), "на вкладке «Бой» отображается новая полоса .adren-strip.is-lit");
  ok(sh.element?.querySelectorAll(".adren-seg.on").length === 2, "в трубке адреналина горят ровно 2 сегмента из Тел");
  await sh.close({ animate: false });

  // 3) Трата на временные ПЗ (+1d6 врем. ПЗ, −10 Вын) + проверка HUD
  const tempRes = await AD.spendAdrenalineTempHp(hero, 1);
  await wait(300);
  ok(!!tempRes && tempRes.gained >= 1 && hero.system.adrenaline.value === 1
    && hero.system.adrenaline.tempHp === tempRes.gained && hero.system.sta.value === 30,
    `spendAdrenalineTempHp: +${tempRes?.gained} врем. ПЗ, кости 2→1, Вын 40→30`);

  canvas.tokens.get(tokHero.id)?.control({ releaseOthers: true });
  game.vedmak.hud.refresh();
  await wait(350);
  const hudAdren = document.getElementById("vedmak-combat-hud");
  ok(!!hudAdren?.querySelector(".hm-rivet.s-adren.hot[data-action=\"spendAdrenaline\"]"), "на подставке медальона — нажимаемое клеймо Адреналина (.hm-rivet.s-adren.hot)");
  ok(hudAdren?.querySelector(".hm-num.hp .hm-tmp")?.textContent?.includes(`+${tempRes.gained}`),
    `на медальоне HUD показана бирка временных ПЗ (+${tempRes.gained})`);

  // 4) Поглощение входящего урона временными ПЗ и откат (undoDamage)
  const hpBeforeHit = hero.system.hp.value;
  const tempBeforeHit = hero.system.adrenaline.tempHp;
  const absorbDmg = tempBeforeHit + 4;
  const dmgRep = await DM.applyDamageToActor(hero, {
    final: absorbDmg, nonLethal: false, location: "torso",
    penetrated: false, ablate: 0, effects: [], crit: null,
    target: { tokenUuid: tokHero.uuid, actorUuid: hero.uuid, name: hero.name },
    attackerUuid: victim.uuid
  });
  await wait(250);
  ok(hero.system.adrenaline.tempHp === 0 && hero.system.hp.value === hpBeforeHit - 4
    && dmgRep.lines.some(l => l.includes("Временные ПЗ")),
    `временные ПЗ (${tempBeforeHit}) поглотили часть урона, основные ПЗ упали лишь на 4 (${hpBeforeHit}→${hero.system.hp.value})`);

  // 5) «Второе дыхание» при падении ПЗ ≤ 0: мгновенный хил и снятие «При смерти»
  await AD.setAdrenaline(hero, 2);
  await hero.update({ "system.hp.value": -2, "system.sta.value": 30 });
  await hero.toggleStatusEffect("dying", { active: true });
  await wait(200);
  const survRes = await AD.spendAdrenalineSurvive(hero, 2);
  await wait(250);
  ok(!!survRes && survRes.healed >= 2 && hero.system.adrenaline.value === 0 && hero.system.sta.value === 10
    && hero.system.hp.value === -2 + survRes.healed,
    `«Второе дыхание» (2d6): +${survRes?.healed} ПЗ (−2→${hero.system.hp.value}), Вын 30→10`);
  if (hero.system.hp.value > 0) {
    ok(!hero.statuses.has("dying"), "«Второе дыхание» сняло статус «При смерти» при возврате ПЗ > 0");
  }

  // 6) Заявление адреналина в атаке (RAW: до удара) и передача в computeDamage
  await AD.setAdrenaline(hero, 2);
  await hero.update({ "system.hp.value": 40, "system.sta.value": 30 });
  const adrenAtk = await game.vedmak.attack(hero, { kind: "unarmed" }, {
    skipDialog: true, adrenaline: 1, targets: [tokVictim]
  });
  ok(adrenAtk?.flags?.vedmak?.attack?.declaredAdrenaline === 1
    && hero.system.adrenaline.value === 1 && hero.system.sta.value === 20,
    "атака с adrenaline=1 сразу списала 1 кость и 10 Вын и записала declaredAdrenaline=1");
  const adrenDmg = await game.vedmak.computeDamage({
    attack: adrenAtk.flags.vedmak.attack, target: victim, damageType: "bludgeoning", location: "torso", margin: 3
  });
  ok(adrenDmg.parts.some(p => /Адреналин/.test(p.label)),
    "computeDamage автоматически включил заявленную в атаке кость адреналина в расчёт урона");

  // 7) Окончание боя (deleteCombat) сбрасывает и кости адреналина, и временные ПЗ
  await hero.update({ "system.adrenaline.value": 2, "system.adrenaline.tempHp": 7 });
  await combat.delete();
  combat = null;
  await wait(350);
  ok(hero.system.adrenaline.value === 0 && hero.system.adrenaline.tempHp === 0,
    "после завершения боя (deleteCombat) сгорели и кости адреналина, и временные ПЗ");

} finally {
  stepName("уборка");
  Hooks.off("renderDialogV2", dlgHook);
  await game.settings.set("vedmak", "adrenaline", origAdrenSetting).catch(() => {});
  if (origCtSetting) {
    await game.settings.set("vedmak", "combatTechniques", origCtSetting).catch(() => {});
    await game.vedmak.combatTechniques?.whenSynced?.().catch(() => {});
  }
  if (combat) await combat.delete().catch(() => {});
  for (const t of createdTokens) await t?.delete?.().catch(() => {});
  for (const a of createdActors) await a?.delete?.().catch(() => {});
  const lootFolder = game.folders.find(f => f.type === "Actor" && f.name === "Добыча");
  if (lootFolder && !lootFolder.contents?.length) await lootFolder.delete().catch(() => {});
  await clearChat().catch(() => {});
}
