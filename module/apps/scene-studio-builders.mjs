// Конструкторы 3.0 и шаблоны Мастерской сцен (ленивая загрузка внутри чанка Студии):
// — Интерактивное рисование областей на холсте (Canvas Draw Mode: прямоугольник/круг, Hole Brush, 2-шаговый телепорт).
// — Все нативные RegionBehavior Foundry v14: changeLevel, teleportToken (+ 13 WebGL-переходов и межсценовые порталы),
//   defineSurface (+ exposure для балконов/стен!), modifyMovementCost (+ null = непроходимо), applyActiveEffect
//   (огонь/яд/мороз/двимерит), toggleBehavior (рычаги/плиты), pauseGame + displayScrollingText (засада 2.0).
// — Оверлейная крыша-тайл v14 (restrictions.{light,weather} + мультирежим occlusion.modes вкл. SURFACE).
// — 6 пресетов зданий (с опцией «С каркасом» и «Заменить пустой этаж») + пользовательские шаблоны мира.

import { SYSTEM_ID } from "../util.mjs";
import { setWorldSetting } from "../core/sockets.mjs";
import {
  SCENE_LAYERS, setLevelIndoor, setLevelDarkness, getLevelDarkness, isIndoorLevel,
  syncSurfaceHolesForStairs, levelBaseElevation, switchToDocument, countLayerDocsOnLevel,
  waitCanvasReady
} from "../core/levels.mjs";
import { beginCanvasMode, stopActiveCanvasMode, clientToCanvasPoint } from "./scene-workshop-grid.mjs";
import { runWithSceneUndo } from "./scene-workshop-undo.mjs";

/** Встроенные архитектурные пресеты зданий под сеттинг «Ведьмака». */
export const BUILDING_PRESETS = Object.freeze({
  tavern: {
    label: "Таверна (Подвал + 1 эт. + 2 эт. + Крыша)",
    levels: [
      { name: "Подвал", bottom: -4, top: 0, seePrev: false, indoor: true, darkness: 0.75 },
      { name: "Первый этаж", bottom: 0, top: 4, seePrev: false, indoor: true, initial: true },
      { name: "Второй этаж", bottom: 4, top: 8, seePrev: true, indoor: true },
      { name: "Крыша", bottom: 8, top: 14, seePrev: true, indoor: false }
    ]
  },
  tower: {
    label: "Дозорная башня (3 яруса + Площадка)",
    levels: [
      { name: "1 ярус (Вход)", bottom: 0, top: 4, seePrev: false, indoor: true, initial: true },
      { name: "2 ярус (Казарма)", bottom: 4, top: 8, seePrev: true, indoor: true },
      { name: "3 ярус (Арсенал)", bottom: 8, top: 12, seePrev: true, indoor: true },
      { name: "Верхняя площадка", bottom: 12, top: 20, seePrev: true, indoor: false }
    ]
  },
  keep: {
    label: "Двор + Крепостная стена",
    levels: [
      { name: "Внутренний двор", bottom: 0, top: 6, seePrev: false, indoor: false, initial: true },
      { name: "Боевой ход стены", bottom: 6, top: 14, seePrev: true, indoor: false }
    ]
  },
  ship: {
    label: "Корабль / Драккар (Трюм + 2 палубы + Марс)",
    levels: [
      { name: "Трюм", bottom: -4, top: 0, seePrev: false, indoor: true, darkness: 0.7 },
      { name: "Нижняя палуба", bottom: 0, top: 3, seePrev: false, indoor: true, darkness: 0.35 },
      { name: "Верхняя палуба", bottom: 3, top: 9, seePrev: true, indoor: false, initial: true },
      { name: "Марс / Мачта", bottom: 9, top: 18, seePrev: true, indoor: false }
    ]
  },
  crypt: {
    label: "Склеп / Катакомбы (Поверхность + 2 яруса тьмы)",
    levels: [
      { name: "Глубинный склеп", bottom: -8, top: -4, seePrev: false, indoor: true, darkness: 1.0 },
      { name: "Катакомбы (1 ярус)", bottom: -4, top: 0, seePrev: false, indoor: true, darkness: 0.9 },
      { name: "Поверхность / Кладбище", bottom: 0, top: 10, seePrev: false, indoor: false, initial: true }
    ]
  },
  manor: {
    label: "Особняк / Замок (Подземелье + 2 эт. + Чердак + Крыша)",
    levels: [
      { name: "Подземелье", bottom: -4, top: 0, seePrev: false, indoor: true, darkness: 0.85 },
      { name: "Первый этаж", bottom: 0, top: 4, seePrev: false, indoor: true, initial: true },
      { name: "Второй этаж", bottom: 4, top: 8, seePrev: true, indoor: true },
      { name: "Чердак", bottom: 8, top: 11, seePrev: false, indoor: true, darkness: 0.5 },
      { name: "Крыша", bottom: 11, top: 18, seePrev: true, indoor: false }
    ]
  }
});

/** Пресеты опасных тактических зон «Ведьмака» (на базе v14 RegionBehavior). */
export const WITCHER_HAZARD_PRESETS = Object.freeze([
  { key: "fire", label: "Огонь / Пожар", color: "#e8632a", status: "burning", text: "Пламя обжигает! (Горение)", hint: "displayScrollingText + напоминание Горения" },
  { key: "poison", label: "Ядовитый дым / Газ", color: "#76b85a", status: "poisoned", text: "Едкий ядовитый дым! (Отравление)", hint: "Токсичное облако + предупреждение" },
  { key: "frost", label: "Лютый мороз / Лёд", color: "#6ab4e8", status: "frozen", text: "Пронизывающий холод сковывает движения!", hint: "Зона обморожения + замедление ×1.5" },
  { key: "dimeritium", label: "Зона двимерита", color: "#5cb8b2", noMagic: true, text: "Двимеритовая пыль глушит магию!", hint: "Блокирует сотворение магии (cast/resolve.mjs)!" },
  { key: "darkZone", label: "Локальная тьма / Туман", color: "#4e5678", darkness: 0.9, text: "Густая мгла поглощает свет (+2/+5 к СЛ).", hint: "Локальный adjustDarknessLevel 90%" },
  { key: "ledgeDrop", label: "Край обрыва / Провал", color: "#d9534f", pause: true, text: "Опасный край обрыва! Проверьте падение вниз.", hint: "Пауза при входе + предупреждение падения" }
]);

export function getCustomPresets() {
  try {
    const raw = game.settings.get(SYSTEM_ID, "customScenePresets");
    return Array.isArray(raw?.list) ? raw.list : [];
  } catch {
    return [];
  }
}

export async function saveSceneAsCustomPreset(scene, name) {
  if (!scene || !game.user?.isGM) return null;
  const cleanName = String(name ?? "").trim();
  if (!cleanName) return null;
  const sorted = [...(scene.levels?.sorted ?? [])];
  if (!sorted.length) return null;
  const initId = scene.initialLevel?.id ?? null;
  const levels = sorted.map((l, idx) => {
    const prevId = idx > 0 ? sorted[idx - 1].id : null;
    const dark = getLevelDarkness(scene, l.id);
    return {
      name: l.name || `Этаж ${idx + 1}`,
      bottom: l._source?.elevation?.bottom ?? 0,
      top: l._source?.elevation?.top ?? 10,
      seePrev: !!(prevId && l.visibility?.levels?.has(prevId)),
      indoor: isIndoorLevel(scene, l.id),
      initial: l.id === initId,
      darkness: dark ? dark.modifier : null
    };
  });
  const entry = {
    id: foundry.utils.randomID(),
    label: `${cleanName} (${levels.length} эт.)`,
    name: cleanName,
    levels
  };
  const list = [...getCustomPresets(), entry];
  await setWorldSetting("customScenePresets", { list });
  return entry;
}

export async function deleteCustomPreset(presetId) {
  if (!game.user?.isGM || !presetId) return false;
  const list = getCustomPresets().filter(p => p.id !== presetId);
  await setWorldSetting("customScenePresets", { list });
  return true;
}

/** Применить шаблон здания к сцене (`replaceEmpty`: удалить пустой стартовый этаж; `withSkeleton`: создать перекрытия, лестницу и «Вход»). */
export async function applyBuildingPreset(scene, preset, { replaceEmpty = true, withSkeleton = false } = {}) {
  if (!scene || !preset?.levels?.length || !game.user?.isGM) return [];
  const oldLevels = [...scene.levels.sorted];
  const emptyOldIds = [];
  if (replaceEmpty && oldLevels.length === 1) {
    const only = oldLevels[0];
    const hasDocs = SCENE_LAYERS.some(m => countLayerDocsOnLevel(scene, m.collection, only.id, { includeAllLevels: false }) > 0);
    if (!hasDocs && !only.background?.src) emptyOldIds.push(only.id);
  }

  let createdIds = [];
  await runWithSceneUndo(scene, `Пресет здания «${preset.label || preset.name || "Здание"}»`, ["Scene", "Level", "Region"], async () => {
    let sortCursor = (oldLevels.at(-1)?.sort ?? 0) + CONST.SORT_INTEGER_DENSITY;
    let prevId = null;
    let initialId = null;
    for (const def of preset.levels) {
      const vis = def.seePrev && prevId ? [prevId] : [];
      const [created] = await scene.createEmbeddedDocuments("Level", [{
        name: def.name,
        elevation: { bottom: def.bottom ?? 0, top: def.top ?? 10 },
        sort: sortCursor,
        visibility: { levels: vis }
      }]);
      sortCursor += CONST.SORT_INTEGER_DENSITY;
      if (created) {
        createdIds.push(created.id);
        prevId = created.id;
        if (def.initial) initialId = created.id;
        if (def.indoor) await setLevelIndoor(created, true, { withRegion: true });
        if (Number.isFinite(def.darkness)) {
          await setLevelDarkness(created, { mode: 0, modifier: def.darkness });
        }
      }
    }
    if (initialId) await scene.update({ initialLevel: initialId });
    else if (createdIds.length) await scene.update({ initialLevel: createdIds[0] });
    if (emptyOldIds.length && createdIds.length) {
      await scene.deleteEmbeddedDocuments("Level", emptyOldIds);
    }

    if (withSkeleton && createdIds.length >= 2) {
      // Создаём сквозную лестницу 2×2 и перекрытия с авто-проёмами + «Вход» на стартовом этаже
      await buildStairsRegion(scene, { name: "Главная лестница", cells: 2, levelIds: createdIds, autoCutHole: false, focus: false });
      for (let i = 1; i < createdIds.length; i++) {
        const def = preset.levels[i];
        if (def?.seePrev) {
          await buildSurfaceRegion(scene, { levelId: createdIds[i], placement: "bottom", exposure: true, autoCutStairs: true });
        }
      }
      if (!(scene.regions ?? []).some(r => /^(вход|прибытие|нексус)/i.test(r.name || ""))) {
        const initLvl = scene.levels.get(initialId ?? createdIds[0]);
        const box = centeredGridRect(scene, 3, -3);
        if (initLvl) {
          await scene.createEmbeddedDocuments("Region", [{
            name: "Вход",
            color: "#7f9a6c",
            levels: [initLvl.id],
            elevation: { bottom: initLvl._source.elevation.bottom, top: initLvl._source.elevation.top },
            visibility: CONST.REGION_VISIBILITY?.GAMEMASTER ?? 1,
            shapes: [{ type: "rectangle", ...box }]
          }]);
        }
      }
    }
  });
  if (createdIds.length) await scene.view({ level: scene.initialLevel?.id ?? createdIds[0] });
  return createdIds;
}

/* -------------------------------------------------------------------------- */
/*  Геометрия размещения и Canvas Draw Mode (прямое рисование на холсте)       */
/* -------------------------------------------------------------------------- */

function centeredGridRect(scene, cells = 2, offsetCellsX = 0, cellsY = null) {
  const gs = Number(scene.grid?.size) || 100;
  const rect = scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width || 2000, height: scene.height || 2000 };
  const w = gs * Math.max(1, Math.min(20, Number(cells) || 2));
  const h = gs * Math.max(1, Math.min(20, Number(cellsY ?? cells) || 2));
  const cx = (canvas?.stage?.pivot?.x ?? (rect.x + rect.width / 2)) + offsetCellsX * gs;
  const cy = canvas?.stage?.pivot?.y ?? (rect.y + rect.height / 2);
  return {
    x: Math.round((cx - w / 2) / gs) * gs,
    y: Math.round((cy - h / 2) / gs) * gs,
    width: w,
    height: h
  };
}

/**
 * Интерактивное рисование прямоугольной или круглой фигуры прямо на холсте с привязкой к сетке.
 * Сворачивает окно Мастерской на время рисования и возвращает готовую фигуру `Region` в `onComplete(shape)`.
 */
export function startCanvasShapeDraw({
  title = "Нарисуйте область",
  hint = "Зажмите ЛКМ и растяните область (Shift — без привязки к сетке, Esc — отмена)",
  shapeType = "rectangle", // "rectangle" | "circle"
  color = 0x5ec7d4,
  onComplete = null
} = {}) {
  const scene = canvas?.scene;
  if (!scene || !game.user?.isGM || !canvas?.ready) return false;
  const gs = Number(scene.grid?.size) || 100;

  const g = new PIXI.Graphics();
  g.name = "vedmak-shape-draw";
  g.zIndex = 922;
  g.eventMode = "none";
  canvas.interface.addChild(g);
  if (canvas.interface.sortableChildren) canvas.interface.sortChildren();

  let p0 = null, p1 = null, dragging = false;
  const snap = (pt, free) => free ? { x: Math.round(pt.x), y: Math.round(pt.y) }
    : { x: Math.round(pt.x / gs) * gs, y: Math.round(pt.y / gs) * gs };

  const buildShape = () => {
    if (!p0 || !p1) return null;
    if (shapeType === "circle") {
      const r = Math.max(20, Math.round(Math.hypot(p1.x - p0.x, p1.y - p0.y)));
      return { type: "circle", x: p0.x, y: p0.y, radius: r };
    }
    const x = Math.min(p0.x, p1.x), y = Math.min(p0.y, p1.y);
    const width = Math.max(gs / 2, Math.abs(p1.x - p0.x));
    const height = Math.max(gs / 2, Math.abs(p1.y - p0.y));
    return { type: "rectangle", x, y, width, height };
  };

  const redraw = () => {
    if (g.destroyed) return;
    g.clear();
    const sh = buildShape();
    if (!sh) return;
    g.lineStyle(2.6, color, 0.95).beginFill(color, 0.18);
    if (sh.type === "circle") g.drawCircle(sh.x, sh.y, sh.radius);
    else g.drawRect(sh.x, sh.y, sh.width, sh.height);
    g.endFill();
  };

  const view = canvas.app?.view;
  const onDown = ev => {
    if (g.destroyed || ev.target !== view) return;
    if (ev.button === 2) { ev.preventDefault(); stopActiveCanvasMode(); return; }
    if (ev.button !== 0) return;
    const pt = clientToCanvasPoint(ev);
    if (!pt) return;
    ev.stopPropagation();
    p0 = snap(pt, ev.shiftKey);
    p1 = p0;
    dragging = true;
    redraw();
  };
  const onMove = ev => {
    if (g.destroyed || !dragging) return;
    const pt = clientToCanvasPoint(ev);
    if (!pt) return;
    p1 = snap(pt, ev.shiftKey);
    redraw();
  };
  const onUp = async ev => {
    if (g.destroyed || !dragging) return;
    dragging = false;
    const sh = buildShape();
    stopActiveCanvasMode();
    if (sh && typeof onComplete === "function") await onComplete(sh, ev);
  };

  view?.addEventListener("pointerdown", onDown, true);
  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);

  const studio = foundry.applications.instances.get("vedmak-scene-studio");
  studio?.minimize?.().catch(() => {});

  beginCanvasMode("shapeDraw", {
    title, hint,
    onCleanup: ({ switching = false } = {}) => {
      view?.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      try { if (!g.destroyed) { g.parent?.removeChild(g); g.destroy(); } } catch {}
      if (!switching) studio?.maximize?.().catch(() => {});
    }
  });
  return true;
}

/** Кисть проёмов (Hole Brush): нарисуйте проём прямо на холсте — он вырежет `hole: true` в выбранном перекрытии. */
export function startHoleBrush(scene, surfaceRegionId) {
  const reg = scene?.regions?.get(surfaceRegionId);
  if (!reg || !game.user?.isGM) {
    ui.notifications.warn("Выберите перекрытие defineSurface для вырезания проёма.");
    return false;
  }
  return startCanvasShapeDraw({
    title: `Кисть проёмов: ${reg.name}`,
    hint: "Растяните прямоугольник проёма (атриум, балкон, люк) прямо по карте · Esc — отмена",
    shapeType: "rectangle",
    color: 0xd69a5c,
    onComplete: async shape => {
      await runWithSceneUndo(scene, `Проём в «${reg.name}»`, ["Region"], async () => {
        const shapes = foundry.utils.deepClone(reg._source?.shapes ?? []);
        shapes.push({ ...shape, hole: true });
        await reg.update({ shapes });
      });
      ui.notifications.info(`Вырезан проём в «${reg.name}».`);
    }
  });
}

/* -------------------------------------------------------------------------- */
/*  Конструкторы Region / Tile для Foundry v14                                 */
/* -------------------------------------------------------------------------- */

/** 1. Лестница / Люк / Переход (`changeLevel` Region) + опция авто-проёма в перекрытиях. */
export async function buildStairsRegion(scene, {
  name = "Лестница", cells = 2, shape = null, levelIds = [], autoCutHole = true, focus = true
} = {}) {
  if (!scene || !game.user?.isGM || levelIds.length < 2) return null;
  const lvls = levelIds.map(id => scene.levels.get(id)).filter(Boolean);
  if (lvls.length < 2) return null;
  const bottoms = lvls.map(l => l._source.elevation.bottom).filter(Number.isFinite);
  const tops = lvls.map(l => l._source.elevation.top).filter(Number.isFinite);
  const elevation = {
    bottom: bottoms.length ? Math.min(...bottoms) : null,
    top: tops.length ? Math.max(...tops) : null
  };
  const sh = shape ?? { type: "rectangle", ...centeredGridRect(scene, cells) };
  const actions = Object.keys(CONFIG.Token?.movement?.actions ?? { walk: true, climb: true, fly: true })
    .filter(k => k !== "displace");

  const [created] = await scene.createEmbeddedDocuments("Region", [{
    name: String(name || "Лестница").trim(),
    color: "#5ec7d4",
    levels: lvls.map(l => l.id),
    elevation,
    visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
    shapes: [sh],
    behaviors: [{
      name: "Смена этажа",
      type: "changeLevel",
      disabled: false,
      system: { movementActions: actions }
    }]
  }]);
  if (created && autoCutHole) {
    for (const surf of scene.regions ?? []) {
      if (surf.id === created.id) continue;
      if (surf.behaviors?.some(b => !b.disabled && b.type === "defineSurface")) {
        await syncSurfaceHolesForStairs(scene, surf);
      }
    }
  }
  if (created && focus) await switchToDocument(created, { activateLayer: true, control: true, pan: true });
  return created ?? null;
}

/**
 * 2. Парный переход / Портал / Смещённая лестница / Люк-ловушка (`teleportToken` + WebGL transition v14).
 */
export async function buildPairedTeleport(scene, {
  name = "Портал",
  fromLevelId = null,
  toLevelId = null,
  bidirectional = true,
  choice = true,
  placement = "center",
  transitionType = "",
  transitionDuration = 800,
  cells = 2,
  shapeA = null,
  shapeB = null
} = {}) {
  if (!scene || !game.user?.isGM) return null;
  const lvlA = scene.levels.get(fromLevelId) ?? canvas?.level ?? scene.initialLevel;
  const lvlB = scene.levels.get(toLevelId) ?? lvlA;
  if (!lvlA || !lvlB) return null;

  const sameFloor = lvlA.id === lvlB.id;
  const shA = shapeA ?? { type: "rectangle", ...centeredGridRect(scene, cells, sameFloor ? -2 : 0) };
  const shB = shapeB ?? { type: "rectangle", ...centeredGridRect(scene, cells, sameFloor ? 2 : 0) };
  const label = String(name || "Портал").trim();

  const [regA, regB] = await scene.createEmbeddedDocuments("Region", [
    {
      name: `${label} (Вход · ${lvlA.name})`,
      color: "#b787f0",
      levels: [lvlA.id],
      elevation: { bottom: lvlA._source.elevation.bottom, top: lvlA._source.elevation.top },
      visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
      shapes: [shA]
    },
    {
      name: `${label} (Выход · ${lvlB.name})`,
      color: "#9a6bd4",
      levels: [lvlB.id],
      elevation: { bottom: lvlB._source.elevation.bottom, top: lvlB._source.elevation.top },
      visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
      shapes: [shB]
    }
  ]);
  if (!regA || !regB) return null;

  const validPlacement = ["random", "center", "relative"].includes(placement) ? placement : "center";
  const trans = transitionType && CONFIG.Canvas?.sceneTransitions?.[transitionType]
    ? { type: transitionType, duration: Math.max(200, Math.min(4000, Number(transitionDuration) || 800)) }
    : undefined;

  await regA.createEmbeddedDocuments("RegionBehavior", [{
    name: `Переход → ${lvlB.name}`,
    type: "teleportToken",
    disabled: false,
    system: {
      destinations: [regB.uuid],
      placement: validPlacement,
      snap: true,
      choice: !!choice,
      revealed: true,
      ...(trans ? { transition: trans } : {})
    }
  }]);
  if (bidirectional) {
    await regB.createEmbeddedDocuments("RegionBehavior", [{
      name: `Переход → ${lvlA.name}`,
      type: "teleportToken",
      disabled: false,
      system: {
        destinations: [regA.uuid],
        placement: validPlacement,
        snap: true,
        choice: !!choice,
        revealed: true,
        ...(trans ? { transition: trans } : {})
      }
    }]);
  }
  await switchToDocument(regA, { activateLayer: true, control: true, pan: true });
  return { from: regA, to: regB };
}

/** 2-шаговое рисование парного телепорта на холсте: Вход А → автопереход на целевой этаж → Выход Б. */
export async function startTwoStepTeleportDraw(scene, opts = {}) {
  const lvlA = scene?.levels?.get(opts.fromLevelId) ?? canvas?.level ?? scene?.initialLevel;
  const lvlB = scene?.levels?.get(opts.toLevelId) ?? lvlA;
  if (!scene || !lvlA || !lvlB || !game.user?.isGM) return false;

  if (canvas?.scene?.id === scene.id && canvas.level?.id !== lvlA.id) {
    await scene.view({ level: lvlA.id });
    await waitCanvasReady(5000, { sceneId: scene.id, levelId: lvlA.id });
  }

  return startCanvasShapeDraw({
    title: `Портал (шаг 1/2 — Вход на «${lvlA.name}»)`,
    hint: "Нарисуйте точку входа (А) на карте · Esc — отмена",
    color: 0xb787f0,
    onComplete: async shapeA => {
      if (canvas.level?.id !== lvlB.id) {
        await scene.view({ level: lvlB.id });
        await waitCanvasReady(5000, { sceneId: scene.id, levelId: lvlB.id });
      }
      startCanvasShapeDraw({
        title: `Портал (шаг 2/2 — Выход на «${lvlB.name}»)`,
        hint: "Теперь нарисуйте точку выхода (Б) на целевом этаже · Esc — отмена",
        color: 0x9a6bd4,
        onComplete: async shapeB => {
          await runWithSceneUndo(scene, `Портал «${opts.name || "Портал"}»`, ["Region"], async () => {
            await buildPairedTeleport(scene, { ...opts, fromLevelId: lvlA.id, toLevelId: lvlB.id, shapeA, shapeB });
          });
          ui.notifications.info(`Парный переход «${opts.name || "Портал"}» создан.`);
        }
      });
    }
  });
}

/** 3. Перекрытие пола / потолка (`defineSurface` + `exposure` v14) + авто-проёмы под все лестницы. */
export async function buildSurfaceRegion(scene, {
  levelId = null, placement = "bottom",
  light = true, sight = true, sound = true, move = true, occlusion = true, exposure = false, culling = false,
  shape = null, autoCutStairs = true
} = {}) {
  if (!scene || !game.user?.isGM) return null;
  const lvl = scene.levels.get(levelId) ?? canvas?.level ?? scene.initialLevel;
  if (!lvl) return null;
  const rect = scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width || 2000, height: scene.height || 2000 };
  const placeRu = { bottom: "Пол", top: "Потолок", both: "Пол и потолок" }[placement] ?? "Перекрытие";
  const sh = shape ?? { type: "rectangle", x: rect.x, y: rect.y, width: rect.width, height: rect.height };

  const [created] = await scene.createEmbeddedDocuments("Region", [{
    name: `${placeRu}: ${lvl.name}`,
    color: "#d69a5c",
    levels: [lvl.id],
    elevation: { bottom: lvl._source.elevation.bottom, top: lvl._source.elevation.top },
    visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
    shapes: [sh],
    behaviors: [{
      name: placeRu,
      type: "defineSurface",
      disabled: false,
      system: {
        placement,
        light: !!light, sight: !!sight, sound: !!sound, move: !!move,
        occlusion: !!occlusion, exposure: !!exposure, culling: !!culling
      }
    }]
  }]);
  let holes = 0;
  if (created && autoCutStairs) holes = await syncSurfaceHolesForStairs(scene, created);
  return { region: created ?? null, holes };
}

/** 4. Труднопроходимый рельеф или непроходимая пропасть/вода (`modifyMovementCost` v14; `impassable: true` → `null` для пеших!). */
export async function buildDifficultTerrainRegion(scene, {
  name = "Сложная местность", levelId = null, multiplier = 2, impassable = false, cells = 3, shape = null
} = {}) {
  if (!scene || !game.user?.isGM) return null;
  const lvl = scene.levels.get(levelId) ?? canvas?.level ?? scene.initialLevel;
  if (!lvl) return null;
  const mult = impassable ? null : Math.max(0.5, Math.min(5, Number(multiplier) || 2));
  const difficulties = {};
  for (const [action, cfg] of Object.entries(CONFIG.Token?.movement?.actions ?? { walk: {} })) {
    if (cfg?.terrainAction !== undefined || cfg?.deriveTerrainDifficulty !== undefined) continue;
    if (action === "fly" || action === "blink") difficulties[action] = 1;
    else if (impassable && (action === "jump" || action === "swim")) difficulties[action] = 2;
    else difficulties[action] = mult;
  }
  const sh = shape ?? { type: "rectangle", ...centeredGridRect(scene, cells) };
  const suffix = impassable ? "(непроходимо пешком)" : `(×${mult})`;
  const [created] = await scene.createEmbeddedDocuments("Region", [{
    name: `${String(name || "Сложная местность").trim()} ${suffix}`,
    color: impassable ? "#c9624b" : "#9cb36b",
    levels: [lvl.id],
    elevation: { bottom: lvl._source.elevation.bottom, top: lvl._source.elevation.top },
    visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
    shapes: [sh],
    behaviors: [{
      name: impassable ? "Непроходимая преграда" : `Стоимость шага ×${mult}`,
      type: "modifyMovementCost",
      disabled: false,
      system: { difficulties }
    }]
  }]);
  if (created) await switchToDocument(created, { activateLayer: true, control: true, pan: true });
  return created ?? null;
}

/** 5. Триггер засады / входа (`pauseGame` + `displayScrollingText`, опционально привязка к Волне или Состоянию). */
export async function buildAmbushTriggerRegion(scene, {
  name = "Засада / Вход", levelId = null,
  text = "Впереди слышен шорох в темноте…",
  pause = true, once = true, cells = 3, shape = null
} = {}) {
  if (!scene || !game.user?.isGM) return null;
  const lvl = scene.levels.get(levelId) ?? canvas?.level ?? scene.initialLevel;
  if (!lvl) return null;
  const sh = shape ?? { type: "rectangle", ...centeredGridRect(scene, cells) };
  const behaviors = [];
  if (pause) {
    behaviors.push({
      name: "Пауза при входе",
      type: "pauseGame",
      disabled: false,
      system: { once: !!once }
    });
  }
  const msg = String(text ?? "").trim();
  if (msg) {
    behaviors.push({
      name: "Атмосферный текст",
      type: "displayScrollingText",
      disabled: false,
      system: {
        events: [CONST.REGION_EVENTS?.TOKEN_ANIMATE_IN ?? "tokenAnimateIn"],
        text: msg,
        color: "#f1e2c2",
        visibility: 2,
        once: !!once
      }
    });
  }
  if (!behaviors.length) return null;
  const [created] = await scene.createEmbeddedDocuments("Region", [{
    name: String(name || "Триггер").trim(),
    color: "#e06d55",
    levels: [lvl.id],
    elevation: { bottom: lvl._source.elevation.bottom, top: lvl._source.elevation.top },
    visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
    shapes: [sh],
    behaviors
  }]);
  if (created) await switchToDocument(created, { activateLayer: true, control: true, pan: true });
  return created ?? null;
}

/** 6. Тактическая опасная зона Ведьмака (Огонь, Яд, Мороз, Двимерит, Локальная тьма, Обрыв). */
export async function buildWitcherHazardRegion(scene, {
  presetKey = "fire", name = "", levelId = null, cells = 3, shape = null
} = {}) {
  if (!scene || !game.user?.isGM) return null;
  const pre = WITCHER_HAZARD_PRESETS.find(p => p.key === presetKey) ?? WITCHER_HAZARD_PRESETS[0];
  const lvl = scene.levels.get(levelId) ?? canvas?.level ?? scene.initialLevel;
  if (!lvl) return null;
  const sh = shape ?? { type: "rectangle", ...centeredGridRect(scene, cells) };
  const behaviors = [];
  if (pre.text) {
    behaviors.push({
      name: "Оповещение",
      type: "displayScrollingText",
      disabled: false,
      system: {
        events: [CONST.REGION_EVENTS?.TOKEN_ANIMATE_IN ?? "tokenAnimateIn"],
        text: pre.text,
        color: pre.color,
        visibility: 2,
        once: false
      }
    });
  }
  if (pre.pause) {
    behaviors.push({ name: "Пауза", type: "pauseGame", disabled: false, system: { once: true } });
  }
  if (Number.isFinite(pre.darkness)) {
    behaviors.push({
      name: "Локальная тьма",
      type: "adjustDarknessLevel",
      disabled: false,
      system: { mode: 0, modifier: pre.darkness }
    });
  }
  if (pre.key === "frost") {
    const difficulties = {};
    for (const [action, cfg] of Object.entries(CONFIG.Token?.movement?.actions ?? { walk: {} })) {
      if (cfg?.terrainAction !== undefined || cfg?.deriveTerrainDifficulty !== undefined) continue;
      difficulties[action] = action === "fly" || action === "blink" ? 1 : 1.5;
    }
    behaviors.push({ name: "Гололёд ×1.5", type: "modifyMovementCost", disabled: false, system: { difficulties } });
  }
  const flags = pre.noMagic
    ? { [SYSTEM_ID]: { zone: { noMagic: true, itemName: pre.label, permanent: true } } }
    : { [SYSTEM_ID]: { hazard: pre.key } };

  const [created] = await scene.createEmbeddedDocuments("Region", [{
    name: String(name || pre.label).trim(),
    color: pre.color,
    levels: [lvl.id],
    elevation: { bottom: lvl._source.elevation.bottom, top: lvl._source.elevation.top },
    visibility: CONST.REGION_VISIBILITY?.ALWAYS ?? 2,
    shapes: [sh],
    behaviors,
    flags
  }]);
  if (created) await switchToDocument(created, { activateLayer: true, control: true, pan: true });
  return created ?? null;
}

/** 7. Рычаг / Нажимная плита (`toggleBehavior` v14): включает или отключает выбранное поведение другой области. */
export async function buildLeverTriggerRegion(scene, {
  name = "Нажимная плита / Рычаг", levelId = null, targetBehaviorUuid = "", action = "disable", cells = 1, shape = null
} = {}) {
  if (!scene || !targetBehaviorUuid || !game.user?.isGM) return null;
  const lvl = scene.levels.get(levelId) ?? canvas?.level ?? scene.initialLevel;
  if (!lvl) return null;
  const sh = shape ?? { type: "rectangle", ...centeredGridRect(scene, cells) };
  const [created] = await scene.createEmbeddedDocuments("Region", [{
    name: String(name || "Рычаг").trim(),
    color: "#e6c36e",
    levels: [lvl.id],
    elevation: { bottom: lvl._source.elevation.bottom, top: lvl._source.elevation.top },
    visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
    shapes: [sh],
    behaviors: [{
      name: action === "enable" ? "Активировать механизм" : "Отключить механизм",
      type: "toggleBehavior",
      disabled: false,
      system: {
        events: [CONST.REGION_EVENTS?.TOKEN_ENTER ?? "tokenEnter"],
        enable: action === "enable" ? [targetBehaviorUuid] : [],
        disable: action === "disable" ? [targetBehaviorUuid] : []
      }
    }]
  }]);
  if (created) await switchToDocument(created, { activateLayer: true, control: true, pan: true });
  return created ?? null;
}

/** 8. Оверлейная крыша / козырёк (`Tile` с нативной окклюзией v14 + `restrictions.{light, weather}`). */
export async function buildRoofTile(scene, {
  levelId = null, img = "", mode = "FADE", alpha = 0.15, restrictLight = true, restrictWeather = true, shape = null
} = {}) {
  if (!scene || !game.user?.isGM) return null;
  const src = String(img || "").trim();
  if (!src) {
    ui.notifications.warn("Сначала выберите изображение крыши/козырька.");
    return null;
  }
  const lvl = scene.levels.get(levelId) ?? canvas?.level ?? scene.initialLevel;
  if (!lvl) return null;
  const rect = shape ?? scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width || 2000, height: scene.height || 2000 };
  const topElev = Number.isFinite(lvl._source?.elevation?.top)
    ? lvl._source.elevation.top
    : levelBaseElevation(scene, lvl) + 4;
  const modes = Array.isArray(mode)
    ? mode.map(m => CONST.OCCLUSION_MODES?.[m]).filter(Number.isFinite)
    : [CONST.OCCLUSION_MODES?.[mode] ?? CONST.OCCLUSION_MODES?.FADE ?? 1];

  const [created] = await scene.createEmbeddedDocuments("Tile", [{
    texture: { src },
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    elevation: topElev,
    levels: [lvl.id],
    restrictions: { light: !!restrictLight, weather: !!restrictWeather },
    occlusion: {
      modes: modes.length ? modes : [1],
      alpha: Math.max(0, Math.min(1, (alpha !== "" && alpha != null && Number.isFinite(Number(alpha))) ? Number(alpha) : 0.15))
    }
  }]);
  if (created) await switchToDocument(created, { activateLayer: true, control: true, pan: true });
  return created ?? null;
}
