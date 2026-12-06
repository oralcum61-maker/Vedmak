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
import { EstateSheet } from "./module/sheets/estate-sheet.mjs";
import { registerBuildingHooks } from "./module/settlement/buildings.mjs";
import { registerResourceHooks } from "./module/settlement/resources.mjs";
import { ResourceLibrary, RESOURCE_DRAG } from "./module/apps/resource-library.mjs";
import { RESOURCE_LIBRARY, RESOURCE_CATEGORIES } from "./module/config/resources.mjs";
import { priceOf, resourceIcon, buildingItemData, orderCost } from "./module/config/settlement.mjs";
import { RulerCouncil, registerCouncilUi } from "./module/apps/ruler-council.mjs";
import * as worldCheck from "./module/apps/world-check.mjs";
import { registerRealmMap, drawRealmMap } from "./module/fx/realm-map.mjs";
import { EncounterBuilder, openEncounterBuilder, evaluateEncounter, spawnEncounter } from "./module/apps/encounter-builder.mjs";
import { registerSettlementGMHandlers } from "./module/settlement/settlement.mjs";
import * as ARMY from "./module/army/army.mjs";
import * as settlement from "./module/settlement/settlement.mjs";
import * as settlementEvents from "./module/settlement/events.mjs";
import * as settlementTemplates from "./module/settlement/templates.mjs";
import { registerRealmFx } from "./module/fx/realm-fx.mjs";
import { VedmakItemSheet } from "./module/sheets/item-sheet.mjs";
import { VedmakEffectConfig } from "./module/sheets/effect-sheet.mjs";
import { registerHelpers, preloadTemplates } from "./module/helpers.mjs";
import { performCheck, rollD10 } from "./module/dice/check.mjs";
import { SYSTEM_ID } from "./module/util.mjs";
import { initSocket } from "./module/core/sockets.mjs";
import { runPipeline } from "./module/core/pipeline.mjs";
import { injectMetalDefs, registerCursorHooks } from "./module/core/cursors.mjs";
import { registerSystemSettings } from "./module/core/world-settings.mjs";
import { registerBuiltInFeatures } from "./module/features/registry.mjs";
import { registerStatusEffects } from "./module/combat/statuses.mjs";
import { registerMonsterTraitHooks } from "./module/combat/monster-traits.mjs";
import { registerSchoolPerkHooks } from "./module/combat/school-perk-actions.mjs";
import { registerImmortality } from "./module/combat/immortality.mjs";
import { VedmakCombat } from "./module/combat/combat.mjs";
import { registerChatListeners, chatActionsRunning } from "./module/combat/chat.mjs";
import { registerCombatAutomation } from "./module/combat/auto.mjs";
import { registerTacticsHandlers, harvestMonsterLoot, analyzeMonsterTactics, promptMonsterKnowledge } from "./module/combat/tactics.mjs";
import { registerZoneHooks, createZone, removeZones } from "./module/combat/zones.mjs";
import { registerAlchemyHooks } from "./module/crafting/alchemy-triggers.mjs";
import { registerBuffHooks } from "./module/magic/buffs.mjs";
import { registerRaceHooks } from "./module/character/race.mjs";
import { registerTrueFormHooks } from "./module/character/true-form.mjs";
import { registerBearFormHooks } from "./module/character/bear-form.mjs";
import { registerDragonFormHooks } from "./module/character/dragon-form.mjs";
import { attack, reloadWeapon } from "./module/combat/attack.mjs";
import { computeDamage, applyDamageToActor, requestUndoDamage } from "./module/combat/damage.mjs";
import * as adrenaline from "./module/combat/adrenaline.mjs";
import * as verbalApi from "./module/combat/verbal.mjs";
import * as combatTechniques from "./module/combat/combat-techniques.mjs";
import { DERIVED_ANTIVENOM_BY_POISON, peEnabled, peNorm } from "./module/config/performance-enhancing.mjs";
import * as hunting from "./module/campaign/hunting.mjs";
import { rollStunSave, rollDeathSave, clearStatusCheck, escapeGrapple, treatCritWound } from "./module/combat/saves.mjs";
import { manualDamage, restTurn, restDays } from "./module/combat/manual.mjs";
import * as camp from "./module/combat/camp.mjs";
import { controlCheck } from "./module/combat/mounted.mjs";
import { applyFumble } from "./module/combat/fumbles.mjs";
import { registerWallCover, wallCover } from "./module/combat/cover.mjs";
import { castSpell } from "./module/magic/cast.mjs";
import { extendOptionalSpell } from "./module/magic/effects.mjs";
import "./module/magic/effects.mjs";
import * as advancement from "./module/character/advancement.mjs";
import { CombatHud } from "./module/apps/combat-hud.mjs";
import { registerCombatTracker } from "./module/apps/combat-tracker.mjs";
import { SceneNexus } from "./module/apps/scene-nexus.mjs";
import * as calendar from "./module/calendar/calendar.mjs";
import { registerWeatherEffects, registerSceneSync, syncAll as syncCalendarScenes } from "./module/calendar/scene-sync.mjs";
import { CalendarClock } from "./module/apps/calendar-clock.mjs";
import { VedmakPause } from "./module/apps/pause.mjs";
import { registerTokenFlip, flipToken } from "./module/apps/token-flip.mjs";
import { registerFxSettings, registerFx } from "./module/fx/fx.mjs";
import { playSound, SOUNDS } from "./module/fx/sounds.mjs";
import { smoothSet, smoothToggleClass } from "./module/fx/smooth.mjs";
import { profileSheet } from "./module/apps/perf.mjs";
import { startWarmup } from "./module/apps/warmup.mjs";
import { healGlyphOnUpdate } from "./module/crafting/glyphs.mjs";
import { BankApp } from "./module/apps/bank-app.mjs";
import {
  ensureRareCss, withRareCss, registerRareChatCssHook,
  registerTavernUiLazy, registerInvestigationUiLazy, lazySettingsMenu,
  registerSettingsUiLazy, openSystemSettingsLazy,
  registerGmScreenLazy, gmScreenLazyApi,
  LazyCompendiumBrowser, openCompendiumBrowserLazy,
  openContractBoardLazy,
  openSiegeLazy, LazySiegeApp,
  openCalendarLazy, registerCalendarAppUiLazy,
  openBattleLazy, openBattleFromSceneLazy, registerMapBattleLazy,
  registerPackEditsLazy, packEditsLazyApi
} from "./module/apps/lazy-ui.mjs";
import { registerSharedView, registerSharedViews } from "./module/apps/shared-view.mjs";
import { registerImplantHooks, implantDialog } from "./module/crafting/implant.mjs";
import { touchDimeritium, endDimeritium } from "./module/magic/dimeritium.mjs";
import { registerZoneEffectHooks } from "./module/magic/zone-effects.mjs";
import { registerVisionSpeedups, setVisionSpeedups } from "./module/fx/vision-speed.mjs";
import * as investigation from "./module/investigation/investigation.mjs";
import * as continentBridge from "./module/map/continent-bridge.mjs";
import * as contracts from "./module/campaign/contracts.mjs";
import * as wanted from "./module/campaign/wanted.mjs";
import * as diseases from "./module/campaign/diseases.mjs";
import * as banking from "./module/campaign/banking.mjs";
import * as estateApi from "./module/campaign/estate.mjs";
import * as siegeRules from "./module/army/siege-rules.mjs";
import { registerChroniclePulse, processChroniclePulse } from "./module/campaign/chronicle-pulse.mjs";
import * as shop from "./module/character/shop.mjs";
import * as light from "./module/character/light.mjs";
import * as chaos from "./module/magic/tome-of-chaos.mjs";
import * as TOME_CFG from "./module/config/tome-of-chaos.mjs";

const MIGRATION_KEYS = [
  "bestiaryVigor", "bestiaryRotation", "storagesFromMigratedLoot",
  "vampireThirdEdition", "vampireCritHealingOnce", "vampireCritHealingText",
  "vampireHomebrewV3", "itemDataFixes"
];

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
  registerCalendarAppUiLazy();
  registerStatusEffects();
  registerMonsterTraitHooks();
  registerSchoolPerkHooks();
  registerImmortality();
  registerTacticsHandlers();
  registerSystemSettings({
    CombatHud,
    SceneNexus,
    CombatTechniquesConfig: lazySettingsMenu(() => import("./module/apps/combat-techniques-config.mjs").then(m => m.CombatTechniquesConfig)),
    CurrencyConfig: lazySettingsMenu(() => import("./module/apps/currency-config.mjs").then(m => m.CurrencyConfig)),
    SchoolConfig: lazySettingsMenu(() => import("./module/apps/school-config.mjs").then(m => m.SchoolConfig)),
    CleanupApp: lazySettingsMenu(() => import("./module/apps/cleanup.mjs").then(m => m.CleanupApp)),
    combatTechniques,
    settlementTemplates
  });
  registerCursorHooks();
  registerBuiltInFeatures({ combatTechniques });

  // Редкие листы и окна: подгружают vedmak-rare.min.css до первой отрисовки (0 FOUC)
  for (const Cls of [SettlementSheet, UnitSheet, BuildingSheet, EstateSheet, RulerCouncil, ResourceLibrary, EncounterBuilder, BankApp, hunting.HuntingApp, diseases.MedicsLedgerApp]) {
    withRareCss(Cls);
  }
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

  registerHelpers();
  preloadTemplates();
  registerChatListeners();
  adrenaline.registerAdrenalineHandlers();
  combatTechniques.registerCombatTechniqueHandlers();
  hunting.registerHuntingHandlers();
  wanted.registerWantedHandlers();
  diseases.registerDiseasesHandlers();
  banking.registerBankingHandlers();
  registerChroniclePulse();
  registerCombatAutomation();
  registerZoneHooks();
  registerZoneEffectHooks();
  registerVisionSpeedups();
  registerBuildingHooks();
  registerResourceHooks();
  registerCouncilUi();
  worldCheck.registerWorldCheck();
  registerRealmMap();
  registerGmScreenLazy();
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
  registerSettlementGMHandlers();
  registerRealmFx();
  settlementEvents.registerEventHooks();
  ARMY.registerUnitHooks();
  ARMY.registerMapSiege();
  registerMapBattleLazy();
  registerAlchemyHooks();
  registerBuffHooks();
  registerRaceHooks();
  registerTrueFormHooks();
  registerBearFormHooks();
  registerDragonFormHooks();
  CombatHud.registerHooks();
  registerCombatTracker();
  registerSettingsUiLazy();
  SceneNexus.registerHooks();
  registerTokenFlip();
  registerFxSettings();
  registerFx();
  game.settings.register(SYSTEM_ID, "migrationsDone", { scope: "world", config: false, type: Array, default: [] });
  game.settings.register(SYSTEM_ID, "textEditsSignature", { scope: "world", config: false, type: String, default: "" });
  registerInvestigationUiLazy();
  registerTavernUiLazy();
  registerSharedViews();
  registerSharedView("battle", () => Promise.all([ensureRareCss(), import("./module/apps/battle-app.mjs")]).then(([, m]) => m.BattleApp));
  registerSharedView("tavern", () => Promise.all([ensureRareCss(), import("./module/apps/tavern-app.mjs")]).then(([, m]) => m.TavernApp));
  registerSharedView("siege", () => Promise.all([ensureRareCss(), import("./module/apps/siege-app.mjs")]).then(([, m]) => m.SiegeApp));
  registerWallCover();
  registerImplantHooks();
  continentBridge.registerContinentBridge();
  shop.registerShopHooks();
  light.registerLightHooks();
  chaos.registerChaosHandlers();

  const encounterApi = { EncounterBuilder, open: openEncounterBuilder, evaluate: evaluateEncounter, spawn: spawnEncounter };

  // API для макросов
  game.vedmak = {
    flipToken,
    performCheck, rollD10, attack, reloadWeapon, computeDamage, applyDamageToActor, undoDamage: requestUndoDamage, rollStunSave, rollDeathSave, clearStatusCheck, escapeGrapple, treatCritWound,
    adrenaline,
    verbal: verbalApi,
    combatTechniques,
    hunting: { ...hunting, open: (actor, opts) => { ensureRareCss(); return hunting.openHuntingDialog(actor, opts); } },
    openSettings: openSystemSettingsLazy,
    ensureRareCss,
    manualDamage, restTurn, restDays, partyCamp: camp.openPartyCamp,
    camp: { ...camp, open: camp.openPartyCamp, execute: camp.executePartyCamp },
    zones: { createZone, removeZones },
    tactics: { harvestMonsterLoot, analyzeMonsterTactics, promptMonsterKnowledge },
    controlCheck, castSpell, extendOptionalSpell, applyFumble, wallCover,
    advancement, crafting, alchemy, enhancements, implant: implantDialog,
    dimeritium: { touch: touchDimeritium, end: endDimeritium },
    light: {
      toggleLightSource: light.toggleLightSource,
      isLightSource: light.isLightSource,
      activeLightSources: light.activeLightSources
    },
    openWizard: async actor => {
      const [, { CharacterWizard }] = await Promise.all([ensureRareCss(), import("./module/character/wizard.mjs")]);
      return new CharacterWizard({ actor }).render(true);
    },
    profileSheet,
    hud: CombatHud,
    nexus: SceneNexus,
    setVisionSpeedups,
    settlement: { ...settlement, events: settlementEvents, templates: settlementTemplates,
      config: { priceOf, resourceIcon, buildingItemData, orderCost } },
    resources: ResourceLibrary,
    resourcesConfig: { RESOURCE_LIBRARY, RESOURCE_CATEGORIES, RESOURCE_DRAG },
    chatActionsRunning,
    council: RulerCouncil,
    worldCheck,
    realmMap: drawRealmMap,
    gmScreen: gmScreenLazyApi,
    browser: { CompendiumBrowser: LazyCompendiumBrowser, open: openCompendiumBrowserLazy },
    encounter: encounterApi,
    encounters: encounterApi,
    inn: {
      open: opts => Promise.all([ensureRareCss(), import("./module/apps/inn-generator.mjs")]).then(([, m]) => m.InnGeneratorApp.open(opts)),
      openForPlace: opts => Promise.all([ensureRareCss(), import("./module/apps/inn-generator.mjs")]).then(([, m]) => m.openInnForPlace(opts)),
      generateEstablishment: opts => import("./module/apps/inn-generator.mjs").then(m => m.generateEstablishment(opts)),
      postEstablishmentToChat: (...args) => import("./module/apps/inn-generator.mjs").then(m => m.postEstablishmentToChat(...args)),
      saveEstablishmentJournal: (...args) => import("./module/apps/inn-generator.mjs").then(m => m.saveEstablishmentJournal(...args))
    },
    packEdits: packEditsLazyApi,
    army: { ...ARMY, battle: openBattleLazy, battleAt: openBattleFromSceneLazy },
    investigation: { ...investigation, open: () => Promise.all([ensureRareCss(), import("./module/apps/investigation-app.mjs")]).then(([, m]) => m.InvestigationApp.open()) },
    tavern: { open: () => Promise.all([ensureRareCss(), import("./module/apps/tavern-app.mjs")]).then(([, m]) => m.TavernApp.open()) },
    calendar: { ...calendar, open: openCalendarLazy, syncScenes: syncCalendarScenes },
    continent: continentBridge,
    contracts: { ...contracts, open: openContractBoardLazy },
    wanted: { ...wanted, open: region => openContractBoardLazy({ tab: "wanted", region }) },
    diseases: { ...diseases, open: actor => { ensureRareCss(); return diseases.MedicsLedgerApp.open(actor); } },
    bank: { ...banking, BankApp, open: opts => { ensureRareCss(); return BankApp.open(opts); } },
    estate: estateApi,
    siege: { SiegeApp: LazySiegeApp, rules: siegeRules, open: openSiegeLazy },
    chroniclePulse: { process: processChroniclePulse },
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
  if (game.user.isGM && game.users.activeGM?.id === game.user.id) {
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
  startWarmup();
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
