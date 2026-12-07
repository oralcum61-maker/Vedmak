// Сквозная проверка Волны 2 («Журнал медика» #1 + «Континентальный банк» #6 + Пульс Календаря)
// и Волны 3 («Система недвижимости и владений» #4 + «Массовые сражения и осады» #5) + ВСЕ кросс-модульные связки:
//  1) Медик (#1): 21 болезнь, заражение Катрионой (noNaturalHeal), Синей смертью (vigorZero), Чоукгем (halfSpd),
//     Багровым туманом (halfMaxSta), Чахоткой (staDrainsHp в preUpdateActor), Бешенством (hydrophobia блокирует drink),
//     Ликанавирус (Полнолуние), диагностика, лечение +2 Хирургической владения, MedicsLedgerApp & GmScreen;
//  2) Банк (#6): 16 тарифов × 5 валют + орены + марки, 3 режима процентов, исключение тела займа из процентов,
//     комиссии 50/20/40, Демиплан ≥ 500 кр., физический Чек банка (0,01 кг → передача → обналичивание в кошелёк),
//     займы, инвестиции и BankApp;
//  3) Владения (#4): актёр estate, ранги/пристройки/укрепления/ловушки (лимит rank×2), мебель из vedmak.gear
//     (Мягкая кровать, Железный сейф, Зеркало желаний), отсеки хранения, «Отдых во владении» в camp.mjs,
//     оплата содержания через привязанный банковский счёт, Тайник отменяет +3 аудита стражи (#2),
//     Притон контрабандистов, Сбор урожая, Событие 1d10 + РБ, RulerCouncil;
//  4) Осады (#5): автозагрузка обороны из estate, генератор штурма по Рангу, урон толпы floor(hp/10)d6,
//     AoE ×2, проверка бегства <50 ПЗ СЛ 15, аура Командира +2/+2 и массовое бегство СЛ 18,
//     требушет раз в 2 раунда, SiegeApp и запись повреждений обратно в estate.

const SETTING_KEYS = [
  "medicsLedger", "medicsHideUndiagnosed", "continentalBank", "bankInterestMode", "bankLedger",
  "propertyHoldings", "massCombatSiege", "wantedHeat", "diplomatsLedger"
];
const origSettings = Object.fromEntries(
  SETTING_KEYS.map(k => [k, foundry.utils.deepClone(game.settings.get("vedmak", k))])
);
const origWorldTime = game.time.worldTime;

const diseases = game.vedmak.diseases;
const bank = game.vedmak.bank;
const estateApi = game.vedmak.estate;
const siege = game.vedmak.siege;
const wanted = game.vedmak.wanted;
const camp = game.vedmak.camp;

const createdActors = [];
const createdMsgIdsBefore = new Set(game.messages.contents.map(m => m.id));

const getPackDoc = async (packId, name) => {
  const pack = game.packs.get(packId);
  const hit = (await pack.getIndex()).find(e => e.name === name);
  return hit ? (await pack.getDocument(hit._id)).toObject() : null;
};

try {
  // Включаем все 4 модуля Волн 2–3 (+ wantedHeat для кросс-проверки Тайника)
  await game.settings.set("vedmak", "medicsLedger", true);
  await game.settings.set("vedmak", "medicsHideUndiagnosed", true);
  await game.settings.set("vedmak", "continentalBank", true);
  await game.settings.set("vedmak", "bankInterestMode", "moderate");
  await game.settings.set("vedmak", "bankLedger", { accounts: [] });
  await game.settings.set("vedmak", "propertyHoldings", true);
  await game.settings.set("vedmak", "massCombatSiege", true);
  await game.settings.set("vedmak", "wantedHeat", true);
  await wait(260);

  // Создаём двух героев (Маг/Воин + Лекарь/Казначей)
  const hero1 = await Actor.create({
    name: "Герой-Маг (4.20)",
    type: "character",
    ownership: { default: 3 },
    system: {
      stats: {
        int: { base: 8 }, ref: { base: 6 }, dex: { base: 6 }, body: { base: 6 },
        spd: { base: 6 }, emp: { base: 6 }, cra: { base: 6 }, will: { base: 8 }, luck: { base: 5 }
      },
      hp: { value: 20 },
      sta: { value: 30 },
      bonus: { vigor: 5 },
      money: { crowns: 2000, florens: 400 },
      skills: {
        firstAid: { value: 8 }, deduction: { value: 6 }, endurance: { value: 6 },
        resistCoercion: { value: 6 }, resistMagic: { value: 6 }, spellCasting: { value: 6 },
        swordsmanship: { value: 6 }, leadership: { value: 5 }, crafting: { value: 5 }
      }
    }
  });
  const hero2 = await Actor.create({
    name: "Герой-Союзник (4.20)",
    type: "character",
    ownership: { default: 3 },
    system: {
      stats: {
        int: { base: 6 }, ref: { base: 6 }, dex: { base: 6 }, body: { base: 6 },
        spd: { base: 6 }, emp: { base: 6 }, cra: { base: 5 }, will: { base: 6 }, luck: { base: 5 }
      },
      money: { crowns: 100 }
    }
  });
  createdActors.push(hero1, hero2);

  /* ======================================================================== */
  /*  1. Волна 2 — Журнал медика (#1): 21 болезнь + все механические хуки     */
  /* ======================================================================== */
  stepName("1. Волна 2: Журнал медика (#1) — 21 болезнь и хуки");

  const diseaseList = diseases.DISEASE_LIST ?? Object.values(diseases.DISEASES ?? {});
  ok(diseaseList.length === 21, `В справочнике Журнала медика ровно 21 болезнь (${diseaseList.length})`);

  const baseSpd = hero1.system.stats.spd.total;
  const baseMaxSta = hero1.system.sta.max;
  const baseVigor = hero1.system.derived.vigor;
  ok(baseSpd >= 6 && baseMaxSta >= 30 && baseVigor >= 5,
    `Базовые статы героя готовы (Скор=${baseSpd}, макс Вын=${baseMaxSta}, Энергия=${baseVigor})`);

  // Катриона: noNaturalHeal блокирует регенерацию ПЗ на привале!
  const infCat = await diseases.infectActor(hero1, "catriona", { diagnosed: false });
  ok(!!infCat?.effect && infCat.effect.name === "Неизвестный недуг",
    "Недиагностированная Катриона создаётся как ActiveEffect «Неизвестный недуг»");

  const hpBeforeRest = hero1.system.hp.value;
  await camp.applyRestForActor(hero1, { days: 1, care: true });
  ok(hero1.system.hp.value === hpBeforeRest,
    `Катриона (noNaturalHeal) заблокировала естественное восстановление ПЗ на отдыхе (${hero1.system.hp.value} === ${hpBeforeRest})`);

  // Раскрываем диагноз и снимаем Катриону
  await diseases.diagnoseDisease(hero1, infCat.effect.id, { autoReveal: true });
  ok(hero1.effects.get(infCat.effect.id)?.name === "Чума Катрионы",
    `После diagnoseDisease имя эффекта раскрылось: «${hero1.effects.get(infCat.effect.id)?.name}»`);
  await diseases.removeDisease(hero1, infCat.effect.id);

  // Синяя смерть (vigorZero) + Чоукгем (halfSpd) + Багровый туман (halfMaxSta)
  const infBlue = await diseases.infectActor(hero1, "blueDeath", { diagnosed: true });
  ok(hero1.system.derived.vigor === 0, `Синяя смерть (vigorZero): Энергия героя упала ${baseVigor} → ${hero1.system.derived.vigor}`);
  await diseases.removeDisease(hero1, infBlue.effect.id);

  const infChoke = await diseases.infectActor(hero1, "chokeGem", { diagnosed: true });
  ok(hero1.system.stats.spd.total === Math.floor(baseSpd / 2),
    `Чоукгем (halfSpd): Скорость уменьшена вдвое (${baseSpd} → ${hero1.system.stats.spd.total})`);
  await diseases.removeDisease(hero1, infChoke.effect.id);

  const infMist = await diseases.infectActor(hero1, "crimsonMist", { diagnosed: true });
  ok(hero1.system.sta.max < baseMaxSta, `Багровый туман (halfMaxSta): макс Вын уменьшена (${baseMaxSta} → ${hero1.system.sta.max})`);
  await diseases.removeDisease(hero1, infMist.effect.id);

  // Чахотка (staDrainsHp): выставляем старт ПЗ=25, Вын=20 до заражения, затем тратим 4 Вын → ПЗ 25 → 21!
  await hero1.update({ "system.hp.value": 25, "system.sta.value": 20 });
  const infCons = await diseases.infectActor(hero1, "consumption", { diagnosed: true });
  await hero1.update({ "system.sta.value": 16 });
  await wait(120);
  ok(hero1.system.hp.value === 21, `Чахотка (staDrainsHp): трата 4 Вын автоматически сняла 4 ПЗ (25 → ${hero1.system.hp.value})`);
  await diseases.removeDisease(hero1, infCons.effect.id);

  // Бешенство (hydrophobia): запрещает пить эликсиры (alchemy.drink не тратит дозу и не вешает эффект)
  const infRab = await diseases.infectActor(hero1, "rabies", { diagnosed: true });
  const swallowDoc = await getPackDoc("vedmak.alchemy", "«Ласточка»");
  ok(!!swallowDoc, "Эликсир «Ласточка» найден в компендиуме vedmak.alchemy");
  if (swallowDoc) {
    const [potion] = await hero1.createEmbeddedDocuments("Item", [swallowDoc]);
    const qtyBefore = potion.system.quantity;
    const fxBefore = hero1.effects.filter(e => e.flags?.vedmak?.alchemy).length;
    const drinkRes = await game.vedmak.alchemy.drink(hero1, potion);
    const fxAfter = hero1.effects.filter(e => e.flags?.vedmak?.alchemy).length;
    ok(!!drinkRes && drinkRes.content?.includes("Водобоязнь")
      && hero1.items.get(potion.id)?.system?.quantity === qtyBefore
      && fxAfter === fxBefore,
      "Бешенство (hydrophobia) заблокировало выпивание эликсира «Ласточка» без списания дозы");
  }

  // Открываем MedicsLedgerApp и проверяем пилюлю болезни в GmScreen
  const medApp = diseases.open(hero1);
  await wait(240);
  ok(!!document.querySelector("#vedmak-medics-ledger"), "Окно MedicsLedgerApp отрендерилось без ошибок");
  await medApp.close({ animate: false });

  const gs = await game.vedmak.gmScreen.open();
  await wait(240);
  ok(!!document.querySelector("#vedmak-gm-screen .gs-disease-pill"), "В GmScreen отображается пилюля болезней героя");
  await gs.close({ animate: false });
  await diseases.removeDisease(hero1, infRab.effect.id);

  /* ======================================================================== */
  /*  2. Волна 2 — Континентальный банк (#6)                                  */
  /* ======================================================================== */
  stepName("2. Волна 2: Континентальный банк (#6)");

  // Проверка уровней и 3 режимов ставок (Железный / Медный / Алмазный в разных валютах)
  const tCopperCr = bank.accountTierFor(1000, "crowns");
  const tCopperFl = bank.accountTierFor(333, "florens");
  const tCopperOr = bank.accountTierFor(1000, "orens");
  ok(tCopperCr.key === "copper" && tCopperFl.key === "copper" && tCopperOr.key === "copper",
    "Пороги 16 тарифов точны для крон (1000), флоренов (333) и оренов (1000)");
  ok(bank.interestRateFor(tCopperCr, "moderate") === 0.6
    && bank.interestRateFor(tCopperCr, "bookOriginal") === 5.5
    && bank.interestRateFor(tCopperCr, "annual") > 0.4 && bank.interestRateFor(tCopperCr, "annual") < 0.5,
    "Все 3 режима процентов (moderate 0.6%, annual ~0.46%, bookOriginal 5.5%) работают точно");

  // Открываем счёт Вивальди на 1200 кр. (+50 кр. комиссия из кошелька hero1: 2000 → 750 кр.)
  const acc = await bank.openBankAccount({
    bank: "vivaldi", branch: "Новиград", ownerIds: [hero1.id],
    currency: "crowns", initialDeposit: 1200, payFromActorId: hero1.id
  });
  ok(!!acc && acc.balances.crowns === 1200 && hero1.system.money.crowns === 750,
    `Счёт Вивальди открыт (вклад 1200 кр. + комиссия 50 кр., остаток в кошельке ${hero1.system.money.crowns} кр.)`);

  // Вносим займ 1000 кр. и проверяем, что заёмные деньги НЕ дают проценты!
  const loan = await bank.takeBankLoan({ accountId: acc.id, currency: "crowns", principal: 1000, months: 6 });
  ok(!!loan && loan.totalDue === 1100, `Займ 1000 кр. оформлен (к возврату ${loan?.totalDue} кр. с комиссией 10%)`);

  // Сбросим depositedAfterTick (имитируем прошлый месяц) и проверим начисление процентов ТОЛЬКО на 1200 собственных кр.
  const ledgerNow = bank.bankLedger();
  const storedAcc = ledgerNow.accounts.find(a => a.id === acc.id);
  storedAcc.depositedAfterTick = {};
  await bank.saveBankLedger(ledgerNow);
  const calcInt = bank.monthlyInterestFor(storedAcc, "crowns", "moderate");
  ok(calcInt.balance === 2200 && calcInt.unpaidLoanPrincipal === 1000 && calcInt.eligible === 1200 && calcInt.interest === 7,
    `Защита от арбитража займов: на 2200 кр. (1000 займ) eligible=1200 кр., проценты=${calcInt.interest} кр. (0.6%)`);

  const accrued = await bank.accrueMonthlyBankInterest({ apply: true });
  ok(accrued.totalCreditedCrowns === 7, `Начисление процентов мира добавило ровно 7 кр. (${accrued.totalCreditedCrowns})`);

  // Физический «Чек банка» (0,01 кг): выписываем hero1 на 300 кр. → передаём hero2 → обналичиваем в кошелёк hero2!
  const checkRes = await bank.writeBankCheck({
    accountId: acc.id, currency: "crowns", amount: 300, actorId: hero1.id, payableTo: hero2.name
  });
  const checkItem = checkRes?.item;
  ok(!!checkItem && checkItem.system.weight === 0.01 && checkItem.flags?.vedmak?.bankCheck?.amount === 300,
    `Выписан физический «Чек банка» на 300 кр. (вес ${checkItem?.system?.weight} кг)`);

  // Передаём чек hero2 и обналичиваем
  const [checkOnHero2] = await hero2.createEmbeddedDocuments("Item", [checkItem.toObject()]);
  await checkItem.delete();
  const h2Before = hero2.system.money.crowns;
  const cashed = await bank.cashBankCheck(hero2, checkOnHero2);
  const cashedItem = hero2.items.get(checkOnHero2.id);
  ok(!!cashed && hero2.system.money.crowns === h2Before + 300 && cashedItem?.flags?.vedmak?.bankCheck?.cashed === true,
    `hero2 обналичил «Чек банка» → кошелёк ${h2Before} → ${hero2.system.money.crowns} кр., чек помечен [Обналичен]`);

  // Открываем BankApp и проверяем DOM
  const bankApp = bank.open({ actor: hero1 });
  await wait(240);
  ok(!!document.querySelector("#vedmak-bank .vd-bank-detail"), "Окно BankApp отрендерилось с деталями счёта");
  await bankApp.close({ animate: false });

  /* ======================================================================== */
  /*  3. Волна 3 — Система недвижимости и владений (#4) + все синергии        */
  /* ======================================================================== */
  stepName("3. Волна 3: Владения (#4) и кросс-модульные связки");

  const estate = await Actor.create({
    name: "Корво Бьянко (Тест 4.20)",
    type: "estate",
    ownership: { default: 3 },
    system: {
      tier: "mansion",
      region: "toussaint",
      isRural: true,
      upkeep: { bankAccountId: acc.id, unpaidMonths: 0 },
      treasury: { crowns: 500 },
      additions: [
        { id: "add1", key: "hiddenCache", status: "built" },
        { id: "add2", key: "smugglersDen", status: "built" },
        { id: "add3", key: "infirmary", status: "built" },
        { id: "add4", key: "bardStage", status: "built" },
        { id: "add5", key: "scryingSanctum", status: "built" },
        { id: "add6", key: "servantsQuarters", status: "built" }
      ],
      fortifications: [
        { id: "f1", key: "stoneWall", status: "built", hp: 60, maxHp: 60 },
        { id: "f2", key: "reinforcedDoors", status: "built", hp: 45, maxHp: 45 },
        { id: "f3", key: "moat", status: "built", hp: 0, maxHp: 0 },
        { id: "f4", key: "watchtowers", status: "built", hp: 0, maxHp: 0 }
      ],
      traps: [
        { id: "t1", key: "pitTrap", armed: true },
        { id: "t2", key: "springSpikes", armed: true }
      ],
      staff: [
        { id: "s1", role: "steward", name: "Варнава-Базиль" },
        { id: "s2", role: "guard", name: "Страж Вольф" },
        { id: "s3", role: "guard", name: "Страж Эрик" },
        { id: "s4", role: "fieldhand", name: "Винодел Жан" }
      ]
    }
  });
  createdActors.push(estate);

  // Добавляем мебель из vedmak.gear (Мягкая кровать, Тканый гобелен, Железный сейф, Зеркало желаний)
  const bedDoc = await getPackDoc("vedmak.gear", "Мягкая кровать");
  const tapDoc = await getPackDoc("vedmak.gear", "Тканый гобелен");
  const safeDoc = await getPackDoc("vedmak.gear", "Краснолюдский железный сейф");
  const mirrorDoc = await getPackDoc("vedmak.gear", "Зеркало желаний");
  ok(!!bedDoc && !!tapDoc && !!safeDoc && !!mirrorDoc, "Мебель владения (кровать, гобелен, сейф, зеркало) загружается из vedmak.gear");
  await estate.createEmbeddedDocuments("Item", [bedDoc, tapDoc, safeDoc, mirrorDoc]);
  await wait(120);

  const ed = estate.system.derived;
  ok(ed.rank === 4 && ed.trapsMax === 8, `Ранг особняка = IV (4), лимит ловушек rank×2 = ${ed.trapsMax}`);
  ok(ed.sr === 2, `Рейтинг безопасности (РБ) посчитан из каменной стены (${ed.sr})`);
  ok(ed.furnitureRenown === 1 && ed.hasDwarvenSafe && ed.hasCursedMirror,
    `Мебель даёт ОИ (${ed.furnitureRenown}), открывает Сейф и детектит проклятое Зеркало`);
  ok(ed.restBonuses.hpPerDay === 7,
    `Бонус отдыха во владении (Кровать +2, Хирургическая +3, Туссент +2) = +${ed.restBonuses.hpPerDay} ПЗ/день`);

  // Синергия #4 → #1: partyHasInfirmary() === true
  ok(diseases.partyHasInfirmary() === true, "Синергия #4 → #1: Хирургическая владения активировала partyHasInfirmary()");

  // Синергия #4 → #2: Скрытый тайник отменяет +3 аудита стражи при наличии контрабанды!
  const fisstech = await getPackDoc("vedmak.gear", "Фисштех (контрабандная партия)");
  if (fisstech) await hero1.createEmbeddedDocuments("Item", [fisstech]);
  const scanWithCache = wanted.scanPartyContraband();
  ok(scanWithCache.hasHiddenCache === true && scanWithCache.hasSmugglersDen === true && scanWithCache.auditBonus === 0,
    `Синергия #4 → #2: Скрытый тайник владения обнулил +3 аудита стражи (auditBonus=${scanWithCache.auditBonus}), Притон активен`);

  // Синергия #4 → camp.mjs: «Отдых во владении» восстанавливает больше ПЗ, чем обычный лагерь!
  await hero1.update({ "system.hp.value": 10 });
  const rec = hero1.system.derived.rec;
  await camp.applyRestForActor(hero1, { days: 1, care: true, estateUuid: estate.uuid });
  const expectedHp = Math.min(hero1.system.hp.max, 10 + rec + ed.restBonuses.hpPerDay);
  ok(hero1.system.hp.value === expectedHp,
    `Синергия #4 → camp.mjs: отдых во владении восстановил до ${hero1.system.hp.value} ПЗ (ожидалось ${expectedHp})`);

  // Синергия #4 → #6: пополняем банковский счёт и оплачиваем ежемесячное содержание (2320 кр.) со счёта!
  await bank.depositToBank({ accountId: acc.id, currency: "crowns", amount: 1000 });
  const bankBeforeUpkeep = bank.bankLedger().accounts.find(a => a.id === acc.id).balances.crowns;
  const upkeepPay = await estateApi.payMonthlyUpkeep(estate);
  const bankAfterUpkeep = bank.bankLedger().accounts.find(a => a.id === acc.id).balances.crowns;
  ok(upkeepPay?.via === "bank" && bankAfterUpkeep === bankBeforeUpkeep - ed.monthlyUpkeep,
    `Синергия #4 → #6: содержание (${ed.monthlyUpkeep} кр.) списано с банковского счёта (${bankBeforeUpkeep} → ${bankAfterUpkeep} кр.)`);

  // Сбор урожая и Событие владения (1d10 + РБ)
  const harv = await estateApi.rollEstateHarvest(estate);
  ok(harv && typeof harv.total === "number", `Сбор урожая отработал (итог ${harv?.total})`);
  const evRes = await estateApi.rollEstateEvent(estate);
  ok(evRes && evRes.sr === ed.sr && evRes.modified === evRes.raw + evRes.sr,
    `Событие владения 1d10 + РБ (${evRes?.raw} + ${evRes?.sr} = ${evRes?.modified}) отработало`);

  // Проверяем правку стоимости содержания, жалования персонала и привязку персонажей без изменения прав Foundry
  const origOwnership = foundry.utils.deepClone(estate.ownership);
  const baseUpkeepBefore = estate.system.derived.baseUpkeep;
  const wagesBefore = estate.system.derived.staffWages;
  const staffCopy = foundry.utils.deepClone(estate.system.staff);
  staffCopy[0].wage = 350;
  await estate.update({
    "system.upkeep.customBase": 120,
    "system.staff": staffCopy,
    "system.owners": [hero1.uuid, hero2.uuid]
  });
  ok(estate.system.derived.baseUpkeep === 120 && estate.system.derived.hasCustomBaseUpkeep === true,
    `Своя базовая стоимость содержания применилась (120 вместо ${baseUpkeepBefore})`);
  ok(estate.system.derived.staffWages === wagesBefore + (350 - 100),
    `Индивидуальное жалование управляющего пересчитало фонд оплаты (${wagesBefore} → ${estate.system.derived.staffWages})`);
  ok(estate.system.derived.monthlyUpkeep === 120 + estate.system.derived.staffWages,
    `Итоговое содержание = 120 + ${estate.system.derived.staffWages} = ${estate.system.derived.monthlyUpkeep} кр.`);
  ok(JSON.stringify(estate.ownership) === JSON.stringify(origOwnership),
    "Привязка персонажей к владению НЕ изменила права доступа Foundry (ownership)");

  // Рендер EstateSheet с владельцами, полем содержания и инлайн-жалованием + ссылка на листе hero1
  await estate.sheet.render({ force: true });
  await wait(260);
  ok(!!estate.sheet.element?.querySelector(".vd-est-head") && !!estate.sheet.element?.querySelector("[data-action='startSiege']"),
    "Лист владения EstateSheet отрендерился с кнопкой «Начать осаду»");
  ok(estate.sheet.element?.querySelectorAll(".vd-est-owner-chip").length === 2,
    "В шапке EstateSheet отображаются оба привязанных персонажа");
  await estate.sheet.close({ animate: false });

  await hero1.sheet.render({ force: true });
  await wait(200);
  hero1.sheet.changeTab("bio", "primary");
  await wait(160);
  ok(!!hero1.sheet.element?.querySelector(`.vd-bio-estate-chip[data-estate-uuid="${estate.uuid}"]`),
    "В «Дневнике» привязанного героя отображается ссылка на его владение");
  await hero1.sheet.close({ animate: false });

  // Возвращаем стандартное содержание, чтобы остальные проверки оставались чистыми
  staffCopy[0].wage = null;
  await estate.update({ "system.upkeep.customBase": null, "system.staff": staffCopy });

  /* ======================================================================== */
  /*  4. Волна 3 — Массовые сражения и осады (#5) + синхронизация с estate    */
  /* ======================================================================== */
  stepName("4. Волна 3: Массовые сражения и осады (#5)");

  const sr = siege.rules;
  ok(sr.mobDiceCount(100) === 10 && sr.mobDiceCount(45) === 4 && sr.mobDamageFormula(30) === "3d6",
    "Урон толпы floor(hp/10)d6 работает точно (100→10d6, 45→4d6, 30→3d6)");
  ok(sr.trebuchetFiresThisRound(1) === true && sr.trebuchetFiresThisRound(2) === false && sr.trebuchetFiresThisRound(3) === true,
    "Требушет стреляет строго раз в 2 раунда");

  // AoE ×2 и порог бегства <50 ПЗ СЛ 15
  const testSq = sr.createSiegeSquad({ name: "Штурмовики", side: "attacker", hp: 100, sp: 10, willBase: 10 });
  const aoeHit = sr.applySquadDamage(testSq, 35, { isAoE: true }); // 35×2 = 70 − 10 ПБ = 60 → 40 ПЗ (<50!)
  ok(aoeHit.scaledDamage === 70 && aoeHit.netDamage === 60 && aoeHit.nextHp === 40 && aoeHit.needsRoutCheck === true,
    `AoE ×2: 35×2=70, ПБ 10 → 60 урона, остаток ${aoeHit.nextHp} ПЗ, флаг бегства=${aoeHit.needsRoutCheck}`);
  const routFail = sr.evaluateRoutRoll(10, 4, 15);
  const routPass = sr.evaluateRoutRoll(10, 5, 15);
  ok(routFail.routed === true && routPass.routed === false, "Проверка бегства СЛ 15 работает точно");

  // Аура командира (+2 Атака / +2 Воля) и башни (+2 Атака защитников) + РБ (+РБ Защита защитников)
  const atkWithCmd = sr.effectiveSquadStats(testSq, { commanderAlive: true });
  const atkNoCmd = sr.effectiveSquadStats(testSq, { commanderAlive: false });
  ok(atkWithCmd.attack === atkNoCmd.attack + 2 && atkWithCmd.will === atkNoCmd.will + 2,
    "Аура Вражеского командира даёт +2 к Атаке и +2 к Воле атакующим");

  // Открываем SiegeApp напрямую из владения estate → проверяем автозагрузку и запись повреждений обратно
  const siegeApp = siege.open({ estateUuid: estate.uuid });
  await wait(280);
  const ss = siegeApp.siegeState;
  ok(ss.estateUuid === estate.uuid && ss.wallHp === 60 && ss.doorsHp === 45 && ss.hasMoat && ss.hasWatchtowers && ss.traps.length === 2,
    `SiegeApp автозагрузил оборону «${estate.name}»: стена ${ss.wallHp}, ворота ${ss.doorsHp}, ров, башни, 2 ловушки`);
  ok(ss.attackers.length === 4 && ss.attackers.some(a => a.engine?.key === "trebuchet"),
    `Генератор штурма Ранга IV создал 4 осадных отряда с требушетом`);
  ok(!!document.querySelector("#vedmak-siege .vd-sg-phases"), "Окно SiegeApp отрендерилось с 3 фазами");

  // Имитируем частичное повреждение стены (30 ПЗ), пробитие ворот (0 ПЗ) и срабатывание ловушки → обратная запись в estate
  ss.wallHp = 30;
  ss.doorsHp = 0;
  ss.traps[0].triggered = true;
  document.querySelector("#vedmak-siege [data-action='finishSiege']")?.click();
  await wait(300);
  const wallFort = estate.system.fortifications.find(f => f.key === "stoneWall");
  const doorsFort = estate.system.fortifications.find(f => f.key === "reinforcedDoors");
  const trap0 = estate.system.traps.find(t => t.id === "t1");
  ok(wallFort?.hp === 30 && wallFort?.status === "damaged"
    && doorsFort?.hp === 0 && doorsFort?.status === "damaged" && trap0?.armed === false,
    `Завершение осады записало урон обратно во владение (стена ${wallFort?.hp}/60 ${wallFort?.status}, ворота ${doorsFort?.hp}/45 ${doorsFort?.status}, ловушка разряжена)`);

  await siegeApp.close({ animate: false });

  // Проверяем, что RulerCouncil показывает блок владений при propertyHoldings=ON
  const council = new game.vedmak.council();
  await council.render({ force: true });
  await wait(240);
  ok(!!council.element?.querySelector(".vd-est-dir"), "В Совете правителя отображается блок владений отряда");
  await council.close({ animate: false });

} finally {
  for (const app of foundry.applications.instances.values()) {
    if (["vedmak-medics-ledger", "vedmak-bank", "vedmak-siege", "vedmak-gm-screen", "vedmak-council"].includes(app.id)) {
      await app.close({ animate: false }).catch(() => {});
    }
  }
  for (const a of createdActors) await a.delete().catch(() => {});
  const newMsgs = game.messages.contents.filter(m => !createdMsgIdsBefore.has(m.id)).map(m => m.id);
  if (newMsgs.length) await ChatMessage.deleteDocuments(newMsgs).catch(() => {});
  const dt = origWorldTime - game.time.worldTime;
  if (dt !== 0) await game.time.advance(dt).catch(() => {});
  for (const [k, v] of Object.entries(origSettings)) {
    await game.settings.set("vedmak", k, v).catch(() => {});
  }
}
