// Сквозной регрессионный сценарий по итогам глубокого аудита (P0/P1 баги боя, брони, алхимии, охоты и Волн 1–3).
stepName("аудит-регрессия: подготовка");

const ADREN = await import("/systems/vedmak/module/combat/adrenaline.mjs");
const CAMP = await import("/systems/vedmak/module/combat/camp.mjs");
const HUNT = await import("/systems/vedmak/module/campaign/hunting.mjs");
const DIS = await import("/systems/vedmak/module/campaign/diseases.mjs");
const EST = await import("/systems/vedmak/module/campaign/estate.mjs");
const INN = await import("/systems/vedmak/module/apps/inn-generator.mjs");
const CRAFT = await import("/systems/vedmak/module/crafting/craft.mjs");

const origSettings = {
  combatTechniques: game.settings.get("vedmak", "combatTechniques"),
  critTailsWings: game.settings.get("vedmak", "critTailsWings"),
  performanceEnhancing: game.settings.get("vedmak", "performanceEnhancing"),
  huntersPath: game.settings.get("vedmak", "huntersPath"),
  adrenaline: game.settings.get("vedmak", "adrenaline"),
  medicsLedger: game.settings.get("vedmak", "medicsLedger"),
  propertyHoldings: game.settings.get("vedmak", "propertyHoldings")
};

try {
  await game.settings.set("vedmak", "combatTechniques", true);
  await game.settings.set("vedmak", "critTailsWings", true);
  await game.settings.set("vedmak", "performanceEnhancing", true);
  await game.settings.set("vedmak", "huntersPath", true);
  await game.settings.set("vedmak", "adrenaline", true);
  await game.settings.set("vedmak", "medicsLedger", true);
  await game.settings.set("vedmak", "propertyHoldings", true);
  await wait(300);

  const hero = await Actor.create({
    name: "Регресс-Ведьмак",
    type: "character",
    folder: folder.id,
    system: {
      stats: { int: { value: 7 }, ref: { value: 9 }, dex: { value: 8 }, body: { value: 8 }, spd: { value: 7 }, emp: { value: 6 }, cra: { value: 7 }, will: { value: 7 }, luck: { value: 5 } },
      skills: { swordsmanship: { value: 6 }, dodge: { value: 6 }, athletics: { value: 6 }, firstAid: { value: 6 }, deduction: { value: 0 }, endurance: { value: 6 } },
      hp: { value: 40, max: 40 },
      sta: { value: 40, max: 40 },
      adrenaline: { value: 3, tempHp: 0 }
    }
  });
  const foe = await Actor.create({
    name: "Регресс-Разбойник",
    type: "character",
    folder: folder.id,
    system: {
      stats: { int: { value: 5 }, ref: { value: 6 }, dex: { value: 6 }, body: { value: 6 }, spd: { value: 6 }, emp: { value: 5 }, cra: { value: 5 }, will: { value: 5 }, luck: { value: 2 } },
      skills: { swordsmanship: { value: 4 }, athletics: { value: 5 } },
      hp: { value: 30, max: 30 },
      sta: { value: 30, max: 30 }
    }
  });

  const [sword] = await hero.createEmbeddedDocuments("Item", [{
    name: "Стальной меч", type: "weapon",
    system: { equipped: true, skill: "swordsmanship", damage: "3d6", damageTypes: ["slashing"], reliability: { value: 15, max: 15 }, hands: 1 }
  }]);
  const [bearHelm] = await hero.createEmbeddedDocuments("Item", [{
    name: "Шлем Медведя", type: "armor",
    flags: { vedmak: { hasVisor: true, visorDown: true } },
    system: {
      equipped: true, covers: ["head"],
      sp: { head: { value: 25, max: 25 }, torso: { value: 0, max: 0 }, rightArm: { value: 0, max: 0 }, leftArm: { value: 0, max: 0 }, rightLeg: { value: 0, max: 0 }, leftLeg: { value: 0, max: 0 } }
    }
  }]);
  const [tailWound] = await hero.createEmbeddedDocuments("Item", [{
    name: "Потеря хвоста", type: "critWound",
    system: { wound: "dismemberedTail", location: "tail", state: "fresh" }
  }]);

  const tHero = await placeToken(hero, 400, 400);
  const tFoe = await placeToken(foe, 600, 400);

  // 1. TDZ при атаке с «Потерей хвоста» (attack.mjs:799)
  stepName("TDZ attack dismemberedTail");
  const atkCard = await A.attack(hero, { kind: "weapon", itemId: sword.id }, { skipDialog: true, targets: [C.targetInfo(tFoe)] });
  ok(!!atkCard, "Атака с «Потерей хвоста» не упала с ReferenceError TDZ");
  await tailWound.delete();

  // 2. Успешное Изменение позиции не падает с ReferenceError: typeKey is not defined (defense.mjs:488)
  stepName("defense reposition crash");
  const foeSword = (await foe.createEmbeddedDocuments("Item", [{
    name: "Тесак", type: "weapon",
    system: { equipped: true, skill: "swordsmanship", damage: "2d6", damageTypes: ["slashing"], reliability: { value: 10, max: 10 }, hands: 1 }
  }]))[0];
  const foeAtk = await A.attack(foe, { kind: "weapon", itemId: foeSword.id }, { skipDialog: true, targets: [C.targetInfo(tHero)] });
  const defCard = await surely(() => D.defend(foeAtk, C.targetInfo(tHero), "reposition", { skipDialog: true }));
  ok(!!defCard, "Защита «Изменение позиции» (успех) отработала без ReferenceError: typeKey");

  // 3. Износ Шлема Медведя с опущенным забралом не раздувает ПБ (+4) и undoDamage не прибавляет +5
  stepName("wearArmor visorDown");
  ok(bearHelm.system.sp.head.value === 30 && bearHelm.system.sp.head.max === 30, `Шлем Медведя с забралом = 30/30 (${bearHelm.system.sp.head.value}/${bearHelm.system.sp.head.max})`);
  await G.wearArmor(hero, [{ location: "head", amount: 1 }]);
  ok(bearHelm.system.sp.head.value === 29, `После износа −1 ПБ Шлема Медведя = 29 (не 34!): ${bearHelm.system.sp.head.value}`);

  // 4. poisonMeta удаляется при снятии статуса poisoned вручную
  stepName("poisonMeta auto-cleanup");
  await hero.toggleStatusEffect("poisoned", { active: true });
  await hero.createEmbeddedDocuments("ActiveEffect", [{
    name: "Кринфридское масло", flags: { vedmak: { poisonMeta: { name: "Кринфридское масло", dc: 15 }, rollMods: { skill: -2 } } }
  }]);
  await hero.toggleStatusEffect("poisoned", { active: false });
  await wait(150);
  ok(!hero.effects.some(e => e.flags?.vedmak?.poisonMeta), "poisonMeta автоматически удалён при снятии статуса poisoned");

  // 5. Привал очищает toxicPoison при сбросе токсичности
  stepName("camp toxicPoison cleanup");
  await hero.update({ "system.toxicity.value": 120 });
  await hero.createEmbeddedDocuments("ActiveEffect", [{
    name: "Отравление (токсичность)", statuses: ["poisoned"], flags: { vedmak: { toxicPoison: true } }
  }]);
  await CAMP.applyRestForActor(hero, { days: 1, clearToxicity: true, mode: "night" });
  await wait(150);
  ok(!hero.effects.some(e => e.flags?.vedmak?.toxicPoison), "Привал снял toxicPoison при обнулении токсичности");

  // 6. Карточки Адреналина не выводят undefined и «Второе дыхание» заблокировано при полных ПЗ
  stepName("adrenaline postCard & survive guard");
  const adrenRes = await ADREN.spendAdrenalineTempHp(hero, 1);
  const adrenMsg = lastMine();
  ok(!!adrenRes && !!adrenMsg && !adrenMsg.content.includes(">undefined<") && adrenMsg.content.includes("врем. ПЗ"), "Карточка Адреналина (Врем. ПЗ) оформлена корректно (без undefined)");
  const blockedSurvive = await ADREN.spendAdrenalineSurvive(hero, 1);
  ok(!blockedSurvive, "«Второе дыхание» запрещено при положительных ПЗ");

  // 7. Генератор корчмы не шлёт undefined в чат
  stepName("inn-generator postCard");
  const inn = await INN.generateEstablishment({ sizeKey: "medium" });
  const innMsg = await INN.postEstablishmentToChat(inn);
  ok(!!innMsg && !innMsg.content.includes(">undefined<") && innMsg.content.includes(inn.name), "Карточка корчмы в чат без undefined");

  // 8. Сырое мясо не сливается в стак обоза (stored: true)
  stepName("raw meat stored stack isolation");
  await hero.createEmbeddedDocuments("Item", [{ name: "Сырое мясо", type: "gear", system: { quantity: 1, stored: true, weight: 0.5 } }]);
  await CRAFT.giveItems(hero, [{ data: { name: "Сырое мясо", type: "gear", system: { stored: false, weight: 0.5 } }, quantity: 2 }]);
  const carriedMeat = hero.items.find(i => i.name === "Сырое мясо" && !i.system.stored);
  ok(carriedMeat && carriedMeat.system.quantity === 2 && hero.system.derived.scentOfBlood, "Свежедобытое Сырое мясо не слилось в обоз (stored) и включило «Запах крови»");

  // 9. Диагностика и лечение болезни с cureSkill: healingHands работает (не возвращает null)
  stepName("diseases healingHands fallback");
  const inf = await DIS.infectActor(hero, "catriona", { diagnosed: false });
  const effId = inf?.effect?.id ?? hero.effects.find(e => e.flags?.vedmak?.disease?.key === "catriona")?.id;
  const diagRes = await DIS.diagnoseDisease(hero, effId, { healer: hero });
  ok(!!diagRes, "diagnoseDisease не вернул null при deduction === 0 (healingHands → firstAid)");
  const treatRes = await DIS.treatDisease(hero, effId, { healer: hero, skipDialog: true });
  ok(!!treatRes, "treatDisease для Катрионы (healingHands) отработал без возврата null");

  // 10. Владение: события 1d10 + РБ (высокий РБ улучшает исход, а не ухудшает)
  stepName("estate events 1d10 + sr");
  const estate = await Actor.create({
    name: "Регресс-Усадьба", type: "estate", folder: folder.id,
    system: {
      tier: "mansion",
      fortifications: [{ key: "stoneWall", name: "Каменная стена", status: "built", hp: 60, maxHp: 60, sr: 5 }]
    }
  });
  const evRes = await EST.rollEstateEvent(estate);
  ok(evRes && evRes.modified === evRes.raw + (estate.system.derived?.sr ?? 0), `Событие владения считает 1d10 + РБ (${evRes?.raw} + ${estate.system.derived?.sr} = ${evRes?.modified})`);
  ok(typeof game.vedmak?.estate?.openEstateDirectory === "function", "game.vedmak.estate.openEstateDirectory доступен");

  await clearChat();
} finally {
  for (const [k, v] of Object.entries(origSettings)) {
    await game.settings.set("vedmak", k, v).catch(() => {});
  }
}
