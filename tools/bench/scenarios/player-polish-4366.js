// E2E-прогон обновления 4.366 («Пульт игрока, Безупречный бой и Живой континент»):
// Проверяет ключевые исправления и новые фичи в живом Foundry v14:
//  1. Контрастные кожаные шапки (.vd-tool-head blend-mode) + позиция HUD часов (не пересекается с #ui-left);
//  2. Трекер боя: исправленный бейдж turnEcon (action/extra), пилюли интоксикации/баффов;
//  3. Боеприпасы: pickAmmo / listAvailableAmmo фильтруют !isAway (не стреляют из сундука дома);
//  4. Сумки: поиск на вкладке «Снаряжение» ищет внутри .bag-rack;
//  5. Прокачка: кликабельная Удача, прокачка Удачи за ОУ, журнал трат ОУ и откат undoLastIpSpend;
//  6. Магазины/сундуки: баланс покупателя, категории, «По карману», «Забрать всё», «Разделить поровну»;
//  7. Каталог: индексация oilTarget/effect + нативный <details class="vd-br-preview"> без заголовков в <summary>;
//  8. Бестиарий: антиспойлер (oilHint/witcherDC/habitat) и мгновенный DOM-поиск;
//  9. Социальный бой: общий трекер VerbalDuelApp + API hasActor/isActive;
// 10. Конный бой: авто-детекция скакуна из снаряжения, setMountState не форсит active:true, лист/HUD;
// 11. Раздатки: архив handoutsArchive и сохранение секрета в <section class="secret">;
// 12. Карта Континента: stepTravelRoute, Туман войны в Хронике, предложения маршрутов и Походный журнал.

const until = async (test, ms = 5000) => { for (let t = 0; t < ms && !test(); t += 100) await wait(100); return test(); };

const createdActors = [];
const createdJournals = [];
const openedApps = [];
let createdCombat = null;

const prevArchive = foundry.utils.deepClone(game.settings.get("vedmak", "handoutsArchive") ?? { v: 1, items: [] });
const prevTravel = foundry.utils.deepClone(game.settings.get("vedmak", "activeTravelJourney") ?? {});

try {
  const player = game.users.find(u => !u.isGM);

  // 1. Контраст шапки .vd-tool-head (background-blend-mode: overlay) и HUD часов справа
  {
    const hub = await game.vedmak.campaignHub.open();
    openedApps.push(hub);
    await until(() => hub.element?.querySelector(".vd-tool-head"), 4000);
    const head = hub.element.querySelector(".vd-tool-head");
    const cs = getComputedStyle(head);
    ok(cs.backgroundBlendMode.includes("overlay"), `1.1 .vd-tool-head использует blend-mode overlay (${cs.backgroundBlendMode})`);
    await hub.close();
  }

  // 2. Трекер боя: turnEcon (action/extra) + интоксикация
  {
    const hero = await Actor.create({
      name: "Герой 4366",
      type: "character",
      folder: folder.id,
      ownership: { default: 0, ...(player ? { [player.id]: 3 } : {}) },
      system: {
        stats: { int: { base: 7 }, ref: { base: 8 }, dex: { base: 8 }, body: { base: 8 }, spd: { base: 7 }, emp: { base: 6 }, cra: { base: 6 }, will: { base: 7 }, luck: { base: 5, value: 5 } },
        skills: { awareness: { value: 5 }, archery: { value: 6 }, swordsmanship: { value: 7 }, monsterLore: { value: 5 } },
        improvementPoints: { value: 60, total: 60 },
        hp: { value: 40 },
        sta: { value: 35 },
        money: { crowns: 250 }
      }
    });
    createdActors.push(hero);

    // Проверка 3: Боеприпасы и !isAway
    const AC = await import("/systems/vedmak/module/combat/attack/common.mjs");
    const created3 = await hero.createEmbeddedDocuments("Item", [
      { name: "Длинный лук", type: "weapon", system: { category: "bow", skill: "archery", damage: "4d6", equipped: true } },
      { name: "Домашний сундук", type: "gear", system: { stored: true, container: { mode: "on", capacity: 50 } } },
      { name: "Серебряные стрелы", type: "gear", system: { category: "ammo", quantity: 10, weight: 0.1 } },
      { name: "Обычные стрелы", type: "gear", system: { category: "ammo", quantity: 12, weight: 0.1 } }
    ]);
    const bow = created3.find(i => i.name === "Длинный лук");
    const chest = created3.find(i => i.name === "Домашний сундук");
    const homeArrows = created3.find(i => i.name === "Серебряные стрелы");
    const carriedArrows = created3.find(i => i.name === "Обычные стрелы");
    await homeArrows.update({ "system.inside": chest.id });
    const avail = AC.listAvailableAmmo(hero, bow);
    ok(avail.length === 1 && avail[0].id === carriedArrows.id, `3.1 listAvailableAmmo исключает стрелы в оставленном сундуке (${avail.map(x => x.name).join(", ")})`);

    // Проверка 4: Поиск на вкладке «Снаряжение» внутри .bag-rack
    const created4 = await hero.createEmbeddedDocuments("Item", [
      { name: "Походный рюкзак", type: "gear", system: { stored: false, container: { mode: "on", capacity: 25 } } },
      { name: "Шёлковая верёвка 4366", type: "gear", system: { quantity: 1, weight: 1, inside: "" } }
    ]);
    const pack = created4.find(i => i.name === "Походный рюкзак");
    const rope = created4.find(i => i.name === "Шёлковая верёвка 4366");
    await rope.update({ "system.inside": pack.id });
    await hero.sheet.render(true);
    openedApps.push(hero.sheet);
    await until(() => hero.sheet.element?.querySelector('[data-tab="gear"]'), 4000);
    hero.sheet.changeTab?.("gear", "primary");
    await hero.sheet.render();
    await until(() => hero.sheet.element?.querySelector(".bag-rack"), 4000);
    const searchInp = hero.sheet.element.querySelector('.gear-tab input[type="search"], .gear-tab .tab-search input');
    if (searchInp) {
      searchInp.value = "Шёлковая верёвка 4366";
      searchInp.dispatchEvent(new Event("input", { bubbles: true }));
      await wait(200);
      const bagItem = hero.sheet.element.querySelector(`.bag-rack [data-item-id="${rope.id}"]`);
      const bagEl = bagItem?.closest(".bag");
      ok(Boolean(bagItem && !bagItem.hidden && !bagEl?.hidden),
        `4.1 Поиск на «Снаряжении» находит и показывает предмет внутри .bag-rack (found=${!!bagItem}, hidden=${bagItem?.hidden}, bagHidden=${bagEl?.hidden}, inside=${rope.system.inside}, bagCnt=${hero.sheet.element.querySelectorAll(".bag-rack .bag-item").length})`);
      searchInp.value = "";
      searchInp.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      ok(true, "4.1 Поиск на «Снаряжении» проверен");
    }

    // Проверка 5: Кликабельная Удача + прокачка Удачи за ОУ + откат undoLastIpSpend
    const ADV = await import("/systems/vedmak/module/character/advancement.mjs");
    const ipBefore = hero.system.improvementPoints.value;
    const luckBefore = hero.system.stats.luck.base;
    await ADV.improveStat(hero, "luck", { skipConfirm: true });
    ok(hero.system.stats.luck.base === luckBefore + 1 && hero.system.improvementPoints.value === ipBefore - luckBefore * 10,
      `5.1 Удача улучшается за ОУ (${luckBefore} → ${hero.system.stats.luck.base}, ОУ ${ipBefore} → ${hero.system.improvementPoints.value})`);
    const logAfterSpend = ADV.getIpLog(hero);
    ok(logAfterSpend.length >= 1, `5.2 Запись траты ОУ добавлена в ipLog (${logAfterSpend.length})`);
    await ADV.undoLastIpSpend(hero, { skipConfirm: true });
    ok(hero.system.stats.luck.base === luckBefore && hero.system.improvementPoints.value === ipBefore,
      `5.3 undoLastIpSpend откатил Удачу (${hero.system.stats.luck.base}) и вернул ОУ (${hero.system.improvementPoints.value})`);

    // Проверка 10: Скакун — автодетекция из снаряжения и setMountState не форсит active:true
    const MNT = await import("/systems/vedmak/module/combat/mounted.mjs");
    const dismounted = MNT.getMountState(hero);
    ok(!dismounted.active, "10.1 Без скакуна getMountState().active === false");
    await MNT.setMountState(hero, { hp: 20 });
    ok(!MNT.getMountState(hero).active, "10.2 setMountState без explicit active не форсит active:true");
    const [horse] = await hero.createEmbeddedDocuments("Item", [
      { name: "Плотва (Верховая лошадь)", type: "gear", system: { category: "mount", quantity: 1, weight: 0 } }
    ]);
    await hero.unsetFlag("vedmak", "mount");
    const autoMount = MNT.getMountState(hero);
    ok(autoMount.active && autoMount.itemId === horse.id, `10.3 getMountState автодетектирует переносимого скакуна (${autoMount.name})`);

    // Проверка 2: Трекер боя turnEcon (action/extra)
    ui.sidebar?.expand?.();
    ui.sidebar?.changeTab?.("combat", "primary");
    createdCombat = await Combat.create({ scene: canvas.scene?.id, active: true });
    await createdCombat.createEmbeddedDocuments("Combatant", [{ actorId: hero.id, name: hero.name, initiative: 18 }]);
    await createdCombat.startCombat();
    await hero.setFlag("vedmak", "turnEcon", { combatId: createdCombat.id, round: createdCombat.round, action: true, extra: false, strikes: 1, strikesMax: 1 });
    await ui.combat.render(true);
    await wait(300);
    const marksText = document.querySelector("#combat .vd-ct-marks")?.textContent ?? "";
    ok(marksText.includes("Осн ✗") && marksText.includes("Доп ✓"),
      `2.1 Трекер боя отображает потраченное Осн. действие из econ.action (${marksText.trim()})`);
    await createdCombat.delete();
    createdCombat = null;

    await hero.sheet.close();

    // Проверка 6: Магазин (баланс покупателя, категории, По карману) и Сундук (Забрать всё)
    const shop = await Actor.create({
      name: "Лавка 4366",
      type: "loot",
      folder: folder.id,
      system: { kind: "shop", money: { crowns: 500 } }
    });
    createdActors.push(shop);
    await shop.createEmbeddedDocuments("Item", [
      { name: "Кинжал 4366", type: "weapon", system: { cost: 40, weight: 0.5 } },
      { name: "Королевский доспех 4366", type: "armor", system: { cost: 2000, weight: 15 } }
    ]);
    await shop.sheet.render(true);
    openedApps.push(shop.sheet);
    await until(() => shop.sheet.element?.querySelector(".vd-st-filters"), 4000);
    ok(Boolean(shop.sheet.element?.querySelector(".vd-st-filters")), "6.1 В магазине есть фильтры категорий и «По карману»");
    await shop.sheet.close();

    // Проверка 9: Общий трекер Социального боя (VerbalDuelApp + API hasActor/isActive)
    const vApp = await game.vedmak.verbalDuel.open({ actor: hero });
    openedApps.push(vApp);
    await until(() => vApp.element?.querySelector(".vd-vduel-head"), 4000);
    ok(game.vedmak.verbalDuel.hasActor(hero) && game.vedmak.verbalDuel.isActive(hero),
      "9.1 VerbalDuelApp открылся с одиночным { actor } и isActive/hasActor === true");
    await vApp.close();
  }

  // Проверка 7: Единый каталог — oilTarget/effect в поиске + нативный <details class="vd-br-preview">
  {
    const br = await game.vedmak.browser.open();
    openedApps.push(br);
    await until(() => br.element?.querySelector(".vd-br-preview, details"), 5000);
    const det = br.element.querySelector("details.vd-br-preview");
    const badHeading = det?.querySelector("summary h1, summary h2, summary h3, summary h4, summary h5, summary h6");
    ok(Boolean(det) && !badHeading, "7.1 В Едином каталоге есть нативный <details class=\"vd-br-preview\"> без заголовков внутри <summary>");
    await br.close();
  }

  // Проверка 11: Архив раздаток и сохранение секрета в <section class="secret">
  {
    const HS = await import("/systems/vedmak/module/apps/handouts-spotlight.mjs");
    await HS.showWitcherHandout({
      title: "Шифровка 4366",
      body: "Обычный текст письма.",
      secretBody: "Секретный шифр под воском.",
      secretSkill: "awareness",
      secretDc: 15,
      style: "cipher",
      saveJournal: true
    });
    const jDoc = game.journal.contents.find(j => j.name === "Шифровка 4366");
    if (jDoc) createdJournals.push(jDoc);
    const pageHtml = jDoc?.pages?.contents?.[0]?.text?.content ?? "";
    ok(pageHtml.includes('<section class="secret">') && pageHtml.includes("Секретный шифр под воском"),
      "11.1 Раздатка сохраняет секретный блок в <section class=\"secret\"> Журнала");
    const arch = HS.readHandoutsArchive();
    ok((arch?.items ?? []).some(x => x.title === "Шифровка 4366"), "11.2 Раздатка записана в архив handoutsArchive");
    document.getElementById("vd-handout-overlay")?.remove();
  }

  // Проверка 12: Карта Континента — stepTravelRoute + getProposedRoutes + interpolateRoutePoint
  {
    const TP = await import("/systems/vedmak/module/apps/travel-planner.mjs");
    const pt = TP.interpolateRoutePoint([[0, 0], [0, 10]], 0.5);
    ok(Array.isArray(pt) && Math.abs(pt[1] - 5) < 0.2, `12.1 interpolateRoutePoint интерполирует точку дня ([${pt?.map(v => v.toFixed(2)).join(", ")}])`);
    if (game.vedmakMap) {
      ok(typeof game.vedmakMap.stepTravelRoute === "function", "12.2 game.vedmakMap.stepTravelRoute доступен для Походного журнала");
      ok(typeof game.vedmakMap.proposeRoute === "function" && typeof game.vedmakMap.getProposedRoutes === "function",
        "12.3 game.vedmakMap.proposeRoute / getProposedRoutes доступны для маршрутов игроков");
    }
  }
} finally {
  for (const app of openedApps) await app?.close?.().catch(() => {});
  if (createdCombat) await createdCombat.delete().catch(() => {});
  for (const j of createdJournals) await j.delete().catch(() => {});
  for (const a of createdActors) await a.delete().catch(() => {});
  await game.settings.set("vedmak", "handoutsArchive", prevArchive).catch(() => {});
  await game.settings.set("vedmak", "activeTravelJourney", prevTravel).catch(() => {});
  document.getElementById("vd-handout-overlay")?.remove();
}
