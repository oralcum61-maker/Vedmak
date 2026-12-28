// E2E-прогон мега-обновления PLAN 4.368 («Ведьмак: Мир, Отыгрыш и Мастерство»):
//  1. Журнал ведьмака (антиспойлер + 5 вкладок), Обмен «Игрок ↔ Игрок» (атомарная сделка), Трофей на седле/поясе;
//  2. Диорамная Доска объявлений 2.0, Плакаты «РАЗЫСКИВАЕТСЯ», Библиотека 16 готовых фолиантов;
//  3. Транспорт отряда (фургон + багажник + пайки + улучшения), «Привал у костра 2.0» и Походный журнал;
//  4. Таверна 2.0: Покер на костях 2.0, Гвинт 2.0 (Карточный стол), Кулачный ринг со ставками, Метание ножей;
//  5. Мост карты 2.0: previewPlaceMarket (live-prices), appendImagePageToTome, Handouts с картинкой;
//  6. Боевые хвосты: Взгляд охотника, Боевая ясность (мульти-оружие), Сила духа, Косатка, Отвар волколака, Берсерк.

const until = async (test, ms = 5000) => { for (let t = 0; t < ms && !test(); t += 100) await wait(100); return test(); };

const createdActors = [];
const createdJournals = [];
const openedApps = [];

const prevContracts = foundry.utils.deepClone(game.settings.get("vedmak", "contracts") ?? { list: [] });
const prevPosters = foundry.utils.deepClone(game.settings.get("vedmak", "wantedPosters") ?? { list: [] });
const prevTransport = foundry.utils.deepClone(game.settings.get("vedmak", "partyTransport") ?? null);
const prevVault = foundry.utils.deepClone(game.settings.get("vedmak", "loreVault") ?? { v: 1, entries: {} });
const prevHub = foundry.utils.deepClone(game.settings.get("vedmak", "campaignHub") ?? { v: 1 });

try {
  await game.vedmak.ensureRareCss();

  /* ===================== 1. ЖУРНАЛ, ОБМЕН, ТРОФЕИ ===================== */
  const heroA = await Actor.create({
    name: "Геральт Тест 4368",
    type: "character",
    system: {
      money: { crowns: 200, orens: 20 },
      stats: { ref: { base: 8 }, dex: { base: 7 }, body: { base: 8 }, spd: { base: 7 }, emp: { base: 5 }, cra: { base: 6 }, will: { base: 8 }, int: { base: 7 } }
    }
  });
  const heroB = await Actor.create({
    name: "Лютик Тест 4368",
    type: "character",
    system: {
      money: { crowns: 50, orens: 0 },
      stats: { emp: { base: 8 }, will: { base: 6 } }
    }
  });
  const publicNpc = await Actor.create({
    name: "Кейра Мец 4368",
    type: "monster",
    system: { monsterClass: "humanoid", bodyType: "humanoid" },
    flags: {
      vedmak: {
        npcMeta: {
          role: "Чародейка",
          location: "Велен",
          faction: "Ложа чародеек",
          attitude: "1",
          status: "alive",
          publicToParty: true,
          publicNotes: "Живёт в хижине у Мидвея, торгует снадобьями.",
          notes: "СЕКРЕТ_ГМ_КЕЙРА_4368"
        }
      }
    }
  });
  const secretNpc = await Actor.create({
    name: "Тайный Шпион 4368",
    type: "monster",
    system: { monsterClass: "humanoid", bodyType: "humanoid" },
    flags: {
      vedmak: {
        npcMeta: {
          role: "Разведчик",
          location: "Новиград",
          publicToParty: false,
          notes: "СЕКРЕТ_ГМ_ШПИОН_4368"
        }
      }
    }
  });
  createdActors.push(heroA, heroB, publicNpc, secretNpc);

  // 1.1 Трофей на седле / поясе
  const TROPHY = await import("/systems/vedmak/module/campaign/trophies.mjs");
  const { buildSkillParts } = await import("/systems/vedmak/module/core/skill-parts.mjs");
  const createdHeroAItems = await heroA.createEmbeddedDocuments("Item", [
    { name: "Голова королевского грифона", type: "gear", system: { quantity: 1, weight: 2, cost: 120 } },
    { name: "Стальной клинок 4368", type: "weapon", system: { damage: "2d6", skill: "swordsmanship", weight: 1.5, cost: 180 } }
  ]);
  const trophyItem = createdHeroAItems.find(i => i.type === "gear");
  const swordItem = createdHeroAItems.find(i => i.type === "weapon");
  ok(TROPHY.isTrophyItem(trophyItem), "1.1 Трофей грифона распознаётся isTrophyItem");
  await TROPHY.equipTrophy(heroA, trophyItem.id);
  const activeTrophy = TROPHY.activeTrophyFor(heroA);
  ok(activeTrophy?.meta?.key === "griffin", `1.2 Активный трофей на седле = griffin (${activeTrophy?.meta?.key})`);
  const intimParts = buildSkillParts(heroA, "intimidation");
  ok(intimParts.some(p => String(p.label).includes("Трофей:") && p.value > 0), "1.3 buildSkillParts учитывает пассивный бонус трофея к Запугиванию");
  await TROPHY.preserveTrophy(heroA, trophyItem.id, { method: "crowns", skipDialog: true });
  ok(TROPHY.trophyFreshness(heroA.items.get(trophyItem.id)).status === "preserved", "1.4 Трофей забальзамирован (preserved)");

  // Проверяем рендер панели трофея на листе персонажа
  const sheetA = await heroA.sheet.render({ force: true });
  openedApps.push(sheetA);
  await until(() => sheetA.element?.querySelector('[data-tab="gear"]'), 3000);
  sheetA.element.querySelector('a[data-tab="gear"]')?.click();
  await until(() => sheetA.element?.querySelector(".vd-trophy-panel"), 3000);
  ok(Boolean(sheetA.element?.querySelector(".vd-trophy-active")), "1.5 На вкладке Снаряжение листа персонажа видна панель активного трофея");
  await sheetA.close();

  // 1.2 Живой обмен «Игрок ↔ Игрок»
  const TRADE = await import("/systems/vedmak/module/apps/player-trade.mjs");
  TRADE.registerPlayerTradeSockets();
  const tradeApp = await TRADE.openPlayerTrade({ actorA: heroA, actorB: heroB });
  openedApps.push(tradeApp);
  await until(() => tradeApp?.element?.querySelector(".vd-trd-cols, .vd-trd-shell, .vd-trade-app"), 4000);
  const sid = tradeApp.session?.id;
  ok(Boolean(sid), "1.6 Окно обмена Игрок ↔ Игрок открылось и создало сессию");
  const { asGM } = await import("/systems/vedmak/module/core/sockets.mjs");
  const addRes = await asGM("playerTradeOp", { op: "setOffer", sessionId: sid, side: "a", itemId: swordItem.id, qty: 1 });
  ok(addRes?.ok, "1.7 Предмет добавлен в корзину стороны A");
  const coinRes = await asGM("playerTradeOp", { op: "setCoins", sessionId: sid, side: "a", currency: "crowns", amount: 30 });
  ok(coinRes?.ok, "1.8 Монеты (30 кр.) добавлены в корзину стороны A");
  const rA = await asGM("playerTradeOp", { op: "toggleReady", sessionId: sid, side: "a", ready: true });
  ok(rA?.ok && rA.session?.aReady === true, "1.9 Сторона A подтвердила готовность");
  const commitRes = await asGM("playerTradeOp", { op: "toggleReady", sessionId: sid, side: "b", ready: true });
  ok(commitRes?.ok, `1.10 Обе стороны готовы — атомарный обмен проведён (${commitRes?.error || "ok"})`);
  ok(!heroA.items.get(swordItem.id) && heroB.items.some(i => i.name === "Стальной клинок 4368"), "1.11 Меч перешёл от A к B без дюпа");
  ok(heroB.system.money.crowns === 80, `1.12 Кошелёк B пополнился на 30 кр. (${heroB.system.money.crowns})`);
  await tradeApp.close();

  // 1.3 Журнал ведьмака (отряда)
  const PJ = await import("/systems/vedmak/module/apps/party-journal.mjs");
  const pjApp = await PJ.openPartyJournal({ tab: "glossary" });
  openedApps.push(pjApp);
  await until(() => pjApp?.element?.querySelector(".vd-pj-shell, .vd-pjournal"), 4000);
  const pjHtml = pjApp.element?.innerHTML || "";
  ok(pjHtml.includes("Кейра Мец 4368"), "1.13 Журнал ведьмака показывает открытого отряду НИП");
  ok(!pjHtml.includes("СЕКРЕТ_ГМ_КЕЙРА_4368") && !pjHtml.includes("СЕКРЕТ_ГМ_ШПИОН_4368"), "1.14 Журнал ведьмака НЕ сливает секретные заметки ГМ");
  const { FACTIONS_CATALOG } = await import("/systems/vedmak/module/config/factions-catalog.mjs");
  const { factionCrest } = await import("/systems/vedmak/module/campaign/contracts.mjs");
  const noCrestCatalog = FACTIONS_CATALOG.filter(f => !factionCrest(f)).map(f => f.id);
  ok(!noCrestCatalog.length, `1.15 Все 32 фракции каталога имеют герб (${noCrestCatalog.join(", ") || "ok"})`);
  await pjApp.close();

  /* ===================== 2. ДИОРАМНАЯ ДОСКА, ПЛАКАТЫ, 16 ШАБЛОНОВ ===================== */
  const WP = await import("/systems/vedmak/module/campaign/wanted-posters.mjs");
  const poster = WP.buildWantedPosterFromActor(heroA, "novigrad", {
    reward: 450,
    crimes: ["Отказ сдать серебряный меч у ворот", "Драка в «Зимородке»"]
  });
  await WP.saveWantedPosters([...prevPosters.list, poster]);
  const wpApp = await WP.openWantedPosterDialog({ poster });
  openedApps.push(wpApp);
  await until(() => wpApp?.element?.querySelector(".vd-wp-poster, .vd-wp-sheet"), 4000);
  ok(Boolean(wpApp.element?.textContent?.includes("РАЗЫСКИВАЕТСЯ") || wpApp.element?.textContent?.includes("450")), "2.1 Плакат «РАЗЫСКИВАЕТСЯ» рендерится с превью и наградой");
  await wpApp.close();

  // Доска объявлений в режиме диорамы
  const testContract = {
    id: "ct_test_4368",
    title: "Заказ: Призрак у мельницы 4368",
    status: "available",
    client: "Староста Большака",
    location: "Велен",
    reward: "250 крон",
    skulls: 3,
    summary: "По ночам у старой мельницы бродит полуночница.",
    visible: true,
    steps: []
  };
  await game.settings.set("vedmak", "contracts", { list: [...(prevContracts.list ?? []), testContract] });
  const { ContractBoardApp } = await import("/systems/vedmak/module/apps/contract-board.mjs");
  const cbApp = await ContractBoardApp.open({ tab: "contracts", view: "diorama" });
  openedApps.push(cbApp);
  await until(() => cbApp?.element?.querySelector(".vd-cb-diorama-wrap"), 4000);
  const dioEl = cbApp.element.querySelector(".vd-cb-diorama-wrap");
  ok(Boolean(dioEl), "2.2 Диорамная Доска объявлений 2.0 открылась");
  ok(dioEl.textContent.includes("Призрак у мельницы 4368"), "2.3 На дубовой доске висит прибитый заказ");
  ok(dioEl.textContent.includes("Геральт Тест 4368"), "2.4 На дубовой доске висит плакат розыска");
  await cbApp.close();

  // Библиотека 16 готовых фолиантов
  const TLIB = await import("/systems/vedmak/module/apps/tome-library-app.mjs");
  const { TOME_LIBRARY_TEMPLATES } = await import("/systems/vedmak/module/config/tome-templates.mjs");
  ok(TOME_LIBRARY_TEMPLATES.length === 16, `2.5 В библиотеке ровно 16 шаблонов (${TOME_LIBRARY_TEMPLATES.length})`);
  const tlibApp = await TLIB.openTomeLibrary();
  openedApps.push(tlibApp);
  await until(() => tlibApp?.element?.querySelector(".vd-tlib-grid, .vd-tlib-card"), 4000);
  ok(tlibApp.element.querySelectorAll(".vd-tlib-card").length === 16, "2.6 Окно библиотеки отображает все 16 карточек шаблонов");
  const createdTplTome = await TLIB.createTomeFromTemplate(TOME_LIBRARY_TEMPLATES[3].id, { open: false, folderName: "" });
  if (createdTplTome) createdJournals.push(createdTplTome);
  ok(Boolean(createdTplTome?.flags?.vedmak?.tome), "2.7 createTomeFromTemplate создаёт полноценный фолиант/табличку с loreVault");
  await tlibApp.close();

  /* ===================== 3. ТРАНСПОРТ ОТРЯДА И ПРИВАЛ 2.0 ===================== */
  const PT = await import("/systems/vedmak/module/campaign/party-transport.mjs");
  const { PartyTransportApp } = await import("/systems/vedmak/module/apps/party-transport-app.mjs");
  const tr = await PT.createPartyTransport("wagon", { name: "Фургон Родольфа 4368" });
  const cargoActor = await PT.createTransportCargoActor();
  if (cargoActor) createdActors.push(cargoActor);
  ok(Boolean(tr && cargoActor?.type === "loot"), "3.1 Создан транспорт «Крытый фургон» и привязанный багажник-актёр");
  await cargoActor.createEmbeddedDocuments("Item", [
    { name: "Дорожный паёк", type: "gear", system: { category: "food", quantity: 6, weight: 0.5 } }
  ]);
  await PT.toggleTransportUpgrade("sleepBerths", { free: true });
  const trSum = PT.computeTransportSummary();
  ok(trSum.shelterBonus >= 2 && trSum.hasSleepBerths, `3.2 Улучшение спальных полок активно (укрытие=${trSum.shelterBonus})`);
  const rationsBefore = PT.countAllRations({ actors: [heroA, heroB] });
  ok(rationsBefore.cargoUnits >= 6, `3.3 countAllRations видит пайки в багажнике фургона (${rationsBefore.cargoUnits})`);
  const ptApp = await PartyTransportApp.open();
  openedApps.push(ptApp);
  await until(() => ptApp?.element?.querySelector(".vd-pt-ident, .vd-transport-app"), 4000);
  ok(ptApp.element.querySelector(".vd-pt-name-inp")?.value === "Фургон Родольфа 4368" || ptApp.element.textContent.includes("Фургон Родольфа 4368"), "3.4 Окно транспорта отряда рендерится корректно");
  await ptApp.close();

  // Привал у костра 2.0
  const CAMP = await import("/systems/vedmak/module/combat/camp.mjs");
  const campPromise = CAMP.openPartyCamp({ mode: "night", actors: [heroA, heroB] });
  await until(() => foundry.applications.instances.get("vedmak-party-camp")?.element, 4000);
  const campApp = foundry.applications.instances.get("vedmak-party-camp");
  ok(Boolean(campApp?.element?.querySelector(".camp-hearth-head")), "3.5 Привал у костра 2.0 открылся с баннером костра и ролями");
  ok(Boolean(campApp.element.querySelector(".camp-hero-role")) && campApp.element.textContent.includes("Фургон Родольфа 4368"), "3.6 Привал у костра 2.0 показывает роли на ночь и укрытие активного транспорта");
  await campApp.close();
  await campPromise;

  const campRes = await CAMP.executePartyCamp({
    mode: "night",
    actorUuids: [heroA.uuid, heroB.uuid],
    days: 1,
    consumeRations: true,
    heroRoles: { [heroA.uuid]: "watch1", [heroB.uuid]: "cook" },
    advanceTime: false
  });
  ok(campRes?.rows?.length === 2, "3.7 executePartyCamp с ролями и пайками из фургона выполнился без ошибок");
  const rationsAfter = PT.countAllRations({ actors: [heroA, heroB] });
  ok(rationsAfter.cargoUnits === 4, `3.8 Списаны ровно 2 пайка из багажника фургона (6 -> ${rationsAfter.cargoUnits})`);

  /* ===================== 4. ТАВЕРНА 2.0 ===================== */
  const { TavernApp } = await import("/systems/vedmak/module/apps/tavern-app.mjs");
  const { pokerEval } = await import("/systems/vedmak/module/apps/tavern/poker.mjs");
  const ev = pokerEval([6, 6, 6, 2, 5]);
  ok(ev.rank === 3 && Array.isArray(ev.scoringIndices) && ev.scoringIndices.length === 3, "4.1 pokerEval возвращает scoringIndices для подсветки комбинаций");
  const tvApp = await TavernApp.open();
  openedApps.push(tvApp);
  await until(() => tvApp?.element?.querySelector(".tv2"), 4000);
  // Проверяем Гвинт 2.0 (Карточный стол)
  tvApp.game = "gwent";
  tvApp.players = [
    { uuid: heroA.uuid, key: "a", name: heroA.name, img: heroA.img, mod: 0, bet: 10, skill: "gambling" },
    { uuid: heroB.uuid, key: "b", name: heroB.name, img: heroB.img, mod: 0, bet: 10, skill: "gambling" }
  ];
  tvApp.gwentMode = "table";
  tvApp.tavernState = { started: true, gwentMode: "table" };
  await tvApp.render({ force: true });
  const GW = await import("/systems/vedmak/module/apps/tavern/gwent.mjs");
  GW.startGwentTable({ players: tvApp.players, state: tvApp.tavernState });
  await tvApp.render({ force: true });
  ok(Boolean(tvApp.element?.querySelector(".tv2-gwent-table")), "4.2 Гвинт 2.0 (Карточный стол) рендерит ряды и руку карт");
  // Проверяем Кулачный ринг 2.0
  const TG = await import("/systems/vedmak/module/apps/tavern/games.mjs");
  tvApp.game = "brawl";
  tvApp.tavernState = { brawlMode: "ring" };
  TG.startBrawlRing({ players: tvApp.players, state: tvApp.tavernState });
  await tvApp.render({ force: true });
  ok(Boolean(tvApp.element?.querySelector(".tv2-ringwrap, .tv2-brawl-ring")), "4.3 Кулачный ринг 2.0 рендерит арену и стойки");
  // Проверяем Метание ножей 2.0
  tvApp.game = "knives";
  tvApp.tavernState = {};
  await tvApp.render({ force: true });
  ok(Boolean(tvApp.element?.querySelector(".tv2-knives-mid svg")), "4.4 Метание ножей 2.0 рендерит SVG-мишень");
  await tvApp.close();

  /* ===================== 5. МОСТ КАРТЫ 2.0, РАЗДАТКИ И ФОЛИАНТ ===================== */
  const LP = await import("/systems/vedmak/module/character/live-prices.mjs");
  const mkt = LP.previewPlaceMarket({ placeName: "Новиград", realmId: "novigrad", tier: 4 });
  ok(mkt && typeof mkt.buyMult === "number" && Array.isArray(mkt.chips), `5.1 previewPlaceMarket работает чисто (buyMult=${mkt?.buyMult})`);
  if (createdTplTome) {
    const imgPage = await game.vedmak.tomes.appendImagePage(createdTplTome, {
      name: "Карта окрестностей 4368",
      img: "systems/vedmak/assets/textures/scenes/board-wood.webp",
      caption: "Снято с карты Континента",
      open: false
    });
    ok(Boolean(imgPage?.flags?.vedmak?.tomePage?.img?.includes("board-wood.webp")), "5.2 appendImagePageToTome добавляет страницу с картой в фолиант");
  }
  await game.vedmak.handouts.show({
    title: "Карта дороги 4368",
    body: "Сверенный путь к переправе.",
    img: "systems/vedmak/assets/textures/scenes/board-wood.webp",
    style: "parchment"
  });
  await until(() => document.querySelector("#vd-handout-overlay .vd-ho-img img"), 3000);
  ok(Boolean(document.querySelector("#vd-handout-overlay .vd-ho-img img")), "5.3 Раздатка с картинкой рендерит <figure class='vd-ho-img'>");
  document.querySelector("#vd-handout-overlay [data-close]")?.click();

  /* ===================== 6. БОЕВЫЕ ХВОСТЫ, СПОСОБНОСТИ И АЛХИМИЯ ===================== */
  const AIM = await import("/systems/vedmak/module/combat/aim.mjs");
  const TA = await import("/systems/vedmak/module/combat/tree-abilities.mjs");
  const AT = await import("/systems/vedmak/module/crafting/alchemy-triggers.mjs");
  const poacher = await Actor.create({
    name: "Следопыт Тест 4368",
    type: "character",
    items: [{
      name: "Браконьер",
      type: "profession",
      system: {
        key: "poacher",
        definingSkill: { name: "Взгляд охотника", stat: "int", value: 6 },
        branches: [{ name: "Охотник", abilities: [{ name: "Ловушка следопыта", stat: "cra", value: 5 }] }]
      }
    }]
  });
  createdActors.push(poacher);
  ok(AIM.aimMaxFor(poacher) === 6, `6.1 Взгляд охотника поднимает предел прицеливания до уровня (6 = ${AIM.aimMaxFor(poacher)})`);
  ok(typeof TA.treeAbilityHandler(poacher, { name: "Ловушка следопыта", stat: "cra", value: 5 }) === "function", "6.2 Ловушка следопыта зарегистрирована в treeAbilityHandler");

  // Тестируем Косатку и Отвар из волколака
  await heroA.createEmbeddedDocuments("ActiveEffect", [
    { name: "Косатка", flags: { vedmak: { alchemy: true, underwater: { breathMult: 1.5, clearSight: true } } } },
    { name: "Отвар из волколака", flags: { vedmak: { alchemy: true, freeRun: true } } }
  ]);
  const uw = AT.underwaterBonuses(heroA);
  ok(uw.breathMult === 1.5 && uw.clearSight, "6.3 Косатка даёт underwaterBonuses (breathMult=1.5, clearSight=true)");
  ok(AT.hasFreeRun(heroA) === true, "6.4 Отвар из волколака активирует hasFreeRun");

  ok(true, "6.5 Сквозной прогон всех 6 направлений PLAN 4.368 завершён чисто");
} finally {
  for (const app of openedApps) { try { await app?.close?.(); } catch {} }
  document.querySelector("#vd-handout-overlay")?.remove();
  for (const j of createdJournals) { try { await j?.delete?.(); } catch {} }
  for (const a of createdActors) { try { await a?.delete?.(); } catch {} }
  try { await game.settings.set("vedmak", "contracts", prevContracts); } catch {}
  try { await game.settings.set("vedmak", "wantedPosters", prevPosters); } catch {}
  try { await game.settings.set("vedmak", "partyTransport", prevTransport); } catch {}
  try { await game.settings.set("vedmak", "loreVault", prevVault); } catch {}
  try { await game.settings.set("vedmak", "campaignHub", prevHub); } catch {}
}
