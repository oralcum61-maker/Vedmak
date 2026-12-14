// Вид зон заклинаний, бомб и ловушек (PLAN 4.71). Вместо подсветки Foundry — заштрихованных клеток, рамки и
// пунктирной линейки — свой рисунок: у круга — рунный круг с вращающимся кольцом рисок, у конуса — клин с рисками
// по дуге. Цвет — из цвета зоны (стихия, бомба, ловушка). Трогаются только зоны системы (флаг vedmak.look или
// vedmak.zone): остальные области ведущего Foundry рисует как всегда.

import { removeZones } from "../combat/zones.mjs";
import { docLocatedInLevel } from "../core/levels.mjs";

const TAU = Math.PI * 2;

/** Зона системы — при постановке (предпросмотр) и уже на сцене. */
function isOurs(region) {
  const f = region?.document?.flags?.vedmak;
  return !!(f?.look || f?.zone);
}

const colorOf = region => {
  const c = region.document.color;
  return c ? Number(c) : 0xc9bdf0;
};

/** Спрятать подложку Foundry: меш подсветки в слое областей и рамку. renderable, а не visible — его Foundry не трогает. */
function hideDefault(region) {
  const mesh = region.layer?._highlights?.children?.find(m => m.region === region);
  if (mesh) mesh.renderable = false;
  // Линейка (кружок центра, пунктир радиуса, «3 м») — при постановке Foundry рисует её всегда; у нас подпись своя
  if (region._measurementLines) region._measurementLines.renderable = false;
  if (region._measurementLabels) region._measurementLabels.renderable = false;
  for (const child of region.children) {
    if (child === region._vdLook || child === region._measurementLines || child === region._measurementLabels) continue;
    // Рамка и ручки фигуры; пятно для наведения (hitbox) оставляем — по нему зону выбирают и двигают
    if (child instanceof PIXI.Graphics && child.eventMode !== "static") child.renderable = false;
    else if (child instanceof PIXI.Container && !(child instanceof PIXI.Graphics)) child.renderable = false;
  }
}

/** Подпись размера — мелко, в цвет зоны, литым шрифтом системы. */
function label(text, color) {
  const t = new PIXI.Text(text, {
    fontFamily: "Vedmak Display, Forum, serif", fontSize: Math.round(22 * (canvas?.dimensions?.uiScale ?? 1)),
    fill: 0xf1ece0, stroke: 0x050607, strokeThickness: 4, dropShadow: true, dropShadowColor: color, dropShadowBlur: 6, dropShadowDistance: 0
  });
  t.anchor.set(0.5);
  t.alpha = 0.85;
  return t;
}

function drawCircle(look, shape, color, units, zoneKey = "") {
  const r = shape.radius;
  const ui = canvas?.dimensions?.uiScale ?? 1;
  const g = look.addChild(new PIXI.Graphics());

  if (zoneKey === "ritual") {
    // Ритуальный рунный круг: двойное кольцо, семилучевая гептаграмма и семь горящих свечей по периметру
    for (const [k, a] of [[1, 0.075], [0.84, 0.055], [0.52, 0.04]]) {
      g.beginFill(color, a);
      g.drawCircle(0, 0, r * k);
      g.endFill();
    }
    g.lineStyle(3.2 * ui, color, 0.95);
    g.drawCircle(0, 0, r);
    g.lineStyle(1.4 * ui, color, 0.58);
    g.drawCircle(0, 0, r * 0.94);
    g.lineStyle(2 * ui, color, 0.8);
    g.drawCircle(0, 0, r * 0.84);
    g.lineStyle(1.2 * ui, color, 0.45);
    g.drawCircle(0, 0, r * 0.42);

    // Семилучевая гептаграмма (вершина i → i+3) и тонкий семиугольник внутри круга
    const starR = r * 0.84;
    const pts = Array.from({ length: 7 }, (_, i) => {
      const a = -Math.PI / 2 + i * TAU / 7;
      return { a, x: Math.cos(a) * starR, y: Math.sin(a) * starR };
    });
    g.lineStyle(2.2 * ui, color, 0.85);
    for (let i = 0; i < 7; i++) {
      const p1 = pts[i];
      const p2 = pts[(i + 3) % 7];
      g.moveTo(p1.x, p1.y);
      g.lineTo(p2.x, p2.y);
    }
    g.lineStyle(1.1 * ui, color, 0.38);
    for (let i = 0; i < 7; i++) {
      const p1 = pts[i];
      const p2 = pts[(i + 1) % 7];
      g.moveTo(p1.x, p1.y);
      g.lineTo(p2.x, p2.y);
    }

    // Рунные ромбы между внешним и внутренним кольцами
    for (let i = 0; i < 14; i++) {
      const a = -Math.PI / 2 + i * TAU / 14;
      const cx = Math.cos(a) * r * 0.89;
      const cy = Math.sin(a) * r * 0.89;
      const ds = 4.2 * ui;
      g.lineStyle(0);
      g.beginFill(color, 0.85);
      g.drawPolygon([cx, cy - ds, cx + ds * 0.6, cy, cx, cy + ds, cx - ds * 0.6, cy]);
      g.endFill();
    }

    // Семь тёплых огоньков свечей по периметру ритуального круга
    for (const pt of pts) {
      const cx = Math.cos(pt.a) * r * 0.985;
      const cy = Math.sin(pt.a) * r * 0.985;
      g.lineStyle(0);
      g.beginFill(0xff9f38, 0.24);
      g.drawCircle(cx, cy, 10 * ui);
      g.endFill();
      g.beginFill(0xffd27a, 0.72);
      g.drawCircle(cx, cy, 5.2 * ui);
      g.endFill();
      g.beginFill(0xfff8dc, 0.96);
      g.drawCircle(cx, cy, 2.3 * ui);
      g.endFill();
    }

    // Центральная звезда
    const cs = 9 * ui;
    g.lineStyle(0);
    g.beginFill(color, 0.85);
    g.drawPolygon([0, -cs, cs * 0.25, -cs * 0.25, cs, 0, cs * 0.25, cs * 0.25, 0, cs, -cs * 0.25, cs * 0.25, -cs, 0, -cs * 0.25, -cs * 0.25]);
    g.endFill();

    const ring = look.addChild(new PIXI.Graphics());
    for (let i = 0; i < 56; i++) {
      const a = i * TAU / 56, long = i % 4 === 0;
      ring.lineStyle((long ? 1.8 : 1.1) * ui, color, long ? 0.78 : 0.42);
      ring.moveTo(Math.cos(a) * r * 0.94, Math.sin(a) * r * 0.94);
      ring.lineTo(Math.cos(a) * r * (long ? 0.84 : 0.88), Math.sin(a) * r * (long ? 0.84 : 0.88));
    }
    look._spin = ring;
    const t = look.addChild(label(`⌀ ${formatUnits(shape.radius * 2, units)}`, color));
    t.position.set(0, r + 18 * ui);
    return;
  }

  // Мягкая заливка — к краю гуще, как свечение изнутри (рисуем в (0, 0), позицию задаёт контейнер look)
  for (const [k, a] of [[1, 0.07], [0.82, 0.05], [0.6, 0.04]]) {
    g.beginFill(color, a);
    g.drawCircle(0, 0, r * k);
    g.endFill();
  }
  g.lineStyle(3 * ui, color, 0.95);
  g.drawCircle(0, 0, r);
  g.lineStyle(1.5 * ui, color, 0.55);
  g.drawCircle(0, 0, r * 0.9);
  // Руны: восемь ромбов между кольцами
  for (let i = 0; i < 8; i++) {
    const a = i * TAU / 8;
    const cx = Math.cos(a) * r * 0.95, cy = Math.sin(a) * r * 0.95, s = 5 * ui;
    g.lineStyle(0);
    g.beginFill(color, 0.9);
    g.drawPolygon([cx, cy - s, cx + s * 0.6, cy, cx, cy + s, cx - s * 0.6, cy]);
    g.endFill();
  }
  // Метка центра — четырёхлучевая звезда
  const s = 9 * ui;
  g.beginFill(color, 0.85);
  g.drawPolygon([0, -s, s * 0.25, -s * 0.25, s, 0, s * 0.25, s * 0.25, 0, s, -s * 0.25, s * 0.25, -s, 0, -s * 0.25, -s * 0.25]);
  g.endFill();
  // Кольцо рисок медленно вращается
  const ring = look.addChild(new PIXI.Graphics());
  for (let i = 0; i < 48; i++) {
    const a = i * TAU / 48, long = i % 4 === 0;
    ring.lineStyle((long ? 2 : 1.2) * ui, color, long ? 0.8 : 0.45);
    ring.moveTo(Math.cos(a) * r * 0.9, Math.sin(a) * r * 0.9);
    ring.lineTo(Math.cos(a) * r * (long ? 0.8 : 0.85), Math.sin(a) * r * (long ? 0.8 : 0.85));
  }
  look._spin = ring;
  const t = look.addChild(label(`⌀ ${formatUnits(shape.radius * 2, units)}`, color));
  t.position.set(0, r + 16 * ui);
}

function drawCone(look, shape, color, units) {
  const r = shape.radius;
  const ui = canvas?.dimensions?.uiScale ?? 1;
  const half = ((shape.angle ?? 53.13) * Math.PI / 180) / 2;
  const a0 = -half, a1 = half;
  const body = look.addChild(new PIXI.Container());
  const g = body.addChild(new PIXI.Graphics());
  const wedge = (k, alpha) => {
    g.lineStyle(0);
    g.beginFill(color, alpha);
    g.moveTo(0, 0);
    g.arc(0, 0, r * k, a0, a1);
    g.lineTo(0, 0);
    g.endFill();
  };
  wedge(1, 0.06);
  wedge(0.66, 0.05);
  wedge(0.33, 0.05);
  // Рёбра и дуга
  g.lineStyle(3 * ui, color, 0.95);
  g.moveTo(0, 0);
  g.lineTo(Math.cos(a0) * r, Math.sin(a0) * r);
  g.arc(0, 0, r, a0, a1);
  g.lineTo(0, 0);
  // Промежуточные дуги — прерывистые, риски по краю
  for (const k of [0.33, 0.66]) {
    g.lineStyle(1.2 * ui, color, 0.45);
    const steps = 10;
    for (let i = 0; i < steps; i += 2) {
      const s0 = a0 + (a1 - a0) * (i / steps), s1 = a0 + (a1 - a0) * ((i + 1) / steps);
      g.moveTo(Math.cos(s0) * r * k, Math.sin(s0) * r * k);
      g.arc(0, 0, r * k, s0, s1);
    }
  }
  for (let i = 0; i <= 12; i++) {
    const a = a0 + (a1 - a0) * (i / 12), long = i % 3 === 0;
    g.lineStyle((long ? 2 : 1.2) * ui, color, long ? 0.8 : 0.5);
    g.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    g.lineTo(Math.cos(a) * r * (long ? 0.92 : 0.95), Math.sin(a) * r * (long ? 0.92 : 0.95));
  }
  // Вершина — ромб
  const s = 7 * ui;
  g.lineStyle(0);
  g.beginFill(color, 0.9);
  g.drawPolygon([0, -s, s * 0.6, 0, 0, s, -s * 0.6, 0]);
  g.endFill();
  const t = look.addChild(label(formatUnits(r, units), color));
  look._coneBody = body;
  look._coneLabel = t;
  look._coneLabelR = r + 22 * ui;
}

function positionLook(look, region, shape) {
  look.position.set(shape.x - region.position.x, shape.y - region.position.y);
  if (look._coneBody) {
    const rot = (shape.rotation ?? 0) * Math.PI / 180;
    look._coneBody.rotation = rot;
    look._coneLabel?.position.set(Math.cos(rot) * look._coneLabelR, Math.sin(rot) * look._coneLabelR);
  }
}

/** Пиксели → метры сцены, без лишних нулей. */
function formatUnits(px, units) {
  const rawSize = Number(canvas?.dimensions?.size ?? canvas?.grid?.size);
  const size = Number.isFinite(rawSize) && rawSize > 0 ? rawSize : 100;
  const rawDist = Number(canvas?.dimensions?.distance ?? canvas?.grid?.distance);
  const dist = Number.isFinite(rawDist) && rawDist > 0 ? rawDist : 2;
  const v = (px / size) * dist;
  return `${Number.isFinite(v) ? Math.round(v * 10) / 10 : 0} ${units}`;
}

/* ---------------------------------------------------------------- Кнопка «убрать» на зоне */

// Кнопки живут в своём слое над сценой: области на неактивном слое не принимают щелчков, а убрать зону
// нужно, не переключаясь на инструменты областей
let badgeLayer = null;
const badges = new Map();

function badgeRoot() {
  if (!canvas?.ready || !canvas?.interface) return null;
  if (badgeLayer && !badgeLayer.destroyed && badgeLayer.parent) return badgeLayer;
  badgeLayer = new PIXI.Container();
  badgeLayer.eventMode = "static";
  badgeLayer.zIndex = 950;
  canvas.interface.addChild(badgeLayer);
  canvas.interface.sortableChildren = true;
  return badgeLayer;
}

/** Убрать зону может ведущий и тот, кому принадлежит её заклинатель или бросивший. */
function canRemove(region) {
  if (game.user.isGM) return true;
  const uuid = region.document.flags?.vedmak?.zone?.actorUuid;
  return !!(uuid && fromUuidSync(uuid)?.isOwner);
}

function dropBadge(id) {
  const b = badges.get(id);
  if (b && !b.destroyed) b.destroy({ children: true });
  badges.delete(id);
}

/** Точка кнопки: у круга — справа сверху на кольце, у конуса — у края дуги. */
function badgePoint(shape) {
  if (shape.type === "cone") {
    const a = (shape.rotation ?? 0) * Math.PI / 180 - ((shape.angle ?? 53.13) * Math.PI / 180) / 2;
    return { x: shape.x + Math.cos(a) * shape.radius, y: shape.y + Math.sin(a) * shape.radius };
  }
  const a = -Math.PI / 4;
  return { x: shape.x + Math.cos(a) * shape.radius, y: shape.y + Math.sin(a) * shape.radius };
}

function placeBadge(region, shape, color) {
  const doc = region.document;
  if (region.isPreview || !doc.flags?.vedmak?.zone || !canRemove(region)) return dropBadge(doc.id);
  const root = badgeRoot();
  if (!root) return;
  const k = canvas?.dimensions?.uiScale ?? 1;
  const units = canvas?.scene?.grid?.units || "м";
  const badgeSig = `${doc.color}|${k}|${units}`;
  let b = badges.get(doc.id);
  if (b && !b.destroyed && b._sig !== badgeSig) {
    dropBadge(doc.id);
    b = null;
  }
  if (!b || b.destroyed) {
    const r = 13 * k;
    b = new PIXI.Graphics();
    b._sig = badgeSig;
    b.beginFill(0x111215, 0.92).lineStyle(2 * k, color, 0.95).drawCircle(0, 0, r).endFill();
    b.lineStyle(2.6 * k, 0xf1ece0, 1);
    b.moveTo(-r * 0.4, -r * 0.4).lineTo(r * 0.4, r * 0.4).moveTo(r * 0.4, -r * 0.4).lineTo(-r * 0.4, r * 0.4);
    b.eventMode = "static";
    b.cursor = "pointer";
    b.hitArea = new PIXI.Circle(0, 0, r * 1.3);
    b.alpha = 0.7;
    b.on("pointerover", () => { b.alpha = 1; b.scale.set(1.15); });
    b.on("pointerout", () => { b.alpha = 0.7; b.scale.set(1); });
    b.on("pointerdown", event => {
      event.stopPropagation();
      const live = canvas?.scene?.regions?.get(doc.id);
      if (!live) return;
      const name = live.name;
      removeZones([live]).then(removed => {
        if (removed > 0) ui.notifications.info(`Зона «${name}» убрана.`);
      }).catch(err => console.warn("vedmak | удаление зоны", err));
    });
    root.addChild(b);
    badges.set(doc.id, b);
  }
  const p = badgePoint(shape);
  b.position.set(p.x, p.y);
  b.visible = region.visible && docLocatedInLevel(doc, canvas?.level?.id, doc.parent);
}

/** Синхронизировать видимость всех кнопок снятия зон (например, при смене активного этажа сцены). */
function syncAllBadgeVisibility() {
  const scene = canvas?.scene;
  if (!scene) return;
  for (const [id, b] of badges) {
    if (!b || b.destroyed) { badges.delete(id); continue; }
    const doc = scene.regions?.get(id);
    const obj = doc?.object;
    if (!doc || !obj) { dropBadge(id); continue; }
    b.visible = obj.visible && docLocatedInLevel(doc, canvas?.level?.id, doc.parent);
  }
}

function decorate(region) {
  if (!isOurs(region) || region.destroyed) return;
  hideDefault(region);
  const shape = region.document.shapes?.[0];
  if (!shape || !["circle", "cone"].includes(shape.type) || !Number.isFinite(shape.radius) || shape.radius <= 0
      || !Number.isFinite(shape.x) || !Number.isFinite(shape.y)) {
    if (region._vdLook) {
      SPINNING.delete(region._vdLook);
      region._vdLook.destroy({ children: true });
      region._vdLook = null;
      if (!SPINNING.size) stopSpinTicker();
    }
    return;
  }
  // refreshRegion приходит на каждый сдвиг/поворот мыши: пересоздаём графику только при смене вида, радиуса, угла, цвета, масштаба, единиц или ключа зоны
  const ui = canvas?.dimensions?.uiScale ?? 1;
  const units = canvas?.scene?.grid?.units || "м";
  const zoneKey = region.document.flags?.vedmak?.zone?.key || "";
  const sig = `${shape.type}|${shape.radius}|${shape.angle ?? 0}|${region.document.color}|${ui}|${units}|${zoneKey}`;
  const old = region._vdLook;
  if (old && !old.destroyed && old._sig === sig && old.parent === region) {
    positionLook(old, region, shape);
    placeBadge(region, shape, colorOf(region));
    return;
  }
  if (old) {
    SPINNING.delete(old);
    old.destroy({ children: true });
  }
  const look = region._vdLook = new PIXI.Container();
  look._sig = sig;
  look.eventMode = "none";
  const color = colorOf(region);
  if (shape.type === "circle") drawCircle(look, shape, color, units, zoneKey);
  else drawCone(look, shape, color, units);
  placeBadge(region, shape, color);
  positionLook(look, region, shape);
  region.addChild(look);
  if (look._spin) {
    SPINNING.add(look);
    startSpinTicker();
  } else if (!SPINNING.size) {
    stopSpinTicker();
  }
}

/**
 * Кольца, которые вращаются (зоны системы, в том числе предпросмотр при постановке). Обработчик кадра крутит только
 * их и подключается к тикеру только пока на сцене есть хотя бы одна вращающаяся зона.
 */
const SPINNING = new Set();
let spinTicker = null;

function tickSpin() {
  if (!SPINNING.size) {
    stopSpinTicker();
    return;
  }
  if (document.body.classList.contains("vd-no-anim")) return;
  const dt = Math.min(4, canvas?.app?.ticker?.deltaTime ?? 1);
  const step = 0.003 * dt;
  for (const look of SPINNING) {
    if (look.destroyed || !look._spin || look._spin.destroyed) SPINNING.delete(look);
    else look._spin.rotation += step;
  }
  if (!SPINNING.size) stopSpinTicker();
}

function startSpinTicker() {
  if (!SPINNING.size) return;
  const ticker = canvas?.app?.ticker;
  if (!ticker || spinTicker === ticker) return;
  if (spinTicker) spinTicker.remove(tickSpin);
  spinTicker = ticker;
  ticker.add(tickSpin);
}

function stopSpinTicker() {
  if (!spinTicker) return;
  spinTicker.remove(tickSpin);
  spinTicker = null;
}

export function registerZoneLook() {
  Hooks.on("refreshRegion", region => {
    try { decorate(region); } catch (err) { console.warn("vedmak | вид зоны", err); }
  });
  Hooks.on("deleteRegion", doc => {
    if (doc.object?._vdLook) SPINNING.delete(doc.object._vdLook);
    dropBadge(doc.id);
    if (!SPINNING.size) stopSpinTicker();
  });
  Hooks.on("canvasTearDown", () => {
    badges.clear();
    badgeLayer = null;
    SPINNING.clear();
    stopSpinTicker();
  });
  Hooks.on("updateScene", scene => {
    if (scene?.id === canvas?.scene?.id) syncAllBadgeVisibility();
  });
  Hooks.on("canvasReady", () => {
    if (SPINNING.size) startSpinTicker();
    syncAllBadgeVisibility();
  });
}
