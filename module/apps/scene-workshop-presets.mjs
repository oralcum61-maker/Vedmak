// Палитра быстрых пресетов «Ведьмака» для баттлмап:
// — 11 пресетов света (метрика character/light.mjs + анимации v14 + авто-включение в сумерках) и Кисть света кликом;
// — 10 пресетов стен с автопростановкой flags.vedmak.cover (ПБ укрытия), doorSound и Wall.animation v14;
// — Инструмент холста «Врезать дверь / тайную дверь / окно в существующую стену» (разрез 1→3 сегмента в 1 клик);
// — 5 пресетов акустики AmbientSound с приглушением сквозь стены и потолки (effects.muffled: lowpass / reverb);
// — Хранилище пользовательских пресетов и JSON-экспорт/импорт.

import { SYSTEM_ID } from "../util.mjs";
import { setWorldSetting } from "../core/sockets.mjs";
import { levelBaseElevation, docLocatedInLevel } from "../core/levels.mjs";
import { beginCanvasMode, stopActiveCanvasMode, clientToCanvasPoint } from "./scene-workshop-grid.mjs";
import { runWithSceneUndo } from "./scene-workshop-undo.mjs";

const EDGE_SENSE = () => CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES ?? { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40 };
const EDGE_MOVE = () => CONST.EDGE_MOVEMENT_TYPES ?? CONST.WALL_MOVEMENT_TYPES ?? { NONE: 0, NORMAL: 20 };
const EDGE_DIR = () => CONST.EDGE_DIRECTIONS ?? CONST.WALL_DIRECTIONS ?? { BOTH: 0, LEFT: 1, RIGHT: 2 };

/** 11 пресетов источников света Ведьмака (радиусы в метрах сцены). */
export const WITCHER_LIGHT_PRESETS = Object.freeze([
  {
    key: "candle", label: "Свеча", hint: "1 / 3 м · тихое пламя", icon: "fa-solid fa-fire-flame-simple", color: "#ffbe6b",
    config: { bright: 1, dim: 3, color: "#ffbe6b", alpha: 0.42, attenuation: 0.6, shadows: 0.25, animation: { type: "flame", speed: 2, intensity: 2 }, darkness: { min: 0.3, max: 1 } }
  },
  {
    key: "splinter", label: "Лучина", hint: "2 / 4 м · факелок", icon: "fa-solid fa-fire", color: "#ffab52",
    config: { bright: 2, dim: 4, color: "#ffab52", alpha: 0.45, attenuation: 0.55, shadows: 0.3, animation: { type: "torch", speed: 4, intensity: 3 }, darkness: { min: 0.3, max: 1 } }
  },
  {
    key: "torch", label: "Факел на стене", hint: "4 / 8 м · авто в сумерках", icon: "fa-solid fa-fire-flame-curved", color: "#ff9944",
    config: { bright: 4, dim: 8, color: "#ff9944", alpha: 0.52, attenuation: 0.5, shadows: 0.4, animation: { type: "torch", speed: 4, intensity: 4 }, darkness: { min: 0.35, max: 1 } }
  },
  {
    key: "lantern", label: "Фонарь", hint: "6 / 12 м · ровный свет", icon: "fa-regular fa-lightbulb", color: "#ffd88a",
    config: { bright: 6, dim: 12, color: "#ffd88a", alpha: 0.48, attenuation: 0.5, shadows: 0.3, animation: { type: "pulse", speed: 1, intensity: 1 }, darkness: { min: 0.35, max: 1 } }
  },
  {
    key: "campfire", label: "Костёр / Очаг", hint: "5 / 10 м · тёплый жар", icon: "fa-solid fa-campground", color: "#ff7f33",
    config: { bright: 5, dim: 10, color: "#ff7f33", alpha: 0.58, attenuation: 0.45, shadows: 0.45, animation: { type: "flame", speed: 5, intensity: 5 }, darkness: { min: 0, max: 1 } }
  },
  {
    key: "hearth", label: "Камин (конус 140°)", hint: "6 / 12 м · направленный", icon: "fa-solid fa-dungeon", color: "#ff8c42",
    config: { bright: 6, dim: 12, angle: 140, color: "#ff8c42", alpha: 0.55, attenuation: 0.5, shadows: 0.4, animation: { type: "flame", speed: 4, intensity: 4 }, darkness: { min: 0, max: 1 } }
  },
  {
    key: "moonlight", label: "Лунный свет", hint: "10 / 18 м · холодный", icon: "fa-solid fa-moon", color: "#9ec4ff",
    config: { bright: 10, dim: 18, color: "#9ec4ff", alpha: 0.28, attenuation: 0.65, shadows: 0.2, animation: { type: null, speed: 1, intensity: 1 }, darkness: { min: 0.45, max: 1 } }
  },
  {
    key: "arcane", label: "Магический кристалл", hint: "3 / 6 м · аметист", icon: "fa-solid fa-gem", color: "#b58cff",
    config: { bright: 3, dim: 6, color: "#b58cff", alpha: 0.48, attenuation: 0.5, shadows: 0.2, animation: { type: "witchwave", speed: 3, intensity: 4 }, darkness: { min: 0, max: 1 } }
  },
  {
    key: "wisp", label: "Болотный огонёк", hint: "2 / 5 м · блуждающий", icon: "fa-solid fa-wand-magic-sparkles", color: "#7ef0d8",
    config: { bright: 2, dim: 5, color: "#7ef0d8", alpha: 0.42, attenuation: 0.6, shadows: 0, animation: { type: "fairy", speed: 4, intensity: 5 }, darkness: { min: 0.25, max: 1 } }
  },
  {
    key: "dimeritium", label: "Двимерит (тусклый)", hint: "3 / 6 м · антимагия", icon: "fa-solid fa-ban", color: "#68c2b8",
    config: { bright: 3, dim: 6, color: "#68c2b8", alpha: 0.32, attenuation: 0.65, shadows: 0, animation: { type: "pulse", speed: 2, intensity: 3 }, darkness: { min: 0, max: 1 } }
  },
  {
    key: "darkness", label: "Магическая тьма", hint: "4 / 8 м · источник тьмы", icon: "fa-solid fa-cloud-moon", color: "#5e4a8c",
    config: { negative: true, priority: 2, bright: 4, dim: 8, color: "#1a1426", alpha: 0.85, attenuation: 0.4, shadows: 0, animation: { type: "magicalGloom", speed: 3, intensity: 4 }, darkness: { min: 0, max: 1 } }
  }
]);

/** 10 пресетов стен Ведьмака (с ПБ укрытия `flags.vedmak.cover`, звуками `doorSound` и анимацией v14). */
export const WITCHER_WALL_PRESETS = Object.freeze([
  { key: "stone", label: "Каменная стена", hint: "ПБ 30 · глухая", icon: "fa-solid fa-chess-rook", cover: "stoneWall", build: () => ({ move: EDGE_MOVE().NORMAL, sight: EDGE_SENSE().NORMAL, light: EDGE_SENSE().NORMAL, sound: EDGE_SENSE().NORMAL, door: 0, dir: 0 }) },
  { key: "wood", label: "Деревянная стена", hint: "ПБ 10 · доски", icon: "fa-solid fa-bars", cover: "woodWall", build: () => ({ move: EDGE_MOVE().NORMAL, sight: EDGE_SENSE().NORMAL, light: EDGE_SENSE().NORMAL, sound: EDGE_SENSE().NORMAL, door: 0, dir: 0 }) },
  { key: "window", label: "Окно / Витраж", hint: "ПБ 10 · видно рядом", icon: "fa-solid fa-border-all", cover: "woodWall", build: () => ({ move: EDGE_MOVE().NORMAL, sight: EDGE_SENSE().PROXIMITY, light: EDGE_SENSE().NONE, sound: EDGE_SENSE().NORMAL, threshold: { sight: 2, light: null, sound: null, attenuation: true }, door: 0, dir: 0 }) },
  { key: "grate", label: "Решётка / Бойница", hint: "ПБ 20 · прострел, не пройти", icon: "fa-solid fa-table-cells", cover: "steelDoor", build: () => ({ move: EDGE_MOVE().NORMAL, sight: EDGE_SENSE().NONE, light: EDGE_SENSE().NONE, sound: EDGE_SENSE().NONE, door: 0, dir: 0 }) },
  { key: "ledge", label: "Парапет / Обрыв", hint: "1-сторонний обзор вниз", icon: "fa-solid fa-mountain", cover: "stoneWall", build: () => ({ move: EDGE_MOVE().NONE, sight: EDGE_SENSE().NORMAL, light: EDGE_SENSE().NORMAL, sound: EDGE_SENSE().NONE, door: 0, dir: EDGE_DIR().LEFT }) },
  { key: "curtain", label: "Ширма / Занавесь", hint: "ПБ 5 · проходимая", icon: "fa-solid fa-scroll", cover: "tent", build: () => ({ move: EDGE_MOVE().NONE, sight: EDGE_SENSE().NORMAL, light: EDGE_SENSE().NORMAL, sound: EDGE_SENSE().NONE, door: 0, dir: 0 }) },
  { key: "hedge", label: "Кустарник / Изгородь", hint: "ПБ 7 · рельеф LIMITED", icon: "fa-solid fa-tree", cover: "straw", build: () => ({ move: EDGE_MOVE().NONE, sight: EDGE_SENSE().LIMITED, light: EDGE_SENSE().LIMITED, sound: EDGE_SENSE().NONE, door: 0, dir: 0 }) },
  { key: "doorWood", label: "Дверь деревянная", hint: "ПБ 10 · скрип + swing", icon: "fa-solid fa-door-closed", cover: "woodWall", build: () => ({ move: EDGE_MOVE().NORMAL, sight: EDGE_SENSE().NORMAL, light: EDGE_SENSE().NORMAL, sound: EDGE_SENSE().NORMAL, door: 1, ds: 0, doorSound: "woodCreaky", animation: { type: "swing", direction: 1, duration: 550 } }) },
  { key: "doorHeavy", label: "Тяжёлая запертая", hint: "ПБ 15 · замок + woodHeavy", icon: "fa-solid fa-lock", cover: "heavyDoor", build: () => ({ move: EDGE_MOVE().NORMAL, sight: EDGE_SENSE().NORMAL, light: EDGE_SENSE().NORMAL, sound: EDGE_SENSE().NORMAL, door: 1, ds: 2, doorSound: "woodHeavy", animation: { type: "swing", direction: 1, duration: 700 } }) },
  { key: "doorSecret", label: "Тайная дверь", hint: "ПБ 30 · камень + secret", icon: "fa-solid fa-user-secret", cover: "stoneWall", build: () => ({ move: EDGE_MOVE().NORMAL, sight: EDGE_SENSE().NORMAL, light: EDGE_SENSE().NORMAL, sound: EDGE_SENSE().NORMAL, door: 2, ds: 0, doorSound: "stoneBasic", animation: { type: "slide", direction: 1, duration: 850 } }) }
]);

/** 5 пресетов акустики AmbientSound с приглушением сквозь перекрытия и стены v14. */
export const WITCHER_SOUND_PRESETS = Object.freeze([
  { key: "tavern", label: "Гул таверны", hint: "12 м · глухой сквозь пол", icon: "fa-solid fa-beer-mug-empty", data: { radius: 12, volume: 0.6, walls: false, easing: true, effects: { base: { type: "", intensity: 5 }, muffled: { type: "lowpass", intensity: 6 } } } },
  { key: "fire", label: "Треск костра", hint: "8 м · за стеной тише", icon: "fa-solid fa-fire", data: { radius: 8, volume: 0.55, walls: false, easing: true, effects: { base: { type: "", intensity: 5 }, muffled: { type: "lowpass", intensity: 5 } } } },
  { key: "water", label: "Река / Водопад", hint: "16 м · уличный фон", icon: "fa-solid fa-water", data: { radius: 16, volume: 0.5, walls: false, easing: true, effects: { base: { type: "", intensity: 5 }, muffled: { type: "lowpass", intensity: 4 } } } },
  { key: "crypt", label: "Эхо склепа", hint: "14 м · reverb подземелья", icon: "fa-solid fa-skull", data: { radius: 14, volume: 0.45, walls: true, easing: true, effects: { base: { type: "reverb", intensity: 6 }, muffled: { type: "lowpass", intensity: 6 } } } },
  { key: "night", label: "Ночная чаща", hint: "24 м · только в темноте", icon: "fa-solid fa-moon", data: { radius: 24, volume: 0.45, walls: false, easing: true, darkness: { min: 0.45, max: 1 }, effects: { base: { type: "", intensity: 5 }, muffled: { type: "lowpass", intensity: 5 } } } }
]);

/* -------------------------------------------------------------------------- */
/*  Активный пресет стен (автоматическая простановка flags.vedmak.cover)       */
/* -------------------------------------------------------------------------- */

let activeWallPreset = null;
let wallHookBound = false;

function bindWallPresetHook() {
  if (wallHookBound) return;
  wallHookBound = true;
  Hooks.on("preCreateWall", doc => {
    if (!activeWallPreset || !game.user?.isGM) return;
    if (ui.controls?.control?.name !== "walls") return;
    const patch = {};
    if (activeWallPreset.cover && !doc.getFlag?.(SYSTEM_ID, "cover")) {
      patch[`flags.${SYSTEM_ID}.cover`] = activeWallPreset.cover;
    }
    const built = activeWallPreset.build();
    if (built.doorSound && !doc._source?.doorSound) patch.doorSound = built.doorSound;
    if (built.animation && !doc._source?.animation?.type) patch.animation = built.animation;
    if (Object.keys(patch).length) doc.updateSource(patch);
  });
}

export function getActiveWallPresetKey() {
  return activeWallPreset?.key ?? null;
}

/** Активировать пресет стены Ведьмака: настраивает нативную палитру стен v14 и переключает инструмент на «Стены». */
export async function activateWallPreset(presetKey) {
  if (!game.user?.isGM) return false;
  if (!presetKey || activeWallPreset?.key === presetKey) {
    activeWallPreset = null;
    ui.notifications.info("Пресет стен Ведьмака снят.");
    return false;
  }
  const preset = WITCHER_WALL_PRESETS.find(p => p.key === presetKey);
  if (!preset) return false;
  bindWallPresetHook();
  activeWallPreset = preset;
  const built = preset.build();
  const normalized = {
    move: built.move,
    sight: built.sight,
    light: built.light,
    sound: built.sound,
    door: built.door ?? 0,
    ds: built.ds ?? 0,
    dir: built.dir ?? 0,
    threshold: built.threshold ?? { light: null, sight: null, sound: null, attenuation: false },
    doorSound: built.doorSound ?? "",
    animation: built.animation ?? null
  };
  try {
    const cur = foundry.utils.deepClone(game.settings.get("core", "wallPalette") ?? {});
    Object.assign(cur, normalized, canvas?.level?.id ? { levels: [canvas.level.id] } : {});
    await game.settings.set("core", "wallPalette", cur);
    const pal = ui.placeablesPalette;
    if (pal?.rendered && (pal.constructor?.SETTING_KEY === "wallPalette" || pal.document?.documentName === "Wall")) {
      pal.document?.updateSource?.(cur);
      pal.render?.({ force: false });
    }
  } catch { /* ignore */ }
  try {
    await ui.controls?.activate?.({ control: "walls", tool: "wall" });
  } catch { /* ignore */ }
  ui.notifications.info(`Пресет стен: «${preset.label}» (${preset.hint}). Рисуйте стены — ПБ и звук применятся сами.`);
  return true;
}

/** Применить пресет стены к УЖЕ выделенным стенам на холсте. */
export async function applyWallPresetToControlled(presetKey) {
  const scene = canvas?.scene;
  if (!scene || !game.user?.isGM) return 0;
  const preset = WITCHER_WALL_PRESETS.find(p => p.key === presetKey);
  if (!preset) return 0;
  const controlled = (canvas.walls?.controlled ?? []).map(w => w.document).filter(Boolean);
  if (!controlled.length) {
    ui.notifications.warn("Выделите стены на слое стен, чтобы применить к ним пресет.");
    return 0;
  }
  const built = preset.build();
  const normalized = {
    ...built,
    door: built.door ?? 0,
    ds: built.ds ?? 0,
    dir: built.dir ?? 0,
    threshold: built.threshold ?? { light: null, sight: null, sound: null, attenuation: false },
    doorSound: built.doorSound ?? "",
    animation: built.animation ?? null
  };
  const upd = controlled.map(w => ({
    _id: w.id,
    ...normalized,
    [`flags.${SYSTEM_ID}.cover`]: preset.cover
  }));
  await runWithSceneUndo(scene, `Пресет стен «${preset.label}» (${upd.length})`, ["Wall"], async () => {
    await scene.updateEmbeddedDocuments("Wall", upd);
  });
  ui.notifications.info(`Применено к стенам (${upd.length}): ${preset.label}.`);
  return upd.length;
}

/* -------------------------------------------------------------------------- */
/*  Кисть света Ведьмака (клик по холсту → готовый AmbientLight на этаже)      */
/* -------------------------------------------------------------------------- */

export function startLightBrush(presetKey, { onPlaced = null } = {}) {
  const scene = canvas?.scene;
  if (!scene || !game.user?.isGM || !canvas?.ready) return false;
  const preset = WITCHER_LIGHT_PRESETS.find(p => p.key === presetKey)
    ?? getWorkshopPresets().lights.find(p => p.key === presetKey);
  if (!preset) return false;

  const g = new PIXI.Graphics();
  g.name = "vedmak-light-brush";
  g.zIndex = 915;
  g.eventMode = "none";
  canvas.interface.addChild(g);
  if (canvas.interface.sortableChildren) canvas.interface.sortChildren();

  const view = canvas.app?.view;
  const pxPerUnit = (Number(scene.grid?.size) || 100) / (Number(scene.grid?.distance) || 2);
  const colNum = parseInt(String(preset.color || preset.config?.color || "#ffaa44").replace("#", ""), 16) || 0xffaa44;

  const drawCursor = pt => {
    if (g.destroyed) return;
    g.clear();
    if (!pt) return;
    const dimPx = (Number(preset.config?.dim) || 0) * pxPerUnit;
    const brPx = (Number(preset.config?.bright) || 0) * pxPerUnit;
    if (dimPx > 0) g.lineStyle(1.6, colNum, 0.55).beginFill(colNum, 0.06).drawCircle(pt.x, pt.y, dimPx).endFill();
    if (brPx > 0) g.lineStyle(2, colNum, 0.9).drawCircle(pt.x, pt.y, brPx);
    g.lineStyle(0).beginFill(colNum, 0.95).drawCircle(pt.x, pt.y, 6).endFill();
  };

  const onMove = ev => {
    if (g.destroyed || ev.target !== view) return;
    drawCursor(clientToCanvasPoint(ev));
  };
  const onDown = async ev => {
    if (g.destroyed || ev.target !== view) return;
    if (ev.button === 2) {
      ev.preventDefault();
      stopActiveCanvasMode();
      return;
    }
    if (ev.button !== 0) return;
    const pt = clientToCanvasPoint(ev);
    if (!pt) return;
    ev.stopPropagation();
    const curLvl = canvas.level ?? scene.initialLevel;
    const elev = levelBaseElevation(scene, curLvl) + 1.5;
    await runWithSceneUndo(scene, `Свет «${preset.label}»`, ["AmbientLight"], async () => {
      await scene.createEmbeddedDocuments("AmbientLight", [{
        name: preset.label,
        x: Math.round(pt.x),
        y: Math.round(pt.y),
        elevation: elev,
        levels: curLvl ? [curLvl.id] : [],
        config: foundry.utils.deepClone(preset.config)
      }]);
    });
    onPlaced?.();
  };

  view?.addEventListener("pointermove", onMove, true);
  view?.addEventListener("pointerdown", onDown, true);

  const studio = foundry.applications.instances.get("vedmak-scene-studio");
  studio?.minimize?.().catch(() => {});

  beginCanvasMode("lightBrush", {
    title: `Кисть света: ${preset.label}`,
    hint: `${preset.hint} · ЛКМ — поставить на текущий этаж · ПКМ / Esc — выйти`,
    onCleanup: ({ switching = false } = {}) => {
      view?.removeEventListener("pointermove", onMove, true);
      view?.removeEventListener("pointerdown", onDown, true);
      try { if (!g.destroyed) { g.parent?.removeChild(g); g.destroy(); } } catch {}
      if (!switching) studio?.maximize?.().catch(() => {});
    }
  });
  return true;
}

/** Создать источник звука по пресету в центре экрана (или по указанным координатам). */
export async function placeSoundPreset(scene, presetKey, { path = "", x = null, y = null } = {}) {
  if (!scene || !game.user?.isGM) return null;
  const preset = WITCHER_SOUND_PRESETS.find(p => p.key === presetKey);
  if (!preset) return null;
  const curLvl = canvas?.level ?? scene.initialLevel;
  const rect = scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width || 2000, height: scene.height || 2000 };
  const px = Number.isFinite(x) ? x : Math.round(canvas?.stage?.pivot?.x ?? (rect.x + rect.width / 2));
  const py = Number.isFinite(y) ? y : Math.round(canvas?.stage?.pivot?.y ?? (rect.y + rect.height / 2));
  let created = null;
  await runWithSceneUndo(scene, `Звук «${preset.label}»`, ["AmbientSound"], async () => {
    const [doc] = await scene.createEmbeddedDocuments("AmbientSound", [{
      name: preset.label,
      path: String(path || "").trim(),
      x: px,
      y: py,
      elevation: levelBaseElevation(scene, curLvl) + 1,
      levels: curLvl ? [curLvl.id] : [],
      ...foundry.utils.deepClone(preset.data)
    }]);
    created = doc ?? null;
  });
  if (created && !path) created.sheet?.render(true);
  return created;
}

/* -------------------------------------------------------------------------- */
/*  Инструмент холста «Врезать дверь / тайную дверь / окно в стену» (1→3)     */
/* -------------------------------------------------------------------------- */

function projectPointOnSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return null;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (len * len)));
  const qx = x1 + t * dx, qy = y1 + t * dy;
  return { x: qx, y: qy, t, len, dist: Math.hypot(px - qx, py - qy) };
}

/** Разрезать стену `wallDoc` в точке `(px, py)` и вставить проём шириной `openingPx` (дверь / тайная / окно). */
export async function cutOpeningInWall(scene, wallDoc, px, py, { kind = "door", openingPx = null } = {}) {
  if (!scene || !wallDoc || !game.user?.isGM) return false;
  const c = wallDoc.c;
  if (!Array.isArray(c) || c.length < 4) return false;
  const [x1, y1, x2, y2] = c;
  const proj = projectPointOnSeg(px, py, x1, y1, x2, y2);
  if (!proj || proj.len < 24) return false;

  const width = Math.min(proj.len * 0.85, Math.max(30, Number(openingPx) || (Number(scene.grid?.size) || 100) * 0.95));
  const halfT = (width / 2) / proj.len;
  const tA = Math.max(0, Math.min(1 - halfT * 2, proj.t - halfT));
  const tB = Math.min(1, tA + halfT * 2);
  const ax = Math.round(x1 + (x2 - x1) * tA);
  const ay = Math.round(y1 + (y2 - y1) * tA);
  const bx = Math.round(x1 + (x2 - x1) * tB);
  const by = Math.round(y1 + (y2 - y1) * tB);

  const base = wallDoc.toObject();
  delete base._id;
  const presetKey = kind === "secret" ? "doorSecret" : kind === "window" ? "window" : "doorWood";
  const preset = WITCHER_WALL_PRESETS.find(p => p.key === presetKey);
  const openingObj = {
    ...foundry.utils.deepClone(base),
    c: [ax, ay, bx, by],
    ...(preset ? preset.build() : {}),
    flags: { ...(base.flags ?? {}), [SYSTEM_ID]: { ...(base.flags?.[SYSTEM_ID] ?? {}), cover: preset?.cover ?? "heavyDoor" } }
  };

  const toCreate = [openingObj];
  if (Math.hypot(ax - x1, ay - y1) >= 8) toCreate.push({ ...foundry.utils.deepClone(base), c: [x1, y1, ax, ay] });
  if (Math.hypot(x2 - bx, y2 - by) >= 8) toCreate.push({ ...foundry.utils.deepClone(base), c: [bx, by, x2, y2] });

  await runWithSceneUndo(scene, `Врезка (${preset?.label || kind})`, ["Wall"], async () => {
    await scene.deleteEmbeddedDocuments("Wall", [wallDoc.id]);
    await scene.createEmbeddedDocuments("Wall", toCreate);
  });
  return true;
}

/** Запустить интерактивный режим врезки двери / тайной двери / окна кликом по стене. */
export function startCutOpeningTool(kind = "door") {
  const scene = canvas?.scene;
  if (!scene || !game.user?.isGM || !canvas?.ready) return false;
  const labels = { door: "Дверь", secret: "Тайная дверь", window: "Окно" };
  const colors = { door: 0xe6c36e, secret: 0xc688f2, window: 0x73b9e8 };
  const col = colors[kind] ?? 0xe6c36e;
  const openW = Math.round((Number(scene.grid?.size) || 100) * 0.95);

  const g = new PIXI.Graphics();
  g.name = "vedmak-cut-opening";
  g.zIndex = 918;
  g.eventMode = "none";
  canvas.interface.addChild(g);
  if (canvas.interface.sortableChildren) canvas.interface.sortChildren();

  let hoverWall = null;
  let hoverProj = null;

  const findNearestWall = pt => {
    const curId = canvas.level?.id;
    let best = null, bestP = null, bestD = 32;
    for (const w of scene.walls ?? []) {
      if (curId && !docLocatedInLevel(w, curId)) continue;
      if (!Array.isArray(w.c) || w.c.length < 4) continue;
      const p = projectPointOnSeg(pt.x, pt.y, w.c[0], w.c[1], w.c[2], w.c[3]);
      if (p && p.dist < bestD && p.len >= 32) { bestD = p.dist; best = w; bestP = p; }
    }
    return { wall: best, proj: bestP };
  };

  const view = canvas.app?.view;
  const onMove = ev => {
    if (g.destroyed || ev.target !== view) return;
    const pt = clientToCanvasPoint(ev);
    g.clear();
    if (!pt) { hoverWall = null; return; }
    const { wall, proj } = findNearestWall(pt);
    hoverWall = wall;
    hoverProj = proj;
    if (!wall || !proj) return;
    const [x1, y1, x2, y2] = wall.c;
    const w = Math.min(proj.len * 0.85, openW);
    const halfT = (w / 2) / proj.len;
    const tA = Math.max(0, Math.min(1 - halfT * 2, proj.t - halfT));
    const tB = Math.min(1, tA + halfT * 2);
    const ax = x1 + (x2 - x1) * tA, ay = y1 + (y2 - y1) * tA;
    const bx = x1 + (x2 - x1) * tB, by = y1 + (y2 - y1) * tB;
    g.lineStyle(6, col, 0.95);
    g.moveTo(ax, ay); g.lineTo(bx, by);
    g.lineStyle(2, 0xffffff, 0.9).beginFill(col, 0.95).drawCircle(ax, ay, 5).drawCircle(bx, by, 5).endFill();
  };

  const onDown = async ev => {
    if (g.destroyed || ev.target !== view) return;
    if (ev.button === 2) { ev.preventDefault(); stopActiveCanvasMode(); return; }
    if (ev.button !== 0 || !hoverWall || !hoverProj) return;
    ev.stopPropagation();
    const ok = await cutOpeningInWall(scene, hoverWall, hoverProj.x, hoverProj.y, { kind, openingPx: openW });
    if (ok) ui.notifications.info(`Врезано в стену: ${labels[kind] ?? kind}.`);
    hoverWall = null;
    if (!g.destroyed) g.clear();
  };

  view?.addEventListener("pointermove", onMove, true);
  view?.addEventListener("pointerdown", onDown, true);
  const studio = foundry.applications.instances.get("vedmak-scene-studio");
  studio?.minimize?.().catch(() => {});

  beginCanvasMode("cutOpening", {
    title: `Врезка в стену: ${labels[kind] ?? kind}`,
    hint: "Наведите на стену и нажмите ЛКМ, чтобы разрезать её и вставить проём · ПКМ / Esc — выход",
    onCleanup: ({ switching = false } = {}) => {
      view?.removeEventListener("pointermove", onMove, true);
      view?.removeEventListener("pointerdown", onDown, true);
      try { if (!g.destroyed) { g.parent?.removeChild(g); g.destroy(); } } catch {}
      if (!switching) studio?.maximize?.().catch(() => {});
    }
  });
  return true;
}

/* -------------------------------------------------------------------------- */
/*  Пользовательская библиотека пресетов и экспорт/импорт JSON                 */
/* -------------------------------------------------------------------------- */

export function getWorkshopPresets() {
  try {
    const raw = game.settings.get(SYSTEM_ID, "sceneWorkshopPresets") ?? {};
    return {
      lights: Array.isArray(raw.lights) ? raw.lights : [],
      walls: Array.isArray(raw.walls) ? raw.walls : [],
      sounds: Array.isArray(raw.sounds) ? raw.sounds : [],
      prefabs: Array.isArray(raw.prefabs) ? raw.prefabs : []
    };
  } catch {
    return { lights: [], walls: [], sounds: [], prefabs: [] };
  }
}

export async function saveWorkshopPrefab(prefab) {
  if (!game.user?.isGM || !prefab?.name) return null;
  const cur = getWorkshopPresets();
  const entry = { id: foundry.utils.randomID(), ...prefab };
  cur.prefabs = [...cur.prefabs, entry];
  await setWorldSetting("sceneWorkshopPresets", cur);
  return entry;
}

export async function deleteWorkshopPrefab(id) {
  if (!game.user?.isGM || !id) return false;
  const cur = getWorkshopPresets();
  cur.prefabs = cur.prefabs.filter(p => p.id !== id);
  await setWorldSetting("sceneWorkshopPresets", cur);
  return true;
}

/** Собрать JSON-пакет всех пользовательских пресетов Мастерской + шаблонов зданий для переноса между мирами. */
export function buildWorkshopExportJson() {
  const ws = getWorkshopPresets();
  const buildings = game.settings.get(SYSTEM_ID, "customScenePresets")?.list ?? [];
  return JSON.stringify({
    format: "vedmak-scene-workshop-v1",
    exportedAt: new Date().toISOString(),
    workshop: ws,
    buildings
  }, null, 2);
}

/** Импортировать JSON-пакет пресетов и шаблонов зданий (с дедупликацией по имени). */
export async function importWorkshopJson(jsonText) {
  if (!game.user?.isGM) return { prefabs: 0, buildings: 0 };
  const data = typeof jsonText === "string" ? JSON.parse(jsonText) : jsonText;
  if (!data || typeof data !== "object") throw new Error("Некорректный JSON-файл пресетов.");
  let prefabsAdded = 0;
  let buildingsAdded = 0;
  if (data.workshop?.prefabs?.length) {
    const cur = getWorkshopPresets();
    const have = new Set(cur.prefabs.map(p => p.name));
    for (const p of data.workshop.prefabs) {
      if (!p?.name || have.has(p.name)) continue;
      cur.prefabs.push({ ...p, id: foundry.utils.randomID() });
      have.add(p.name);
      prefabsAdded++;
    }
    if (prefabsAdded) await setWorldSetting("sceneWorkshopPresets", cur);
  }
  if (Array.isArray(data.buildings) && data.buildings.length) {
    const curB = [...(game.settings.get(SYSTEM_ID, "customScenePresets")?.list ?? [])];
    const haveB = new Set(curB.map(b => b.name || b.label));
    for (const b of data.buildings) {
      if (!b?.levels?.length || haveB.has(b.name || b.label)) continue;
      curB.push({ ...b, id: foundry.utils.randomID() });
      haveB.add(b.name || b.label);
      buildingsAdded++;
    }
    if (buildingsAdded) await setWorldSetting("customScenePresets", { list: curB });
  }
  return { prefabs: prefabsAdded, buildings: buildingsAdded };
}
