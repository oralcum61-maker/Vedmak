// Кисть расстановки (Stamp / Scatter) тайлов и составные Мини-префабы пропсов Ведьмака (Фаза 2).
// — Штамп/разброс декора: выбор одной или пула картинок, случайный масштаб/поворот/отражение, живой призрак под курсором.
// — Составные мини-префабы в 1 клик (Тайл + Свет + Стена-укрытие + Регион): Костёр, Жаровня, Повозка-укрытие, Капкан, Бочка с маслом.
// — Сохранение выделенных объектов на холсте в собственный мини-префаб мира.

import { SYSTEM_ID } from "../util.mjs";
import { levelBaseElevation } from "../core/levels.mjs";
import { beginCanvasMode, stopActiveCanvasMode, getActiveCanvasMode, clientToCanvasPoint } from "./scene-workshop-grid.mjs";
import { saveWorkshopPrefab, getWorkshopPresets } from "./scene-workshop-presets.mjs";
import { runWithSceneUndo } from "./scene-workshop-undo.mjs";

const EDGE_MOVE = () => CONST.EDGE_MOVEMENT_TYPES ?? CONST.WALL_MOVEMENT_TYPES ?? { NONE: 0, NORMAL: 20 };
const EDGE_SENSE = () => CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES ?? { NONE: 0, NORMAL: 20 };

/** Встроенные составные мини-префабы для мгновенной расстановки на баттлмапе. */
export const BUILTIN_MINI_PREFABS = Object.freeze([
  {
    id: "builtin_campfire",
    name: "Костёр на привале",
    hint: "Тайл + Свет 5/10 м (пламя)",
    icon: "fa-solid fa-fire-flame-curved",
    tiles: [{ src: "icons/svg/fire.svg", dx: -0.5, dy: -0.5, w: 1, h: 1, locked: true }],
    lights: [{
      dx: 0, dy: 0, dz: 0.5,
      config: { bright: 5, dim: 10, color: "#ff7f33", alpha: 0.55, attenuation: 0.45, shadows: 0.4, animation: { type: "flame", speed: 5, intensity: 5 } }
    }]
  },
  {
    id: "builtin_brazier",
    name: "Жаровня / Чаша огня",
    hint: "Тайл + Факельный свет 4/8 м",
    icon: "fa-solid fa-fire",
    tiles: [{ src: "icons/svg/sun.svg", dx: -0.4, dy: -0.4, w: 0.8, h: 0.8, locked: true }],
    lights: [{
      dx: 0, dy: 0, dz: 1.5,
      config: { bright: 4, dim: 8, color: "#ff9944", alpha: 0.5, attenuation: 0.5, shadows: 0.35, animation: { type: "torch", speed: 4, intensity: 4 } }
    }]
  },
  {
    id: "builtin_wagon",
    name: "Повозка / Баррикада",
    hint: "Тайл 2×1 + Стена-укрытие (ПБ 10)",
    icon: "fa-solid fa-shield-halved",
    tiles: [{ src: "icons/svg/chest.svg", dx: -1, dy: -0.5, w: 2, h: 1, locked: true }],
    walls: [{ dx1: -1, dy1: 0, dx2: 1, dy2: 0, move: 20, sight: 0, light: 0, sound: 0, cover: "wagon" }]
  },
  {
    id: "builtin_beartrap",
    name: "Скрытый капкан",
    hint: "Скрытый тайл + Триггер паузы",
    icon: "fa-solid fa-crosshairs",
    tiles: [{ src: "icons/svg/trap.svg", dx: -0.45, dy: -0.45, w: 0.9, h: 0.9, hidden: true, locked: true }],
    regions: [{
      name: "Капкан", color: "#e06d55", dx: -0.5, dy: -0.5, w: 1, h: 1,
      behaviors: [
        { name: "Пауза", type: "pauseGame", disabled: false, system: { once: true } },
        { name: "Щелчок", type: "displayScrollingText", disabled: false, system: { events: ["tokenAnimateIn"], text: "Щёлкнул скрытый капкан!", color: "#f0b3a5", visibility: 2, once: true } }
      ]
    }]
  },
  {
    id: "builtin_oilbarrel",
    name: "Бочка с маслом",
    hint: "Тайл 1×1 + Укрытие ПБ 10",
    icon: "fa-solid fa-flask",
    tiles: [{ src: "icons/svg/barrel.svg", dx: -0.4, dy: -0.4, w: 0.8, h: 0.8, locked: false }],
    walls: [{ dx1: -0.35, dy1: 0, dx2: 0.35, dy2: 0, move: 20, sight: 0, light: 0, sound: 0, cover: "crate" }]
  }
]);

/** Все мини-префабы: встроенные + сохранённые пользователем в мире. */
export function allMiniPrefabs() {
  return [...BUILTIN_MINI_PREFABS, ...getWorkshopPresets().prefabs];
}

/** Поставить составной мини-префаб на сцену в точку `(x, y)` на текущем этаже. */
export async function stampMiniPrefab(scene, prefab, x, y, { rotationDeg = 0 } = {}) {
  if (!scene || !prefab || !game.user?.isGM) return false;
  const gs = Number(scene.grid?.size) || 100;
  const curLvl = canvas?.level ?? scene.initialLevel;
  const baseElev = levelBaseElevation(scene, curLvl);
  const rad = (Number(rotationDeg) || 0) * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const rotPt = (dx, dy) => ({
    x: Math.round(x + (dx * cos - dy * sin) * gs),
    y: Math.round(y + (dx * sin + dy * cos) * gs)
  });

  const docNames = [];
  if (prefab.tiles?.length) docNames.push("Tile");
  if (prefab.lights?.length) docNames.push("AmbientLight");
  if (prefab.walls?.length) docNames.push("Wall");
  if (prefab.regions?.length) docNames.push("Region");
  if (!docNames.length) return false;

  await runWithSceneUndo(scene, `Префаб «${prefab.name}»`, docNames, async () => {
    if (prefab.tiles?.length) {
      const creates = prefab.tiles.map(t => {
        const cx = (Number(t.dx) || 0) + (Number(t.w) || 1) / 2;
        const cy = (Number(t.dy) || 0) + (Number(t.h) || 1) / 2;
        const p = rotPt(cx, cy);
        const w = Math.round((Number(t.w) || 1) * gs);
        const h = Math.round((Number(t.h) || 1) * gs);
        return {
          texture: { src: t.src || "icons/svg/chest.svg" },
          x: Math.round(p.x - w / 2),
          y: Math.round(p.y - h / 2),
          width: w,
          height: h,
          rotation: ((Number(t.rotation) || 0) + (Number(rotationDeg) || 0) + 360) % 360,
          hidden: !!t.hidden,
          locked: !!t.locked,
          elevation: baseElev + (Number(t.dz) || 0),
          levels: curLvl ? [curLvl.id] : []
        };
      });
      await scene.createEmbeddedDocuments("Tile", creates);
    }
    if (prefab.lights?.length) {
      const creates = prefab.lights.map(l => {
        const p = rotPt(Number(l.dx) || 0, Number(l.dy) || 0);
        const dz = l.dz === "" || l.dz == null ? NaN : Number(l.dz);
        return {
          name: prefab.name,
          x: p.x,
          y: p.y,
          elevation: baseElev + (Number.isFinite(dz) ? dz : 1),
          levels: curLvl ? [curLvl.id] : [],
          config: foundry.utils.deepClone(l.config ?? {})
        };
      });
      await scene.createEmbeddedDocuments("AmbientLight", creates);
    }
    if (prefab.walls?.length) {
      const creates = prefab.walls.map(w => {
        const p1 = rotPt(Number(w.dx1) || 0, Number(w.dy1) || 0);
        const p2 = rotPt(Number(w.dx2) || 0, Number(w.dy2) || 0);
        return {
          c: [p1.x, p1.y, p2.x, p2.y],
          levels: curLvl ? [curLvl.id] : [],
          move: w.move ?? EDGE_MOVE().NORMAL,
          sight: w.sight ?? EDGE_SENSE().NONE,
          light: w.light ?? EDGE_SENSE().NONE,
          sound: w.sound ?? EDGE_SENSE().NONE,
          ...(w.cover ? { flags: { [SYSTEM_ID]: { cover: w.cover } } } : {})
        };
      });
      await scene.createEmbeddedDocuments("Wall", creates);
    }
    if (prefab.regions?.length) {
      const creates = prefab.regions.map(r => {
        const cx = (Number(r.dx) || 0) + (Number(r.w) || 1) / 2;
        const cy = (Number(r.dy) || 0) + (Number(r.h) || 1) / 2;
        const p = rotPt(cx, cy);
        const w = Math.round((Number(r.w) || 1) * gs);
        const h = Math.round((Number(r.h) || 1) * gs);
        return {
          name: r.name || prefab.name,
          color: r.color || "#e06d55",
          levels: curLvl ? [curLvl.id] : [],
          elevation: curLvl ? { bottom: curLvl._source.elevation.bottom, top: curLvl._source.elevation.top } : { bottom: null, top: null },
          visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
          shapes: [{ type: "rectangle", x: Math.round(p.x - w / 2), y: Math.round(p.y - h / 2), width: w, height: h }],
          behaviors: foundry.utils.deepClone(r.behaviors ?? [])
        };
      });
      await scene.createEmbeddedDocuments("Region", creates);
    }
  });
  return true;
}

/** Интерактивная кисть штампа составного мини-префаба (Ctrl+колесо крутит, ЛКМ ставит, ПКМ/Esc выход). */
export function startPrefabStampBrush(prefabId) {
  const scene = canvas?.scene;
  if (!scene || !game.user?.isGM || !canvas?.ready) return false;
  const prefab = allMiniPrefabs().find(p => p.id === prefabId);
  if (!prefab) return false;

  const g = new PIXI.Graphics();
  g.name = "vedmak-prefab-brush";
  g.zIndex = 916;
  g.eventMode = "none";
  canvas.interface.addChild(g);
  if (canvas.interface.sortableChildren) canvas.interface.sortChildren();

  let rotDeg = 0;
  let lastPt = null;
  const gs = Number(scene.grid?.size) || 100;
  const view = canvas.app?.view;

  const drawCursor = () => {
    if (g.destroyed) return;
    g.clear();
    if (!lastPt) return;
    g.lineStyle(2.2, 0xf0d68f, 0.92).beginFill(0xc9a352, 0.14).drawCircle(lastPt.x, lastPt.y, gs * 0.5).endFill();
    const rad = rotDeg * Math.PI / 180;
    g.lineStyle(2.4, 0x67d9a8, 0.95);
    g.moveTo(lastPt.x, lastPt.y);
    g.lineTo(lastPt.x + Math.cos(rad) * gs * 0.7, lastPt.y + Math.sin(rad) * gs * 0.7);
  };

  const onMove = ev => {
    if (g.destroyed || ev.target !== view) return;
    lastPt = clientToCanvasPoint(ev);
    drawCursor();
  };
  const onWheel = ev => {
    if (g.destroyed || !ev.ctrlKey || ev.target !== view) return;
    ev.preventDefault();
    ev.stopPropagation();
    rotDeg = (rotDeg + (ev.deltaY < 0 ? 15 : -15) + 360) % 360;
    drawCursor();
  };
  const onDown = async ev => {
    if (g.destroyed || ev.target !== view) return;
    if (ev.button === 2) { ev.preventDefault(); stopActiveCanvasMode(); return; }
    if (ev.button !== 0 || !lastPt) return;
    ev.stopPropagation();
    await stampMiniPrefab(scene, prefab, lastPt.x, lastPt.y, { rotationDeg: rotDeg });
  };

  view?.addEventListener("pointermove", onMove, true);
  view?.addEventListener("pointerdown", onDown, true);
  view?.addEventListener("wheel", onWheel, { passive: false, capture: true });
  const studio = foundry.applications.instances.get("vedmak-scene-studio");
  studio?.minimize?.().catch(() => {});

  beginCanvasMode("prefabBrush", {
    title: `Префаб: ${prefab.name}`,
    hint: `${prefab.hint || ""} · ЛКМ — поставить · Ctrl+Колесо — поворот · ПКМ / Esc — выход`,
    onCleanup: ({ switching = false } = {}) => {
      view?.removeEventListener("pointermove", onMove, true);
      view?.removeEventListener("pointerdown", onDown, true);
      view?.removeEventListener("wheel", onWheel, true);
      try { if (!g.destroyed) { g.parent?.removeChild(g); g.destroy(); } } catch {}
      if (!switching) studio?.maximize?.().catch(() => {});
    }
  });
  return true;
}

let tileBrushInitSeq = 0;

/**
 * Интерактивная кисть расстановки (Stamp / Scatter) тайлов:
 * пул картинок, случайный масштаб (`scaleJitter`), поворот (`randomRot` / `rotStep`), отражение (`randomFlip`).
 */
export async function startTileStampBrush({
  srcs = [], widthCells = 1, heightCells = 1,
  scaleJitter = 0.15, randomRot = true, rotStep = 0, randomFlip = false,
  snap = false, hidden = false, locked = false
} = {}) {
  const scene = canvas?.scene;
  const list = (Array.isArray(srcs) ? srcs : [srcs]).map(s => String(s || "").trim()).filter(Boolean);
  if (!scene || !list.length || !game.user?.isGM || !canvas?.ready) {
    ui.notifications.warn("Укажите хотя бы одну картинку для кисти штампа.");
    return false;
  }

  const myInit = ++tileBrushInitSeq;
  const sceneId = scene.id;
  stopActiveCanvasMode({ switching: true });
  const gs = Number(scene.grid?.size) || 100;
  const baseW = Math.max(24, Math.round((Number(widthCells) || 1) * gs));
  const baseH = Math.max(24, Math.round((Number(heightCells) || 1) * gs));
  let curIdx = 0;
  let rotDeg = 0;
  let aborted = false;
  let loadSeq = 0;

  const container = new PIXI.Container();
  container.name = "vedmak-tile-stamp";
  container.zIndex = 916;
  container.eventMode = "none";
  canvas.interface.addChild(container);
  if (canvas.interface.sortableChildren) canvas.interface.sortChildren();

  let ghostSp = null;
  const loadPreview = async () => {
    const seq = ++loadSeq;
    try {
      const loader = foundry.canvas?.loadTexture ?? globalThis.loadTexture;
      const tex = await loader?.(list[curIdx % list.length]);
      if (aborted || seq !== loadSeq || !tex || container.destroyed || !canvas?.ready || canvas.scene?.id !== sceneId) return;
      container.removeChildren().forEach(c => c.destroy?.());
      ghostSp = new PIXI.Sprite(tex);
      ghostSp.anchor.set(0.5, 0.5);
      ghostSp.width = baseW;
      ghostSp.height = baseH;
      ghostSp.alpha = 0.65;
      ghostSp.angle = rotDeg;
      container.addChild(ghostSp);
    } catch { /* ignore */ }
  };

  const onInitTearDown = () => { aborted = true; loadSeq++; };
  const tearHookId = Hooks.on("canvasTearDown", onInitTearDown);
  try {
    await loadPreview();
  } finally {
    Hooks.off("canvasTearDown", tearHookId);
  }
  if (aborted || myInit !== tileBrushInitSeq || getActiveCanvasMode() !== null || container.destroyed || !canvas?.ready || canvas.scene?.id !== sceneId) {
    try { if (!container.destroyed) { container.parent?.removeChild(container); container.destroy({ children: true }); } } catch {}
    return false;
  }

  const view = canvas.app?.view;
  const snapPt = pt => !snap ? pt : { x: Math.round(pt.x / gs) * gs + gs / 2, y: Math.round(pt.y / gs) * gs + gs / 2 };

  const onMove = ev => {
    if (aborted || ev.target !== view || !ghostSp || ghostSp.destroyed) return;
    const pt = clientToCanvasPoint(ev);
    if (!pt) return;
    const p = snapPt(pt);
    ghostSp.position.set(p.x, p.y);
  };
  const onWheel = ev => {
    if (aborted || !ev.ctrlKey || ev.target !== view) return;
    ev.preventDefault();
    ev.stopPropagation();
    rotDeg = (rotDeg + (ev.deltaY < 0 ? 15 : -15) + 360) % 360;
    if (ghostSp && !ghostSp.destroyed) ghostSp.angle = rotDeg;
  };
  const onDown = async ev => {
    if (aborted || container.destroyed || ev.target !== view) return;
    if (ev.button === 2) { ev.preventDefault(); stopActiveCanvasMode(); return; }
    if (ev.button !== 0) return;
    const raw = clientToCanvasPoint(ev);
    if (!raw) return;
    ev.stopPropagation();
    const p = snapPt(raw);
    const src = list[curIdx % list.length];
    const jitter = Math.max(0, Math.min(0.5, Number(scaleJitter) || 0));
    const k = jitter ? (1 + (Math.random() * 2 - 1) * jitter) : 1;
    const w = Math.max(20, Math.round(baseW * k));
    const h = Math.max(20, Math.round(baseH * k));
    let rot = rotDeg;
    if (randomRot) {
      rot = rotStep > 0 ? Math.floor(Math.random() * (360 / rotStep)) * rotStep : Math.floor(Math.random() * 360);
    }
    const flipX = randomFlip && Math.random() < 0.5 ? -1 : 1;
    const curLvl = canvas.level ?? scene.initialLevel;
    await runWithSceneUndo(scene, "Штамп тайла", ["Tile"], async () => {
      await scene.createEmbeddedDocuments("Tile", [{
        texture: { src, scaleX: flipX, scaleY: 1 },
        x: Math.round(p.x - w / 2),
        y: Math.round(p.y - h / 2),
        width: w,
        height: h,
        rotation: rot,
        hidden: !!hidden,
        locked: !!locked,
        elevation: levelBaseElevation(scene, curLvl),
        levels: curLvl ? [curLvl.id] : []
      }]);
    });
    if (aborted || container.destroyed || !canvas?.ready || canvas.scene?.id !== sceneId) return;
    if (list.length > 1) {
      curIdx = (curIdx + 1) % list.length;
      loadPreview();
    }
  };

  view?.addEventListener("pointermove", onMove, true);
  view?.addEventListener("pointerdown", onDown, true);
  view?.addEventListener("wheel", onWheel, { passive: false, capture: true });
  const studio = foundry.applications.instances.get("vedmak-scene-studio");
  studio?.minimize?.().catch(() => {});

  beginCanvasMode("tileBrush", {
    title: `Кисть декора (${list.length} изобр.)`,
    hint: "ЛКМ — поставить · Ctrl+Колесо — поворот · ПКМ / Esc — выход",
    onCleanup: ({ switching = false } = {}) => {
      aborted = true;
      loadSeq++;
      view?.removeEventListener("pointermove", onMove, true);
      view?.removeEventListener("pointerdown", onDown, true);
      view?.removeEventListener("wheel", onWheel, true);
      try { if (!container.destroyed) { container.parent?.removeChild(container); container.destroy({ children: true }); } } catch {}
      if (!switching) studio?.maximize?.().catch(() => {});
    }
  });
  return true;
}

/** Сохранить выделенные на холсте объекты (Tiles, Lights, Walls) как составной мини-префаб мира. */
export async function captureControlledAsPrefab(scene, name) {
  if (!scene || !game.user?.isGM || !canvas?.ready) return null;
  const cleanName = String(name || "").trim();
  if (!cleanName) return null;
  const gs = Number(scene.grid?.size) || 100;
  const tiles = (canvas.tiles?.controlled ?? []).map(p => p.document);
  const lights = (canvas.lighting?.controlled ?? []).map(p => p.document);
  const walls = (canvas.walls?.controlled ?? []).map(p => p.document);
  if (!tiles.length && !lights.length && !walls.length) {
    ui.notifications.warn("Выделите хотя бы 1 тайл, свет или стену на холсте, чтобы сохранить префаб.");
    return null;
  }
  const xs = [], ys = [];
  for (const t of tiles) { xs.push(t.x + t.width / 2); ys.push(t.y + t.height / 2); }
  for (const l of lights) { xs.push(l.x); ys.push(l.y); }
  for (const w of walls) { xs.push((w.c[0] + w.c[2]) / 2); ys.push((w.c[1] + w.c[3]) / 2); }
  const cx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const cy = ys.reduce((a, b) => a + b, 0) / ys.length;
  const baseE = levelBaseElevation(scene, canvas.level);

  const prefab = {
    name: cleanName,
    hint: [tiles.length && `Тайлы: ${tiles.length}`, lights.length && `Свет: ${lights.length}`, walls.length && `Стены: ${walls.length}`].filter(Boolean).join(" · "),
    icon: "fa-solid fa-cubes",
    tiles: tiles.map(t => ({
      src: t.texture?.src || "", dx: (t.x - cx) / gs, dy: (t.y - cy) / gs,
      w: t.width / gs, h: t.height / gs, rotation: t.rotation || 0,
      hidden: !!t.hidden, locked: !!t.locked, dz: (Number(t.elevation) || 0) - baseE
    })),
    lights: lights.map(l => ({
      dx: (l.x - cx) / gs, dy: (l.y - cy) / gs, dz: (Number(l.elevation) || 0) - baseE,
      config: foundry.utils.deepClone(l._source?.config ?? {})
    })),
    walls: walls.map(w => ({
      dx1: (w.c[0] - cx) / gs, dy1: (w.c[1] - cy) / gs,
      dx2: (w.c[2] - cx) / gs, dy2: (w.c[3] - cy) / gs,
      move: w.move, sight: w.sight, light: w.light, sound: w.sound,
      cover: w.getFlag?.(SYSTEM_ID, "cover") || ""
    }))
  };
  return saveWorkshopPrefab(prefab);
}
