// «Мастерская сцен и этажей 3.0» (только ведущий, ленивая загрузка через lazy-ui.mjs):
// 8 вкладок + «Компактный пульт режиссёра» + 15-шаговый стек Undo/Redo:
// 1. «Этажи и разрез» — SVG-разрез, drag-and-drop, фон/передний план/туман, предзагрузка, Пульт этажа (вкл. звуки и отпирание замков), пакетный перенос.
// 2. «Баттлмапа и режиссура» — стандарт 2м/кл, авто-сетка из имени файла, 2-точечный PIXI-калибратор, туман v14, 13 WebGL-переходов,
//    8 пресетов атмосферы + слепки сцены + дружба с календарём, закладки камеры (с притягиванием игроков), волны подкреплений.
// 3. «Кисть и пресеты» — 11 пресетов света (кисть), 10 пресетов стен с ПБ укрытия + врезка дверей/окон 1→3, 5 пресетов акустики,
//    кисть декора (Stamp/Scatter) и составные мини-префабы (Тайл+Свет+Стена+Триггер).
// 4. «Инспектор» — все 8 слоёв с сортировкой, пагинацией (+200), синхронизацией выделения с холстом, копированием/переносом и Undo.
// 5. «Конструкторы» — все RegionBehavior v14 (лестницы, порталы с WebGL, перекрытия с exposure + кисть проёмов, непроходимые пропасти,
//    засады, опасные зоны Ведьмака вкл. двимерит, рычаги toggleBehavior, крыша v14 с restrictions, 6+ шаблонов с каркасом) + Canvas Draw Mode.
// 6. «Калька и 3D» — 4-слойный PIXI-кэш, пресеты слоёв, DIFFERENCE, Alt+клик клонирование с призрака, Direct Drag Align, 2-Point Pin Align, 3D-луч, падение.
// 7. «Диагностика» — 15 проверок (этажи + баттлмапа), игнорирование категорий, точечная и массовая починка с Undo.
// 8. «Импорт» — картинки/видео/.dd2vtt с WebP-сжатием и упрощением стен, склейка сцен в этажи, мигратор старого Levels и экспорт/импорт JSON.

import { SYSTEM_ID, esc } from "../util.mjs";
import {
  SCENE_LAYERS, LAYER_BY_NAME, LAYER_BY_DOC,
  formatElevationRange, isIndoorLevel, setLevelIndoor,
  getLevelDarkness, setLevelDarkness,
  getFloorControlStats, bulkFloorControl, resetLevelFog,
  syncSurfaceHolesForStairs, dropTokenToLowerLevel,
  nextLevelElevation, countLayerDocsOnLevel, moveDocumentsToLevel, cloneLevelWithLayers,
  docExplicitlyOnLevel, docLevelsLabel, tokenLevelId, tokenElevation, levelBaseElevation,
  switchToDocument, auditSceneLevels, toggleAuditIgnore, fixSceneLevelIssue, fixAllSafeSceneIssues,
  waitCanvasReady, shiftLevelObjects, syncBoundRegionsElevation, cleanupLevelServiceRegions
} from "../core/levels.mjs";
import { SceneNexus } from "./scene-nexus.mjs";
import {
  ONION_PRESETS, getOnionState, setOnionState, toggleOnion, resetOnionState, redrawOnion,
  nudgeLevelTexture, toggleLos3D, drawLos3D, clearLos3D
} from "./scene-onion.mjs";
import {
  BUILDING_PRESETS, WITCHER_HAZARD_PRESETS, getCustomPresets, saveSceneAsCustomPreset, deleteCustomPreset,
  applyBuildingPreset, buildStairsRegion, buildPairedTeleport, buildSurfaceRegion,
  buildDifficultTerrainRegion, buildAmbushTriggerRegion, buildWitcherHazardRegion,
  buildLeverTriggerRegion, buildRoofTile,
  startCanvasShapeDraw, startHoleBrush, startTwoStepTeleportDraw
} from "./scene-studio-builders.mjs";
import {
  parseDd2vtt, importMultiFloorEntries, mergeScenesIntoLevels,
  detectLegacyLevelsData, migrateLegacyLevels
} from "./scene-studio-import.mjs";
import {
  getUndoState, runWithSceneUndo, undoSceneAction, redoSceneAction
} from "./scene-workshop-undo.mjs";
import {
  parseGridFromFilename, applyGridByCells, applyWitcherBattlemapStandard,
  startInteractiveGridCalibrator, startDirectDragAlign, startTwoPointPinAlign,
  stopActiveCanvasMode
} from "./scene-workshop-grid.mjs";
import {
  WITCHER_LIGHT_PRESETS, WITCHER_WALL_PRESETS, WITCHER_SOUND_PRESETS,
  getActiveWallPresetKey, activateWallPreset, applyWallPresetToControlled,
  startLightBrush, placeSoundPreset, startCutOpeningTool,
  deleteWorkshopPrefab, buildWorkshopExportJson, importWorkshopJson
} from "./scene-workshop-presets.mjs";
import {
  allMiniPrefabs, startPrefabStampBrush, startTileStampBrush, captureControlledAsPrefab
} from "./scene-workshop-brush.mjs";
import {
  WITCHER_SCENE_STATES, getSavedSceneStates, isSceneCalendarSynced, setSceneCalendarSync,
  captureSceneState, deleteSceneState, applySceneState
} from "./scene-workshop-states.mjs";
import {
  getCameraBookmarks, saveCameraBookmark, deleteCameraBookmark, goToCameraBookmark, setBookmarkAsInitial,
  getSceneWaves, createWaveFromControlled, createWaveFromEncounterPreset, deleteSceneWave, triggerSceneWave,
  setSceneFogMode, syncFogFromUser, preloadLevelForAll
} from "./scene-workshop-director.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const VALID_TABS = new Set(["stack", "map", "presets", "inspector", "builders", "onion", "audit", "import"]);
const ALL_EMBEDDED_DOCS = ["Level", "Token", "Tile", "Drawing", "Wall", "AmbientLight", "AmbientSound", "Region", "Note"];

const TRANSITION_LABELS = Object.freeze({
  fade: "Плавное затухание (fade)",
  swirl: "Вихрь портала (swirl)",
  waterDrop: "Водная рябь (waterDrop)",
  morph: "Морфинг (morph)",
  crosshatch: "Штриховка (crosshatch)",
  wind: "Порыв ветра (wind)",
  waves: "Волны (waves)",
  whiteNoise: "Белый шум (whiteNoise)",
  hologram: "Голограмма (hologram)",
  hole: "Провал (hole)",
  holeSwirl: "Воронка (holeSwirl)",
  glitch: "Искажение (glitch)",
  dots: "Точки (dots)"
});

function getFilePickerCls() {
  return foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
}

function getTransitionList(current = "") {
  const keys = Object.keys(CONFIG.Canvas?.sceneTransitions ?? TRANSITION_LABELS);
  return keys.map(key => ({
    key,
    label: TRANSITION_LABELS[key] ?? key,
    selected: key === current
  }));
}

/** Собрать данные для интерактивного вертикального SVG-разреза здания. */
function buildCutawayDiagram(scene, sortedDesc) {
  if (!scene || !sortedDesc.length) return null;
  const W = 760;
  const bandH = 34;
  const gap = 4;
  const padX = 12;
  const padY = 8;
  const H = padY * 2 + sortedDesc.length * bandH + Math.max(0, sortedDesc.length - 1) * gap;
  const units = scene.grid?.units || "м";
  const curLvlId = canvas?.level?.id ?? scene.initialLevel?.id;

  const yByLevel = new Map();
  const floors = sortedDesc.map((lvl, idx) => {
    const y = padY + idx * (bandH + gap);
    yByLevel.set(lvl.id, { y, cy: y + bandH / 2, bottomY: y + bandH });
    const hasSurface = (scene.regions ?? []).some(r =>
      r.behaviors?.some(b => !b.disabled && b.type === "defineSurface")
      && (!r.levels?.size || r.levels.has(lvl.id))
    );
    const dark = getLevelDarkness(scene, lvl.id);
    const tokCnt = countLayerDocsOnLevel(scene, "tokens", lvl.id, { includeAllLevels: false });
    const users = game.users.filter(u => u.active && u.viewedScene === scene.id && u.viewedLevel === lvl.id);
    return {
      id: lvl.id,
      name: lvl.name || "Этаж",
      range: formatElevationRange(lvl, units),
      y,
      h: bandH,
      cy: y + bandH / 2 + 4,
      bottomY: y + bandH - 1,
      isCurrent: lvl.id === curLvlId,
      indoor: isIndoorLevel(scene, lvl.id),
      hasDark: !!dark,
      darkPct: dark ? Math.round(dark.modifier * 100) : 0,
      hasSurface,
      tokCnt,
      userCount: users.length
    };
  });

  const links = [];
  let linkCol = 0;
  for (const r of scene.regions ?? []) {
    const hasStair = r.behaviors?.some(b => !b.disabled && b.type === "changeLevel");
    if (hasStair && (r.levels?.size ?? 0) >= 2) {
      const ys = [...r.levels].map(id => yByLevel.get(id)?.cy).filter(Number.isFinite);
      if (ys.length >= 2) {
        const x = W - 44 - (linkCol % 6) * 26;
        linkCol++;
        links.push({
          id: r.id, kind: "stair", name: r.name,
          x, y1: Math.min(...ys), y2: Math.max(...ys), midY: (Math.min(...ys) + Math.max(...ys)) / 2
        });
      }
      continue;
    }
    const tp = r.behaviors?.find(b => !b.disabled && b.type === "teleportToken");
    if (tp) {
      const fromId = [...(r.levels ?? [])][0];
      const destUuid = [...(tp.system?.destinations ?? [])][0];
      let dest = null;
      if (destUuid) { try { dest = fromUuidSync(destUuid, { relative: r }); } catch {} }
      const toId = [...(dest?.levels ?? [])][0];
      const y1 = yByLevel.get(fromId)?.cy;
      const y2 = yByLevel.get(toId)?.cy;
      if (Number.isFinite(y1) && Number.isFinite(y2) && y1 !== y2) {
        const x = W - 44 - (linkCol % 6) * 26;
        linkCol++;
        links.push({
          id: r.id, kind: "portal", name: `${r.name} → ${dest?.name ?? ""}`,
          x, y1: Math.min(y1, y2), y2: Math.max(y1, y2), midY: (y1 + y2) / 2
        });
      }
    }
  }

  return { width: W, height: H, padX, barW: W - padX * 2, barX2: W - padX, floors, links };
}

/** Краткое имя документа любого слоя для таблицы Инспектора. */
function inspectorDocLabel(doc, meta) {
  if (doc.name) {
    if (meta.name === "regions" && doc.behaviors?.size) {
      const types = [...doc.behaviors].filter(b => !b.disabled).map(b => b.type).join(", ");
      return types ? `${doc.name} [${types}]` : doc.name;
    }
    return doc.name;
  }
  if (meta.name === "notes" && doc.text) return doc.text;
  if (meta.name === "drawings" && doc.text) return doc.text;
  if (meta.name === "tiles" && doc.texture?.src) {
    return doc.texture.src.split("/").pop() || `Плитка ${doc.id.slice(0, 5)}`;
  }
  if (meta.name === "walls") {
    const d = Number(doc.door) || 0;
    const cov = doc.getFlag?.(SYSTEM_ID, "cover");
    const tag = d === 2 ? "Тайная дверь" : d === 1 ? (Number(doc.ds) === 2 ? "Дверь (заперта)" : Number(doc.ds) === 1 ? "Дверь (откр.)" : "Дверь") : "Стена";
    return `${tag}${cov ? ` [${cov}]` : ""} (${Math.round(doc.c?.[0] ?? 0)}, ${Math.round(doc.c?.[1] ?? 0)})`;
  }
  if (meta.name === "lighting") return `Свет ${doc.config?.bright ?? 0}/${doc.config?.dim ?? 0}`;
  if (meta.name === "sounds") {
    const file = doc.path?.split("/").pop();
    return file ? `Звук: ${file}` : `Звук (${doc.radius ?? 0})`;
  }
  return `${meta.short} #${doc.id.slice(0, 6)}`;
}

export class SceneStudioApp extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-scene-studio",
    classes: ["vedmak", "vd-scene-studio"],
    tag: "section",
    window: {
      title: "Мастерская сцен и этажей",
      icon: "fa-solid fa-compass-drafting",
      resizable: true
    },
    position: { width: 990, height: 750 },
    actions: {
      // Шапка и режимы
      undoAction: SceneStudioApp.#onUndo,
      redoAction: SceneStudioApp.#onRedo,
      toggleCompact: SceneStudioApp.#onToggleCompact,
      switchTab: SceneStudioApp.#onSwitchTab,
      addLevel: SceneStudioApp.#onAddLevel,
      quickToggleOnion: SceneStudioApp.#onQuickToggleOnion,
      quickToggleLos3D: SceneStudioApp.#onQuickToggleLos3D,
      // Этажи и слои
      viewLevel: SceneStudioApp.#onViewLevel,
      jumpLayer: SceneStudioApp.#onJumpLayer,
      pickLevelImage: SceneStudioApp.#onPickLevelImage,
      pickLevelFogImage: SceneStudioApp.#onPickLevelFogImage,
      levelPreload: SceneStudioApp.#onLevelPreload,
      levelUp: SceneStudioApp.#onLevelUp,
      levelDown: SceneStudioApp.#onLevelDown,
      levelInitial: SceneStudioApp.#onLevelInitial,
      levelIndoor: SceneStudioApp.#onLevelIndoor,
      levelDarkCycle: SceneStudioApp.#onLevelDarkCycle,
      levelDarkReset: SceneStudioApp.#onLevelDarkReset,
      levelPull: SceneStudioApp.#onLevelPull,
      levelResetFog: SceneStudioApp.#onLevelResetFog,
      levelClone: SceneStudioApp.#onLevelClone,
      levelConfig: SceneStudioApp.#onLevelConfig,
      toggleCardCollapse: SceneStudioApp.#onToggleCardCollapse,
      levelDelete: SceneStudioApp.#onLevelDelete,
      floorControl: SceneStudioApp.#onFloorControl,
      toggleVis: SceneStudioApp.#onToggleVis,
      visPreset: SceneStudioApp.#onVisPreset,
      runBulkTransfer: SceneStudioApp.#onRunBulkTransfer,
      // Баттлмапа и режиссура
      applyStandard: SceneStudioApp.#onApplyStandard,
      applyAutoGrid: SceneStudioApp.#onApplyAutoGrid,
      startGridCalibrator: SceneStudioApp.#onStartGridCalibrator,
      applyGridCells: SceneStudioApp.#onApplyGridCells,
      setFogMode: SceneStudioApp.#onSetFogMode,
      syncFog: SceneStudioApp.#onSyncFog,
      applySceneTransition: SceneStudioApp.#onApplySceneTransition,
      toggleCalendarSync: SceneStudioApp.#onToggleCalendarSync,
      applyBuiltInState: SceneStudioApp.#onApplyBuiltInState,
      captureState: SceneStudioApp.#onCaptureState,
      applySavedState: SceneStudioApp.#onApplySavedState,
      deleteSavedState: SceneStudioApp.#onDeleteSavedState,
      saveBookmark: SceneStudioApp.#onSaveBookmark,
      goBookmark: SceneStudioApp.#onGoBookmark,
      pullBookmark: SceneStudioApp.#onPullBookmark,
      initialBookmark: SceneStudioApp.#onInitialBookmark,
      deleteBookmark: SceneStudioApp.#onDeleteBookmark,
      openEncounterBuilder: SceneStudioApp.#onOpenEncounterBuilder,
      createWaveControlled: SceneStudioApp.#onCreateWaveControlled,
      createWavePreset: SceneStudioApp.#onCreateWavePreset,
      triggerWave: SceneStudioApp.#onTriggerWave,
      deleteWave: SceneStudioApp.#onDeleteWave,
      // Кисть и пресеты
      startLightBrush: SceneStudioApp.#onStartLightBrush,
      activateWallPreset: SceneStudioApp.#onActivateWallPreset,
      applyWallPresetSelected: SceneStudioApp.#onApplyWallPresetSelected,
      startCutOpening: SceneStudioApp.#onStartCutOpening,
      placeSoundPreset: SceneStudioApp.#onPlaceSoundPreset,
      pickStampImg: SceneStudioApp.#onPickStampImg,
      clearStampImgs: SceneStudioApp.#onClearStampImgs,
      startTileBrush: SceneStudioApp.#onStartTileBrush,
      startPrefabBrush: SceneStudioApp.#onStartPrefabBrush,
      deleteWorkshopPrefab: SceneStudioApp.#onDeleteWorkshopPrefab,
      capturePrefab: SceneStudioApp.#onCapturePrefab,
      // Инспектор
      inspSelectAll: SceneStudioApp.#onInspSelectAll,
      inspSyncFromCanvas: SceneStudioApp.#onInspSyncFromCanvas,
      inspSelectOnCanvas: SceneStudioApp.#onInspSelectOnCanvas,
      inspSort: SceneStudioApp.#onInspSort,
      inspShowMore: SceneStudioApp.#onInspShowMore,
      inspBulkOp: SceneStudioApp.#onInspBulkOp,
      inspJump: SceneStudioApp.#onInspJump,
      inspOpenSheet: SceneStudioApp.#onInspOpenSheet,
      inspToggleProp: SceneStudioApp.#onInspToggleProp,
      // Конструкторы 3.0
      drawStairs: SceneStudioApp.#onDrawStairs,
      buildStairs: SceneStudioApp.#onBuildStairs,
      drawTeleport: SceneStudioApp.#onDrawTeleport,
      buildTeleport: SceneStudioApp.#onBuildTeleport,
      drawSurface: SceneStudioApp.#onDrawSurface,
      buildSurface: SceneStudioApp.#onBuildSurface,
      syncStairHoles: SceneStudioApp.#onSyncStairHoles,
      startHoleBrush: SceneStudioApp.#onStartHoleBrush,
      cutHole: SceneStudioApp.#onCutHole,
      drawTerrain: SceneStudioApp.#onDrawTerrain,
      buildTerrain: SceneStudioApp.#onBuildTerrain,
      drawAmbush: SceneStudioApp.#onDrawAmbush,
      buildAmbush: SceneStudioApp.#onBuildAmbush,
      drawHazard: SceneStudioApp.#onDrawHazard,
      buildHazard: SceneStudioApp.#onBuildHazard,
      drawLever: SceneStudioApp.#onDrawLever,
      buildLever: SceneStudioApp.#onBuildLever,
      pickRoofImage: SceneStudioApp.#onPickRoofImage,
      drawRoof: SceneStudioApp.#onDrawRoof,
      buildRoof: SceneStudioApp.#onBuildRoof,
      applyPreset: SceneStudioApp.#onApplyPreset,
      applyCustomPreset: SceneStudioApp.#onApplyCustomPreset,
      saveCustomPreset: SceneStudioApp.#onSaveCustomPreset,
      deleteCustomPreset: SceneStudioApp.#onDeleteCustomPreset,
      // Калька и 3D
      onionPreset: SceneStudioApp.#onOnionPreset,
      onionReset: SceneStudioApp.#onOnionReset,
      startDirectAlign: SceneStudioApp.#onStartDirectAlign,
      startPinAlign: SceneStudioApp.#onStartPinAlign,
      alignNudge: SceneStudioApp.#onAlignNudge,
      applyExactTex: SceneStudioApp.#onApplyExactTex,
      dropControlled: SceneStudioApp.#onDropControlled,
      previewAsToken: SceneStudioApp.#onPreviewAsToken,
      exitPreviewToken: SceneStudioApp.#onExitPreviewToken,
      // Диагностика 3.0
      toggleShowIgnored: SceneStudioApp.#onToggleShowIgnored,
      toggleIgnoreIssue: SceneStudioApp.#onToggleIgnoreIssue,
      fixIssue: SceneStudioApp.#onFixIssue,
      fixIssueItem: SceneStudioApp.#onFixIssueItem,
      fixAllSafe: SceneStudioApp.#onFixAllSafe,
      jumpIssueDoc: SceneStudioApp.#onJumpIssueDoc,
      // Импорт и миграция 2.0
      importMoveUp: SceneStudioApp.#onImportMoveUp,
      importMoveDown: SceneStudioApp.#onImportMoveDown,
      importRemove: SceneStudioApp.#onImportRemove,
      importClear: SceneStudioApp.#onImportClear,
      runImportFloors: SceneStudioApp.#onRunImportFloors,
      runMergeScenes: SceneStudioApp.#onRunMergeScenes,
      runMigrateLegacy: SceneStudioApp.#onRunMigrateLegacy,
      exportWorkshopJson: SceneStudioApp.#onExportWorkshopJson,
      importWorkshopJsonClick: SceneStudioApp.#onImportWorkshopJsonClick
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/scene-studio.hbs", scrollable: [".vd-st-scroll"] }
  };

  activeTab = "stack";
  compactMode = false;
  inspectorFilter = { level: "current", layer: "all", state: "all", query: "" };
  inspectorSort = { col: "layer", dir: 1 };
  inspectorLimit = 200;
  inspectorSelected = new Set();
  collapsedLevels = new Set();
  showIgnoredIssues = false;
  stampSrcs = [];
  alignStep = 10;
  lastLos = null;
  previewTokenId = null;
  importQueue = [];

  #hookIds = [];
  #renderTimer = null;
  #inspQueryTimer = null;
  #restoreInspCaret = null;
  #deferredAfterBlur = false;
  #lastSceneId = null;
  #cacheVer = 0;
  #auditCache = { key: "", active: [], all: [], ignoredCount: 0 };
  #legacyCache = { key: "", scan: null };

  static open({ tab = null, compact = null } = {}) {
    if (!game.user?.isGM) {
      ui.notifications.warn("Мастерская сцен доступна только ведущему.");
      return null;
    }
    if (!canvas?.scene) {
      ui.notifications.warn("Нет активной сцены на холсте.");
      return null;
    }
    const existing = foundry.applications.instances.get(SceneStudioApp.DEFAULT_OPTIONS.id);
    const app = existing ?? new SceneStudioApp();
    if (tab && VALID_TABS.has(tab)) app.activeTab = tab;
    if (typeof compact === "boolean") app.compactMode = compact;
    app.render({ force: true });
    if (app.compactMode) app.setPosition({ width: 780, height: 270 });
    return app;
  }

  static toggle(opts = {}) {
    const existing = foundry.applications.instances.get(SceneStudioApp.DEFAULT_OPTIONS.id);
    if (existing?.rendered) {
      existing.close();
      return null;
    }
    return SceneStudioApp.open(opts);
  }

  #bumpCache() {
    this.#cacheVer++;
  }

  #isEditingText() {
    const ae = document.activeElement;
    if (!ae || !this.element?.contains(ae)) return false;
    if (ae.tagName === "TEXTAREA") return true;
    if (ae.tagName === "INPUT") {
      const t = (ae.type || "text").toLowerCase();
      return t === "text" || t === "number" || t === "search";
    }
    return false;
  }

  #scheduleRefresh({ force = false } = {}) {
    if (!this.rendered) return;
    if (!force && this.#isEditingText()) {
      this.#deferredAfterBlur = true;
      return;
    }
    clearTimeout(this.#renderTimer);
    this.#renderTimer = setTimeout(() => {
      this.#renderTimer = null;
      if (this.rendered) this.render({ force: false });
    }, 95);
  }

  #bindHooks() {
    if (this.#hookIds.length) return;
    this.#lastSceneId = canvas?.scene?.id ?? null;

    this.#hookIds.push(["canvasReady", Hooks.on("canvasReady", () => {
      const sid = canvas?.scene?.id ?? null;
      if (sid !== this.#lastSceneId) {
        this.#lastSceneId = sid;
        this.inspectorSelected.clear();
        this.collapsedLevels.clear();
        this.inspectorLimit = 200;
      }
      this.#bumpCache();
      this.#scheduleRefresh({ force: true });
    })]);
    this.#hookIds.push(["vedmakLosUpdated", Hooks.on("vedmakLosUpdated", info => {
      this.lastLos = info || null;
      if (this.activeTab === "onion" || this.compactMode) this.#scheduleRefresh();
    })]);
    this.#hookIds.push(["updateScene", Hooks.on("updateScene", (sc, changed) => {
      if (sc?.id !== canvas?.scene?.id) return;
      // Пропускаем тики темноты календаря, если открыта не вкладка «Баттлмапа» и не «Компакт»
      const onlyDark = changed?.environment && Object.keys(changed).length === 1 && Object.keys(changed.environment).length === 1 && "darknessLevel" in changed.environment;
      if (onlyDark && this.activeTab !== "map" && !this.compactMode) return;
      this.#bumpCache();
      this.#scheduleRefresh();
    })]);
    for (const h of ["createLevel", "updateLevel", "deleteLevel"]) {
      this.#hookIds.push([h, Hooks.on(h, doc => {
        if (doc?.parent?.id !== canvas?.scene?.id) return;
        this.#bumpCache();
        this.#scheduleRefresh();
      })]);
    }
    this.#hookIds.push(["renderSceneControls", Hooks.on("renderSceneControls", () => {
      if (this.activeTab === "stack" || this.activeTab === "presets") this.#scheduleRefresh();
    })]);
    for (const meta of SCENE_LAYERS) {
      for (const p of ["create", "update", "delete"]) {
        this.#hookIds.push([`${p}${meta.docName}`, Hooks.on(`${p}${meta.docName}`, (doc, changed) => {
          if (doc?.parent?.id !== canvas?.scene?.id) return;
          // Движение токена по (x,y) без смены level/elevation/hidden не требует полной перерисовки Студии
          if (p === "update" && meta.docName === "Token" && changed && !("level" in changed || "elevation" in changed || "hidden" in changed || "name" in changed)) {
            return;
          }
          this.#bumpCache();
          this.#scheduleRefresh();
        })]);
      }
    }
  }

  async _onClose(options) {
    clearTimeout(this.#renderTimer);
    clearTimeout(this.#inspQueryTimer);
    this.#renderTimer = null;
    this.#inspQueryTimer = null;
    stopActiveCanvasMode();
    for (const [hook, id] of this.#hookIds) Hooks.off(hook, id);
    this.#hookIds = [];
    return super._onClose(options);
  }

  #getCachedAudit(scene) {
    if (!scene) return { active: [], all: [], ignoredCount: 0 };
    const key = `${scene.id}:${this.#cacheVer}`;
    if (this.#auditCache.key !== key) {
      const all = auditSceneLevels(scene, { includeIgnored: true });
      const active = all.filter(i => !i.ignored);
      const ignoredCount = all.length - active.length;
      this.#auditCache = { key, active, all, ignoredCount };
    }
    return this.#auditCache;
  }

  #getCachedLegacy(scene) {
    if (!scene) return { found: false, bands: [], docCount: 0, drawingStairs: 0, byLayer: {} };
    const key = `${scene.id}:${this.#cacheVer}`;
    if (this.#legacyCache.key !== key || !this.#legacyCache.scan) {
      this.#legacyCache = { key, scan: detectLegacyLevelsData(scene) };
    }
    return this.#legacyCache.scan;
  }

  #buildInspectorRows(scene, curLevelId) {
    const { level, layer, state, query } = this.inspectorFilter;
    const q = String(query ?? "").trim().toLowerCase();
    const rows = [];
    const targetLvl = level === "current" ? curLevelId : (level === "all" ? null : level);

    for (const meta of SCENE_LAYERS) {
      if (layer !== "all" && layer !== meta.name) continue;
      const col = scene[meta.collection];
      if (!col?.size) continue;
      for (const d of col) {
        if (targetLvl) {
          const match = meta.singleLevel ? tokenLevelId(d) === targetLvl : docExplicitlyOnLevel(d, targetLvl);
          if (!match) continue;
        }
        if (state === "hidden" && !d.hidden) continue;
        if (state === "locked" && !d.locked) continue;
        if (state === "doors" && (meta.name !== "walls" || !Number(d.door))) continue;
        if (state === "allLevels" && (meta.singleLevel || (d.levels?.size ?? 1) !== 0)) continue;
        const label = inspectorDocLabel(d, meta);
        if (q && !label.toLowerCase().includes(q) && !meta.label.toLowerCase().includes(q)) continue;
        const key = `${meta.docName}:${d.id}`;
        const elevNum = meta.singleLevel
          ? tokenElevation(d)
          : meta.hasElevRange
            ? (Number(d._source?.elevation?.bottom) || 0)
            : meta.hasElev ? (Number(d._source?.elevation ?? d.elevation) || 0) : -99999;
        const elev = meta.singleLevel
          ? tokenElevation(d)
          : meta.hasElevRange
            ? `${d._source?.elevation?.bottom ?? "−∞"}…${d._source?.elevation?.top ?? "+∞"}`
            : meta.hasElev ? (Number(d._source?.elevation ?? d.elevation) || 0) : "—";
        const levelsLabel = docLevelsLabel(d, scene) || "1 эт.";
        rows.push({
          key,
          docName: meta.docName,
          layerName: meta.name,
          id: d.id,
          icon: meta.icon,
          short: meta.short,
          label,
          levelsLabel,
          elev,
          elevNum,
          hasHidden: meta.hasHidden,
          hasLocked: meta.hasLocked,
          hidden: !!d.hidden,
          locked: !!d.locked,
          checked: this.inspectorSelected.has(key)
        });
      }
    }

    const { col, dir } = this.inspectorSort;
    rows.sort((a, b) => {
      if (col === "elev") return (a.elevNum - b.elevNum) * dir;
      const va = col === "name" ? a.label : col === "level" ? a.levelsLabel : a.short;
      const vb = col === "name" ? b.label : col === "level" ? b.levelsLabel : b.short;
      return String(va).localeCompare(String(vb), "ru") * dir;
    });

    const shown = Math.min(rows.length, this.inspectorLimit);
    return { total: rows.length, shown, rows: rows.slice(0, shown), hasMore: rows.length > shown };
  }

  async _prepareContext() {
    const scene = canvas?.scene ?? null;
    const curLevelId = canvas?.level?.id ?? scene?.initialLevel?.id ?? null;
    const activeLayer = ui.controls?.control?.name ?? "tokens";
    const sortedAsc = [...(scene?.levels?.sorted ?? [])];
    const sortedDesc = sortedAsc.toReversed();
    const units = scene?.grid?.units || "м";
    const gridSize = Number(scene?.grid?.size) || 100;
    const gridDist = Number(scene?.grid?.distance) || 2;
    const initId = scene?.initialLevel?.id ?? null;
    const defaultTargetId = sortedDesc.find(l => l.id !== curLevelId)?.id ?? sortedDesc[0]?.id ?? null;

    const levels = sortedDesc.map((lvl, descIdx) => {
      const ascIdx = sortedAsc.indexOf(lvl);
      const vis = lvl.visibility?.levels ?? new Set();
      const layerCounts = SCENE_LAYERS.map(m => ({
        name: m.name,
        short: m.short,
        label: m.label,
        icon: m.icon,
        count: countLayerDocsOnLevel(scene, m.collection, lvl.id, { includeAllLevels: false }),
        active: lvl.id === curLevelId && activeLayer === m.name
      }));
      const otherLevels = sortedDesc
        .filter(o => o.id !== lvl.id)
        .map(o => ({ id: o.id, name: o.name || "Этаж", checked: vis.has(o.id) }));
      const users = game.users
        .filter(u => u.active && u.viewedScene === scene.id && u.viewedLevel === lvl.id)
        .map(u => ({ name: u.name, letter: u.name[0], color: u.color.css }));
      const dark = getLevelDarkness(scene, lvl.id);
      const ctrl = getFloorControlStats(scene, lvl.id);
      return {
        id: lvl.id,
        name: lvl.name || "Этаж",
        bgSrc: lvl.background?.src || "",
        fgSrc: lvl.foreground?.src || "",
        fogSrc: lvl.fog?.src || "",
        bottom: lvl._source.elevation.bottom ?? "",
        top: lvl._source.elevation.top ?? "",
        range: formatElevationRange(lvl, units),
        isCurrent: lvl.id === curLevelId,
        isDefaultTarget: lvl.id === defaultTargetId,
        isInitial: lvl.id === initId,
        indoor: isIndoorLevel(scene, lvl.id),
        darkActive: !!dark,
        darkMode: dark?.mode ?? 0,
        darkPct: dark ? Math.round(dark.modifier * 100) : 0,
        ctrl,
        tilesAllLocked: ctrl.tilesTotal > 0 && ctrl.tilesLocked === ctrl.tilesTotal,
        lightsAnyOn: ctrl.lightsOn > 0,
        soundsAnyOn: ctrl.soundsOn > 0,
        doorsAnyOpen: ctrl.doorsOpen > 0,
        doorsAnyLocked: ctrl.doorsLocked > 0,
        npcsAnyVisible: ctrl.npcTotal > ctrl.npcHidden,
        collapsed: this.collapsedLevels.has(lvl.id),
        canUp: ascIdx < sortedAsc.length - 1,
        canDown: ascIdx > 0,
        hasBelow: ascIdx > 0,
        canDelete: sortedAsc.length > 1,
        layerCounts,
        otherLevels,
        users,
        orderNum: sortedAsc.length - descIdx
      };
    });

    const curLevel = levels.find(l => l.isCurrent) ?? levels[0] ?? null;
    const auditPack = this.#getCachedAudit(scene);
    const displayedIssues = this.showIgnoredIssues ? auditPack.all : auditPack.active;
    const safeFixableCount = auditPack.active.filter(i => i.fixable && i.safeAuto !== false && i.id !== "allLevels").length;

    const surfaceRegions = this.activeTab === "builders"
      ? (scene?.regions ?? [])
        .filter(r => r.behaviors?.some(b => !b.disabled && b.type === "defineSurface"))
        .map(r => ({
          id: r.id,
          name: r.name,
          levelsLabel: [...(r.levels ?? [])].map(id => scene.levels.get(id)?.name).filter(Boolean).join(", ") || "Все"
        }))
      : [];

    const sceneBehaviors = this.activeTab === "builders"
      ? [...(scene?.regions ?? [])].flatMap(r =>
        [...(r.behaviors ?? [])]
          .filter(b => b.type !== "toggleBehavior")
          .map(b => ({ uuid: b.uuid, label: `${r.name} → ${b.name || b.type}` }))
      )
      : [];

    const curAscIdx = sortedAsc.findIndex(l => l.id === curLevelId);
    const stairDefaultIds = new Set();
    if (curLevelId) stairDefaultIds.add(curLevelId);
    if (curAscIdx >= 0 && curAscIdx < sortedAsc.length - 1) stairDefaultIds.add(sortedAsc[curAscIdx + 1].id);
    else if (curAscIdx > 0) stairDefaultIds.add(sortedAsc[curAscIdx - 1].id);

    const onion = getOnionState();
    const curLvlDoc = scene?.levels?.get(curLevelId) ?? null;
    const curTex = curLvlDoc?._source?.textures ?? { offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, rotation: 0, fit: "fill" };
    const inspector = (scene && !this.compactMode && this.activeTab === "inspector")
      ? this.#buildInspectorRows(scene, curLevelId)
      : { total: 0, shown: 0, rows: [], hasMore: false };
    const curFloorTotal = scene && curLevelId
      ? SCENE_LAYERS.reduce((s, m) => s + countLayerDocsOnLevel(scene, m.collection, curLevelId, { includeAllLevels: false }), 0)
      : 0;
    const legacyScan = this.#getCachedLegacy(scene);
    const legacyLayersText = Object.entries(legacyScan.byLayer ?? {}).map(([k, v]) => `${k}: ${v}`).join(", ");

    const sceneTokens = this.activeTab === "onion"
      ? [...(scene?.tokens ?? [])].map(t => ({
        id: t.id,
        name: `${t.name} (${scene.levels.get(tokenLevelId(t))?.name ?? "Этаж"})`,
        isPlayer: !!t.actor?.hasPlayerOwner,
        selected: t.id === this.previewTokenId
      })).sort((a, b) => Number(b.isPlayer) - Number(a.isPlayer))
      : [];

    // Данные вкладок «Баттлмапа и режиссура» + Компактного пульта
    const needDirector = this.compactMode || this.activeTab === "map";
    const savedStates = needDirector && scene ? getSavedSceneStates(scene) : [];
    const bookmarks = needDirector && scene
      ? getCameraBookmarks(scene).map(b => ({
        ...b,
        levelName: scene.levels.get(b.levelId)?.name ?? "Этаж"
      }))
      : [];
    const waves = needDirector && scene
      ? getSceneWaves(scene).map(w => ({
        ...w,
        meta: w.mode === "preset" ? `Пресет: ${w.presetName || ""}` : `Токенов: ${(w.tokenIds ?? []).filter(id => scene.tokens.has(id)).length}`
      }))
      : [];
    const encounterPresets = this.activeTab === "map"
      ? (game.settings.get(SYSTEM_ID, "encounterPresets")?.list ?? [])
      : [];
    const detectedGrid = this.activeTab === "map" ? parseGridFromFilename(curLvlDoc?.background?.src || "") : null;
    const transitions = (this.activeTab === "map" || this.activeTab === "builders")
      ? getTransitionList(scene?._source?.transition?.type || "fade")
      : [];

    // Данные вкладки «Кисть и пресеты»
    const activeWallKey = getActiveWallPresetKey();
    const miniPrefabs = this.activeTab === "presets"
      ? allMiniPrefabs().map(p => ({ ...p, custom: !String(p.id).startsWith("builtin_") }))
      : [];

    // Сцены мира для склейки во вкладке «Импорт»
    const mergeableScenes = (this.activeTab === "import" && scene)
      ? [...(game.scenes ?? [])].filter(s => s.id !== scene.id).map(s => ({ id: s.id, name: s.name }))
      : [];

    const halfGrid = Math.max(5, Math.round(gridSize / 2));
    const alignSteps = [
      { val: 1, label: "1 px (точно)" },
      { val: 5, label: "5 px" },
      { val: 10, label: "10 px (стандарт)" },
      { val: halfGrid, label: `${halfGrid} px (полклетки)` },
      { val: gridSize, label: `${gridSize} px (клетка)` }
    ].map(s => ({ ...s, selected: Number(this.alignStep) === s.val }));

    const quickStates = WITCHER_SCENE_STATES.slice(0, 5);
    const undo = getUndoState(scene);

    return {
      tab: this.activeTab,
      compactMode: this.compactMode,
      undo,
      scene: scene ? {
        id: scene.id,
        name: scene.name,
        levelCount: sortedAsc.length,
        units,
        gridSize,
        gridDist,
        width: scene.width || 0,
        height: scene.height || 0,
        paddingPct: Math.round((Number(scene.padding) || 0) * 100),
        multi: sortedAsc.length > 1
      } : null,
      curLevelId,
      curLevel,
      curLevelName: curLvlDoc?.name ?? "",
      curTex,
      alignStep: this.alignStep,
      alignSteps,
      levels,
      cutaway: (!this.compactMode && this.activeTab === "stack") ? buildCutawayDiagram(scene, sortedDesc) : null,
      layers: SCENE_LAYERS,
      stairLevels: sortedDesc.map(l => ({ id: l.id, name: l.name, checked: stairDefaultIds.has(l.id) })),
      surfaceRegions,
      sceneBehaviors,
      hazardPresets: WITCHER_HAZARD_PRESETS,
      presets: Object.entries(BUILDING_PRESETS).map(([key, p]) => ({ key, label: p.label })),
      customPresets: this.activeTab === "builders" ? getCustomPresets() : [],
      // Баттлмапа и режиссура
      detectedGrid,
      gridCols: detectedGrid?.cols ?? Math.max(4, Math.round((scene?.width || 2000) / gridSize)),
      gridRows: detectedGrid?.rows ?? Math.max(4, Math.round((scene?.height || 1500) / gridSize)),
      fogMode: Number(scene?.fog?.mode ?? 1),
      transitions,
      calendarSynced: scene ? isSceneCalendarSynced(scene) : false,
      builtInStates: WITCHER_SCENE_STATES,
      quickStates,
      savedStates,
      bookmarks,
      waves,
      hasDirectorPills: bookmarks.length > 0 || waves.length > 0,
      encounterPresets,
      // Кисть и пресеты
      lightPresets: WITCHER_LIGHT_PRESETS,
      wallPresets: WITCHER_WALL_PRESETS.map(p => ({ ...p, active: p.key === activeWallKey })),
      soundPresets: WITCHER_SOUND_PRESETS,
      miniPrefabs,
      stampSrcsText: this.stampSrcs.join(", "),
      // Калька и 3D
      onion,
      onionDiff: onion.ghostBgBlend === "difference",
      onionPresets: Object.entries(ONION_PRESETS).map(([key, p]) => ({ key, label: p.label })),
      onionPct: Math.round(onion.opacity * 100),
      ghostBgPct: Math.round(onion.ghostBgOpacity * 100),
      lastLos: this.lastLos,
      sceneTokens,
      previewTokenId: this.previewTokenId,
      ghostOptions: [
        { id: "below", label: "Этаж ниже текущего", selected: onion.ghostLevelId === "below" },
        { id: "above", label: "Этаж выше текущего", selected: onion.ghostLevelId === "above" },
        { id: "all", label: "Все остальные этажи", selected: onion.ghostLevelId === "all" },
        { id: "none", label: "Не показывать", selected: onion.ghostLevelId === "none" },
        ...sortedDesc.map(l => ({ id: l.id, label: `Этаж: ${l.name}`, selected: onion.ghostLevelId === l.id }))
      ],
      // Инспектор
      inspector,
      inspectorFilter: this.inspectorFilter,
      inspectorSelectedCount: this.inspectorSelected.size,
      // Диагностика
      issues: displayedIssues,
      issueCount: auditPack.active.length,
      ignoredCount: auditPack.ignoredCount,
      showIgnoredIssues: this.showIgnoredIssues,
      safeFixableCount,
      // Импорт
      importQueue: this.importQueue.map((it, idx) => ({
        idx,
        num: idx + 1,
        name: it.name,
        kind: it.dd2vtt ? `dd2vtt (${it.dd2vtt.segmentCount ?? it.dd2vtt.walls.length} ст., ${it.dd2vtt.lights.length} св.)` : (it.isVideo ? "Видео" : "Изображение"),
        indoor: it.indoor,
        canUp: idx > 0,
        canDown: idx < this.importQueue.length - 1
      })),
      mergeableScenes,
      legacyScan,
      legacyLayersText,
      tabs: [
        { id: "stack", label: "Разрез и слои", icon: "fa-solid fa-layer-group", active: this.activeTab === "stack", badge: sortedAsc.length > 1 ? String(sortedAsc.length) : "" },
        { id: "map", label: "Баттлмапа", icon: "fa-solid fa-clapperboard", active: this.activeTab === "map", badge: "" },
        { id: "presets", label: "Кисть и пресеты", icon: "fa-solid fa-paintbrush", active: this.activeTab === "presets", badge: activeWallKey ? "•" : "" },
        { id: "inspector", label: "Инспектор", icon: "fa-solid fa-list-check", active: this.activeTab === "inspector", badge: curFloorTotal ? String(curFloorTotal) : "" },
        { id: "builders", label: "Конструкторы", icon: "fa-solid fa-compass-drafting", active: this.activeTab === "builders", badge: "" },
        { id: "onion", label: "Калька", icon: "fa-solid fa-clone", active: this.activeTab === "onion", badge: onion.enabled ? "ВКЛ" : "" },
        { id: "audit", label: "Диагностика", icon: "fa-solid fa-stethoscope", active: this.activeTab === "audit", badge: auditPack.active.length ? String(auditPack.active.length) : "" },
        { id: "import", label: "Импорт", icon: "fa-solid fa-file-import", active: this.activeTab === "import", badge: legacyScan.found ? "!" : "" }
      ]
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#bindHooks();
    const el = this.element;
    const scene = canvas?.scene;
    if (!el || !scene) return;

    // Отложенный рендер после потери фокуса из текстового поля
    if (!el.dataset.vdFocusBound) {
      el.dataset.vdFocusBound = "1";
      el.addEventListener("focusout", () => {
        if (this.#deferredAfterBlur && !this.#isEditingText()) {
          this.#deferredAfterBlur = false;
          this.#scheduleRefresh({ force: true });
        }
      });
    }

    // 1. Инлайн-правка названия и высот этажа (с автосинхронизацией служебных регионов!)
    el.querySelectorAll(".vd-st-lvl-name[data-level-id]").forEach(inp => {
      inp.addEventListener("change", async () => {
        const lvl = scene.levels.get(inp.dataset.levelId);
        const next = inp.value.trim();
        if (lvl && next && next !== lvl.name) {
          await runWithSceneUndo(scene, `Имя этажа «${next}»`, ["Level"], () => lvl.update({ name: next }));
        }
      });
    });
    el.querySelectorAll(".vd-st-elev-in[data-level-id]").forEach(inp => {
      inp.addEventListener("change", async () => {
        const lid = inp.dataset.levelId;
        const lvl = scene.levels.get(lid);
        if (!lvl) return;
        const card = inp.closest(".vd-st-card");
        const read = k => {
          const v = card?.querySelector(`.vd-st-elev-in[data-field="${k}"]`)?.value?.trim() ?? "";
          return v === "" ? null : Number(v);
        };
        const bottom = read("bottom"), top = read("top");
        if ([bottom, top].some(v => v !== null && !Number.isFinite(v))) return this.render();
        if ((bottom ?? -Infinity) > (top ?? Infinity)) {
          ui.notifications.warn("Низ этажа выше верха — высота не изменена.");
          return this.render();
        }
        await runWithSceneUndo(scene, `Высоты этажа «${lvl.name}»`, ["Level", "Region"], async () => {
          await lvl.update({ elevation: { bottom, top } });
          await syncBoundRegionsElevation(scene, lvl.id, { bottom, top });
        });
      });
    });

    // 2. Drag-and-Drop перестановка этажей
    let draggedId = null;
    el.querySelectorAll(".vd-st-card[data-level-id]").forEach(card => {
      card.addEventListener("dragstart", ev => {
        if (ev.target?.closest?.("input, button, select")) { ev.preventDefault(); return; }
        draggedId = card.dataset.levelId;
        card.classList.add("dragging");
        ev.dataTransfer?.setData("text/plain", draggedId);
      });
      card.addEventListener("dragend", () => {
        draggedId = null;
        el.querySelectorAll(".vd-st-card.drag-over, .vd-st-card.dragging").forEach(c => c.classList.remove("drag-over", "dragging"));
      });
      card.addEventListener("dragover", ev => {
        if (!draggedId || card.dataset.levelId === draggedId) return;
        ev.preventDefault();
        card.classList.add("drag-over");
      });
      card.addEventListener("dragleave", () => card.classList.remove("drag-over"));
      card.addEventListener("drop", async ev => {
        ev.preventDefault();
        card.classList.remove("drag-over");
        const targetId = card.dataset.levelId;
        if (!draggedId || !targetId || draggedId === targetId) return;
        await this.#reorderLevelDrag(scene, draggedId, targetId);
      });
    });

    // 3. Фильтры Инспектора (с debounce и восстановлением фокуса/каретки на поиске!)
    const bindInspSel = (sel, key) => {
      const node = el.querySelector(sel);
      if (!node) return;
      node.addEventListener("change", () => {
        this.inspectorFilter[key] = node.value;
        this.inspectorLimit = 200;
        this.render({ force: false });
      });
    };
    bindInspSel('select[name="inspLevel"]', "level");
    bindInspSel('select[name="inspLayer"]', "layer");
    bindInspSel('select[name="inspState"]', "state");

    const qInput = el.querySelector('input[name="inspQuery"]');
    if (qInput) {
      if (this.#restoreInspCaret) {
        const { s, e } = this.#restoreInspCaret;
        this.#restoreInspCaret = null;
        qInput.focus();
        try { qInput.setSelectionRange(s, e); } catch {}
      }
      qInput.addEventListener("input", () => {
        this.inspectorFilter.query = qInput.value;
        this.inspectorLimit = 200;
        clearTimeout(this.#inspQueryTimer);
        this.#inspQueryTimer = setTimeout(() => {
          this.#inspQueryTimer = null;
          this.#restoreInspCaret = { s: qInput.selectionStart ?? qInput.value.length, e: qInput.selectionEnd ?? qInput.value.length };
          this.render({ force: false });
        }, 180);
      });
    }
    el.querySelectorAll('input[name="inspPick"]').forEach(chk => {
      chk.addEventListener("change", () => {
        if (chk.checked) this.inspectorSelected.add(chk.value);
        else this.inspectorSelected.delete(chk.value);
        const cntEl = el.querySelector(".vd-st-insp-sel");
        if (cntEl) cntEl.textContent = `Выбрано: ${this.inspectorSelected.size}`;
      });
    });

    // 4. Ползунки темноты этажей и прозрачности крыши во вкладке «Конструкторы»
    el.querySelectorAll(".vd-st-dark-range[data-level-id]").forEach(rng => {
      rng.addEventListener("input", () => {
        const out = rng.closest(".vd-st-dark-row")?.querySelector(".vd-st-dark-val");
        if (out) out.textContent = `${rng.value}%`;
      });
      rng.addEventListener("change", async () => {
        const lvl = scene.levels.get(rng.dataset.levelId);
        const mode = Number(rng.closest(".vd-st-dark-row")?.querySelector(".vd-st-dark-mode")?.value ?? 0);
        if (lvl) await setLevelDarkness(lvl, { mode, modifier: Number(rng.value) / 100 });
      });
    });
    el.querySelectorAll(".vd-st-dark-mode[data-level-id]").forEach(sel => {
      sel.addEventListener("change", async () => {
        const lvl = scene.levels.get(sel.dataset.levelId);
        const rng = sel.closest(".vd-st-dark-row")?.querySelector(".vd-st-dark-range");
        if (lvl) await setLevelDarkness(lvl, { mode: Number(sel.value), modifier: Number(rng?.value ?? 75) / 100 });
      });
    });
    const roofRng = el.querySelector('input[name="roofAlpha"]');
    if (roofRng) {
      roofRng.addEventListener("input", () => {
        const out = el.querySelector(".vd-st-roof-a");
        if (out) out.textContent = `${roofRng.value}%`;
      });
    }

    // 5. Контролы «Кальки 2.0» и Подгонки фонов
    const onEnabled = el.querySelector('input[name="onionEnabled"]');
    if (onEnabled) {
      onEnabled.addEventListener("change", () => {
        setOnionState({ enabled: onEnabled.checked });
        this.render({ force: false });
      });
    }
    const onOpacity = el.querySelector('input[name="onionOpacity"]');
    if (onOpacity) {
      onOpacity.addEventListener("input", () => {
        const pct = Number(onOpacity.value) || 55;
        const out = el.querySelector(".vd-st-op-val");
        if (out) out.textContent = `${pct}%`;
        setOnionState({ opacity: pct / 100 });
      });
    }
    const onGhost = el.querySelector('select[name="onionGhost"]');
    if (onGhost) onGhost.addEventListener("change", () => setOnionState({ ghostLevelId: onGhost.value }));
    const onGhostBg = el.querySelector('input[name="onionGhostBg"]');
    if (onGhostBg) {
      onGhostBg.addEventListener("change", () => {
        setOnionState({ enabled: true, ghostBg: onGhostBg.checked });
        this.render({ force: false });
      });
    }
    const onDiff = el.querySelector('input[name="onionDiffBlend"]');
    if (onDiff) {
      onDiff.addEventListener("change", () => {
        setOnionState({ enabled: true, ghostBg: true, ghostBgBlend: onDiff.checked ? "difference" : "normal" });
      });
    }
    const onAltClone = el.querySelector('input[name="onionAltClone"]');
    if (onAltClone) {
      onAltClone.addEventListener("change", () => {
        setOnionState({ enabled: true, altClone: onAltClone.checked });
      });
    }
    const onGhostBgOp = el.querySelector('input[name="onionGhostBgOp"]');
    if (onGhostBgOp) {
      onGhostBgOp.addEventListener("input", () => {
        const pct = Number(onGhostBgOp.value) || 42;
        const out = el.querySelector(".vd-st-bgop-val");
        if (out) out.textContent = `${pct}%`;
        setOnionState({ ghostBgOpacity: pct / 100 });
      });
    }
    el.querySelectorAll("input[data-onion-layer]").forEach(chk => {
      chk.addEventListener("change", () => setOnionState({ layers: { [chk.dataset.onionLayer]: chk.checked } }));
    });
    const stepSel = el.querySelector('select[name="alignStep"]');
    if (stepSel) stepSel.addEventListener("change", () => { this.alignStep = Number(stepSel.value) || 10; });

    // Поле пула картинок для кисти декора
    const stampInp = el.querySelector('input[name="stampSrcs"]');
    if (stampInp) {
      stampInp.addEventListener("change", () => {
        this.stampSrcs = stampInp.value.split(",").map(s => s.trim()).filter(Boolean);
      });
    }

    // 6. Загрузка файлов и Drag-and-Drop во вкладке «Импорт»
    const pushFiles = async files => {
      for (const f of files) {
        const isVtt = /\.(dd2vtt|uvtt|json)$/i.test(f.name);
        const isVideo = /\.(webm|mp4)$/i.test(f.name) || (f.type || "").startsWith("video/");
        const cleanName = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || `Этаж ${this.importQueue.length + 1}`;
        if (isVtt) {
          try {
            const txt = await f.text();
            const dd2vtt = parseDd2vtt(txt);
            this.importQueue.push({ name: cleanName, file: f, dd2vtt, indoor: true, isVideo: false });
          } catch (err) {
            ui.notifications.error(`Ошибка разбора «${f.name}»: ${err.message}`);
          }
        } else {
          this.importQueue.push({ name: cleanName, file: f, dd2vtt: null, indoor: true, isVideo });
        }
      }
      this.render({ force: false });
    };
    const fileInput = el.querySelector('input[name="importFiles"]');
    if (fileInput) {
      fileInput.addEventListener("change", () => pushFiles([...(fileInput.files ?? [])]));
    }
    const dz = el.querySelector(".vd-st-dropzone");
    if (dz) {
      dz.addEventListener("dragover", ev => { ev.preventDefault(); dz.classList.add("drag-over"); });
      dz.addEventListener("dragleave", () => dz.classList.remove("drag-over"));
      dz.addEventListener("drop", ev => {
        ev.preventDefault();
        dz.classList.remove("drag-over");
        const files = [...(ev.dataTransfer?.files ?? [])];
        if (files.length) pushFiles(files);
      });
    }
    el.querySelectorAll("input[data-imp-name]").forEach(inp => {
      inp.addEventListener("change", () => {
        const i = Number(inp.dataset.impName);
        if (this.importQueue[i]) this.importQueue[i].name = inp.value.trim() || this.importQueue[i].name;
      });
    });
    el.querySelectorAll("input[data-imp-indoor]").forEach(chk => {
      chk.addEventListener("change", () => {
        const i = Number(chk.dataset.impIndoor);
        if (this.importQueue[i]) this.importQueue[i].indoor = chk.checked;
      });
    });
    const jsonFile = el.querySelector('input[name="workshopJsonFile"]');
    if (jsonFile) {
      jsonFile.addEventListener("change", async () => {
        const f = jsonFile.files?.[0];
        if (!f) return;
        try {
          const res = await importWorkshopJson(await f.text());
          ui.notifications.info(`Импортировано: мини-префабов ${res.prefabs}, шаблонов зданий ${res.buildings}.`);
          this.render({ force: false });
        } catch (err) {
          ui.notifications.error(`Ошибка импорта JSON: ${err.message}`);
        }
        jsonFile.value = "";
      });
    }
  }

  /** Перестановка этажей перетаскиванием с пересчётом высот, сдвигом объектов и Undo. */
  async #reorderLevelDrag(scene, draggedId, targetId) {
    const origFirst = scene.levels.sorted[0];
    const startBottom = Number.isFinite(origFirst?._source?.elevation?.bottom) ? origFirst._source.elevation.bottom : 0;
    const desc = [...scene.levels.sorted].toReversed();
    const fromIdx = desc.findIndex(l => l.id === draggedId);
    const toIdx = desc.findIndex(l => l.id === targetId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const [moved] = desc.splice(fromIdx, 1);
    desc.splice(toIdx, 0, moved);
    const asc = desc.toReversed();

    await runWithSceneUndo(scene, "Перестановка этажей", ALL_EMBEDDED_DOCS, async () => {
      let cursor = startBottom;
      const updates = [];
      const shifts = [];
      for (let i = 0; i < asc.length; i++) {
        const l = asc[i];
        const oldBase = Number.isFinite(l._source.elevation.bottom) ? l._source.elevation.bottom : (l.elevation.base || 0);
        const rb = l._source.elevation.bottom, rt = l._source.elevation.top;
        const isLastOpenTop = i === asc.length - 1 && rt === null;
        const span = (Number.isFinite(rb) && Number.isFinite(rt) && rt > rb) ? (rt - rb) : 4;
        const nextB = cursor;
        const nextT = isLastOpenTop ? null : cursor + span;
        cursor = isLastOpenTop ? cursor + span : nextT;
        updates.push({ _id: l.id, elevation: { bottom: nextB, top: nextT }, sort: (i + 1) * CONST.SORT_INTEGER_DENSITY });
        if (nextB !== oldBase) shifts.push([l.id, nextB - oldBase]);
      }
      await scene.updateEmbeddedDocuments("Level", updates);
      for (const [lid, delta] of shifts) await shiftLevelObjects(scene, lid, delta);
      for (const u of updates) await syncBoundRegionsElevation(scene, u._id, u.elevation);
    });
    ui.notifications.info("Порядок этажей обновлён со сдвигом высот объектов.");
  }

  /* ------------------------------ Шапка: Undo/Redo, Компакт, Вкладки ------------------------------ */

  static async #onUndo() {
    if (!canvas?.scene) return;
    await undoSceneAction(canvas.scene);
    this.#bumpCache();
    this.render({ force: false });
  }

  static async #onRedo() {
    if (!canvas?.scene) return;
    await redoSceneAction(canvas.scene);
    this.#bumpCache();
    this.render({ force: false });
  }

  static #onToggleCompact() {
    this.compactMode = !this.compactMode;
    this.render({ force: false });
    this.setPosition(this.compactMode ? { width: 780, height: 270 } : { width: 990, height: 750 });
  }

  static #onSwitchTab(event, target) {
    const id = target?.dataset?.tab;
    if (!id || id === this.activeTab || !VALID_TABS.has(id)) return;
    this.activeTab = id;
    this.render({ force: false });
  }

  static #onQuickToggleOnion() {
    toggleOnion();
    this.render({ force: false });
  }

  static #onQuickToggleLos3D() {
    const res = toggleLos3D();
    this.lastLos = res || null;
    this.render({ force: false });
  }

  /* ------------------------------ Вкладка 1: Разрез и слои ------------------------------ */

  static async #onAddLevel() {
    const scene = canvas?.scene;
    if (!scene || !game.user.isGM) return;
    const above = nextLevelElevation(scene, 1);
    const below = nextLevelElevation(scene, -1);
    const units = scene.grid?.units || "м";
    const res = await DialogV2.wait({
      window: { title: "Добавить этаж сцены", icon: "fa-solid fa-layer-group" },
      classes: ["vedmak", "vedmak-dialog", "vd-lvl-dlg"],
      position: { width: 410 },
      content: `<div class="vd-ld-head">
        <span class="vd-ld-ico"><i class="fa-solid fa-plus"></i></span>
        <div class="vd-ld-htext"><b>Новый этаж</b><small>Высоты и сквозная видимость рассчитываются автоматически</small></div>
      </div>
      <div class="vd-ld-body">
        <div class="vd-ld-panel">
          <label class="vd-ld-row"><span class="vd-ld-cap">Название</span><input type="text" name="name" value="Этаж ${scene.levels.size + 1}" required></label>
          <label class="vd-ld-row"><span class="vd-ld-cap">Положение</span>
            <select name="dir">
              <option value="1" selected>Выше всех (${above.bottom}…${above.top} ${esc(units)})</option>
              <option value="-1">Ниже всех (${below.bottom}…${below.top} ${esc(units)})</option>
            </select>
          </label>
          <label class="vd-ld-row"><span class="vd-ld-cap">Высота (${esc(units)})</span><input type="number" name="height" value="${Math.max(1, above.top - above.bottom)}" min="1" step="1"></label>
        </div>
        <div class="vd-ld-panel vd-ld-checks">
          <label class="vd-ld-check"><input type="checkbox" name="seeBelow" checked><span>Видеть этаж ниже</span></label>
          <label class="vd-ld-check"><input type="checkbox" name="indoor"><span>Помещение / укрытие от погоды</span></label>
          <label class="vd-ld-check"><input type="checkbox" name="cellarDark"><span>Тёмный подвал (локальная тьма 85%)</span></label>
        </div>
      </div>`,
      buttons: [
        { action: "ok", label: "Создать", default: true, callback: (_e, b) => ({
          name: b.form.elements.name.value.trim() || `Этаж ${scene.levels.size + 1}`,
          dir: Number(b.form.elements.dir.value) || 1,
          height: Math.max(1, Number(b.form.elements.height.value) || 4),
          seeBelow: !!b.form.elements.seeBelow.checked,
          indoor: !!b.form.elements.indoor.checked,
          cellarDark: !!b.form.elements.cellarDark.checked
        }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!res || res === "cancel") return;
    let created = null;
    await runWithSceneUndo(scene, `Новый этаж «${res.name}»`, ["Level", "Region"], async () => {
      const auto = nextLevelElevation(scene, res.dir);
      const bottom = res.dir >= 0 ? auto.bottom : (auto.top - res.height);
      const top = res.dir >= 0 ? (auto.bottom + res.height) : auto.top;
      const topRef = scene.levels.sorted.at(-1);
      const [c] = await scene.createEmbeddedDocuments("Level", [{
        name: res.name,
        elevation: { bottom, top },
        sort: auto.sort,
        visibility: { levels: res.seeBelow && res.dir >= 0 && topRef ? [topRef.id] : [] }
      }]);
      created = c;
      if (created && res.indoor) await setLevelIndoor(created, true, { withRegion: true });
      if (created && res.cellarDark) await setLevelDarkness(created, { mode: 0, modifier: 0.85 });
    });
    if (created) await scene.view({ level: created.id });
  }

  static async #onViewLevel(event, target) {
    const levelId = target?.dataset?.levelId ?? target?.closest("[data-level-id]")?.dataset?.levelId;
    if (levelId && canvas?.scene && levelId !== canvas.level?.id) {
      await canvas.scene.view({ level: levelId });
    }
  }

  static async #onJumpLayer(event, target) {
    const levelId = target?.dataset?.levelId ?? target?.closest("[data-level-id]")?.dataset?.levelId;
    const layerName = target?.dataset?.layer;
    if (!canvas?.scene || !layerName || !LAYER_BY_NAME[layerName]) return;
    if (levelId && levelId !== canvas.level?.id) {
      await canvas.scene.view({ level: levelId });
      await waitCanvasReady();
    }
    if (ui.controls?.controls?.[layerName]) {
      await ui.controls.activate({ control: layerName, tool: "select" });
    }
  }

  static #onPickLevelImage(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    const lvl = id ? canvas?.scene?.levels?.get(id) : null;
    if (!lvl) return;
    const field = event.shiftKey || target?.dataset?.imgField === "foreground" ? "foreground" : "background";
    const FP = getFilePickerCls();
    new FP({
      type: "imagevideo",
      current: lvl[field]?.src || "",
      callback: async path => {
        await lvl.update({ [`${field}.src`]: path || null });
        ui.notifications.info(`${field === "foreground" ? "Передний план" : "Фон"} этажа «${lvl.name}» обновлён.`);
      }
    }).render({ force: true });
  }

  static async #onPickLevelFogImage(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    const lvl = id ? canvas?.scene?.levels?.get(id) : null;
    if (!lvl) return;
    if (event.shiftKey) {
      await lvl.update({ "fog.src": null });
      ui.notifications.info(`Картинка тумана этажа «${lvl.name}» снята.`);
      return;
    }
    const FP = getFilePickerCls();
    new FP({
      type: "imagevideo",
      current: lvl.fog?.src || "",
      callback: async path => {
        await lvl.update({ "fog.src": path || null });
        ui.notifications.info(`Изображение тумана этажа «${lvl.name}» обновлено.`);
      }
    }).render({ force: true });
  }

  static async #onLevelPreload(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    if (id && canvas?.scene) await preloadLevelForAll(canvas.scene, id);
  }

  static async #onLevelUp(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    if (id && canvas?.scene) {
      await runWithSceneUndo(canvas.scene, "Поднять этаж", ALL_EMBEDDED_DOCS, () => SceneNexus.swapLevels(canvas.scene, id, 1));
    }
  }

  static async #onLevelDown(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    if (id && canvas?.scene) {
      await runWithSceneUndo(canvas.scene, "Опустить этаж", ALL_EMBEDDED_DOCS, () => SceneNexus.swapLevels(canvas.scene, id, -1));
    }
  }

  static async #onLevelInitial(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    if (id && canvas?.scene) {
      await canvas.scene.update({ initialLevel: id });
      ui.notifications.info(`Стартовый этаж: «${canvas.scene.levels.get(id)?.name ?? ""}».`);
    }
  }

  static async #onLevelIndoor(event, target) {
    const id = target?.dataset?.levelId ?? target?.closest("[data-level-id]")?.dataset?.levelId;
    const scene = canvas?.scene;
    const lvl = id ? scene?.levels?.get(id) : null;
    if (!lvl) return;
    await setLevelIndoor(lvl, !isIndoorLevel(scene, lvl.id), { withRegion: true });
    this.render({ force: false });
  }

  static async #onLevelDarkCycle(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    const scene = canvas?.scene;
    const lvl = id ? scene?.levels?.get(id) : null;
    if (!lvl) return;
    const cur = getLevelDarkness(scene, lvl.id);
    if (!cur) {
      await setLevelDarkness(lvl, { mode: 0, modifier: 0.55 });
      ui.notifications.info(`Этаж «${lvl.name}»: сумрак (55%).`);
    } else if (cur.modifier < 0.8) {
      await setLevelDarkness(lvl, { mode: 0, modifier: 0.95 });
      ui.notifications.info(`Этаж «${lvl.name}»: кромешная тьма (95%).`);
    } else {
      await setLevelDarkness(lvl, null);
      ui.notifications.info(`Этаж «${lvl.name}»: общая освещённость сцены.`);
    }
    this.render({ force: false });
  }

  static async #onLevelDarkReset(event, target) {
    const id = target?.dataset?.levelId;
    const lvl = id ? canvas?.scene?.levels?.get(id) : null;
    if (!lvl) return;
    await setLevelDarkness(lvl, null);
    ui.notifications.info(`Этаж «${lvl.name}» возвращён к общей темноте сцены.`);
    this.render({ force: false });
  }

  static #onLevelPull(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    const lvl = id ? canvas?.scene?.levels?.get(id) : null;
    if (!lvl) return;
    canvas.scene.pullUsers(game.users, { level: lvl.id });
    ui.notifications.info(`Все игроки переведены на этаж «${lvl.name}».`);
  }

  static async #onLevelResetFog(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    const scene = canvas?.scene;
    const lvl = id ? scene?.levels?.get(id) : null;
    if (!lvl) return;
    const ok = await DialogV2.confirm({
      window: { title: `Сбросить туман этажа «${lvl.name}»?`, icon: "fa-solid fa-smog" },
      classes: ["vedmak", "vedmak-dialog", "vd-lvl-dlg"],
      position: { width: 390 },
      content: `<div class="vd-ld-head">
        <span class="vd-ld-ico"><i class="fa-solid fa-smog"></i></span>
        <div class="vd-ld-htext"><b>Сброс тумана войны</b><small>${esc(lvl.name)}</small></div>
      </div>
      <div class="vd-ld-body"><div class="vd-ld-panel">
        <p class="vd-ld-note">Очистить исследованный туман войны только на этаже <b>${esc(lvl.name)}</b>? Остальные этажи сцены не будут затронуты.</p>
      </div></div>`
    });
    if (!ok) return;
    await resetLevelFog(scene, lvl.id);
    ui.notifications.info(`Туман войны на этаже «${lvl.name}» сброшен.`);
  }

  static async #onLevelClone(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    const scene = canvas?.scene;
    const lvl = id ? scene?.levels?.get(id) : null;
    if (!lvl) return;
    const defaultCopy = new Set(["walls", "lighting", "tiles", "regions"]);
    const checks = SCENE_LAYERS.map(m => {
      const cnt = countLayerDocsOnLevel(scene, m.collection, lvl.id, { includeAllLevels: false });
      return `<label class="vd-ld-check"><input type="checkbox" name="layer" value="${m.name}" ${defaultCopy.has(m.name) && cnt > 0 ? "checked" : ""}><span>${esc(m.label)} (${cnt})</span></label>`;
    }).join("");
    const res = await DialogV2.wait({
      window: { title: `Клонировать «${lvl.name}»`, icon: "fa-solid fa-clone" },
      classes: ["vedmak", "vedmak-dialog", "vd-lvl-dlg"],
      position: { width: 430 },
      content: `<div class="vd-ld-head">
        <span class="vd-ld-ico"><i class="fa-solid fa-clone"></i></span>
        <div class="vd-ld-htext"><b>Клонирование этажа</b><small>Источник: ${esc(lvl.name)} · высоты объектов сдвинутся автоматически</small></div>
      </div>
      <div class="vd-ld-body">
        <div class="vd-ld-panel">
          <label class="vd-ld-row"><span class="vd-ld-cap">Название</span><input type="text" name="name" value="${esc(lvl.name)} (копия)" required></label>
          <label class="vd-ld-row"><span class="vd-ld-cap">Положение</span>
            <select name="dir"><option value="1" selected>Выше всех</option><option value="-1">Ниже всех</option></select>
          </label>
          <label class="vd-ld-check"><input type="checkbox" name="seeBelow" checked><span>Видеть исходный этаж снизу</span></label>
        </div>
        <div class="vd-ld-panel">
          <div class="vd-ld-sec">Скопировать слои</div>
          <div class="vd-ld-grid">${checks}</div>
        </div>
      </div>`,
      buttons: [
        { action: "ok", label: "Клонировать", default: true, callback: (_e, b) => ({
          name: b.form.elements.name.value.trim(),
          dir: Number(b.form.elements.dir.value) || 1,
          seeBelow: !!b.form.elements.seeBelow.checked,
          layers: [...b.form.querySelectorAll('input[name="layer"]:checked')].map(el => el.value)
        }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!res || res === "cancel") return;
    let created = null;
    await runWithSceneUndo(scene, `Клон этажа «${lvl.name}»`, ALL_EMBEDDED_DOCS, async () => {
      created = await cloneLevelWithLayers(scene, lvl, res);
    });
    if (created) {
      await scene.view({ level: created.id });
      ui.notifications.info(`Создан этаж «${created.name}».`);
    }
  }

  static #onLevelConfig(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    canvas?.scene?.levels?.get(id)?.sheet?.render(true);
  }

  static #onToggleCardCollapse(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    if (!id) return;
    if (this.collapsedLevels.has(id)) this.collapsedLevels.delete(id);
    else this.collapsedLevels.add(id);
    this.render({ force: false });
  }

  static async #onLevelDelete(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    const scene = canvas?.scene;
    const lvl = id ? scene?.levels?.get(id) : null;
    if (!lvl || scene.levels.size <= 1) return;
    const total = SCENE_LAYERS.reduce((s, m) => s + countLayerDocsOnLevel(scene, m.collection, lvl.id, { includeAllLevels: false }), 0);
    const ok = await DialogV2.confirm({
      window: { title: `Удалить этаж «${lvl.name}»?`, icon: "fa-solid fa-trash" },
      classes: ["vedmak", "vedmak-dialog", "vd-lvl-dlg"],
      position: { width: 390 },
      content: `<div class="vd-ld-head">
        <span class="vd-ld-ico danger"><i class="fa-solid fa-trash"></i></span>
        <div class="vd-ld-htext"><b>Удаление этажа</b><small>${esc(lvl.name)}</small></div>
      </div>
      <div class="vd-ld-body"><div class="vd-ld-panel">
        <p class="vd-ld-note">Удалить этаж <b>${esc(lvl.name)}</b>?${total ? ` На нём находится объектов: <b>${total}</b>.` : ""} Служебные регионы погоды/тьмы этого этажа удалятся автоматически.</p>
      </div></div>`
    });
    if (!ok) return;
    await runWithSceneUndo(scene, `Удаление этажа «${lvl.name}»`, ["Level", "Region"], async () => {
      await cleanupLevelServiceRegions(scene, lvl.id);
      await scene.deleteEmbeddedDocuments("Level", [lvl.id]);
    });
  }

  static async #onFloorControl(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    const op = target?.dataset?.op;
    const scene = canvas?.scene;
    if (!scene || !id || !op) return;
    let n = 0;
    await runWithSceneUndo(scene, `Пульт этажа (${op})`, ["Tile", "Drawing", "AmbientLight", "AmbientSound", "Wall", "Token"], async () => {
      n = await bulkFloorControl(scene, id, op);
    });
    const lvlName = scene.levels.get(id)?.name ?? "";
    if (n) ui.notifications.info(`Этаж «${lvlName}»: обновлено объектов — ${n}.`);
    else ui.notifications.info(`На этаже «${lvlName}» нет объектов для этого действия.`);
    this.render({ force: false });
  }

  static async #onToggleVis(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    const visId = target?.dataset?.visId;
    const lvl = id ? canvas?.scene?.levels?.get(id) : null;
    if (!lvl || !visId) return;
    const next = new Set(lvl._source.visibility?.levels ?? []);
    if (next.has(visId)) next.delete(visId);
    else next.add(visId);
    await lvl.update({ "visibility.levels": [...next] });
  }

  static async #onVisPreset(event, target) {
    const id = target?.closest("[data-level-id]")?.dataset?.levelId;
    const mode = target?.dataset?.mode;
    const scene = canvas?.scene;
    const lvl = id ? scene?.levels?.get(id) : null;
    if (!lvl) return;
    const sorted = scene.levels.sorted;
    const idx = sorted.indexOf(lvl);
    let ids = [];
    if (mode === "below" && idx > 0) ids = [sorted[idx - 1].id];
    else if (mode === "allBelow" && idx > 0) ids = sorted.slice(0, idx).map(l => l.id);
    await lvl.update({ "visibility.levels": ids });
  }

  static async #onRunBulkTransfer() {
    const scene = canvas?.scene;
    if (!scene) return;
    const el = this.element;
    const fromId = el.querySelector('select[name="bulkFrom"]')?.value;
    const toId = el.querySelector('select[name="bulkTo"]')?.value;
    const mode = el.querySelector('select[name="bulkMode"]')?.value || "copy";
    const pickedLayers = [...el.querySelectorAll('input[name="bulkLayer"]:checked')].map(c => c.value);
    if (!fromId || !toId || fromId === toId) return ui.notifications.warn("Выберите два разных этажа (откуда и куда).");
    if (!pickedLayers.length) return ui.notifications.warn("Отметьте хотя бы один слой.");
    const docNames = pickedLayers.map(n => LAYER_BY_NAME[n]?.docName).filter(Boolean);
    let total = 0;
    await runWithSceneUndo(scene, `Пакетный перенос (${mode})`, docNames, async () => {
      for (const lname of pickedLayers) {
        const meta = LAYER_BY_NAME[lname];
        if (!meta || (mode === "add" && meta.singleLevel)) continue;
        const docs = [...(scene[meta.collection] ?? [])].filter(d => meta.singleLevel
          ? tokenLevelId(d) === fromId
          : docExplicitlyOnLevel(d, fromId));
        if (docs.length) total += await moveDocumentsToLevel(scene, meta.docName, docs, toId, { mode, sourceLevelId: fromId });
      }
    });
    if (total) ui.notifications.info(`Пакетная операция завершена: обработано объектов ${total}.`);
    else ui.notifications.info("На исходном этаже в отмеченных слоях не найдено объектов.");
    this.render({ force: false });
  }

  /* ------------------------------ Вкладка 2: Баттлмапа и режиссура ------------------------------ */

  static async #onApplyStandard() {
    const scene = canvas?.scene;
    if (!scene) return;
    const fogMode = Number(this.element.querySelector('select[name="sceneFogMode"]')?.value ?? 1);
    const transitionType = this.element.querySelector('select[name="sceneTransType"]')?.value || "fade";
    await applyWitcherBattlemapStandard(scene, { fogMode, transitionType });
    ui.notifications.info("Применён стандарт боевой сцены «Ведьмак: НРИ» (2 м/кл, обзор, туман, Вход).");
    this.render({ force: false });
  }

  static async #onApplyAutoGrid(event, target) {
    const scene = canvas?.scene;
    if (!scene) return;
    const cols = Number(target?.dataset?.cols);
    const rows = Number(target?.dataset?.rows);
    const r = await applyGridByCells(scene, { cols, rows });
    if (r) ui.notifications.info(`Сетка настроена по файлу: ${r.cols}×${r.rows} кл. (${r.gridSize} px).`);
    this.render({ force: false });
  }

  static async #onApplyGridCells() {
    const scene = canvas?.scene;
    if (!scene) return;
    const cols = Number(this.element.querySelector('input[name="gridCols"]')?.value) || 20;
    const rows = Number(this.element.querySelector('input[name="gridRows"]')?.value) || 15;
    const r = await applyGridByCells(scene, { cols, rows });
    if (r) ui.notifications.info(`Сетка пересчитана: ${r.cols}×${r.rows} кл., шаг ${r.gridSize} px.`);
    this.render({ force: false });
  }

  static #onStartGridCalibrator() {
    const scene = canvas?.scene;
    if (!scene) return;
    const n = Math.max(1, Math.min(12, Number(this.element.querySelector('input[name="calCells"]')?.value) || 3));
    startInteractiveGridCalibrator(scene, { cellsX: n, cellsY: n, onApplied: () => this.render({ force: false }) });
  }

  static async #onSetFogMode() {
    const scene = canvas?.scene;
    if (!scene) return;
    const mode = Number(this.element.querySelector('select[name="sceneFogMode"]')?.value ?? 1);
    await setSceneFogMode(scene, mode);
    this.render({ force: false });
  }

  static async #onSyncFog() {
    await syncFogFromUser();
  }

  static async #onApplySceneTransition() {
    const scene = canvas?.scene;
    if (!scene) return;
    const type = this.element.querySelector('select[name="sceneTransType"]')?.value || "fade";
    await scene.update({ "transition.type": type });
    ui.notifications.info(`Переход сцены установлен: ${TRANSITION_LABELS[type] ?? type}.`);
  }

  static async #onToggleCalendarSync() {
    const scene = canvas?.scene;
    if (!scene) return;
    const next = await setSceneCalendarSync(scene, !isSceneCalendarSynced(scene));
    ui.notifications.info(next ? "Синхронизация сцены с календарём включена." : "Синхронизация с календарём поставлена на паузу.");
    this.render({ force: false });
  }

  static async #onApplyBuiltInState(event, target) {
    const scene = canvas?.scene;
    const key = target?.dataset?.stateKey;
    if (!scene || !key) return;
    await applySceneState(scene, key, { pauseCalendar: true });
    const st = WITCHER_SCENE_STATES.find(s => s.key === key);
    ui.notifications.info(`Атмосфера: «${st?.label ?? key}».`);
    this.render({ force: false });
  }

  static async #onCaptureState() {
    const scene = canvas?.scene;
    if (!scene) return;
    const inp = this.element.querySelector('input[name="stateName"]');
    const inc = this.element.querySelector('input[name="stateIncludeObjs"]')?.checked !== false;
    const entry = await captureSceneState(scene, inp?.value || "", { includeObjects: inc });
    if (entry) {
      if (inp) inp.value = "";
      ui.notifications.info(`Слепок «${entry.label}» сохранён в сцене.`);
      this.render({ force: false });
    }
  }

  static async #onApplySavedState(event, target) {
    const scene = canvas?.scene;
    const id = target?.dataset?.stateId;
    if (!scene || !id) return;
    await applySceneState(scene, id, { pauseCalendar: true });
    ui.notifications.info("Слепок сцены применён.");
    this.render({ force: false });
  }

  static async #onDeleteSavedState(event, target) {
    const scene = canvas?.scene;
    const id = target?.dataset?.stateId;
    if (!scene || !id) return;
    await deleteSceneState(scene, id);
    this.render({ force: false });
  }

  static async #onSaveBookmark() {
    const scene = canvas?.scene;
    if (!scene) return;
    const inp = this.element.querySelector('input[name="bmName"]');
    const bm = await saveCameraBookmark(scene, inp?.value || "");
    if (bm) {
      if (inp) inp.value = "";
      ui.notifications.info(`Закладка камеры «${bm.name}» сохранена.`);
      this.render({ force: false });
    }
  }

  static async #onGoBookmark(event, target) {
    const scene = canvas?.scene;
    const id = target?.dataset?.bmId;
    if (!scene || !id) return;
    const trans = this.element.querySelector('select[name="sceneTransType"]')?.value || "";
    await goToCameraBookmark(scene, id, { pullPlayers: !!event.shiftKey, transitionType: trans });
  }

  static async #onPullBookmark(event, target) {
    const scene = canvas?.scene;
    const id = target?.dataset?.bmId;
    if (!scene || !id) return;
    const trans = this.element.querySelector('select[name="sceneTransType"]')?.value || "";
    await goToCameraBookmark(scene, id, { pullPlayers: true, transitionType: trans });
  }

  static async #onInitialBookmark(event, target) {
    const scene = canvas?.scene;
    const id = target?.dataset?.bmId;
    if (!scene || !id) return;
    await setBookmarkAsInitial(scene, id);
  }

  static async #onDeleteBookmark(event, target) {
    const scene = canvas?.scene;
    const id = target?.dataset?.bmId;
    if (!scene || !id) return;
    await deleteCameraBookmark(scene, id);
    this.render({ force: false });
  }

  static async #onOpenEncounterBuilder() {
    const { openEncounterBuilder } = await import("./encounter-builder.mjs");
    openEncounterBuilder();
  }

  static async #onCreateWaveControlled() {
    const scene = canvas?.scene;
    if (!scene) return;
    const inp = this.element.querySelector('input[name="waveName"]');
    const w = await createWaveFromControlled(scene, inp?.value || "", { hideNow: true });
    if (w) {
      if (inp) inp.value = "";
      ui.notifications.info(`Волна «${w.name}» создана (${w.tokenIds.length} скрытых врагов).`);
      this.render({ force: false });
    }
  }

  static async #onCreateWavePreset() {
    const scene = canvas?.scene;
    if (!scene) return;
    const inp = this.element.querySelector('input[name="waveName"]');
    const presetId = this.element.querySelector('select[name="wavePresetId"]')?.value;
    if (!presetId) return;
    const w = await createWaveFromEncounterPreset(scene, { name: inp?.value || "", presetId });
    if (w) {
      if (inp) inp.value = "";
      ui.notifications.info(`Волна «${w.name}» привязана к текущей точке камеры.`);
      this.render({ force: false });
    }
  }

  static async #onTriggerWave(event, target) {
    const scene = canvas?.scene;
    const id = target?.dataset?.waveId;
    if (!scene || !id) return;
    await triggerSceneWave(scene, id);
    this.render({ force: false });
  }

  static async #onDeleteWave(event, target) {
    const scene = canvas?.scene;
    const id = target?.dataset?.waveId;
    if (!scene || !id) return;
    await deleteSceneWave(scene, id);
    this.render({ force: false });
  }

  /* ------------------------------ Вкладка 3: Кисть и пресеты ------------------------------ */

  static #onStartLightBrush(event, target) {
    const key = target?.dataset?.preset;
    if (key) startLightBrush(key);
  }

  static async #onActivateWallPreset(event, target) {
    const key = target?.dataset?.preset;
    if (!key) return;
    await activateWallPreset(key);
    this.render({ force: false });
  }

  static async #onApplyWallPresetSelected(event, target) {
    const key = target?.dataset?.preset;
    if (key) await applyWallPresetToControlled(key);
  }

  static #onStartCutOpening(event, target) {
    const kind = target?.dataset?.kind || "door";
    startCutOpeningTool(kind);
  }

  static async #onPlaceSoundPreset(event, target) {
    const scene = canvas?.scene;
    const key = target?.dataset?.preset;
    if (scene && key) await placeSoundPreset(scene, key);
  }

  static #onPickStampImg() {
    const FP = getFilePickerCls();
    new FP({
      type: "imagevideo",
      current: this.stampSrcs.at(-1) || "",
      callback: path => {
        if (path && !this.stampSrcs.includes(path)) this.stampSrcs.push(path);
        this.render({ force: false });
      }
    }).render({ force: true });
  }

  static #onClearStampImgs() {
    this.stampSrcs = [];
    this.render({ force: false });
  }

  static async #onStartTileBrush() {
    const el = this.element;
    const raw = el.querySelector('input[name="stampSrcs"]')?.value || "";
    const srcs = raw.split(",").map(s => s.trim()).filter(Boolean);
    this.stampSrcs = srcs;
    await startTileStampBrush({
      srcs,
      widthCells: Number(el.querySelector('input[name="stampW"]')?.value) || 1,
      heightCells: Number(el.querySelector('input[name="stampH"]')?.value) || 1,
      scaleJitter: (Number(el.querySelector('input[name="stampJitter"]')?.value) || 0) / 100,
      randomRot: !!el.querySelector('input[name="stampRandRot"]')?.checked,
      randomFlip: !!el.querySelector('input[name="stampRandFlip"]')?.checked,
      snap: !!el.querySelector('input[name="stampSnap"]')?.checked,
      locked: !!el.querySelector('input[name="stampLocked"]')?.checked
    });
  }

  static #onStartPrefabBrush(event, target) {
    const id = target?.dataset?.prefabId;
    if (id) startPrefabStampBrush(id);
  }

  static async #onDeleteWorkshopPrefab(event, target) {
    const id = target?.dataset?.prefabId;
    if (!id) return;
    await deleteWorkshopPrefab(id);
    this.render({ force: false });
  }

  static async #onCapturePrefab() {
    const scene = canvas?.scene;
    if (!scene) return;
    const inp = this.element.querySelector('input[name="newPrefabName"]');
    const name = inp?.value?.trim();
    if (!name) return ui.notifications.warn("Введите название для нового мини-префаба.");
    const saved = await captureControlledAsPrefab(scene, name);
    if (saved) {
      inp.value = "";
      ui.notifications.info(`Мини-префаб «${saved.name}» сохранён.`);
      this.render({ force: false });
    }
  }

  /* ------------------------------ Вкладка 4: Инспектор ------------------------------ */

  static #onInspSelectAll(event, target) {
    const mode = target?.dataset?.mode;
    const chks = this.element.querySelectorAll('input[name="inspPick"]');
    if (mode === "none") {
      this.inspectorSelected.clear();
      chks.forEach(c => { c.checked = false; });
    } else {
      chks.forEach(c => { c.checked = true; this.inspectorSelected.add(c.value); });
    }
    const cntEl = this.element.querySelector(".vd-st-insp-sel");
    if (cntEl) cntEl.textContent = `Выбрано: ${this.inspectorSelected.size}`;
  }

  static #onInspSyncFromCanvas() {
    this.inspectorSelected.clear();
    let cnt = 0;
    for (const meta of SCENE_LAYERS) {
      const layer = canvas?.[meta.layer ?? meta.name];
      for (const p of layer?.controlled ?? []) {
        if (p?.document?.id) {
          this.inspectorSelected.add(`${meta.docName}:${p.document.id}`);
          cnt++;
        }
      }
    }
    ui.notifications.info(cnt ? `Подхвачено выделенных объектов с холста: ${cnt}.` : "На холсте сейчас нет выделенных объектов.");
    this.render({ force: false });
  }

  static async #onInspSelectOnCanvas() {
    const scene = canvas?.scene;
    if (!scene || !this.inspectorSelected.size) return ui.notifications.warn("Сначала отметьте объекты в таблице Инспектора.");
    const groups = new Map();
    for (const key of this.inspectorSelected) {
      const [docName, id] = key.split(":");
      if (!groups.has(docName)) groups.set(docName, []);
      groups.get(docName).push(id);
    }
    // Берём слой, в котором больше всего отмеченных объектов
    const [topDocName, ids] = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)[0];
    const meta = LAYER_BY_DOC[topDocName];
    if (!meta) return;
    if (ui.controls?.controls?.[meta.name]) await ui.controls.activate({ control: meta.name, tool: "select" });
    const layer = canvas?.[meta.layer ?? meta.name];
    layer?.releaseAll?.();
    let hit = 0;
    for (const id of ids) {
      const obj = layer?.get?.(id);
      if (obj?.control) { obj.control({ releaseOthers: false }); hit++; }
    }
    ui.notifications.info(`Выделено на холсте (${meta.label}): ${hit}.`);
  }

  static #onInspSort(event, target) {
    const col = target?.dataset?.col;
    if (!col) return;
    if (this.inspectorSort.col === col) this.inspectorSort.dir *= -1;
    else { this.inspectorSort.col = col; this.inspectorSort.dir = 1; }
    this.render({ force: false });
  }

  static #onInspShowMore() {
    this.inspectorLimit += 200;
    this.render({ force: false });
  }

  static async #onInspJump(event, target) {
    const scene = canvas?.scene;
    const docName = target?.dataset?.docName;
    const id = target?.dataset?.docId;
    const col = LAYER_BY_DOC[docName]?.collection;
    const doc = col ? scene?.[col]?.get(id) : null;
    if (doc) await switchToDocument(doc, { activateLayer: true, control: true, pan: true });
  }

  static #onInspOpenSheet(event, target) {
    const scene = canvas?.scene;
    const docName = target?.dataset?.docName;
    const id = target?.dataset?.docId;
    const col = LAYER_BY_DOC[docName]?.collection;
    scene?.[col]?.get(id)?.sheet?.render(true);
  }

  static async #onInspToggleProp(event, target) {
    const scene = canvas?.scene;
    const docName = target?.dataset?.docName;
    const id = target?.dataset?.docId;
    const prop = target?.dataset?.prop;
    const col = LAYER_BY_DOC[docName]?.collection;
    const doc = col ? scene?.[col]?.get(id) : null;
    if (doc && (prop === "hidden" || prop === "locked")) await doc.update({ [prop]: !doc[prop] });
  }

  static async #onInspBulkOp(event, target) {
    const scene = canvas?.scene;
    const op = target?.dataset?.op;
    if (!scene || !op) return;
    const byDoc = new Map();
    for (const key of this.inspectorSelected) {
      const [docName, id] = key.split(":");
      const col = LAYER_BY_DOC[docName]?.collection;
      const doc = col ? scene[col]?.get(id) : null;
      if (!doc) continue;
      if (!byDoc.has(docName)) byDoc.set(docName, []);
      byDoc.get(docName).push(doc);
    }
    if (!byDoc.size) return ui.notifications.warn("Отметьте объекты галочками в таблице Инспектора.");
    const docNames = [...byDoc.keys()];

    if (op === "hide" || op === "show" || op === "lock" || op === "unlock") {
      const prop = (op === "hide" || op === "show") ? "hidden" : "locked";
      const val = op === "hide" || op === "lock";
      let n = 0;
      await runWithSceneUndo(scene, `Инспектор: ${op}`, docNames, async () => {
        for (const [docName, docs] of byDoc) {
          const meta = LAYER_BY_DOC[docName];
          if ((prop === "hidden" && !meta?.hasHidden) || (prop === "locked" && !meta?.hasLocked)) continue;
          await scene.updateEmbeddedDocuments(docName, docs.map(d => ({ _id: d.id, [prop]: val })));
          n += docs.length;
        }
      });
      ui.notifications.info(`Обновлено объектов: ${n}.`);
      return;
    }

    if (op === "elevUp" || op === "elevDown" || op === "elevFloor") {
      const delta = op === "elevUp" ? 1 : -1;
      const baseCur = levelBaseElevation(scene, canvas.level ?? scene.initialLevel);
      let n = 0;
      await runWithSceneUndo(scene, `Инспектор: высота (${op})`, docNames, async () => {
        for (const [docName, docs] of byDoc) {
          const meta = LAYER_BY_DOC[docName];
          if (!meta?.hasElev && !meta?.hasElevRange) continue;
          const upd = docs.map(d => {
            if (op === "elevFloor") {
              const lvlId = meta.singleLevel ? tokenLevelId(d) : [...(d.levels ?? [])][0];
              const lvl = lvlId ? scene.levels.get(lvlId) : null;
              const base = lvl ? levelBaseElevation(scene, lvl) : baseCur;
              if (meta.hasElevRange) {
                return { _id: d.id, elevation: { bottom: lvl?._source?.elevation?.bottom ?? base, top: lvl?._source?.elevation?.top ?? null } };
              }
              return { _id: d.id, elevation: base };
            }
            if (meta.hasElevRange) {
              const eb = d._source?.elevation?.bottom, et = d._source?.elevation?.top;
              return { _id: d.id, elevation: { bottom: Number.isFinite(eb) ? eb + delta : null, top: Number.isFinite(et) ? et + delta : null } };
            }
            return { _id: d.id, elevation: (Number(d._source?.elevation ?? d.elevation) || 0) + delta };
          });
          await scene.updateEmbeddedDocuments(docName, upd, docName === "Token" ? { animate: false } : {});
          n += upd.length;
        }
      });
      ui.notifications.info(`Высота обновлена: ${n}.`);
      return;
    }

    if (op === "moveLevel" || op === "copyLevel" || op === "addLevel") {
      const targetId = this.element.querySelector('select[name="inspTargetLevel"]')?.value;
      if (!targetId || !scene.levels.has(targetId)) return;
      const mode = op === "copyLevel" ? "copy" : op === "addLevel" ? "add" : "move";
      let n = 0;
      await runWithSceneUndo(scene, `Инспектор: ${mode} на этаж`, docNames, async () => {
        for (const [docName, docs] of byDoc) {
          n += await moveDocumentsToLevel(scene, docName, docs, targetId, { mode });
        }
      });
      ui.notifications.info(`Операция «${mode}» → «${scene.levels.get(targetId)?.name ?? ""}»: ${n}.`);
      return;
    }

    if (op === "allLevels") {
      let n = 0;
      await runWithSceneUndo(scene, "Инспектор: на все этажи", docNames, async () => {
        for (const [docName, docs] of byDoc) {
          const meta = LAYER_BY_DOC[docName];
          if (meta?.singleLevel) continue;
          await scene.updateEmbeddedDocuments(docName, docs.map(d => ({ _id: d.id, levels: [] })));
          n += docs.length;
        }
      });
      ui.notifications.info(`Сделано общими для всех этажей: ${n}.`);
      return;
    }

    if (op === "delete") {
      const total = [...byDoc.values()].reduce((s, a) => s + a.length, 0);
      const ok = await DialogV2.confirm({
        window: { title: `Удалить объекты (${total})?`, icon: "fa-solid fa-trash" },
        classes: ["vedmak", "vedmak-dialog", "vd-lvl-dlg"],
        position: { width: 390 },
        content: `<div class="vd-ld-head">
          <span class="vd-ld-ico danger"><i class="fa-solid fa-trash"></i></span>
          <div class="vd-ld-htext"><b>Массовое удаление</b><small>Отмечено в Инспекторе: ${total}</small></div>
        </div>
        <div class="vd-ld-body"><div class="vd-ld-panel">
          <p class="vd-ld-note">Удалить отмеченные объекты со сцены: <b>${total}</b>? Действие можно откатить кнопкой Undo.</p>
        </div></div>`
      });
      if (!ok) return;
      await runWithSceneUndo(scene, `Удаление ${total} объектов`, docNames, async () => {
        for (const [docName, docs] of byDoc) {
          await scene.deleteEmbeddedDocuments(docName, docs.map(d => d.id));
        }
      });
      this.inspectorSelected.clear();
      ui.notifications.info(`Удалено объектов: ${total}.`);
      this.render({ force: false });
    }
  }

  /* ------------------------------ Вкладка 5: Конструкторы 3.0 ------------------------------ */

  #readStairsOpts() {
    const el = this.element;
    return {
      name: el.querySelector('input[name="stairName"]')?.value?.trim() || "Лестница",
      cells: Number(el.querySelector('select[name="stairSize"]')?.value) || 2,
      levelIds: [...el.querySelectorAll('input[name="stairLevel"]:checked')].map(c => c.value),
      autoCutHole: !!el.querySelector('input[name="stairAutoHole"]')?.checked
    };
  }

  static async #onBuildStairs() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readStairsOpts();
    if (opts.levelIds.length < 2) return ui.notifications.warn("Для перехода нужно выбрать минимум 2 этажа.");
    let created = null;
    await runWithSceneUndo(scene, `Лестница «${opts.name}»`, ["Region"], async () => {
      created = await buildStairsRegion(scene, opts);
    });
    if (created) ui.notifications.info(`Создан переход «${created.name}».`);
  }

  static #onDrawStairs() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readStairsOpts();
    if (opts.levelIds.length < 2) return ui.notifications.warn("Для перехода нужно выбрать минимум 2 этажа.");
    startCanvasShapeDraw({
      title: `Лестница «${opts.name}»`,
      color: 0x5ec7d4,
      onComplete: async shape => {
        await runWithSceneUndo(scene, `Лестница «${opts.name}»`, ["Region"], () => buildStairsRegion(scene, { ...opts, shape }));
        ui.notifications.info(`Создана лестница «${opts.name}».`);
      }
    });
  }

  #readTeleportOpts() {
    const el = this.element;
    return {
      name: el.querySelector('input[name="tpName"]')?.value?.trim() || "Портал",
      fromLevelId: el.querySelector('select[name="tpFrom"]')?.value,
      toLevelId: el.querySelector('select[name="tpTo"]')?.value,
      bidirectional: !!el.querySelector('input[name="tpBidi"]')?.checked,
      choice: !!el.querySelector('input[name="tpChoice"]')?.checked,
      placement: el.querySelector('select[name="tpPlace"]')?.value || "center",
      transitionType: el.querySelector('select[name="tpTransition"]')?.value || "",
      cells: Number(el.querySelector('select[name="tpSize"]')?.value) || 2
    };
  }

  static async #onBuildTeleport() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readTeleportOpts();
    let res = null;
    await runWithSceneUndo(scene, `Портал «${opts.name}»`, ["Region"], async () => {
      res = await buildPairedTeleport(scene, opts);
    });
    if (res) {
      ui.notifications.info(`Создана пара переходов: «${res.from.name}» ↔ «${res.to.name}».`);
      this.render({ force: false });
    }
  }

  static async #onDrawTeleport() {
    const scene = canvas?.scene;
    if (!scene) return;
    await startTwoStepTeleportDraw(scene, this.#readTeleportOpts());
  }

  #readSurfaceOpts() {
    const el = this.element;
    const flag = n => !!el.querySelector(`input[name="${n}"]`)?.checked;
    return {
      levelId: el.querySelector('select[name="surfLevel"]')?.value || canvas.level?.id,
      placement: el.querySelector('select[name="surfPlacement"]')?.value || "bottom",
      light: flag("surfLight"), sight: flag("surfSight"), sound: flag("surfSound"),
      move: flag("surfMove"), occlusion: flag("surfOcclusion"), exposure: flag("surfExposure"),
      culling: flag("surfCulling"), autoCutStairs: flag("surfAutoStairs")
    };
  }

  static async #onBuildSurface() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readSurfaceOpts();
    let res = null;
    await runWithSceneUndo(scene, "Перекрытие defineSurface", ["Region"], async () => {
      res = await buildSurfaceRegion(scene, opts);
    });
    if (res?.region) {
      const holeMsg = res.holes ? ` (вырезано проёмов под лестницы: ${res.holes})` : "";
      ui.notifications.info(`Создано перекрытие «${res.region.name}»${holeMsg}.`);
      this.render({ force: false });
    }
  }

  static #onDrawSurface() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readSurfaceOpts();
    startCanvasShapeDraw({
      title: "Перекрытие (балкон / навес)",
      color: 0xd69a5c,
      onComplete: async shape => {
        await runWithSceneUndo(scene, "Частичное перекрытие", ["Region"], () => buildSurfaceRegion(scene, { ...opts, shape }));
        ui.notifications.info("Частичное перекрытие создано.");
      }
    });
  }

  static async #onSyncStairHoles() {
    const scene = canvas?.scene;
    if (!scene) return;
    const regId = this.element.querySelector('select[name="holeRegion"]')?.value;
    const reg = regId ? scene.regions.get(regId) : null;
    if (!reg) return ui.notifications.warn("Выберите перекрытие defineSurface.");
    let added = 0;
    await runWithSceneUndo(scene, "Авто-проёмы по лестницам", ["Region"], async () => {
      added = await syncSurfaceHolesForStairs(scene, reg);
    });
    if (added) ui.notifications.info(`В «${reg.name}» вырезано проёмов по лестницам: ${added}.`);
    else ui.notifications.info("Все лестницы этого этажа уже имеют проёмы в перекрытии.");
  }

  static #onStartHoleBrush() {
    const scene = canvas?.scene;
    const regId = this.element.querySelector('select[name="holeRegion"]')?.value;
    if (scene && regId) startHoleBrush(scene, regId);
  }

  static async #onCutHole() {
    const scene = canvas?.scene;
    if (!scene) return;
    const regId = this.element.querySelector('select[name="holeRegion"]')?.value;
    const region = regId ? scene.regions.get(regId) : null;
    if (!region) return ui.notifications.warn("Сначала создайте перекрытие (defineSurface) на сцене.");
    const gs = Number(scene.grid?.size) || 100;
    const rect = scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width || 2000, height: scene.height || 2000 };
    const cx = canvas.stage?.pivot?.x ?? (rect.x + rect.width / 2);
    const cy = canvas.stage?.pivot?.y ?? (rect.y + rect.height / 2);
    const w = gs * 2, h = gs * 2;
    await runWithSceneUndo(scene, `Проём 2×2 в «${region.name}»`, ["Region"], async () => {
      const shapes = foundry.utils.deepClone(region._source.shapes ?? []);
      shapes.push({ type: "rectangle", x: Math.round((cx - w / 2) / gs) * gs, y: Math.round((cy - h / 2) / gs) * gs, width: w, height: h, hole: true });
      await region.update({ shapes });
    });
    ui.notifications.info(`В перекрытии «${region.name}» добавлен проём 2×2.`);
    await switchToDocument(region, { activateLayer: true, control: true, pan: true });
  }

  #readTerrainOpts() {
    const el = this.element;
    return {
      name: el.querySelector('input[name="terrName"]')?.value?.trim() || "Сложная местность",
      levelId: el.querySelector('select[name="terrLevel"]')?.value || canvas.level?.id,
      multiplier: Number(el.querySelector('select[name="terrMult"]')?.value) || 2,
      impassable: !!el.querySelector('input[name="terrImpassable"]')?.checked,
      cells: Number(el.querySelector('select[name="terrSize"]')?.value) || 3
    };
  }

  static async #onBuildTerrain() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readTerrainOpts();
    let reg = null;
    await runWithSceneUndo(scene, `Рельеф «${opts.name}»`, ["Region"], async () => {
      reg = await buildDifficultTerrainRegion(scene, opts);
    });
    if (reg) ui.notifications.info(`Создан рельеф «${reg.name}».`);
  }

  static #onDrawTerrain() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readTerrainOpts();
    startCanvasShapeDraw({
      title: `Рельеф: ${opts.name}`,
      color: opts.impassable ? 0xc9624b : 0x9cb36b,
      onComplete: async shape => {
        await runWithSceneUndo(scene, `Рельеф «${opts.name}»`, ["Region"], () => buildDifficultTerrainRegion(scene, { ...opts, shape }));
      }
    });
  }

  #readAmbushOpts() {
    const el = this.element;
    return {
      name: el.querySelector('input[name="ambName"]')?.value?.trim() || "Засада",
      levelId: el.querySelector('select[name="ambLevel"]')?.value || canvas.level?.id,
      text: el.querySelector('input[name="ambText"]')?.value ?? "",
      pause: !!el.querySelector('input[name="ambPause"]')?.checked,
      once: !!el.querySelector('input[name="ambOnce"]')?.checked,
      cells: 3
    };
  }

  static async #onBuildAmbush() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readAmbushOpts();
    let reg = null;
    await runWithSceneUndo(scene, `Триггер «${opts.name}»`, ["Region"], async () => {
      reg = await buildAmbushTriggerRegion(scene, opts);
    });
    if (reg) ui.notifications.info(`Создан триггер «${reg.name}».`);
  }

  static #onDrawAmbush() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readAmbushOpts();
    startCanvasShapeDraw({
      title: `Триггер: ${opts.name}`,
      color: 0xe06d55,
      onComplete: async shape => {
        await runWithSceneUndo(scene, `Триггер «${opts.name}»`, ["Region"], () => buildAmbushTriggerRegion(scene, { ...opts, shape }));
      }
    });
  }

  #readHazardOpts() {
    const el = this.element;
    return {
      presetKey: el.querySelector('select[name="hazPreset"]')?.value || "fire",
      levelId: el.querySelector('select[name="hazLevel"]')?.value || canvas.level?.id,
      cells: 3
    };
  }

  static async #onBuildHazard() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readHazardOpts();
    let reg = null;
    await runWithSceneUndo(scene, "Опасная зона Ведьмака", ["Region"], async () => {
      reg = await buildWitcherHazardRegion(scene, opts);
    });
    if (reg) ui.notifications.info(`Создана опасная зона «${reg.name}».`);
  }

  static #onDrawHazard() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readHazardOpts();
    const pre = WITCHER_HAZARD_PRESETS.find(p => p.key === opts.presetKey);
    startCanvasShapeDraw({
      title: `Опасная зона: ${pre?.label || opts.presetKey}`,
      color: parseInt((pre?.color || "#e8632a").replace("#", ""), 16) || 0xe8632a,
      onComplete: async shape => {
        await runWithSceneUndo(scene, "Опасная зона Ведьмака", ["Region"], () => buildWitcherHazardRegion(scene, { ...opts, shape }));
      }
    });
  }

  #readLeverOpts() {
    const el = this.element;
    return {
      name: el.querySelector('input[name="leverName"]')?.value?.trim() || "Нажимная плита",
      action: el.querySelector('select[name="leverAction"]')?.value || "disable",
      targetBehaviorUuid: el.querySelector('select[name="leverTarget"]')?.value || "",
      levelId: canvas.level?.id
    };
  }

  static async #onBuildLever() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readLeverOpts();
    if (!opts.targetBehaviorUuid) return ui.notifications.warn("Выберите целевое поведение области.");
    let reg = null;
    await runWithSceneUndo(scene, `Рычаг «${opts.name}»`, ["Region"], async () => {
      reg = await buildLeverTriggerRegion(scene, opts);
    });
    if (reg) ui.notifications.info(`Создан рычаг «${reg.name}».`);
  }

  static #onDrawLever() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readLeverOpts();
    if (!opts.targetBehaviorUuid) return ui.notifications.warn("Выберите целевое поведение области.");
    startCanvasShapeDraw({
      title: `Рычаг: ${opts.name}`,
      color: 0xe6c36e,
      onComplete: async shape => {
        await runWithSceneUndo(scene, `Рычаг «${opts.name}»`, ["Region"], () => buildLeverTriggerRegion(scene, { ...opts, shape }));
      }
    });
  }

  static #onPickRoofImage() {
    const inp = this.element.querySelector('input[name="roofImg"]');
    if (!inp) return;
    const FP = getFilePickerCls();
    new FP({ type: "imagevideo", current: inp.value || "", callback: path => { inp.value = path; } }).render({ force: true });
  }

  #readRoofOpts() {
    const el = this.element;
    const rawAlpha = el.querySelector('input[name="roofAlpha"]')?.value;
    const parsedAlpha = rawAlpha === "" || rawAlpha == null ? NaN : Number(rawAlpha);
    return {
      levelId: el.querySelector('select[name="roofLevel"]')?.value || canvas.level?.id,
      img: el.querySelector('input[name="roofImg"]')?.value || "",
      mode: el.querySelector('select[name="roofMode"]')?.value || "FADE",
      alpha: (Number.isFinite(parsedAlpha) ? parsedAlpha : 15) / 100,
      restrictLight: !!el.querySelector('input[name="roofRestrLight"]')?.checked,
      restrictWeather: !!el.querySelector('input[name="roofRestrWeather"]')?.checked
    };
  }

  static async #onBuildRoof() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readRoofOpts();
    let tile = null;
    await runWithSceneUndo(scene, "Тайл крыши v14", ["Tile"], async () => {
      tile = await buildRoofTile(scene, opts);
    });
    if (tile) ui.notifications.info("Создан тайл крыши с авто-окклюзией.");
  }

  static #onDrawRoof() {
    const scene = canvas?.scene;
    if (!scene) return;
    const opts = this.#readRoofOpts();
    if (!opts.img.trim()) return ui.notifications.warn("Сначала выберите изображение крыши.");
    startCanvasShapeDraw({
      title: "Область крыши / козырька",
      color: 0xc9a352,
      onComplete: async shape => {
        await runWithSceneUndo(scene, "Тайл крыши v14", ["Tile"], () => buildRoofTile(scene, { ...opts, shape }));
      }
    });
  }

  static async #onApplyPreset(event, target) {
    const scene = canvas?.scene;
    const preset = BUILDING_PRESETS[target?.dataset?.preset];
    if (!scene || !preset) return;
    const replaceEmpty = !!this.element.querySelector('input[name="presetReplaceEmpty"]')?.checked;
    const withSkeleton = !!this.element.querySelector('input[name="presetWithSkeleton"]')?.checked;
    const ok = await DialogV2.confirm({
      window: { title: `Шаблон: ${preset.label}`, icon: "fa-solid fa-chess-rook" },
      classes: ["vedmak", "vedmak-dialog", "vd-lvl-dlg"],
      position: { width: 410 },
      content: `<div class="vd-ld-head">
        <span class="vd-ld-ico"><i class="fa-solid fa-chess-rook"></i></span>
        <div class="vd-ld-htext"><b>Применить шаблон здания</b><small>${esc(preset.label)}</small></div>
      </div>
      <div class="vd-ld-body"><div class="vd-ld-panel">
        <p class="vd-ld-note">Применить к сцене «<b>${esc(scene.name)}</b>» этажи шаблона <b>${esc(preset.label)}</b>?${withSkeleton ? " Будут сразу созданы перекрытия, главная лестница и «Вход»." : ""}</p>
      </div></div>`
    });
    if (!ok) return;
    const ids = await applyBuildingPreset(scene, preset, { replaceEmpty, withSkeleton });
    if (ids.length) ui.notifications.info(`Добавлено этажей по шаблону: ${ids.length}.`);
  }

  static async #onApplyCustomPreset(event, target) {
    const scene = canvas?.scene;
    const preset = getCustomPresets().find(p => p.id === target?.dataset?.presetId);
    if (!scene || !preset) return;
    const replaceEmpty = !!this.element.querySelector('input[name="presetReplaceEmpty"]')?.checked;
    const withSkeleton = !!this.element.querySelector('input[name="presetWithSkeleton"]')?.checked;
    const ids = await applyBuildingPreset(scene, preset, { replaceEmpty, withSkeleton });
    if (ids.length) ui.notifications.info(`Применён шаблон «${preset.name}» (${ids.length} эт.).`);
  }

  static async #onSaveCustomPreset() {
    const scene = canvas?.scene;
    if (!scene) return;
    const inp = this.element.querySelector('input[name="customPresetName"]');
    const name = inp?.value?.trim() || scene.name;
    const saved = await saveSceneAsCustomPreset(scene, name);
    if (saved) {
      if (inp) inp.value = "";
      ui.notifications.info(`Шаблон «${saved.label}» сохранён в мире.`);
      this.render({ force: false });
    }
  }

  static async #onDeleteCustomPreset(event, target) {
    const id = target?.dataset?.presetId;
    if (!id) return;
    await deleteCustomPreset(id);
    this.render({ force: false });
  }

  /* ------------------------------ Вкладка 6: Калька и 3D-тактика ------------------------------ */

  static #onOnionPreset(event, target) {
    const key = target?.dataset?.preset;
    if (!key) return;
    setOnionState({ enabled: true, preset: key });
    this.render({ force: false });
  }

  static #onOnionReset() {
    resetOnionState();
    this.lastLos = null;
    this.render({ force: false });
  }

  static #onStartDirectAlign() {
    const scene = canvas?.scene;
    const lvl = canvas?.level;
    if (!scene || !lvl) return;
    const shiftObjects = !!this.element.querySelector('input[name="alignShiftObj"]')?.checked;
    startDirectDragAlign(scene, lvl, { shiftObjects, onApplied: () => this.render({ force: false }) });
  }

  static #onStartPinAlign() {
    const scene = canvas?.scene;
    const lvl = canvas?.level;
    if (!scene || !lvl) return;
    startTwoPointPinAlign(scene, lvl, { onApplied: () => this.render({ force: false }) });
  }

  static async #onAlignNudge(event, target) {
    const scene = canvas?.scene;
    const lvl = canvas?.level;
    if (!scene || !lvl) return;
    const dir = target?.dataset?.dir;
    const step = Number(this.element.querySelector('select[name="alignStep"]')?.value) || this.alignStep || 10;
    const shiftObjects = !!this.element.querySelector('input[name="alignShiftObj"]')?.checked;
    const patch = {
      left: { dx: -step }, right: { dx: step },
      up: { dy: -step }, down: { dy: step },
      scaleUp: { dScale: 0.01 }, scaleDown: { dScale: -0.01 },
      rotLeft: { dRot: -90 }, rotRight: { dRot: 90 },
      flipX: { flipX: true }, flipY: { flipY: true },
      reset: { reset: true }
    }[dir];
    if (!patch) return;
    const docs = shiftObjects ? ALL_EMBEDDED_DOCS : ["Level"];
    await runWithSceneUndo(scene, `Подгонка фона (${dir})`, docs, () => nudgeLevelTexture(lvl, { ...patch, shiftObjects }));
    redrawOnion();
    this.render({ force: false });
  }

  static async #onApplyExactTex() {
    const scene = canvas?.scene;
    const lvl = canvas?.level;
    if (!scene || !lvl) return;
    const el = this.element;
    const shiftObjects = !!el.querySelector('input[name="alignShiftObj"]')?.checked;
    const patch = {
      offsetX: Number(el.querySelector('input[name="texOffX"]')?.value) || 0,
      offsetY: Number(el.querySelector('input[name="texOffY"]')?.value) || 0,
      scaleX: Number(el.querySelector('input[name="texScaleX"]')?.value) || 1,
      scaleY: Number(el.querySelector('input[name="texScaleY"]')?.value) || 1,
      rotation: Number(el.querySelector('input[name="texRot"]')?.value) || 0,
      fit: el.querySelector('select[name="texFit"]')?.value || "fill",
      shiftObjects
    };
    const docs = shiftObjects ? ALL_EMBEDDED_DOCS : ["Level"];
    await runWithSceneUndo(scene, `Текстура этажа «${lvl.name}»`, docs, () => nudgeLevelTexture(lvl, patch));
    redrawOnion();
    this.render({ force: false });
  }

  static async #onDropControlled() {
    const controlled = (canvas?.tokens?.controlled ?? []).map(t => t.document).filter(Boolean);
    if (!controlled.length) return ui.notifications.warn("Выделите на холсте токен(ы), которые нужно сбросить вниз.");
    const applyDamage = this.element.querySelector('input[name="dropApplyDamage"]')?.checked !== false;
    const dc = Math.max(5, Math.min(30, Number(this.element.querySelector('input[name="dropDc"]')?.value) || 15));
    let moved = 0;
    for (const td of controlled) {
      const r = await dropTokenToLowerLevel(td, { applyDamage, dc, followView: controlled.length === 1 });
      if (r?.moved) moved++;
    }
    if (!moved) ui.notifications.info("Ниже нет этажа и токен уже стоит на полу.");
  }

  static async #onPreviewAsToken() {
    const scene = canvas?.scene;
    const tid = this.element.querySelector('select[name="previewToken"]')?.value;
    const doc = tid ? scene?.tokens?.get(tid) : null;
    if (!doc) return ui.notifications.warn("Выберите токен для предпросмотра.");
    if (!scene.tokenVision) {
      ui.notifications.warn("На этой сцене выключен «Обзор токенов» (tokenVision) — предпросмотр не покажет туман зрения.");
    }
    this.previewTokenId = doc.id;
    await switchToDocument(doc, { activateLayer: true, control: true, pan: true });
    ui.notifications.info(`Предпросмотр глазами «${doc.name}». Снимите выделение или нажмите «Сброс».`);
    this.render({ force: false });
  }

  static #onExitPreviewToken() {
    this.previewTokenId = null;
    canvas?.tokens?.releaseAll?.();
    this.render({ force: false });
  }

  /* ------------------------------ Вкладка 7: Диагностика 3.0 ------------------------------ */

  static #onToggleShowIgnored() {
    this.showIgnoredIssues = !this.showIgnoredIssues;
    this.render({ force: false });
  }

  static async #onToggleIgnoreIssue(event, target) {
    const scene = canvas?.scene;
    const issueId = target?.dataset?.issueId;
    if (!scene || !issueId) return;
    await toggleAuditIgnore(scene, issueId);
    this.#bumpCache();
    this.render({ force: false });
  }

  static async #onFixIssue(event, target) {
    const scene = canvas?.scene;
    const issueId = target?.dataset?.issueId;
    if (!scene || !issueId) return;
    let fixed = 0;
    await runWithSceneUndo(scene, `Диагностика: ${issueId}`, ["Scene", ...ALL_EMBEDDED_DOCS], async () => {
      fixed = await fixSceneLevelIssue(scene, issueId, { targetLevelId: canvas.level?.id ?? scene.initialLevel?.id });
    });
    if (fixed) ui.notifications.info(`Исправлено записей: ${fixed}.`);
    this.#bumpCache();
    redrawOnion();
    this.render({ force: false });
  }

  static async #onFixIssueItem(event, target) {
    const scene = canvas?.scene;
    const issueId = target?.dataset?.issueId;
    const itemId = target?.dataset?.itemId;
    if (!scene || !issueId || !itemId) return;
    let fixed = 0;
    await runWithSceneUndo(scene, `Диагностика: ${issueId} (1 эл.)`, ["Scene", ...ALL_EMBEDDED_DOCS], async () => {
      fixed = await fixSceneLevelIssue(scene, issueId, { targetLevelId: canvas.level?.id ?? scene.initialLevel?.id, itemId });
    });
    if (fixed) ui.notifications.info(`Исправлено записей: ${fixed}.`);
    this.#bumpCache();
    redrawOnion();
    this.render({ force: false });
  }

  static async #onFixAllSafe() {
    const scene = canvas?.scene;
    if (!scene) return;
    let fixed = 0;
    await runWithSceneUndo(scene, "Диагностика: починить всё безопасное", ["Scene", ...ALL_EMBEDDED_DOCS], async () => {
      fixed = await fixAllSafeSceneIssues(scene, { targetLevelId: canvas.level?.id ?? scene.initialLevel?.id });
    });
    if (fixed) ui.notifications.info(`Автоматически исправлено проблем: ${fixed}.`);
    else ui.notifications.info("Безопасных автоисправлений не потребовалось.");
    this.#bumpCache();
    redrawOnion();
    this.render({ force: false });
  }

  static async #onJumpIssueDoc(event, target) {
    const scene = canvas?.scene;
    const docName = target?.dataset?.docName;
    const id = target?.dataset?.docId;
    if (!scene || !docName || !id) return;
    const col = LAYER_BY_DOC[docName]?.collection;
    const doc = col ? scene[col]?.get(id) : null;
    if (doc) await switchToDocument(doc, { activateLayer: true, control: true, pan: true });
  }

  /* ------------------------------ Вкладка 8: Импорт, склейка и миграция ------------------------------ */

  static #onImportMoveUp(event, target) {
    const i = Number(target?.dataset?.idx);
    if (i > 0 && i < this.importQueue.length) {
      [this.importQueue[i - 1], this.importQueue[i]] = [this.importQueue[i], this.importQueue[i - 1]];
      this.render({ force: false });
    }
  }

  static #onImportMoveDown(event, target) {
    const i = Number(target?.dataset?.idx);
    if (i >= 0 && i < this.importQueue.length - 1) {
      [this.importQueue[i], this.importQueue[i + 1]] = [this.importQueue[i + 1], this.importQueue[i]];
      this.render({ force: false });
    }
  }

  static #onImportRemove(event, target) {
    const i = Number(target?.dataset?.idx);
    if (i >= 0 && i < this.importQueue.length) {
      this.importQueue.splice(i, 1);
      this.render({ force: false });
    }
  }

  static #onImportClear() {
    this.importQueue = [];
    this.render({ force: false });
  }

  static async #onRunImportFloors() {
    const scene = canvas?.scene;
    if (!scene || !this.importQueue.length) return ui.notifications.warn("Сначала выберите файлы этажей (.png/.webp/.webm/.dd2vtt).");
    const el = this.element;
    const res = await importMultiFloorEntries(scene, this.importQueue, {
      stepHeight: Number(el.querySelector('input[name="impStep"]')?.value) || 4,
      seeBelow: !!el.querySelector('input[name="impSeeBelow"]')?.checked,
      indoor: !!el.querySelector('input[name="impIndoor"]')?.checked,
      importWalls: !!el.querySelector('input[name="impWalls"]')?.checked,
      importLights: !!el.querySelector('input[name="impLights"]')?.checked,
      createSurfaces: !!el.querySelector('input[name="impSurfaces"]')?.checked,
      compressWebp: !!el.querySelector('input[name="impWebp"]')?.checked,
      fitScene: !!el.querySelector('input[name="impFitScene"]')?.checked,
      replaceEmpty: !!el.querySelector('input[name="impReplaceEmpty"]')?.checked
    });
    this.importQueue = [];
    this.#bumpCache();
    ui.notifications.info(`Импорт завершён: этажей ${res.levels}, стен ${res.walls}, света ${res.lights}.`);
    this.activeTab = "stack";
    this.render({ force: false });
  }

  static async #onRunMergeScenes() {
    const scene = canvas?.scene;
    if (!scene) return;
    const el = this.element;
    const ids = [...el.querySelectorAll('input[name="mergeSceneId"]:checked')].map(c => c.value);
    if (!ids.length) return ui.notifications.warn("Отметьте хотя бы одну сцену для склейки.");
    const createSurfaces = !!el.querySelector('input[name="mergeSurfaces"]')?.checked;
    const res = await mergeScenesIntoLevels(scene, ids, { createSurfaces });
    this.#bumpCache();
    ui.notifications.info(`Склейка завершена: добавлено этажей ${res.levels}, перенесено объектов ${res.docs}.`);
    this.activeTab = "stack";
    this.render({ force: false });
  }

  static async #onRunMigrateLegacy() {
    const scene = canvas?.scene;
    if (!scene) return;
    const cleanFlags = this.element.querySelector('input[name="migCleanFlags"]')?.checked !== false;
    let res = null;
    await runWithSceneUndo(scene, "Миграция Levels → v14", ["Scene", ...ALL_EMBEDDED_DOCS], async () => {
      res = await migrateLegacyLevels(scene, { cleanFlags });
    });
    this.#bumpCache();
    ui.notifications.info(`Миграция Levels → v14: этажей ${res?.levelsCreated ?? 0}, объектов ${res?.docsUpdated ?? 0}, лестниц ${res?.stairsCreated ?? 0}.`);
    this.activeTab = "stack";
    this.render({ force: false });
  }

  static #onExportWorkshopJson() {
    const text = buildWorkshopExportJson();
    const blob = new Blob([text], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vedmak-scene-workshop-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    ui.notifications.info("Библиотека пресетов экспортирована в JSON.");
  }

  static #onImportWorkshopJsonClick() {
    this.element.querySelector('input[name="workshopJsonFile"]')?.click();
  }
}

export { drawLos3D, clearLos3D, toggleLos3D, toggleOnion };
