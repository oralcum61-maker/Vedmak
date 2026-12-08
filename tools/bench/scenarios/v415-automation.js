// Проверка автоматизации 4.15.0: снятие статусов и лечение критов, откат урона,
// продление заклинаний (maintainOptional), перезарядка арбалетов (slowReload),
// экономика раунда на HUD, трекер боя «Гравюра», умный верстак, массовая починка,
// торг на визит и открытие городской лавки с карты.

const F = folder;
const createdActors = [];
const createdMsgs = [];
let combat = null;
let createdTownShop = null;

try {
  // 1. Герой и лекарь
  stepName("создание героев");
  const hero = await Actor.create({
    name: "Тест-Ведьмак 415", type: "character", folder: F.id,
    system: {
      stats: {
        int: { base: 8 }, ref: { base: 9 }, dex: { base: 9 }, body: { base: 8 },
        spd: { base: 7 }, emp: { base: 10 }, cra: { base: 8 }, will: { base: 9 }, luck: { base: 5 }
      },
      hp: { value: 40, max: 40 },
      sta: { value: 35, max: 35 },
      money: { crowns: 1000 },
      skills: {
        firstAid: { value: 10 },
        endurance: { value: 10 },
        physique: { value: 10 },
        spellCasting: { value: 10 },
        crossbow: { value: 8 },
        business: { value: 10 },
        crafting: { value: 8 }
      }
    }
  });
  createdActors.push(hero);

  // Профессия-маг с Энергией 7 для заклинаний
  await hero.createEmbeddedDocuments("Item", [
    {
      name: "Чародей (тест)", type: "profession",
      system: {
        vigor: 7,
        definingSkill: { name: "Лечащее прикосновение", stat: "cra", value: 10 }
      }
    },
    {
      name: "Тяжёлый арбалет", type: "weapon",
      system: {
        equipped: true, category: "crossbow", skill: "crossbow", damage: "4d6",
        reliability: { value: 6, max: 10 }, cost: 200,
        effects: [{ key: "slowReload", value: "" }]
      }
    },
    {
      name: "Бригантина", type: "armor",
      system: {
        equipped: true, weightClass: "medium", cost: 300,
        sp: { torso: { value: 8, max: 12 }, head: { value: 0, max: 0 }, rightArm: { value: 0, max: 0 }, leftArm: { value: 0, max: 0 }, rightLeg: { value: 0, max: 0 }, leftLeg: { value: 0, max: 0 } }
      }
    },
    {
      name: "Щит Ветров", type: "spell",
      system: {
        kind: "spell", level: "novice", element: "air",
        staCost: 2, maintainCost: 3, maintainMode: "",
        duration: "3 раунда", range: "На себя", defense: "none"
      }
    },
    {
      name: "Инструменты ремесленника", type: "gear",
      system: { equipped: true, tool: "craftsman", quantity: 1 }
    },
    {
      name: "Железо", type: "component",
      system: { group: "materials", quantity: 5, cost: 20 }
    },
    {
      name: "Чертёж: Простой клинок", type: "recipe",
      system: {
        kind: "blueprint", category: "weapons", level: "novice", dc: 12, time: "2 часа",
        components: [{ name: "Железо", quantity: 2 }],
        result: { name: "Простой клинок", type: "weapon", quantity: 1 }
      }
    },
    {
      name: "Чертёж: Редкий доспех", type: "recipe",
      system: {
        kind: "blueprint", category: "armor", level: "master", dc: 18, time: "8 часов",
        components: [{ name: "Двимеритовая пластина", quantity: 3 }],
        result: { name: "Редкий доспех", type: "armor", quantity: 1 }
      }
    }
  ]);

  const xbow = hero.items.find(i => i.name === "Тяжёлый арбалет");
  const armor = hero.items.find(i => i.name === "Бригантина");
  const optSpell = hero.items.find(i => i.name === "Щит Ветров");

  // 2. Бой + статусы + продление заклинания + трекер боя + HUD
  stepName("бой, статусы, продление магии");
  const enemy = await Actor.create({
    name: "Бандит 415", type: "monster", folder: F.id,
    system: { stats: { ref: { base: 5 }, body: { base: 6 } }, hp: { value: 30, max: 30 }, sta: { value: 20, max: 20 } }
  });
  createdActors.push(enemy);

  const tokHero = await placeToken(hero, 300, 300);
  const tokEnemy = await placeToken(enemy, 500, 300);

  combat = await Combat.create({ scene: canvas.scene.id, active: true });
  await combat.createEmbeddedDocuments("Combatant", [
    { tokenId: tokHero.id, sceneId: canvas.scene.id, actorId: hero.id, initiative: 25 },
    { tokenId: tokEnemy.id, sceneId: canvas.scene.id, actorId: enemy.id, initiative: 10 }
  ]);
  const cHero = combat.combatants.find(c => c.actorId === hero.id);
  await cHero.setFlag("vedmak", "defenses", { round: 1, count: 1 });

  // Заклинание с maintainOptional
  ok(optSpell.system.maintainOptional === true, "maintainOptional распознан на заклинании");
  const castMsg = await surely(() => game.vedmak.castSpell(hero, optSpell, { skipDialog: true }));
  if (castMsg) createdMsgs.push(castMsg.id);
  const optEff = hero.effects.find(e => e.flags?.vedmak?.maintainOptional);
  ok(!!optEff, "эффект продления (maintainOptional) создан при сотворении");

  // Накладываем статусы перед началом хода
  await hero.toggleStatusEffect("burning", { active: true });
  await hero.toggleStatusEffect("bleeding", { active: true });
  await hero.toggleStatusEffect("poisoned", { active: true });

  await combat.startCombat();
  await wait(500);

  const turnMsg = game.messages.contents.slice().reverse().find(m => m.flags?.vedmak?.turn?.actorUuid === hero.uuid);
  ok(!!turnMsg, "карточка начала хода создана");
  if (turnMsg) {
    createdMsgs.push(turnMsg.id);
    ok(turnMsg.content.includes('data-vedmak="clearStatus"') && turnMsg.content.includes('data-status="burning"'), "кнопка снятия Горения на карточке хода");
    ok(turnMsg.content.includes('data-status="bleeding"') && turnMsg.content.includes('data-status="poisoned"'), "кнопки снятия Кровотечения и Отравления на карточке хода");
    ok(turnMsg.content.includes('data-vedmak="extendSpell"'), "кнопка продления maintainOptional на карточке хода");
  }

  // Снятие Горения в 1 клик
  await game.vedmak.clearStatusCheck(hero, "burning", { skipDialog: true });
  await wait(200);
  ok(!hero.statuses.has("burning"), "clearStatusCheck снял Горение");

  // Продление заклинания
  const staBeforeExt = hero.system.sta.value;
  const roundsBeforeExt = optEff.flags.vedmak.timed.rounds;
  const extRes = await game.vedmak.extendOptionalSpell(hero, optEff.id);
  await wait(200);
  ok(!!extRes && hero.system.sta.value === staBeforeExt - 3, `extendOptionalSpell списал 3 Вын (${staBeforeExt} → ${hero.system.sta.value})`);
  ok(optEff.flags.vedmak.timed.rounds === roundsBeforeExt + 1, `extendOptionalSpell продлил срок на +1 р. (${roundsBeforeExt} → ${optEff.flags.vedmak.timed.rounds})`);

  // 3. Лечение критического ранения (Стабилиз. -> Лечить)
  stepName("критическое ранение");
  const [wound] = await hero.createEmbeddedDocuments("Item", [{
    name: "Трещины в рёбрах", type: "critWound",
    system: { wound: "crackedRibs", location: "torso", state: "fresh" }
  }]);
  const stab = await surely(() => game.vedmak.treatCritWound(hero, wound, "stabilize", { healer: hero, skipDialog: true }));
  ok(stab?.success && wound.system.state === "stabilized", `стабилизация крита сработала (state=${wound.system.state})`);
  const treat = await surely(() => game.vedmak.treatCritWound(hero, wound, "treat", { healer: hero, skipDialog: true }));
  ok(treat?.success && wound.system.state === "treated" && wound.system.healingDays > 0,
    `лечение крита сработало (state=${wound.system.state}, days=${wound.system.healingDays})`);

  // 4. Медленная перезарядка арбалета
  stepName("перезарядка арбалета");
  const oldAmmo = game.settings.get("vedmak", "ammo");
  await game.settings.set("vedmak", "ammo", false);
  const xbowMsg = await game.vedmak.attack(hero, { kind: "weapon", itemId: xbow.id }, { skipDialog: true, targets: [] });
  if (xbowMsg) createdMsgs.push(xbowMsg.id);
  await wait(200);
  ok(xbow.getFlag("vedmak", "unloaded") === true, "арбалет с slowReload помечен разряженным после выстрела");

  // 5. Трекер боя «Гравюра» и боевой HUD (экономика раунда + перезарядка)
  stepName("трекер боя и HUD");
  await ui.combat.render({ force: true });
  await wait(300);
  const ctEl = document.getElementById("combat");
  ok(ctEl?.classList.contains("vd-combat-tracker"), "трекер боя получил класс vd-combat-tracker");
  ok(!!ctEl?.querySelector(".vd-ct-meta .vd-ct-bar.hp"), "в трекере боя отрисованы микро-шкалы ПЗ");
  ok([...(ctEl?.querySelectorAll(".vd-ct-mark") ?? [])].some(e => /^Защит \d/.test(e.textContent)), "в трекере боя показан счётчик защит");

  canvas.tokens.get(tokHero.id)?.control({ releaseOthers: true });
  game.vedmak.hud.refresh();
  await wait(400);
  const hudEl = document.getElementById("vedmak-combat-hud");
  // Полосы хода, защит и Энергии над медальоном больше нет (PLAN 4.316): Энергия — дугой медальона
  ok(!hudEl?.querySelector(".hm-econ, .hm-meter.m-def, .hm-meter.m-vigor"), "над медальоном нет полосы хода, защит и Энергии");
  ok(!!hudEl?.querySelector(".hm-arc.en"), "Энергия раунда — дугой медальона");
  ok(!!hudEl?.querySelector(".hm-meter.m-reload"), "на HUD показана кнопка перезарядки арбалета");
  ok(!!hudEl?.querySelector(".hm-endturn"), "на HUD показана кнопка «Конец хода»");

  // Перезарядка арбалета
  await game.vedmak.reloadWeapon(hero, xbow);
  await wait(200);
  ok(!xbow.getFlag("vedmak", "unloaded"), "reloadWeapon снял метку разряженного арбалета");
  await game.settings.set("vedmak", "ammo", oldAmmo);

  // 6. Откат применённого урона
  stepName("откат урона");
  await hero.update({ "system.hp.value": 40 });
  const armorSpBefore = armor.system.sp.torso.value;
  const fakeAttack = {
    attacker: { actorUuid: enemy.uuid, tokenUuid: tokEnemy.uuid, name: enemy.name },
    label: "Меч", weapon: { name: "Меч", damageTypes: ["slashing"], effects: [] },
    damageFormula: "4d6+12", damageMult: 1, nonLethal: false, fixedLocation: "torso",
    roll: { total: 20 }
  };
  const dmgData = await game.vedmak.computeDamage({
    attack: fakeAttack, target: hero, damageType: "slashing", location: "torso", margin: 5
  });
  const dmgFlag = {
    ...dmgData, kind: "damage",
    attacker: fakeAttack.attacker,
    target: { actorUuid: hero.uuid, tokenUuid: tokHero.uuid, name: hero.name, img: hero.img },
    attackLabel: fakeAttack.label, applied: false, reverted: false
  };
  const dmgCard = await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: enemy }),
    content: await foundry.applications.handlebars.renderTemplate("systems/vedmak/templates/chat/damage.hbs", {
      ...dmgFlag, canApply: true
    }),
    flags: { vedmak: { damage: dmgFlag } }
  });
  createdMsgs.push(dmgCard.id);
  await G.requestApplyDamage(dmgCard);
  await wait(400);
  const hpAfterDmg = hero.system.hp.value;
  ok(hpAfterDmg < 40, `урон применён (ПЗ 40 → ${hpAfterDmg})`);
  ok(!!dmgCard.flags.vedmak.damage.undo, "снимок для отката сохранён в флагах карточки урона");
  await game.vedmak.undoDamage(dmgCard);
  await wait(400);
  ok(hero.system.hp.value === 40, `откат вернул ПЗ (40 === ${hero.system.hp.value})`);
  ok(armor.system.sp.torso.value === armorSpBefore, `откат вернул ПБ брони (${armorSpBefore} === ${armor.system.sp.torso.value})`);
  ok(dmgCard.flags.vedmak.damage.reverted === true, "карточка помечена как откаченная");

  // 7. Умный верстак (фильтр «Только готовые» + докупка)
  stepName("умный верстак");
  const sh = hero.sheet;
  await sh.render({ force: true });
  await wait(300);
  sh.changeTab("craft", "primary");
  await wait(300);
  sh.changeTab("recipes", "craft");
  await wait(400);
  const readyBtn = sh.element.querySelector("button.recipe-ready-filter");
  ok(!!readyBtn, "кнопка фильтра «Только готовые» есть на вкладке Ремесла");
  const allCards = [...sh.element.querySelectorAll(".recipe-card")];
  ok(allCards.length === 2, `на вкладке 2 рецепта (${allCards.length})`);
  ok(sh.element.textContent.includes("докупить"), "на неготовом рецепте показана оценка докупки");
  readyBtn.click();
  const visibleAfter = allCards.filter(c => !c.hidden);
  ok(visibleAfter.length === 1 && visibleAfter[0].classList.contains("ready"), "фильтр «Только готовые» синхронно скрыл неготовые рецепты");
  await sh.close({ animate: false });

  // 8. Умная лавка: массовая починка, торг на визит и 1-клик открытие с карты
  stepName("умная лавка, починка и торг");
  createdTownShop = await game.vedmak.shop.openForPlace({
    name: "Тестград 415", tier: "city", profile: "blacksmith", render: false
  });
  ok(!!createdTownShop && createdTownShop.type === "loot" && createdTownShop.system.kind === "shop", "openForPlace создал умную лавку");
  ok(createdTownShop.system.settlementSize === "city" && createdTownShop.items.size > 0, `лавка города наполнена (${createdTownShop.items.size} позиций)`);
  const sameShop = await game.vedmak.shop.openForPlace({ name: "Тестград 415", tier: "city", render: false });
  ok(sameShop?.id === createdTownShop.id, "повторный вызов openForPlace вернул ту же лавку");

  // Торг на визит (лавочник бросает первым — фиксируем кости: лавочнику 2, герою 8)
  await createdTownShop.update({ "system.merchantSkill": 4 });
  const origRnd = CONFIG.Dice.randomUniform;
  const seq = [0.85, 0.25]; // d10 = ceil((1-u)*10): 0.85 -> 2, 0.25 -> 8
  CONFIG.Dice.randomUniform = () => (seq.length ? seq.shift() : origRnd());
  let vh;
  try {
    vh = await game.vedmak.shop.haggleShopVisit(createdTownShop, { hero, skipDialog: true });
  } finally {
    CONFIG.Dice.randomUniform = origRnd;
  }
  ok(!!vh && vh.markupDelta < 0, `торг на визит дал скидку (${vh?.markupDelta}%)`);
  await game.vedmak.shop.resetShopHaggle(createdTownShop);
  ok(!createdTownShop.flags?.vedmak?.visitHaggle, "resetShopHaggle сбросил итог торга");

  // Массовая починка сразу обоих повреждённых предметов (включая надетые!)
  const crownsBefore = hero.system.money.crowns;
  const orders = await game.vedmak.shop.placeBatchRepairOrder(createdTownShop, hero);
  await wait(300);
  ok(Array.isArray(orders) && orders.length === 2, `массовая починка оформила 2 заказа (${orders?.length})`);
  ok(hero.system.money.crowns < crownsBefore, "кроны списаны за массовую починку");
  for (const ord of orders) {
    await game.vedmak.shop.claimShopOrder(createdTownShop, ord.id);
  }
  await wait(300);
  const fixedXbow = hero.items.find(i => i.name === "Тяжёлый арбалет");
  const fixedArmor = hero.items.find(i => i.name === "Бригантина");
  ok(fixedXbow?.system.reliability.value === 10 && fixedArmor?.system.sp.torso.value === 12, "после выдачи оба предмета полностью починены");

} finally {
  stepName("уборка");
  if (combat) await combat.delete().catch(() => {});
  if (createdTownShop) await createdTownShop.delete().catch(() => {});
  for (const a of createdActors) await a.delete().catch(() => {});
  const shopFolder = game.folders.find(f => f.type === "Actor" && f.name === "Лавки Континента");
  if (shopFolder && !shopFolder.contents?.length) await shopFolder.delete().catch(() => {});
  await clearChat().catch(() => {});
}
