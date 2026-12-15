// E2E-прогон обновления 4.365 («Пульт ведущего 2.0»):
// Проверяет все 7 улучшений ГМ в живом Foundry v14:
//  1. Командная палитра Ctrl+K (<dialog closedby="any">, поиск окон/актёров/сцены/карты и слэш-команды);
//  2. Режиссёрский «Пуск эпизода» в 1 клик (Штаб кампании: свет + звук + часы + летопись);
//  3. Ускорение боя (режим «Молния», «Свора», группировка инициативы мобов, плашка «Ход и Следующий»);
//  4. Быстрые действия в 1 клик («⚡ Прохожий на коленке», «Добыча на стол» с раздачей монет, живая карточка проверки);
//  5. Экран ведущего с «4 режимами стола» (Бой / Дорога / Город / Подготовка / Все + кнопка Ctrl+K);
//  6. Мастер завершения сессии (4 секции: ОУ, Часы, Discord, перенос в Сессию N+1);
//  7. Связка vedmak-map: getPlaces(), региональный розыск прямо в инспекторе Новиграда.

const until = async (test, ms = 5000) => { for (let t = 0; t < ms && !test(); t += 100) await wait(100); return test(); };

const createdActors = [];
const createdTokens = [];
const openedApps = [];
let createdCombat = null;
const msgStart = game.messages.size;

const prevClocks = foundry.utils.deepClone(game.settings.get("vedmak", "progressClocks") ?? { v: 1, clocks: [] });
const prevHub = foundry.utils.deepClone(game.settings.get("vedmak", "campaignHub") ?? { v: 1 });
const prevWanted = game.settings.get("vedmak", "wantedHeat");
const prevFastMooks = game.settings.get("vedmak", "combatFastMooks");
const prevDarkness = canvas?.scene?.environment?.darknessLevel ?? 0;

try {
  const player = game.users.find(u => !u.isGM);
  const hero1 = await Actor.create({
    name: "Геральт 4365",
    type: "character",
    folder: folder.id,
    ownership: { default: 0, ...(player ? { [player.id]: 3 } : {}) },
    system: {
      stats: { int: { value: 7 }, ref: { value: 10 }, dex: { value: 9 }, body: { value: 9 }, spd: { value: 8 }, emp: { value: 5 }, cra: { value: 6 }, will: { value: 8 }, luck: { value: 5 } },
      skills: { awareness: { value: 7 }, swordsmanship: { value: 8 } },
      hp: { value: 45 },
      money: { crowns: 100 },
      wanted: { novigrad: { heat: 2.5 } }
    }
  });
  const hero2 = await Actor.create({
    name: "Лютик 4365",
    type: "character",
    folder: folder.id,
    ownership: { default: 0, ...(player ? { [player.id]: 3 } : {}) },
    system: {
      stats: { int: { value: 7 }, ref: { value: 6 }, dex: { value: 6 }, body: { value: 5 }, spd: { value: 6 }, emp: { value: 9 }, cra: { value: 5 }, will: { value: 6 }, luck: { value: 7 } },
      skills: { awareness: { value: 5 } },
      hp: { value: 25 },
      money: { crowns: 50 }
    }
  });
  const drowner1 = await Actor.create({
    name: "Утопец (1)",
    type: "monster",
    folder: folder.id,
    system: { stats: { ref: { value: 6 }, body: { value: 6 } }, hp: { value: 20 } }
  });
  const drowner2 = await Actor.create({
    name: "Утопец (2)",
    type: "monster",
    folder: folder.id,
    system: { stats: { ref: { value: 6 }, body: { value: 6 } }, hp: { value: 20 } }
  });
  createdActors.push(hero1, hero2, drowner1, drowner2);

  // 1. Командная палитра ведущего (Ctrl+K)
  {
    const dlg = await game.vedmak.palette.open("");
    ok(Boolean(dlg && dlg.open && dlg.tagName === "DIALOG"), "1.1 Палитра Ctrl+K открылась как нативный <dialog>");
    ok(dlg.getAttribute("closedby") === "any", "1.2 Палитра использует closedby=\"any\" (light-dismiss)");
    ok(!dlg.hasAttribute("role") && !dlg.hasAttribute("aria-modal"), "1.3 Нет избыточных role/aria-modal на нативном modal dialog");

    const toolHits = await game.vedmak.palette.query("Штаб");
    ok(toolHits.some(x => x.id === "tool:campaignHub"), "1.4 Палитра находит окно «Штаб кампании»");
    const actorHits = await game.vedmak.palette.query("Геральт 4365");
    ok(actorHits.some(x => x.id === `act:${hero1.id}`), "1.5 Палитра находит живого актёра в мире");
    const slashTime = await game.vedmak.palette.query("/время +2ч");
    ok(slashTime.some(x => x.id === "slash:time"), "1.6 Слэш-команда /время +2ч разобрана");
    const slashCheck = await game.vedmak.palette.query("/проверка внимание 16");
    ok(slashCheck.some(x => x.id === "slash:chk:awareness"), "1.7 Слэш-команда /проверка внимание 16 разобрана");
    const slashLoot = await game.vedmak.palette.query("/добыча 300");
    ok(slashLoot.some(x => x.id === "slash:loot"), "1.8 Слэш-команда /добыча 300 разобрана");

    await game.vedmak.palette.close();
    await until(() => !dlg.open && dlg.returnValue === "", 1500);
    ok(!dlg.open && dlg.returnValue === "", "1.9 Палитра чисто закрыта, returnValue сброшен");
  }

  // 2. Режиссёрский «Пуск эпизода» в 1 клик (Штаб кампании)
  {
    const clk = await game.vedmak.clocks.create({ name: "Таймер эпизода 4365", segments: 6, pinned: false });
    const hub = foundry.utils.deepClone(game.settings.get("vedmak", "campaignHub") ?? { v: 1, session: { number: 1, title: "Тест", scenes: [], secrets: [] }, log: { recording: true, entries: [] }, fronts: [] });
    const beatId = foundry.utils.randomID();
    hub.log = { ...(hub.log ?? {}), recording: true, entries: [...(hub.log?.entries ?? [])] };
    hub.session = {
      ...(hub.session ?? {}),
      number: 3,
      title: "Огни Новиграда",
      scenes: [...(hub.session?.scenes ?? []), {
        id: beatId,
        title: "Засада на мосту",
        sceneId: "",
        darkness: "0.45",
        soundKey: "parchment",
        clockId: clk.id,
        notes: "Дождь и туман",
        done: false
      }],
      secrets: [...(hub.session?.secrets ?? []), { id: foundry.utils.randomID(), text: "Ключ в сапоге стражника", done: false }]
    };
    await game.settings.set("vedmak", "campaignHub", hub);

    const launchRes = await game.vedmak.campaignHub.launchBeat(beatId);
    ok(Boolean(launchRes?.steps?.length >= 2), `2.1 Пуск эпизода выполнил пакет (${launchRes?.steps?.join(", ")})`);
    const updatedClock = (await game.vedmak.clocks.list()).find(c => c.id === clk.id);
    ok(updatedClock?.filled === 1, "2.2 Пуск эпизода тикнул привязанные Часы (0 -> 1)");
    const afterHub = game.settings.get("vedmak", "campaignHub");
    ok((afterHub?.log?.entries ?? []).some(e => e.text.includes("Засада на мосту")), "2.3 Пуск эпизода записался в авто-летопись сессии");
  }

  // 3. Ускорение массового боя (Молния, Свора, Группировка инициативы, Плашка «Далее»)
  {
    createdCombat = await Combat.create({ scene: canvas?.scene?.id ?? null });
    await createdCombat.activate();
    const [c1, c2, c3] = await createdCombat.createEmbeddedDocuments("Combatant", [
      { actorId: hero1.id, initiative: 18 },
      { actorId: drowner1.id, initiative: 14 },
      { actorId: drowner2.id, initiative: 7 }
    ]);
    await createdCombat.startCombat();
    await ui.combat.render({ force: true });
    await until(() => document.querySelector("#combat .vd-ct-nextup"));

    ok(Boolean(document.querySelector("#combat .vd-ct-fast")), "3.1 Кнопка режима «Молния» в шапке трекера боя");
    ok(Boolean(document.querySelector("#combat .vd-ct-swarm")), "3.2 Кнопка «Атака сворой» в шапке трекера боя");
    ok(Boolean(document.querySelector("#combat .vd-ct-group-init")), "3.3 Кнопка группировки инициативы мобов в шапке трекера");
    ok(Boolean(document.querySelector("#combat .vd-ct-nextup")), "3.4 Плашка «Ход и Следующий» отрендерена в трекере боя");

    const grpCnt = await game.vedmak.combatTools.groupInitiatives(createdCombat);
    ok(grpCnt === 1, "3.5 groupMookInitiatives сгруппировал 2 одинаковых утопцев");
    const d1Init = createdCombat.combatants.get(c2.id)?.initiative;
    const d2Init = createdCombat.combatants.get(c3.id)?.initiative;
    ok(Math.abs(d1Init - d2Init) <= 0.05, `3.6 Инициативы утопцев выровнены рядом (${d1Init} и ${d2Init})`);

    await game.settings.set("vedmak", "combatFastMooks", true);
    await ui.combat.render({ force: true });
    await until(() => document.querySelector("#combat .vd-ct-fast.on"));
    ok(Boolean(document.querySelector("#combat .vd-ct-fast.on")), "3.7 Переключатель «Молния» подсвечивается в активном состоянии");
    await game.settings.set("vedmak", "combatFastMooks", false);
  }

  // 4. Быстрые действия в 1 клик (⚡ Прохожий, Добыча на стол, Живая проверка)
  {
    const npcRes = await game.vedmak.quick.improvNpc("guard");
    ok(Boolean(npcRes?.bp?.name && npcRes?.bp?.voice && npcRes?.message), "4.1 ⚡ Прохожий на коленке сгенерирован с именем и голосом");
    ok(npcRes.message.content.includes("quickNpcSpawn") && npcRes.message.content.includes("quickNpcSave"), "4.2 Карточка прохожего содержит кнопки «Токен на сцену» и «В Реестр НИП»");

    const lootMsg = await game.vedmak.quick.postLoot({ title: "Тайник 4365", coins: 200, heroes: [hero1, hero2] });
    ok(Boolean(lootMsg && lootMsg.content.includes("claimTableLootShare")), "4.3 Карточка «Добыча на стол» опубликована в чат");
    const h1Before = hero1.system.money.crowns;
    const h2Before = hero2.system.money.crowns;
    const { registerGmQuickActions } = await import("/systems/vedmak/module/apps/gm-quick-actions.mjs");
    registerGmQuickActions();
    // Симулируем клик по кнопке «Зачислить всем» через прямой чат-экшен
    const { runChatAction } = await import("/systems/vedmak/module/core/chat-actions.mjs").catch(() => ({}));
    if (typeof runChatAction === "function") {
      await runChatAction("distributeAllTableLoot", lootMsg, null);
    } else {
      const btn = document.querySelector(`[data-message-id="${lootMsg.id}"] [data-vedmak="distributeAllTableLoot"]`);
      btn?.click();
      await wait(450);
    }
    ok(hero1.system.money.crowns === h1Before + 100 && hero2.system.money.crowns === h2Before + 100,
      `4.4 «Зачислить всем» разделило 200 кр. поровну (+100 каждому: ${hero1.system.money.crowns}, ${hero2.system.money.crowns})`);

    const chkMsg = await game.vedmak.quick.postCheck({ checkKey: "awareness", dc: 14, heroes: [hero1] });
    ok(Boolean(chkMsg && chkMsg.content.includes("vd-pcheck-live")), "4.5 Карточка живого запроса проверки опубликована");
    const qMod = await import("/systems/vedmak/module/apps/gm-quick-actions.mjs");
    await qMod.recordPromptCheckResult({ messageId: chkMsg.id, actorId: hero1.id, actorName: hero1.name, total: 19, success: true });
    const freshChk = game.messages.get(chkMsg.id);
    ok(freshChk.content.includes("vd-pcheck-chip ok") && freshChk.content.includes("19") && freshChk.content.includes("vd-pcheck-bar"), "4.6 Живой счётчик проверки обновил карточку чата после броска");
  }

  // 5. Экран ведущего: 4 режима стола + кнопка Ctrl+K
  {
    const gs = await game.vedmak.gmScreen.open();
    openedApps.push(gs);
    await until(() => gs?.rendered && gs.element?.querySelector(".gs-mode-tabs"));
    ok(Boolean(gs.element?.querySelector(".gs-cmd-trigger")), "5.1 В шапке Экрана ГМ есть кнопка Командной палитры (Ctrl+K)");
    ok(gs.element.querySelectorAll(".gs-mode-tab").length === 5, "5.2 В Экране ГМ 5 вкладок режимов стола (Бой/Дорога/Город/Подготовка/Все)");

    gs.element.querySelector('.gs-mode-tab[data-mode="travel"]')?.click();
    await until(() => gs.element?.querySelector('.gs-mode-tab[data-mode="travel"].gs-on'));
    ok(Boolean(gs.element?.querySelector('[data-app="travel"]')), "5.3 В режиме «Дорога» отображается инструмент «Поход»");

    gs.element.querySelector('.gs-mode-tab[data-mode="prep"]')?.click();
    await until(() => gs.element?.querySelector('.gs-mode-tab[data-mode="prep"].gs-on'));
    ok(Boolean(gs.element?.querySelector('[data-app="endSession"]')), "5.4 В режиме «Подготовка» есть кнопка «Завершить сессию»");
  }

  // 6. Мастер завершения сессии в Штабе кампании
  {
    const hubApp = await game.vedmak.campaignHub.open({ tab: "session" });
    openedApps.push(hubApp);
    await until(() => hubApp?.rendered && hubApp.element?.querySelector('[data-action="endSessionWizard"]'));
    ok(Boolean(hubApp.element?.querySelector('[data-action="endSessionWizard"]')), "6.1 В Штабе кампании есть кнопка «Завершить сессию»");
    ok(Boolean(hubApp.element?.querySelector('[data-action="configSceneBeat"]')), "6.2 У эпизода есть кнопка настройки режиссёрского пакета (⚙)");

    // Открываем мастер (не ждём закрытия — проверяем DOM и закрываем)
    const wizPromise = game.vedmak.campaignHub.openEndSession();
    const wizEl = await until(() => document.querySelector(".vd-eos-dlg .vd-eos-body"), 3000);
    ok(Boolean(wizEl && document.querySelectorAll(".vd-eos-dlg .vd-eos-sec").length === 4), "6.3 Мастер завершения сессии открылся с 4 секциями");
    document.querySelector('.vd-eos-dlg button[data-action="cancel"]')?.click();
    await wizPromise;
  }

  // 7. Связка vedmak-map: getPlaces() + региональный розыск в инспекторе Новиграда
  if (game.vedmakMap?.open) {
    await game.settings.set("vedmak", "wantedHeat", true);
    game.vedmakMap.getPlaces?.();
    await game.vedmakMap.open();
    await until(() => game.vedmakMap.getMap?.()?.loaded?.(), 15000);
    await game.vedmakMap.focusPlaceByName("Новиград");
    await until(() => document.querySelector(".vm-inspector.show [data-act-wanted-region]"), 4000);
    ok(Boolean(document.querySelector(".vm-inspector.show [data-act-wanted-region]")), "7.1 В инспекторе Новиграда показан блок «Розыск в юрисдикции» с кнопкой Розыск");
    ok(document.querySelector(".vm-inspector.show")?.textContent?.includes("Геральт 4365"), "7.2 В блоке розыска города отображён разыскиваемый герой партии");
    const places = game.vedmakMap.getPlaces?.() ?? [];
    ok(places.length > 20, `7.3 game.vedmakMap.getPlaces() вернул ${places.length} поселений для Ctrl+K`);
    await game.vedmakMap.close?.();
  }
} finally {
  for (const a of openedApps) await a?.close?.().catch(() => {});
  if (createdCombat) await createdCombat.delete().catch(() => {});
  if (createdTokens.length && canvas?.scene) await canvas.scene.deleteEmbeddedDocuments("Token", createdTokens).catch(() => {});
  for (const a of createdActors) await a?.delete?.().catch(() => {});
  await game.settings.set("vedmak", "progressClocks", prevClocks).catch(() => {});
  await game.settings.set("vedmak", "campaignHub", prevHub).catch(() => {});
  await game.settings.set("vedmak", "wantedHeat", prevWanted).catch(() => {});
  await game.settings.set("vedmak", "combatFastMooks", prevFastMooks).catch(() => {});
  if (canvas?.scene) await canvas.scene.update({ "environment.darknessLevel": prevDarkness }).catch(() => {});
  const extraMsgs = game.messages.contents.slice(msgStart).map(m => m.id);
  if (extraMsgs.length) await ChatMessage.deleteDocuments(extraMsgs).catch(() => {});
}
