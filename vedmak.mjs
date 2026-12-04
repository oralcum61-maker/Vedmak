// «Ведьмак: НРИ» — система для Foundry VTT v14.

import * as STATS_CFG from "./module/config/stats.mjs";
import * as SKILLS_CFG from "./module/config/skills.mjs";
import * as ITEMS_CFG from "./module/config/items.mjs";
import * as COMBAT_CFG from "./module/config/combat.mjs";
import * as MAGIC_CFG from "./module/config/magic.mjs";
import * as CHARACTER_CFG from "./module/config/character.mjs";
import * as CRAFTING_CFG from "./module/config/crafting.mjs";
import * as crafting from "./module/crafting/craft.mjs";
import * as alchemy from "./module/crafting/alchemy.mjs";
import * as enhancements from "./module/crafting/enhancements.mjs";
import { MONSTER_CLASSES, THREAT_COMPLEXITY, THREAT_DIFFICULTY } from "./module/data/actor/monster.mjs";
import { defaultLootImg, isDefaultLootImg } from "./module/data/actor/loot.mjs";
import { ACTOR_MODELS, ITEM_MODELS } from "./module/data/_module.mjs";
import { VedmakActor } from "./module/documents/actor.mjs";
import { VedmakItem } from "./module/documents/item.mjs";
import { CharacterSheet } from "./module/sheets/character-sheet.mjs";
import { MonsterSheet } from "./module/sheets/monster-sheet.mjs";
import { LootSheet } from "./module/sheets/loot-sheet.mjs";
import { SettlementSheet } from "./module/sheets/settlement-sheet.mjs";
import { UnitSheet } from "./module/sheets/unit-sheet.mjs";
import { BuildingSheet } from "./module/sheets/building-sheet.mjs";
import { registerBuildingHooks } from "./module/settlement/buildings.mjs";
import { registerResourceHooks } from "./module/settlement/resources.mjs";
import { ResourceLibrary } from "./module/apps/resource-library.mjs";
import { RulerCouncil, registerCouncilUi } from "./module/apps/ruler-council.mjs";
import * as worldCheck from "./module/apps/world-check.mjs";
import { registerRealmMap, drawRealmMap } from "./module/fx/realm-map.mjs";
import * as gmScreen from "./module/apps/gm-screen.mjs";
import { CompendiumBrowser, openCompendiumBrowser } from "./module/apps/compendium-browser.mjs";
import { EncounterBuilder, openEncounterBuilder, evaluateEncounter, spawnEncounter } from "./module/apps/encounter-builder.mjs";
import * as packEdits from "./module/apps/pack-edits.mjs";
import { registerSettlementGMHandlers } from "./module/settlement/settlement.mjs";
import { BattleApp, registerMapBattle } from "./module/apps/battle-app.mjs";
import * as ARMY from "./module/army/army.mjs";
import * as settlement from "./module/settlement/settlement.mjs";
import * as settlementEvents from "./module/settlement/events.mjs";
import * as settlementTemplates from "./module/settlement/templates.mjs";
import { registerRealmFx } from "./module/fx/realm-fx.mjs";
import { VedmakItemSheet } from "./module/sheets/item-sheet.mjs";
import { VedmakEffectConfig } from "./module/sheets/effect-sheet.mjs";
import { registerHelpers, preloadTemplates } from "./module/helpers.mjs";
import { performCheck, rollD10 } from "./module/dice/check.mjs";
import { SYSTEM_ID, forgetSetting } from "./module/util.mjs";
import { registerStatusEffects } from "./module/combat/statuses.mjs";
import { registerMonsterTraitHooks } from "./module/combat/monster-traits.mjs";
import { registerSchoolPerkHooks } from "./module/combat/school-perk-actions.mjs";
import { registerImmortality } from "./module/combat/immortality.mjs";
import { VedmakCombat } from "./module/combat/combat.mjs";
import { registerChatListeners } from "./module/combat/chat.mjs";
import { registerCombatAutomation } from "./module/combat/auto.mjs";
import { registerTacticsHandlers } from "./module/combat/tactics.mjs";
import { registerZoneHooks } from "./module/combat/zones.mjs";
import { registerAlchemyHooks } from "./module/crafting/alchemy-triggers.mjs";
import { registerBuffHooks } from "./module/magic/buffs.mjs";
import { registerRaceHooks } from "./module/character/race.mjs";
import { registerTrueFormHooks } from "./module/character/true-form.mjs";
import { registerBearFormHooks } from "./module/character/bear-form.mjs";
import { registerDragonFormHooks } from "./module/character/dragon-form.mjs";
import { initSocket } from "./module/combat/common.mjs";
import { attack } from "./module/combat/attack.mjs";
import { computeDamage, applyDamageToActor } from "./module/combat/damage.mjs";
import { rollStunSave, rollDeathSave } from "./module/combat/saves.mjs";
import { manualDamage, restTurn, restDays } from "./module/combat/manual.mjs";
import { controlCheck } from "./module/combat/mounted.mjs";
import { applyFumble } from "./module/combat/fumbles.mjs";
import { registerWallCover, wallCover } from "./module/combat/cover.mjs";
import { castSpell } from "./module/magic/cast.mjs";
import "./module/magic/effects.mjs";
import { CharacterWizard } from "./module/character/wizard.mjs";
import * as advancement from "./module/character/advancement.mjs";
import { CombatHud } from "./module/apps/combat-hud.mjs";
import { SceneNexus } from "./module/apps/scene-nexus.mjs";
import * as calendar from "./module/calendar/calendar.mjs";
import { registerWeatherEffects, registerSceneSync, syncAll as syncCalendarScenes } from "./module/calendar/scene-sync.mjs";
import { CalendarApp } from "./module/apps/calendar-app.mjs";
import { CalendarClock } from "./module/apps/calendar-clock.mjs";
import { VedmakPause } from "./module/apps/pause.mjs";
import { registerTokenFlip, flipToken } from "./module/apps/token-flip.mjs";
import { registerFxSettings, registerFx } from "./module/fx/fx.mjs";
import { playSound, SOUNDS } from "./module/fx/sounds.mjs";
import { smoothSet, smoothToggleClass } from "./module/fx/smooth.mjs";
import { registerMigrationSettings, runMigrations } from "./module/migrations.mjs";
import { CurrencyConfig } from "./module/apps/currency-config.mjs";
import { SchoolConfig } from "./module/apps/school-config.mjs";
import { CleanupApp } from "./module/apps/cleanup.mjs";
import { profileSheet } from "./module/apps/perf.mjs";
import { startWarmup } from "./module/apps/warmup.mjs";
import { healGlyphOnUpdate } from "./module/crafting/glyphs.mjs";
import { DEFAULT_MONEY_SETTING } from "./module/config/money.mjs";
import { InvestigationApp, registerInvestigationUi } from "./module/apps/investigation-app.mjs";
import { TavernApp, registerTavernUi } from "./module/apps/tavern-app.mjs";
import { registerSharedView, registerSharedViews } from "./module/apps/shared-view.mjs";
import { registerImplantHooks, implantDialog } from "./module/crafting/implant.mjs";
import { touchDimeritium, endDimeritium } from "./module/magic/dimeritium.mjs";
import { registerZoneEffectHooks } from "./module/magic/zone-effects.mjs";
import { registerVisionSpeedups, setVisionSpeedups } from "./module/fx/vision-speed.mjs";
import * as investigation from "./module/investigation/investigation.mjs";
import * as continentBridge from "./module/map/continent-bridge.mjs";
import * as contracts from "./module/campaign/contracts.mjs";
import { ContractBoardApp } from "./module/apps/contract-board.mjs";
import * as shop from "./module/character/shop.mjs";
import * as chaos from "./module/magic/tome-of-chaos.mjs";
import * as TOME_CFG from "./module/config/tome-of-chaos.mjs";

Hooks.once("init", () => {
  // Пауза — медитация ведьмака (module/apps/pause.mjs)
  CONFIG.ui.pause = VedmakPause;
  console.log(`${SYSTEM_ID} | Инициализация системы «Ведьмак: НРИ»`);

  CONFIG.VEDMAK = {
    ...STATS_CFG,
    ...SKILLS_CFG,
    ...ITEMS_CFG,
    ...COMBAT_CFG,
    ...MAGIC_CFG,
    ...CHARACTER_CFG,
    ...CRAFTING_CFG,
    ...TOME_CFG,
    MONSTER_CLASSES, THREAT_COMPLEXITY, THREAT_DIFFICULTY
  };

  // Документы и модели данных
  CONFIG.Actor.documentClass = VedmakActor;
  CONFIG.Item.documentClass = VedmakItem;
  Object.assign(CONFIG.Actor.dataModels, ACTOR_MODELS);
  Object.assign(CONFIG.Item.dataModels, ITEM_MODELS);

  CONFIG.Actor.trackableAttributes = {
    character: { bar: ["hp", "sta"], value: ["luck.value", "toxicity.value", "adrenaline.value"] },
    monster: { bar: ["hp", "sta"], value: ["armor"] }
  };

  // Бой: инициатива Реакция + d10 (стр. 151), статусы, начало хода
  CONFIG.Combat.initiative = { formula: "1d10 + @stats.ref.effective", decimals: 2 };
  CONFIG.Combat.documentClass = VedmakCombat;
  // Корник: «раунд длится 3 секунды». По этому числу Foundry двигает время мира в бою и переводит раунды во время
  CONFIG.time.roundTime = 3;
  // Календарь Континента (PLAN 4.266): время мира, погода, праздники, тьма на сценах
  calendar.configureCalendar();
  calendar.registerCalendarSettings();
  calendar.registerCalendarHooks();
  registerWeatherEffects();
  registerSceneSync();
  CalendarClock.registerHooks();
  CalendarApp.registerHooks();
  registerStatusEffects();
  registerMonsterTraitHooks();
  registerSchoolPerkHooks();
  registerImmortality();
  registerTacticsHandlers();

  game.settings.register(SYSTEM_ID, "booksMonsters", {
    name: "Чудовища из книг",
    hint: "Серебро действует только на проклятых, духов стихий, трупоедов, реликтов, духов и вампиров; метеоритная сталь — на зверей, гибридов, драконидов, инсектоидов и огров.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => game.actors.forEach(a => a.prepareData())
  });
  game.settings.register(SYSTEM_ID, "region", {
    name: "Текущая территория",
    hint: "Где сейчас находятся персонажи — от этого зависит социальный статус рас, ведьмаков и магов. У персонажа можно указать свою территорию.",
    scope: "world", config: true, type: String, default: "north",
    choices: Object.fromEntries(Object.entries(CHARACTER_CFG.REGIONS).map(([k, v]) => [k, v.label])),
    onChange: () => game.actors.forEach(a => { a.prepareData(); if (a.sheet?.rendered) a.sheet.render(); })
  });
  game.settings.register(SYSTEM_ID, "mapAutoRegion", {
    name: "Карта Континента: автосмена территории",
    hint: "Когда фишка отряда переходит границу государства в модуле vedmak-map, «Текущая территория» социального статуса обновляется автоматически.",
    scope: "world", config: true, type: Boolean, default: true
  });
  // НИП могут брать дополнительное действие атаки, как персонаж: 3 Вын, −3 (стр. 151; по желанию ведущего, PLAN 4.264)
  game.settings.register(SYSTEM_ID, "monsterExtraAction", {
    name: "НИП: дополнительное действие атаки",
    hint: "Чудовища и НИП могут, как персонажи, атаковать дополнительным действием: 3 Вын и −3 к атаке. По книге у них вместо этого Скорость атаки оружия — включайте по желанию.",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "combatHud", {
    name: "Боевой худ",
    hint: "Пульт внизу экрана: показатели, оружие, защиты, магия, алхимия, действия и состояния того, кем вы играете.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => CombatHud.refresh()
  });
  game.settings.register(SYSTEM_ID, "hudOutOfCombat", {
    name: "Худ вне боя",
    hint: "Показывать худ и вне боя, когда выделен ваш токен: зелья, знаки, навыки и состояния под рукой.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => CombatHud.refresh()
  });
  game.settings.register(SYSTEM_ID, "sceneNexus", {
    name: "Нексус вместо навигации сцен",
    hint: "Слева сверху — бирка «где вы и где игроки» и доска всех мест по папкам с миниатюрами. Выключите, чтобы вернуть полосу сцен Foundry.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => SceneNexus.refresh()
  });
  game.settings.register(SYSTEM_ID, "sceneNexusOpen", { scope: "client", config: false, type: Boolean, default: false, onChange: () => SceneNexus.refresh() });
  game.settings.register(SYSTEM_ID, "sceneNexusFolded", { scope: "client", config: false, type: Array, default: [] });
  game.settings.register(SYSTEM_ID, "combatHudCollapsed", {
    scope: "client", config: false, type: Boolean, default: false
  });
  // Курсоры системы (assets/cursors): в окнах — правилами styles/vedmak.css, на сцене — стилями указателя холста
  game.settings.register(SYSTEM_ID, "themedCursor", {
    name: "Курсоры системы",
    hint: "Свои курсоры на все случаи: стальной клинок, кромка киновари над тем, что нажимается, латная перчатка для перетаскивания, прицел, песочные часы, курсоры размеров. Выключите, чтобы вернуть обычные.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: value => applyCursor(!!value)
  });
  applyCursor(!!game.settings.get(SYSTEM_ID, "themedCursor"));
  // Облегчённая графика: без фактур кожи, стали и зерна — для слабой видеокарты, которую делит холст сцены
  game.settings.register(SYSTEM_ID, "lightGraphics", {
    name: "Облегчённая графика",
    hint: "Убирает фактуры кожи, стали и бумаги из окон, листов и чата: остаются цвета, объём и раскладка. Включите, если интерфейс подтормаживает.",
    scope: "client", config: true, type: Boolean, default: false,
    onChange: value => document.body.classList.toggle("vd-lite", !!value)
  });
  document.body.classList.toggle("vd-lite", !!game.settings.get(SYSTEM_ID, "lightGraphics"));
  // Масштаб листа персонажа (PLAN 4.214): лист свёрстан в пикселях — уменьшается целиком, окно — вместе с ним
  const applySheetScale = v => document.body.style.setProperty("--vd-char-scale", String(Number(v) || 1));
  game.settings.register(SYSTEM_ID, "characterSheetScale", {
    name: "Масштаб листа персонажа",
    hint: "Насколько крупно рисуется лист персонажа: 100% — как было, меньше — мельче и окно, и всё внутри. У каждого игрока свой. Открытый лист — переоткройте.",
    scope: "client", config: true, type: Number, default: 1, range: { min: 0.7, max: 1.15, step: 0.05 },
    onChange: v => {
      applySheetScale(v);
      for (const app of foundry.applications.instances.values()) if (app.actor?.type === "character" && app.rendered) app.setPosition(app.scaledPosition?.());
    }
  });
  applySheetScale(game.settings.get(SYSTEM_ID, "characterSheetScale"));
  // Какие компендиумы уже разложены по папкам: новые паки системы раскладываются при следующем запуске
  game.settings.register(SYSTEM_ID, "packFoldersDone", {
    scope: "world", config: false, type: String, default: ""
  });
  game.settings.register(SYSTEM_ID, "adrenaline", {
    name: "Адреналин",
    hint: "Каждый нанесённый крит даёт кость d6 (не больше Тел). Кость: +1d6 урона, −10 Вын. Сгорает в конце боя.",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "groupInitiative", {
    name: "Групповая инициатива",
    hint: "НИП одного вида без игрока-владельца (один источник в бестиарии или одно имя актора) бросают инициативу одним броском и ходят подряд. Ускоряет бой с толпой утопцев или бандитов.",
    scope: "world", config: true, type: Boolean, default: false
  });
  // Автоматизация боя (module/combat/auto.mjs): по умолчанию выключена — всё по кнопкам, включается по шагу
  game.settings.register(SYSTEM_ID, "autoDefense", {
    name: "Бой: защита НИП сама",
    hint: "Цели без игрока-владельца защищаются сразу лучшим способом: уклонение, блок, парирование или Сопротивление магии — что выше. Игроки выбирают защиту сами.",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "autoDamage", {
    name: "Бой: урон сразу после попадания",
    hint: "Урон бросается без окна: часть тела — из прицеливания или d10, первый тип урона оружия. Укрытие, адреналин и правка урона — если выключить и бросать кнопкой «Урон».",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "autoApply", {
    name: "Бой: применять урон и эффекты сразу",
    hint: "Ведущий применяет урон, эффекты заклинаний и статусы приёмов без кнопки «Применить». Нужен ведущий в игре.",
    scope: "world", config: true, type: Boolean, default: false
  });
  // Деньги (module/config/money.mjs): курсы и вес монет правит ведущий в меню «Валюты и обмен»
  const refreshActors = () => game.actors.forEach(a => { a.prepareData(); if (a.sheet?.rendered) a.sheet.render(); });
  game.settings.register(SYSTEM_ID, "currencies", {
    scope: "world", config: false, type: Object, default: DEFAULT_MONEY_SETTING, onChange: refreshActors
  });
  // Свои ведьмачьи школы (module/apps/school-config.mjs): школы корника встроены, здесь — из дополнений и домашние
  game.settings.register(SYSTEM_ID, "witcherSchools", {
    scope: "world", config: false, type: Object, default: { list: [] }, onChange: refreshActors
  });
  game.settings.registerMenu(SYSTEM_ID, "witcherSchoolsMenu", {
    name: "Ведьмачьи школы",
    label: "Свои школы",
    hint: "Школы из дополнений (например, «Книги Весемира») или домашние: описание, Энергия, скованность движений, виды атаки без штрафа, поправки к параметрам и навыкам.",
    icon: "fa-solid fa-shield-cat",
    type: SchoolConfig,
    restricted: true
  });
  game.settings.registerMenu(SYSTEM_ID, "currencyMenu", {
    name: "Валюты и обмен",
    label: "Курсы и вес монет",
    hint: "Названия валют, курс к кроне, вес монеты и комиссия менялы. Цены в книгах — в кронах.",
    icon: "fa-solid fa-coins",
    type: CurrencyConfig,
    restricted: true
  });
  // Зависшие эффекты и флаги от прежних версий или прерванных сценариев (module/apps/cleanup.mjs)
  game.settings.registerMenu(SYSTEM_ID, "cleanupMenu", {
    name: "Чистка зависших эффектов",
    label: "Найти и снять",
    hint: "Бессрочные регенерации, поддержание заклинаний без заклинателя, вышедшие сроки и раунды вне боя, «Решимость» дуэли — по всем акторам и токенам. Снимается только отмеченное.",
    icon: "fa-solid fa-broom",
    type: CleanupApp,
    restricted: true
  });
  game.settings.register(SYSTEM_ID, "coinWeight", {
    name: "Вес монет",
    hint: "Монеты в кошельке входят в нагрузку: вес одной монеты задаётся в «Валюты и обмен» (по умолчанию 5 г — 200 монет весят килограмм). Домашнее правило: в корнике монеты ничего не весят.",
    scope: "world", config: true, type: Boolean, default: true, onChange: refreshActors
  });
  game.settings.register(SYSTEM_ID, "ammo", {
    name: "Бой: расход боеприпасов",
    hint: "Выстрел из лука или арбалета тратит один боеприпас из снаряжения персонажа: надетый, иначе стандартный, иначе любой. Без боеприпасов выстрелить нельзя. У чудовищ не считается.",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "zones", {
    name: "Зоны заклинаний и бомб на сцене",
    hint: "Конусы и круги ставятся мышью (колесо — поворот, правый клик — отмена), цели — все, кто в зоне. Мгновенная зона исчезает к следующему ходу заклинателя, на N раундов — через N раундов, активная — с концом поддержания.",
    scope: "world", config: true, type: Boolean, default: true
  });
  // Расследование («Журнал ведьмака», стр. 145–151): тайны в настройке мира, окно — кнопкой во вкладке журналов
  game.settings.register(SYSTEM_ID, "investigation", {
    name: "Расследование",
    hint: "Правило «Журнала ведьмака»: тайны со Сложностью, улики с Запутанностью, Фокус персонажей, помехи. Окно «Расследования» — кнопкой во вкладке журналов и в «Дневнике» персонажа.",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: () => { ui.journal?.render(); game.actors.forEach(a => a.sheet?.rendered && a.sheet.render()); }
  });
  game.settings.register(SYSTEM_ID, "mysteries", {
    scope: "world", config: false, type: Object, default: { list: [] }, onChange: () => InvestigationApp.refresh()
  });
  game.settings.register(SYSTEM_ID, "settlementEvents", {
    name: "Поселения: события месяца",
    hint: "Шанс события в конце месяца, %: ярмарка, мор, разбойники, пожар… Правитель решает на листе поселения до следующего хода. 0 — событий нет.",
    scope: "world", config: true, type: Number, default: 40, range: { min: 0, max: 100, step: 5 }
  });
  settlementTemplates.registerTemplateSetting();
  game.settings.register(SYSTEM_ID, "settlementWeekPreview", {
    name: "Поселения: предпросмотр недели",
    hint: "Перед «Неделя прошла» — окно: что изменится на складе и в казне, чего не хватит, что достроится, что будет в конце месяца (по средним броскам).",
    scope: "client", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "settlementNeedsApproval", {
    name: "Поселения: одобрение от нужд",
    hint: "Если за месяц хоть раз не хватило еды или топлива, в конце месяца одобрение падает на 1. Выключено — как в журнале мира: одобрение от нужд сдвигает ведущий.",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "verbalDuel", {
    name: "Словесная дуэль",
    hint: "Подвкладка «Социальный бой» у персонажей и чудовищ: Решительность и действия словесной дуэли. Выключено — во вкладке «Бой» только обычный бой.",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: () => game.actors.forEach(a => a.sheet?.rendered && a.sheet.render())
  });
  game.settings.register(SYSTEM_ID, "contracts", {
    scope: "world", config: false, type: Object, default: { list: [] },
    onChange: () => ContractBoardApp.refresh()
  });
  game.settings.register(SYSTEM_ID, "factions", {
    scope: "world", config: false, type: Object, default: { seeded: false, list: [] },
    onChange: () => {
      ContractBoardApp.refresh();
      // Перерисовать открытые лавки: при изменении репутации фракции меняются цены и выкуп
      game.actors.forEach(a => a.type === "loot" && a.sheet?.rendered && a.sheet.render());
    }
  });
  // Запомненные значения настроек мира (worldSetting) забываются раньше своих onChange: те пересчитывают актёров,
  // а хук updateSetting, который тоже сбрасывает запомненное, приходит уже после них
  for (const [id, cfg] of game.settings.settings) {
    if (cfg.namespace !== SYSTEM_ID || cfg.scope !== "world") continue;
    const onChange = cfg.onChange;
    cfg.onChange = (...args) => { forgetSetting(id.slice(SYSTEM_ID.length + 1)); return onChange?.(...args); };
  }

  // Листы
  const DSC = foundry.applications.apps.DocumentSheetConfig;
  DSC.registerSheet(Actor, SYSTEM_ID, CharacterSheet, {
    types: ["character"], makeDefault: true, label: "VEDMAK.SheetCharacter"
  });
  DSC.registerSheet(Actor, SYSTEM_ID, MonsterSheet, {
    types: ["monster"], makeDefault: true, label: "VEDMAK.SheetMonster"
  });
  DSC.registerSheet(Actor, SYSTEM_ID, LootSheet, {
    types: ["loot"], makeDefault: true, label: "VEDMAK.SheetLoot"
  });
  DSC.registerSheet(Actor, SYSTEM_ID, SettlementSheet, {
    types: ["settlement"], makeDefault: true, label: "VEDMAK.SheetSettlement"
  });
  DSC.registerSheet(Actor, SYSTEM_ID, UnitSheet, {
    types: ["unit"], makeDefault: true, label: "VEDMAK.SheetUnit"
  });
  DSC.registerSheet(Actor, SYSTEM_ID, BuildingSheet, {
    types: ["building"], makeDefault: true, label: "VEDMAK.SheetBuilding"
  });
  DSC.registerSheet(Item, SYSTEM_ID, VedmakItemSheet, {
    makeDefault: true, label: "VEDMAK.SheetItem"
  });
  DSC.registerSheet(ActiveEffect, SYSTEM_ID, VedmakEffectConfig, {
    makeDefault: true, label: "VEDMAK.SheetEffect"
  });

  registerHelpers();
  preloadTemplates();
  registerChatListeners();
  registerCombatAutomation();
  registerZoneHooks();
  registerZoneEffectHooks();
  registerVisionSpeedups();
  registerBuildingHooks();
  registerResourceHooks();
  registerCouncilUi();
  worldCheck.registerWorldCheck();
  registerRealmMap();
  gmScreen.registerGmScreen();
  Hooks.on("renderCompendiumDirectory", (app, html) => {
    const header = (html instanceof HTMLElement ? html : html?.[0])?.querySelector(".directory-header .header-actions");
    if (!header || header.querySelector(".vd-open-browser")) return;
    const btn = Object.assign(document.createElement("button"), {
      type: "button", className: "vd-open-browser",
      innerHTML: '<i class="fa-solid fa-book-open"></i> Каталог'
    });
    btn.addEventListener("click", () => openCompendiumBrowser());
    header.append(btn);
  });
  packEdits.registerPackEdits();
  registerSettlementGMHandlers();
  registerRealmFx();
  settlementEvents.registerEventHooks();
  ARMY.registerUnitHooks();
  ARMY.registerMapSiege();
  registerMapBattle();
  registerAlchemyHooks();
  registerBuffHooks();
  registerRaceHooks();
  registerTrueFormHooks();
  registerBearFormHooks();
  registerDragonFormHooks();
  CombatHud.registerHooks();
  SceneNexus.registerHooks();
  registerTokenFlip();
  registerFxSettings();
  registerFx();
  registerMigrationSettings();
  registerInvestigationUi();
  registerTavernUi();
  registerSharedViews();
  registerSharedView("battle", BattleApp);
  registerSharedView("tavern", TavernApp);
  registerWallCover();
  registerImplantHooks();
  continentBridge.registerContinentBridge();
  shop.registerShopHooks();
  chaos.registerChaosHandlers();

  // API для макросов
  game.vedmak = {
    flipToken,
    performCheck, rollD10, attack, computeDamage, applyDamageToActor, rollStunSave, rollDeathSave,
    manualDamage, restTurn, restDays, controlCheck, castSpell, applyFumble, wallCover,
    advancement, crafting, alchemy, enhancements, implant: implantDialog,
    dimeritium: { touch: touchDimeritium, end: endDimeritium },
    openWizard: actor => new CharacterWizard({ actor }).render(true),
    profileSheet,
    hud: CombatHud,
    nexus: SceneNexus,
    setVisionSpeedups,
    settlement: { ...settlement, events: settlementEvents, templates: settlementTemplates },
    resources: ResourceLibrary,
    council: RulerCouncil,
    worldCheck,
    realmMap: drawRealmMap,
    gmScreen: { ...gmScreen, open: () => gmScreen.GmScreen.open() },
    browser: { CompendiumBrowser, open: openCompendiumBrowser },
    encounter: { EncounterBuilder, open: openEncounterBuilder, evaluate: evaluateEncounter, spawn: spawnEncounter },
    packEdits: { ...packEdits, open: () => new packEdits.PackEditsApp().render({ force: true }) },
    army: { ...ARMY, battle: units => BattleApp.open(units), battleAt: (scene, point, opts) => BattleApp.fromScene(scene, point, opts) },
    investigation: { ...investigation, open: () => InvestigationApp.open() },
    tavern: { open: () => TavernApp.open() },
    calendar: { ...calendar, open: () => CalendarApp.open(), syncScenes: syncCalendarScenes },
    continent: continentBridge,
    contracts: { ...contracts, open: opts => ContractBoardApp.open(opts) },
    shop,
    chaos,
    playSound,
    sounds: Object.keys(SOUNDS),
    smooth: { set: smoothSet, toggle: smoothToggleClass },
    config: CONFIG.VEDMAK
  };
});

Hooks.once("ready", () => {
  initSocket();
  sortCompendiaIntoFolders();
  injectMetalDefs();
  runMigrations();
  startWarmup();
});

/**
 * Градиенты кованого металла для значков листа (части брони, инструменты, гнёзда): один раз на страницу,
 * а не в шаблоне вкладки — в скрытой вкладке и при нескольких открытых листах ссылки url(#…) путались.
 */
function injectMetalDefs() {
  if (document.getElementById("vd-metal-ok")) return;
  const stops = c => c.map(([o, color]) => `<stop offset="${o}" stop-color="${color}"/>`).join("");
  const grad = (id, c) => `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">${stops(c)}</linearGradient>`;
  document.body.insertAdjacentHTML("beforeend", `<svg class="vd-defs" width="0" height="0" aria-hidden="true"><defs>${
    grad("vd-metal-ok", [[0, "#f6f2ea"], [.45, "#b3ada2"], [.7, "#74706a"], [1, "#3e3d3a"]])}${
    grad("vd-metal-worn", [[0, "#b9b4aa"], [.45, "#7d7972"], [.7, "#4f4d49"], [1, "#2c2b29"]])}${
    grad("vd-metal-broken", [[0, "#f08a72"], [.45, "#c4452f"], [.7, "#7a2414"], [1, "#3a120a"]])}</defs></svg>`);
}

/* ------------------------------- Курсор ------------------------------- */

/**
 * Курсоры системы (assets/cursors, 32 × 32): переменная → файл, точка клика, системный запасной.
 * Первые восемь — переменные самого Foundry v14 (CONFIG.cursors): ими пользуются правила ядра и холст сцены,
 * «-down» — пока кнопка мыши зажата. Остальные — свои переменные под курсоры, которые ядро задаёт словом
 * (угол окна, «нельзя», ожидание): их подхватывают правила «Курсоры» в styles/vedmak.css и стили холста ниже.
 */
const CURSORS = {
  default: ["default", 2, 2, "default"], "default-down": ["default-down", 2, 2, "default"],
  pointer: ["pointer", 11, 2, "pointer"], "pointer-down": ["pointer-down", 11, 2, "pointer"],
  grab: ["grab", 16, 13, "grab"], "grab-down": ["grabbing", 16, 13, "grabbing"],
  text: ["text", 16, 16, "text"], "text-down": ["text", 16, 16, "text"],
  help: ["help", 2, 2, "help"], "not-allowed": ["not-allowed", 2, 2, "not-allowed"],
  progress: ["progress", 2, 2, "progress"], wait: ["wait", 16, 16, "wait"],
  crosshair: ["crosshair", 16, 16, "crosshair"], move: ["move", 16, 16, "move"], "zoom-in": ["zoom-in", 13, 13, "zoom-in"],
  "ew-resize": ["ew-resize", 16, 16, "ew-resize"], "ns-resize": ["ns-resize", 16, 16, "ns-resize"],
  "nwse-resize": ["nwse-resize", 16, 16, "nwse-resize"], "nesw-resize": ["nesw-resize", 16, 16, "nesw-resize"]
};

/**
 * Курсоры системы: класс на body подменяет переменные курсоров Foundry, а холст сцены берёт курсоры
 * из этих же переменных — так сделано и в ядре для «-down». Прямые картинки в стилях указателя холста
 * не нужны: с ними курсор при нажатии слетал на системный.
 */
function applyCursor(on) {
  document.body.classList.toggle("vedmak-cursor", on);
  // Полный путь, а не относительный из CSS: в стиле холста (PIXI ставит его прямо на элемент) url() в переменной
  // разрешается от адреса страницы, и относительный путь вёл в никуда — над сценой курсор становился системным
  const url = (file, x, y) => `url("${foundry.utils.getRoute(`systems/vedmak/assets/cursors/${file}.svg`)}") ${x} ${y}`;
  for (const [key, [file, x, y, fallback]] of Object.entries(CURSORS)) {
    if (on) document.body.style.setProperty(`--cursor-${key}`, `${url(file, x, y)}, ${fallback}`);
    else document.body.style.removeProperty(`--cursor-${key}`);
  }
  const styles = canvas?.app?.renderer?.events?.cursorStyles;
  if (!styles) return;
  // Ядро само заводит стили холста для своих восьми; режимы, которые холст ставит словом (линейка, сдвиг,
  // «нельзя»), направляем на свои переменные — без них над сценой курсор становился системным
  for (const key of Object.keys(CURSORS)) {
    const mode = key === "grab-down" ? "grabbing" : key;
    if (on) styles[mode] = `var(--cursor-${key})`;
    else if (!(key in CONFIG.cursors)) delete styles[mode];
  }
}
Hooks.on("canvasReady", () => applyCursor(!!game.settings.get(SYSTEM_ID, "themedCursor")));

/**
 * Курсор ожидания: Foundry ставит `cursor: wait | progress` прямо в стиль body — переводим в классы для CSS.
 * Селектор по атрибуту style (`body[style*="cursor: wait"] *`) был дорогим: браузер от любого изменения style
 * (сдвиг окна — left/top) пересчитывал стили всего поддерева.
 */
function watchBusyCursor() {
  const body = document.body;
  let waitStyle = null;
  const sync = () => {
    const cursor = body.style.cursor;
    const waiting = cursor === "wait";
    body.classList.toggle("vd-wait", waiting);
    body.classList.toggle("vd-progress", cursor === "progress");
    // Правило со звёздочкой (`vd-wait *`) вешается в DOM только на короткие моменты ожидания, иначе браузер проверяет его на каждом узле
    if (waiting && !waitStyle) {
      waitStyle = document.createElement("style");
      waitStyle.id = "vd-wait-cursor";
      waitStyle.textContent = "body.vedmak-cursor.vd-wait * { cursor: var(--cursor-wait) !important; }";
      document.head.append(waitStyle);
    } else if (!waiting && waitStyle) {
      waitStyle.remove();
      waitStyle = null;
    }
  };
  new MutationObserver(sync).observe(body, { attributes: true, attributeFilter: ["style"] });
  sync();
}
Hooks.once("ready", watchBusyCursor);

// «Глиф восстановления» на надетой броне (PLAN 4.179) и автопортрет хранилища/лавки при смене вида или профиля
Hooks.on("preUpdateActor", (actor, changes, options) => {
  healGlyphOnUpdate(actor, changes, options);
  if (actor.type === "loot" && changes.img === undefined && isDefaultLootImg(actor.img)) {
    const kindChanged = foundry.utils.hasProperty(changes, "system.kind");
    const profChanged = foundry.utils.hasProperty(changes, "system.shopProfile");
    if (kindChanged || profChanged) {
      const nextKind = kindChanged ? foundry.utils.getProperty(changes, "system.kind") : actor.system.kind;
      const nextProf = profChanged ? foundry.utils.getProperty(changes, "system.shopProfile") : actor.system.shopProfile;
      const nextImg = defaultLootImg(nextKind, nextProf);
      if (nextImg && nextImg !== actor.img) changes.img = nextImg;
    }
  }
});

/**
 * Разложить компендиумы по папкам из манифеста.
 * Foundry делает это только при первом запуске мира, поэтому в уже созданных мирах
 * группы не появлялись бы вовсе.
 */
async function sortCompendiaIntoFolders() {
  if (!game.user.isActiveGM) return;
  const packs = [...game.system.packs].map(p => p.name).sort().join(",");
  if (game.settings.get(SYSTEM_ID, "packFoldersDone") === packs) return;
  const existing = new Set(game.folders.filter(f => f.type === "Compendium").map(f => f.name));

  const build = async (def, parent) => {
    let folder = game.folders.find(f => f.type === "Compendium" && f.name === def.name
      && (f.folder?.id ?? null) === (parent?.id ?? null));
    if (!folder) {
      folder = await Folder.create({
        name: def.name, type: "Compendium", color: def.color?.css ?? def.color,
        sorting: def.sorting ?? "m", folder: parent?.id ?? null
      });
    }
    for (const name of def.packs ?? []) {
      const pack = game.packs.get(`${SYSTEM_ID}.${name}`);
      if (pack && !pack.folder) await pack.configure({ folder: folder.id });
    }
    for (const sub of def.folders ?? []) await build(sub, folder);
  };

  for (const def of game.system.packFolders) await build(def);
  await game.settings.set(SYSTEM_ID, "packFoldersDone", packs);
  if (!existing.size) ui.notifications.info("Компендиумы «Ведьмака» разложены по папкам.");
}

// Адреналин сгорает в конце боя
Hooks.on("deleteCombat", async combat => {
  if (!game.users.activeGM?.isSelf) return;
  const actors = new Set(combat.combatants.map(c => c.actor).filter(a => a?.system.adrenaline?.value));
  await Promise.all([...actors].map(a => a.update({ "system.adrenaline.value": 0 })));
});

/** Иконки по умолчанию для новых предметов. */
const DEFAULT_ICONS = {
  weapon: "icons/weapons/swords/sword-guard-worn-purple.webp",
  armor: "icons/equipment/chest/breastplate-banded-steel.webp",
  gear: "icons/containers/bags/pack-leather-brown.webp",
  spell: "icons/magic/symbols/runes-star-pentagon-orange.webp",
  profession: "icons/skills/trades/academics-study-reading-book.webp",
  race: "icons/environment/people/group.webp",
  critWound: "icons/skills/wounds/injury-body-pain-gray.webp",
  component: "icons/commodities/materials/bowl-powder-teal.webp",
  recipe: "icons/sundries/documents/document-sealed-brown-red.webp",
  alchemical: "icons/consumables/potions/bottle-round-corked-green.webp",
  enhancement: "icons/commodities/gems/gem-rough-cushion-violet.webp",
  building: "icons/environment/settlement/house-construction.webp",
  resource: "icons/consumables/grains/sacks-grain-white.webp"
};

Hooks.on("preCreateItem", (item, data) => {
  if (!data.img || data.img === Item.DEFAULT_ICON) {
    const img = DEFAULT_ICONS[item.type];
    if (img) item.updateSource({ img });
  }
});

Hooks.on("preCreateActor", (actor, data) => {
  // Новое чудовище получает трофейный значок вместо человечка Foundry
  if (actor.type === "monster" && (!data.img || data.img === Actor.DEFAULT_ICON)) {
    actor.updateSource({ img: "systems/vedmak/assets/fan/monsters/mons-wraith.webp" });
  }
  // Хранилище и умная лавка: тематический портрет по виду и профилю торговца вместо человечка Foundry
  if (actor.type === "loot" && (!data.img || data.img === Actor.DEFAULT_ICON)) {
    actor.updateSource({ img: defaultLootImg(data.system?.kind ?? actor.system?.kind, data.system?.shopProfile ?? actor.system?.shopProfile) });
  }
  // Отряд (PLAN 4.187): знамя — по роду войск
  if (actor.type === "unit" && (!data.img || data.img === Actor.DEFAULT_ICON)) {
    actor.updateSource({ img: CONFIG.VEDMAK_UNIT_IMG ?? "icons/skills/melee/weapons-crossed-swords-yellow.webp" });
  }
  // Поселение (PLAN 4.183, 4.185): герб — усадьба; стартовые постройки — актёры, их создаёт хук createActor (4.198)
  if (actor.type === "settlement" && (!data.img || data.img === Actor.DEFAULT_ICON)) {
    actor.updateSource({ img: "icons/environment/settlement/house-manor.webp" });
  }
  // Постройка (PLAN 4.198): значок стройки; жетон связан с актёром
  if (actor.type === "building") {
    if (!data.img || data.img === Actor.DEFAULT_ICON) actor.updateSource({ img: "icons/environment/settlement/house-construction.webp" });
    if (!foundry.utils.hasProperty(data, "prototypeToken.actorLink")) actor.updateSource({ "prototypeToken.actorLink": true });
  }
  // Токен персонажа привязан к актору, дружелюбен и видит — если создатель не задал этого сам:
  // копия, импорт или враждебный НИП-персонаж сохраняют свои настройки токена
  if (actor.type === "character") {
    const has = key => foundry.utils.hasProperty(data, `prototypeToken.${key}`);
    const token = {};
    if (!has("actorLink")) token.actorLink = true;
    if (!has("disposition")) token.disposition = CONST.TOKEN_DISPOSITIONS.FRIENDLY;
    if (!has("sight.enabled")) token.sight = { enabled: true };
    if (Object.keys(token).length) actor.updateSource({ prototypeToken: token });
  }
});
