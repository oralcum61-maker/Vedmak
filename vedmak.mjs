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
import { EstateSheet } from "./module/sheets/estate-sheet.mjs";
import { TomeJournalSheet } from "./module/sheets/tome-sheet.mjs";
import { registerResourceHooks } from "./module/settlement/resources.mjs";
import { ResourceLibrary, RESOURCE_DRAG } from "./module/apps/resource-library.mjs";
import { RESOURCE_CATEGORIES, getResourceLibrary } from "./module/config/resources-core.mjs";
import { RulerCouncil, registerCouncilUi } from "./module/apps/ruler-council.mjs";
import {
  preloadResourcesConfig,
  settlementLazyApi, settlementTemplatesLazyApi, registerSettlementLazy,
  registerRealmMapLazy, drawRealmMapLazy,
  armyLazyApi, registerArmyLazy,
  encounterLazyApi,
  investigationLazyApi, registerInvestigationHandlersLazy,
  continentLazyApi, registerContinentBridgeLazy
} from "./module/apps/lazy-realm.mjs";
import { VedmakItemSheet } from "./module/sheets/item-sheet.mjs";
import { VedmakEffectConfig } from "./module/sheets/effect-sheet.mjs";
import { registerHelpers, preloadTemplates } from "./module/helpers.mjs";
import { performCheck, rollD10 } from "./module/dice/check.mjs";
import { SYSTEM_ID } from "./module/util.mjs";
import { initSocket, canModifyWorldSettings, setWorldSetting, registerLazyGMHandler } from "./module/core/sockets.mjs";
import { registerRelations, openRelationMap } from "./module/relations/relations.mjs";
import { registerLazyChatAction } from "./module/core/chat-actions.mjs";
import { runPipeline } from "./module/core/pipeline.mjs";
import { injectMetalDefs, registerCursorHooks } from "./module/core/cursors.mjs";
import { registerSelectUi } from "./module/core/select-ui.mjs";
import { registerEnrichers, openEnricherCheatsheet } from "./module/core/enrichers.mjs";
import { registerSystemSettings } from "./module/core/world-settings.mjs";
import { registerBuiltInFeatures } from "./module/features/registry.mjs";
import { registerStatusEffects } from "./module/combat/statuses.mjs";
import { registerMonsterTraitHooks } from "./module/combat/monster-traits.mjs";
import { registerImmortalityLazy } from "./module/combat/immortality-core.mjs";
import { VedmakCombat } from "./module/combat/combat.mjs";
import { registerChatListeners, chatActionsRunning } from "./module/combat/chat.mjs";
import { registerCombatAutomation } from "./module/combat/auto.mjs";
import { registerZoneHooks, createZone, removeZones } from "./module/combat/zones.mjs";
import { registerAlchemyHooks } from "./module/crafting/alchemy-triggers.mjs";
import { registerBuffHooks } from "./module/magic/buffs.mjs";
import { registerRaceHooks } from "./module/character/race.mjs";
import { registerFormsHooksLazy } from "./module/character/forms-state.mjs";
import { attack, reloadWeapon } from "./module/combat/attack.mjs";
import { computeDamage, applyDamageToActor, requestUndoDamage } from "./module/combat/damage.mjs";
import * as verbalApi from "./module/combat/verbal.mjs";
import * as combatTechniques from "./module/combat/combat-techniques.mjs";
import { DERIVED_ANTIVENOM_BY_POISON, peEnabled, peNorm } from "./module/config/performance-enhancing.mjs";
import { rollStunSave, rollDeathSave, clearStatusCheck, escapeGrapple, treatCritWound } from "./module/combat/saves.mjs";
import { registerWallCover, wallCover } from "./module/combat/cover.mjs";
import { castSpell } from "./module/magic/cast.mjs";
import { extendOptionalSpell } from "./module/magic/effects.mjs";
import "./module/magic/effects.mjs";
import * as advancement from "./module/character/advancement.mjs";
import { CombatHud } from "./module/apps/combat-hud.mjs";
import { registerCombatTracker, openBatchTokenDialog, openSwarmAttackDialog, groupMookInitiatives } from "./module/apps/combat-tracker.mjs";
import * as calendar from "./module/calendar/calendar.mjs";
import { registerWeatherEffects, registerSceneSync, syncAll as syncCalendarScenes } from "./module/calendar/scene-sync.mjs";
import { CalendarClock } from "./module/apps/calendar-clock.mjs";
import { VedmakPause } from "./module/apps/pause.mjs";
import { registerTokenFlip, flipToken } from "./module/apps/token-flip.mjs";
import * as levelsApi from "./module/core/levels.mjs";
let loadedSceneLayers = null;
const loadSceneLayers = cachedLoader(() => import("./module/apps/scene-layers.mjs").then(m => (loadedSceneLayers = m)));
const slSyncOrAsync = (fn, ...a) => (loadedSceneLayers ? fn(loadedSceneLayers, ...a) : loadSceneLayers().then(m => fn(m, ...a)));
const sceneLayersLazyApi = {
  isPalettePinned: () => slSyncOrAsync(m => m.isPalettePinned()),
  setPalettePinned: (...a) => slSyncOrAsync((m, ...x) => m.setPalettePinned(...x), ...a),
  cycleLevel: (...a) => slSyncOrAsync((m, ...x) => m.cycleLevel(...x), ...a),
  moveControlledTokensLevel: (...a) => slSyncOrAsync((m, ...x) => m.moveControlledTokensLevel(...x), ...a),
  moveSelectedToLevel: (...a) => slSyncOrAsync((m, ...x) => m.moveControlledTokensLevel(...x), ...a),
  toggleLastLayer: (...a) => slSyncOrAsync((m, ...x) => m.toggleLastLayer(...x), ...a),
  activateSceneLayer: (...a) => slSyncOrAsync((m, ...x) => m.activateSceneLayer(...x), ...a),
  pasteInPlace: (...a) => slSyncOrAsync((m, ...x) => m.pasteInPlace(...x), ...a),
  smartPastePlaceables: (...a) => slSyncOrAsync((m, ...x) => m.pasteInPlace(...x), ...a),
  syncPaletteToLevel: (...a) => slSyncOrAsync((m, ...x) => m.syncPaletteToLevel(...x), ...a),
  promptTargetLevelAndRun: (...a) => slSyncOrAsync((m, ...x) => m.promptTargetLevelAndRun(...x), ...a),
  openLayerLevelOpsDialog: (...a) => slSyncOrAsync((m, ...x) => m.openLayerLevelOpsDialog(...x), ...a),
  refreshLayerBadges: (...a) => slSyncOrAsync((m, ...x) => m.refreshLayerBadges(...x), ...a),
  registerSceneLayers: () => slSyncOrAsync(m => m.registerSceneLayers())
};
import { registerFxSettings, registerFx } from "./module/fx/fx.mjs";
import { playSound, SOUNDS } from "./module/fx/sounds.mjs";
import { smoothSet, smoothToggleClass } from "./module/fx/smooth.mjs";
import { healGlyphOnUpdate } from "./module/crafting/glyphs.mjs";
import {
  ensureRareCss, registerRareChatCssHook,
  registerTavernUiLazy, registerInvestigationUiLazy, lazySettingsMenu,
  registerSettingsUiLazy, openSystemSettingsLazy, openHomebrewLazy,
  registerGmScreenLazy, gmScreenLazyApi,
  LazyCompendiumBrowser, openCompendiumBrowserLazy,
  openSiegeLazy, LazySiegeApp,
  openCalendarLazy, registerCalendarAppUiLazy,
  registerMapBattleLazy,
  registerPackEditsLazy, packEditsLazyApi,
  worldCheckLazyApi, registerWorldCheckLazy,
  sceneNexusLazyApi, registerSceneNexusLazy,
  sceneStudioLazyApi,
  npcForgeLazyApi, downtimeLazyApi, chaseStealthLazyApi, travelLazyApi, tomeProceduresLazyApi,
  partyBestiaryLazyApi, registerPartyBestiaryUiLazy,
  clocksLazyApi, soundboardLazyApi, handoutsLazyApi, registerGmLiveToolsLazy,
  ritualMasterLazyApi, atmosphereLazyApi,
  campaignHubLazyApi, gmGeneratorsLazyApi, commandPaletteLazyApi, gmQuickLazyApi, verbalDuelLazyApi,
  registerCampaignToolsUiLazy,
  tomesLazyApi, registerTomesUiLazy,
  partyJournalLazyApi, playerTradeLazyApi, partyTransportLazyApi, trophiesLazyApi, wantedPostersLazyApi,
  cachedLoader
} from "./module/apps/lazy-ui.mjs";
import {
  contractsLazyApi, wantedLazyApi, diseasesLazyApi, bankLazyApi, estateLazyApi,
  siegeRulesTarget, huntingLazyApi, chroniclePulseLazyApi, shopLazyApi, campLazyApi,
  openPartyCampLazy, registerChroniclesAndCommerceLazy
} from "./module/apps/lazy-chronicles.mjs";
import {
  enhancementsLazyApi, implantDialogLazy, registerImplantHooksLazy,
  chaosLazyApi, registerChaosHandlersLazy,
  tacticsLazyApi, registerTacticsHandlersLazy,
  adrenalineLazyApi, registerAdrenalineHandlersLazy,
  manualDamageLazy, restTurnLazy, restDaysLazy, registerManualHandlersLazy,
  controlCheckLazy, registerMountedHandlersLazy
} from "./module/apps/lazy-actions.mjs";
import { registerSharedView, registerSharedViews } from "./module/apps/shared-view.mjs";
import { registerZoneEffectHooks } from "./module/magic/zone-effects.mjs";
import { registerVisionSpeedups, setVisionSpeedups } from "./module/fx/vision-speed.mjs";
import { registerContainerHooks, putInto, takeOut, chooseContainer } from "./module/character/containers.mjs";
import { isContainer, containerOf, containerContents, carriedItemWeight } from "./module/config/containers.mjs";
import { registerLightHooks, toggleLightSource, isLightSource, activeLightSources } from "./module/character/light.mjs";

const loadFumbles = cachedLoader(() => import("./module/combat/fumbles.mjs"));
const applyFumbleLazy = (...args) => loadFumbles().then(m => m.applyFumble(...args));

const loadSchoolPerks = cachedLoader(() => import("./module/combat/school-perk-actions.mjs"));

// Способности древа (PLAN 4.353) и свойства школ: кнопки и обработчики ведущего — лениво, общее гашение кнопок — одним хуком
const loadTreeAbilities = () => import("./module/combat/tree-abilities.mjs");
function registerTreeAbilityHooksLazy() {
  for (const a of ["treeUsed", "treeApply", "treeCripple", "treeIgnoreBlow", "treeDefenseUse", "treeOcelot", "treeFortitude", "treeClarity", "treeTrapTrigger"]) registerLazyGMHandler(a, loadTreeAbilities);
  for (const a of ["treeAct", "treeWhirlStrike", "treeWhirlStop", "treeCripple", "treeSteel", "treeIgnoreBlow", "treeMoment", "treeCalc", "treeOcelot", "treeFortitude", "treeClarity", "treeTrapTrigger"]) registerLazyChatAction(a, loadTreeAbilities);
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const f = message?.flags?.[SYSTEM_ID];
    if (!f) return;
    const treeUsed = Boolean(f.treeUsed || f.defense?.treeCrippleApplied);
    const trapUsed = Boolean(f.treeTrapUsed);
    const perkUsed = Boolean(f.schoolPerkUsed);
    if (!treeUsed && !trapUsed && !perkUsed) return;
    const sels = [];
    if (treeUsed) sels.push('[data-vedmak="treeAct"]', '[data-vedmak="treeCripple"]');
    if (trapUsed) sels.push('[data-vedmak="treeTrapTrigger"]');
    if (perkUsed) sels.push('[data-vedmak="schoolPerk"]');
    for (const button of html.querySelectorAll(sels.join(", "))) {
      button.disabled = true;
      button.dataset.done = "1";
      if (button.dataset.vedmak === "schoolPerk") button.dataset.tooltip = "Свойство школы уже использовано";
    }
  });
}

function registerSchoolPerkHooksLazy() {
  registerLazyGMHandler("schoolPerkUsed", loadSchoolPerks);
  registerLazyChatAction("schoolPerk", loadSchoolPerks);
}

const MIGRATION_KEYS = [
  "bestiaryVigor", "bestiaryRotation", "storagesFromMigratedLoot",
  "vampireThirdEdition", "vampireCritHealingOnce", "vampireCritHealingText",
  "vampireHomebrewV3", "itemDataFixes", "vampireHomebrewV4",
  "nativeLanguageCase", "containerPresets"
];

/**
 * Колесо над окнами системы не уходит к `window` (PLAN 4.346). Ядро (`MouseManager#onWheel`, не пассивный слушатель на
 * window) на каждое событие колеса зовёт `document.elementFromPoint`, чтобы понять, не над холстом ли курсор; при
 * «грязных» стилях (наведение, анимации) это синхронный пересчёт стилей и раскладки внутри события — прокрутка листа
 * с настоящей мышью дёргается. Над окном холст и так не масштабируется (ядро проверяет `#board`), поведение то же.
 * Слушатели колеса внутри окон (часы, карта отношений) срабатывают раньше, слушатели на window в фазе захвата — тоже.
 */
Hooks.on("renderApplicationV2", app => {
  const el = app.element;
  if (!el?.classList?.contains("vedmak") || el.dataset.vdWheel) return;
  el.dataset.vdWheel = "1";
  el.addEventListener("wheel", event => event.stopPropagation(), { passive: true });
});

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
  registerCalendarAppUiLazy();
  registerStatusEffects();
  registerMonsterTraitHooks();
  registerSchoolPerkHooksLazy();
  registerTreeAbilityHooksLazy();
  registerLazyChatAction("applyFumble", loadFumbles);
  registerLazyGMHandler("markFumbleApplied", loadFumbles);
  registerLazyChatAction("dimeritiumSpasm", () => import("./module/magic/dimeritium.mjs"));
  registerImmortalityLazy();
  registerTacticsHandlersLazy();
  registerSystemSettings({
    CombatHud,
    SceneNexus: sceneNexusLazyApi,
    CombatTechniquesConfig: lazySettingsMenu(() => import("./module/apps/combat-techniques-config.mjs").then(m => m.CombatTechniquesConfig), { restricted: true }),
    HuntingConfig: lazySettingsMenu(() => import("./module/apps/hunting-config.mjs").then(m => m.HuntingConfig), { restricted: true }),
    CurrencyConfig: lazySettingsMenu(() => import("./module/apps/currency-config.mjs").then(m => m.CurrencyConfig), { restricted: true }),
    SchoolConfig: lazySettingsMenu(() => import("./module/apps/school-config.mjs").then(m => m.SchoolConfig), { restricted: true }),
    CleanupApp: lazySettingsMenu(() => import("./module/apps/cleanup.mjs").then(m => m.CleanupApp), { restricted: true }),
    combatTechniques,
    settlementTemplates: settlementTemplatesLazyApi
  });
  registerCursorHooks();
  registerSelectUi();
  registerEnrichers();
  registerCampaignToolsUiLazy();
  registerPartyBestiaryUiLazy();
  registerGmLiveToolsLazy();
  registerTomesUiLazy();
  registerBuiltInFeatures({ combatTechniques });
  registerRareChatCssHook();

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
  DSC.registerSheet(Actor, SYSTEM_ID, EstateSheet, {
    types: ["estate"], makeDefault: true, label: "VEDMAK.SheetEstate"
  });
  DSC.registerSheet(Item, SYSTEM_ID, VedmakItemSheet, {
    makeDefault: true, label: "VEDMAK.SheetItem"
  });
  DSC.registerSheet(ActiveEffect, SYSTEM_ID, VedmakEffectConfig, {
    makeDefault: true, label: "VEDMAK.SheetEffect"
  });
  DSC.registerSheet(JournalEntry, SYSTEM_ID, TomeJournalSheet, {
    makeDefault: false, label: "VEDMAK.SheetTome"
  });

  registerHelpers();
  preloadTemplates();
  registerChatListeners();
  registerAdrenalineHandlersLazy();
  registerManualHandlersLazy();
  verbalApi.registerVerbalLazy();
  combatTechniques.registerCombatTechniqueHandlers();
  registerChroniclesAndCommerceLazy();
  registerCombatAutomation();
  registerZoneHooks();
  registerZoneEffectHooks();
  registerVisionSpeedups();
  registerSettlementLazy();
  registerResourceHooks();
  registerCouncilUi();
  registerWorldCheckLazy();
  registerRealmMapLazy();
  registerGmScreenLazy();
  registerRelations();
  Hooks.on("renderCompendiumDirectory", (_app, html) => {
    const header = (html instanceof HTMLElement ? html : html?.[0])?.querySelector(".directory-header .header-actions");
    if (!header || header.querySelector(".vd-open-browser")) return;
    const btn = Object.assign(document.createElement("button"), {
      type: "button", className: "vd-open-browser",
      innerHTML: '<i class="fa-solid fa-book-open"></i> Каталог'
    });
    btn.addEventListener("click", () => openCompendiumBrowserLazy());
    header.append(btn);
  });
  registerPackEditsLazy();
  registerArmyLazy();
  registerMapBattleLazy();
  registerAlchemyHooks();
  registerBuffHooks();
  registerRaceHooks();
  registerFormsHooksLazy();
  CombatHud.registerHooks();
  registerCombatTracker();
  registerSettingsUiLazy();
  registerSceneNexusLazy();
  Hooks.once("ready", () => { loadSceneLayers().then(m => m.registerSceneLayers()).catch(() => {}); });
  registerTokenFlip();
  registerFxSettings();
  registerFx();
  game.settings.register(SYSTEM_ID, "migrationsDone", { scope: "world", config: false, type: Array, default: [] });
  game.settings.register(SYSTEM_ID, "textEditsSignature", { scope: "world", config: false, type: String, default: "" });
  registerInvestigationUiLazy();
  registerInvestigationHandlersLazy();
  registerTavernUiLazy();
  registerSharedViews();
  registerSharedView("battle", () => Promise.all([ensureRareCss(), import("./module/apps/battle-app.mjs")]).then(([, m]) => m.BattleApp));
  registerSharedView("tavern", () => Promise.all([ensureRareCss(), import("./module/apps/tavern-app.mjs")]).then(([, m]) => m.TavernApp));
  registerSharedView("siege", () => Promise.all([ensureRareCss(), import("./module/apps/siege-app.mjs")]).then(([, m]) => m.SiegeApp));
  registerWallCover();
  registerImplantHooksLazy();
  registerContinentBridgeLazy();
  registerLightHooks();
  registerContainerHooks();
  registerChaosHandlersLazy();
  registerMountedHandlersLazy();

  // API для макросов
  game.vedmak = {
    flipToken,
    performCheck, rollD10, attack, reloadWeapon, computeDamage, applyDamageToActor, undoDamage: requestUndoDamage, rollStunSave, rollDeathSave, clearStatusCheck, escapeGrapple, treatCritWound,
    adrenaline: adrenalineLazyApi,
    verbal: { ...verbalApi, open: verbalDuelLazyApi.open },
    verbalDuel: verbalDuelLazyApi,
    combatTechniques,
    hunting: huntingLazyApi,
    openSettings: openSystemSettingsLazy,
    homebrews: { open: openHomebrewLazy },
    ensureRareCss,
    manualDamage: manualDamageLazy, restTurn: restTurnLazy, restDays: restDaysLazy, partyCamp: openPartyCampLazy,
    camp: campLazyApi,
    zones: { createZone, removeZones },
    tactics: tacticsLazyApi,
    controlCheck: controlCheckLazy, castSpell, extendOptionalSpell, applyFumble: applyFumbleLazy, wallCover,
    advancement, crafting, alchemy, enhancements: enhancementsLazyApi, implant: implantDialogLazy,
    dimeritium: {
      touch: actor => import("./module/magic/dimeritium.mjs").then(m => m.touchDimeritium(actor)),
      end: actor => import("./module/magic/dimeritium.mjs").then(m => m.endDimeritium(actor))
    },
    light: {
      toggleLightSource,
      isLightSource,
      activeLightSources
    },
    openWizard: async actor => {
      const [, { CharacterWizard }] = await Promise.all([ensureRareCss(), import("./module/character/wizard.mjs")]);
      return new CharacterWizard({ actor }).render(true);
    },
    profileSheet: (...args) => import("./module/apps/perf.mjs").then(m => m.profileSheet(...args)),
    hud: CombatHud,
    nexus: sceneNexusLazyApi,
    levels: levelsApi,
    sceneLayers: sceneLayersLazyApi,
    sceneStudio: sceneStudioLazyApi,
    enrichers: { cheatsheet: openEnricherCheatsheet },
    npcForge: npcForgeLazyApi,
    downtime: downtimeLazyApi,
    chaseStealth: chaseStealthLazyApi,
    travel: travelLazyApi,
    tomeProcedures: tomeProceduresLazyApi,
    bestiary: partyBestiaryLazyApi,
    clocks: clocksLazyApi,
    soundboard: soundboardLazyApi,
    atmosphere: atmosphereLazyApi,
    rituals: ritualMasterLazyApi,
    ritualMaster: ritualMasterLazyApi,
    handouts: handoutsLazyApi,
    tomes: tomesLazyApi,
    partyJournal: partyJournalLazyApi,
    playerTrade: playerTradeLazyApi,
    trade: playerTradeLazyApi,
    transport: partyTransportLazyApi,
    partyTransport: partyTransportLazyApi,
    trophies: trophiesLazyApi,
    wantedPosters: wantedPostersLazyApi,
    campaignHub: campaignHubLazyApi,
    gmGenerators: gmGeneratorsLazyApi,
    palette: commandPaletteLazyApi,
    quick: gmQuickLazyApi,
    combatTools: {
      batchTokens: openBatchTokenDialog,
      swarmAttack: openSwarmAttackDialog,
      groupInitiatives: groupMookInitiatives
    },
    setVisionSpeedups,
    settlement: settlementLazyApi,
    resources: ResourceLibrary,
    resourcesConfig: {
      get RESOURCE_LIBRARY() { return getResourceLibrary(); },
      RESOURCE_CATEGORIES,
      RESOURCE_DRAG
    },
    chatActionsRunning,
    council: RulerCouncil,
    worldCheck: worldCheckLazyApi,
    realmMap: drawRealmMapLazy,
    gmScreen: gmScreenLazyApi,
    relations: { open: openRelationMap },
    containers: { putInto, takeOut, choose: chooseContainer, isContainer, containerOf, contents: containerContents, carriedItemWeight },
    browser: { CompendiumBrowser: LazyCompendiumBrowser, open: openCompendiumBrowserLazy },
    encounter: encounterLazyApi,
    encounters: encounterLazyApi,
    inn: {
      open: opts => Promise.all([ensureRareCss(), import("./module/apps/inn-generator.mjs")]).then(([, m]) => m.InnGeneratorApp.open(opts)),
      openForPlace: opts => Promise.all([ensureRareCss(), import("./module/apps/inn-generator.mjs")]).then(([, m]) => m.openInnForPlace(opts)),
      generateEstablishment: opts => import("./module/apps/inn-generator.mjs").then(m => m.generateEstablishment(opts)),
      postEstablishmentToChat: (...args) => import("./module/apps/inn-generator.mjs").then(m => m.postEstablishmentToChat(...args)),
      saveEstablishmentJournal: (...args) => import("./module/apps/inn-generator.mjs").then(m => m.saveEstablishmentJournal(...args))
    },
    packEdits: packEditsLazyApi,
    army: armyLazyApi,
    investigation: investigationLazyApi,
    tavern: { open: () => Promise.all([ensureRareCss(), import("./module/apps/tavern-app.mjs")]).then(([, m]) => m.TavernApp.open()) },
    calendar: { ...calendar, open: openCalendarLazy, syncScenes: syncCalendarScenes },
    continent: continentLazyApi,
    mapBridge: continentLazyApi,
    contracts: contractsLazyApi,
    wanted: wantedLazyApi,
    diseases: diseasesLazyApi,
    bank: bankLazyApi,
    estate: estateLazyApi,
    siege: { SiegeApp: LazySiegeApp, rules: siegeRulesTarget, open: openSiegeLazy },
    chroniclePulse: chroniclePulseLazyApi,
    shop: shopLazyApi,
    chaos: chaosLazyApi,
    playSound,
    sounds: Object.keys(SOUNDS),
    smooth: { set: smoothSet, toggle: smoothToggleClass },
    config: CONFIG.VEDMAK
  };
});

Hooks.once("ready", () => {
  initSocket();
  sortCompendiaIntoFolders().catch(err => console.error("vedmak | sortCompendiaIntoFolders", err));
  injectMetalDefs();
  if (canModifyWorldSettings() && game.users.activeGM?.id === game.user.id) {
    const done = new Set(game.settings.get(SYSTEM_ID, "migrationsDone") ?? []);
    const pendingMigrations = MIGRATION_KEYS.some(k => !done.has(k));
    const buildTextSig = typeof globalThis.__VEDMAK_TEXT_EDITS_SIG__ === "string"
      ? globalThis.__VEDMAK_TEXT_EDITS_SIG__
      : "";
    const textUpToDate = !!buildTextSig && game.settings.get(SYSTEM_ID, "textEditsSignature") === buildTextSig;
    if (pendingMigrations || !textUpToDate) {
      import("./module/migrations.mjs").then(m => m.runMigrations());
    }
  }
  if (game.user.isGM || game.actors.some(a => a.type === "settlement" || a.type === "building") || game.items.some(i => i.type === "resource")) {
    preloadResourcesConfig().catch(err => console.error("vedmak | resources", err));
  }
  import("./module/apps/warmup.mjs").then(m => m.startWarmup()).catch(err => console.error("vedmak | warmup", err));
});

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
  if (!game.user.isActiveGM || !canModifyWorldSettings()) return;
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
  await setWorldSetting("packFoldersDone", packs);
  if (!existing.size) ui.notifications.info("Компендиумы «Ведьмака» разложены по папкам.");
}

// Конец боя: точка расширения `combat.end` (сгорание Адреналина и восстановление Реа «Боевых приёмов»)
Hooks.on("deleteCombat", async combat => {
  if (!game.users.activeGM?.isSelf) return;
  await runPipeline("combat.end", { combat });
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
  resource: "icons/consumables/grains/sacks-grain-white.webp",
  technique: "icons/skills/melee/strike-sword-steel-yellow.webp"
};

Hooks.on("preCreateItem", (item, data) => {
  if (!data.img || data.img === Item.DEFAULT_ICON) {
    const img = DEFAULT_ICONS[item.type];
    if (img) item.updateSource({ img });
  }
});

// «Расширенная алхимия»: зная формулу одного из 5 алхимических ядов, персонаж автоматически знает формулу противоядия к нему
Hooks.on("createItem", async (item, _options, userId) => {
  if (userId !== game.user?.id || !peEnabled()) return;
  if (item.type !== "recipe" || item.parent?.documentName !== "Actor") return;
  if (item.flags?.vedmak?.peDerivedFrom) return;
  const rawResult = item.system?.result?.name || item.name.replace(/^Формула:\s*/i, "");
  const derivedName = DERIVED_ANTIVENOM_BY_POISON[peNorm(rawResult)];
  if (!derivedName) return;
  const actor = item.parent;
  if (!actor.isOwner) return;
  const normDerived = peNorm(derivedName);
  if (actor.itemTypes?.recipe?.some(r => peNorm(r.name) === normDerived)) return;
  try {
    const data = await crafting.findItemData(derivedName, "recipe");
    if (!data || data.type !== "recipe") return;
    delete data._id;
    data.flags = foundry.utils.mergeObject(data.flags ?? {}, { vedmak: { peDerivedFrom: item.name } });
    await actor.createEmbeddedDocuments("Item", [data]);
    ui.notifications.info(`${actor.name}: автоматически открыта «${derivedName}» (правило противоядий).`);
  } catch (err) {
    console.warn(`${SYSTEM_ID} | Ошибка выдачи производной формулы противоядия:`, err);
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
  // Владение (модуль #4): тематический портрет усадьбы/замка вместо человечка Foundry
  if (actor.type === "estate" && (!data.img || data.img === Actor.DEFAULT_ICON)) {
    actor.updateSource({ img: "icons/environment/settlement/castle-tan.webp" });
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
