// Проверка сквозного цикла кампании vedmak-map <-> vedmak (пункты 9 и 10):
// - 1-клик «Собрать столкновение» с биомом (API + кнопка в карточке чата mapEncounterBuilder)
// - «Корчма» (game.vedmak.inn.openForPlace) и «Заказы» (game.vedmak.contracts.open с фильтром поселения)
// - «Списать пайки» после перехода (game.vedmak.continent.consumeTravelRations)
// - Живой дымовой тест модуля vedmak-map (если активен в мире): API, шторка, 0 ошибок.

const F = folder;
const createdActors = [];
const openedApps = [];

try {
  /* ---------------- 1. Сборка столкновения с биомом ---------------- */
  stepName("столкновение по биому");
  ok(typeof game.vedmak.encounters?.open === "function", "game.vedmak.encounters.open доступен");
  const ebApp = game.vedmak.encounters.open({ biome: "forest" });
  openedApps.push(ebApp);
  await wait(400);
  ok(ebApp?.rendered && ebApp.filters?.biome === "north_wild", `EncounterBuilder открыт с фильтром биома forest → north_wild (${ebApp?.filters?.biome})`);
  await ebApp.close({ animate: false });

  // Кнопка в карточке чата (как генерирует vedmak-map/module/encounters.mjs)
  const encMsg = await ChatMessage.create({
    speaker: { alias: "Карта Континента" },
    content: `<div class="vd-card"><p>Дорожная встреча: лес.</p><button type="button" data-vedmak="mapEncounterBuilder" data-biome="swamp">Собрать столкновение</button></div>`,
    flags: { "vedmak-map": { biome: "swamp" } }
  });
  await wait(300);
  const encBtn = ui.chat.element?.querySelector(`[data-message-id="${encMsg.id}"] [data-vedmak="mapEncounterBuilder"]`);
  ok(!!encBtn, "кнопка mapEncounterBuilder отрисована в карточке чата");
  encBtn?.click();
  await wait(450);
  const ebFromChat = foundry.applications.instances.get("vedmak-encounter-builder");
  ok(ebFromChat?.rendered && ebFromChat.filters?.biome === "swamp",
    `клик по mapEncounterBuilder открыл EncounterBuilder с биомом swamp (${ebFromChat?.filters?.biome})`);
  await ebFromChat?.close({ animate: false });

  /* ---------------- 2. Корчма и Заказы для поселения ---------------- */
  stepName("корчма и заказы поселения");
  ok(typeof game.vedmak.inn?.openForPlace === "function", "game.vedmak.inn.openForPlace доступен");
  const innApp = await game.vedmak.inn.openForPlace({ placeName: "Новиград", size: "large", bigCity: true });
  openedApps.push(innApp);
  await wait(350);
  ok(innApp?.rendered && innApp.inn?.placeName === "Новиград" && innApp.opts?.sizeKey === "large",
    `InnGeneratorApp открыт и сгенерировал заведение «${innApp?.inn?.name}» для Новиграда`);
  await innApp.close({ animate: false });

  ok(typeof game.vedmak.contracts?.open === "function", "game.vedmak.contracts.open доступен");
  const cbApp = game.vedmak.contracts.open({ realmId: "redania", placeName: "Новиград" });
  openedApps.push(cbApp);
  await wait(350);
  ok(cbApp?.rendered && cbApp.element?.textContent?.includes("Новиград"),
    "ContractBoardApp открыт с контекстным фильтром поселения «Новиград»");
  await cbApp.close({ animate: false });

  /* ---------------- 3. Списание дорожных пайков ---------------- */
  stepName("списание дорожных пайков");
  const hero = await Actor.create({
    name: "Тест-Путник 416", type: "character", folder: F.id,
    system: { hp: { value: 30, max: 30 }, sta: { value: 30, max: 30 } }
  });
  createdActors.push(hero);
  await hero.createEmbeddedDocuments("Item", [
    { name: "Сухой паёк (на 1 день)", type: "gear", system: { category: "food", quantity: 4, weight: 1, cost: 5 } },
    { name: "Пиво", type: "gear", system: { category: "food", quantity: 3, weight: 0.5, cost: 5 } }
  ]);
  ok(typeof game.vedmak.continent?.consumeTravelRations === "function", "consumeTravelRations доступен");
  const ratRes = await game.vedmak.continent.consumeTravelRations(2, { actors: [hero], toChat: true, placeName: "Новиград" });
  await wait(300);
  const rationsLeft = hero.items.find(i => i.name.includes("паёк"))?.system.quantity ?? 0;
  const beerLeft = hero.items.find(i => i.name === "Пиво")?.system.quantity ?? 0;
  ok(!!ratRes && rationsLeft === 2 && beerLeft === 3,
    `consumeTravelRations(2) списал 2 сухих пайка (4→${rationsLeft}), не тронув Пиво (${beerLeft})`);

  /* ---------------- 4. Живой дымовой тест модуля vedmak-map ---------------- */
  stepName("модуль vedmak-map");
  const mapMod = game.modules.get("vedmak-map");
  if (mapMod?.active && game.vedmakMap) {
    ok(typeof game.vedmakMap.open === "function" && typeof game.vedmakMap.close === "function" && typeof game.vedmakMap.toggle === "function",
      "API game.vedmakMap.open / close / toggle доступны");
    ok(typeof game.vedmakMap.getTileStreamStats === "function" && typeof game.vedmakMap.rollEncounter === "function",
      "API game.vedmakMap.getTileStreamStats / rollEncounter доступны");
    await game.vedmakMap.open();
    await wait(600);
    const curtain = document.getElementById("vedmak-continent-curtain");
    ok(!!curtain && game.vedmakMap.isOpen(), "шторка Карты Континента открылась без ошибок");
    await game.vedmakMap.close();
    await wait(300);
    ok(!game.vedmakMap.isOpen(), "шторка Карты Континента корректно закрылась");
  } else {
    ok(true, "модуль vedmak-map не активен в тестовом мире — проверен полный API моста на стороне vedmak");
  }

} finally {
  stepName("уборка");
  for (const app of openedApps) await app?.close?.({ animate: false }).catch(() => {});
  for (const a of createdActors) await a?.delete?.().catch(() => {});
  await clearChat().catch(() => {});
}
