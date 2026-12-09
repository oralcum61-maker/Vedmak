// Сценарий 4.289: Блок #4 (Доска заказов и фракции), Блок #5 (Умная лавка и заказы ремесленникам),
// Блок #6 (Механики «Тома Хаоса»: Лей-линии, 14 Магических даров, Неупокоенные духи, Гоэтия).

const CB = await import("/systems/vedmak/module/campaign/contracts.mjs");
const { ContractBoardApp } = await import("/systems/vedmak/module/apps/contract-board.mjs");
const ST = await import("/systems/vedmak/module/character/storage.mjs");
const SH = await import("/systems/vedmak/module/character/shop.mjs");
const TC = await import("/systems/vedmak/module/magic/tome-of-chaos.mjs");
const { castSpell } = await import("/systems/vedmak/module/magic/cast.mjs");
const { defend } = await import("/systems/vedmak/module/combat/defense.mjs");
const { computeDamage } = await import("/systems/vedmak/module/combat/damage.mjs");

// Сохраняем настройки мира, чтобы после теста вернуть их чистыми
const prevContracts = foundry.utils.deepClone(game.settings.get("vedmak", "contracts"));
const prevFactions = foundry.utils.deepClone(game.settings.get("vedmak", "factions"));
const prevDiplomat = game.settings.get("vedmak", "diplomatsLedger");
const prevWanted = game.settings.get("vedmak", "wantedHeat");
const prevWorldTime = game.time.worldTime;

try {
  /* ---------------- 1. Блок #4: Доска заказов и фракции ---------------- */
  stepName("Блок #4: Доска заказов и репутация фракций");
  await game.settings.set("vedmak", "diplomatsLedger", false);
  await game.settings.set("vedmak", "wantedHeat", false);
  await game.settings.set("vedmak", "contracts", { list: [] });
  await game.settings.set("vedmak", "factions", { seeded: false, list: [] });

  const heroA = await Actor.create({
    name: "Прогон: Ведьмак-А", type: "character", folder: folder.id,
    "system.money.crowns": 100, "system.stats.emp.base": 6, "system.skills.business.value": 5
  });
  const heroB = await Actor.create({
    name: "Прогон: Бард-Б", type: "character", folder: folder.id,
    "system.money.crowns": 50
  });

  const factions = CB.factions();
  ok(factions.length === 10, `доступно 10 канонических фракций Континента (${factions.length})`);

  await CB.shiftFactionStanding("temeria", 2, "Спас обоз у Вызимы", { actor: heroA });
  const temA = CB.factionForActor(CB.factions().find(f => f.id === "temeria"), heroA);
  const temB = CB.factionForActor(CB.factions().find(f => f.id === "temeria"), heroB);
  ok(temA?.standing === 2 && temA.deeds.length === 1 && temB?.standing === 0,
    `личная репутация Темерии у Ведьмака-А = +2 (у Барда-Б осталась ${temB?.standing})`);

  const mods = CB.factionShopModifiers("temeria", heroA);
  ok(mods.markupDelta === -10 && mods.buybackDelta === 10,
    `покровительство Темерии даёт скидку −10% и выкуп +10% (${mods.markupDelta}/${mods.buybackDelta})`);
  ok(CB.factionShopModifiers("temeria", heroB).markupDelta === 0,
    "у Барда-Б без личной репутации наценка Темерии нейтральная (0%)");

  const contract = await CB.upsertContractFromHazard({
    id: "hz-test-4289", mapId: "continent-1272", name: "Лихо у колодца",
    client: "Староста Одолан", reward: "200 крон", skulls: 3, threat: "Опасная",
    desc: "Полуденница не даёт брать воду.", lng: 20.5, lat: 52.1
  });
  ok(!!contract?.id && contract.hazardId === "hz-test-4289" && CB.parseCrownsAmount(contract.reward) === 200,
    `заказ создан из угрозы карты: «${contract?.title}» (${contract?.reward})`);

  const list1 = CB.contracts();
  const c1 = list1.find(x => x.id === contract.id);
  c1.factionId = "temeria";
  c1.factionDelta = 1;
  c1.steps[0].done = true;
  await CB.saveContracts(list1);

  await CB.updateContractReward(contract.id, contract.hazardId, "240 крон");
  ok(CB.parseCrownsAmount(CB.contracts().find(x => x.id === contract.id)?.reward) === 240,
    "торг синхронизировал награду заказа (240 кр.)");

  // Открываем окно Доски заказов и проверяем вкладки
  const board = ContractBoardApp.open({ contractId: contract.id, actorId: heroA.id });
  await wait(400);
  ok(!!board.element?.querySelector(".vd-cb"), "окно «Доска заказов и фракции» открылось");
  ok(board.element?.textContent?.includes("Лихо у колодца"), "выбранный заказ отображается на Доске");
  board.element?.querySelector('[data-action="switchTab"][data-tab="factions"]')?.click();
  await wait(300);
  ok(board.element?.textContent?.includes("Королевство Темерия"), "вкладка «Фракции» отображает фракции");
  ok(!!board.element?.querySelector(".vd-cb-actor-bar"), "вкладка «Фракции» показывает выбор персонажа");
  await board.close();

  // Завершение заказа с дележом крон и личным сдвигом репутации фракции для каждого участника
  const fin = await CB.completeContract(contract.id, { recipients: [heroA, heroB] });
  ok(fin?.status === "done", "заказ переведён в статус «Выполнен»");
  ok(heroA.system.money.crowns === 220 && heroB.system.money.crowns === 170,
    `награда 240 кр. разделена поровну (+120 каждому: ${heroA.system.money.crowns}/${heroB.system.money.crowns})`);
  ok(CB.actorFactionStanding(heroA, "temeria") === 3 && CB.actorFactionStanding(heroB, "temeria") === 1,
    `личная репутация Темерии выросла у обоих участников (А=+3, Б=+1)`);

  /* ---------------- 2. Блок #5: Умная лавка и заказы ремесленникам ---------------- */
  stepName("Блок #5: Умная лавка, выкуп, фракционная скидка и заказы мастеру");
  const shop = await Actor.create({
    name: "Прогон: Оружейня Вызимы", type: "loot", folder: folder.id,
    ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER },
    system: {
      kind: "shop", markup: 100, buyback: 50, merchantSkill: 10,
      shopProfile: "armorer", settlementSize: "town", factionId: "temeria"
    }
  });
  ok(shop.img.endsWith("art-prof-craftsman.webp"), `лавка бронника получила автопортрет ремесленника (${shop.img})`);
  await shop.update({ "system.shopProfile": "alchemist" });
  ok(shop.img.endsWith("art-prof-alchemist.webp"), `смена профиля на алхимика обновила портрет (${shop.img})`);
  await shop.update({ "system.shopProfile": "armorer" });
  ok(ST.effectiveMarkup(shop, heroA) === 85 && ST.effectiveBuyback(shop, null, heroA) === 65,
    `союзник Темерии (+3) для Ведьмака-А: наценка 85%, выкуп 65% (${ST.effectiveMarkup(shop, heroA)}/${ST.effectiveBuyback(shop, null, heroA)})`);

  const stocked = await SH.stockShop(shop, { replace: true });
  ok(stocked.length >= 5 && shop.system.money.crowns > 0,
    `автозапас лавки бронника: ${stocked.length} поз., касса ${shop.system.money.crowns} кр.`);

  // Продажа повреждённого меча из сумки героя
  const [wornSword] = await heroA.createEmbeddedDocuments("Item", [{
    name: "Потрёпанный меч", type: "weapon",
    system: {
      cost: 200, quantity: 1, equipped: false,
      reliability: { value: 5, max: 10 },
      damage: "3d6", damageTypes: ["slashing"]
    }
  }]);
  const cond = ST.conditionFactor(wornSword);
  ok(Math.abs(cond - 0.5) < 0.01, `коэффициент износа меча 5/10 = 0.5 (${cond})`);
  const expectedPayout = ST.buybackPriceFor(shop, wornSword, 1, 0, heroA);
  ok(expectedPayout === 65, `расчёт выкупа (200 × 0.5 × 65% = 65 кр., получено ${expectedPayout})`);
  const crownsBeforeSell = heroA.system.money.crowns;
  const shopCrownsBefore = shop.system.money.crowns;
  await ST.sellToShop(shop, wornSword, { skipDialog: true });
  ok(!heroA.items.get(wornSword.id), "проданный меч удалён из сумки героя");
  ok(heroA.system.money.crowns === crownsBeforeSell + expectedPayout,
    `герой получил ${expectedPayout} кр. (${crownsBeforeSell} → ${heroA.system.money.crowns})`);
  ok(shop.system.money.crowns === shopCrownsBefore - expectedPayout,
    `касса лавки уменьшилась на ${expectedPayout} кр.`);

  // Заказ на ремонт брони по календарю
  const [brokenArmor] = await heroA.createEmbeddedDocuments("Item", [{
    name: "Пробитая кольчуга", type: "armor",
    system: {
      cost: 300, quantity: 1, equipped: false, weightClass: "medium",
      sp: {
        head: { value: 0, max: 0 }, torso: { value: 6, max: 14 },
        rightArm: { value: 8, max: 12 }, leftArm: { value: 12, max: 12 },
        rightLeg: { value: 0, max: 0 }, leftLeg: { value: 0, max: 0 }
      }
    }
  }]);
  const quote = SH.repairQuote(shop, brokenArmor);
  ok(quote?.lost === 12 && quote.price > 0 && quote.hours >= 1,
    `оценка ремонта кольчуги: износ −${quote?.lost} ПБ, цена ${quote?.price} кр., ${quote?.hours} ч`);
  await SH.placeShopOrder(shop, heroA, { kind: "repair", itemUuid: brokenArmor.uuid });
  ok(!heroA.items.get(brokenArmor.id) && shop.system.orders.length === 1,
    "кольчуга сдана мастеру: предмет ушёл в заказ на листе лавки");

  // Продвигаем игровое время мира вперёд и забираем отремонтированную броню
  await game.time.advance(quote.hours * 3600 + 60);
  await SH.claimShopOrder(shop, shop.system.orders[0].id);
  const fixedArmor = heroA.items.find(i => i.name === "Пробитая кольчуга");
  ok(fixedArmor?.system.sp.torso.value === 14 && fixedArmor?.system.sp.rightArm.value === 12,
    `кольчуга возвращена полностью отремонтированной (тул ${fixedArmor?.system.sp.torso.value}/14, рука ${fixedArmor?.system.sp.rightArm.value}/12)`);

  // Заказ на изготовление по чертежу
  const [bp] = await heroA.createEmbeddedDocuments("Item", [{
    name: "Чертёж: Тестовый кинжал", type: "recipe",
    system: {
      kind: "blueprint", category: "weapons", level: "novice", dc: 12, time: "4 часа", cost: 100, surcharge: 40,
      result: { name: "Кованый кинжал мастера", type: "weapon", quantity: 1 }
    }
  }]);
  await SH.placeShopOrder(shop, heroA, { kind: "craft", recipeUuid: bp.uuid });
  ok(shop.system.orders.length === 1, "заказ на изготовление по чертежу принят в работу");
  await game.time.advance(4 * 3600 + 60);
  await SH.claimShopOrder(shop, shop.system.orders[0].id);
  ok(!!heroA.items.find(i => i.name === "Кованый кинжал мастера"),
    "заказ по чертежу изготовлен по таймеру и выдан герою");
  await bp.delete();

  // Открываем лист лавки и проверяем новую панель
  await shop.sheet.render({ force: true });
  await wait(350);
  ok(!!shop.sheet.element?.querySelector(".st-shopbar") && !!shop.sheet.element?.querySelector(".st-fac-hint"),
    "лист умной лавки отображает панель торговца и фракционный модификатор");
  await shop.sheet.close();

  /* ---------------- 3. Блок #6: Механики «Тома Хаоса» ---------------- */
  stepName("Блок #6: Лей-линии, 14 Магических даров, Некромантия и Гоэтия");

  // 3а. Маг + Лей-линии Земли и Огня
  const mage = await Actor.create({
    name: "Прогон: Чародей Хаоса", type: "character", folder: folder.id,
    "system.stats.will.base": 8, "system.stats.ref.base": 6, "system.stats.dex.base": 6,
    "system.skills.spellCasting.value": 6, "system.skills.ritualCrafting.value": 6,
    "system.bonus.vigor": 5
  });
  const [earthSpell, fireSpell] = await mage.createEmbeddedDocuments("Item", [
    {
      name: "Каменное копьё", type: "spell",
      system: {
        kind: "spell", element: "earth", level: "novice", staCost: 3, range: "10 м",
        duration: "Мгновенное", defense: "dodge",
        automation: { damage: "2d6", damageType: "bludgeoning", statuses: [] }
      }
    },
    {
      name: "Огненная стрела", type: "spell",
      system: {
        kind: "spell", element: "fire", level: "novice", staCost: 3, range: "10 м",
        duration: "Мгновенное", defense: "dodge",
        automation: { damage: "2d6", damageType: "fire", statuses: [{ status: "burning", chance: "25" }] }
      }
    }
  ]);

  await TC.tapLeyLine(mage, "earth", { forcedSuccess: true });
  ok(TC.activeLeyLine(mage)?.element === "earth", "маг подключён к Лей-линии Земли");

  // Запрет чужой стихии на стихийной Лей-линии
  const leyBefore = TC.activeLeyLine(mage)?.element ?? "нет";
  const blockedFire = await castSpell(mage, fireSpell, { skipDialog: true });
  // В параллельном прогоне однажды не сработало (PLAN 4.338): в тексте — какая линия была до броска и после
  ok(!blockedFire, `на Лей-линии Земли нельзя творить заклинание Огня (линия до: ${leyBefore}, после: ${TC.activeLeyLine(mage)?.element ?? "нет"}, Энергия ${mage.system.derived.vigor})`);

  // Заклинание Земли несёт −4 к защите цели
  const defender = await Actor.create({
    name: "Прогон: Цель Земли", type: "character", folder: folder.id,
    "system.stats.ref.base": 7, "system.skills.dodge.value": 5
  });
  const earthMsg = await castSpell(mage, earthSpell, {
    skipDialog: true,
    targets: [{ actorUuid: defender.uuid, tokenUuid: null, name: defender.name }]
  });
  ok(earthMsg?.flags?.vedmak?.attack?.leyDefenseMod === -4,
    `заклинание Земли с Лей-линии несёт штраф защиты −4 (${earthMsg?.flags?.vedmak?.attack?.leyDefenseMod})`);
  const defMsg = await defend(earthMsg, { actorUuid: defender.uuid, tokenUuid: null }, "dodge", { skipDialog: true });
  const hasLeyPart = (defMsg?.flags?.vedmak?.defense?.roll?.parts ?? []).some(p => p.label === "Лей-линия Земли" && p.value === -4);
  ok(hasLeyPart, "в броске защиты цели применён штраф «Лей-линия Земли −4»");

  // Откат Земли разрывает связь и поднимает СЛ повторного подключения на +2
  const bumpBefore = TC.earthLeyDcBump(mage);
  await TC.applyLeyLinePenalty(mage, "earth");
  ok(!TC.activeLeyLine(mage) && TC.earthLeyDcBump(mage) === bumpBefore + 2,
    `откат Лей-линии Земли разорвал связь и поднял СЛ на +2 (bump=${TC.earthLeyDcBump(mage)})`);

  // Лей-линия Огня: +2d6 к урону, 100% Горение и алхимический глиф стихии на эффекте
  await TC.tapLeyLine(mage, "fire", { forcedSuccess: true });
  ok(TC.activeLeyLine(mage)?.effect?.img?.endsWith("ley-fire.svg"),
    `эффект Лей-линии Огня получил алхимический глиф (${TC.activeLeyLine(mage)?.effect?.img})`);
  const fireMsg = await castSpell(mage, fireSpell, {
    skipDialog: true,
    targets: [{ actorUuid: defender.uuid, tokenUuid: null, name: defender.name }]
  });
  const fireAtk = fireMsg?.flags?.vedmak?.attack;
  ok(fireAtk?.damageFormula?.includes("+ 2d6") && fireAtk?.spell?.statuses?.some(s => s.status === "burning" && s.chance === 100),
    `Лей-линия Огня: формула «${fireAtk?.damageFormula}» и 100% шанс Горения`);
  await TC.disconnectLeyLine(mage, { silent: true });

  // Смешанная Лей-линия жреца/друида: +4 Энергии и накапливаемый откат −2 на 6 ч
  const vigBefore = mage.system.derived.vigor;
  await TC.tapLeyLine(mage, "mixed", { forcedSuccess: true });
  ok(mage.system.derived.vigor === vigBefore + 4, `смешанная Лей-линия: Энергия +4 (${vigBefore} → ${mage.system.derived.vigor})`);
  await TC.applyLeyLinePenalty(mage, "mixed");
  await TC.applyLeyLinePenalty(mage, "mixed");
  ok(TC.leyDrainPenalty(mage) === 4 && mage.system.derived.vigor === vigBefore,
    `двойной откат смешанной Лей-линии снял 4 Энергии (drain=${TC.leyDrainPenalty(mage)}, vigor=${mage.system.derived.vigor})`);
  await TC.disconnectLeyLine(mage, { silent: true });

  // 3б. 14 Магических даров (Энергия 2 для не-магов + авто-побочные эффекты)
  const gifted = await Actor.create({
    name: "Прогон: Одарённый", type: "character", folder: folder.id,
    "system.stats.spd.base": 7, "system.stats.ref.base": 7, "system.stats.body.base": 6, "system.stats.will.base": 6,
    "system.sta.value": 30
  });
  ok(gifted.system.derived.vigor === 0, "обычный не-маг стартует с Энергией 0");

  await TC.setMagicalGift(gifted, "pyrokinesis");
  ok(gifted.system.derived.vigor === 2, `Магический дар даёт не-магу Энергию 2 (${gifted.system.derived.vigor})`);

  // Побочный эффект Пирокинеза: 25% Горения → 100%
  const burnDmg = await computeDamage({
    attack: {
      attacker: { actorUuid: heroA.uuid, name: heroA.name },
      weapon: { name: "Факел", damageTypes: ["fire"], effects: [{ key: "burning", value: "25%" }] },
      damageFormula: "1d6"
    },
    target: gifted, damageType: "fire", location: "torso"
  });
  ok(burnDmg.effects.some(e => e.status === "burning" && e.chance === 100),
    "побочный эффект «Пирокинез»: 25% Горения поднято до 100%");

  // Криокинез: Замораживание даёт −6 Скор и −4 Реа
  await TC.setMagicalGift(gifted, "cryokinesis");
  await gifted.toggleStatusEffect("frozen", { active: true });
  await wait(150);
  ok(gifted.system.stats.spd.mod === -6 && gifted.system.stats.ref.mod === -4,
    `побочный эффект «Криокинез» при Замораживании: Скор ${gifted.system.stats.spd.mod}, Реа ${gifted.system.stats.ref.mod}`);
  await gifted.toggleStatusEffect("frozen", { active: false });

  // Аура Страха: социальный статус −1 ступень; Увидеть Ауру: группа «Маги»
  await TC.setMagicalGift(gifted, "fearAura");
  ok(gifted.system.derived.social.level === "tolerated",
    `побочный эффект «Аура Страха»: статус снижен до «${gifted.system.derived.social.label}»`);
  await TC.setMagicalGift(gifted, "seeAura");
  ok(gifted.system.socialGroups.includes("mage"),
    "побочный эффект «Увидеть Ауру»: персонаж попал в социальную группу «Маги»");

  // Обнаружение Яда: отравление автоматически накладывает Тошноту
  await TC.setMagicalGift(gifted, "detectPoison");
  await gifted.toggleStatusEffect("poisoned", { active: true });
  await wait(250);
  ok(gifted.statuses.has("nauseated"), "побочный эффект «Обнаружение Яда»: при отравлении наложена Тошнота");
  await gifted.toggleStatusEffect("poisoned", { active: false });
  await gifted.toggleStatusEffect("nauseated", { active: false });

  // Геокинезис: Ошеломление автоматически заменяется на Дезориентацию
  await TC.setMagicalGift(gifted, "geokinesis");
  await gifted.toggleStatusEffect("staggered", { active: true });
  await wait(250);
  ok(!gifted.statuses.has("staggered") && gifted.statuses.has("disoriented"),
    "побочный эффект «Геокинезис»: Ошеломление заменено на Дезориентацию");
  await gifted.toggleStatusEffect("disoriented", { active: false });

  // Мелкий дар «Успокоить животное»: 1 Вын, без броска
  await TC.setMagicalGift(gifted, "calmAnimal");
  const staBeforeGift = gifted.system.sta.value;
  const giftRes = await TC.useMagicalGift(gifted);
  ok(giftRes?.success && giftRes.check === null && gifted.system.sta.value === staBeforeGift - 1,
    `мелкий дар «Успокоить животное» сработал без броска за 1 Вын (${staBeforeGift} → ${gifted.system.sta.value})`);

  // 3в. Некромантия (Неупокоенные духи) и Гоэтия (Истинные имена, Люцифуг, Связывание)
  const unrest = await TC.rollUnrestSpirits(mage, "journeyman", { forcedRoll: 8, reason: "Тест некромантии" });
  ok(unrest.entries.length === 3 && unrest.entries.map(e => e.key).join(",") === "gateway,intruder,haunted",
    `«Неупокоенные духи» (Подмастерье, d10=8): 3 накопленных эффекта (${unrest.entries.map(e => e.name).join(", ")})`);
  ok(TC.hasNecroGateway(mage), "эффект «Врата духов» наложен на некроманта на 1 день");
  ok(unrest.spawned?.[0]?.monster === "Призрак" && unrest.spawned[0].count >= 1,
    `призваны Призраки: ×${unrest.spawned?.[0]?.count}`);

  const gen = await TC.generateDemonTrueName({ deterministic: [[1, 1], [2, 2], [10, 6]] });
  ok(gen.name === "Воддреиан", `Генератор Истинных Имён (1/1, 2/2, 10/6): «${gen.name}»`);

  await TC.performGoetiaRitual(mage, {
    ritualKey: "naming", demonKey: "horned", greater: true, trueName: gen.name, forcedSuccess: false
  });
  ok(TC.activeLucifuge(mage)?.trueName === "Воддреиан",
    "провал Ритуала Именования наложил Метку Люцифуга с истинным именем демона");

  await TC.performGoetiaRitual(mage, {
    ritualKey: "binding", demonKey: "horned", greater: true, trueName: gen.name, forcedSuccess: true
  });
  ok(TC.boundHornedFloor(mage) === 14 && mage.system.stats.ref.raw >= 14 && mage.system.stats.dex.raw >= 14,
    `связанный Великий Рогатый поднял Реа/Лвк до ${mage.system.stats.ref.raw}/${mage.system.stats.dex.raw}`);

  // Открываем лист чародея и проверяем полосу «Том Хаоса» на вкладке Магия
  await mage.sheet.render({ force: true });
  await wait(300);
  mage.sheet.changeTab("magic", "primary");
  await wait(350);
  ok(!!mage.sheet.element?.querySelector(".vd-tc-bar"), "на вкладке «Магия» листа отображается панель «Том Хаоса»");
  await mage.sheet.close();
} finally {
  // Восстанавливаем настройки мира и время
  const dt = prevWorldTime - game.time.worldTime;
  if (dt) await game.time.advance(dt);
  await game.settings.set("vedmak", "diplomatsLedger", prevDiplomat);
  await game.settings.set("vedmak", "wantedHeat", prevWanted);
  await game.settings.set("vedmak", "contracts", prevContracts);
  await game.settings.set("vedmak", "factions", prevFactions);
}
