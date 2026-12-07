// Сквозная проверка развития персонажа (advancement.mjs) и 10 ключевых регрессий Волн 1–4:
//  0) Прокачка персонажа за ОУ (grantImprovementPoints, improveSkill, improveStat, отказ при нехватке ОУ);
//  1) Квен (щит) полностью поглощает удар → final === 0, крит и статусы НЕ наложены;
//  2) Крит крыла у летящего монстра → нет deadlock serialByActor, монстр падает на землю;
//  3) Болезнь «Алый туман» (doubleMagicCost) → списывает ×2 Вын, щит и урон остаются от rawCost;
//  4) Иммунитет и полное укрытие → блокируют крит и статусы;
//  5) Сильная атака ×2 удваивает silverDamage;
//  6) Банк owners (союзник Махакама 5%) и фильтрация счетов во владении;
//  7) completeContract защищён от двойного вызова (повторный вызов → null, кроны не платятся дважды);
//  8) world-check.mjs находит и чинит битые ссылки в estate / loot / настройках мира;
//  9) EncounterBuilder: источник «Актёры мира» и сохранение/загрузка пресетов;
// 10) «Боевой вид» MonsterSheet рендерится без ошибок.

const { asGM } = await import("/systems/vedmak/module/core/sockets.mjs");
const ADV = game.vedmak.advancement;
const diseases = game.vedmak.diseases;
const bank = game.vedmak.bank;
const contractsApi = game.vedmak.contracts;
const worldCheck = game.vedmak.worldCheck;

const SETTING_KEYS = [
  "medicsLedger", "medicsHideUndiagnosed", "continentalBank", "bankInterestMode", "bankLedger",
  "diplomatsLedger", "contracts", "factions", "diplomatRumors", "mysteries",
  "encounterPresets", "propertyHoldings"
];
const origSettings = Object.fromEntries(
  SETTING_KEYS.map(k => [k, foundry.utils.deepClone(game.settings.get("vedmak", k))])
);
const origWorldTime = game.time.worldTime;
const msgIdsBefore = new Set(game.messages.contents.map(m => m.id));
const createdActors = [];

const track = a => { if (a) createdActors.push(a); return a; };
const until = async (fn, ms = 4000) => {
  for (let t = 0; t < ms; t += 100) {
    if (fn()) return true;
    await wait(100);
  }
  return !!fn();
};

try {
  /* ======================================================================== */
  /*  0. Прокачка персонажа за ОУ (advancement.mjs)                           */
  /* ======================================================================== */
  stepName("0. Прокачка за ОУ (advancement.mjs)");

  const hero = track(await Actor.create({
    name: "Прогон: Герой ОУ (5C)",
    type: "character",
    folder: folder.id,
    ownership: { default: 3 },
    system: {
      stats: {
        int: { base: 6 }, ref: { base: 5 }, dex: { base: 6 }, body: { base: 6 },
        spd: { base: 6 }, emp: { base: 6 }, cra: { base: 6 }, will: { base: 6 }, luck: { base: 5 }
      },
      hp: { value: 35 },
      sta: { value: 30 },
      money: { crowns: 100 },
      improvementPoints: { value: 0, total: 0 },
      skills: { swordsmanship: { value: 3 }, spellCasting: { value: 2 } }
    }
  }));

  // Начисление ОУ через диалог grantImprovementPoints (10 ОУ)
  window.__noAutoDialog = true;
  try {
    const hGrant = Hooks.on("renderDialogV2", app => {
      const inp = app.element?.querySelector('input[name="amount"]');
      if (!inp) return;
      Hooks.off("renderDialogV2", hGrant);
      setTimeout(() => {
        inp.value = "10";
        const r = app.element.querySelector('input[name="reason"]');
        if (r) r.value = "Тест начисления ОУ";
        const btn = app.element.querySelector("footer button[autofocus], footer button.default, footer button");
        btn?.click();
      }, 100);
    });
    await ADV.grantImprovementPoints(hero);
  } finally {
    window.__noAutoDialog = false;
  }
  ok(
    hero.system.improvementPoints.value === 10 && hero.system.improvementPoints.total === 10,
    `grantImprovementPoints начислил 10 ОУ (value=${hero.system.improvementPoints.value}, total=${hero.system.improvementPoints.total})`
  );

  // Повышение навыка (Владение мечом 3 → 4 стоит 3 ОУ → остаётся 7 ОУ)
  const skOk = await ADV.improveSkill(hero, "swordsmanship", { skipConfirm: true });
  ok(
    skOk === true && hero.system.skills.swordsmanship.value === 4 && hero.system.improvementPoints.value === 7,
    `improveSkill: навык 3 → ${hero.system.skills.swordsmanship.value}, ОУ 10 → ${hero.system.improvementPoints.value}`
  );

  // Отказ при нехватке ОУ (Реакция 5 → 6 стоит 50 ОУ, есть только 7)
  const statFail = await ADV.improveStat(hero, "ref", { skipConfirm: true });
  ok(
    !statFail && hero.system.stats.ref.base === 5 && hero.system.improvementPoints.value === 7,
    `improveStat отказал при нехватке ОУ (Реа=${hero.system.stats.ref.base}, ОУ=${hero.system.improvementPoints.value})`
  );

  // Выдаём 60 ОУ → повышение Реакции 5 → 6 списывает 50 ОУ (остаётся 10)
  await hero.update({ "system.improvementPoints.value": 60 }, { vedmakAllowIp: true });
  const statOk = await ADV.improveStat(hero, "ref", { skipConfirm: true });
  ok(
    statOk === true && hero.system.stats.ref.base === 6 && hero.system.improvementPoints.value === 10,
    `improveStat: Реакция 5 → ${hero.system.stats.ref.base}, ОУ 60 → ${hero.system.improvementPoints.value}`
  );

  // Отказ навыка при 0 ОУ
  await hero.update({ "system.improvementPoints.value": 0 }, { vedmakAllowIp: true });
  const skFail = await ADV.improveSkill(hero, "swordsmanship", { skipConfirm: true });
  ok(!skFail && hero.system.skills.swordsmanship.value === 4, "improveSkill отказал при 0 ОУ");

  /* ======================================================================== */
  /*  1. Регрессия 1: Квен (щит) полностью поглощает удар                     */
  /* ======================================================================== */
  stepName("1. Регрессия: Квен полностью поглощает удар");

  const shielded = track(await Actor.create({
    name: "Прогон: Щит Квена (5C)",
    type: "character",
    folder: folder.id,
    system: {
      stats: { body: { base: 6 }, will: { base: 6 } },
      hp: { value: 35 },
      shield: { value: 30, max: 30 }
    }
  }));
  const hpBeforeQuen = shielded.system.hp.value;
  const quenRes = await G.applyDamageToActor(shielded, {
    final: 15,
    location: "torso",
    nonLethal: false,
    blockable: true,
    ablate: 0,
    penetrated: true,
    crit: { level: "simple", wound: "foreignObject", woundLocation: "torso", bonus: 3 },
    effects: [{ key: "bleeding", status: "bleeding", label: "Кровотечение", success: true }],
    staLoss: 0,
    stunSave: { mod: 0, reason: "Крит" }
  });
  ok(
    quenRes.shieldAbsorbedAll === true && quenRes.stunSave === null
      && shielded.system.hp.value === hpBeforeQuen
      && shielded.system.shield.value === 15
      && shielded.itemTypes.critWound.length === 0
      && !shielded.statuses.has("bleeding"),
    `Квен полностью поглотил удар: щит 30 → ${shielded.system.shield.value}, ПЗ=${shielded.system.hp.value}, критов=${shielded.itemTypes.critWound.length}, кровотечение=${shielded.statuses.has("bleeding")}`
  );

  /* ======================================================================== */
  /*  2. Регрессия 2: Крит крыла у летящего монстра (без deadlock)            */
  /* ======================================================================== */
  stepName("2. Регрессия: крит крыла летящего монстра без deadlock");

  const flyer = track(await Actor.create({
    name: "Прогон: Летучий Грифон (5C)",
    type: "monster",
    folder: folder.id,
    system: {
      stats: { dex: { base: 2 }, body: { base: 8 }, will: { base: 6 } },
      hp: { value: 60, max: 60 },
      armor: 0,
      skills: { athletics: { value: 0 } },
      abilities: [{ name: "Полёт", kind: "ability", description: "Парит на высоте; при уроне > 10 падает (СЛ 16)." }]
    }
  }));
  const flyerTok = await placeToken(flyer, 400, 400);
  await flyerTok.update({ elevation: 6 });
  await flyer.toggleStatusEffect("flying", { active: true });

  const wingMsg = await ChatMessage.create({
    content: "Тест: крит крыла",
    flags: {
      vedmak: {
        damage: {
          kind: "damage",
          applied: false,
          final: 10,
          location: "wing",
          nonLethal: false,
          blockable: true,
          ablate: 0,
          penetrated: true,
          crit: { level: "difficult", wound: "compoundWingFracture", woundLocation: "wing", bonus: 8 },
          effects: [],
          staLoss: 0,
          stunSave: null,
          target: { actorUuid: flyer.uuid, tokenUuid: flyerTok.uuid, name: flyer.name },
          attacker: { actorUuid: hero.uuid, name: hero.name }
        }
      }
    }
  });

  // Детерминированный провал Атлетики (0.55 → 5/6 + 2 < СЛ 16), чтобы гарантированно зайти в fallDamage → serialByActor
  const origRand = CONFIG.Dice.randomUniform;
  CONFIG.Dice.randomUniform = () => 0.55;
  let wingOutcome;
  try {
    wingOutcome = await Promise.race([
      asGM("applyDamage", { messageId: wingMsg.id, force: true }).then(() => "DONE"),
      wait(8000).then(() => "TIMEOUT")
    ]);
  } finally {
    CONFIG.Dice.randomUniform = origRand;
  }
  await wait(200);
  ok(
    wingOutcome === "DONE",
    `Крит крыла у летящего монстра завершился без deadlock (${wingOutcome})`
  );
  // В Foundry v14 TokenDocument.elevation анимируется ~250 мс — проверяем исходные данные документа (_source)
  const flyerElev = Number(flyerTok._source?.elevation ?? flyerTok.elevation) || 0;
  ok(
    !flyer.statuses.has("flying")
      && flyer.statuses.has("prone")
      && flyerElev === 0
      && flyer.itemTypes.critWound.some(w => w.system.wound === "compoundWingFracture")
      && flyer.system.hp.value < 50,
    `Летучий монстр сбит: flying=${flyer.statuses.has("flying")}, prone=${flyer.statuses.has("prone")}, высота=${flyerElev}, ПЗ=${flyer.system.hp.value}`
  );

  /* ======================================================================== */
  /*  3. Регрессия 3: Болезнь «Алый туман» (doubleMagicCost)                  */
  /* ======================================================================== */
  stepName("3. Регрессия: Алый туман (doubleMagicCost)");

  await game.settings.set("vedmak", "medicsLedger", true);
  await wait(120);
  const mage = track(await Actor.create({
    name: "Прогон: Маг с Алым туманом (5C)",
    type: "character",
    folder: folder.id,
    ownership: { default: 3 },
    system: {
      stats: { body: { base: 8 }, will: { base: 8 }, int: { base: 8 } },
      bonus: { vigor: 20 },
      skills: { spellCasting: { value: 8 } }
    }
  }));
  const [quenSign, igniSign] = await mage.createEmbeddedDocuments("Item", [
    {
      name: "Тест-Квен (5C)",
      type: "spell",
      system: { kind: "sign", element: "earth", variableCost: true, staCost: 1, automation: { shieldPerSta: 5, shieldRounds: 10 } }
    },
    {
      name: "Тест-Игни (5C)",
      type: "spell",
      system: { kind: "sign", element: "fire", variableCost: true, staCost: 1, defense: "dodge", automation: { damage: "@stad6", damageType: "elemental" } }
    }
  ]);

  const infMist = await diseases.infectActor(mage, "crimsonMist", { diagnosed: true });
  ok(!!infMist?.effect, "Маг заражён болезнью «Алый туман» (doubleMagicCost)");
  await mage.update({ "system.sta.value": 18 });

  await surely(() => game.vedmak.castSpell(mage, quenSign, { skipDialog: true, cost: 3, targets: [] }));
  ok(
    mage.system.sta.value === 12 && mage.system.shield.value === 15,
    `Алый туман + щит (rawCost=3): Вын 18 → ${mage.system.sta.value} (−6 = ×2), но щит=${mage.system.shield.value} (от rawCost=3, не 30)`
  );

  await mage.update({ "system.sta.value": 18 });
  const igniCard = await surely(() => game.vedmak.castSpell(mage, igniSign, { skipDialog: true, cost: 3, targets: [] }));
  ok(
    mage.system.sta.value === 12
      && igniCard?.flags?.vedmak?.attack?.damageFormula === "3d6"
      && igniCard?.flags?.vedmak?.attack?.spell?.cost === 3,
    `Алый туман + урон (rawCost=3): Вын 18 → ${mage.system.sta.value} (−6 = ×2), формула урона=${igniCard?.flags?.vedmak?.attack?.damageFormula} (не 6d6)`
  );

  /* ======================================================================== */
  /*  4. Регрессия 4: Иммунитет и полное укрытие блокируют крит и статусы     */
  /* ======================================================================== */
  stepName("4. Регрессия: иммунитет и полное укрытие");

  const immuneMon = track(await Actor.create({
    name: "Прогон: Иммунный (5C)",
    type: "monster",
    folder: folder.id,
    system: { hp: { value: 40, max: 40 }, armor: 0, immunities: ["slashing"] }
  }));
  const immDmg = await G.computeDamage({
    attack: {
      damageFormula: "4d6",
      damageMult: 1,
      weapon: { effects: [{ key: "bleeding", value: "100%" }] }
    },
    target: immuneMon,
    critLevel: "difficult",
    damageType: "slashing",
    location: "torso"
  });
  ok(
    immDmg.immune === true && immDmg.final === 0 && immDmg.crit === null
      && immDmg.effects.length === 0 && immDmg.stunSave === null,
    `Иммунитет заблокировал урон (${immDmg.final}), крит (${immDmg.crit}), статусы (${immDmg.effects.length}) и Уст (${immDmg.stunSave})`
  );

  const coveredMon = track(await Actor.create({
    name: "Прогон: За стеной (5C)",
    type: "monster",
    folder: folder.id,
    system: { hp: { value: 40, max: 40 }, armor: 0 }
  }));
  const covDmg = await G.computeDamage({
    attack: {
      damageFormula: "2d6",
      damageMult: 1,
      weapon: { effects: [{ key: "burning", value: "100%" }] }
    },
    target: coveredMon,
    critLevel: "difficult",
    damageType: "slashing",
    location: "torso",
    cover: "stoneWall" // ПБ 30 ≥ макс 2d6 (12) → полное поглощение укрытием
  });
  ok(
    covDmg.coverSp === 30 && covDmg.final === 0 && covDmg.crit === null
      && covDmg.effects.length === 0 && covDmg.stunSave === null,
    `Полное укрытие (ПБ ${covDmg.coverSp}) заблокировало урон (${covDmg.final}), крит (${covDmg.crit}) и статусы (${covDmg.effects.length})`
  );

  /* ======================================================================== */
  /*  5. Регрессия 5: Сильная атака ×2 удваивает silverDamage                 */
  /* ======================================================================== */
  stepName("5. Регрессия: сильная атака ×2 удваивает серебро");

  const necro = track(await Actor.create({
    name: "Прогон: Трупоед (5C)",
    type: "monster",
    folder: folder.id,
    system: { monsterClass: "necrophage", hp: { value: 40, max: 40 }, armor: 0 }
  }));
  const strongSilver = await G.computeDamage({
    attack: {
      damageFormula: "5",
      damageMult: 2,
      typeLabel: "Сильная атака",
      weapon: { silverDamage: "4", effects: [] }
    },
    target: necro,
    damageType: "slashing",
    location: "torso"
  });
  ok(
    strongSilver.rawDamage === 18 && strongSilver.final === 18,
    `Сильная атака ×2 удвоила и базу (5), и серебро (4): (5 + 4) × 2 = ${strongSilver.final}`
  );

  /* ======================================================================== */
  /*  6. Регрессия 6: Банк owners (союзник Махакама 5%) и фильтрация счетов   */
  /* ======================================================================== */
  stepName("6. Регрессия: банк owners и ставка 5% союзника Махакама");

  await game.settings.set("vedmak", "continentalBank", true);
  await game.settings.set("vedmak", "diplomatsLedger", true);
  await game.settings.set("vedmak", "bankLedger", { accounts: [], issuedChecks: {} });
  await wait(180);

  const allyHero = track(await Actor.create({
    name: "Прогон: Друг Махакама (5C)",
    type: "character",
    folder: folder.id,
    ownership: { default: 3 },
    system: { money: { crowns: 500 } }
  }));
  const otherHero = track(await Actor.create({
    name: "Прогон: Нейтрал банка (5C)",
    type: "character",
    folder: folder.id,
    ownership: { default: 3 },
    system: { money: { crowns: 500 } }
  }));

  await contractsApi.setFactionStanding(allyHero, "mahakam", 20, "Союзник кланов");
  const accAlly = await bank.openBankAccount({
    bank: "vivaldi", branch: "Новиград", ownerIds: [allyHero.id],
    currency: "crowns", initialDeposit: 500, waiveFees: true
  });
  const accOther = await bank.openBankAccount({
    bank: "vivaldi", branch: "Новиград", ownerIds: [otherHero.id],
    currency: "crowns", initialDeposit: 500, waiveFees: true
  });
  const loanAlly = await bank.takeBankLoan({ accountId: accAlly.id, currency: "crowns", principal: 1000 });
  const loanOther = await bank.takeBankLoan({ accountId: accOther.id, currency: "crowns", principal: 1000 });
  ok(
    loanAlly?.feePct === 5 && loanAlly.totalDue === 1050
      && loanOther?.feePct === 10 && loanOther.totalDue === 1100,
    `Союзник Махакама получил льготный займ 5% (${loanAlly?.totalDue}), нейтрал — 10% (${loanOther?.totalDue})`
  );

  const bankApp = await bank.open({ actor: allyHero });
  await wait(260);
  const shownAccIds = [...document.querySelectorAll("#vedmak-bank [data-account-id]")].map(el => el.dataset.accountId);
  ok(
    shownAccIds.includes(accAlly.id) && !shownAccIds.includes(accOther.id),
    `BankApp отфильтровал счета строго по владельцу (видны: ${shownAccIds.join(", ")})`
  );
  await bankApp.close({ animate: false });

  /* ======================================================================== */
  /*  7. Регрессия 7: completeContract защищён от двойного вызова             */
  /* ======================================================================== */
  stepName("7. Регрессия: защита completeContract от двойного вызова");

  const testContractId = `ct5c_${foundry.utils.randomID(6)}`;
  const prevContracts = contractsApi.contracts();
  await contractsApi.saveContracts([
    ...prevContracts,
    {
      id: testContractId,
      title: "Прогон: Контракт 5C",
      status: "active",
      client: "Староста",
      location: "Велен",
      reward: "200 крон",
      rewardCurrency: "crowns",
      rewardIp: 2,
      skulls: 2,
      factionId: "",
      factionDelta: 0,
      monsterUuid: "",
      mysteryId: "",
      steps: [{ id: "st1", text: "Выполнить", done: false }],
      createdAt: game.time.worldTime,
      completedAt: null
    }
  ], { skipHazardSync: true });

  const crownsBefore = hero.system.money.crowns;
  const ipBefore = hero.system.improvementPoints.value;
  const [resA, resB] = await Promise.all([
    contractsApi.completeContract(testContractId, { recipientId: hero.id }),
    contractsApi.completeContract(testContractId, { recipientId: hero.id })
  ]);
  const resC = await contractsApi.completeContract(testContractId, { recipientId: hero.id });
  ok(
    [resA, resB].filter(Boolean).length === 1 && resC === null
      && hero.system.money.crowns === crownsBefore + 200
      && hero.system.improvementPoints.value === ipBefore + 2,
    `completeContract выполнен ровно 1 раз: кроны ${crownsBefore} → ${hero.system.money.crowns}, ОУ ${ipBefore} → ${hero.system.improvementPoints.value}`
  );

  /* ======================================================================== */
  /*  8. Регрессия 8: world-check.mjs (estate / loot / мировые настройки)     */
  /* ======================================================================== */
  stepName("8. Регрессия: world-check.mjs на estate, loot и настройках мира");

  const brokenEstate = track(await Actor.create({
    name: "Прогон: Битое владение (5C)",
    type: "estate",
    folder: folder.id,
    system: {
      owners: [hero.uuid, "Actor.vdGhostOwner5C00"],
      upkeep: { bankAccountId: "acc_ghost5C00" }
    }
  }));
  const brokenShop = track(await Actor.create({
    name: "Прогон: Битая лавка (5C)",
    type: "loot",
    folder: folder.id,
    system: {
      kind: "shop",
      factionId: "ghostFaction5C",
      orders: [
        { id: "ordKeep", kind: "repair", heroUuid: hero.uuid, heroName: hero.name, itemName: "Меч", status: "pending" },
        { id: "ordGhost", kind: "repair", heroUuid: "Actor.vdGhostCust5C0", heroName: "Призрак", itemName: "Щит", status: "pending" }
      ]
    }
  }));
  const brokenContractId = `ctGhost5C_${foundry.utils.randomID(4)}`;
  const brokenAccId = `acc_broken5C_${foundry.utils.randomID(4)}`;
  const brokenMysteryId = `myst5C_${foundry.utils.randomID(4)}`;

  await contractsApi.saveContracts([
    {
      id: brokenContractId,
      title: "Битый заказ 5C",
      status: "available",
      monsterUuid: "Actor.vdGhostMon5C00",
      mysteryId: "mystNonExistent5C",
      factionId: "ghostFaction5C"
    }
  ], { skipHazardSync: true });
  await bank.saveBankLedger({
    accounts: [{ id: brokenAccId, number: "VIV-5C", bank: "vivaldi", owners: [hero.id, "vdGhostBankOwn0"], balances: { crowns: 100 } }],
    issuedChecks: {}
  });
  await contractsApi.saveDiplomatRumors([
    { id: "rumGhost5C", actorUuid: "Actor.vdGhostRum5C00", factionId: "temeria", delta: 5, deliverAt: game.time.worldTime + 86400 }
  ]);
  await game.settings.set("vedmak", "mysteries", {
    list: [{ id: brokenMysteryId, goal: "Тайна 5C", participants: [hero.uuid, "Actor.vdGhostPart5C0"], clues: [] }]
  });

  const scan1 = worldCheck.scanWorld();
  const mineCheck = list => list.filter(p =>
    p.actor?.id === brokenEstate.id
    || p.actor?.id === brokenShop.id
    || ["contracts", "bankLedger", "diplomatRumors", "mysteries"].includes(p.settingKey)
  );
  const foundWc = mineCheck(scan1);
  ok(
    foundWc.some(p => p.actor === brokenEstate && p.text.includes("владельц") && p.fix)
      && foundWc.some(p => p.actor === brokenEstate && p.text.includes("банковский счёт") && p.fix)
      && foundWc.some(p => p.actor === brokenShop && p.text.includes("фракц") && p.fix)
      && foundWc.some(p => p.actor === brokenShop && p.text.includes("заказ") && p.fix)
      && foundWc.some(p => p.settingKey === "contracts" && p.fix)
      && foundWc.some(p => p.settingKey === "bankLedger" && p.fix)
      && foundWc.some(p => p.settingKey === "diplomatRumors" && p.fix)
      && foundWc.some(p => p.settingKey === "mysteries" && p.fix),
    `world-check нашёл все битые ссылки в estate, loot и 4 мировых настройках (${foundWc.length} шт.)`
  );

  const repaired = await worldCheck.repairWorld(foundWc);
  ok(repaired === foundWc.length, `repairWorld починил все ${repaired} из ${foundWc.length} находок`);
  ok(
    brokenEstate.system.owners.length === 1 && brokenEstate.system.owners[0] === hero.uuid
      && brokenEstate.system.upkeep.bankAccountId === ""
      && brokenShop.system.factionId === ""
      && brokenShop.system.orders.length === 1 && brokenShop.system.orders[0].id === "ordKeep",
    "После починки estate и loot сохранили живые связи и очистили битые"
  );
  const cFixed = contractsApi.contracts().find(c => c.id === brokenContractId);
  const bFixed = bank.bankLedger().accounts.find(a => a.id === brokenAccId);
  const rFixed = contractsApi.diplomatRumors();
  const mFixed = (game.settings.get("vedmak", "mysteries")?.list ?? []).find(m => m.id === brokenMysteryId);
  ok(
    cFixed && !cFixed.monsterUuid && !cFixed.mysteryId && !cFixed.factionId
      && bFixed && bFixed.owners.length === 1 && bFixed.owners[0] === hero.id
      && rFixed.length === 0
      && mFixed && mFixed.participants.length === 1 && mFixed.participants[0] === hero.uuid,
    "Все 4 мировые настройки (contracts, bankLedger, diplomatRumors, mysteries) чисто исправлены"
  );
  ok(mineCheck(worldCheck.scanWorld()).length === 0, "Повторный scanWorld не находит оставшихся проблем");

  /* ======================================================================== */
  /*  9. Регрессия 9: EncounterBuilder — актёры мира и пресеты                */
  /* ======================================================================== */
  stepName("9. Регрессия: EncounterBuilder (актёры мира и пресеты)");

  const worldMon = track(await Actor.create({
    name: "Прогон: Волк мира (5C)",
    type: "monster",
    folder: folder.id,
    system: {
      monsterClass: "beast",
      hp: { value: 25, max: 25 },
      armor: 2,
      abilities: [{ name: "Стайный натиск", kind: "ability", description: "Окружает цель." }]
    }
  }));

  const eb = await game.vedmak.encounter.open();
  await until(() => !!eb?.element?.querySelector('[data-action="setSource"]'), 4000);
  eb.element.querySelector('[data-action="setSource"][data-source="world"]')?.click();
  await until(() => eb.source === "world" && !!eb.element?.querySelector(`.eb-cat-row[data-uuid="${worldMon.uuid}"]`), 3000);
  ok(
    eb.source === "world" && !!eb.element?.querySelector(`.eb-cat-row[data-uuid="${worldMon.uuid}"]`),
    "EncounterBuilder переключился на «Актёры мира» и показал созданного монстра мира"
  );

  await eb.addByUuid(worldMon.uuid, 2);
  ok(eb.roster.get(worldMon.uuid)?.count === 2, "Монстр мира добавлен в состав столкновения (×2)");

  // Сохранение пресета через диалог
  window.__noAutoDialog = true;
  try {
    const hPreset = Hooks.on("renderDialogV2", app => {
      const inp = app.element?.querySelector('input[name="presetName"]');
      if (!inp) return;
      Hooks.off("renderDialogV2", hPreset);
      setTimeout(() => {
        inp.value = "Прогон: Пресет 5C";
        const btn = app.element.querySelector("footer button[autofocus], footer button.default, footer button");
        btn?.click();
      }, 100);
    });
    eb.element.querySelector('[data-action="savePreset"]')?.click();
    await until(() => (game.settings.get("vedmak", "encounterPresets")?.list ?? []).some(p => p.name === "Прогон: Пресет 5C"), 4000);
  } finally {
    window.__noAutoDialog = false;
  }
  const savedPreset = (game.settings.get("vedmak", "encounterPresets")?.list ?? []).find(p => p.name === "Прогон: Пресет 5C");
  ok(
    !!savedPreset && savedPreset.items.some(i => i.uuid === worldMon.uuid && i.count === 2),
    "Пресет столкновения «Прогон: Пресет 5C» сохранён в настройку мира"
  );

  // Очищаем состав и загружаем пресет обратно
  eb.element.querySelector('[data-action="clearEncounter"]')?.click();
  await wait(120);
  ok(eb.roster.size === 0, "Состав столкновения очищен перед загрузкой пресета");

  const presetSel = eb.element.querySelector('select[name="ebPreset"]');
  if (presetSel && savedPreset) {
    presetSel.value = savedPreset.id;
    presetSel.dispatchEvent(new Event("change", { bubbles: true }));
  }
  eb.element.querySelector('[data-action="loadPreset"]')?.click();
  await until(() => eb.roster.get(worldMon.uuid)?.count === 2, 3000);
  ok(eb.roster.get(worldMon.uuid)?.count === 2, "Пресет загружен и восстановил состав столкновения (×2)");
  await eb.close({ animate: false });

  /* ======================================================================== */
  /*  10. Регрессия 10: «Боевой вид» MonsterSheet                             */
  /* ======================================================================== */
  stepName("10. Регрессия: «Боевой вид» MonsterSheet");

  await worldMon.sheet.render({ force: true });
  await until(() => !!worldMon.sheet.element?.querySelector('[data-action="toggleCombatView"]'), 3000);
  worldMon.sheet.element.querySelector('[data-action="toggleCombatView"]')?.click();
  await until(() => worldMon.sheet.combatView === true && !!worldMon.sheet.element?.querySelector(".vm-cb-view"), 3000);
  ok(
    worldMon.sheet.combatView === true && !!worldMon.sheet.element?.querySelector(".vm-cb-view .vm-cb-strip"),
    "«Боевой вид» MonsterSheet отрендерился со сводкой и карточкой атак без ошибок"
  );
  await worldMon.sheet.close({ animate: false });
} finally {
  window.__noAutoDialog = false;
  for (const app of foundry.applications.instances.values()) {
    if (["vedmak-bank", "vedmak-encounter-builder"].includes(app.id) || createdActors.some(a => app.actor?.id === a.id)) {
      await app.close({ animate: false }).catch(() => {});
    }
  }
  if (sc.tokens.size) await sc.deleteEmbeddedDocuments("Token", sc.tokens.map(t => t.id)).catch(() => {});
  for (const a of createdActors) {
    if (game.actors.get(a.id)) await a.delete().catch(() => {});
  }
  if (game.time.worldTime !== origWorldTime) {
    if (typeof game.time.set === "function") await game.time.set(origWorldTime).catch(() => {});
    else await game.time.advance(origWorldTime - game.time.worldTime).catch(() => {});
  }
  for (const [k, v] of Object.entries(origSettings)) {
    await game.settings.set("vedmak", k, v).catch(() => {});
  }
  const newMsgs = game.messages.contents.filter(m => !msgIdsBefore.has(m.id)).map(m => m.id);
  if (newMsgs.length) await ChatMessage.deleteDocuments(newMsgs).catch(() => {});
  await clearChat();
}
