// Сквозная проверка Волны 0 («Переработка словесного боя») и Волны 1
// («Книга дипломата» #3 + «Дурная слава, розыск и чёрный рынок» #2):
//  1) RAW-изоляция при выключенных хоумрулах (ContractBoardApp 2 вкладки, шкала −3..+3, нет fence, контрабанда скрыта);
//  2) Волна 0 (verbalOverhaul): группы/инструменты, иммунитет Школы Кота и ведьмаков, стойкий штраф −5 при 0 Реш,
//     восстановление духа, кнопка «Расширенный торг» в LootSheet, сворачивание под-опций в SettingsConfig;
//  3) Волна 1 — Книга дипломата (#3): 32 фракции каталога, добавление Гавенкаров, обратимость −3..+3 ↔ −100..+100,
//     наценки/отказ лавок, очередь слухов + Пульс Календаря, цепная реакция и узнавание 1d10 ≤ Реп;
//  4) Волна 1 — Розыск и чёрный рынок (#2): 3-я вкладка ContractBoardApp, шаг 0,5, удвоение/отказ обычных лавок,
//     скупщик fence (70% / 100% у Поборника Гавенкаров), 15 предметов контрабанды, Аудит безопасности (+3),
//     пилюля Розыска в GmScreen и чистое отключение всех тумблеров.
const until = async (fn, ms = 3000) => { for (let t = 0; t < ms; t += 80) { if (fn()) return true; await wait(80); } return !!fn(); };

const SETTING_KEYS = [
  "verbalOverhaul", "voPhysicalCombat", "voOneVsOne", "voResolveRecovery", "voExpandedHaggling",
  "diplomatsLedger", "wantedHeat", "medicsLedger", "continentalBank", "propertyHoldings", "massCombatSiege",
  "factions", "diplomatRumors"
];
const origSettings = Object.fromEntries(
  SETTING_KEYS.map(k => [k, foundry.utils.deepClone(game.settings.get("vedmak", k))])
);
const origWorldTime = game.time.worldTime;

const { CompendiumBrowser } = game.vedmak.browser;
const verbal = game.vedmak.verbal;
const contracts = game.vedmak.contracts;
const wanted = game.vedmak.wanted;

const createdActors = [];
const createdMsgIdsBefore = new Set(game.messages.contents.map(m => m.id));

const getPackDoc = async (packId, name) => {
  const pack = game.packs.get(packId);
  const hit = (await pack.getIndex()).find(e => e.name === name);
  return hit ? (await pack.getDocument(hit._id)).toObject() : null;
};

try {
  // Гарантируем чистый RAW-старт (независимо от состояния тестового мира)
  for (const k of ["verbalOverhaul", "diplomatsLedger", "wantedHeat", "medicsLedger", "continentalBank", "propertyHoldings", "massCombatSiege"]) {
    await game.settings.set("vedmak", k, false);
  }
  await game.settings.set("vedmak", "voExpandedHaggling", false);
  await game.settings.set("vedmak", "factions", { seeded: false, list: [] });
  await game.settings.set("vedmak", "diplomatRumors", { list: [] });
  await wait(250);

  /* ======================================================================== */
  /*  1. Базовая RAW-изоляция (все 7 новых хоумрулов выключены)               */
  /* ======================================================================== */
  stepName("1. RAW-изоляция (все новые хоумрулы OFF)");

  const rawGroups = verbal.activeVerbalGroups();
  ok(rawGroups.some(g => g.key === "empathic") && !rawGroups.some(g => g.key === "tools"),
    "При verbalOverhaul=OFF активны базовые группы Корника (empathic, без tools)");

  const cbRaw = await contracts.open({ tab: "factions" });
  await wait(260);
  const cbTabsRaw = [...document.querySelectorAll("#vedmak-contracts [data-action='switchTab']")];
  ok(cbTabsRaw.length === 2, `При wantedHeat=OFF в Доске заказов ровно 2 вкладки (${cbTabsRaw.length})`);
  ok(!document.querySelector("#vedmak-contracts .vd-rumor-bar"), "При diplomatsLedger=OFF полосы слухов нет");
  await cbRaw.close({ animate: false });

  // В Браузере компендиумов контрабанда и мебель скрыты
  const browserRaw = new CompendiumBrowser();
  await browserRaw.render({ force: true });
  await wait(300);
  const rawIndex = await browserRaw._ensureIndex?.() ?? [];
  const rawGearEntries = rawIndex.filter(e => e.pack === "vedmak.gear");
  if (rawGearEntries.length) {
    ok(!rawGearEntries.some(e => e.name === "Фисштех (контрабандная партия)"), "RAW: контрабанда («Фисштех») скрыта в Браузере");
    ok(!rawGearEntries.some(e => e.name === "Мягкая кровать"), "RAW: мебель («Мягкая кровать») скрыта в Браузере");
  }
  await browserRaw.close({ animate: false });

  // Создаём тестовых актёров (обычный герой, ведьмак Школы Кота, лавка)
  const hero = await Actor.create({
    name: "Тест-Дипломат (4.20)",
    type: "character",
    ownership: { default: 3 },
    system: {
      stats: {
        int: { base: 7 }, ref: { base: 6 }, dex: { base: 6 }, body: { base: 6 },
        spd: { base: 6 }, emp: { base: 8 }, cra: { base: 5 }, will: { base: 7 }, luck: { base: 5 }
      },
      reputation: { value: 4, fame: "Знаменитый переговорщик" },
      money: { crowns: 500 },
      skills: {
        persuasion: { value: 6 }, charisma: { value: 5 }, intimidation: { value: 4 },
        seduction: { value: 4 }, deceit: { value: 4 }, resistCoercion: { value: 5 },
        business: { value: 5 }, etiquette: { value: 4 }
      }
    }
  });
  createdActors.push(hero);

  const catWitcher = await Actor.create({
    name: "Ведьмак Кота (4.20)",
    type: "character",
    system: {
      stats: {
        int: { base: 6 }, ref: { base: 8 }, dex: { base: 8 }, body: { base: 7 },
        spd: { base: 7 }, emp: { base: 4 }, cra: { base: 5 }, will: { base: 8 }, luck: { base: 4 }
      },
      details: { school: "cat" },
      skills: { resistCoercion: { value: 6 }, intimidation: { value: 5 } }
    }
  });
  const witcherRaceDoc = await getPackDoc("vedmak.races", "Ведьмак");
  if (witcherRaceDoc) await catWitcher.createEmbeddedDocuments("Item", [witcherRaceDoc]);
  createdActors.push(catWitcher);

  const shop = await Actor.create({
    name: "Лавка Новиграда (4.20)",
    type: "loot",
    system: { kind: "shop", shopProfile: "merchant", factionId: "redania", markup: 100, buyback: 50 }
  });
  createdActors.push(shop);

  // При wantedHeat=OFF профиль fence скрыт в селекторе LootSheet
  await shop.sheet.render({ force: true });
  await wait(240);
  const profOptsRaw = [...(shop.sheet.element?.querySelectorAll("select[name='system.shopProfile'] option") ?? [])].map(o => o.value);
  ok(!profOptsRaw.includes("fence"), "RAW: профиль «Скупщик краденого» (fence) скрыт при wantedHeat=OFF");
  ok(!shop.sheet.element?.querySelector("[data-action='expandedHaggle']"), "RAW: кнопка «Расширенный торг» скрыта при voExpandedHaggling=OFF");
  await shop.sheet.close({ animate: false });

  /* ======================================================================== */
  /*  2. Волна 0 — Переработка словесного боя (verbalOverhaul)                */
  /* ======================================================================== */
  stepName("2. Волна 0: Переработка словесного боя (Verbal Overhaul)");

  await game.settings.set("vedmak", "verbalOverhaul", true);
  await game.settings.set("vedmak", "voResolveRecovery", "simple5");
  await game.settings.set("vedmak", "voExpandedHaggling", true);
  await wait(240);

  const voGroups = verbal.activeVerbalGroups();
  ok(voGroups.some(g => g.key === "friendly") && voGroups.some(g => g.key === "antagonistic")
    && voGroups.some(g => g.key === "friendlyTools") && voGroups.some(g => g.key === "antagonisticTools"),
    "VO ON: активны группы Дружелюбные, Враждебные, Дружелюбные и Враждебные приёмы");
  const friendlyKeys = voGroups.find(g => g.key === "friendly")?.actions?.map(a => a.key) ?? [];
  ok(friendlyKeys.includes("haggle"), "При voExpandedHaggling=ON в Дружелюбных атаках появился «Торговаться»");

  const vCtx = verbal.verbalContext(hero);
  ok(vCtx.voEnabled === true, "verbalContext(hero).voEnabled === true");
  ok(verbal.verbalContext(catWitcher).pills.some(p => p.label.includes("Кота")),
    "Ведьмак Школы Кота (system.details.school='cat') распознаётся в Переработке");

  // Стойкий штраф −5 при падении Решительности до 0 и восстановление отдыхом
  const baseMax = verbal.currentResolve(hero).baseMax;
  ok(baseMax > 10, `Базовая Решительность героя > 10 (${baseMax})`);
  await hero.setFlag("vedmak", "resolvePenalty", 5);
  await verbal.setDuelResolve(hero, 0);
  const broken = verbal.currentResolve(hero);
  ok(broken.penalty === 5 && broken.max === baseMax - 5 && broken.value === 0,
    `Стойкий штраф −5 режет максимум Решительности (${broken.max} = ${baseMax} − 5)`);

  await verbal.recoverResolveOnRest(hero, { mode: "night", days: 1 });
  const afterRest = verbal.currentResolve(hero);
  ok(afterRest.penalty === 0 && afterRest.max === baseMax,
    `Ночной отдых (режим simple5) снял стойкий штраф −5 (${afterRest.value}/${afterRest.max})`);

  // Карточки хоумрулов во вкладке «Хоумрулы» (VO, Медик, Банк): включённость и состояние доп. опций
  const settingsApp = await game.vedmak.openSettings();
  await wait(240);
  const sysTab = document.querySelector("#settings-config section[data-category='system']");
  const voSpot = sysTab?.querySelector(".vd-hb-card[data-hb='verbalOverhaul']");
  const medSpot = sysTab?.querySelector(".vd-hb-card[data-hb='medicsLedger']");
  const bankSpot = sysTab?.querySelector(".vd-hb-card[data-hb='continentalBank']");
  ok(!!voSpot && voSpot.classList.contains("is-active"),
    "Карточка VO во вкладке «Хоумрулы» подсвечена, когда verbalOverhaul=ON");
  ok(!!medSpot && !medSpot.classList.contains("is-active"),
    "Карточка «Журнала медика» не подсвечена, пока medicsLedger=OFF");
  ok(!!bankSpot && /Режим процентов/.test(bankSpot.querySelector(".vd-hb-sum")?.textContent ?? ""),
    `Карточка «Континентального банка» показывает режим процентов (${bankSpot?.querySelector(".vd-hb-sum")?.textContent})`);
  await settingsApp.close({ animate: false });

  // Проверяем кнопку «Торг (VO)» в LootSheet при voExpandedHaggling=ON
  await shop.sheet.render({ force: true });
  await wait(240);
  ok(!!shop.sheet.element?.querySelector("[data-action='expandedHaggle']"),
    "VO ON + voExpandedHaggling=ON: в LootSheet появилась кнопка «Торг (VO)»");
  await shop.sheet.close({ animate: false });

  // Проверяем рендер вкладки «Словесный бой» на листе героя
  await hero.sheet.render({ force: true });
  await wait(240);
  hero.sheet.changeTab("combat", "primary");
  await wait(160);
  hero.sheet.element?.querySelector("[data-action='combatSub'][data-sub='social']")?.click();
  await wait(160);
  const hasVoGroups = !!hero.sheet.element?.querySelector(".duel-group.friendlyTools")
    && !!hero.sheet.element?.querySelector(".duel-group.antagonisticTools");
  ok(hasVoGroups, "На вкладке «Словесный бой» листа героя отображаются группы Переработки словесного боя");
  await hero.sheet.close({ animate: false });

  /* ======================================================================== */
  /*  3. Волна 1 — Книга дипломата (#3)                                       */
  /* ======================================================================== */
  stepName("3. Волна 1: Книга дипломата (#3)");

  // Сначала зададим старый RAW-рейтинг Редании (+2) лично герою, чтобы проверить обратимость и изоляцию
  await contracts.shiftFactionStanding("redania", 2, "Тестовая услуга RAW", { actor: hero, immediate: true });
  ok(contracts.actorFactionStanding(hero, "redania") === 2 && contracts.actorFactionStanding(catWitcher, "redania") === 0,
    `RAW: личный standing Редании у hero = +2, у catWitcher = 0 (полная изоляция)`);

  await game.settings.set("vedmak", "diplomatsLedger", true);
  await wait(220);

  ok(contracts.FACTIONS_CATALOG.length === 32, `Каталог «Книги дипломата» содержит 32 фракции (${contracts.FACTIONS_CATALOG.length})`);
  ok(contracts.standing3To100(2) === 35 && contracts.standing100To3(-80) === -3,
    "Конвертер шкал −3..+3 ↔ −100..+100 работает точно");

  // Добавляем Гавенкаров из каталога и поднимаем лично hero до Поборника (+55)
  const hav = await contracts.addCatalogFaction("havekar");
  ok(hav?.id === "havekar", "Фракция «Гавенкары» добавлена из каталога 32 фракций");
  await contracts.shiftFactionStanding("havekar", 55, "Крупная сделка", { actor: hero, immediate: true });
  ok(contracts.isHavekarChampion(hero) === true && contracts.isHavekarChampion(catWitcher) === false,
    "При личном ПФ +55 у Гавенкаров isHavekarChampion(hero) === true, а у catWitcher === false");

  // Цены лавки Редании для hero: Ally (+35) → скидка −20%, Nemesis (−80) → отказ, у catWitcher — нейтрально!
  const allyMod = contracts.factionShopModifiers("redania", hero);
  ok(allyMod.markupDelta === -20 && allyMod.refuse === false,
    `Дипломат: при личном ПФ +35 (Союзник) лавка даёт скидку −20% (${allyMod.markupDelta}%)`);
  await contracts.shiftFactionStanding("redania", -115, "Измена Редании", { actor: hero, immediate: true });
  const nemMod = contracts.factionShopModifiers("redania", hero);
  ok(nemMod.refuse === true && contracts.factionShopModifiers("redania", catWitcher).refuse === false,
    "Дипломат: при личном ПФ ≤ −51 лавка Редании отказывает hero, но обслуживает catWitcher");

  // Проверяем, что старый RAW standing=2 сохранился при выключении diplomatsLedger!
  await game.settings.set("vedmak", "diplomatsLedger", false);
  await wait(160);
  ok(contracts.actorFactionStanding(hero, "redania") === 2,
    `Обратимость: при выключении diplomatsLedger прежний личный RAW standing=+2 не затёрт`);
  await game.settings.set("vedmak", "diplomatsLedger", true);
  await wait(160);

  // Очередь слухов + Пульс Календаря (персонально на hero)
  const queued = await contracts.shiftFactionStanding("temeria", 15, "Спасение темерского обоза", { actor: hero, speed: "regional" });
  ok(queued?.queued === true && contracts.diplomatRumors().some(r => r.id === queued.rumor.id && r.actorUuid === hero.uuid),
    "Региональный слух (1d6 дней) поставлен в очередь diplomatRumors с привязкой к hero");

  // Продвигаем время на 8 дней → Пульс Календаря должен прислать шёпот-карточку ГМу
  const msgsBeforePulse = game.messages.contents.length;
  await game.time.advance(8 * 86400);
  const findPulse = () => game.messages.contents.slice(msgsBeforePulse).find(m => m.content?.includes("pulseApplyRumor"));
  await until(() => !!findPulse(), 5000);
  const pulseMsg = findPulse();
  ok(!!pulseMsg, "Пульс Календаря прислал ГМу шёпот-карточку с кнопкой применения созревшего слуха");

  await contracts.applyDiplomatRumor(queued.rumor.id);
  ok(contracts.actorFactionStanding100(hero, "temeria") >= 15 && contracts.actorFactionStanding100(catWitcher, "temeria") === 0,
    `После applyDiplomatRumor вырос ПФ Темерии только у hero (${contracts.actorFactionStanding100(hero, "temeria")})`);

  // Проверка узнавания 1d10 ≤ Репутация
  const recRes = await contracts.rollNpcRecognition("temeria", hero);
  ok(recRes && typeof recRes.recognized === "boolean" && recRes.rep === 4,
    `rollNpcRecognition отработал (d10=${recRes?.rolled ?? "?"}, Реп=${recRes?.rep ?? "?"})`);

  /* ======================================================================== */
  /*  4. Волна 1 — Личная Дурная слава, розыск и чёрный рынок (#2)            */
  /* ======================================================================== */
  stepName("4. Волна 1: Личный розыск, виджет в «Параметрах» и чёрный рынок (#2)");

  await game.settings.set("vedmak", "wantedHeat", true);
  await wait(240);

  // Контрабанда (15 предметов) появляется в компендиуме и Браузере
  const fisstechDoc = await getPackDoc("vedmak.gear", "Фисштех (контрабандная партия)");
  const mirrorDoc = await getPackDoc("vedmak.gear", "Зеркало желаний");
  ok(!!fisstechDoc && fisstechDoc.flags?.vedmak?.contraband === true, "В компендиуме vedmak.gear есть контрабандный «Фисштех (контрабандная партия)»");
  ok(!!mirrorDoc && mirrorDoc.flags?.vedmak?.contraband === true && mirrorDoc.flags?.vedmak?.furniture?.cursedMirror === true,
    "Каноническое «Зеркало желаний» обогащено флагами contraband + cursedMirror (без скрытия из RAW)");

  // Кладём Фисштех герою → scanPartyContraband(hero) видит его и даёт +3 к аудиту стражи
  await hero.createEmbeddedDocuments("Item", [fisstechDoc]);
  const scan1 = wanted.scanPartyContraband(hero);
  ok(scan1.totalItems >= 1 && scan1.auditBonus === 3,
    `scanPartyContraband(hero) обнаружил контрабанду у героя (items=${scan1.totalItems}, auditBonus=+${scan1.auditBonus})`);

  // Повышаем личную Дурную славу hero в Новиграде с шагом 0,5 (профессионализм ×0.5)
  await wanted.adjustHeat("novigrad", 1, "Кража со взломом", { actor: hero, professional: true, silent: true });
  ok(wanted.regionWanted("novigrad", hero).heat === 0.5 && wanted.regionWanted("novigrad", catWitcher).heat === 0,
    "Множитель профессионализма: у hero +0,5 Дурной славы, у catWitcher остаётся 0");
  await wanted.adjustHeat("novigrad", 1, "Свидетель опознал", { actor: hero, silent: true });
  ok(wanted.regionWanted("novigrad", hero).heat === 1.5 && wanted.regionWanted("novigrad", hero).level === 1,
    "Личная Дурная слава hero в Новиграде 1,5 (Уровень 1 — Подозрительный)");

  // В обычной лавке на Ур. 1 наценка ×2 для hero, на Ур. 2 — отказ! А catWitcher торгует без штрафа!
  const modLvl1 = wanted.wantedShopModifiers(shop, "novigrad", hero);
  ok(modLvl1.markupMult === 2 && modLvl1.refuse === false, "Розыск Ур. 1: обычная лавка ×2 для hero без отказа");
  await wanted.adjustHeat("novigrad", 1, "Перестрелка со стражей", { actor: hero, silent: true });
  const modLvl2 = wanted.wantedShopModifiers(shop, "novigrad", hero);
  const modClean = wanted.wantedShopModifiers(shop, "novigrad", catWitcher);
  ok(modLvl2.refuse === true && modClean.refuse === false && modClean.markupMult === 1,
    "Розыск Ур. 2 (2,5): обычная лавка отказывает hero, но обслуживает чистого catWitcher");

  await shop.update({ "system.shopProfile": "fence" });
  const modFence = wanted.wantedShopModifiers(shop, "novigrad", hero);
  ok(modFence.isFence === true && modFence.refuse === false && modFence.contrabandBuybackPct === 100,
    `Скупщик (fence) для hero (Поборник Гавенкаров) не отказывает и выкупает за ${modFence.contrabandBuybackPct}%`);

  // Личный реестр улик и Аудит безопасности (skipDialog)
  const ev = await wanted.addEvidence("novigrad", { actor: hero, text: "Кровавый отпечаток у склада", kind: "physical" });
  ok(!!ev && wanted.regionWanted("novigrad", hero).evidence.some(e => e.id === ev.id),
    "Улика добавлена в личный реестр Новиграда у hero");
  const audit = await wanted.runSecurityAudit("novigrad", { actor: hero, authorityBase: 15, dc: 15, skipDialog: true });
  ok(audit && typeof audit.total === "number", `Аудит безопасности выполнен для hero (итог ${audit?.total ?? "?"})`);

  // Проверяем новый виджет «Репутация и розыск» на вкладке «Параметры» листа персонажа!
  await hero.sheet.render({ force: true });
  await wait(240);
  hero.sheet.changeTab("stats", "primary");
  await wait(160);
  const repPanel = hero.sheet.element?.querySelector(".stats-tab .vd-rep-panel");
  const regSel = repPanel?.querySelector("select[data-rep-region]");
  const facSel = repPanel?.querySelector("select[data-rep-faction]");
  ok(!!repPanel && !!regSel && !!facSel, "На вкладке «Параметры» отображается блок «Репутация и розыск» с выпадающими списками региона и фракции");
  regSel.value = "novigrad";
  regSel.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(160);
  const heatText = hero.sheet.element?.querySelector(".vd-rep-wanted .vd-rep-val")?.textContent ?? "";
  ok(/2[.,]5/.test(heatText), `Выбор Новиграда в «Параметрах» показал личную славу 2.5 (${heatText})`);
  await hero.sheet.close({ animate: false });

  // Проверяем UI: 3-я вкладка «Розыск» в ContractBoardApp (с селектором персонажа) и пилюли в GmScreen
  const cbWanted = await contracts.open({ tab: "wanted", region: "novigrad", actorId: hero.id });
  await wait(260);
  const cbTabsOn = [...document.querySelectorAll("#vedmak-contracts [data-action='switchTab']")];
  ok(cbTabsOn.length === 3, `При wantedHeat=ON в Доске заказов 3 вкладки (${cbTabsOn.length})`);
  ok(!!document.querySelector("#vedmak-contracts .vd-wanted-wrap") && !!document.querySelector("#vedmak-contracts .vd-cb-actor-bar"),
    "Вкладка «Розыск» отрендерилась с выбором персонажа");
  await cbWanted.close({ animate: false });

  const gs = await game.vedmak.gmScreen.open();
  await wait(280);
  ok(!!document.querySelector("#vedmak-gm-screen .gs-wanted-pill"), "На карточках героев GmScreen появились личные индикаторы Дурной славы");
  await gs.close({ animate: false });

  // Сброс всех тумблеров → 0 следов в UI
  await game.settings.set("vedmak", "wantedHeat", false);
  await game.settings.set("vedmak", "diplomatsLedger", false);
  await game.settings.set("vedmak", "verbalOverhaul", false);
  await wait(240);
  const cbClean = await contracts.open({ tab: "factions" });
  await wait(220);
  ok(document.querySelectorAll("#vedmak-contracts [data-action='switchTab']").length === 2,
    "После выключения wantedHeat 3-я вкладка мгновенно исчезла");
  await cbClean.close({ animate: false });

} finally {
  // Закрываем открытые окна и чистим тестовые данные
  for (const app of foundry.applications.instances.values()) {
    if (["vedmak-contracts", "vedmak-gm-screen", "settings-config"].includes(app.id)) {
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
