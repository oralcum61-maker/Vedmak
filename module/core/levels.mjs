// Ядро работы с уровнями (Scene Levels) и слоями сцены (Canvas Layers) в Foundry VTT v14 (PLAN 4.359).
// Единый источник правды для высот, 3D-дистанций, проверок принадлежности этажу, межэтажного переноса,
// клонирования этажей, навигации к объектам на других этажах и диагностики сцены.

import { SYSTEM_ID } from "../util.mjs";

/** Восемь интерактивных слоёв объектов сцены Foundry v14 в порядке панели инструментов. */
export const SCENE_LAYERS = Object.freeze([
  { name: "tokens",   layer: "tokens",   docName: "Token",        collection: "tokens",   label: "Токены",   short: "Ток",  icon: "fa-solid fa-user",          singleLevel: true,  hasElev: true,  hasElevRange: false, hasHidden: true,  hasLocked: true  },
  { name: "tiles",    layer: "tiles",    docName: "Tile",         collection: "tiles",    label: "Плитки",   short: "Плт",  icon: "fa-solid fa-cubes",         singleLevel: false, hasElev: true,  hasElevRange: false, hasHidden: true,  hasLocked: true  },
  { name: "drawings", layer: "drawings", docName: "Drawing",      collection: "drawings", label: "Рисунки",  short: "Рис",  icon: "fa-solid fa-pencil",        singleLevel: false, hasElev: true,  hasElevRange: false, hasHidden: true,  hasLocked: true  },
  { name: "walls",    layer: "walls",    docName: "Wall",         collection: "walls",    label: "Стены",    short: "Стн",  icon: "fa-solid fa-block-brick",   singleLevel: false, hasElev: false, hasElevRange: false, hasHidden: false, hasLocked: false },
  { name: "lighting", layer: "lighting", docName: "AmbientLight", collection: "lights",   label: "Свет",     short: "Свт",  icon: "fa-regular fa-lightbulb",   singleLevel: false, hasElev: true,  hasElevRange: false, hasHidden: true,  hasLocked: true  },
  { name: "sounds",   layer: "sounds",   docName: "AmbientSound", collection: "sounds",   label: "Звуки",    short: "Звк",  icon: "fa-solid fa-music",         singleLevel: false, hasElev: true,  hasElevRange: false, hasHidden: true,  hasLocked: true  },
  { name: "regions",  layer: "regions",  docName: "Region",       collection: "regions",  label: "Области",  short: "Обл",  icon: "fa-regular fa-chess-board", singleLevel: false, hasElev: false, hasElevRange: true,  hasHidden: true,  hasLocked: true  },
  { name: "notes",    layer: "notes",    docName: "Note",         collection: "notes",    label: "Заметки",  short: "Змт",  icon: "fa-solid fa-bookmark",      singleLevel: false, hasElev: true,  hasElevRange: false, hasHidden: false, hasLocked: true  }
]);

export const LAYER_BY_NAME = Object.freeze(Object.fromEntries(SCENE_LAYERS.map(l => [l.name, l])));
export const LAYER_BY_DOC = Object.freeze(Object.fromEntries(SCENE_LAYERS.map(l => [l.docName, l])));
export const LAYER_BY_COLLECTION = Object.freeze(Object.fromEntries(SCENE_LAYERS.map(l => [l.collection, l])));

/* -------------------------------------------------------------------------- */
/*  Базовые геттеры этажей и высот                                            */
/* -------------------------------------------------------------------------- */

/** Документ токена из Token (placeable) или TokenDocument. */
export const docOf = tokenOrDoc => tokenOrDoc?.document ?? tokenOrDoc ?? null;

/** Идентификатор этажа токена (по исходнику, чтобы не отставать во время анимации v14). */
export function tokenLevelId(tokenOrDoc) {
  const d = docOf(tokenOrDoc);
  return d?._source?.level ?? d?.level ?? d?.parent?.initialLevel?.id ?? null;
}

/** Высота токена из исходника документа (поле elevation в v14 анимируется). */
export function tokenElevation(tokenOrDoc) {
  const d = docOf(tokenOrDoc);
  const raw = d?._source?.elevation ?? d?.elevation;
  return Number.isFinite(Number(raw)) ? Number(raw) : 0;
}

/** Базовая высота пола этажа (elevation.base в Foundry v14: bottom, если конечен, иначе min(top, 0)). */
export function levelBaseElevation(scene, levelId) {
  const lvl = (typeof levelId === "string" ? scene?.levels?.get(levelId) : levelId) ?? null;
  if (!lvl) return 0;
  if (Number.isFinite(lvl.elevation?.base)) return lvl.elevation.base;
  const b = lvl._source?.elevation?.bottom;
  const t = lvl._source?.elevation?.top;
  return Number.isFinite(b) ? b : Math.min(Number.isFinite(t) ? t : 0, 0);
}

/** Высота токена над полом своего этажа (≥ 0): для полёта и падения на любом этаже (и в подвалах). */
export function tokenHeightAboveFloor(tokenOrDoc) {
  const d = docOf(tokenOrDoc);
  if (!d) return 0;
  const base = levelBaseElevation(d.parent, tokenLevelId(d));
  return Math.max(0, tokenElevation(d) - base);
}

/** Центр токена в 3D: `{ x, y, elevation }` — работает и для placeable, и для нерендеренного TokenDocument. */
export function tokenCenter3D(tokenOrDoc, overrideAt = null) {
  const d = docOf(tokenOrDoc);
  if (!d) return null;
  const scene = d.parent ?? canvas?.scene;
  const gridSize = Number(scene?.grid?.size) || 100;
  let x, y;
  if (overrideAt && Number.isFinite(overrideAt.x) && Number.isFinite(overrideAt.y)) {
    const p = typeof d.getCenterPoint === "function"
      ? d.getCenterPoint(overrideAt)
      : { x: overrideAt.x + (Number(d.width) || 1) * gridSize / 2, y: overrideAt.y + (Number(d.height) || 1) * gridSize / 2 };
    x = p.x; y = p.y;
  } else if (tokenOrDoc?.center && Number.isFinite(tokenOrDoc.center.x)) {
    x = tokenOrDoc.center.x; y = tokenOrDoc.center.y;
  } else if (d.object?.center && Number.isFinite(d.object.center.x)) {
    x = d.object.center.x; y = d.object.center.y;
  } else {
    const sx = Number(d._source?.x ?? d.x) || 0;
    const sy = Number(d._source?.y ?? d.y) || 0;
    x = sx + (Number(d.width) || 1) * gridSize / 2;
    y = sy + (Number(d.height) || 1) * gridSize / 2;
  }
  const elevation = Number.isFinite(Number(overrideAt?.elevation))
    ? Number(overrideAt.elevation)
    : tokenElevation(d);
  return { x, y, elevation };
}

/* -------------------------------------------------------------------------- */
/*  Принадлежность документа этажу и видимость между этажами                   */
/* -------------------------------------------------------------------------- */

/** Включён ли документ в указанный этаж (учитывает пустое levels = «на всех» и visibility.levels для токенов). */
export function docInLevel(doc, levelId) {
  if (!doc || !levelId) return true;
  if (typeof doc.includedInLevel === "function") {
    try { return !!doc.includedInLevel(levelId); } catch {}
  }
  if (doc.documentName === "Token") return tokenLevelId(doc) === levelId;
  const lvls = doc.levels;
  if (!lvls || typeof lvls.size !== "number") return true;
  return lvls.size === 0 || lvls.has(levelId);
}

/** Находится ли документ именно на этом этаже (токен — только на своём level; остальные — levels пусто или содержит levelId). */
export function docLocatedInLevel(doc, levelId) {
  if (!doc || !levelId) return true;
  if (typeof doc.locatedInLevel === "function") {
    try { return !!doc.locatedInLevel(levelId); } catch {}
  }
  if (doc.documentName === "Token") return tokenLevelId(doc) === levelId;
  const lvls = doc.levels;
  if (!lvls || typeof lvls.size !== "number") return true;
  return lvls.size === 0 || lvls.has(levelId);
}

/** Привязан ли объект к этому этажу (исключительно или в числе перечисленных, БЕЗ пустого «все этажи»). */
export function docExplicitlyOnLevel(doc, levelId) {
  if (!doc || !levelId) return false;
  if (doc.documentName === "Token") return tokenLevelId(doc) === levelId;
  const lvls = doc.levels;
  return !!lvls && typeof lvls.has === "function" && lvls.has(levelId);
}

/** Находятся ли два токена на одном этаже или один этаж видит другой через `visibility.levels`. */
export function sameOrVisibleLevel(a, b) {
  const da = docOf(a), db = docOf(b);
  if (!da || !db) return true;
  const scene = da.parent ?? db.parent;
  if (da.parent && db.parent && da.parent !== db.parent) return false;
  if (!scene?.levels || scene.levels.size <= 1) return true;
  const la = tokenLevelId(da), lb = tokenLevelId(db);
  if (!la || !lb || la === lb) return true;
  const lvlA = scene.levels.get(la);
  const lvlB = scene.levels.get(lb);
  return !!(lvlA?.visibility?.levels?.has?.(lb) || lvlB?.visibility?.levels?.has?.(la));
}

/** Короткая читаемая метка этажей документа («1 эт.», «Все», «2 эт. +1»). */
export function docLevelsLabel(doc, scene = doc?.parent ?? canvas?.scene) {
  if (!doc || !scene?.levels || scene.levels.size <= 1) return "";
  if (doc.documentName === "Token") {
    const id = tokenLevelId(doc);
    return scene.levels.get(id)?.name || "Без этажа";
  }
  const lvls = doc.levels;
  if (!lvls || lvls.size === 0) return "Все этажи";
  const names = [...lvls].map(id => scene.levels.get(id)?.name).filter(Boolean);
  if (!names.length) return "Нет этажа";
  if (names.length === scene.levels.size) return "Все этажи";
  return names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;
}

/** Красивая строка диапазона высот этажа («0–10 м», «−10–0 м», «≥ 10 м», «∞»). */
export function formatElevationRange(level, units = level?.parent?.grid?.units || "") {
  if (!level) return "";
  const b = level._source?.elevation?.bottom;
  const t = level._source?.elevation?.top;
  const hb = Number.isFinite(b), ht = Number.isFinite(t);
  const fmt = n => (n < 0 ? `−${Math.abs(n)}` : String(n));
  const u = units ? ` ${units}` : "";
  if (hb && ht) return `${fmt(b)}–${fmt(t)}${u}`;
  if (hb) return `≥ ${fmt(b)}${u}`;
  if (ht) return `≤ ${fmt(t)}${u}`;
  return "∞";
}

/* -------------------------------------------------------------------------- */
/*  3D-дистанция и вертикальные перекрытия (`defineSurface`)                   */
/* -------------------------------------------------------------------------- */

/**
 * Честное 3D-расстояние между двумя токенами (или TokenDocument) в единицах сцены.
 * Использует `grid.measurePath` с `elevation` в Foundry v14 (или 3D-гипотенузу вне холста).
 */
export function tokenDistance3D(a, b) {
  try {
    const da = docOf(a), db = docOf(b);
    if (!da || !db) return null;
    if (da.parent && db.parent && da.parent !== db.parent) return null;
    const pa = tokenCenter3D(a);
    const pb = tokenCenter3D(b);
    if (!pa || !pb) return null;
    const grid = (canvas?.ready && canvas.scene === (da.parent ?? canvas.scene)) ? canvas.grid : da.parent?.grid;
    if (typeof grid?.measurePath === "function") {
      return grid.measurePath([pa, pb]).distance;
    }
    const size = Number(da.parent?.grid?.size) || 100;
    const dist = Number(da.parent?.grid?.distance) || 2;
    const hDist = Math.hypot(pa.x - pb.x, pa.y - pb.y) / size * dist;
    const vDist = Math.abs(pa.elevation - pb.elevation);
    return Math.hypot(hDist, vDist);
  } catch {
    return null;
  }
}

/** Перепад высот от атакующего `a` к цели `b` (положительный — цель выше). */
export function tokenElevationDelta(a, b) {
  const da = docOf(a), db = docOf(b);
  if (!da || !db) return 0;
  return Math.round((tokenElevation(db) - tokenElevation(da)) * 10) / 10;
}

/**
 * Есть ли горизонтальное перекрытие (`defineSurface` Region) между двумя токенами на разной высоте.
 * В Foundry v14 `testSurfaceCollision` без `level` проверяет ВСЕ поверхности во всём вертикальном диапазоне
 * (включая промежуточные этажи — напр. глухой пол 2-го этажа при выстреле с 1-го на 3-й).
 */
export function hasSurfaceBetween(fromOrDoc, toOrDoc, type = "sight") {
  const a = docOf(fromOrDoc), b = docOf(toOrDoc);
  const scene = a?.parent ?? b?.parent ?? canvas?.scene;
  if (!a || !b || !scene || typeof scene.testSurfaceCollision !== "function") return false;
  const pa = tokenCenter3D(fromOrDoc);
  const pb = tokenCenter3D(toOrDoc);
  if (!pa || !pb) return false;
  // Высота глаз/центра тела: ноги + половина роста (depth * grid.distance / 2)
  const gd = Number(scene.grid?.distance) || 2;
  const eyeA = { x: pa.x, y: pa.y, elevation: pa.elevation + ((Number(a.depth) || 1) * gd) / 2 };
  const eyeB = { x: pb.x, y: pb.y, elevation: pb.elevation + ((Number(b.depth) || 1) * gd) / 2 };
  if (Math.abs(eyeA.elevation - eyeB.elevation) < 1e-4) return false;
  try {
    if (scene.testSurfaceCollision(eyeA, eyeB, { type, mode: "any" })) return true;
  } catch {}
  return false;
}

/**
 * Есть ли твёрдый пол (`defineSurface`) прямо под ногами токена (или стоит ли он на самом нижнем этаже).
 * Полезно для проверки пролётов/балконов при сбивании летунов и отбрасывании.
 */
export function hasFloorUnderToken(tokenOrDoc, { type = "move" } = {}) {
  const d = docOf(tokenOrDoc);
  const scene = d?.parent ?? canvas?.scene;
  if (!d || !scene) return true;
  if ((scene.levels?.size ?? 0) <= 1) return true;
  const curId = tokenLevelId(d);
  const sorted = [...(scene.levels?.sorted ?? [])];
  if (!sorted.length || sorted[0].id === curId) return true;
  const curLvl = scene.levels.get(curId);
  // Если у верхнего этажа вообще нет перекрытий defineSurface на сцене, считаем пол сплошным по умолчанию
  const hasAnyFloorSurf = (scene.regions ?? []).some(r =>
    (!r.levels?.size || r.levels.has(curId))
    && r.behaviors?.some(b => !b.disabled && b.type === "defineSurface" && (b.system?.placement === "bottom" || b.system?.placement === "both"))
  );
  if (!hasAnyFloorSurf) return true;
  if (typeof scene.testSurfaceCollision !== "function") return true;
  const p = tokenCenter3D(d);
  if (!p) return true;
  const base = levelBaseElevation(scene, curLvl);
  const above = { x: p.x, y: p.y, elevation: Math.max(p.elevation, base) + 0.5 };
  const below = { x: p.x, y: p.y, elevation: base - 0.5 };
  try {
    return !!scene.testSurfaceCollision(above, below, { type, mode: "any", level: curId });
  } catch {
    return true;
  }
}

/* -------------------------------------------------------------------------- */
/*  Параметры спавна и пометка «Помещение / подземелье»                        */
/* -------------------------------------------------------------------------- */

/**
 * Готовые `{ level, elevation }` для программного создания токена (Конструктор столкновений,
 * мешок добычи, призыв демонов/духов): наследует этаж опорного токена или текущий `canvas.level`.
 */
export function spawnPlacementFor(ref = null, scene = null) {
  if (ref?.documentName === "Scene" && !scene) {
    scene = ref;
    ref = null;
  }
  const rd = docOf(ref);
  const sc = scene ?? rd?.parent ?? canvas?.scene ?? null;
  if (rd && (!sc || rd.parent === sc)) {
    const level = tokenLevelId(rd) ?? sc?.initialLevel?.id;
    const elevation = tokenElevation(rd);
    return { ...(level ? { level } : {}), elevation };
  }
  const activeLvl = (canvas?.ready && (!sc || canvas.scene === sc)) ? canvas.level : sc?.initialLevel;
  const level = activeLvl?.id ?? sc?.initialLevel?.id ?? null;
  const elevation = activeLvl ? levelBaseElevation(sc, activeLvl) : 0;
  return { ...(level ? { level } : {}), elevation };
}

/** Является ли этаж крытым помещением / подземельем (без молний и штрафа штормового ветра). */
export function isIndoorLevel(scene, levelId) {
  if (!scene || !levelId) return false;
  const lvl = scene.levels?.get(levelId);
  if (!lvl) return false;
  if (lvl.getFlag?.(SYSTEM_ID, "indoor") === true) return true;
  // Если на этаже стоит наш регион укрытия от погоды — тоже считаем помещением
  return (scene.regions ?? []).some(r => r.getFlag?.(SYSTEM_ID, "weatherShelter") === levelId
    && r.behaviors?.some(b => !b.disabled && b.type === "suppressWeather"));
}

/**
 * Включить или выключить укрытие этажа от погоды: ставит флаг `flags.vedmak.indoor` на `Level`
 * и (при `withRegion = true`) создаёт/удаляет полноразмерный `Region` с поведением `suppressWeather`.
 */
const INDOOR_SYNC_LOCK = new Set();

export async function setLevelIndoor(level, indoor, { withRegion = false } = {}) {
  if (!level?.parent || !game.user?.isGM) return false;
  const scene = level.parent;
  const lockKey = `${scene.id}:${level.id}`;
  if (INDOOR_SYNC_LOCK.has(lockKey)) return false;
  INDOOR_SYNC_LOCK.add(lockKey);
  try {
    await level.update({ [`flags.${SYSTEM_ID}.indoor`]: !!indoor }, { vedmakSyncingIndoor: true });
    if (withRegion) {
      const existing = scene.regions.filter(r => r.getFlag?.(SYSTEM_ID, "weatherShelter") === level.id);
      if (indoor && !existing.length) {
        const rect = scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width || 4000, height: scene.height || 3000 };
        await scene.createEmbeddedDocuments("Region", [{
          name: `Крыша: ${level.name}`,
          color: "#6b859e",
          levels: [level.id],
          elevation: { bottom: level._source.elevation.bottom, top: level._source.elevation.top },
          visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
          shapes: [{ type: "rectangle", x: rect.x, y: rect.y, width: rect.width, height: rect.height }],
          behaviors: [{ name: "Скрыть погоду", type: "suppressWeather", disabled: false }],
          flags: { [SYSTEM_ID]: { weatherShelter: level.id } }
        }]);
      } else if (!indoor && existing.length) {
        await scene.deleteEmbeddedDocuments("Region", existing.map(r => r.id));
      } else if (indoor && existing.length > 1) {
        await scene.deleteEmbeddedDocuments("Region", existing.slice(1).map(r => r.id));
      }
    }
    return true;
  } finally {
    INDOOR_SYNC_LOCK.delete(lockKey);
  }
}

/** Режимы поведения `adjustDarknessLevel` Foundry v14. */
export const LEVEL_DARKNESS_MODES = Object.freeze({ OVERRIDE: 0, BRIGHTEN: 1, DARKEN: 2 });

/**
 * Прочитать управляемую темноту этажа (`adjustDarknessLevel` с флагом `vedmak.levelDarkness`).
 * @returns {{ region: RegionDocument, mode: number, modifier: number }|null}
 */
export function getLevelDarkness(scene, levelId) {
  if (!scene || !levelId) return null;
  const region = (scene.regions ?? []).find(r => r.getFlag?.(SYSTEM_ID, "levelDarkness") === levelId);
  const beh = region?.behaviors?.find(b => !b.disabled && b.type === "adjustDarknessLevel");
  if (!region || !beh) return null;
  return {
    region,
    mode: Number(beh.system?.mode ?? 0),
    modifier: Number(beh.system?.modifier ?? 0)
  };
}

/**
 * Задать или сбросить локальную темноту этажа (в v14 у Level нет собственного `environment.darknessLevel`,
 * поэтому Студия управляет полноразмерным `Region` с поведением `adjustDarknessLevel`).
 * Передайте `null` или `{ enabled: false }`, чтобы вернуть этаж к общей тьме сцены.
 */
export async function setLevelDarkness(level, cfg = null) {
  if (!level?.parent || !game.user?.isGM) return false;
  const scene = level.parent;
  const existing = scene.regions.filter(r => r.getFlag?.(SYSTEM_ID, "levelDarkness") === level.id);
  if (!cfg || cfg.enabled === false) {
    if (existing.length) await scene.deleteEmbeddedDocuments("Region", existing.map(r => r.id));
    return true;
  }
  const mode = [0, 1, 2].includes(Number(cfg.mode)) ? Number(cfg.mode) : 0;
  const modifier = Math.max(0, Math.min(1, Number(cfg.modifier ?? 0.85)));
  const rect = scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width || 4000, height: scene.height || 3000 };
  if (existing.length) {
    const reg = existing[0];
    const beh = reg.behaviors?.find(b => b.type === "adjustDarknessLevel");
    if (beh) {
      await beh.update({ disabled: false, system: { mode, modifier } });
    } else {
      await reg.createEmbeddedDocuments("RegionBehavior", [{
        name: "Тьма этажа", type: "adjustDarknessLevel", disabled: false, system: { mode, modifier }
      }]);
    }
    if (existing.length > 1) {
      await scene.deleteEmbeddedDocuments("Region", existing.slice(1).map(r => r.id));
    }
    return true;
  }
  await scene.createEmbeddedDocuments("Region", [{
    name: `Тьма: ${level.name}`,
    color: "#3f4666",
    levels: [level.id],
    elevation: { bottom: level._source.elevation.bottom, top: level._source.elevation.top },
    visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
    shapes: [{ type: "rectangle", x: rect.x, y: rect.y, width: rect.width, height: rect.height }],
    behaviors: [{
      name: "Тьма этажа",
      type: "adjustDarknessLevel",
      disabled: false,
      system: { mode, modifier }
    }],
    flags: { [SYSTEM_ID]: { levelDarkness: level.id } }
  }]);
  return true;
}

/* -------------------------------------------------------------------------- */
/*  Пульт управления этажом (живая игра) и авто-проёмы под лестницы            */
/* -------------------------------------------------------------------------- */

/** Сводка состояния объектов на этаже для тумблеров «Пульта этажа». */
export function getFloorControlStats(scene, levelId) {
  const empty = {
    tilesTotal: 0, tilesLocked: 0,
    lightsTotal: 0, lightsOn: 0,
    soundsTotal: 0, soundsOn: 0,
    doorsTotal: 0, doorsOpen: 0, doorsLocked: 0,
    npcTotal: 0, npcHidden: 0
  };
  if (!scene || !levelId) return empty;
  const stats = { ...empty };
  for (const t of scene.tiles ?? []) {
    if (!docExplicitlyOnLevel(t, levelId)) continue;
    stats.tilesTotal++;
    if (t.locked) stats.tilesLocked++;
  }
  for (const d of scene.drawings ?? []) {
    if (!docExplicitlyOnLevel(d, levelId)) continue;
    stats.tilesTotal++;
    if (d.locked) stats.tilesLocked++;
  }
  for (const l of scene.lights ?? []) {
    if (!docExplicitlyOnLevel(l, levelId)) continue;
    stats.lightsTotal++;
    if (!l.hidden) stats.lightsOn++;
  }
  for (const s of scene.sounds ?? []) {
    if (!docExplicitlyOnLevel(s, levelId)) continue;
    stats.soundsTotal++;
    if (!s.hidden) stats.soundsOn++;
  }
  const DOOR = CONST.WALL_DOOR_TYPES?.DOOR ?? 1;
  const OPEN = CONST.WALL_DOOR_STATES?.OPEN ?? 1;
  const LOCKED = CONST.WALL_DOOR_STATES?.LOCKED ?? 2;
  for (const w of scene.walls ?? []) {
    if (!docExplicitlyOnLevel(w, levelId) || Number(w.door) !== DOOR) continue;
    stats.doorsTotal++;
    if (Number(w.ds) === OPEN) stats.doorsOpen++;
    else if (Number(w.ds) === LOCKED) stats.doorsLocked++;
  }
  for (const t of scene.tokens ?? []) {
    if (tokenLevelId(t) !== levelId) continue;
    if (t.actor?.hasPlayerOwner || t.actor?.type === "character") continue;
    stats.npcTotal++;
    if (t.hidden) stats.npcHidden++;
  }
  return stats;
}

/**
 * Массовое управление объектами одного этажа:
 * `lockTiles` | `unlockTiles` | `lightsOn` | `lightsOff` | `soundsOn` | `soundsOff` |
 * `doorsOpen` | `doorsClose` | `doorsLock` | `doorsUnlock` | `hideNpcs` | `revealNpcs`.
 */
export async function bulkFloorControl(scene, levelId, op) {
  if (!scene || !levelId || !game.user?.isGM) return 0;
  if (op === "lockTiles" || op === "unlockTiles") {
    const locked = op === "lockTiles";
    const tUpd = [...(scene.tiles ?? [])].filter(t => docExplicitlyOnLevel(t, levelId) && !!t.locked !== locked)
      .map(t => ({ _id: t.id, locked }));
    const dUpd = [...(scene.drawings ?? [])].filter(d => docExplicitlyOnLevel(d, levelId) && !!d.locked !== locked)
      .map(d => ({ _id: d.id, locked }));
    if (tUpd.length) await scene.updateEmbeddedDocuments("Tile", tUpd);
    if (dUpd.length) await scene.updateEmbeddedDocuments("Drawing", dUpd);
    return tUpd.length + dUpd.length;
  }
  if (op === "lightsOn" || op === "lightsOff") {
    const hidden = op === "lightsOff";
    const upd = [...(scene.lights ?? [])].filter(l => docExplicitlyOnLevel(l, levelId) && !!l.hidden !== hidden)
      .map(l => ({ _id: l.id, hidden }));
    if (upd.length) await scene.updateEmbeddedDocuments("AmbientLight", upd);
    return upd.length;
  }
  if (op === "soundsOn" || op === "soundsOff") {
    const hidden = op === "soundsOff";
    const upd = [...(scene.sounds ?? [])].filter(s => docExplicitlyOnLevel(s, levelId) && !!s.hidden !== hidden)
      .map(s => ({ _id: s.id, hidden }));
    if (upd.length) await scene.updateEmbeddedDocuments("AmbientSound", upd);
    return upd.length;
  }
  if (op === "doorsOpen" || op === "doorsClose" || op === "doorsLock" || op === "doorsUnlock") {
    const DOOR = CONST.WALL_DOOR_TYPES?.DOOR ?? 1;
    const CLOSED = CONST.WALL_DOOR_STATES?.CLOSED ?? 0;
    const OPEN = CONST.WALL_DOOR_STATES?.OPEN ?? 1;
    const LOCKED = CONST.WALL_DOOR_STATES?.LOCKED ?? 2;
    if (op === "doorsUnlock") {
      const upd = [...(scene.walls ?? [])].filter(w => docExplicitlyOnLevel(w, levelId) && Number(w.door) === DOOR && Number(w.ds) === LOCKED)
        .map(w => ({ _id: w.id, ds: CLOSED }));
      if (upd.length) await scene.updateEmbeddedDocuments("Wall", upd);
      return upd.length;
    }
    const targetDs = op === "doorsOpen" ? OPEN : op === "doorsLock" ? LOCKED : CLOSED;
    const upd = [...(scene.walls ?? [])].filter(w => docExplicitlyOnLevel(w, levelId) && Number(w.door) === DOOR && Number(w.ds) !== targetDs)
      .map(w => ({ _id: w.id, ds: targetDs }));
    if (upd.length) await scene.updateEmbeddedDocuments("Wall", upd);
    return upd.length;
  }
  if (op === "hideNpcs" || op === "revealNpcs") {
    const hidden = op === "hideNpcs";
    const upd = [...(scene.tokens ?? [])].filter(t => tokenLevelId(t) === levelId && !t.actor?.hasPlayerOwner && t.actor?.type !== "character" && !!t.hidden !== hidden)
      .map(t => ({ _id: t.id, hidden }));
    if (upd.length) await scene.updateEmbeddedDocuments("Token", upd, { animate: false });
    return upd.length;
  }
  return 0;
}

/** Сбросить туман войны конкретно для указанного этажа (FogExploration по `scene + level` в Foundry v14). */
export async function resetLevelFog(scene, levelId) {
  if (!scene || !levelId || !game.user?.isGM) return 0;
  const FogDoc = foundry.documents?.FogExploration ?? globalThis.FogExploration;
  let removed = 0;
  try {
    if (typeof FogDoc?.getDocuments === "function") {
      const docs = await FogDoc.getDocuments({ query: { scene: scene.id, level: levelId } });
      const ids = (docs ?? []).map(d => d.id).filter(Boolean);
      if (ids.length) {
        await FogDoc.deleteDocuments(ids);
        removed = ids.length;
      }
      if (canvas?.ready && canvas.scene?.id === scene.id && canvas.level?.id === levelId && canvas.fog) {
        await canvas.fog.load({ preserve: false }).catch(() => {});
        canvas.perception?.update?.({ initializeVision: true, refreshVision: true, refreshLighting: true });
      }
      return removed;
    }
  } catch (err) {
    console.warn("vedmak | per-level fog reset fallback", err);
  }
  if (canvas?.scene?.id === scene.id && canvas.fog?.reset) {
    await canvas.fog.reset();
    return 1;
  }
  return 0;
}

/** Проверить, лежит ли точка `(x, y)` внутри простой фигуры Region (rectangle / circle / ellipse / polygon). */
function pointInRegionShape(sh, x, y, pad = 2) {
  if (!sh) return false;
  if (sh.type === "rectangle") {
    const sx = Number(sh.x) || 0, sy = Number(sh.y) || 0, sw = Number(sh.width) || 0, shh = Number(sh.height) || 0;
    const rot = Number(sh.rotation) || 0;
    let px = x, py = y;
    if (rot) {
      const cx = sx + sw / 2, cy = sy + shh / 2;
      const rad = -rot * Math.PI / 180;
      const dx = x - cx, dy = y - cy;
      px = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
      py = cy + dx * Math.sin(rad) + dy * Math.cos(rad);
    }
    return px >= sx - pad && px <= sx + sw + pad && py >= sy - pad && py <= sy + shh + pad;
  }
  if (sh.type === "circle") {
    const r = (Number(sh.radius) || 0) + pad;
    return Math.hypot(x - (Number(sh.x) || 0), y - (Number(sh.y) || 0)) <= r;
  }
  if (sh.type === "ellipse") {
    const rx = Math.max(1, (Number(sh.radiusX) || 0) + pad);
    const ry = Math.max(1, (Number(sh.radiusY) || 0) + pad);
    const dx = (x - (Number(sh.x) || 0)) / rx;
    const dy = (y - (Number(sh.y) || 0)) / ry;
    return (dx * dx + dy * dy) <= 1;
  }
  if (sh.type === "polygon" && Array.isArray(sh.points) && sh.points.length >= 6) {
    let inside = false;
    const pts = sh.points;
    for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
      const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
      if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-9) + xi)) inside = !inside;
    }
    return inside;
  }
  return false;
}

/** Опорные точки фигуры (центр + 4 внутренних угла/края) для проверки, покрывает ли её вырез `hole`. */
function shapeSamplePoints(sh) {
  if (!sh) return [];
  if (sh.type === "rectangle") {
    const x = Number(sh.x) || 0, y = Number(sh.y) || 0, w = Number(sh.width) || 0, h = Number(sh.height) || 0;
    const cx = x + w / 2, cy = y + h / 2;
    const dx = w * 0.38, dy = h * 0.38;
    const pts = [[cx, cy], [cx - dx, cy - dy], [cx + dx, cy - dy], [cx + dx, cy + dy], [cx - dx, cy + dy]];
    const rot = Number(sh.rotation) || 0;
    if (!rot) return pts;
    const rad = rot * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
    return pts.map(([px, py]) => [cx + (px - cx) * c - (py - cy) * s, cy + (px - cx) * s + (py - cy) * c]);
  }
  if (sh.type === "circle") {
    const cx = Number(sh.x) || 0, cy = Number(sh.y) || 0, r = (Number(sh.radius) || 0) * 0.65;
    return [[cx, cy], [cx - r, cy], [cx + r, cy], [cx, cy - r], [cx, cy + r]];
  }
  if (sh.type === "ellipse") {
    const cx = Number(sh.x) || 0, cy = Number(sh.y) || 0, rx = (Number(sh.radiusX) || 0) * 0.65, ry = (Number(sh.radiusY) || 0) * 0.65;
    return [[cx, cy], [cx - rx, cy], [cx + rx, cy], [cx, cy - ry], [cx, cy + ry]];
  }
  if (sh.type === "polygon" && Array.isArray(sh.points) && sh.points.length >= 6) {
    let sx = 0, sy = 0, n = Math.floor(sh.points.length / 2);
    for (let i = 0; i < n; i++) { sx += sh.points[i * 2]; sy += sh.points[i * 2 + 1]; }
    const cx = sx / n, cy = sy / n;
    const pts = [[cx, cy]];
    for (let i = 0; i < n; i++) pts.push([cx + (sh.points[i * 2] - cx) * 0.7, cy + (sh.points[i * 2 + 1] - cy) * 0.7]);
    return pts;
  }
  return [];
}

/** Покрывает ли хотя бы один вырез (`hole`) из `holes` заданную фигуру лестницы `stairShape`. */
function shapeCoveredByHole(holes, stairShape) {
  if (!holes?.length || !stairShape) return false;
  if (holes.some(h => sameRegionShape(h, stairShape))) return true;
  const pts = shapeSamplePoints(stairShape);
  if (!pts.length) return false;
  return pts.every(([x, y]) => holes.some(h => pointInRegionShape(h, x, y, 4)));
}

/** Сравнить две фигуры Region на геометрическое совпадение (для идемпотентных проёмов). */
function sameRegionShape(a, b, tol = 4) {
  if (!a || !b || a.type !== b.type) return false;
  const eq = (x, y) => Math.abs((Number(x) || 0) - (Number(y) || 0)) <= tol;
  if (a.type === "rectangle") {
    return eq(a.x, b.x) && eq(a.y, b.y) && eq(a.width, b.width) && eq(a.height, b.height) && eq(a.rotation, b.rotation);
  }
  if (a.type === "circle") return eq(a.x, b.x) && eq(a.y, b.y) && eq(a.radius, b.radius);
  if (a.type === "ellipse") return eq(a.x, b.x) && eq(a.y, b.y) && eq(a.radiusX, b.radiusX) && eq(a.radiusY, b.radiusY);
  if (a.type === "polygon" && Array.isArray(a.points) && Array.isArray(b.points) && a.points.length === b.points.length) {
    return a.points.every((v, i) => eq(v, b.points[i]));
  }
  return false;
}

/** Пересекаются ли два документа по наборам этажей (с учётом пустого `levels` = все этажи). */
function regionsShareLevel(a, b) {
  const la = a?.levels, lb = b?.levels;
  if (!la?.size || !lb?.size) return true;
  for (const id of la) if (lb.has(id)) return true;
  return false;
}

/**
 * Автоматически вырезать точные проёмы (`hole: true`) в перекрытии `defineSurface`
 * по геометрии всех лестниц (`changeLevel`), пересекающих его этажи. Идемпотентно.
 * @returns {Promise<number>} сколько новых проёмов добавлено
 */
export async function syncSurfaceHolesForStairs(scene, surfaceRegion) {
  if (!scene || !surfaceRegion || !game.user?.isGM) return 0;
  const stairs = [...(scene.regions ?? [])].filter(r =>
    r.id !== surfaceRegion.id
    && r.behaviors?.some(b => !b.disabled && b.type === "changeLevel")
    && regionsShareLevel(r, surfaceRegion)
  );
  if (!stairs.length) return 0;
  const shapes = foundry.utils.deepClone(surfaceRegion._source?.shapes ?? []);
  const existingHoles = shapes.filter(s => s.hole);
  let added = 0;
  for (const st of stairs) {
    for (const sh of st._source?.shapes ?? []) {
      if (sh.hole) continue;
      if (shapeCoveredByHole(existingHoles, sh)) continue;
      const hole = foundry.utils.deepClone(sh);
      hole.hole = true;
      shapes.push(hole);
      existingHoles.push(hole);
      added++;
    }
  }
  if (added) await surfaceRegion.update({ shapes });
  return added;
}

/* -------------------------------------------------------------------------- */
/*  3D-физика: падение на этаж ниже и проверка линии прострела (LoS 3D)        */
/* -------------------------------------------------------------------------- */

/** Найти ближайший нижний этаж для токена (приоритет — видимый снизу, иначе сосед снизу). */
export function findLowerLevelForToken(tokenOrDoc) {
  const d = docOf(tokenOrDoc);
  const scene = d?.parent ?? canvas?.scene;
  if (!d || !scene?.levels || scene.levels.size < 2) return null;
  const sorted = [...scene.levels.sorted];
  const curId = tokenLevelId(d);
  const idx = sorted.findIndex(l => l.id === curId);
  if (idx <= 0) return null;
  const curLvl = sorted[idx];
  const vis = curLvl.visibility?.levels;
  if (vis?.size) {
    for (let i = idx - 1; i >= 0; i--) {
      if (vis.has(sorted[i].id)) return sorted[i];
    }
  }
  return sorted[idx - 1];
}

/**
 * Сбросить токен на нижний этаж (или на пол текущего этажа, если он парит) с расчётом урона
 * от падения по правилам «Ведьмака» (1d6 за каждые 2 м, проверка Атлетики СЛ `dc`, статус «Сбит с ног»).
 */
export async function dropTokenToLowerLevel(tokenOrDoc, {
  targetLevelId = null, applyDamage = true, dc = 15, followView = false
} = {}) {
  const d = docOf(tokenOrDoc);
  const scene = d?.parent ?? canvas?.scene;
  if (!d || !scene) return null;
  if (!game.user?.isGM && !d.isOwner) return null;

  const curId = tokenLevelId(d);
  const curLvl = scene.levels?.get(curId) ?? null;
  const targetLvl = targetLevelId
    ? scene.levels?.get(targetLevelId) ?? null
    : findLowerLevelForToken(d);

  const fromElev = tokenElevation(d);
  const curBase = levelBaseElevation(scene, curId);
  let destLvl = targetLvl;
  let destBase = targetLvl ? levelBaseElevation(scene, targetLvl) : curBase;

  // Если этажа ниже нет, но токен висит выше пола текущего этажа — падает на пол своего этажа
  if (!destLvl) {
    if (fromElev <= curBase) return { moved: false, height: 0, lines: [] };
    destLvl = curLvl;
    destBase = curBase;
  }

  const height = Math.max(0, Math.round((fromElev - destBase) * 10) / 10);
  if (destLvl && destLvl.id !== curId) {
    if (typeof scene.moveTokens === "function") {
      await scene.moveTokens({ [d.id]: { destination: { level: destLvl.id, elevation: destBase } } }, {
        animate: false, constrainOptions: { ignoreWalls: true }
      });
    } else {
      await d.update({ level: destLvl.id, elevation: destBase }, { animate: false });
    }
  } else {
    await d.update({ elevation: destBase }, { animate: false });
  }

  const actor = d.actor;
  const lines = [];
  if (actor && height >= 2) {
    if (actor.statuses?.has("flying")) await actor.toggleStatusEffect("flying", { active: false });
    if (!actor.statuses?.has("prone")) await actor.toggleStatusEffect("prone", { active: true });
    const route = destLvl && curLvl && destLvl.id !== curLvl.id
      ? ` («${curLvl.name}» → «${destLvl.name}»)` : "";
    const { displayActorName } = await import("../combat/common.mjs");
    const shownName = d.hidden
      ? (d.name || actor.name)
      : displayActorName(actor, { forGM: false, token: d });
    lines.push(`${shownName} падает с высоты ${height} м${route} и сбит с ног.`);
    if (applyDamage) {
      const { fallDamage } = await import("../combat/monster-traits.mjs");
      lines.push(...await fallDamage(actor, height, dc));
    }
    if (lines.length) {
      const escHtml = s => foundry.utils.escapeHTML(String(s ?? ""));
      const speaker = ChatMessage.getSpeaker({ token: d, actor });
      if (!d.hidden) {
        const alias = String(actor.getFlag?.("vedmak", "hiddenName") || d.getFlag?.("vedmak", "hiddenName") || "").trim();
        if (alias) speaker.alias = alias;
      }
      const msgData = {
        speaker,
        content: `<div class="vedmak-card"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-person-falling"></i></span><div class="card-ident"><span class="card-name">Падение с высоты (${height} м)</span><span class="card-sub">${escHtml(speaker.alias || actor.name)}</span></div></header><div class="card-body"><p>${lines.map(escHtml).join("</p><p>")}</p></div></div>`
      };
      if (d.hidden) msgData.whisper = ChatMessage.getWhisperRecipients("GM").map(u => u.id);
      await ChatMessage.create(msgData);
    }
  }
  if (destLvl && destLvl.id !== curId) {
    // Ведущий подтягивает за падающим токеном его активных владельцев-игроков, смотрящих исходный этаж
    if (game.user?.isGM) {
      const owners = game.users.filter(u => u.active && !u.isGM && u.viewedScene === scene.id
        && u.viewedLevel === curId && d.testUserPermission?.(u, "OWNER"));
      if (owners.length && typeof scene.pullUsers === "function") {
        scene.pullUsers(owners, { level: destLvl.id });
      }
      if (followView && canvas?.scene?.id === scene.id && canvas.level?.id !== destLvl.id) {
        await scene.view({ level: destLvl.id });
      }
    } else if (followView && d.isOwner && canvas?.scene?.id === scene.id && canvas.level?.id !== destLvl.id) {
      await scene.view({ level: destLvl.id });
    }
  }
  return {
    moved: true,
    height,
    fromLevelName: curLvl?.name ?? "",
    toLevelName: destLvl?.name ?? "",
    lines
  };
}

/**
 * Полный тактический анализ 3D-линии прострела между двумя токенами:
 * 3D-дистанция, горизонталь, перепад высоты, связность этажей, перекрытие `defineSurface` и пересечение стен
 * с расчётом высоты Z луча в точке попадания (включая промежуточные этажи и пороги PROXIMITY/DISTANCE).
 */
export function analyzeLineOfSight3D(fromOrDoc, toOrDoc) {
  const a = docOf(fromOrDoc);
  const b = docOf(toOrDoc);
  const scene = a?.parent ?? b?.parent ?? canvas?.scene;
  if (!a || !b || !scene || b.parent !== scene) return null;
  const pa = tokenCenter3D(fromOrDoc);
  const pb = tokenCenter3D(toOrDoc);
  if (!pa || !pb) return null;

  const gridSize = Number(scene.grid?.size) || 100;
  const gridDist = Number(scene.grid?.distance) || 2;
  const horizPx = Math.hypot(pa.x - pb.x, pa.y - pb.y);
  const horizontal = Math.round((horizPx / gridSize * gridDist) * 10) / 10;
  const dist3dRaw = tokenDistance3D(a, b);
  const distance3D = Math.round((dist3dRaw ?? Math.hypot(horizontal, Math.abs(pb.elevation - pa.elevation))) * 10) / 10;
  const deltaZ = tokenElevationDelta(a, b);
  const fromLvlId = tokenLevelId(a);
  const toLvlId = tokenLevelId(b);
  const sameLevel = !fromLvlId || !toLvlId || fromLvlId === toLvlId;
  const visibleLevels = sameOrVisibleLevel(a, b);
  const surfaceSight = !sameLevel || Math.abs(deltaZ) >= 0.5 ? hasSurfaceBetween(a, b, "sight") : false;
  const surfaceMove = !sameLevel || Math.abs(deltaZ) >= 0.5 ? hasSurfaceBetween(a, b, "move") : false;

  const EDGE_DIR = CONST.EDGE_DIRECTIONS ?? CONST.WALL_DIRECTIONS ?? { LEFT: 1, RIGHT: 2 };
  const EDGE_SENSE = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES ?? { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40 };
  const eyeZFrom = pa.elevation + ((Number(a.depth) || 1) * gridDist) / 2;
  const eyeZTo = pb.elevation + ((Number(b.depth) || 1) * gridDist) / 2;

  const hitPoints = [];
  if ((surfaceSight || surfaceMove) && typeof scene.testSurfaceCollision === "function") {
    try {
      const col = scene.testSurfaceCollision(
        { x: pa.x, y: pa.y, elevation: eyeZFrom },
        { x: pb.x, y: pb.y, elevation: eyeZTo },
        { type: surfaceSight ? "sight" : "move", mode: "closest" }
      );
      if (col) hitPoints.push({ x: col.x, y: col.y, kind: "surface" });
    } catch {}
  }

  // Находим этаж(и), чей диапазон высот содержит заданную Z-координату луча
  const levelsAtZ = z => {
    const out = [];
    for (const l of scene.levels ?? []) {
      const lo = Number.isFinite(l.elevation?.bottom) ? l.elevation.bottom : -Infinity;
      const hi = Number.isFinite(l.elevation?.top) ? l.elevation.top : Infinity;
      if (z >= lo && z <= hi) out.push(l.id);
    }
    return out;
  };

  let wallHits = 0;
  let sightBlocked = false;
  for (const w of scene.walls ?? []) {
    if (!(w.move > 0 || w.sight > 0)) continue;
    if (w.door > 0 && w.ds === CONST.WALL_DOOR_STATES?.OPEN) continue;
    const dir = w.dir ?? 0;
    if (dir) {
      const side = foundry.utils.orient2dFast({ x: w.c[0], y: w.c[1] }, { x: w.c[2], y: w.c[3] }, pa);
      if (dir === EDGE_DIR.LEFT && !(side > 0)) continue;
      if (dir === EDGE_DIR.RIGHT && !(side < 0)) continue;
    }
    const hit = foundry.utils.lineSegmentIntersection(pa, pb, { x: w.c[0], y: w.c[1] }, { x: w.c[2], y: w.c[3] });
    if (!hit) continue;
    const distToB = Math.hypot(hit.x - pb.x, hit.y - pb.y);
    const distFromA = Math.hypot(hit.x - pa.x, hit.y - pa.y);
    if (distFromA <= gridSize && distFromA < distToB) continue;

    // 3D-фильтр по этажу в точке пересечения луча
    if (sameLevel) {
      if (fromLvlId && !docInLevel(w, fromLvlId)) continue;
    } else if (horizPx > 1) {
      const t = Math.max(0, Math.min(1, distFromA / horizPx));
      const zAtHit = eyeZFrom + (eyeZTo - eyeZFrom) * t;
      const zLevels = levelsAtZ(zAtHit);
      const matchesZ = zLevels.length
        ? zLevels.some(lid => docInLevel(w, lid))
        : (t < 0.5 ? docInLevel(w, fromLvlId) : docInLevel(w, toLvlId));
      if (!matchesZ) continue;
    }

    // Учёт PROXIMITY (окна: видно вплотную) и DISTANCE (дальний порог)
    let blocksSight = w.sight === EDGE_SENSE.NORMAL || w.sight === EDGE_SENSE.LIMITED;
    if (w.sight === EDGE_SENSE.PROXIMITY) {
      const thM = Number(w.threshold?.sight) || 0;
      const distM = (distFromA / gridSize) * gridDist;
      blocksSight = thM > 0 ? distM > thM : false;
    } else if (w.sight === EDGE_SENSE.DISTANCE) {
      const thM = Number(w.threshold?.sight) || 0;
      const distM = (distFromA / gridSize) * gridDist;
      blocksSight = thM > 0 ? distM < thM : true;
    }
    wallHits++;
    if (blocksSight) sightBlocked = true;
    hitPoints.push({ x: hit.x, y: hit.y, kind: blocksSight ? "wall" : "cover" });
  }

  let status = "clear";
  let summary = "Чистая линия огня";
  if (!visibleLevels) {
    status = "blocked";
    summary = "Этажи не просматриваются друг с друга";
  } else if (surfaceSight || surfaceMove) {
    status = "blocked";
    summary = "Перекрытие пола/потолка на пути";
  } else if (sightBlocked) {
    status = "blocked";
    summary = `Глухая стена / преграда (${wallHits})`;
  } else if (wallHits > 0) {
    status = "cover";
    summary = `Укрытие (ограда/окно: ${wallHits})`;
  }

  return {
    from: pa,
    to: pb,
    fromName: a.name,
    toName: b.name,
    fromLevel: scene.levels?.get(fromLvlId)?.name ?? "",
    toLevel: scene.levels?.get(toLvlId)?.name ?? "",
    distance3D,
    horizontal,
    deltaZ,
    sameLevel,
    visibleLevels,
    surfaceBlocked: surfaceSight || surfaceMove,
    wallHits,
    sightBlocked,
    hitPoints,
    status,
    summary
  };
}

/* -------------------------------------------------------------------------- */
/*  Умный расчёт высот, сдвиг всех слоёв этажа, перенос и клонирование         */
/* -------------------------------------------------------------------------- */

/** Посчитать непересекающийся диапазон высот для нового этажа выше (`dir = 1`) или ниже (`dir = -1`). */
export function nextLevelElevation(scene, dir = 1) {
  const sorted = [...(scene?.levels?.sorted ?? [])];
  if (!sorted.length) return { bottom: 0, top: 10, sort: CONST.SORT_INTEGER_DENSITY };
  const ref = dir >= 0 ? sorted.at(-1) : sorted[0];
  const rb = ref._source.elevation.bottom;
  const rt = ref._source.elevation.top;
  const span = (Number.isFinite(rb) && Number.isFinite(rt) && rt > rb) ? (rt - rb) : 10;
  if (dir >= 0) {
    const bottom = Number.isFinite(rt) ? rt : (Number.isFinite(rb) ? rb + span : 10);
    return { bottom, top: bottom + span, sort: (ref.sort ?? 0) + CONST.SORT_INTEGER_DENSITY };
  }
  const top = Number.isFinite(rb) ? rb : (Number.isFinite(rt) ? rt - span : 0);
  return { bottom: top - span, top, sort: (ref.sort ?? 0) - CONST.SORT_INTEGER_DENSITY };
}

/**
 * Сдвинуть `elevation` у ВСЕХ документов, привязанных к `levelId` (при обмене этажей местами).
 * Обновляет Token, Tile, AmbientLight, AmbientSound, Drawing, Region (сохраняя бесконечные `null`).
 */
export async function shiftLevelObjects(scene, levelId, delta) {
  if (!scene || !levelId || !Number.isFinite(delta) || delta === 0) return;
  const tasks = [];

  const tokUpd = scene.tokens
    .filter(t => tokenLevelId(t) === levelId)
    .map(t => ({ _id: t.id, elevation: tokenElevation(t) + delta }));
  if (tokUpd.length) tasks.push(scene.updateEmbeddedDocuments("Token", tokUpd, { animate: false }));

  for (const meta of SCENE_LAYERS) {
    if (meta.singleLevel || (!meta.hasElev && !meta.hasElevRange)) continue;
    const col = scene[meta.collection];
    if (!col?.size) continue;
    const upd = [];
    for (const d of col) {
      // Двигаем только объекты, живущие исключительно на этом этаже (общие для нескольких этажей не ломаем)
      if (!d.levels || d.levels.size !== 1 || !d.levels.has(levelId)) continue;
      if (meta.hasElevRange) {
        const eb = d._source?.elevation?.bottom;
        const et = d._source?.elevation?.top;
        if (!Number.isFinite(eb) && !Number.isFinite(et)) continue;
        upd.push({
          _id: d.id,
          elevation: {
            bottom: Number.isFinite(eb) ? eb + delta : null,
            top: Number.isFinite(et) ? et + delta : null
          }
        });
      } else {
        const cur = Number(d._source?.elevation ?? d.elevation) || 0;
        upd.push({ _id: d.id, elevation: cur + delta });
      }
    }
    if (upd.length) tasks.push(scene.updateEmbeddedDocuments(meta.docName, upd));
  }
  if (tasks.length) await Promise.all(tasks);
  await syncMultiLevelStairElevations(scene);
}

/** Синхронизировать `elevation` служебных и одноэтажных регионов (`weatherShelter`, `levelDarkness`, `defineSurface`) при смене границ этажа. */
export async function syncBoundRegionsElevation(scene, levelId, { bottom, top } = {}) {
  if (!scene || !levelId || !game.user?.isGM) return 0;
  const lvl = scene.levels?.get(levelId);
  const nextB = bottom !== undefined ? bottom : (lvl?._source?.elevation?.bottom ?? null);
  const nextT = top !== undefined ? top : (lvl?._source?.elevation?.top ?? null);
  const upd = [];
  for (const r of scene.regions ?? []) {
    const f = r.flags?.[SYSTEM_ID];
    const boundService = f?.weatherShelter === levelId || f?.levelDarkness === levelId;
    const singleSurface = r.levels?.size === 1 && r.levels.has(levelId)
      && r.behaviors?.some(b => b.type === "defineSurface");
    if (!boundService && !singleSurface) continue;
    const curB = r._source?.elevation?.bottom ?? null;
    const curT = r._source?.elevation?.top ?? null;
    if (curB === nextB && curT === nextT) continue;
    upd.push({ _id: r.id, elevation: { bottom: nextB, top: nextT } });
  }
  if (upd.length) await scene.updateEmbeddedDocuments("Region", upd);
  await syncMultiLevelStairElevations(scene);
  return upd.length;
}

/** Пересчитать диапазон высот многоуровневых лестниц `changeLevel`, чтобы он охватывал все их этажи. */
export async function syncMultiLevelStairElevations(scene) {
  if (!scene || !game.user?.isGM) return 0;
  const upd = [];
  for (const r of scene.regions ?? []) {
    if ((r.levels?.size ?? 0) < 2) continue;
    if (!r.behaviors?.some(b => b.type === "changeLevel")) continue;
    let minB = Infinity, maxT = -Infinity, hasOpenTop = false, hasOpenBot = false;
    for (const lid of r.levels) {
      const l = scene.levels?.get(lid);
      if (!l) continue;
      const b = l._source?.elevation?.bottom;
      const t = l._source?.elevation?.top;
      if (Number.isFinite(b)) minB = Math.min(minB, b); else hasOpenBot = true;
      if (Number.isFinite(t)) maxT = Math.max(maxT, t); else hasOpenTop = true;
    }
    if (minB === Infinity && !hasOpenBot) continue;
    const nextB = hasOpenBot ? null : minB;
    const nextT = hasOpenTop ? null : maxT;
    if ((r._source?.elevation?.bottom ?? null) !== nextB || (r._source?.elevation?.top ?? null) !== nextT) {
      upd.push({ _id: r.id, elevation: { bottom: nextB, top: nextT } });
    }
  }
  if (upd.length) await scene.updateEmbeddedDocuments("Region", upd);
  return upd.length;
}

/** Удалить служебные регионы (`weatherShelter`, `levelDarkness`), привязанные к удаляемому этажу. */
export async function cleanupLevelServiceRegions(scene, levelId) {
  if (!scene || !levelId || !game.user?.isGM) return 0;
  const ids = [...(scene.regions ?? [])]
    .filter(r => r.flags?.[SYSTEM_ID]?.weatherShelter === levelId || r.flags?.[SYSTEM_ID]?.levelDarkness === levelId)
    .map(r => r.id);
  if (ids.length) await scene.deleteEmbeddedDocuments("Region", ids);
  return ids.length;
}

/** Посчитать объекты данного слоя на этаже (mode: "located" — видимые на этаже; "explicit" — явно привязанные; "all" — все на сцене). */
export function countLayerDocsOnLevel(scene, collectionName, levelId, { includeAllLevels = true } = {}) {
  const col = scene?.[collectionName];
  if (!col?.size) return 0;
  if (!levelId) return col.size;
  let n = 0;
  for (const d of col) {
    if (d.documentName === "Token") {
      if (tokenLevelId(d) === levelId) n++;
    } else if (includeAllLevels) {
      if (docLocatedInLevel(d, levelId)) n++;
    } else if (docExplicitlyOnLevel(d, levelId)) {
      n++;
    }
  }
  return n;
}

/** Вычислить сдвинутую высоту объекта при переносе с `fromLevelId` на `toLevelId`. */
function shiftedElevationFor(doc, meta, scene, fromLevelId, toLevelId) {
  const oldBase = levelBaseElevation(scene, fromLevelId);
  const newBase = levelBaseElevation(scene, toLevelId);
  const delta = newBase - oldBase;
  if (!delta) return null;
  if (meta.hasElevRange) {
    const eb = doc._source?.elevation?.bottom;
    const et = doc._source?.elevation?.top;
    if (!Number.isFinite(eb) && !Number.isFinite(et)) return null;
    return {
      bottom: Number.isFinite(eb) ? eb + delta : null,
      top: Number.isFinite(et) ? et + delta : null
    };
  }
  if (meta.hasElev) {
    const cur = Number(doc._source?.elevation ?? doc.elevation) || 0;
    return cur + delta;
  }
  return null;
}

/**
 * Универсальная операция над выделенными или выбранными документами одного слоя:
 * - `mode: "move"` — перенести на `targetLevelId` (со сдвигом высоты на `newBase - oldBase`);
 * - `mode: "copy"` — продублировать на `targetLevelId` в те же `(x, y)` (со сдвигом высоты);
 * - `mode: "add"`  — добавить `targetLevelId` в `levels` (для многоуровневых объектов);
 * - `mode: "all"`  — назначить на все этажи (`levels: []`);
 * - `mode: "only"` — оставить только на `targetLevelId` (или текущем `canvas.level.id`).
 * @returns {Promise<number>} сколько документов обработано
 */
export async function moveDocumentsToLevel(scene, docName, docs, targetLevelId, { mode = "move", sourceLevelId = null } = {}) {
  if (!scene || !docs?.length || !game.user?.isGM) return 0;
  const meta = LAYER_BY_DOC[docName];
  if (!meta) return 0;
  const list = docs.map(docOf).filter(Boolean);
  if (!list.length) return 0;

  // Токены — живут ровно на одном этаже
  if (meta.singleLevel) {
    if (!targetLevelId || !scene.levels.has(targetLevelId)) return 0;
    const targetLevel = scene.levels.get(targetLevelId);
    if (mode === "copy") {
      const creates = list.map(d => {
        const obj = d.toObject();
        delete obj._id;
        const oldBase = levelBaseElevation(scene, tokenLevelId(d));
        const nextElev = tokenElevation(d) + (targetLevel.elevation.base - oldBase);
        obj.level = targetLevelId;
        obj.elevation = targetLevel.clampElevation(nextElev, d.depth ?? 1);
        return obj;
      });
      await scene.createEmbeddedDocuments("Token", creates);
      return creates.length;
    }
    const instructions = {};
    for (const d of list) {
      const oldBase = levelBaseElevation(scene, tokenLevelId(d));
      const nextElev = tokenElevation(d) + (targetLevel.elevation.base - oldBase);
      instructions[d.id] = {
        destination: {
          level: targetLevelId,
          elevation: targetLevel.clampElevation(nextElev, d.depth ?? 1)
        }
      };
    }
    if (typeof scene.moveTokens === "function") {
      await scene.moveTokens(instructions, { animate: false, constrainOptions: { ignoreWalls: true } });
    } else {
      const upd = Object.entries(instructions).map(([_id, { destination }]) => ({ _id, ...destination }));
      await scene.updateEmbeddedDocuments("Token", upd, { animate: false });
    }
    return list.length;
  }

  // Остальные 7 слоёв (`levels: Set<string>`)
  const refFrom = sourceLevelId ?? canvas?.level?.id ?? scene.initialLevel?.id;

  if (mode === "all") {
    const upd = list.map(d => ({ _id: d.id, levels: [] }));
    await scene.updateEmbeddedDocuments(docName, upd);
    return upd.length;
  }

  if (!targetLevelId || !scene.levels.has(targetLevelId)) return 0;

  if (mode === "only") {
    const upd = list.map(d => ({ _id: d.id, levels: [targetLevelId] }));
    await scene.updateEmbeddedDocuments(docName, upd);
    return upd.length;
  }

  if (mode === "add") {
    const upd = list.map(d => {
      const cur = new Set(d._source?.levels ?? []);
      if (cur.size === 0) return null; // уже на всех этажах
      cur.add(targetLevelId);
      return { _id: d.id, levels: [...cur] };
    }).filter(Boolean);
    if (upd.length) await scene.updateEmbeddedDocuments(docName, upd);
    return upd.length;
  }

  if (mode === "copy") {
    const creates = list.map(d => {
      const obj = d.toObject();
      delete obj._id;
      obj.levels = [targetLevelId];
      const fromId = (d._source?.levels?.length === 1 ? d._source.levels[0] : refFrom);
      const nextElev = shiftedElevationFor(d, meta, scene, fromId, targetLevelId);
      if (nextElev !== null) obj.elevation = nextElev;
      // Перепривязываем служебные флаги региона на целевой этаж, чтобы не сломать клон и исходник
      const vf = obj.flags?.[SYSTEM_ID];
      if (vf && docName === "Region") {
        if (vf.levelDarkness && vf.levelDarkness === fromId) vf.levelDarkness = targetLevelId;
        if (vf.weatherShelter && vf.weatherShelter === fromId) vf.weatherShelter = targetLevelId;
      }
      return obj;
    });
    await scene.createEmbeddedDocuments(docName, creates);
    return creates.length;
  }

  // mode === "move"
  const upd = list.map(d => {
    const fromId = (d._source?.levels?.length === 1 ? d._source.levels[0] : refFrom);
    const patch = { _id: d.id, levels: [targetLevelId] };
    const nextElev = shiftedElevationFor(d, meta, scene, fromId, targetLevelId);
    if (nextElev !== null) patch.elevation = nextElev;
    return patch;
  });
  await scene.updateEmbeddedDocuments(docName, upd);
  return upd.length;
}

/**
 * Клонировать этаж (выше или ниже) вместе с выбранными слоями (`layers`: массив имён вроде `["walls", "lighting"]`).
 * Все скопированные объекты ложатся точно в исходные `(x, y)` со сдвигом `elevation`.
 */
export async function cloneLevelWithLayers(scene, sourceLevel, {
  name, dir = 1, bottom, top, seeBelow = false, layers = ["walls"]
} = {}) {
  if (!scene || !sourceLevel || !game.user?.isGM) return null;
  const auto = nextLevelElevation(scene, dir);
  const b = bottom !== undefined ? bottom : auto.bottom;
  const t = top !== undefined ? top : auto.top;
  const vis = new Set(sourceLevel._source?.visibility?.levels ?? []);
  if (seeBelow && dir >= 0) vis.add(sourceLevel.id);

  const srcObj = sourceLevel.toObject();
  delete srcObj._id;
  srcObj.name = String(name || `${sourceLevel.name} (копия)`).trim() || "Новый этаж";
  srcObj.elevation = { bottom: b, top: t };
  srcObj.sort = auto.sort;
  srcObj.visibility = { levels: [...vis] };

  const [created] = await scene.createEmbeddedDocuments("Level", [srcObj]);
  if (!created) return null;

  const picked = new Set(layers ?? []);
  for (const meta of SCENE_LAYERS) {
    if (!picked.has(meta.name)) continue;
    const col = scene[meta.collection];
    if (!col?.size) continue;
    const docs = [...col].filter(d => {
      const onSrc = meta.singleLevel
        ? tokenLevelId(d) === sourceLevel.id
        : docExplicitlyOnLevel(d, sourceLevel.id);
      if (!onSrc) return false;
      // При клонировании этажа пропускаем межэтажные лестницы и телепорты (иначе они превращаются в сломанные 1-этажные копии)
      if (meta.docName === "Region" && d.behaviors?.some(b => b.type === "changeLevel" || b.type === "teleportToken")) {
        return false;
      }
      return true;
    });
    if (docs.length) {
      await moveDocumentsToLevel(scene, meta.docName, docs, created.id, {
        mode: "copy",
        sourceLevelId: sourceLevel.id
      });
    }
  }
  return created;
}

/* -------------------------------------------------------------------------- */
/*  Навигация к объекту на любом этаже                                         */
/* -------------------------------------------------------------------------- */

/** Дождаться события `canvasReady` (при переданном `sceneId`/`levelId` ждёт именно нужную сцену и этаж). */
export function waitCanvasReady(timeoutMs = 6000, { sceneId = null, levelId = null } = {}) {
  const matches = () => !!(canvas?.ready
    && (!sceneId || canvas.scene?.id === sceneId)
    && (!levelId || canvas.level?.id === levelId));
  return new Promise(resolve => {
    if (matches()) return resolve(true);
    let done = false;
    const finish = ok => {
      if (done) return;
      done = true;
      Hooks.off("canvasReady", h);
      clearTimeout(t);
      resolve(ok);
    };
    const h = () => { if (matches()) finish(true); };
    const t = setTimeout(() => finish(matches()), timeoutMs);
    Hooks.on("canvasReady", h);
  });
}

/** Координаты центра любого placeable-документа сцены (для панорамирования камеры). */
export function documentCenterXY(doc) {
  if (!doc) return null;
  if (doc.object?.center) return { x: doc.object.center.x, y: doc.object.center.y };
  if (doc.documentName === "Token") {
    const p = tokenCenter3D(doc);
    return p ? { x: p.x, y: p.y } : null;
  }
  if (doc.documentName === "Wall" && Array.isArray(doc.c)) {
    return { x: (doc.c[0] + doc.c[2]) / 2, y: (doc.c[1] + doc.c[3]) / 2 };
  }
  if (doc.documentName === "Region") {
    const sh = doc.shapes?.[0];
    if (sh && Number.isFinite(sh.x) && Number.isFinite(sh.y)) {
      return { x: sh.x + (Number(sh.width) || 0) / 2, y: sh.y + (Number(sh.height) || 0) / 2 };
    }
    if (sh?.points?.length >= 2) {
      let sx = 0, sy = 0, n = Math.floor(sh.points.length / 2);
      for (let i = 0; i < n; i++) { sx += sh.points[i * 2]; sy += sh.points[i * 2 + 1]; }
      return n ? { x: sx / n, y: sy / n } : null;
    }
  }
  if (Number.isFinite(doc.x) && Number.isFinite(doc.y)) {
    return { x: doc.x + (Number(doc.width) || 0) / 2, y: doc.y + (Number(doc.height) || 0) / 2 };
  }
  return null;
}

/**
 * Перейти к любому документу сцены: при необходимости переключает этаж (`scene.view({ level })`),
 * активирует слой объекта, выделяет его и плавно центрирует камеру.
 */
export async function switchToDocument(docOrObj, { activateLayer = false, control = true, pan = true } = {}) {
  const doc = docOf(docOrObj);
  const scene = doc?.parent;
  if (!doc || !scene || scene.documentName !== "Scene") return false;

  // Определяем целевой этаж
  let targetLevelId = null;
  if (doc.documentName === "Token") {
    targetLevelId = tokenLevelId(doc);
  } else if (doc.levels?.size > 0 && !(canvas?.scene === scene && doc.levels.has(canvas.level?.id))) {
    targetLevelId = [...doc.levels].find(id => scene.levels.has(id)) ?? null;
  }

  // Проверяем доступ игрока к этому этажу
  if (targetLevelId && !game.user?.isGM) {
    const avail = scene.availableLevels;
    if (avail && ![...avail].some(l => l.id === targetLevelId)) {
      ui.notifications.warn("Этот этаж вам сейчас недоступен.");
      return false;
    }
  }

  const needView = canvas?.scene?.id !== scene.id || (targetLevelId && canvas?.level?.id !== targetLevelId);
  if (needView) {
    await scene.view(targetLevelId ? { level: targetLevelId } : {});
    await waitCanvasReady(6000, { sceneId: scene.id, levelId: targetLevelId });
  }

  const meta = LAYER_BY_DOC[doc.documentName];
  const layerObj = meta ? canvas?.[meta.layer ?? meta.name] : null;
  if (activateLayer && meta && canvas?.ready && layerObj?.objects && ui.controls?.control?.name !== meta.name && ui.controls?.controls?.[meta.name]) {
    try { await ui.controls.activate({ control: meta.name, tool: "select" }); } catch {}
  }

  const live = scene.getEmbeddedCollection(doc.collectionName)?.get(doc.id);
  const obj = live?.object;
  if (control && obj && typeof obj.control === "function") {
    try { obj.control({ releaseOthers: true }); } catch {}
  }
  if (pan) {
    const pt = documentCenterXY(live ?? doc);
    if (pt && canvas?.animatePan) {
      await canvas.animatePan({ x: pt.x, y: pt.y, duration: 280 });
    }
  }
  return true;
}

/* -------------------------------------------------------------------------- */
/*  Диагностика многоуровневой сцены (для Студии этажей и слоёв)               */
/* -------------------------------------------------------------------------- */

/**
 * Аудит текущей сцены: возвращает список найденных проблем по категориям (многоэтажных и баттлмапных).
 * Каждая запись содержит `{ id, severity, fixable, safeAuto, title, detail, count, items, ignored }`.
 */
export function auditSceneLevels(scene, { includeIgnored = false } = {}) {
  if (!scene) return [];
  const levels = [...(scene.levels?.sorted ?? [])];
  const levelIds = new Set(levels.map(l => l.id));
  const multi = levels.length > 1;
  const ignoredSet = new Set(scene.getFlag?.(SYSTEM_ID, "auditIgnore") ?? []);
  const issues = [];
  const push = issue => {
    const ignored = ignoredSet.has(issue.id);
    if (ignored && !includeIgnored) return;
    issues.push({ safeAuto: true, ...issue, ignored });
  };

  // 1. Токены с несуществующим level
  const orphanTokens = scene.tokens.filter(t => {
    const lid = tokenLevelId(t);
    return !lid || !levelIds.has(lid);
  });
  if (orphanTokens.length) {
    push({
      id: "orphanTokens", severity: "bad", fixable: true,
      title: "Токены на несуществующем этаже",
      detail: `${orphanTokens.map(t => t.name).slice(0, 4).join(", ")}${orphanTokens.length > 4 ? ` и ещё ${orphanTokens.length - 4}` : ""}`,
      count: orphanTokens.length,
      items: orphanTokens.map(t => ({ docName: "Token", id: t.id, name: t.name }))
    });
  }

  // 2. Объекты с elevation вне диапазона своего этажа (летящие токены выше пола не считаются ошибкой)
  const outOfBand = [];
  for (const t of scene.tokens) {
    const lvl = scene.levels.get(tokenLevelId(t));
    if (!lvl) continue;
    const e = tokenElevation(t);
    const isFlying = !!t.actor?.statuses?.has?.("flying");
    if (e < lvl.elevation.bottom || (!isFlying && e > lvl.elevation.top)) {
      outOfBand.push({ docName: "Token", id: t.id, name: `${t.name} (${e} вне ${formatElevationRange(lvl)})`, levelId: lvl.id, elev: e });
    }
  }
  for (const meta of SCENE_LAYERS) {
    if (meta.singleLevel || !meta.hasElev) continue;
    for (const d of scene[meta.collection] ?? []) {
      if (!d.levels || d.levels.size !== 1) continue;
      const lvl = scene.levels.get([...d.levels][0]);
      if (!lvl) continue;
      const e = Number(d._source?.elevation ?? d.elevation) || 0;
      if (e < lvl.elevation.bottom || e > lvl.elevation.top) {
        outOfBand.push({
          docName: meta.docName, id: d.id,
          name: `${meta.short}: ${d.name || d.id.slice(0, 6)} (${e} вне ${formatElevationRange(lvl)})`,
          levelId: lvl.id, elev: e
        });
      }
    }
  }
  // Также проверяем служебные и одноэтажные перекрытия-регионы, чьи границы разъехались с этажом
  for (const r of scene.regions ?? []) {
    const vf = r.flags?.[SYSTEM_ID];
    const boundId = vf?.weatherShelter ?? vf?.levelDarkness
      ?? (r.levels?.size === 1 && r.behaviors?.some(b => b.type === "defineSurface") ? [...r.levels][0] : null);
    if (!boundId || !levelIds.has(boundId)) continue;
    const lvl = scene.levels.get(boundId);
    const lb = lvl._source?.elevation?.bottom ?? null;
    const lt = lvl._source?.elevation?.top ?? null;
    const rb = r._source?.elevation?.bottom ?? null;
    const rt = r._source?.elevation?.top ?? null;
    if (rb !== lb || rt !== lt) {
      outOfBand.push({
        docName: "Region", id: r.id,
        name: `Обл: ${r.name || r.id.slice(0, 6)} (высоты региона ≠ «${lvl.name}»)`,
        levelId: boundId, isRegionBand: true
      });
    }
  }
  if (outOfBand.length) {
    push({
      id: "outOfBand", severity: "warn", fixable: true,
      title: "Объекты с высотой вне границ этажа",
      detail: `${outOfBand.slice(0, 3).map(x => x.name).join("; ")}${outOfBand.length > 3 ? ` и ещё ${outOfBand.length - 3}` : ""}`,
      count: outOfBand.length,
      items: outOfBand
    });
  }

  // 3. Объекты «на всех этажах» (levels: []) на многоуровневой сцене (кроме сквозных лестничных шахт)
  if (multi) {
    const allLevelsDocs = [];
    for (const meta of SCENE_LAYERS) {
      if (meta.singleLevel) continue;
      for (const d of scene[meta.collection] ?? []) {
        if (d.flags?.[SYSTEM_ID]?.zone || d.flags?.[SYSTEM_ID]?.weatherShelter || d.flags?.[SYSTEM_ID]?.levelDarkness) continue;
        if (meta.docName === "Region" && d.behaviors?.some(b => !b.disabled && b.type === "changeLevel")) continue;
        if (d.levels && d.levels.size === 0) {
          allLevelsDocs.push({ docName: meta.docName, id: d.id, name: `${meta.short}: ${d.name || d.id.slice(0, 6)}` });
        }
      }
    }
    if (allLevelsDocs.length) {
      push({
        id: "allLevels", severity: "info", fixable: true, safeAuto: false,
        title: "Объекты, привязанные ко всем этажам сразу",
        detail: "На многоуровневой сцене пустой список этажей показывает объект на каждом этаже (стены, свет и плитки могут дублироваться).",
        count: allLevelsDocs.length,
        items: allLevelsDocs
      });
    }
  }

  // 4. Лестницы (changeLevel), привязанные только к 1 этажу
  const badStairs = scene.regions.filter(r =>
    r.behaviors?.some(b => !b.disabled && b.type === "changeLevel")
    && r.levels?.size === 1
  );
  if (badStairs.length) {
    push({
      id: "badStairs", severity: "warn", fixable: false, safeAuto: false,
      title: "Лестницы (changeLevel) только на 1 этаже",
      detail: `${badStairs.map(r => r.name).join(", ")} — чтобы переход работал, область должна охватывать минимум 2 этажа.`,
      count: badStairs.length,
      items: badStairs.map(r => ({ docName: "Region", id: r.id, name: r.name }))
    });
  }

  // 5. Пустые области без фигур
  const emptyRegions = scene.regions.filter(r => !r.shapes?.length);
  if (emptyRegions.length) {
    push({
      id: "emptyRegions", severity: "info", fixable: true,
      title: "Пустые области без фигур",
      detail: emptyRegions.map(r => r.name).slice(0, 5).join(", "),
      count: emptyRegions.length,
      items: emptyRegions.map(r => ({ docName: "Region", id: r.id, name: r.name }))
    });
  }

  // 6. Пересекающиеся диапазоны высот этажей
  if (multi) {
    const overlaps = [];
    for (let i = 0; i < levels.length - 1; i++) {
      const lo = levels[i], hi = levels[i + 1];
      if (lo.elevation.top > hi.elevation.bottom) {
        overlaps.push(`${lo.name} (${formatElevationRange(lo)}) ↔ ${hi.name} (${formatElevationRange(hi)})`);
      }
    }
    if (overlaps.length) {
      push({
        id: "overlaps", severity: "warn", fixable: true,
        title: "Пересекаются диапазоны высот этажей",
        detail: overlaps.slice(0, 3).join("; "),
        count: overlaps.length,
        items: overlaps.map((name, idx) => ({ id: String(idx), name }))
      });
    }
  }

  // 7. Зазоры («мёртвые зоны») между высотами соседних этажей
  if (multi) {
    const gaps = [];
    for (let i = 0; i < levels.length - 1; i++) {
      const lo = levels[i], hi = levels[i + 1];
      const loTop = lo._source?.elevation?.top;
      const hiBot = hi._source?.elevation?.bottom;
      if (Number.isFinite(loTop) && Number.isFinite(hiBot) && hiBot > loTop) {
        gaps.push(`${lo.name} (${loTop}) … ${hi.name} (${hiBot})`);
      }
    }
    if (gaps.length) {
      push({
        id: "elevationGaps", severity: "info", fixable: true,
        title: "Зазоры высот между соседними этажами",
        detail: `Между этажами остаются пустые промежутки высот: ${gaps.slice(0, 3).join("; ")}.`,
        count: gaps.length,
        items: gaps.map((name, idx) => ({ id: String(idx), name }))
      });
    }
  }

  // 8. Просвечивающий этаж без перекрытия defineSurface (свет/звук нижнего этажа будет пробивать пол)
  if (multi) {
    const surfaceRegs = [...(scene.regions ?? [])].filter(r => r.behaviors?.some(b => !b.disabled && b.type === "defineSurface"));
    const missingSurf = [];
    for (const lvl of levels) {
      const vis = lvl.visibility?.levels;
      if (!vis?.size) continue;
      const lowerVis = [...vis].map(id => scene.levels.get(id)).filter(o => o && o.elevation.base < lvl.elevation.base);
      const lowerHasContent = lowerVis.some(o =>
        countLayerDocsOnLevel(scene, "lights", o.id, { includeAllLevels: false }) > 0
        || countLayerDocsOnLevel(scene, "walls", o.id, { includeAllLevels: false }) > 0
      );
      if (!lowerHasContent) continue;
      const hasBottomSurf = surfaceRegs.some(r => {
        if (r.levels?.size > 0 && !r.levels.has(lvl.id)) return false;
        return r.behaviors.some(b => !b.disabled && b.type === "defineSurface" && (b.system?.placement === "bottom" || b.system?.placement === "both"));
      });
      if (!hasBottomSurf) missingSurf.push({ id: lvl.id, name: `${lvl.name} (видит ниже без перекрытия)` });
    }
    if (missingSurf.length) {
      push({
        id: "missingSurface", severity: "warn", fixable: true,
        title: "Этаж видит нижний без перекрытия (defineSurface)",
        detail: "Свет и звук с нижнего этажа будут проходить сквозь пол — добавьте перекрытие (проёмы под лестницы вырежутся сами).",
        count: missingSurf.length,
        items: missingSurf
      });
    }
  }

  // 9. Лестница (changeLevel) перекрыта глухим полом/потолком без проёма (геометрическая проверка покрытия hole)
  {
    const stairs = [...(scene.regions ?? [])].filter(r => r.behaviors?.some(b => !b.disabled && b.type === "changeLevel") && r.shapes?.length);
    const surfaces = [...(scene.regions ?? [])].filter(r => r.behaviors?.some(b => !b.disabled && b.type === "defineSurface") && r.shapes?.length);
    const blockedPairs = [];
    for (const surf of surfaces) {
      const holes = (surf._source?.shapes ?? []).filter(s => s.hole);
      const missingStairs = [];
      for (const st of stairs) {
        if (!regionsShareLevel(st, surf)) continue;
        const needsHole = (st._source?.shapes ?? []).some(sh => !sh.hole && !shapeCoveredByHole(holes, sh));
        if (needsHole) missingStairs.push(st.name);
      }
      if (missingStairs.length) {
        blockedPairs.push({ docName: "Region", id: surf.id, name: `${surf.name} ← ${missingStairs.join(", ")}` });
      }
    }
    if (blockedPairs.length) {
      push({
        id: "stairBlockedBySurface", severity: "warn", fixable: true,
        title: "Лестницы без проёма в перекрытии",
        detail: "В перекрытии defineSurface нет выреза (hole) под лестницу — зрение и движение могут упираться в пол.",
        count: blockedPairs.length,
        items: blockedPairs
      });
    }
  }

  // 10. Битые ссылки на удалённые этажи, осиротевшие служебные регионы и телепорты
  {
    const broken = [];
    for (const lvl of levels) {
      const badVis = [...(lvl._source?.visibility?.levels ?? [])].filter(id => !levelIds.has(id));
      if (badVis.length) broken.push({ kind: "levelVis", id: lvl.id, name: `Этаж «${lvl.name}»: ${badVis.length} удалённ.` });
    }
    for (const r of scene.regions ?? []) {
      const vf = r.flags?.[SYSTEM_ID];
      const srv = vf?.weatherShelter ?? vf?.levelDarkness;
      if (srv && !levelIds.has(srv)) {
        broken.push({ kind: "orphanServiceRegion", docName: "Region", id: r.id, name: `Служебный регион «${r.name}» (удалённый этаж)` });
      }
    }
    for (const meta of SCENE_LAYERS) {
      if (meta.singleLevel) continue;
      for (const d of scene[meta.collection] ?? []) {
        const raw = d._source?.levels ?? [];
        const bad = raw.filter(id => !levelIds.has(id));
        if (bad.length) broken.push({ kind: "docLevels", docName: meta.docName, id: d.id, name: `${meta.short}: ${d.name || d.id.slice(0, 6)}` });
      }
    }
    for (const r of scene.regions ?? []) {
      for (const b of r.behaviors ?? []) {
        if (b.type !== "teleportToken") continue;
        const dests = [...(b._source?.system?.destinations ?? [])];
        const badDests = dests.filter(u => {
          try { return !fromUuidSync(u, { relative: r }); } catch { return true; }
        });
        if (badDests.length) {
          broken.push({ kind: "teleportDest", docName: "Region", id: r.id, behaviorId: b.id, name: `Телепорт «${r.name}»: битая цель` });
        }
      }
    }
    if (broken.length) {
      push({
        id: "brokenRefs", severity: "warn", fixable: true,
        title: "Битые ссылки на удалённые этажи и телепорты",
        detail: "После удаления этажа или региона остались недействительные ID, осиротевшие регионы тьмы/погоды или сломанные телепорты.",
        count: broken.length,
        items: broken
      });
    }
  }

  // 11. Дубликаты стен (с учётом односторонних dir/door/sight/move) и нулевые стены
  {
    const EDGE_DIR = CONST.EDGE_DIRECTIONS ?? CONST.WALL_DIRECTIONS ?? { BOTH: 0, LEFT: 1, RIGHT: 2 };
    const seen = new Set();
    const dupWalls = [];
    for (const w of scene.walls ?? []) {
      const c = w.c;
      if (!Array.isArray(c) || c.length < 4) continue;
      if (Math.hypot(c[2] - c[0], c[3] - c[1]) < 1) {
        dupWalls.push({ docName: "Wall", id: w.id, name: `Нулевая стена (${Math.round(c[0])}, ${Math.round(c[1])})` });
        continue;
      }
      const p1 = `${Math.round(c[0])},${Math.round(c[1])}`;
      const p2 = `${Math.round(c[2])},${Math.round(c[3])}`;
      const flip = p1 > p2;
      const seg = flip ? `${p2}|${p1}` : `${p1}|${p2}`;
      const rawDir = Number(w.dir) || 0;
      const normDir = !flip || !rawDir ? rawDir : (rawDir === EDGE_DIR.LEFT ? EDGE_DIR.RIGHT : EDGE_DIR.LEFT);
      const lvKey = [...(w._source?.levels ?? [])].sort().join(",");
      const key = `${seg}#${lvKey}#${Number(w.door) || 0}:${normDir}:${Number(w.sight) || 0}:${Number(w.move) || 0}`;
      if (seen.has(key)) {
        dupWalls.push({ docName: "Wall", id: w.id, name: `Дубликат стены (${Math.round(c[0])}, ${Math.round(c[1])})` });
      } else {
        seen.add(key);
      }
    }
    if (dupWalls.length) {
      push({
        id: "duplicateWalls", severity: "info", fixable: true,
        title: "Дубликаты и нулевые стены",
        detail: "Наложенные друг на друга стены на одном этаже лишний раз нагружают расчёт света и зрения.",
        count: dupWalls.length,
        items: dupWalls
      });
    }
  }

  // 12. Баттлмап-проверка: микрощели между концами стен (1–8 px — свет и зрение просачиваются сквозь углы!)
  {
    const GAP_MAX = 8;
    const byLvl = new Map();
    for (const w of scene.walls ?? []) {
      const c = w.c;
      if (!Array.isArray(c) || c.length < 4) continue;
      const lvKey = [...(w._source?.levels ?? [])].sort().join(",") || "*";
      if (!byLvl.has(lvKey)) byLvl.set(lvKey, []);
      byLvl.get(lvKey).push({ id: w.id, x: c[0], y: c[1], end: 0 });
      byLvl.get(lvKey).push({ id: w.id, x: c[2], y: c[3], end: 1 });
    }
    const gaps = [];
    const seenPairs = new Set();
    for (const pts of byLvl.values()) {
      if (pts.length > 2400) continue; // Защита от O(N^2) на гигантских картах
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        for (let j = i + 1; j < pts.length; j++) {
          const b = pts[j];
          if (a.id === b.id) continue;
          const dx = a.x - b.x;
          if (Math.abs(dx) > GAP_MAX) continue;
          const dy = a.y - b.y;
          if (Math.abs(dy) > GAP_MAX) continue;
          const d = Math.hypot(dx, dy);
          if (d >= 1 && d <= GAP_MAX) {
            const pk = a.id < b.id ? `${a.id}:${a.end}|${b.id}:${b.end}` : `${b.id}:${b.end}|${a.id}:${a.end}`;
            if (seenPairs.has(pk)) continue;
            seenPairs.add(pk);
            gaps.push({
              docName: "Wall", id: b.id, end: b.end, targetX: a.x, targetY: a.y,
              name: `Щель ${Math.round(d)} px (${Math.round(a.x)}, ${Math.round(a.y)})`
            });
          }
        }
      }
    }
    if (gaps.length) {
      push({
        id: "wallGaps", severity: "warn", fixable: true, safeAuto: true,
        title: "Щели между концами стен (1–8 px)",
        detail: "Несшитые углы стен пропускают лучи света и зрения игроков. Автоисправление сшивает близкие вершины.",
        count: gaps.length,
        items: gaps.slice(0, 80)
      });
    }
  }

  // 13. Баттлмап-проверка: бюджет производительности (FPS / Radmin VPN)
  {
    const perfItems = [];
    const shadowLights = [...(scene.lights ?? [])].filter(l => !l.hidden && Number(l.config?.shadows) > 0);
    if (shadowLights.length > 12) {
      perfItems.push({ id: "shadows", name: `Теневых огней: ${shadowLights.length} (>12 снижает FPS)` });
    }
    const animLights = [...(scene.lights ?? [])].filter(l => !l.hidden && l.config?.animation?.type);
    if (animLights.length > 24) {
      perfItems.push({ id: "animLights", name: `Анимированных огней: ${animLights.length} (>24)` });
    }
    for (const lvl of levels) {
      const wCnt = countLayerDocsOnLevel(scene, "walls", lvl.id, { includeAllLevels: false });
      if (wCnt > 500) perfItems.push({ id: `walls-${lvl.id}`, name: `Этаж «${lvl.name}»: ${wCnt} стен (>500)` });
    }
    if ((scene.width || 0) > 6000 || (scene.height || 0) > 6000) {
      perfItems.push({ id: "size", name: `Огромный холст ${scene.width}×${scene.height} px` });
    }
    if (perfItems.length) {
      push({
        id: "fpsBudget", severity: "info", fixable: false, safeAuto: false,
        title: "Нагрузка на FPS и сеть",
        detail: "Большое число теневых/анимированных огней или стен может просаживать кадры у игроков на слабых ПК.",
        count: perfItems.length,
        items: perfItems
      });
    }
  }

  // 14. Баттлмап-проверка: регион прибытия «Вход» для Нексуса (информативно)
  if ((scene.walls?.size || scene.tokens?.size || scene.lights?.size || multi)
    && !(scene.regions ?? []).some(r => /^(вход|прибытие|нексус)/i.test(r.name || ""))) {
    push({
      id: "missingEntry", severity: "info", fixable: true, safeAuto: false,
      title: "Нет области прибытия «Вход» для Нексуса",
      detail: "При переносе отряда через Нексус токены будут падать в геометрический центр сцены, а не у входа.",
      count: 1,
      items: [{ id: "entry", name: "Создать область «Вход» (3×3 клетки)" }]
    });
  }

  // 15. Проверка настроек обзора и тумана войны на боевой сцене (информативно)
  if ((scene.walls?.size > 0 || scene.lights?.size > 0) && (!scene.tokenVision || Number(scene.fog?.mode ?? 1) === 0)) {
    const miss = [];
    if (!scene.tokenVision) miss.push("Отключён обзор токенов (tokenVision)");
    if (Number(scene.fog?.mode ?? 1) === 0) miss.push("Отключён туман войны");
    push({
      id: "visionOrFogOff", severity: "info", fixable: true, safeAuto: false,
      title: "На сцене со стенами выключен обзор или туман",
      detail: miss.join("; ") + ".",
      count: miss.length,
      items: miss.map((name, i) => ({ id: String(i), name }))
    });
  }

  return issues;
}

/** Добавить или убрать категорию диагностики из списка игнорируемых для этой сцены. */
export async function toggleAuditIgnore(scene, issueId) {
  if (!scene || !issueId || !game.user?.isGM) return false;
  const set = new Set(scene.getFlag?.(SYSTEM_ID, "auditIgnore") ?? []);
  if (set.has(issueId)) set.delete(issueId);
  else set.add(issueId);
  await scene.setFlag(SYSTEM_ID, "auditIgnore", [...set]);
  return set.has(issueId);
}

/** Автоматическая починка одной категории диагностики из `auditSceneLevels` (или одного элемента при переданном `itemId`). */
export async function fixSceneLevelIssue(scene, issueId, { targetLevelId = canvas?.level?.id ?? scene?.initialLevel?.id, itemId = null } = {}) {
  if (!scene || !game.user?.isGM) return 0;
  const issues = auditSceneLevels(scene, { includeIgnored: true });
  const issue = issues.find(i => i.id === issueId);
  if (!issue) return 0;
  const items = itemId ? issue.items.filter(it => String(it.id) === String(itemId)) : issue.items;
  if (!items.length) return 0;

  if (issueId === "orphanTokens") {
    const fallback = scene.initialLevel ?? scene.levels.sorted[0];
    if (!fallback) return 0;
    const upd = items.map(it => ({ _id: it.id, level: fallback.id, elevation: fallback.elevation.base }));
    await scene.updateEmbeddedDocuments("Token", upd, { animate: false });
    return upd.length;
  }

  if (issueId === "outOfBand") {
    const byDoc = new Map();
    for (const it of items) {
      const lvl = scene.levels.get(it.levelId);
      if (!lvl) continue;
      if (!byDoc.has(it.docName)) byDoc.set(it.docName, []);
      if (it.isRegionBand) {
        byDoc.get(it.docName).push({
          _id: it.id,
          elevation: { bottom: lvl._source?.elevation?.bottom ?? null, top: lvl._source?.elevation?.top ?? null }
        });
      } else {
        // Зажимаем в [bottom, top]: тайлы/свет на крыше уходят в top, упавшие — на base
        const clamped = it.docName === "Token"
          ? lvl.elevation.base
          : (Number.isFinite(it.elev) && it.elev > lvl.elevation.top ? lvl.elevation.top : lvl.elevation.base);
        byDoc.get(it.docName).push({ _id: it.id, elevation: clamped });
      }
    }
    let total = 0;
    for (const [docName, upd] of byDoc) {
      await scene.updateEmbeddedDocuments(docName, upd, docName === "Token" ? { animate: false } : {});
      total += upd.length;
    }
    return total;
  }

  if (issueId === "allLevels") {
    if (!targetLevelId || !scene.levels.has(targetLevelId)) return 0;
    const byDoc = new Map();
    for (const it of items) {
      if (!byDoc.has(it.docName)) byDoc.set(it.docName, []);
      byDoc.get(it.docName).push({ _id: it.id, levels: [targetLevelId] });
    }
    let total = 0;
    for (const [docName, upd] of byDoc) {
      await scene.updateEmbeddedDocuments(docName, upd);
      total += upd.length;
    }
    return total;
  }

  if (issueId === "emptyRegions") {
    const ids = items.map(it => it.id).filter(id => scene.regions.has(id));
    if (ids.length) await scene.deleteEmbeddedDocuments("Region", ids);
    return ids.length;
  }

  if (issueId === "overlaps" || issueId === "elevationGaps") {
    const sorted = [...scene.levels.sorted];
    if (sorted.length < 2) return 0;
    const first = sorted[0];
    let cursor = Number.isFinite(first._source.elevation.bottom) ? first._source.elevation.bottom : 0;
    const updates = [];
    const shifts = [];
    for (let i = 0; i < sorted.length; i++) {
      const l = sorted[i];
      const oldBase = levelBaseElevation(scene, l);
      const rb = l._source.elevation.bottom;
      const rt = l._source.elevation.top;
      const isLastOpenTop = i === sorted.length - 1 && rt === null;
      const span = (Number.isFinite(rb) && Number.isFinite(rt) && rt > rb) ? (rt - rb) : 10;
      const nextB = cursor;
      const nextT = isLastOpenTop ? null : cursor + span;
      cursor = isLastOpenTop ? cursor + span : nextT;
      updates.push({ _id: l.id, elevation: { bottom: nextB, top: nextT }, sort: (i + 1) * CONST.SORT_INTEGER_DENSITY });
      if (nextB !== oldBase) shifts.push([l.id, nextB - oldBase]);
    }
    await scene.updateEmbeddedDocuments("Level", updates);
    for (const [lid, delta] of shifts) await shiftLevelObjects(scene, lid, delta);
    for (const u of updates) await syncBoundRegionsElevation(scene, u._id, u.elevation);
    return updates.length;
  }

  if (issueId === "missingSurface") {
    const rect = scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width || 2000, height: scene.height || 2000 };
    let createdCnt = 0;
    for (const it of items) {
      const lvl = scene.levels.get(it.id);
      if (!lvl) continue;
      const [reg] = await scene.createEmbeddedDocuments("Region", [{
        name: `Пол: ${lvl.name}`,
        color: "#d69a5c",
        levels: [lvl.id],
        elevation: { bottom: lvl._source.elevation.bottom, top: lvl._source.elevation.top },
        visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
        shapes: [{ type: "rectangle", x: rect.x, y: rect.y, width: rect.width, height: rect.height }],
        behaviors: [{
          name: "Пол",
          type: "defineSurface",
          disabled: false,
          system: { placement: "bottom", light: true, sight: true, sound: true, move: true, occlusion: true, exposure: false, culling: false }
        }]
      }]);
      if (reg) {
        await syncSurfaceHolesForStairs(scene, reg);
        createdCnt++;
      }
    }
    return createdCnt;
  }

  if (issueId === "stairBlockedBySurface") {
    let added = 0;
    for (const it of items) {
      const reg = scene.regions.get(it.id);
      if (reg) added += await syncSurfaceHolesForStairs(scene, reg);
    }
    return added;
  }

  if (issueId === "brokenRefs") {
    const levelIds = new Set(scene.levels.map(l => l.id));
    let fixed = 0;
    const byDoc = new Map();
    const delRegions = [];
    for (const it of items) {
      if (it.kind === "orphanServiceRegion") {
        if (scene.regions.has(it.id)) delRegions.push(it.id);
      } else if (it.kind === "levelVis") {
        const lvl = scene.levels.get(it.id);
        if (!lvl) continue;
        const clean = [...(lvl._source?.visibility?.levels ?? [])].filter(id => levelIds.has(id));
        await lvl.update({ "visibility.levels": clean });
        fixed++;
      } else if (it.kind === "docLevels" && it.docName) {
        const col = LAYER_BY_DOC[it.docName]?.collection;
        const doc = col ? scene[col]?.get(it.id) : null;
        if (!doc) continue;
        const clean = (doc._source?.levels ?? []).filter(id => levelIds.has(id));
        const fallback = clean.length ? clean : (scene.initialLevel ? [scene.initialLevel.id] : []);
        if (!byDoc.has(it.docName)) byDoc.set(it.docName, []);
        byDoc.get(it.docName).push({ _id: doc.id, levels: fallback });
      } else if (it.kind === "teleportDest") {
        const r = scene.regions.get(it.id);
        const b = r?.behaviors?.get(it.behaviorId);
        if (!r || !b) continue;
        const clean = [...(b._source?.system?.destinations ?? [])].filter(u => {
          try { return !!fromUuidSync(u, { relative: r }); } catch { return false; }
        });
        await b.update({ "system.destinations": clean });
        fixed++;
      }
    }
    if (delRegions.length) {
      await scene.deleteEmbeddedDocuments("Region", [...new Set(delRegions)]);
      fixed += delRegions.length;
    }
    for (const [docName, upd] of byDoc) {
      await scene.updateEmbeddedDocuments(docName, upd);
      fixed += upd.length;
    }
    return fixed;
  }

  if (issueId === "duplicateWalls") {
    const ids = items.map(it => it.id).filter(id => scene.walls.has(id));
    if (ids.length) await scene.deleteEmbeddedDocuments("Wall", ids);
    return ids.length;
  }

  if (issueId === "wallGaps") {
    const patches = new Map();
    for (const it of items) {
      const w = scene.walls.get(it.id);
      if (!w) continue;
      const cur = patches.get(w.id) ?? [...w.c];
      if (it.end === 0) { cur[0] = Math.round(it.targetX); cur[1] = Math.round(it.targetY); }
      else { cur[2] = Math.round(it.targetX); cur[3] = Math.round(it.targetY); }
      patches.set(w.id, cur);
    }
    const upd = [...patches.entries()].map(([_id, c]) => ({ _id, c }));
    if (upd.length) await scene.updateEmbeddedDocuments("Wall", upd);
    return upd.length;
  }

  if (issueId === "missingEntry") {
    const d = scene.dimensions;
    const gs = Number(scene.grid?.size) || 100;
    const size = gs * 3;
    const rect = d?.sceneRect ?? { x: 0, y: 0, width: scene.width || 2000, height: scene.height || 2000 };
    const lvl = scene.initialLevel ?? scene.levels?.sorted?.[0] ?? null;
    await scene.createEmbeddedDocuments("Region", [{
      name: "Вход",
      color: "#7f9a6c",
      levels: lvl ? [lvl.id] : [],
      elevation: lvl ? { bottom: lvl._source.elevation.bottom, top: lvl._source.elevation.top } : { bottom: null, top: null },
      visibility: CONST.REGION_VISIBILITY?.GAMEMASTER ?? 1,
      shapes: [{ type: "rectangle", x: Math.round(rect.x + (rect.width - size) / 2), y: Math.round(rect.y + (rect.height - size) / 2), width: size, height: size }]
    }]);
    return 1;
  }

  if (issueId === "visionOrFogOff") {
    const patch = { tokenVision: true };
    if (Number(scene.fog?.mode ?? 1) === 0) patch["fog.mode"] = CONST.FOG_EXPLORATION_MODES?.INDIVIDUAL ?? 1;
    await scene.update(patch);
    return 1;
  }

  return 0;
}

/** Одним нажатием починить все безопасные автоисправимые категории диагностики на сцене. */
export async function fixAllSafeSceneIssues(scene, { targetLevelId = canvas?.level?.id ?? scene?.initialLevel?.id, includeAllLevels = false } = {}) {
  if (!scene || !game.user?.isGM) return 0;
  const order = [
    "brokenRefs", "duplicateWalls", "wallGaps", "orphanTokens", "emptyRegions",
    "overlaps", "elevationGaps", "outOfBand", "missingSurface", "stairBlockedBySurface",
    ...(includeAllLevels ? ["allLevels"] : [])
  ];
  let total = 0;
  for (const id of order) {
    total += await fixSceneLevelIssue(scene, id, { targetLevelId });
  }
  return total;
}
