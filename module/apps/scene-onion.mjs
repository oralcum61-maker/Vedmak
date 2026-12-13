// PIXI-оверлей «Калька 2.0», режим подгонки фонов этажей (Alignment Mode + DIFFERENCE + Direct Drag + 2-Point Pin),
// снятие объектов с призрачного этажа и 3D-линейка прострела для ведущего.
// Оптимизировано на 4 независимых PIXI-подслоя: ползунки прозрачности работают за 0 мс без перерисовки и мерцания.

import { SYSTEM_ID, setting } from "../util.mjs";
import {
  docLocatedInLevel, tokenLevelId, tokenElevation, analyzeLineOfSight3D, documentCenterXY,
  levelBaseElevation, SCENE_LAYERS, docExplicitlyOnLevel
} from "../core/levels.mjs";

const DEFAULT_LAYERS = {
  walls: true,
  lights: true,
  sounds: true,
  regions: true,
  tokens: true,
  labels: true,
  hiddenTiles: false,
  notes: false
};

export const ONION_PRESETS = Object.freeze({
  arch: {
    label: "Архитектура",
    layers: { walls: true, lights: false, sounds: false, regions: true, tokens: false, labels: true, hiddenTiles: true, notes: false }
  },
  lightSound: {
    label: "Свет и звук",
    layers: { walls: true, lights: true, sounds: true, regions: false, tokens: false, labels: false, hiddenTiles: false, notes: false }
  },
  combat3d: {
    label: "Бой 3D",
    layers: { walls: true, lights: false, sounds: false, regions: true, tokens: true, labels: true, hiddenTiles: true, notes: false }
  }
});

const STATE = {
  enabled: false,
  opacity: 0.58,
  ghostLevelId: "below",
  ghostBg: false,
  ghostBgOpacity: 0.42,
  ghostBgBlend: "normal", // "normal" | "difference"
  altClone: false,
  layers: { ...DEFAULT_LAYERS }
};

let hydrated = false;
let saveTimer = null;

function hydrateState() {
  if (hydrated) return;
  hydrated = true;
  try {
    const saved = setting("onionPresetState", null);
    if (!saved || typeof saved !== "object") return;
    if (Number.isFinite(Number(saved.opacity))) STATE.opacity = Math.max(0.15, Math.min(0.95, Number(saved.opacity)));
    if (typeof saved.ghostLevelId === "string") STATE.ghostLevelId = saved.ghostLevelId;
    if (typeof saved.ghostBg === "boolean") STATE.ghostBg = saved.ghostBg;
    if (Number.isFinite(Number(saved.ghostBgOpacity))) STATE.ghostBgOpacity = Math.max(0.1, Math.min(0.9, Number(saved.ghostBgOpacity)));
    if (saved.ghostBgBlend === "difference" || saved.ghostBgBlend === "normal") STATE.ghostBgBlend = saved.ghostBgBlend;
    if (saved.layers && typeof saved.layers === "object") {
      for (const k of Object.keys(STATE.layers)) {
        if (k in saved.layers) STATE.layers[k] = !!saved.layers[k];
      }
    }
  } catch { /* ignore */ }
}

function persistState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      game.settings?.set(SYSTEM_ID, "onionPresetState", {
        opacity: STATE.opacity,
        ghostLevelId: STATE.ghostLevelId,
        ghostBg: STATE.ghostBg,
        ghostBgOpacity: STATE.ghostBgOpacity,
        ghostBgBlend: STATE.ghostBgBlend,
        layers: { ...STATE.layers }
      });
    } catch { /* ignore */ }
  }, 400);
}

// 4 независимых PIXI-подслоя Кальки (0 мс на слайдеры, 0 мерцания фона)
let container = null;
let ghostBgLayer = null;
let vectorRoot = null;
let ghostVectorsLayer = null;
let activeVectorsLayer = null;
let ghostLabelsLayer = null;
let activeLabelsLayer = null;
let cachedBgSprite = null;
let cachedBgKey = "";

let losContainer = null;
let losActive = false;
let hooksBound = false;
let redrawTimer = null;
let pendingDirty = { bg: false, ghost: false, active: false, los: false };
let bgLoadGen = 0;

// Интерактивный режим «Снять с призрака» (Alt+клик по стене или свету призрачного этажа)
let altCloneBound = false;

// Кэш TextStyle по ключу `(px, color)`
const STYLE_CACHE = new Map();
function getTextStyle(px, color) {
  const key = `${px}|${color}`;
  let st = STYLE_CACHE.get(key);
  if (!st) {
    st = new PIXI.TextStyle({
      fontFamily: "Signika, system-ui, sans-serif",
      fontSize: px,
      fontWeight: "600",
      fill: color,
      align: "center"
    });
    STYLE_CACHE.set(key, st);
  }
  return st;
}

/** Текущее состояние «Кальки 2.0» (копия для UI). */
export function getOnionState() {
  hydrateState();
  return {
    enabled: STATE.enabled,
    opacity: STATE.opacity,
    ghostLevelId: STATE.ghostLevelId,
    ghostBg: STATE.ghostBg,
    ghostBgOpacity: STATE.ghostBgOpacity,
    ghostBgBlend: STATE.ghostBgBlend,
    altClone: STATE.altClone,
    losActive,
    layers: { ...STATE.layers }
  };
}

/** Обновить параметры «Кальки 2.0» с минимально необходимой перерисовкой подслоёв. */
export function setOnionState(patch = {}) {
  hydrateState();
  let needBg = false;
  let needGhost = false;
  let needActive = false;
  let onlyAlpha = true;

  if ("enabled" in patch && STATE.enabled !== !!patch.enabled) {
    STATE.enabled = !!patch.enabled;
    needBg = needGhost = needActive = true;
    onlyAlpha = false;
  }
  if ("opacity" in patch) {
    const v = Number(patch.opacity);
    if (Number.isFinite(v)) STATE.opacity = Math.max(0.15, Math.min(0.95, v));
  }
  if ("ghostLevelId" in patch && typeof patch.ghostLevelId === "string" && patch.ghostLevelId !== STATE.ghostLevelId) {
    STATE.ghostLevelId = patch.ghostLevelId;
    needBg = needGhost = true;
    onlyAlpha = false;
  }
  if ("ghostBg" in patch && STATE.ghostBg !== !!patch.ghostBg) {
    STATE.ghostBg = !!patch.ghostBg;
    needBg = true;
    onlyAlpha = false;
  }
  if ("ghostBgOpacity" in patch) {
    const v = Number(patch.ghostBgOpacity);
    if (Number.isFinite(v)) STATE.ghostBgOpacity = Math.max(0.1, Math.min(0.9, v));
  }
  if ("ghostBgBlend" in patch && (patch.ghostBgBlend === "normal" || patch.ghostBgBlend === "difference")) {
    if (STATE.ghostBgBlend !== patch.ghostBgBlend) {
      STATE.ghostBgBlend = patch.ghostBgBlend;
      needBg = true;
      onlyAlpha = false;
    }
  }
  if ("altClone" in patch) {
    STATE.altClone = !!patch.altClone;
    if (STATE.altClone) bindAltClone();
    onlyAlpha = false;
  }
  if ("preset" in patch && ONION_PRESETS[patch.preset]) {
    Object.assign(STATE.layers, ONION_PRESETS[patch.preset].layers);
    needGhost = needActive = true;
    onlyAlpha = false;
  }
  if (patch.layers && typeof patch.layers === "object") {
    for (const k of Object.keys(STATE.layers)) {
      if (k in patch.layers && STATE.layers[k] !== !!patch.layers[k]) {
        STATE.layers[k] = !!patch.layers[k];
        if (k === "tokens" || k === "labels") needGhost = true;
        needActive = true;
        onlyAlpha = false;
      }
    }
  }

  persistState();
  if (STATE.enabled) bindHooks();

  if (!STATE.enabled) {
    destroyOnion();
  } else if (onlyAlpha && container && !container.destroyed) {
    // 0 мс, без пересоздания PIXI-геометрии и текстур!
    if (vectorRoot && !vectorRoot.destroyed) vectorRoot.alpha = STATE.opacity;
    if (ghostBgLayer && !ghostBgLayer.destroyed) ghostBgLayer.alpha = STATE.ghostBgOpacity;
  } else {
    redrawOnion({ bg: needBg, ghost: needGhost, active: needActive });
  }
  syncOnionControlButton();
  return getOnionState();
}

/** Мгновенно включить или выключить «Кальку» (хоткей Alt+O и кнопка в #scene-controls). */
export function toggleOnion() {
  if (!game.user?.isGM) return false;
  const next = setOnionState({ enabled: !STATE.enabled });
  ui.notifications.info(next.enabled ? "Калька слоёв включена (Alt+O — скрыть)." : "Калька слоёв выключена.");
  return next.enabled;
}

/** Сбросить «Кальку» к значениям по умолчанию и выключить. */
export function resetOnionState() {
  STATE.enabled = false;
  STATE.opacity = 0.58;
  STATE.ghostLevelId = "below";
  STATE.ghostBg = false;
  STATE.ghostBgOpacity = 0.42;
  STATE.ghostBgBlend = "normal";
  STATE.altClone = false;
  STATE.layers = { ...DEFAULT_LAYERS };
  persistState();
  destroyOnion();
  clearLos3D();
  syncOnionControlButton();
  return getOnionState();
}

function syncOnionControlButton() {
  document.querySelectorAll('#scene-controls [data-tool="vedmakOnionToggle"]').forEach(btn => {
    btn.setAttribute("aria-pressed", STATE.enabled ? "true" : "false");
  });
  document.querySelectorAll('#scene-controls [data-tool="vedmakLos3D"]').forEach(btn => {
    btn.setAttribute("aria-pressed", losActive ? "true" : "false");
  });
}

/** Удалить PIXI-контейнер «Кальки» со сцены. */
export function destroyOnion() {
  bgLoadGen++;
  clearTimeout(redrawTimer);
  redrawTimer = null;
  pendingDirty = { bg: false, ghost: false, active: false, los: false };
  cachedBgSprite = null;
  cachedBgKey = "";
  ghostBgLayer = null;
  vectorRoot = null;
  ghostVectorsLayer = null;
  activeVectorsLayer = null;
  ghostLabelsLayer = null;
  activeLabelsLayer = null;
  if (container) {
    try {
      container.parent?.removeChild(container);
      container.destroy({ children: true });
    } catch { /* ignore */ }
    container = null;
  }
}

function scheduleRedraw({ bg = false, ghost = false, active = false, los = false } = {}) {
  if (!STATE.enabled && !losActive) return;
  pendingDirty.bg ||= bg;
  pendingDirty.ghost ||= ghost;
  pendingDirty.active ||= active;
  pendingDirty.los ||= los;
  clearTimeout(redrawTimer);
  redrawTimer = setTimeout(() => {
    redrawTimer = null;
    const d = pendingDirty;
    pendingDirty = { bg: false, ghost: false, active: false, los: false };
    if (STATE.enabled && (d.bg || d.ghost || d.active)) {
      redrawOnion({ bg: d.bg, ghost: d.ghost, active: d.active });
    }
    if (losActive && d.los) {
      const info = drawLos3D();
      Hooks.callAll("vedmakLosUpdated", info);
    }
  }, 55);
}

function bindHooks() {
  if (hooksBound) return;
  hooksBound = true;
  Hooks.on("canvasReady", () => {
    cachedBgSprite = null;
    cachedBgKey = "";
    scheduleRedraw({ bg: true, ghost: true, active: true, los: true });
    syncOnionControlButton();
  });
  Hooks.on("canvasTearDown", () => {
    destroyOnion();
    destroyLosContainer();
  });
  Hooks.on("renderSceneControls", () => {
    scheduleRedraw({ active: true });
    syncOnionControlButton();
  });
  Hooks.on("targetToken", () => { if (losActive) scheduleRedraw({ los: true }); });
  Hooks.on("controlToken", () => { if (losActive) scheduleRedraw({ los: true }); });
  for (const docName of ["Wall", "AmbientLight", "AmbientSound", "Region", "Tile", "Note", "Token", "Level"]) {
    for (const p of ["create", "update", "delete"]) {
      Hooks.on(`${p}${docName}`, (doc, changes) => {
        if ((!STATE.enabled && !losActive) || doc?.parent?.id !== canvas?.scene?.id) return;
        if (docName === "Level") {
          return scheduleRedraw({ bg: true, ghost: true, active: true, los: true });
        }
        const levelChanged = p === "update" && changes && ("levels" in changes || "level" in changes);
        const curId = canvas.level?.id;
        const ghostIds = resolveGhostLevelIds(canvas.scene, curId);
        const onGhost = ghostIds.some(gid => docLocatedInLevel(doc, gid));
        const onCur = curId ? docLocatedInLevel(doc, curId) : true;
        scheduleRedraw({
          ghost: levelChanged || (onGhost && (docName === "Wall" || docName === "Token")),
          active: levelChanged || onCur,
          los: docName === "Token" || docName === "Wall" || docName === "Region"
        });
      });
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Снять / клонировать стену или свет с призрачного этажа (Alt+клик)          */
/* -------------------------------------------------------------------------- */

function distPointToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** Скопировать ближайшую призрачную стену или источник света в точке `(x, y)` на текущий этаж. */
export async function cloneGhostObjectAt(x, y) {
  const scene = canvas?.scene;
  const curLvl = canvas?.level;
  if (!scene || !curLvl || !game.user?.isGM) return false;
  const ghostIds = resolveGhostLevelIds(scene, curLvl.id);
  if (!ghostIds.length) return false;
  const tol = Math.max(20, (Number(scene.grid?.size) || 100) * 0.24);

  // Сначала проверяем призрачные источники света (меньше цели)
  let bestLight = null, bestLightDist = tol;
  for (const l of scene.lights ?? []) {
    if (docExplicitlyOnLevel(l, curLvl.id)) continue;
    if (!ghostIds.some(gid => docExplicitlyOnLevel(l, gid))) continue;
    const d = Math.hypot(l.x - x, l.y - y);
    if (d < bestLightDist) { bestLightDist = d; bestLight = l; }
  }
  if (bestLight) {
    const srcLvlId = ghostIds.find(gid => docExplicitlyOnLevel(bestLight, gid));
    const obj = bestLight.toObject();
    delete obj._id;
    obj.levels = [curLvl.id];
    obj.elevation = (Number(obj.elevation) || 0) + (levelBaseElevation(scene, curLvl.id) - levelBaseElevation(scene, srcLvlId));
    await scene.createEmbeddedDocuments("AmbientLight", [obj]);
    ui.notifications.info("Источник света скопирован с призрачного этажа на текущий.");
    return true;
  }

  // Затем ищем ближайшую призрачную стену
  let bestWall = null, bestWallDist = tol;
  for (const w of scene.walls ?? []) {
    if (!Array.isArray(w.c) || w.c.length < 4) continue;
    if (docExplicitlyOnLevel(w, curLvl.id)) continue;
    if (!ghostIds.some(gid => docExplicitlyOnLevel(w, gid))) continue;
    const d = distPointToSeg(x, y, w.c[0], w.c[1], w.c[2], w.c[3]);
    if (d < bestWallDist) { bestWallDist = d; bestWall = w; }
  }
  if (bestWall) {
    const obj = bestWall.toObject();
    delete obj._id;
    obj.levels = [curLvl.id];
    await scene.createEmbeddedDocuments("Wall", [obj]);
    ui.notifications.info("Стена скопирована с призрачного этажа на текущий.");
    return true;
  }
  return false;
}

function bindAltClone() {
  if (altCloneBound) return;
  altCloneBound = true;
  window.addEventListener("pointerdown", ev => {
    if (!STATE.enabled || !STATE.altClone || !ev.altKey || ev.button !== 0) return;
    if (!game.user?.isGM || !canvas?.ready || !canvas.app?.view) return;
    if (ev.target !== canvas.app.view) return;
    const pt = canvas.canvasCoordinatesFromClient?.({ x: ev.clientX, y: ev.clientY })
      ?? canvas.stage?.toLocal?.(new PIXI.Point(ev.clientX, ev.clientY));
    if (!pt) return;
    ev.stopPropagation();
    cloneGhostObjectAt(pt.x, pt.y).catch(err => console.warn("vedmak | cloneGhostObjectAt", err));
  }, true);
}

/* -------------------------------------------------------------------------- */
/*  Графические примитивы PIXI                                                 */
/* -------------------------------------------------------------------------- */

function drawDashedLine(g, x1, y1, x2, y2, dash = 14, gap = 10) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;
  const ux = dx / len;
  const uy = dy / len;
  let pos = 0;
  while (pos < len) {
    const end = Math.min(len, pos + dash);
    g.moveTo(x1 + ux * pos, y1 + uy * pos);
    g.lineTo(x1 + ux * end, y1 + uy * end);
    pos += dash + gap;
  }
}

function drawDashedRect(g, x, y, w, h, dash = 12, gap = 8) {
  drawDashedLine(g, x, y, x + w, y, dash, gap);
  drawDashedLine(g, x + w, y, x + w, y + h, dash, gap);
  drawDashedLine(g, x + w, y + h, x, y + h, dash, gap);
  drawDashedLine(g, x, y + h, x, y, dash, gap);
}

function addCanvasPill(parent, x, y, text, {
  borderColor = 0xd8b97c, textColor = 0xf4efe2, fontSize = 12, scaleK = 1, alignY = -0.5
} = {}) {
  const label = String(text ?? "").trim();
  if (!label || !parent || parent.destroyed) return null;
  const px = Math.max(10, Math.round(fontSize * scaleK));
  const style = getTextStyle(px, textColor);
  const t = new PIXI.Text(label, style);
  t.resolution = Math.min(2, window.devicePixelRatio || 1);
  const padX = Math.round(7 * scaleK);
  const padY = Math.round(3 * scaleK);
  const bw = t.width + padX * 2;
  const bh = t.height + padY * 2;
  const box = new PIXI.Container();
  box.position.set(x - bw / 2, y + alignY * bh);
  const bg = new PIXI.Graphics();
  bg.lineStyle(1.4 * scaleK, borderColor, 0.9)
    .beginFill(0x14151a, 0.88)
    .drawRoundedRect(0, 0, bw, bh, 4 * scaleK)
    .endFill();
  t.position.set(padX, padY);
  box.addChild(bg, t);
  parent.addChild(box);
  return box;
}

function wallColor(w, ghost = false, ghostDir = "below") {
  const door = Number(w.door) || 0;
  if (door === (CONST.WALL_DOOR_TYPES?.SECRET ?? 2)) return ghost ? 0xd29ef2 : 0xb985df;
  if (door === (CONST.WALL_DOOR_TYPES?.DOOR ?? 1)) {
    const st = Number(w.ds) || 0;
    if (st === (CONST.WALL_DOOR_STATES?.LOCKED ?? 2)) return 0xe06d55;
    return 0xe6c36e;
  }
  if (ghost) return ghostDir === "above" ? 0xc688f2 : 0x5ec7d4;
  const EDGE_SENSE = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES ?? { LIMITED: 10, PROXIMITY: 30, DISTANCE: 40 };
  if (w.sight === EDGE_SENSE.PROXIMITY || w.sight === EDGE_SENSE.DISTANCE) return 0x73b9e8;
  if (w.sight === EDGE_SENSE.LIMITED) return 0x76b888;
  return 0xa3b7c9;
}

function resolveGhostLevelIds(scene, curLevelId) {
  if (!scene || STATE.ghostLevelId === "none") return [];
  const sorted = scene.levels?.sorted ?? [];
  if (sorted.length < 2) return [];
  if (STATE.ghostLevelId === "all") return sorted.filter(l => l.id !== curLevelId).map(l => l.id);
  const idx = sorted.findIndex(l => l.id === curLevelId);
  if (STATE.ghostLevelId === "below") return idx > 0 ? [sorted[idx - 1].id] : [];
  if (STATE.ghostLevelId === "above") return (idx >= 0 && idx < sorted.length - 1) ? [sorted[idx + 1].id] : [];
  if (STATE.ghostLevelId !== curLevelId && scene.levels.has(STATE.ghostLevelId)) return [STATE.ghostLevelId];
  return [];
}

function regionTint(region) {
  const types = new Set((region.behaviors ?? []).filter(b => !b.disabled).map(b => b.type));
  if (types.has("changeLevel")) return 0x5ec7d4;
  if (types.has("teleportToken")) return 0xb787f0;
  if (types.has("defineSurface")) return 0xd69a5c;
  if (types.has("applyActiveEffect")) return 0xe0856f;
  if (types.has("toggleBehavior")) return 0xe6c36e;
  if (types.has("suppressWeather")) return 0x7c9ec2;
  if (types.has("adjustDarknessLevel")) return 0x62739e;
  if (types.has("modifyMovementCost")) return 0x9cb36b;
  if (types.has("pauseGame")) return 0xe06d55;
  return 0xb7a0db;
}

function regionCaption(region, scene) {
  const types = new Set((region.behaviors ?? []).filter(b => !b.disabled).map(b => b.type));
  if (types.has("changeLevel")) {
    const names = [...(region.levels ?? [])].map(id => scene.levels.get(id)?.name).filter(Boolean);
    return names.length >= 2 ? `${region.name}: ${names.join(" ↔ ")}` : region.name;
  }
  if (types.has("teleportToken")) {
    const beh = region.behaviors.find(b => !b.disabled && b.type === "teleportToken");
    const first = [...(beh?.system?.destinations ?? [])][0];
    let destName = "";
    if (first) {
      try { destName = fromUuidSync(first, { relative: region })?.name ?? ""; } catch {}
    }
    return destName ? `${region.name} → ${destName}` : `${region.name} (портал)`;
  }
  if (types.has("applyActiveEffect")) return `${region.name} (эффект)`;
  if (types.has("toggleBehavior")) return `${region.name} (рычаг)`;
  if (types.has("modifyMovementCost")) return `${region.name} (рельеф)`;
  if (types.has("pauseGame")) return `${region.name} (засада)`;
  return null;
}

function drawRegionShape(g, sh, color, width) {
  const dashed = !!sh.hole;
  g.lineStyle(width, color, dashed ? 0.85 : 0.95);
  if (sh.type === "rectangle") {
    if (dashed) drawDashedRect(g, sh.x, sh.y, sh.width, sh.height, 10, 7);
    else g.drawRect(sh.x, sh.y, sh.width, sh.height);
    return;
  }
  if (sh.type === "circle") {
    g.drawCircle(sh.x, sh.y, sh.radius);
    return;
  }
  if (sh.type === "ellipse") {
    g.drawEllipse(sh.x, sh.y, sh.radiusX, sh.radiusY);
    return;
  }
  if (sh.type === "polygon" && Array.isArray(sh.points) && sh.points.length >= 6) {
    if (dashed) {
      const n = Math.floor(sh.points.length / 2);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        drawDashedLine(g, sh.points[i * 2], sh.points[i * 2 + 1], sh.points[j * 2], sh.points[j * 2 + 1], 10, 7);
      }
    } else {
      g.drawPolygon(sh.points);
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Подгонка фонов (Alignment Mode): точная математика fit + shiftObjects     */
/* -------------------------------------------------------------------------- */

/** Подогнать текстуру текущего этажа (`offsetX/Y`, `scaleX/Y`, `rotation`, `fit`, `anchor`, `flip`, `shiftObjects`, `reset`, `restore`). */
export async function nudgeLevelTexture(level, patch = {}) {
  if (!level || !game.user?.isGM) return false;
  const scene = level.parent;
  const cur = level._source?.textures ?? {};
  const oldOffX = Number(cur.offsetX) || 0;
  const oldOffY = Number(cur.offsetY) || 0;

  if (patch.reset) {
    await level.update({
      textures: { offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, rotation: 0, anchorX: 0.5, anchorY: 0.5, fit: "fill" }
    });
    return true;
  }
  if (patch.restore && typeof patch.restore === "object") {
    await level.update({ textures: foundry.utils.deepClone(patch.restore) });
    return true;
  }

  const next = {};
  if ("dx" in patch) next.offsetX = Math.round(oldOffX + Number(patch.dx));
  if ("dy" in patch) next.offsetY = Math.round(oldOffY + Number(patch.dy));
  if ("offsetX" in patch) next.offsetX = Math.round(Number(patch.offsetX) || 0);
  if ("offsetY" in patch) next.offsetY = Math.round(Number(patch.offsetY) || 0);
  if ("dScale" in patch) {
    const sx = Number(cur.scaleX) || 1;
    const sy = Number(cur.scaleY) || 1;
    const signX = sx < 0 ? -1 : 1;
    const signY = sy < 0 ? -1 : 1;
    const nsX = Math.max(0.1, Math.min(4, Math.round((Math.abs(sx) + Number(patch.dScale)) * 100) / 100)) * signX;
    const nsY = Math.max(0.1, Math.min(4, Math.round((Math.abs(sy) + Number(patch.dScale)) * 100) / 100)) * signY;
    next.scaleX = nsX;
    next.scaleY = nsY;
  }
  if ("scaleX" in patch) {
    const v = Number(patch.scaleX);
    if (Number.isFinite(v) && Math.abs(v) >= 0.05 && Math.abs(v) <= 5) next.scaleX = v;
  }
  if ("scaleY" in patch) {
    const v = Number(patch.scaleY);
    if (Number.isFinite(v) && Math.abs(v) >= 0.05 && Math.abs(v) <= 5) next.scaleY = v;
  }
  if (patch.flipX) next.scaleX = -(Number(cur.scaleX) || 1);
  if (patch.flipY) next.scaleY = -(Number(cur.scaleY) || 1);
  if ("dRot" in patch) next.rotation = ((Number(cur.rotation) || 0) + Number(patch.dRot) + 360) % 360;
  if ("rotation" in patch) next.rotation = ((Number(patch.rotation) || 0) + 360) % 360;
  if ("fit" in patch && ["fill", "contain", "cover", "width", "height"].includes(patch.fit)) next.fit = patch.fit;
  if ("anchorX" in patch) next.anchorX = Math.max(0, Math.min(1, Number(patch.anchorX)));
  if ("anchorY" in patch) next.anchorY = Math.max(0, Math.min(1, Number(patch.anchorY)));
  if (!Object.keys(next).length) return false;

  await level.update({ textures: next });

  // Опционально сдвигаем все одноэтажные объекты на ту же (ΔX, ΔY), что и фон
  const deltaX = ("offsetX" in next) ? (next.offsetX - oldOffX) : 0;
  const deltaY = ("offsetY" in next) ? (next.offsetY - oldOffY) : 0;
  if (patch.shiftObjects && scene && (deltaX || deltaY)) {
    await shiftLevelObjectsXY(scene, level.id, deltaX, deltaY);
  }
  return true;
}

/** Сдвинуть по (dx, dy) все документы, привязанные исключительно к `levelId`. */
export async function shiftLevelObjectsXY(scene, levelId, dx, dy) {
  if (!scene || !levelId || (!dx && !dy) || !game.user?.isGM) return 0;
  const tasks = [];
  let total = 0;

  const tokUpd = [...(scene.tokens ?? [])]
    .filter(t => tokenLevelId(t) === levelId)
    .map(t => ({ _id: t.id, x: Math.round((t._source?.x ?? t.x) + dx), y: Math.round((t._source?.y ?? t.y) + dy) }));
  if (tokUpd.length) { total += tokUpd.length; tasks.push(scene.updateEmbeddedDocuments("Token", tokUpd, { animate: false })); }

  const wallUpd = [...(scene.walls ?? [])]
    .filter(w => w.levels?.size === 1 && w.levels.has(levelId) && Array.isArray(w.c))
    .map(w => ({ _id: w.id, c: [Math.round(w.c[0] + dx), Math.round(w.c[1] + dy), Math.round(w.c[2] + dx), Math.round(w.c[3] + dy)] }));
  if (wallUpd.length) { total += wallUpd.length; tasks.push(scene.updateEmbeddedDocuments("Wall", wallUpd)); }

  for (const meta of SCENE_LAYERS) {
    if (meta.singleLevel || meta.docName === "Wall" || meta.docName === "Region") continue;
    const upd = [...(scene[meta.collection] ?? [])]
      .filter(d => d.levels?.size === 1 && d.levels.has(levelId) && Number.isFinite(d.x) && Number.isFinite(d.y))
      .map(d => ({ _id: d.id, x: Math.round(d.x + dx), y: Math.round(d.y + dy) }));
    if (upd.length) { total += upd.length; tasks.push(scene.updateEmbeddedDocuments(meta.docName, upd)); }
  }

  const regUpd = [];
  for (const r of scene.regions ?? []) {
    if (r.levels?.size !== 1 || !r.levels.has(levelId)) continue;
    if (r.flags?.[SYSTEM_ID]?.weatherShelter || r.flags?.[SYSTEM_ID]?.levelDarkness) continue;
    const shapes = foundry.utils.deepClone(r._source?.shapes ?? []);
    for (const sh of shapes) {
      if (Number.isFinite(sh.x)) sh.x = Math.round(sh.x + dx);
      if (Number.isFinite(sh.y)) sh.y = Math.round(sh.y + dy);
      if (Array.isArray(sh.points)) {
        for (let i = 0; i < sh.points.length; i += 2) {
          sh.points[i] = Math.round(sh.points[i] + dx);
          sh.points[i + 1] = Math.round(sh.points[i + 1] + dy);
        }
      }
    }
    regUpd.push({ _id: r.id, shapes });
  }
  if (regUpd.length) { total += regUpd.length; tasks.push(scene.updateEmbeddedDocuments("Region", regUpd)); }

  if (tasks.length) await Promise.all(tasks);
  return total;
}

/** Точный расчёт размера текстуры с учётом `fit` (соответствует PrimaryCanvasGroup.#drawLevelTexture в Foundry v14). */
function fitTextureDims(texW, texH, rectW, rectH, fit = "fill") {
  const tw = Math.max(1, Number(texW) || rectW);
  const th = Math.max(1, Number(texH) || rectH);
  if (fit === "width") return { w: rectW, h: rectW * (th / tw) };
  if (fit === "height") return { w: rectH * (tw / th), h: rectH };
  if (fit === "contain") {
    const k = Math.min(rectW / tw, rectH / th);
    return { w: tw * k, h: th * k };
  }
  if (fit === "cover") {
    const k = Math.max(rectW / tw, rectH / th);
    return { w: tw * k, h: th * k };
  }
  return { w: rectW, h: rectH };
}

function positionGhostBgSprite(sp, scene, ghostLvl) {
  const rect = canvas.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width || 2000, height: scene.height || 2000 };
  const t = ghostLvl.textures ?? {};
  const fit = t.fit || "fill";
  const fitted = fitTextureDims(sp.texture?.width, sp.texture?.height, rect.width, rect.height, fit);
  const sx = Number(t.scaleX) || 1;
  const sy = Number(t.scaleY) || 1;
  sp.anchor.set(Number(t.anchorX ?? 0.5), Number(t.anchorY ?? 0.5));
  const baseW = Math.max(1, sp.texture?.width || fitted.w);
  const baseH = Math.max(1, sp.texture?.height || fitted.h);
  sp.scale.set((fitted.w / baseW) * sx, (fitted.h / baseH) * sy);
  // В ядре v14 позиция всегда от центра sceneRect + offsetX/Y
  sp.position.set(
    rect.x + rect.width / 2 + (Number(t.offsetX) || 0),
    rect.y + rect.height / 2 + (Number(t.offsetY) || 0)
  );
  sp.angle = Number(t.rotation) || 0;
  sp.blendMode = STATE.ghostBgBlend === "difference" ? PIXI.BLEND_MODES.DIFFERENCE : PIXI.BLEND_MODES.NORMAL;
  sp.tint = STATE.ghostBgBlend === "difference" ? 0xffffff : 0x8be2ef;
}

async function syncGhostBackground(scene, ghostIds) {
  if (!ghostBgLayer || ghostBgLayer.destroyed) return;
  ghostBgLayer.alpha = STATE.ghostBgOpacity;
  const primaryGhost = STATE.ghostBg && ghostIds.length ? scene.levels.get(ghostIds[0]) : null;
  const src = primaryGhost?.background?.src;
  if (!src) {
    bgLoadGen++;
    cachedBgKey = "";
    cachedBgSprite = null;
    ghostBgLayer.removeChildren().forEach(ch => ch.destroy?.({ children: true }));
    return;
  }
  const key = `${primaryGhost.id}|${src}`;
  if (cachedBgSprite && !cachedBgSprite.destroyed && cachedBgKey === key) {
    positionGhostBgSprite(cachedBgSprite, scene, primaryGhost);
    return;
  }
  const gen = ++bgLoadGen;
  try {
    const loader = foundry.canvas?.loadTexture ?? globalThis.loadTexture;
    if (typeof loader !== "function") return;
    const tex = await loader(src);
    if (!tex || gen !== bgLoadGen || !ghostBgLayer || ghostBgLayer.destroyed) return;
    ghostBgLayer.removeChildren().forEach(ch => ch.destroy?.({ children: true }));
    const sp = new PIXI.Sprite(tex);
    sp.name = "vedmak-ghost-bg";
    positionGhostBgSprite(sp, scene, primaryGhost);
    ghostBgLayer.addChild(sp);
    cachedBgSprite = sp;
    cachedBgKey = key;
  } catch (err) {
    console.warn("vedmak | ghost background load failed", err);
  }
}

/* -------------------------------------------------------------------------- */
/*  Перерисовка 4-слойного PIXI-оверлея «Калька 2.0»                           */
/* -------------------------------------------------------------------------- */

function ensureContainers() {
  if (container && !container.destroyed && container.parent === canvas.interface) return true;
  destroyOnion();
  container = new PIXI.Container();
  container.name = "vedmak-scene-onion";
  container.zIndex = 880;
  container.eventMode = "none";
  container.interactiveChildren = false;

  ghostBgLayer = new PIXI.Container();
  ghostBgLayer.name = "vedmak-onion-bg";

  vectorRoot = new PIXI.Container();
  vectorRoot.name = "vedmak-onion-vectors";
  ghostVectorsLayer = new PIXI.Container();
  activeVectorsLayer = new PIXI.Container();
  ghostLabelsLayer = new PIXI.Container();
  activeLabelsLayer = new PIXI.Container();
  vectorRoot.addChild(ghostVectorsLayer, activeVectorsLayer, ghostLabelsLayer, activeLabelsLayer);

  container.addChild(ghostBgLayer, vectorRoot);
  canvas.interface.addChild(container);
  if (canvas.interface.sortableChildren) canvas.interface.sortChildren();
  return true;
}

export function redrawOnion({ bg = true, ghost = true, active = true } = {}) {
  hydrateState();
  if (!STATE.enabled || !game.user?.isGM || !canvas?.ready || !canvas.scene || !canvas.interface) {
    destroyOnion();
    return false;
  }

  const scene = canvas.scene;
  const curLvlId = canvas.level?.id ?? scene.initialLevel?.id ?? null;
  const curLvl = curLvlId ? scene.levels?.get(curLvlId) : null;
  const curBase = curLvl ? levelBaseElevation(scene, curLvl) : 0;
  const activeCtrl = ui.controls?.control?.name ?? "";
  const scaleK = Math.max(0.75, canvas.dimensions?.uiScale ?? 1);
  const gridPx = Number(scene.grid?.size) || 100;
  const gridDist = Number(scene.grid?.distance) || 2;
  const pxPerUnit = gridPx / gridDist;
  const units = scene.grid?.units || "м";

  ensureContainers();
  ghostBgLayer.alpha = STATE.ghostBgOpacity;
  vectorRoot.alpha = STATE.opacity;

  const ghostIds = resolveGhostLevelIds(scene, curLvlId);
  const ghostSet = new Set(ghostIds);
  const ghostDirOf = gid => {
    const l = scene.levels?.get(gid);
    return (l && levelBaseElevation(scene, l) > curBase) ? "above" : "below";
  };

  if (bg) syncGhostBackground(scene, ghostIds);

  let ghostPillsBudget = 30;
  const tryGhostPill = (x, y, text, opts) => {
    if (!STATE.layers.labels || ghostPillsBudget <= 0) return;
    ghostPillsBudget--;
    addCanvasPill(ghostLabelsLayer, x, y, text, opts);
  };
  let activePillsBudget = 60;
  const tryPill = (x, y, text, opts) => {
    if (!STATE.layers.labels || activePillsBudget <= 0) return;
    activePillsBudget--;
    addCanvasPill(activeLabelsLayer, x, y, text, opts);
  };

  // 1. Призрачные стены и токены соседних этажей (разный цвет для этажей выше и ниже!)
  if (ghost) {
    ghostVectorsLayer.removeChildren().forEach(ch => ch.destroy?.({ children: true }));
    ghostLabelsLayer.removeChildren().forEach(ch => ch.destroy?.({ children: true }));
    const g = new PIXI.Graphics();
    ghostVectorsLayer.addChild(g);

    if (ghostIds.length) {
      const ghostWalls = [];
      for (const w of scene.walls ?? []) {
        if (!Array.isArray(w.c) || w.c.length < 4) continue;
        const gid = ghostIds.find(id => docLocatedInLevel(w, id));
        if (gid) ghostWalls.push({ w, dir: ghostDirOf(gid) });
      }
      // На >400 призрачных стен упрощаем пунктир, чтобы сохранить 60 FPS
      const simplify = ghostWalls.length > 400;
      for (const { w, dir } of ghostWalls) {
        const col = wallColor(w, true, dir);
        g.lineStyle(simplify ? 2.4 * scaleK : 3.2 * scaleK, col, simplify ? 0.62 : 0.92);
        if (simplify) {
          g.moveTo(w.c[0], w.c[1]);
          g.lineTo(w.c[2], w.c[3]);
        } else {
          drawDashedLine(g, w.c[0], w.c[1], w.c[2], w.c[3], 16 * scaleK, 10 * scaleK);
        }
      }
    }

    if (STATE.layers.tokens && ghostSet.size) {
      for (const t of scene.tokens ?? []) {
        const tlid = tokenLevelId(t);
        if (!tlid || !ghostSet.has(tlid)) continue;
        const w = (Number(t.width) || 1) * gridPx;
        const h = (Number(t.height) || 1) * gridPx;
        const sx = Number(t._source?.x ?? t.x) || 0;
        const sy = Number(t._source?.y ?? t.y) || 0;
        const cx = sx + w / 2;
        const cy = sy + h / 2;
        const r = Math.min(w, h) * 0.44;
        const dir = ghostDirOf(tlid);
        const tint = (t.actor?.hasPlayerOwner || t.actor?.type === "character")
          ? 0x67d9a8
          : (dir === "above" ? 0xc688f2 : 0x5ec7d4);
        g.lineStyle(2.6 * scaleK, tint, 0.95).beginFill(tint, 0.16).drawCircle(cx, cy, r).endFill();
        drawDashedRect(g, sx + 4, sy + 4, Math.max(8, w - 8), Math.max(8, h - 8), 10 * scaleK, 7 * scaleK);
        if (STATE.layers.labels) {
          const lvlName = scene.levels.get(tlid)?.name ?? "";
          const elev = tokenElevation(t);
          tryGhostPill(sx + w / 2, sy - 6 * scaleK, `${t.name} · ${lvlName} (${elev} ${units})`, {
            borderColor: tint, fontSize: 11, scaleK, alignY: -1
          });
        }
      }
    }
  }

  // 2. Неактивные слои текущего этажа
  if (active) {
    activeVectorsLayer.removeChildren().forEach(ch => ch.destroy?.({ children: true }));
    activeLabelsLayer.removeChildren().forEach(ch => ch.destroy?.({ children: true }));
    const g = new PIXI.Graphics();
    activeVectorsLayer.addChild(g);

    const EDGE_DIR = CONST.EDGE_DIRECTIONS ?? CONST.WALL_DIRECTIONS ?? { LEFT: 1, RIGHT: 2 };

    if (STATE.layers.walls && activeCtrl !== "walls") {
      for (const w of scene.walls ?? []) {
        if (curLvlId && !docLocatedInLevel(w, curLvlId)) continue;
        if (!Array.isArray(w.c) || w.c.length < 4) continue;
        const col = wallColor(w, false);
        g.lineStyle(2.6 * scaleK, col, 0.85);
        g.moveTo(w.c[0], w.c[1]);
        g.lineTo(w.c[2], w.c[3]);
        const mx = (w.c[0] + w.c[2]) / 2;
        const my = (w.c[1] + w.c[3]) / 2;
        // Стрелка направления для односторонней стены (dir: LEFT / RIGHT)
        if (w.dir === EDGE_DIR.LEFT || w.dir === EDGE_DIR.RIGHT) {
          const dx = w.c[2] - w.c[0], dy = w.c[3] - w.c[1];
          const len = Math.hypot(dx, dy) || 1;
          const sign = w.dir === EDGE_DIR.LEFT ? -1 : 1;
          const nx = (-dy / len) * sign * 10 * scaleK;
          const ny = (dx / len) * sign * 10 * scaleK;
          g.lineStyle(2 * scaleK, 0xf0d68f, 0.9);
          g.moveTo(mx, my);
          g.lineTo(mx + nx, my + ny);
        }
        if (w.door) {
          g.lineStyle(0).beginFill(col, 0.92).drawCircle(mx, my, 5.5 * scaleK).endFill();
          if (Number(w.ds) === (CONST.WALL_DOOR_STATES?.LOCKED ?? 2)) {
            tryPill(mx, my - 10 * scaleK, "Заперто", { borderColor: 0xe06d55, fontSize: 10, scaleK, alignY: -1 });
          }
        }
      }
    }

    if (STATE.layers.lights && activeCtrl !== "lighting") {
      for (const l of scene.lights ?? []) {
        if (curLvlId && !docLocatedInLevel(l, curLvlId)) continue;
        const dim = Math.max(0, Number(l.config?.dim) || 0) * pxPerUnit;
        const bright = Math.max(0, Number(l.config?.bright) || 0) * pxPerUnit;
        const a = l.hidden ? 0.35 : 0.85;
        const col = l.config?.negative ? 0x9b72cf : 0xf2c96b;
        if (dim > 0) {
          g.lineStyle(1.6 * scaleK, col, a * 0.65);
          g.drawCircle(l.x, l.y, dim);
        }
        if (bright > 0) {
          g.lineStyle(2 * scaleK, l.config?.negative ? 0xc29ef2 : 0xffe49e, a);
          g.drawCircle(l.x, l.y, bright);
        }
        g.lineStyle(0).beginFill(l.hidden ? 0x777777 : (l.config?.negative ? 0x9b72cf : 0xffe49e), 0.95).drawCircle(l.x, l.y, 6 * scaleK).endFill();
      }
    }

    if (STATE.layers.sounds && activeCtrl !== "sounds") {
      for (const s of scene.sounds ?? []) {
        if (curLvlId && !docLocatedInLevel(s, curLvlId)) continue;
        const r = Math.max(0, Number(s.radius) || 0) * pxPerUnit;
        if (r > 0) {
          g.lineStyle(1.8 * scaleK, 0x63c7a0, s.hidden ? 0.25 : 0.65);
          g.drawCircle(s.x, s.y, r);
        }
        g.lineStyle(0).beginFill(s.hidden ? 0x777777 : 0x63c7a0, 0.95).drawCircle(s.x, s.y, 6 * scaleK).endFill();
      }
    }

    if (STATE.layers.regions && activeCtrl !== "regions") {
      for (const r of scene.regions ?? []) {
        const vf = r.flags?.[SYSTEM_ID];
        // Не захламляем чертёж полноразмерными служебными рамками погоды/тьмы и временными боевыми зонами
        if (vf?.zone || vf?.weatherShelter || vf?.levelDarkness) continue;
        if (curLvlId && !docLocatedInLevel(r, curLvlId)) continue;
        const col = regionTint(r);
        for (const sh of r.shapes ?? []) drawRegionShape(g, sh, col, 2.4 * scaleK);
        const cap = regionCaption(r, scene);
        const pt = cap ? documentCenterXY(r) : null;
        if (cap && pt) tryPill(pt.x, pt.y, cap, { borderColor: col, fontSize: 11, scaleK, alignY: -0.5 });
      }
    }

    if (STATE.layers.hiddenTiles && activeCtrl !== "tiles") {
      for (const t of scene.tiles ?? []) {
        if (!t.hidden) continue;
        if (curLvlId && !docLocatedInLevel(t, curLvlId)) continue;
        g.lineStyle(2.4 * scaleK, 0xe0856f, 0.9);
        drawDashedRect(g, t.x, t.y, t.width, t.height, 14 * scaleK, 8 * scaleK);
      }
    }

    if (STATE.layers.notes && activeCtrl !== "notes") {
      for (const n of scene.notes ?? []) {
        if (curLvlId && !docLocatedInLevel(n, curLvlId)) continue;
        g.lineStyle(2.4 * scaleK, 0xf1ece0, 0.9).beginFill(0x25262b, 0.85)
          .drawCircle(n.x, n.y, 9 * scaleK).endFill();
        if (n.text) tryPill(n.x, n.y - 14 * scaleK, n.text, { borderColor: 0xf1ece0, fontSize: 10.5, scaleK, alignY: -1 });
      }
    }
  }

  return true;
}

/* -------------------------------------------------------------------------- */
/*  3D-линейка прострела (Line of Sight 3D) поверх canvas.interface            */
/* -------------------------------------------------------------------------- */

function destroyLosContainer() {
  if (losContainer) {
    try {
      losContainer.parent?.removeChild(losContainer);
      losContainer.destroy({ children: true });
    } catch { /* ignore */ }
    losContainer = null;
  }
}

export function clearLos3D() {
  losActive = false;
  destroyLosContainer();
  syncOnionControlButton();
  Hooks.callAll("vedmakLosUpdated", null);
  return false;
}

function resolveLosPair() {
  const controlled = canvas?.tokens?.controlled ?? [];
  const targets = [...(game.user?.targets ?? [])];
  if (controlled.length >= 1 && targets.length >= 1 && controlled[0].id !== targets[0].id) {
    return [controlled[0].document, targets[0].document];
  }
  if (controlled.length >= 2) return [controlled[0].document, controlled[1].document];
  if (game.user?.isGM) {
    const turnTok = game.combat?.combatant?.token;
    if (turnTok && targets.length >= 1 && turnTok.id !== targets[0].id) {
      return [turnTok, targets[0].document];
    }
  }
  return null;
}

export function drawLos3D(fromDoc = null, toDoc = null) {
  if (!canvas?.ready || !canvas.scene || !canvas.interface) {
    destroyLosContainer();
    return null;
  }
  const pair = (fromDoc && toDoc) ? [fromDoc, toDoc] : resolveLosPair();
  if (!pair) {
    destroyLosContainer();
    return null;
  }
  // Для игрока — безопасный read-only замер: только от своего токена к видимому токену (без спойлера скрытых токенов/стен)
  if (!game.user?.isGM) {
    const [a, b] = pair;
    if (!a?.isOwner || b?.hidden || b?.object?.visible === false) {
      destroyLosContainer();
      return null;
    }
  }
  const info = analyzeLineOfSight3D(pair[0], pair[1]);
  if (!info) {
    destroyLosContainer();
    return null;
  }

  bindHooks();
  losActive = true;
  const scaleK = Math.max(0.8, canvas.dimensions?.uiScale ?? 1);
  const units = canvas.scene.grid?.units || "м";
  const color = info.status === "clear" ? 0x63c7a0 : info.status === "cover" ? 0xe6c36e : 0xd9534f;

  if (!losContainer || losContainer.destroyed || losContainer.parent !== canvas.interface) {
    destroyLosContainer();
    losContainer = new PIXI.Container();
    losContainer.name = "vedmak-los-3d";
    losContainer.zIndex = 890;
    losContainer.eventMode = "none";
    losContainer.interactiveChildren = false;
    canvas.interface.addChild(losContainer);
    if (canvas.interface.sortableChildren) canvas.interface.sortChildren();
  } else {
    losContainer.removeChildren().forEach(ch => ch.destroy?.({ children: true }));
  }

  const g = new PIXI.Graphics();
  losContainer.addChild(g);
  g.lineStyle(4 * scaleK, color, 0.92);
  if (info.status === "blocked") {
    drawDashedLine(g, info.from.x, info.from.y, info.to.x, info.to.y, 16 * scaleK, 10 * scaleK);
  } else {
    g.moveTo(info.from.x, info.from.y);
    g.lineTo(info.to.x, info.to.y);
  }
  g.lineStyle(2 * scaleK, 0xffffff, 0.9).beginFill(color, 0.95)
    .drawCircle(info.from.x, info.from.y, 7 * scaleK)
    .drawCircle(info.to.x, info.to.y, 7 * scaleK)
    .endFill();

  // Точки пересечения луча с перекрытиями и стенами (игроку не подсвечиваем скрытые/секретные точки)
  if (game.user?.isGM) {
    for (const hp of info.hitPoints ?? []) {
      const r = 7 * scaleK;
      const col = hp.kind === "cover" ? 0xe6c36e : 0xd9534f;
      g.lineStyle(2.4 * scaleK, col, 0.95);
      if (hp.kind === "cover") {
        g.beginFill(0x14151a, 0.7).drawCircle(hp.x, hp.y, r).endFill();
      } else {
        g.moveTo(hp.x - r, hp.y - r); g.lineTo(hp.x + r, hp.y + r);
        g.moveTo(hp.x + r, hp.y - r); g.lineTo(hp.x - r, hp.y + r);
      }
    }
  }

  const mx = (info.from.x + info.to.x) / 2;
  const my = (info.from.y + info.to.y) / 2;
  const dzStr = Math.abs(info.deltaZ) >= 0.5
    ? ` · ${info.deltaZ > 0 ? "↑ +" : "↓ −"}${Math.abs(info.deltaZ)} ${units}`
    : "";
  const lvlStr = !info.sameLevel ? ` (${info.fromLevel} → ${info.toLevel})` : "";
  const summaryTxt = game.user?.isGM ? info.summary : (info.status === "clear" ? "Прямая видимость" : info.status === "cover" ? "Есть укрытие" : "Перекрыто");
  addCanvasPill(losContainer, mx, my - 10 * scaleK, `3D: ${info.distance3D} ${units}${dzStr}${lvlStr}\n${summaryTxt}`, {
    borderColor: color, textColor: 0xfbf7ec, fontSize: 12, scaleK, alignY: -0.5
  });
  syncOnionControlButton();
  return info;
}

export function toggleLos3D() {
  if (losActive) return clearLos3D();
  const info = drawLos3D();
  if (!info) {
    ui.notifications.info("Выделите свой токен и возьмите видимую цель, чтобы измерить дистанцию и укрытие.");
    return null;
  }
  Hooks.callAll("vedmakLosUpdated", info);
  return info;
}
