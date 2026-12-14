// Мастерская сцен — модуль калибровки баттлмап, быстрого старта и интерактивной подгонки фонов (Фаза 2).
// — Автопарсер размера W×H клеток из имени файла (tavern_30x20.webp) и пересчёт сцены.
// — Интерактивный 2-точечный PIXI-калибратор сетки прямо на холсте (обведите 3×3 или 5×5 клеток).
// — Стандарт боевой сцены «Ведьмака» в 1 клик (2 м/кл, padding 0, tokenVision, туман, «Вход», переход v14).
// — Direct Drag Align (тащите фон этажа мышью/стрелками с живым превью) и 2-Point Pin Align (привязка по 2 ориентирам).

import { esc } from "../util.mjs";
import { nudgeLevelTexture, setOnionState, getOnionState } from "./scene-onion.mjs";
import { runWithSceneUndo } from "./scene-workshop-undo.mjs";

const ENTRY_RE = /^(вход|прибытие|нексус)/i;

/** Попытаться извлечь размер баттлмапы в клетках (например `30x20` или `24×18`) из пути или имени файла. */
export function parseGridFromFilename(src = "") {
  const base = String(src || "").split(/[\\/]/).pop() || "";
  const m = base.match(/(?:^|[^0-9])(\d{1,3})\s*[x×хX]\s*(\d{1,3})(?:[^0-9]|$)/);
  if (!m) return null;
  const cols = Number(m[1]);
  const rows = Number(m[2]);
  if (cols < 4 || rows < 4 || cols > 200 || rows > 200) return null;
  return { cols, rows };
}

/** Прочитать натуральные размеры (px) текстуры фона текущего этажа. */
export async function probeTextureSize(src) {
  if (!src) return null;
  try {
    const loader = foundry.canvas?.loadTexture ?? globalThis.loadTexture;
    const tex = typeof loader === "function" ? await loader(src) : null;
    const w = Number(tex?.width) || Number(tex?.baseTexture?.realWidth) || 0;
    const h = Number(tex?.height) || Number(tex?.baseTexture?.realHeight) || 0;
    if (w > 0 && h > 0) return { width: Math.round(w), height: Math.round(h) };
  } catch { /* ignore */ }
  return null;
}

/** Применить размеры баттлмапы по числу клеток `cols × rows` (с точным `grid.size` и нулевым сдвигом). */
export async function applyGridByCells(scene, { cols, rows, gridSize = null } = {}) {
  if (!scene || !game.user?.isGM) return null;
  const c = Math.max(4, Math.min(200, Math.round(Number(cols) || 20)));
  const r = Math.max(4, Math.min(200, Math.round(Number(rows) || 15)));
  const curLvl = canvas?.scene?.id === scene.id ? canvas.level : scene.initialLevel;
  const probed = await probeTextureSize(curLvl?.background?.src);
  const rawW = probed?.width || scene.width || 2000;
  const rawH = probed?.height || scene.height || 1500;
  const cellPx = Math.max(50, Math.min(400, Math.round(Number(gridSize) || ((rawW / c + rawH / r) / 2))));
  const width = Math.round(c * cellPx);
  const height = Math.round(r * cellPx);

  await runWithSceneUndo(scene, `Сетка ${c}×${r} (${cellPx} px)`, ["Scene"], async () => {
    await scene.update({
      width,
      height,
      "grid.size": cellPx,
      shiftX: 0,
      shiftY: 0
    });
  });
  return { cols: c, rows: r, gridSize: cellPx, width, height };
}

/**
 * Привести сцену к стандарту боевой карты «Ведьмак: НРИ» в 1 клик:
 * 2 м/клетка, выбранный padding, tokenVision, туман войны, переход v14, подгон размеров по фону и область «Вход».
 */
export async function applyWitcherBattlemapStandard(scene, {
  padding = 0,
  fogMode = 1,
  createEntry = true,
  transitionType = "fade",
  fitTexture = true
} = {}) {
  if (!scene || !game.user?.isGM) return false;
  const curLvl = canvas?.scene?.id === scene.id ? canvas.level : scene.initialLevel;
  const patch = {
    "grid.distance": 2,
    "grid.units": "м",
    padding: Math.max(0, Math.min(0.5, Number(padding) || 0)),
    tokenVision: true,
    "fog.mode": [0, 1, 2].includes(Number(fogMode)) ? Number(fogMode) : 1
  };
  if (transitionType && CONFIG.Canvas?.sceneTransitions?.[transitionType]) {
    patch["transition.type"] = transitionType;
  }
  if (fitTexture && curLvl?.background?.src) {
    const probed = await probeTextureSize(curLvl.background.src);
    if (probed) {
      patch.width = probed.width;
      patch.height = probed.height;
    }
  }
  await runWithSceneUndo(scene, "Стандарт боевой сцены Ведьмака", ["Scene", "Region"], async () => {
    await scene.update(patch);
    if (createEntry && !(scene.regions ?? []).some(r => ENTRY_RE.test(r.name || ""))) {
      const gs = Number(scene.grid?.size) || 100;
      const size = gs * 3;
      const rect = scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width || 2000, height: scene.height || 2000 };
      const lvl = scene.initialLevel ?? scene.levels?.sorted?.[0] ?? null;
      await scene.createEmbeddedDocuments("Region", [{
        name: "Вход",
        color: "#7f9a6c",
        levels: lvl ? [lvl.id] : [],
        elevation: lvl ? { bottom: lvl._source.elevation.bottom, top: lvl._source.elevation.top } : { bottom: null, top: null },
        visibility: CONST.REGION_VISIBILITY?.GAMEMASTER ?? 1,
        shapes: [{
          type: "rectangle",
          x: Math.round(rect.x + (rect.width - size) / 2),
          y: Math.round(rect.y + (rect.height - size) / 2),
          width: size,
          height: size
        }]
      }]);
    }
  });
  try {
    const thumb = await scene.createThumbnail({ level: curLvl?.id });
    if (thumb?.thumb) await scene.update({ thumb: thumb.thumb });
  } catch { /* ignore */ }
  return true;
}

/* -------------------------------------------------------------------------- */
/*  Общая плашка интерактивного режима на холсте (единая для всех инструментов) */
/* -------------------------------------------------------------------------- */

let activeCanvasMode = null;
let canvasTearDownBound = false;

/** Завершить любой активный интерактивный режим на холсте (калибратор, подгонка, кисть, рисование). */
export function stopActiveCanvasMode({ switching = false } = {}) {
  if (!activeCanvasMode) return;
  const fn = activeCanvasMode.cleanup;
  activeCanvasMode = null;
  try { fn?.({ switching }); } catch { /* ignore */ }
}

/** Имя активного режима на холсте (если есть). */
export function getActiveCanvasMode() {
  return activeCanvasMode?.kind ?? null;
}

/** Зарегистрировать и показать компактную верхнюю плашку активного холстового режима. */
export function beginCanvasMode(kind, { title, hint, controlsHtml = "", onCleanup = null, onMount = null }) {
  if (!canvasTearDownBound) {
    canvasTearDownBound = true;
    Hooks.on("canvasTearDown", () => stopActiveCanvasMode());
  }
  stopActiveCanvasMode({ switching: true });
  document.querySelector(".vd-canvas-bar")?.remove();

  const bar = document.createElement("div");
  bar.className = "vd-canvas-bar";
  bar.dataset.mode = kind;
  bar.innerHTML = `
    <span class="vd-cb-ico"><i class="fa-solid fa-compass-drafting"></i></span>
    <span class="vd-cb-txt"><b>${esc(title)}</b><small>${esc(hint)}</small></span>
    <span class="vd-cb-acts">${controlsHtml}<button type="button" class="vd-cb-btn vd-cb-exit" data-cb="exit">Готово (Esc)</button></span>
  `;
  document.body.append(bar);

  const onKey = ev => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      stopActiveCanvasMode();
    }
  };
  window.addEventListener("keydown", onKey, true);

  const cleanup = (opts = {}) => {
    window.removeEventListener("keydown", onKey, true);
    bar.remove();
    onCleanup?.(opts);
  };
  activeCanvasMode = { kind, bar, cleanup };
  bar.querySelector('[data-cb="exit"]')?.addEventListener("click", () => stopActiveCanvasMode());
  onMount?.(bar);
  return { bar, stop: stopActiveCanvasMode };
}

/** Перевести координаты указателя мыши в координаты холста Foundry v14. */
export function clientToCanvasPoint(ev) {
  if (!canvas?.ready || !canvas.stage) return null;
  if (typeof canvas.canvasCoordinatesFromClient === "function") {
    return canvas.canvasCoordinatesFromClient({ x: ev.clientX, y: ev.clientY });
  }
  const rect = canvas.app?.view?.getBoundingClientRect?.();
  if (!rect) return null;
  return canvas.stage.toLocal(new PIXI.Point(ev.clientX - rect.left, ev.clientY - rect.top));
}

/* -------------------------------------------------------------------------- */
/*  1. Интерактивный 2-точечный PIXI-калибратор сетки прямо на холсте          */
/* -------------------------------------------------------------------------- */

export function startInteractiveGridCalibrator(scene, { cellsX = 3, cellsY = 3, onApplied = null } = {}) {
  if (!scene || !game.user?.isGM || !canvas?.ready || canvas.scene?.id !== scene.id) return false;
  const cx = Math.max(1, Math.min(20, Math.round(Number(cellsX) || 3)));
  const cy = Math.max(1, Math.min(20, Math.round(Number(cellsY) || 3)));

  const g = new PIXI.Graphics();
  g.name = "vedmak-grid-calibrator";
  g.zIndex = 920;
  g.eventMode = "none";
  canvas.interface.addChild(g);
  if (canvas.interface.sortableChildren) canvas.interface.sortChildren();

  let startPt = null;
  let endPt = null;
  let dragging = false;
  let computed = null;
  let barRef = null;

  const drawOverlay = () => {
    if (g.destroyed) return;
    g.clear();
    if (!startPt || !endPt) return;
    const x0 = Math.min(startPt.x, endPt.x);
    const y0 = Math.min(startPt.y, endPt.y);
    const w = Math.abs(endPt.x - startPt.x);
    const h = Math.abs(endPt.y - startPt.y);
    if (w < 8 || h < 8) return;
    const k = Math.max(0.8, canvas.dimensions?.uiScale ?? 1);
    g.beginFill(0xc9a352, 0.12).lineStyle(2.4 * k, 0xf0d68f, 0.95).drawRect(x0, y0, w, h).endFill();
    // Внутренние линии клеток
    g.lineStyle(1.4 * k, 0x67d9a8, 0.88);
    for (let i = 1; i < cx; i++) {
      const lx = x0 + (w * i) / cx;
      g.moveTo(lx, y0); g.lineTo(lx, y0 + h);
    }
    for (let j = 1; j < cy; j++) {
      const ly = y0 + (h * j) / cy;
      g.moveTo(x0, ly); g.lineTo(x0 + w, ly);
    }
  };

  const view = canvas.app?.view;
  const onDown = ev => {
    if (g.destroyed || ev.button !== 0 || ev.target !== view) return;
    const pt = clientToCanvasPoint(ev);
    if (!pt) return;
    ev.stopPropagation();
    startPt = pt;
    endPt = pt;
    dragging = true;
    computed = null;
    drawOverlay();
  };
  const onMove = ev => {
    if (g.destroyed || !dragging) return;
    const pt = clientToCanvasPoint(ev);
    if (!pt) return;
    endPt = pt;
    drawOverlay();
  };
  const onUp = () => {
    if (g.destroyed || !dragging) return;
    dragging = false;
    if (!startPt || !endPt) return;
    const x0 = Math.min(startPt.x, endPt.x);
    const y0 = Math.min(startPt.y, endPt.y);
    const w = Math.abs(endPt.x - startPt.x);
    const h = Math.abs(endPt.y - startPt.y);
    if (w < 24 || h < 24) return;
    const pxPerCellX = w / cx;
    const pxPerCellY = h / cy;
    const avg = (pxPerCellX + pxPerCellY) / 2;
    const newGrid = Math.max(50, Math.min(400, Math.round(avg)));
    const scaleK = newGrid / avg;
    const rect = canvas.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width, height: scene.height };
    const nextW = Math.max(200, Math.round(scene.width * scaleK));
    const nextH = Math.max(200, Math.round(scene.height * scaleK));
    const relX = (x0 - rect.x) * scaleK;
    const relY = (y0 - rect.y) * scaleK;
    const shiftX = Math.round(((relX % newGrid) + newGrid) % newGrid);
    const shiftY = Math.round(((relY % newGrid) + newGrid) % newGrid);
    computed = { gridSize: newGrid, width: nextW, height: nextH, shiftX, shiftY, avg: Math.round(avg * 10) / 10 };
    const hintEl = barRef?.querySelector(".vd-cb-txt small");
    if (hintEl) {
      hintEl.textContent = `Шаг ≈ ${computed.avg} px → клетка ${newGrid} px, сдвиг (${shiftX}, ${shiftY}), сцена ${nextW}×${nextH}`;
    }
    const okBtn = barRef?.querySelector('[data-cb="apply"]');
    if (okBtn) okBtn.disabled = false;
  };

  view?.addEventListener("pointerdown", onDown, true);
  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);

  const studio = foundry.applications.instances.get("vedmak-scene-studio");
  studio?.minimize?.().catch(() => {});

  beginCanvasMode("gridCalibrate", {
    title: `Калибратор сетки (${cx}×${cy} кл.)`,
    hint: `Зажмите ЛКМ и обведите ровно ${cx}×${cy} нарисованных клеток на баттлмапе.`,
    controlsHtml: `<button type="button" class="vd-cb-btn primary" data-cb="apply" disabled>Применить сетку</button>`,
    onMount: bar => {
      barRef = bar;
      bar.querySelector('[data-cb="apply"]')?.addEventListener("click", async () => {
        if (!computed) return;
        const c = computed;
        stopActiveCanvasMode();
        await runWithSceneUndo(scene, `Калибровка сетки (${c.gridSize} px)`, ["Scene"], async () => {
          await scene.update({
            width: c.width,
            height: c.height,
            "grid.size": c.gridSize,
            shiftX: c.shiftX,
            shiftY: c.shiftY
          });
        });
        ui.notifications.info(`Сетка откалибрована: ${c.gridSize} px, сдвиг (${c.shiftX}, ${c.shiftY}).`);
        onApplied?.(c);
      });
    },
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

/* -------------------------------------------------------------------------- */
/*  2. Direct Drag Align: тащить фон текущего этажа мышью и стрелками          */
/* -------------------------------------------------------------------------- */

export function startDirectDragAlign(scene, level, { shiftObjects = false, onApplied = null } = {}) {
  if (!scene || !level || !game.user?.isGM || !canvas?.ready || canvas.scene?.id !== scene.id) return false;
  const origTex = foundry.utils.deepClone(level._source?.textures ?? {});
  const curOnion = getOnionState();
  if (!curOnion.enabled || !curOnion.ghostBg) setOnionState({ enabled: true, ghostBg: true });

  let curOffX = Number(origTex.offsetX) || 0;
  let curOffY = Number(origTex.offsetY) || 0;
  let curScaleX = Number(origTex.scaleX) || 1;
  let curScaleY = Number(origTex.scaleY) || 1;
  let dragging = false;
  let startCanvasPt = null;
  let dragStartOffX = curOffX;
  let dragStartOffY = curOffY;
  let shiftObjFlag = !!shiftObjects;
  let barRef = null;
  let dirty = false;

  const updateHint = () => {
    const sm = barRef?.querySelector(".vd-cb-txt small");
    if (sm) sm.textContent = `Сдвиг: (${Math.round(curOffX)}, ${Math.round(curOffY)}) px · Масштаб: ${Math.round(curScaleX * 100)}% · ЛКМ — двигать, Стрелки — 1px / Shift+Стрелки — полклетки, Alt+Колесо — масштаб`;
  };

  // Живой сдвиг меша фона без записи в БД на каждом пикселе
  const previewMesh = () => {
    const bg = canvas.primary?.background;
    const rect = canvas.dimensions?.sceneRect;
    if (bg && !bg.destroyed && rect) {
      bg.position.set(rect.x + rect.width / 2 + curOffX, rect.y + rect.height / 2 + curOffY);
    }
    updateHint();
  };

  const view = canvas.app?.view;
  const onDown = ev => {
    if (ev.button !== 0 || ev.target !== view) return;
    const pt = clientToCanvasPoint(ev);
    if (!pt) return;
    ev.stopPropagation();
    dragging = true;
    startCanvasPt = pt;
    dragStartOffX = curOffX;
    dragStartOffY = curOffY;
  };
  const onMove = ev => {
    if (!dragging || !startCanvasPt) return;
    const pt = clientToCanvasPoint(ev);
    if (!pt) return;
    curOffX = Math.round(dragStartOffX + (pt.x - startCanvasPt.x));
    curOffY = Math.round(dragStartOffY + (pt.y - startCanvasPt.y));
    dirty = true;
    previewMesh();
  };
  const onUp = () => { dragging = false; };
  const onKey = ev => {
    const step = ev.shiftKey ? Math.max(10, Math.round((Number(scene.grid?.size) || 100) / 2)) : 1;
    if (ev.key === "ArrowLeft") { curOffX -= step; dirty = true; ev.preventDefault(); previewMesh(); }
    else if (ev.key === "ArrowRight") { curOffX += step; dirty = true; ev.preventDefault(); previewMesh(); }
    else if (ev.key === "ArrowUp") { curOffY -= step; dirty = true; ev.preventDefault(); previewMesh(); }
    else if (ev.key === "ArrowDown") { curOffY += step; dirty = true; ev.preventDefault(); previewMesh(); }
  };
  const onWheel = ev => {
    if (!ev.altKey || ev.target !== view) return;
    ev.preventDefault();
    ev.stopPropagation();
    const d = ev.deltaY < 0 ? 0.01 : -0.01;
    const signX = curScaleX < 0 ? -1 : 1;
    const signY = curScaleY < 0 ? -1 : 1;
    curScaleX = signX * Math.max(0.1, Math.min(4, Math.round((Math.abs(curScaleX) + d) * 100) / 100));
    curScaleY = signY * Math.max(0.1, Math.min(4, Math.round((Math.abs(curScaleY) + d) * 100) / 100));
    dirty = true;
    updateHint();
  };

  view?.addEventListener("pointerdown", onDown, true);
  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("keydown", onKey, true);
  view?.addEventListener("wheel", onWheel, { passive: false, capture: true });

  const studio = foundry.applications.instances.get("vedmak-scene-studio");
  studio?.minimize?.().catch(() => {});

  const isDiff = getOnionState().ghostBgBlend === "difference";
  beginCanvasMode("directAlign", {
    title: `Подгонка фона: ${level.name}`,
    hint: "Тяните фон ЛКМ или стрелками (Alt+Колесо — масштаб)",
    controlsHtml: `
      <button type="button" class="vd-cb-btn ${isDiff ? "on" : ""}" data-cb="diff" data-tooltip="Режим DIFFERENCE: совпадающие стены становятся идеально чёрными">Разница</button>
      <label class="vd-cb-chk"><input type="checkbox" data-cb="shiftObj" ${shiftObjFlag ? "checked" : ""}><span>С объектами</span></label>
      <button type="button" class="vd-cb-btn primary" data-cb="commit">Применить</button>
      <button type="button" class="vd-cb-btn" data-cb="revert">Откатить</button>
    `,
    onMount: bar => {
      barRef = bar;
      updateHint();
      bar.querySelector('[data-cb="diff"]')?.addEventListener("click", ev => {
        const cur = getOnionState().ghostBgBlend === "difference";
        setOnionState({ ghostBgBlend: cur ? "normal" : "difference" });
        ev.currentTarget.classList.toggle("on", !cur);
      });
      bar.querySelector('[data-cb="shiftObj"]')?.addEventListener("change", ev => {
        shiftObjFlag = !!ev.currentTarget.checked;
      });
      bar.querySelector('[data-cb="revert"]')?.addEventListener("click", () => {
        curOffX = Number(origTex.offsetX) || 0;
        curOffY = Number(origTex.offsetY) || 0;
        curScaleX = Number(origTex.scaleX) || 1;
        curScaleY = Number(origTex.scaleY) || 1;
        dirty = false;
        previewMesh();
      });
      bar.querySelector('[data-cb="commit"]')?.addEventListener("click", async () => {
        const docList = shiftObjFlag ? ["Level", "Token", "Wall", "Tile", "Drawing", "AmbientLight", "AmbientSound", "Region", "Note"] : ["Level"];
        const target = { offsetX: curOffX, offsetY: curOffY, scaleX: curScaleX, scaleY: curScaleY, shiftObjects: shiftObjFlag };
        dirty = false;
        stopActiveCanvasMode();
        await runWithSceneUndo(scene, `Подгонка фона «${level.name}»`, docList, async () => {
          await nudgeLevelTexture(level, target);
        });
        ui.notifications.info(`Фон «${level.name}» выровнен (${curOffX}, ${curOffY} px).`);
        onApplied?.(target);
      });
    },
    onCleanup: ({ switching = false } = {}) => {
      view?.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("keydown", onKey, true);
      view?.removeEventListener("wheel", onWheel, true);
      if (dirty) {
        // Возвращаем превью-меш на место, если закрыли без сохранения
        const bg = canvas.primary?.background;
        const rect = canvas.dimensions?.sceneRect;
        if (bg && !bg.destroyed && rect) {
          bg.position.set(rect.x + rect.width / 2 + (Number(origTex.offsetX) || 0), rect.y + rect.height / 2 + (Number(origTex.offsetY) || 0));
        }
      }
      if (!switching) studio?.maximize?.().catch(() => {});
    }
  });
  return true;
}

/* -------------------------------------------------------------------------- */
/*  3. 2-Point Pin Align: совмещение двух этажей по 2 парам ориентиров         */
/* -------------------------------------------------------------------------- */

export function startTwoPointPinAlign(scene, level, { onApplied = null } = {}) {
  if (!scene || !level || !game.user?.isGM || !canvas?.ready || canvas.scene?.id !== scene.id) return false;
  const curOnion = getOnionState();
  if (!curOnion.enabled || !curOnion.ghostBg) setOnionState({ enabled: true, ghostBg: true });

  const g = new PIXI.Graphics();
  g.name = "vedmak-pin-align";
  g.zIndex = 925;
  g.eventMode = "none";
  canvas.interface.addChild(g);
  if (canvas.interface.sortableChildren) canvas.interface.sortChildren();

  const pts = []; // [ref1, ref2, cur1, cur2]
  let barRef = null;
  const steps = [
    "Шаг 1/4: щёлкните 1-й ориентир на ПРИЗРАЧНОМ этаже (напр. угол лестницы)",
    "Шаг 2/4: щёлкните 2-й ориентир на ПРИЗРАЧНОМ этаже",
    "Шаг 3/4: щёлкните тот же 1-й ориентир на ТЕКУЩЕМ этаже",
    "Шаг 4/4: щёлкните тот же 2-й ориентир на ТЕКУЩЕМ этаже"
  ];

  const redraw = () => {
    if (g.destroyed) return;
    g.clear();
    const k = Math.max(0.8, canvas.dimensions?.uiScale ?? 1);
    pts.forEach((p, idx) => {
      const col = idx < 2 ? 0x5ec7d4 : 0xf0d68f;
      g.lineStyle(2.4 * k, col, 0.95).beginFill(col, 0.35).drawCircle(p.x, p.y, 9 * k).endFill();
    });
    if (pts.length >= 2) {
      g.lineStyle(2 * k, 0x5ec7d4, 0.85);
      g.moveTo(pts[0].x, pts[0].y); g.lineTo(pts[1].x, pts[1].y);
    }
    if (pts.length >= 4) {
      g.lineStyle(2 * k, 0xf0d68f, 0.85);
      g.moveTo(pts[2].x, pts[2].y); g.lineTo(pts[3].x, pts[3].y);
    }
    const sm = barRef?.querySelector(".vd-cb-txt small");
    if (sm) sm.textContent = steps[pts.length] ?? "Готово — выравниваем…";
  };

  const view = canvas.app?.view;
  const onDown = async ev => {
    if (g.destroyed || ev.button !== 0 || ev.target !== view) return;
    const pt = clientToCanvasPoint(ev);
    if (!pt) return;
    ev.stopPropagation();
    pts.push(pt);
    redraw();
    if (pts.length < 4) return;

    const [r1, r2, c1, c2] = pts;
    const dRef = Math.hypot(r2.x - r1.x, r2.y - r1.y);
    const dCur = Math.hypot(c2.x - c1.x, c2.y - c1.y);
    if (dRef < 10 || dCur < 10) {
      ui.notifications.warn("Опорные точки слишком близко друг к другу — попробуйте ещё раз.");
      pts.length = 0;
      redraw();
      return;
    }
    const k = dRef / dCur;
    const curTex = level._source?.textures ?? {};
    const rect = canvas.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width, height: scene.height };
    const cx = rect.x + rect.width / 2 + (Number(curTex.offsetX) || 0);
    const cy = rect.y + rect.height / 2 + (Number(curTex.offsetY) || 0);
    const angRef = Math.atan2(r2.y - r1.y, r2.x - r1.x);
    const angCur = Math.atan2(c2.y - c1.y, c2.x - c1.x);
    const dAng = angRef - angCur;
    const cos = Math.cos(dAng), sin = Math.sin(dAng);
    const curMidX = (c1.x + c2.x) / 2, curMidY = (c1.y + c2.y) / 2;
    const refMidX = (r1.x + r2.x) / 2, refMidY = (r1.y + r2.y) / 2;
    // Смещаем центр текстуры относительно (curMid → refMid) с учётом масштаба k и поворота dAng
    const vx = (cx - curMidX) * k;
    const vy = (cy - curMidY) * k;
    const nextCx = refMidX + vx * cos - vy * sin;
    const nextCy = refMidY + vx * sin + vy * cos;
    const nextOffX = Math.round(nextCx - (rect.x + rect.width / 2));
    const nextOffY = Math.round(nextCy - (rect.y + rect.height / 2));
    const origSX = Number(curTex.scaleX) || 1;
    const origSY = Number(curTex.scaleY) || 1;
    const signX = origSX < 0 ? -1 : 1;
    const signY = origSY < 0 ? -1 : 1;
    const nextScaleX = signX * Math.max(0.1, Math.min(4, Math.round((Math.abs(origSX) * k) * 1000) / 1000));
    const nextScaleY = signY * Math.max(0.1, Math.min(4, Math.round((Math.abs(origSY) * k) * 1000) / 1000));
    const dDeg = Math.round((dAng * 180) / Math.PI);
    const nextRot = ((Number(curTex.rotation) || 0) + (Math.abs(dDeg) <= 2 ? 0 : dDeg) + 360) % 360;

    stopActiveCanvasMode();
    await runWithSceneUndo(scene, `2-Point выравнивание «${level.name}»`, ["Level"], async () => {
      await nudgeLevelTexture(level, {
        offsetX: nextOffX, offsetY: nextOffY, scaleX: nextScaleX, scaleY: nextScaleY, rotation: nextRot
      });
    });
    ui.notifications.info(`Этаж «${level.name}» совмещён по 2 точкам (сдвиг ${nextOffX}/${nextOffY} px, масштаб ${Math.round(nextScaleX * 100)}%).`);
    onApplied?.();
  };

  view?.addEventListener("pointerdown", onDown, true);
  const studio = foundry.applications.instances.get("vedmak-scene-studio");
  studio?.minimize?.().catch(() => {});

  beginCanvasMode("pinAlign", {
    title: `Привязка по 2 точкам: ${level.name}`,
    hint: steps[0],
    onMount: bar => { barRef = bar; redraw(); },
    onCleanup: ({ switching = false } = {}) => {
      view?.removeEventListener("pointerdown", onDown, true);
      try { if (!g.destroyed) { g.parent?.removeChild(g); g.destroy(); } } catch {}
      if (!switching) studio?.maximize?.().catch(() => {});
    }
  });
  return true;
}
