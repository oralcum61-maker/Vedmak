// E2E-прогон PLAN 4.369:
//  1. Умный котёл/верстак 2.0 (багажник транспорта, замена ингредиентов под субстанции, партия ×1..×10, нет хоумрула алкоголя);
//  2. Мастер сложных ритуалов (реагенты из сумки + повозки, помощники СЛ −1, время подготовки, рунный круг key="ritual", performCast без двойного списания);
//  3. Режиссёр атмосферы с делением на Хроники (Хроника 1 / Хроника 2 / Все игроки, изоляция аудитории, 9-слойный Web Audio движок + пилюля,
//     заставка главы #vd-title-card с римскими числами, «Медальон дрожит» + .hm-omen-ring + #vd-medallion-omen, строгий GM-guard);
//  4. Мастер создания 2.0 (16 архетипов: 7 ведьмачьих школ + 9 профессий, фильтры, 1 клик → 60 статов / 44 проф. навыка / wSchool / тихий жизненный путь);
//  5. Интерактивное древо профессии и Планировщик О.У. (подсветка цепочки требований, точная цена, атомарный коммит + полный Undo `item.profBatch`, нет PDF-экспорта).

const until = async (test, ms = 5000) => { for (let t = 0; t < ms && !test(); t += 100) await wait(100); return test(); };

const createdActors = [];
const openedApps = [];
const prevTransport = foundry.utils.deepClone(game.settings.get("vedmak", "partyTransport") ?? null);
const prevAtmo = foundry.utils.deepClone(game.settings.get("vedmak", "atmosphereDirector") ?? {});
const prevHub = foundry.utils.deepClone(game.settings.get("vedmak", "campaignHub") ?? {});

try {
  await game.vedmak.ensureRareCss();

  /* ===================== 1. УМНЫЙ КОТЁЛ / ВЕРСТАК 2.0 ===================== */
  const CRAFT = await import("/systems/vedmak/module/crafting/craft.mjs");
  const TR = await import("/systems/vedmak/module/campaign/party-transport.mjs");

  // Проверяем отсутствие хоумрула пополнения зелий алкоголем в настройках
  ok(!game.settings.settings.has("vedmak.alcoholRefill") && !game.settings.settings.has("vedmak.meditationRefill"),
    "1.0 В настройках строго отсутствует хоумрул пополнения зелий алкоголем");

  const crafter = await Actor.create({
    name: "Алхимик Тест 4369",
    type: "character",
    folder: folder?.id,
    system: {
      money: { crowns: 250, orens: 0 },
      stats: { cra: { base: 9 }, int: { base: 8 }, will: { base: 8 }, ref: { base: 7 } },
      skills: { alchemy: { value: 6 }, crafting: { value: 6 }, ritualCrafting: { value: 6 } }
    }
  });
  createdActors.push(crafter);

  // Создаём транспорт + багажник с дешёвыми ингредиентами
  await TR.createPartyTransport("wagon", { name: "Повозка 4369" });
  const cargoActor = await TR.createTransportCargoActor();
  if (cargoActor) createdActors.push(cargoActor);
  ok(Boolean(cargoActor), "1.1 Багажник транспорта отряда создан для теста верстака");

  // Добавляем инструменты, формулу и 2 кандидата на одну субстанцию (дорогой в сумке, дешёвый в фургоне)
  const createdCrafterItems = await crafter.createEmbeddedDocuments("Item", [
    { name: "Набор алхимика", type: "gear", system: { tool: "alchemist", quantity: 1, weight: 1, cost: 40 } },
    {
      name: "Формула: Тестовая Ласточка 4369",
      type: "recipe",
      system: {
        kind: "formula",
        dc: 12,
        time: "15 минут",
        surcharge: 40,
        tools: "Набор алхимика",
        substances: { vitriol: 1, rebis: 1 },
        result: { name: "Тестовая Ласточка 4369", type: "alchemical", quantity: 1 }
      }
    },
    { name: "Дорогой купорос 4369", type: "component", system: { quantity: 2, substance: "vitriol", cost: 35, weight: 0.1 } },
    { name: "Обычный ребис 4369", type: "component", system: { quantity: 3, substance: "rebis", cost: 12, weight: 0.1 } }
  ]);
  const alchTools = createdCrafterItems.find(i => i.type === "gear");
  const swallowFormula = createdCrafterItems.find(i => i.type === "recipe");
  const expVitriol = createdCrafterItems.find(i => i.name === "Дорогой купорос 4369");
  const [cheapCargoVitriol] = await cargoActor.createEmbeddedDocuments("Item", [
    { name: "Дешёвый купорос с телеги 4369", type: "component", system: { quantity: 2, substance: "vitriol", cost: 5, weight: 0.1, stored: true } }
  ]);
  ok(Boolean(alchTools && swallowFormula && expVitriol && cheapCargoVitriol), "1.2 Рецепт и реагенты созданы в сумке и фургоне");

  // Без фургона: 2 партии (только 2 дорогого купороса в сумке)
  const planBag = CRAFT.planCraftMaterials(crafter, swallowFormula, { batch: 1, includeCargo: false });
  ok(planBag.materialsOk && planBag.craftableBatches === 2, `1.3 Без фургона доступно 2 партии (got ${planBag.craftableBatches})`);
  ok(planBag.totalUnitCost === 47, `1.4 Без фургона цена партии 35+12=47 кр. (got ${planBag.totalUnitCost})`);

  // С фургоном: автоподбор берёт дешёвый купорос (5 кр.) из фургона, максимум 3 партии (ограничено 3 ребиса)
  const planCargo = CRAFT.planCraftMaterials(crafter, swallowFormula, { batch: 1, includeCargo: true });
  ok(planCargo.materialsOk && planCargo.craftableBatches === 3, `1.5 С фургоном доступно 3 партии (got ${planCargo.craftableBatches})`);
  ok(planCargo.totalUnitCost === 17, `1.6 Автоподбор выбрал самый дешёвый купорос из фургона (5+12=17 кр., got ${planCargo.totalUnitCost})`);

  // Ручная замена субстанции: выбираем дорогой купорос из сумки вместо дешёвого
  const vitriolSlot = planCargo.substances.find(s => s.key === "vitriol");
  const manualKey = vitriolSlot?.options.find(o => o.name === "Дорогой купорос 4369")?.key;
  ok(Boolean(manualKey), "1.7 В списке выбора субстанции vitriol есть кандидат «Дорогой купорос 4369»");
  const planManual = CRAFT.planCraftMaterials(crafter, swallowFormula, { batch: 1, includeCargo: true, slotPicks: { vitriol: manualKey } });
  ok(planManual.totalUnitCost === 47, `1.8 Ручной выбор субстанции переключил цену на 47 кр. (got ${planManual.totalUnitCost})`);

  // Пакетное списание ×2 через spendMultiActorBatch + нормализация stored=false для recycle
  const planBatch2 = CRAFT.planCraftMaterials(crafter, swallowFormula, { batch: 2, includeCargo: true });
  const spent = await CRAFT.spendMultiActorBatch(planBatch2.plan);
  ok(spent.some(e => e.fromCargo && e.data?.system?.stored === false), "1.9 spendMultiActorBatch списал из багажника и очистил stored=false для recycle");
  ok(!cargoActor.items.get(cheapCargoVitriol.id), "1.10 Дешёвый купорос (×2) полностью списан из багажника");
  ok((crafter.items.find(i => i.name === "Обычный ребис 4369")?.system?.quantity ?? 0) === 1, "1.11 Из 3 ребиса в сумке остался ровно 1 после партии ×2");

  // Пакетный крафт ×2 без диалога (skipDialog: true)
  await crafter.createEmbeddedDocuments("Item", [
    { name: "Свежий купорос 4369", type: "component", system: { quantity: 2, substance: "vitriol", cost: 8, weight: 0.1 } },
    { name: "Свежий ребис 4369", type: "component", system: { quantity: 2, substance: "rebis", cost: 8, weight: 0.1 } }
  ]);
  const batchCard = await CRAFT.craft(crafter, swallowFormula, { skipDialog: true, batch: 2 });
  ok(Boolean(batchCard?.id), "1.12 Пакетный craft(batch: 2, skipDialog: true) создал сводную карточку в чате");

  /* ===================== 2. МАСТЕР СЛОЖНЫХ РИТУАЛОВ ===================== */
  const RM = await import("/systems/vedmak/module/magic/ritual-master.mjs");
  ok(RM.parsePreparationSeconds("15 минут") === 900, "2.1 parsePreparationSeconds('15 минут') === 900");
  ok(RM.parsePreparationSeconds("1,5 часа") === 5400, "2.2 parsePreparationSeconds('1,5 часа') === 5400");
  ok(RM.parsePreparationSeconds("10 раундов") === 30, "2.3 parsePreparationSeconds('10 раундов') === 30");

  await crafter.update({
    "system.sta.value": 30,
    "system.sta.max": 30,
    "system.hp.value": 40,
    "system.hp.max": 40
  });
  const [ritualItem] = await crafter.createEmbeddedDocuments("Item", [
    {
      name: "Ритуал Круга 4369",
      type: "spell",
      system: {
        kind: "ritual",
        level: "journeyman",
        staCost: 5,
        dc: 14,
        preparation: "15 минут",
        duration: "10 раундов",
        ingredients: "Мел (1), Свеча (2)",
        effect: "Очерчивает защитный рунный круг."
      }
    },
    { name: "Мел", type: "component", system: { quantity: 2, weight: 0.1 } }
  ]);
  await cargoActor.createEmbeddedDocuments("Item", [
    { name: "Свеча", type: "gear", system: { quantity: 4, weight: 0.1 } }
  ]);

  const rmApp = await RM.openRitualMaster(crafter, ritualItem);
  openedApps.push(rmApp);
  await until(() => rmApp?.element?.querySelector(".vd-rm-shell, .vd-rm-wrap, .vd-rm-layout"), 4000);
  ok(Boolean(rmApp?.rendered), "2.4 Окно «Мастер сложных ритуалов» открылось");
  const rmText = rmApp.element?.textContent ?? "";
  ok(rmText.includes("Ритуал Круга 4369") && rmText.includes("Мел") && rmText.includes("Свеча"),
    "2.5 Мастер ритуалов отобразил ритуал и оба реагента (Мел из сумки + Свеча из повозки)");
  await rmApp.close();

  /* ===================== 3. РЕЖИССЁР АТМОСФЕРЫ (ХРОНИКИ) ===================== */
  const ATMO = await import("/systems/vedmak/module/apps/atmosphere-director.mjs");
  const AMB = await import("/systems/vedmak/module/fx/ambient-engine.mjs");

  // 3.1 Проверка строгого GM-guard (Watchdog P0 #1): с пустым senderId рассылка отклоняется
  document.getElementById("vd-title-card")?.remove();
  ATMO.handleTitleCardBroadcast({ title: "Вброс без senderId" }, undefined);
  ok(!document.getElementById("vd-title-card"), "3.1 handleTitleCardBroadcast строго отклоняет вызов без GM senderId");

  // 3.2 Римские числа и разделение по Хроникам
  ok(ATMO.toRoman(1) === "I" && ATMO.toRoman(14) === "XIV", "3.2 toRoman(1)='I', toRoman(14)='XIV'");
  const mockStore = {
    v: 1,
    selectedGroupId: "all",
    allChapterNum: 1,
    allAmbient: { playing: true, preset: "dawnRoad", master: 0.5, layers: { wind: 0.4 } },
    groups: [
      { id: "c1", name: "Хроника 1", color: "#c9a352", userIds: ["uA"], sceneId: "sc1", autoScene: false, chapterNum: 2, ambient: { playing: true, preset: "noisyTavern", master: 0.6, layers: { tavern: 0.8 } } },
      { id: "c2", name: "Хроника 2", color: "#7f9a6c", userIds: ["uB"], sceneId: "sc2", autoScene: true, chapterNum: 3, ambient: { playing: false, preset: "ancientCrypt", master: 0.5, layers: { crypt: 0.8 } } }
    ],
    savedChapters: []
  };
  const rA = ATMO.resolveGroupForUser("uA", mockStore);
  const rB = ATMO.resolveGroupForUser("uB", mockStore);
  const rC_scene2 = ATMO.resolveGroupForUser("uC", mockStore, "sc2");
  const rC_other = ATMO.resolveGroupForUser("uC", mockStore, "sc999");
  ok(rA.id === "c1" && rB.id === "c2", `3.3 Изоляция Хроник: uA→${rA.id}, uB→${rB.id}`);
  ok(rC_scene2.id === "c2" && rC_other.isAll, `3.4 Автопривязка по сцене: sc2→${rC_scene2.id}, sc999→all(${rC_other.isAll})`);

  // 3.3 Открытие окна Режиссёра атмосферы (async open с ensureRareCss + вкладки + Хроники)
  const atmoApp = await ATMO.openAtmosphereDirector();
  openedApps.push(atmoApp);
  await until(() => atmoApp?.element?.querySelector(".vd-atmo-groups"), 4000);
  ok(Boolean(atmoApp?.rendered), "3.5 Окно «Режиссёр атмосферы» открылось асинхронно без ошибок");
  const pills = atmoApp.element.querySelectorAll('[data-action="selectGroup"]');
  ok(pills.length >= 3, `3.6 В переключателе аудитории отображены «Все игроки» + Хроники (${pills.length})`);

  // Переключение на вкладку «Заставка главы» и превью оверлея #vd-title-card
  atmoApp.element.querySelector('[data-action="switchTab"][data-tab="chapter"]')?.click();
  await until(() => atmoApp.element?.querySelector('input[name="chTitle"]'), 3000);
  const overlay = ATMO.renderTitleCardOverlay({
    chapter: "ГЛАВА II",
    title: "Велен. Болота Кривоуховых топей",
    subtitle: "Осень · 1272",
    epigraph: "Здесь даже вороны летают молча.",
    style: "engraver",
    sound: "none",
    duration: 5,
    preview: true
  });
  ok(Boolean(overlay && document.getElementById("vd-title-card")), "3.7 Оверлей заставки главы #vd-title-card смонтирован в DOM");
  overlay?.click();
  await wait(350);

  // Переключение на вкладку «Медальон» и превью дрожи медальона #vd-medallion-omen
  atmoApp.element.querySelector('[data-action="switchTab"][data-tab="medallion"]')?.click();
  await until(() => atmoApp.element?.querySelector('textarea[name="medText"]'), 3000);
  const banner = ATMO.triggerMedallionTremor({
    threat: "monster",
    intensity: "high",
    text: "Медальон дрожит. В тумане кто-то дышит.",
    preview: true
  });
  ok(Boolean(banner && document.getElementById("vd-medallion-omen")), "3.8 Баннер «Медальон дрожит» (#vd-medallion-omen) смонтирован в DOM");
  banner?.querySelector(".vd-mo-close")?.click();

  // Процедурный Web Audio движок + пилюля громкости #vd-ambient-pill
  await AMB.ambientEngine.applyState({
    playing: true,
    master: 0.45,
    layers: { rain: 0.5, fire: 0.6 },
    label: "Ночной привал",
    groupName: "Хроника 1",
    preset: "campfireNight"
  });
  ok(Boolean(document.getElementById("vd-ambient-pill")), "3.9 Процедурный движок эмбиента показал пилюлю #vd-ambient-pill");
  AMB.ambientEngine.stop();
  await wait(100);
  ok(!document.getElementById("vd-ambient-pill"), "3.10 ambientEngine.stop() чисто убрал пилюлю #vd-ambient-pill");
  await atmoApp.close();

  /* ===================== 4. МАСТЕР СОЗДАНИЯ 2.0 (16 АРХЕТИПОВ) ===================== */
  const WIZ_STEPS = await import("/systems/vedmak/module/character/wizard-steps.mjs");
  const { creationSkillCost } = await import("/systems/vedmak/module/config/character.mjs");
  const { SKILLS } = await import("/systems/vedmak/module/config/skills.mjs");
  const { CharacterWizard } = await import("/systems/vedmak/module/character/wizard.mjs");
  ok(WIZ_STEPS.WIZARD_PRESETS.length === 16, `4.1 В Мастере 2.0 ровно 16 архетипов (got ${WIZ_STEPS.WIZARD_PRESETS.length})`);

  const wizHero = await Actor.create({ name: "Герой Мастер 4369", type: "character", folder: folder?.id });
  createdActors.push(wizHero);
  const wiz = new CharacterWizard({ actor: wizHero });
  openedApps.push(wiz);
  await wiz.render({ force: true });
  await until(() => wiz.element?.querySelectorAll(".vd-wiz-arch").length === 16, 4000);
  ok(wiz.element.querySelectorAll(".vd-wiz-arch").length === 16, "4.2 Галерея 16 архетипов отрисовалась на шаге 1 Мастера");

  // Включаем «Тихий жизненный путь» (если ещё не включён) и применяем архетип «Школа Кота» в 1 клик
  const lpToggle = wiz.element.querySelector('[data-action="toggleArchetypeLp"]');
  if (lpToggle && !lpToggle.checked) {
    lpToggle.click();
    await wait(200);
  }
  wiz.element.querySelector('[data-action="applyPreset"][data-preset="catWitcher"]')?.click();
  await until(() => wiz.appliedPreset === "catWitcher", 5000);
  ok(wiz.appliedPreset === "catWitcher", "4.3 Архетип «Ведьмак: Школа Кота» применился в 1 клик");
  const statSum = Object.values(wiz.wiz.stats ?? {}).reduce((s, v) => s + Number(v || 0), 0);
  const profSpent = Object.entries(wiz.wiz.profSkills ?? {}).reduce((s, [k, v]) => s + creationSkillCost(Number(v || 0), Boolean(SKILLS[k]?.difficult)), 0) + Number(wiz.wiz.defining || 0);
  ok(statSum === 60, `4.4 Сумма базовых характеристик архетипа = 60 (got ${statSum})`);
  ok(profSpent === 44, `4.5 Бюджет проф. навыков архетипа = 44 (got ${profSpent})`);
  ok(wiz.wiz.schoolKit === true && wiz.wiz.kitSchool === "cat", `4.6 Комплект школы Кота подключён (${wiz.wiz.kitSchool})`);
  ok(wiz.wiz.rolls?.wSchool === 5, `4.7 В тихом жизненном пути зафиксирована Школа Кота (wSchool=${wiz.wiz.rolls?.wSchool})`);
  await wiz.close();

  /* ===================== 5. ДРЕВО ПРОФЕССИИ И ПЛАНИРОВЩИК О.У. ===================== */
  const ADV = await import("/systems/vedmak/module/character/advancement.mjs");
  const profPack = game.packs.get("vedmak.professions");
  const pIdx = await profPack.getIndex();
  const witcherProfEntry = pIdx.find(e => e.name === "Ведьмак");
  ok(Boolean(witcherProfEntry), "5.0 Профессия «Ведьмак» найдена в компендиуме");

  const treeHero = await Actor.create({
    name: "Ведьмак Древо 4369",
    type: "character",
    folder: folder?.id,
    system: {
      improvementPoints: { value: 60, total: 60 },
      stats: { int: { base: 7 }, ref: { base: 8 }, body: { base: 8 } }
    }
  });
  createdActors.push(treeHero);
  const profDoc = (await profPack.getDocument(witcherProfEntry._id)).toObject();
  profDoc.system.definingSkill.value = 3; // ниже порога 5!
  profDoc.system.branches[0].abilities[0].value = 2; // A1 = 2 (ниже порога 5!)
  profDoc.system.branches[0].abilities[1].value = 0; // A2 = 0 → целевая способность
  await treeHero.createEmbeddedDocuments("Item", [profDoc]);
  treeHero.prepareData();

  // Планируем прокачку A2 (branch 0, index 1) до ранга 2:
  // defining 3→5 = 3+4 = 7 О.У; A1 2→5 = 2+3+4 = 9 О.У; A2 0→2 = 1+1 = 2 О.У → итого 18 О.У!
  const plan = ADV.planProfessionTarget(treeHero, { kind: "ability", branch: 0, index: 1 }, 2);
  ok(plan.valid && plan.steps.length === 3, `5.1 План цепочки A2→2 собрал 3 шага (got ${plan.steps?.length})`);
  ok(plan.totalCost === 18 && plan.canAfford, `5.2 Точная стоимость цепочки = 18 О.У (7+9+2, got ${plan.totalCost})`);

  // Проверяем рендер интерактивного древа и панели планировщика на листе персонажа + отсутствие PDF-экспорта
  const sheet = await treeHero.sheet.render({ force: true });
  openedApps.push(sheet);
  await until(() => sheet.element?.querySelector('a[data-tab="skills"]'), 3000);
  sheet.element.querySelector('a[data-tab="skills"]')?.click();
  await until(() => sheet.element?.querySelector('[data-action="selectProfNode"]'), 3000);
  ok(!sheet.element.querySelector('[data-action*="pdf" i], [data-action*="exportPdf" i]'), "5.3 На листе персонажа строго отсутствует экспорт в PDF");

  const a2Btn = sheet.element.querySelector('[data-action="selectProfNode"][data-branch="0"][data-index="1"]');
  ok(Boolean(a2Btn), "5.4 Узел A2 интерактивного древа кликабелен");
  a2Btn?.click();
  await until(() => sheet.element?.querySelector(".pf-planner"), 3000);
  ok(Boolean(sheet.element.querySelector(".pf-planner")), "5.5 Панель Планировщика О.У. (.pf-planner) раскрылась по клику на узел");
  ok(sheet.element.querySelectorAll(".in-plan").length >= 2, "5.6 Подсветка цепочки пререквизитов (.in-plan) активна");
  await sheet.close();

  // Атомарное выполнение плана (skipConfirm: true) и полный откат Undo `item.profBatch`
  const done = await ADV.improveProfessionPlan(treeHero, { kind: "ability", branch: 0, index: 1 }, 2, { skipConfirm: true });
  ok(Boolean(done), "5.7 improveProfessionPlan атомарно прокачал цепочку");
  const pAfter = treeHero.system.profession;
  ok(pAfter.system.definingSkill.value === 5
    && pAfter.system.branches[0].abilities[0].value === 5
    && pAfter.system.branches[0].abilities[1].value === 2
    && treeHero.system.improvementPoints.value === 42,
    `5.8 После коммита: def=${pAfter.system.definingSkill.value}, A1=${pAfter.system.branches[0].abilities[0].value}, A2=${pAfter.system.branches[0].abilities[1].value}, IP=${treeHero.system.improvementPoints.value}`);

  // Полный откат 1 кликом (undoLastIpSpend → item.profBatch)
  const undone = await ADV.undoLastIpSpend(treeHero, { skipConfirm: true });
  ok(Boolean(undone), "5.9 undoLastIpSpend откатил пакетную трату item.profBatch");
  const pUndo = treeHero.system.profession;
  ok(pUndo.system.definingSkill.value === 3
    && pUndo.system.branches[0].abilities[0].value === 2
    && pUndo.system.branches[0].abilities[1].value === 0
    && treeHero.system.improvementPoints.value === 60,
    `5.10 После Undo: def=${pUndo.system.definingSkill.value}, A1=${pUndo.system.branches[0].abilities[0].value}, A2=${pUndo.system.branches[0].abilities[1].value}, IP=${treeHero.system.improvementPoints.value}`);

  /* ===================== 6. ПАЛИТРА КОМАНД И ЭКРАН ВЕДУЩЕГО ===================== */
  const gmPal = await game.vedmak.palette.query("атмосфера");
  ok(gmPal.some(x => x.id === "tool:atmosphere"), "6.1 В Командной палитре есть «Режиссёр атмосферы»");
  const ritPal = await game.vedmak.palette.query("ритуал");
  ok(ritPal.some(x => x.id === "tool:ritualMaster"), "6.2 В Командной палитре есть «Мастер сложных ритуалов»");
  const medSlash = await game.vedmak.palette.query("/медальон");
  ok(medSlash.some(x => x.id === "slash:medallion" && x.icon === "fa-shield-cat"), "6.3 Слэш-команда /медальон имеет валидную solid-иконку fa-shield-cat");

  /* ===================== 7. РЕАЛЬНОЕ АУДИО, КУЗНИЦА, ИЗОЛЯЦИЯ ЗАГОЛОВКОВ И ХРОНИКИ ===================== */
  // 7.1 Реальные .ogg-записи (15 слоёв эмбиента, 14 пресетов, 6 групп саундборда)
  const SB = await import("/systems/vedmak/module/apps/soundboard.mjs");
  ok(AMB.AMBIENT_LAYERS.length === 15, `7.1 В движке эмбиента ровно 15 слоёв (got ${AMB.AMBIENT_LAYERS.length})`);
  ok(Object.keys(AMB.AMBIENT_PRESETS).length === 14, `7.2 Пресетов атмосферы 14 (got ${Object.keys(AMB.AMBIENT_PRESETS).length})`);
  const [rAmb, rSfx, rArr, rBell] = await Promise.all([
    fetch("/systems/vedmak/assets/sounds/ambient/tavern.ogg"),
    fetch("/systems/vedmak/assets/sounds/war-horn-1.ogg"),
    fetch("/systems/vedmak/assets/sounds/arrival-1.ogg"),
    fetch("/systems/vedmak/assets/sounds/chapter-bell-1.ogg")
  ]);
  ok(rAmb.ok && rSfx.ok && rArr.ok && rBell.ok && Boolean(ATMO.CHAPTER_SOUNDS.arrival && ATMO.CHAPTER_SOUNDS["chapter-omen"] && ATMO.CHAPTER_SOUNDS["chapter-cello"]),
    `7.3 Реальные .ogg файлы и звуки заставок глав/локаций доступны (${rAmb.status}, ${rSfx.status}, ${rArr.status}, ${rBell.status})`);
  const sbApp = SB.SoundboardApp.open();
  openedApps.push(sbApp);
  await until(() => sbApp?.element?.querySelectorAll(".vd-sb-group")?.length >= 6, 4000);
  const sbPads = sbApp.element?.querySelectorAll(".vd-sb-pad")?.length ?? 0;
  ok(sbPads >= 60, `7.4 Саундборд содержит 6 групп и ≥60 реальных звуков (${sbPads})`);
  await sbApp.close();

  // 7.2 Универсальная Кузница НИП (22 архетипа в 4+1 группах + мирный режим + кнопки)
  const NF = await import("/systems/vedmak/module/apps/npc-forge.mjs");
  ok(Object.keys(NF.FORGE_ARCHETYPES).length >= 22 && NF.FORGE_ARCHETYPE_GROUPS.length === 5,
    `7.5 Кузница НИП содержит ≥22 архетипа и 5 фильтр-вкладок (${Object.keys(NF.FORGE_ARCHETYPES).length})`);
  const nfApp = NF.NpcForgeApp.open();
  openedApps.push(nfApp);
  await until(() => nfApp?.element?.querySelector('[data-action="selectArchetype"][data-archetype="commoner"]'), 4000);
  nfApp.element.querySelector('[data-action="selectArchetype"][data-archetype="commoner"]')?.click();
  await until(() => nfApp.opts?.archetype === "commoner", 2000);
  ok(nfApp.opts?.archetype === "commoner", "7.6 Быстрый выбор архетипа «Простолюдин» (commoner) работает");
  await nfApp.close();

  // 7.3 Изоляция заголовка главы между Хрониками в Режиссёре атмосферы
  const atmoIso = await ATMO.openAtmosphereDirector();
  openedApps.push(atmoIso);
  await until(() => atmoIso?.element?.querySelector('[data-action="selectGroup"]'), 4000);
  atmoIso.element.querySelector('[data-action="switchTab"][data-tab="chapter"]')?.click();
  await until(() => atmoIso?.element?.querySelector('input[name="chTitle"]'), 3000);
  const stLive = ATMO.readAtmosphereStore();
  const gIds = (stLive.groups ?? []).map(g => g.id);
  ok(gIds.length >= 2, `7.7 В атмосфере доступно ≥2 Хроник (${gIds.length})`);
  if (gIds.length >= 2) {
    const [g1, g2] = gIds;
    atmoIso.element.querySelector(`[data-action="selectGroup"][data-group-id="${g1}"]`)?.click();
    await until(() => ATMO.readAtmosphereStore().selectedGroupId === g1, 3000);
    await wait(120);
    const t1 = atmoIso.element.querySelector('input[name="chTitle"]');
    t1.value = "Кровь Новиграда";
    t1.dispatchEvent(new Event("input", { bubbles: true }));
    atmoIso.element.querySelector(`[data-action="selectGroup"][data-group-id="${g2}"]`)?.click();
    await until(() => ATMO.readAtmosphereStore().selectedGroupId === g2, 3000);
    await wait(150);
    const valG2Before = atmoIso.element.querySelector('input[name="chTitle"]')?.value ?? "";
    ok(valG2Before !== "Кровь Новиграда", `7.8 Заголовок Хроники 1 не протекает в Хронику 2 (got "${valG2Before}")`);
    const t2 = atmoIso.element.querySelector('input[name="chTitle"]');
    t2.value = "Тайны Туссента";
    t2.dispatchEvent(new Event("input", { bubbles: true }));
    atmoIso.element.querySelector(`[data-action="selectGroup"][data-group-id="${g1}"]`)?.click();
    await until(() => ATMO.readAtmosphereStore().selectedGroupId === g1, 3000);
    await wait(150);
    const valG1Back = atmoIso.element.querySelector('input[name="chTitle"]')?.value ?? "";
    ok(valG1Back === "Кровь Новиграда", `7.9 При возврате на Хронику 1 её заголовок сохранён ("${valG1Back}")`);
    const t1Clear = atmoIso.element.querySelector('input[name="chTitle"]');
    t1Clear.value = "";
    t1Clear.dispatchEvent(new Event("input", { bubbles: true }));
    atmoIso.element.querySelector(`[data-action="selectGroup"][data-group-id="${g2}"]`)?.click();
    await until(() => ATMO.readAtmosphereStore().selectedGroupId === g2, 3000);
    await wait(150);
    const valG2AfterClear = atmoIso.element.querySelector('input[name="chTitle"]')?.value ?? "";
    ok(valG2AfterClear === "Тайны Туссента", `7.10 Стирание заголовка в Хронике 1 не стирает Хронику 2 ("${valG2AfterClear}")`);
  }
  await atmoIso.close();

  // 7.4 Разделение на Хроники в Штабе кампании и Журнале ведьмака
  const HUB = await import("/systems/vedmak/module/apps/campaign-hub.mjs");
  const PJ = await import("/systems/vedmak/module/apps/party-journal.mjs");
  const hubState = HUB.readCampaignHub();
  const cIds = ATMO.listChronicles().filter(c => !c.isAll).map(c => c.id);
  if (cIds.length >= 2) {
    HUB.hubSlice(hubState, cIds[0]).session.title = "Ветка Альфа";
    HUB.hubSlice(hubState, cIds[1]).session.title = "Ветка Бета";
    await HUB.saveCampaignHub(hubState);
    await HUB.appendSessionLog("Событие только для Хроники 1", { isPublic: true, force: true, chronicleId: cIds[0] });
    await HUB.appendSessionLog("Событие только для Хроники 2", { isPublic: true, force: true, chronicleId: cIds[1] });
    const hubCheck = HUB.readCampaignHub();
    ok(HUB.hubSlice(hubCheck, cIds[0]).session.title === "Ветка Альфа"
      && HUB.hubSlice(hubCheck, cIds[1]).session.title === "Ветка Бета",
      "7.11 Штаб кампании хранит изолированные сессии и летописи по Хроникам");

    const hubApp = HUB.CampaignHubApp.open({ tab: "session", chronicleId: cIds[0] });
    openedApps.push(hubApp);
    await until(() => hubApp?.element?.querySelector('[data-action="setChronicle"]'), 4000);
    ok(hubApp.element.querySelector('input[name="sesTitle"]')?.value === "Ветка Альфа",
      "7.12 Штаб кампании отображает заголовок выбранной Хроники");
    hubApp.element.querySelector(`[data-action="setChronicle"][data-chronicle="${cIds[1]}"]`)?.click();
    await wait(200);
    ok(hubApp.element.querySelector('input[name="sesTitle"]')?.value === "Ветка Бета",
      "7.13 Переключение Хроники в Штабе мгновенно обновляет форму сессии без утечек");
    await hubApp.close();

    const pjApp = await PJ.openPartyJournal({ tab: "chronicle", chronicleId: cIds[0] });
    openedApps.push(pjApp);
    await until(() => pjApp?.element?.querySelector('[data-action="setChronicle"]'), 4000);
    const pjTextC1 = pjApp.element.textContent || "";
    ok(pjTextC1.includes("Событие только для Хроники 1") && !pjTextC1.includes("Событие только для Хроники 2"),
      "7.14 Журнал ведьмака при фильтре Хроники 1 показывает её летопись и скрывает Хронику 2");
    await pjApp.close();
  }

} finally {
  for (const app of openedApps) {
    try { if (app?.rendered) await app.close({ animate: false }); } catch {}
  }
  document.getElementById("vd-title-card")?.remove();
  document.getElementById("vd-medallion-omen")?.remove();
  try {
    const AMB = await import("/systems/vedmak/module/fx/ambient-engine.mjs");
    AMB.ambientEngine.stop();
  } catch {}
  try { await game.settings.set("vedmak", "partyTransport", prevTransport); } catch {}
  try { await game.settings.set("vedmak", "atmosphereDirector", prevAtmo); } catch {}
  try { await game.settings.set("vedmak", "campaignHub", prevHub); } catch {}
  for (const a of createdActors) {
    try { if (a?.id && game.actors.has(a.id)) await a.delete(); } catch {}
  }
}
