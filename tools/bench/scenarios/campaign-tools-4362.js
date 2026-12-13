// E2E-прогон обновления 4.362: Инлайн-теги (enrichers), Кузница НИП, Межсезонье и Наставники,
// Процедуры Тома Хаоса (слот + мутация), Погоня/Скрытность, Походный журнал, Сцены засад по биому и Живые цены.

const until = async (test, ms = 4000) => { for (let t = 0; t < ms && !test(); t += 100) await wait(100); return test(); };
const TextEditor = foundry.applications.ux.TextEditor.implementation;

const createdActors = [];
const createdScenes = [];
const createdMsgs = [];
const prevBiomeMap = foundry.utils.deepClone(game.settings.get("vedmak", "biomeSceneMap") ?? {});
const prevWorldTime = game.time.worldTime;
const openedApps = [];
const msgStart = game.messages.size;

try {
  // 1. Инлайн-теги (TextEditor.enrichers)
  {
    const sample = [
      "[[/check Проницательность 16]]",
      "[[/damage 3d6+2 режущий ap]]",
      "[[/status Кровотечение 3]]",
      '[[/scene "Таверна" level="Подвал" pull]]',
      '[[/wave "Засада"]]',
      '[[/award 3 ОУ note="Заказ"]]',
      "[[/pay 150 крон]]"
    ].join(" ");
    const html = await TextEditor.enrichHTML(sample, { async: true });
    const wrap = document.createElement("div");
    wrap.innerHTML = html;
    const cmds = [...wrap.querySelectorAll("a.vd-enrich[data-vd-enrich]")].map(a => a.dataset.vdEnrich);
    ok(cmds.length === 7, `enrichers: отрендерено ${cmds.length}/7 тегов`);
    for (const c of ["check", "damage", "status", "scene", "wave", "award", "pay"]) {
      ok(cmds.includes(c), `enrichers: тег /${c} на месте`);
    }
    const checkChip = wrap.querySelector('a.vd-enrich[data-vd-enrich="check"]');
    const checkData = JSON.parse(checkChip?.dataset.vdPayload || "{}");
    ok(checkData.key === "perception" && checkData.dc === 16, `enrichers: check разобран (${checkData.key}, СЛ ${checkData.dc})`);
    const sceneChip = wrap.querySelector('a.vd-enrich[data-vd-enrich="scene"]');
    ok(sceneChip?.dataset.gmOnly === "1", "enrichers: /scene помечен как GM-only");

    const helpDlg = await game.vedmak.enrichers.cheatsheet();
    if (helpDlg) openedApps.push(helpDlg);
    ok(Boolean(document.querySelector(".vd-enr-help")), "enrichers: справочник тегов открывается");
    await helpDlg?.close?.();
  }

  // 2. Кузница НИП (гуманоид с инвентарём, кошельком и приёмами)
  {
    const nfApp = await game.vedmak.npcForge.open({ race: "dwarf", archetype: "guard", threat: "veteran" });
    openedApps.push(nfApp);
    await until(() => nfApp?.rendered && nfApp.element?.querySelector(".vd-nf-stats"));
    ok(Boolean(nfApp?.element?.querySelector(".vd-nf-stats")), "npcForge: окно Кузницы НИП отрисовано");

    const bp = await game.vedmak.npcForge.generate({ race: "human", archetype: "mercenary", threat: "veteran", region: "north" });
    ok(Boolean(bp?.name) && bp.crowns > 0 && Object.keys(bp.skills).length >= 5, `npcForge: чертёж сгенерирован (${bp?.name}, ${bp?.crowns} кр.)`);

    const npc = await game.vedmak.npcForge.create(bp, { folderName: "", spawnOnScene: false, addToRelMap: false, openSheet: false });
    if (npc) createdActors.push(npc);
    ok(Boolean(npc) && npc.type === "monster" && npc.system.isHumanoid === true, "npcForge: создан гуманоидный НИП (isHumanoid=true)");
    ok((npc?.system.money?.crowns ?? 0) === bp.crowns && npc.items.size >= 2, `npcForge: кошелёк (${npc?.system.money?.crowns} кр.) и снаряжение (${npc?.items.size} предм.) выданы`);
    await nfApp?.close?.();
  }

  // Подготовим тестового героя с оружием, деньгами и компонентами для шагов 3–7
  const player = game.users.find(u => !u.isGM);
  const hero = await Actor.create({
    name: "Прогон 4.362 — Весемир",
    type: "character",
    folder: folder.id,
    ownership: { default: 0, ...(player ? { [player.id]: 3 } : {}) },
    system: {
      stats: { int: { value: 9 }, ref: { value: 9 }, dex: { value: 8 }, body: { value: 9 }, spd: { value: 7 }, emp: { value: 6 }, cra: { value: 10 }, will: { value: 9 }, luck: { value: 6 } },
      skills: {
        crafting: { value: 10 }, alchemy: { value: 10 }, education: { value: 8 },
        swordsmanship: { value: 4 }, athletics: { value: 7 }, stealth: { value: 6 }, business: { value: 6 }
      },
      hp: { value: 15 },
      money: { crowns: 1000 }
    }
  });
  createdActors.push(hero);
  const createdItems = await hero.createEmbeddedDocuments("Item", [
    { name: "Меч прогона", type: "weapon", system: { cost: 200, enhancementSlots: 0, reliability: { value: 4, max: 10 }, equipped: true } },
    { name: "Инструменты ремесленника", type: "gear", system: { tool: "craftsman", quantity: 1 } },
    { name: "Дорожный паёк", type: "gear", system: { category: "food", quantity: 10 } }
  ]);
  const sword = createdItems.find(i => i.type === "weapon");
  // Компоненты для процедуры слота
  await hero.createEmbeddedDocuments("Item", [
    { name: "Метеорит", type: "component", system: { quantity: 6, cost: 50 } },
    { name: "Дымная пыль", type: "component", system: { quantity: 4, cost: 40 } }
  ]);

  // 3. Межсезонье и Наставники
  {
    const dtApp = await game.vedmak.downtime.open({ days: 7 });
    openedApps.push(dtApp);
    await until(() => dtApp?.rendered && dtApp.element?.querySelector(".vd-dt-shell"));
    ok(Boolean(dtApp?.element?.querySelector(".vd-dt-shell")), "downtime: окно «Межсезонье и Наставники» открыто");

    const t0 = game.time.worldTime;
    const crowns0 = hero.system.money.crowns;
    const resWork = await game.vedmak.downtime.execute({
      days: 5,
      settlementSize: "town",
      advanceTime: true,
      tickBank: false,
      entries: [{ actorId: hero.id, activity: "work", skill: "business" }]
    });
    ok(Boolean(resWork) && resWork.rows.length === 1, "downtime: заработок выполнен");
    ok(hero.system.money.crowns > crowns0, `downtime: кроны увеличились (${crowns0} → ${hero.system.money.crowns})`);
    ok(game.time.worldTime >= t0 + 5 * 86400, "downtime: календарь сдвинут на 5 дней");

    // Починка оружия отряда
    await game.vedmak.downtime.execute({
      days: 2,
      settlementSize: "town",
      advanceTime: false,
      entries: [{ actorId: hero.id, activity: "repair" }]
    });
    ok(hero.items.get(sword.id)?.system.reliability.value === 10, "downtime: повреждённое оружие отряда починено (4 → 10)");

    // Обучение у наставника
    const ip0 = hero.system.improvementPoints.value;
    const rank0 = hero.system.skills.swordsmanship.value;
    await game.vedmak.downtime.execute({
      days: 7,
      settlementSize: "town",
      advanceTime: false,
      entries: [{ actorId: hero.id, activity: "mentor", skill: "swordsmanship", mentorRank: 8, feePerDay: 5, autoRank: true }]
    });
    const progressed = hero.system.skills.swordsmanship.value > rank0
      || hero.system.improvementPoints.value > ip0
      || (hero.getFlag("vedmak", "mentorProgress")?.swordsmanship ?? 0) > 0;
    ok(progressed, `downtime: наставник дал прогресс (ранг ${rank0}→${hero.system.skills.swordsmanship.value}, ОУ ${ip0}→${hero.system.improvementPoints.value})`);
    await dtApp?.close?.();
  }

  // 4. Процедуры Тома Хаоса (Слот зачарования + Мутация)
  {
    // Восстановим полное ПЗ (чтобы штраф ранения не резал Ремесло) и дадим мастерский бонус для детерминированного успеха
    await hero.update({ "system.hp.value": hero.system.derived?.hp ?? 45 });
    const slotRes = await game.vedmak.tomeProcedures.runSlot(hero, null, { skipDialog: true, targetItemId: sword.id, mod: 25 });
    ok(Boolean(slotRes), "tomeProcedures: процедура слота зачарования завершилась");
    ok(slotRes.success && hero.items.get(sword.id)?.system.enhancementSlots === 1,
      `tomeProcedures: enhancementSlots увеличен (${hero.items.get(sword.id)?.system.enhancementSlots})`);

    // Процедура мутации Тома Хаоса
    await hero.update({ "system.skills.alchemy.value": 14 });
    // Дадим субстанции Aether + Rebis для catEyes
    await hero.createEmbeddedDocuments("Item", [
      { name: "Эфирный порошок", type: "component", system: { substance: "aether", quantity: 3, cost: 20 } },
      { name: "Корень ребиса", type: "component", system: { substance: "rebis", quantity: 3, cost: 20 } }
    ]);
    const mutRes = await game.vedmak.tomeProcedures.runMutation(hero, { mutationId: "catEyes", skipDialog: true });
    ok(Boolean(mutRes), "tomeProcedures: ритуал мутации завершился");
    const hasEffectOrTox = Boolean(mutRes.effect) || (hero.system.toxicity?.value ?? 0) > 0;
    ok(hasEffectOrTox, `tomeProcedures: результат мутации применён (успех=${mutRes.success}, ток=${hero.system.toxicity?.value ?? 0})`);
  }

  // 5. Трекер Погони и Скрытности / Тревоги
  {
    const csApp = await game.vedmak.chaseStealth.open({ tab: "chase" });
    openedApps.push(csApp);
    await until(() => csApp?.rendered && csApp.element?.querySelector(".vd-cs-track"));
    ok(Boolean(csApp?.element?.querySelector(".vd-cs-track")), "chaseStealth: окно погони отрисовано");

    const chState = {
      tab: "chase",
      chase: {
        mode: "foot", round: 0, gap: 3, maxGap: 8,
        runners: [{ id: hero.id, uuid: hero.uuid, name: hero.name, img: hero.img }],
        pursuers: [{ id: hero.id, uuid: hero.uuid, name: "Стражник", img: hero.img }],
        lastComplication: null, status: "active"
      },
      stealth: {
        alarm: 0, maxAlarm: 6, guardDc: 14, waveId: "", raiseWanted: false, autoTrigger: true, triggered: false,
        infiltrators: [{ id: hero.id, uuid: hero.uuid, name: hero.name, img: hero.img, lastRoll: null, lastOk: null }],
        clues: []
      }
    };
    const afterChase = await game.vedmak.chaseStealth.runChaseRound(chState);
    ok(afterChase?.chase.round === 1 && Boolean(afterChase.chase.lastComplication?.title),
      `chaseStealth: раунд погони проведён (раунд ${afterChase?.chase.round}, осложнение «${afterChase?.chase.lastComplication?.title}»)`);

    const afterStealth = await game.vedmak.chaseStealth.runStealthChecks(afterChase);
    ok(Number.isFinite(afterStealth?.stealth.infiltrators[0]?.lastRoll), "chaseStealth: проверка скрытности записала результат");

    const alarmRes = await game.vedmak.chaseStealth.triggerAlarm(afterStealth);
    ok(alarmRes?.st?.stealth?.triggered === true && alarmRes.st.stealth.alarm === 6, "chaseStealth: тревога стражи сработала");
    await csApp?.close?.();
  }

  // 6. Походный журнал + Быстрые сцены засад по биому
  {
    const rationsInfo = await game.vedmak.travel.countRations([hero]);
    ok(rationsInfo.totalUnits >= 10 && rationsInfo.daysAvailable >= 10, `travel: подсчёт пайков работает (${rationsInfo.totalUnits} ед. / ${rationsInfo.daysAvailable} дн.)`);

    const trApp = await game.vedmak.travel.open({ startTitle: "Вызима", destTitle: "Новиград", totalKm: 120, paceKey: "ride", biomeKey: "swamp" });
    openedApps.push(trApp);
    await until(() => trApp?.rendered && trApp.element?.querySelector(".vd-tr-bar"));
    ok(Boolean(trApp?.element?.querySelector(".vd-tr-bar")), "travel: окно Походного журнала открыто");

    const day1 = await game.vedmak.travel.executeDay(trApp.journey);
    ok(day1?.dayNum === 1 && day1.stepKm === 36 && trApp.journey.remainingKm === 84, `travel: пройден 1 день (${day1?.stepKm} км, осталось ${trApp.journey.remainingKm} км)`);
    await trApp?.close?.();

    // Сцена засады по биому (autoCreate)
    const ambushScene = await game.vedmak.continent.openBiomeAmbushScene({
      biomeKey: "swamp",
      realmName: "Велен",
      pullParty: false,
      autoCreate: true,
      openBuilder: false
    });
    if (ambushScene) createdScenes.push(ambushScene);
    ok(Boolean(ambushScene) && ambushScene.getFlag("vedmak", "biome") === "swamp", "biomeScenes: сцена засады биома создана и помечена");
    ok(ambushScene?.grid?.distance === 2 && ambushScene.getFlag("vedmak", "calendarSync") === true, "biomeScenes: стандарт 2 м/кл и синхронизация с календарём включены");
    ok(ambushScene?.regions?.some(r => r.name === "Вход"), "biomeScenes: область «Вход» создана");
  }

  // 7. Живые цены Континента в умной лавке
  {
    const shop = await Actor.create({
      name: "Прогон 4.362 — Лавка",
      type: "loot",
      folder: folder.id,
      system: { kind: "shop", markup: 100, buyback: 50, livePrices: false, mapRealmId: "" }
    });
    createdActors.push(shop);
    const [shopSword] = await shop.createEmbeddedDocuments("Item", [
      { name: "Стальной клинок", type: "weapon", system: { cost: 100 } }
    ]);

    const { unitPrice } = await import("/systems/vedmak/module/character/storage.mjs");
    ok(Math.round(unitPrice(shop, shopSword, hero)) === 100, "livePrices: при выключенных живых ценах — базовая цена 100 кр.");

    await shop.update({ "system.livePrices": true, "system.mapRealmId": "frontline" });
    ok(Math.round(unitPrice(shop, shopSword, hero)) === 120, `livePrices: прифронтовая полоса даёт +20% (${Math.round(unitPrice(shop, shopSword, hero))} кр.)`);

    await shop.update({ "system.mapRealmId": "mahakam" });
    ok(Math.round(unitPrice(shop, shopSword, hero)) === 90, `livePrices: Махакам даёт −10% на сталь (${Math.round(unitPrice(shop, shopSword, hero))} кр.)`);

    await shop.sheet.render(true);
    openedApps.push(shop.sheet);
    await until(() => shop.sheet.rendered && shop.sheet.element?.querySelector(".st-live-chips"));
    ok(Boolean(shop.sheet.element?.querySelector(".st-live-chip")), "livePrices: прозрачные чипы рынка отображаются на листе лавки");
    await shop.sheet.close();
  }

  // 8. Экран Ведущего — новые кнопки дока (переключаем режим стола на «Все», чтобы проверить все 5 кнопок)
  {
    const gs = game.vedmak.gmScreen.open();
    openedApps.push(gs);
    await until(() => gs?.rendered && gs.element?.querySelector('[data-action="setTableMode"][data-mode="all"]'));
    gs.element.querySelector('[data-action="setTableMode"][data-mode="all"]')?.click();
    await until(() => gs.element?.querySelector('[data-app="enrichers"]'));
    for (const appKey of ["npcForge", "downtime", "chaseStealth", "travel", "enrichers"]) {
      ok(Boolean(gs.element?.querySelector(`[data-app="${appKey}"]`)), `gmScreen: кнопка «${appKey}» присутствует в доке`);
    }
    await gs?.close?.();
  }
} finally {
  for (const a of openedApps) { try { await a?.close?.(); } catch {} }
  await game.settings.set("vedmak", "biomeSceneMap", prevBiomeMap).catch(() => {});
  if (game.time.worldTime !== prevWorldTime) {
    await game.time.advance(prevWorldTime - game.time.worldTime).catch(() => {});
  }
  const newMsgs = game.messages.contents.slice(msgStart).map(m => m.id).filter(id => game.messages.has(id));
  if (newMsgs.length) await ChatMessage.implementation.deleteDocuments(newMsgs).catch(() => {});
  for (const s of createdScenes) await s.delete().catch(() => {});
  for (const a of createdActors) await a.delete().catch(() => {});
}
