// Зоны на сцене: конусы и круги заклинаний, бомб и ловушек (стр. 168).
//
// В Foundry v14 шаблоны — это области (Region) с флагом core.MeasuredTemplate. Размещение —
// canvas.regions.placeRegions, как у dnd5e 6 под v14: зону ведут мышью, колесо поворачивает конус,
// правый клик — отмена. Цели — токены, хотя бы краем попавшие в зону (так же подсвечивает Foundry).
//
// Зона убирается сама: мгновенная — в начале следующего хода заклинателя (вне боя — через 15 секунд),
// на N раундов — через N раундов, активная — когда кончается поддержание. Долгие (часы, дни) —
// остаются, их снимает ведущий.

import { asGM, registerGMHandler, resolveActor, userOwnsAny } from "./common.mjs";
import { zoneAuraFor } from "../config/magic.mjs";
import { alchemyAuto } from "../config/alchemy-auto.mjs";
import { docInLevel, tokenElevation, tokenLevelId } from "../core/levels.mjs";

const INSTANT_SECONDS = 15;

/** Цвет зоны (вид — fx/zone-look.mjs): заклинание — по стихии, бомба — пламя, ловушка — сталь. */
export const ZONE_COLORS = {
  fire: "#e8742a", air: "#bcd8f0", water: "#5a9ee0", earth: "#c29a5a", mixed: "#a98be8",
  bomb: "#e8833a", trap: "#b8b2a6"
};

/**
 * Разбор зоны по тексту дальности: «2-метровый конус», «конус 2 м», «зона радиусом 10 м», «радиус 8 м»,
 * «50 м радиус», «4 м (радиус 2 м)», «круг диаметром 50 см». Мили — не зона на сцене.
 * @param {string} text
 * @param {object} [opts] — plainIsRadius: «4 м» у бомб и ловушек — радиус
 * @returns {{type: "cone"|"circle", size: number}|null} размер в метрах
 */
export function parseArea(text, { plainIsRadius = false } = {}) {
  const t = String(text ?? "").toLowerCase().replace(",", ".");
  if (!t || /мил/.test(t)) return null;
  const num = re => Number(t.match(re)?.[1]) || 0;
  if (/конус/.test(t)) {
    const size = num(/(\d+(?:\.\d+)?)\s*-?\s*метров\S*\s+конус/) || num(/конус\S*\s*(\d+(?:\.\d+)?)/) || num(/(\d+(?:\.\d+)?)/);
    return size ? { type: "cone", size } : null;
  }
  const diameter = t.match(/диаметр\S*\s*(\d+(?:\.\d+)?)\s*(см|м)/);
  if (diameter) return { type: "circle", size: Number(diameter[1]) / (diameter[2] === "см" ? 200 : 2) };
  if (/радиус/.test(t)) {
    const size = num(/радиус\S*\s*(\d+(?:\.\d+)?)/) || num(/(\d+(?:\.\d+)?)\s*м\s*радиус/);
    return size ? { type: "circle", size } : null;
  }
  if (plainIsRadius) {
    const size = num(/(\d+(?:\.\d+)?)/);
    return size ? { type: "circle", size } : null;
  }
  return null;
}

/**
 * Сколько держится зона по тексту длительности.
 * @returns {{instant?: true, rounds?: number, maintain?: true}|null} null — пока не снимет ведущий
 */
export async function parseZoneDuration(text, { cost = 0, doubleRoll = false } = {}) {
  const t = String(text ?? "").toLowerCase();
  if (!t || /мгновен/.test(t)) return { instant: true };
  if (/активн/.test(t)) return { maintain: true };
  if (/раунд\S*\s+за\s+1\s+очко/.test(t)) return { rounds: Math.max(1, cost) };
  const m = t.match(/(\d+d\d+|\d+)\s*(раунд|ход)/);
  if (!m) return null;
  let rounds;
  if (/d/.test(m[1])) {
    const r1 = (await new Roll(m[1]).evaluate()).total;
    rounds = doubleRoll ? Math.max(r1, (await new Roll(m[1]).evaluate()).total) : r1;
  } else rounds = Number(m[1]);
  return { rounds };
}

/** Зоны включены и Foundry умеет их ставить (v14). */
export function zonesAvailable() {
  return !!(game.settings.get("vedmak", "zones") && canvas?.ready && canvas.scene
    && typeof canvas.regions?.placeRegions === "function");
}

/** Размер клетки в пикселях (защита от 0/NaN). */
const gridSizePx = (scene = canvas?.scene) => {
  const s = Number(scene?.grid?.size);
  return Number.isFinite(s) && s > 0 ? s : 100;
};
/** Длина клетки в единицах сцены (защита от grid.distance === 0 → Infinity/NaN в PIXI). */
const gridDistUnits = (scene = canvas?.scene) => {
  const d = Number(scene?.grid?.distance);
  return Number.isFinite(d) && d > 0 ? d : 2;
};
/** Пикселей в метре сцены. */
const pxPerUnit = (scene = canvas?.scene) => gridSizePx(scene) / gridDistUnits(scene);
const toRad = deg => deg * Math.PI / 180;

function shapeData(area) {
  const px = pxPerUnit();
  const gs = gridSizePx();
  const size = Number(area?.size);
  const safeSize = Number.isFinite(size) && size > 0 ? size : 1;
  // Круг меньше клетки (вживлённый Ирден — 50 см) занимает одну клетку: мельче на сетке его не поймать,
  // а 0,45 клетки не задевает соседей
  const radius = area.type === "circle" ? Math.max(safeSize * px, gs * 0.45) : safeSize * px;
  if (area.type === "cone") {
    return { type: "cone", x: 0, y: 0, rotation: 0, radius, angle: 53.13 }; // угол конуса v13-шаблонов (CONFIG.MeasuredTemplate устарел в v14)
  }
  return { type: "circle", x: 0, y: 0, radius };
}

/** Автоматическая фигура зоны от кастера в сторону цели (без ожидания клика мышью — например, «Критическая магия» Грифона). */
export function autoZoneShape(area, originToken, targetToken) {
  if (!area || !zonesAvailable()) return null;
  const o = originToken?.center ?? null;
  const t = targetToken?.center ?? null;
  if (!o && !t) return null;
  const base = shapeData(area);
  if (area.type === "cone") {
    const start = o ?? t;
    const dx = t ? t.x - start.x : 1;
    const dy = t ? t.y - start.y : 0;
    const deg = (dx || dy) ? Math.atan2(dy, dx) * 180 / Math.PI : 0;
    return { ...base, x: start.x, y: start.y, rotation: ((deg % 360) + 360) % 360 };
  }
  const center = t ?? o;
  return { ...base, x: center.x, y: center.y };
}

/** Определить целевой этаж для новой зоны (если цель стоит на видимом другом этаже, например, с балкона вниз). */
export function resolveZoneLevelId(targetRefs = [], fallbackLevelId = canvas?.level?.id ?? null) {
  const scene = canvas?.scene;
  if (!scene || (scene.levels?.size ?? 0) <= 1) return fallbackLevelId;
  const curId = fallbackLevelId ?? canvas?.level?.id ?? scene.initialLevel?.id ?? null;
  for (const ref of targetRefs ?? []) {
    const td = ref?.document ?? (typeof ref?.tokenUuid === "string" ? fromUuidSync(ref.tokenUuid) : null) ?? ref;
    if (!td || td.documentName !== "Token" || td.parent?.id !== scene.id) continue;
    const tLvl = tokenLevelId(td);
    if (!tLvl || tLvl === curId) continue;
    const curLvl = curId ? scene.levels.get(curId) : null;
    if (curLvl?.visibility?.levels?.has?.(tLvl) || game.user.isGM) return tLvl;
  }
  return curId;
}

/**
 * Поставить зону мышью. Окна на время сворачиваются, чтобы не закрывали сцену.
 * @returns {Promise<{shape: object, levelId?: string}| {cancelled: true}|null>}
 */
export async function placeZone(area, { name = "Зона", color, levelId = null } = {}) {
  if (!zonesAvailable()) return null;
  const scene = canvas?.scene;
  const targetLvl = (levelId && scene?.levels?.get(levelId)) ? scene.levels.get(levelId) : canvas.level;
  const windows = [...(foundry.applications.instances?.values() ?? [])]
    .filter(a => a.rendered && a.hasFrame && !a.minimized && !a.window?.windowId);
  await Promise.all(windows.map(a => a.minimize()));
  const placed = [];
  try {
    const lvlNote = targetLvl && targetLvl.id !== canvas.level?.id ? ` [этаж «${targetLvl.name}»]` : "";
    ui.notifications.info(`${name}${lvlNote}: поставьте зону на сцене. Колесо мыши поворачивает, правый клик — отмена.`);
    await canvas.regions.placeRegions([{
      // Вид — свой (fx/zone-look.mjs): без штриховки клеток и пунктирной линейки Foundry
      name, color: color ?? game.user.color, displayMeasurements: false, highlightMode: "shapes",
      levels: targetLvl?.id ? [targetLvl.id] : undefined,
      elevation: targetLvl ? { bottom: targetLvl._source.elevation.bottom, top: targetLvl._source.elevation.top } : undefined,
      shapes: [shapeData(area)], "flags.core.MeasuredTemplate": true, "flags.vedmak.look": true
    }], {
      create: false,
      preConfirm: ({ document }) => { placed.push(document.toObject().shapes.at(-1)); }
    });
  } catch (err) {
    console.error("vedmak | размещение зоны", err);
    ui.notifications.warn("Не удалось поставить зону — берутся цели, выбранные вручную.");
    return null;
  } finally {
    await Promise.all(windows.map(a => a.maximize()));
  }
  return placed[0] ? { shape: placed[0], levelId: targetLvl?.id ?? null } : { cancelled: true };
}

/** Данные области для создания (привязка к целевому этажу и его диапазону высот). */
function regionData(shape, { name, color, zone, levelId = null }) {
  const scene = canvas?.scene;
  const lvl = (levelId && scene?.levels?.get(levelId)) ? scene.levels.get(levelId) : canvas.level;
  return {
    name, color: color ?? game.user.color,
    shapes: [shape],
    levels: lvl?.id ? [lvl.id] : undefined,
    elevation: lvl ? { bottom: lvl._source.elevation.bottom, top: lvl._source.elevation.top } : undefined,
    visibility: CONST.REGION_VISIBILITY?.ALWAYS ?? 2,
    highlightMode: "shapes",
    displayMeasurements: false,
    // Права на область v14 берёт только отсюда: без владельца игрок не может ни сдвинуть, ни снять свою зону
    ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE, [game.user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
    flags: { core: { MeasuredTemplate: true }, vedmak: { zone } }
  };
}

/**
 * Создать область на сцене. Если игроку нельзя — через ведущего (тогда документа сразу нет).
 * @param {object} shape — из placeZone
 * @param {object} opts — name, color, actor, itemName, duration ({instant|rounds|maintain}|null), maintainItemId, levelId
 * @returns {Promise<RegionDocument|null>}
 */
export async function createZone(shape, { name, color, actor, itemName = "", duration = null, maintainItemId = null, extra = {}, levelId = null }) {
  const combat = game.combat?.started ? game.combat : null;
  const instant = !!duration?.instant;
  const zone = {
    ...extra,
    actorUuid: actor?.uuid ?? null, itemName,
    instant,
    instantAt: instant && !combat ? Date.now() : null,
    combatId: combat?.id ?? null,
    until: duration?.rounds && combat ? combat.round + duration.rounds : null,
    // Вне боя раунды не считаются — срок временем мира (раунд — 3 с), иначе зона висела бы, пока не снимут вручную
    expiresAt: duration?.rounds && !combat ? game.time.worldTime + duration.rounds * (CONFIG.time.roundTime || 3) : null,
    rounds: duration?.rounds ?? null,
    maintain: duration?.maintain ? maintainItemId : null
  };
  const data = regionData(shape, { name, color, zone, levelId });
  if (game.user.isGM || canvas.scene?.canUserModify(game.user, "create")) {
    try {
      const [region] = await canvas.scene.createEmbeddedDocuments("Region", [data]);
      if (region && zone.instant && !combat) scheduleRemoval(region);
      return region ?? null;
    } catch (err) {
      console.warn("vedmak | зону создаёт ведущий", err);
    }
  }
  // Игроку область создаёт ведущий; ждём её по reqKey — не затирая смысловой zone.key (например, "yrden")
  const reqKey = foundry.utils.randomID();
  data.flags.vedmak.zone.reqKey = reqKey;
  const created = waitForZone(reqKey);
  await asGM("createZone", { sceneId: canvas.scene.id, data });
  return created;
}

/** Область, созданную ведущим по просьбе игрока, — по метке zone.reqKey (или zone.key); null, если не пришла за timeout мс. */
function waitForZone(reqKey, timeout = 4000) {
  return new Promise(resolve => {
    const done = region => { Hooks.off("createRegion", hook); clearTimeout(timer); resolve(region); };
    const hook = Hooks.on("createRegion", region => {
      const z = region.flags?.vedmak?.zone;
      if (z?.reqKey === reqKey || z?.key === reqKey) done(region);
    });
    const timer = setTimeout(() => done(null), timeout);
  });
}

const scheduledTimers = new Map();
function scheduleRemoval(region) {
  if (!region?.id) return;
  const z = region.flags?.vedmak?.zone;
  let instantAt = Number(z?.instantAt);
  if (!Number.isFinite(instantAt) || instantAt <= 0) {
    instantAt = Date.now();
    if (game.user.isGM || region.canUserModify(game.user, "update")) {
      region.setFlag("vedmak", "zone.instantAt", instantAt).catch(() => {});
    }
  }
  const delay = Math.max(0, INSTANT_SECONDS * 1000 - (Date.now() - instantAt));
  const prev = scheduledTimers.get(region.id);
  if (prev) clearTimeout(prev);
  const t = setTimeout(() => {
    scheduledTimers.delete(region.id);
    removeZones([region]).catch(() => {});
  }, delay);
  scheduledTimers.set(region.id, t);
}

/** Общий между бандлом и динамическими импортами реестр удаляемых зон. */
const removingZones = (globalThis.__vedmakRemovingZones ??= new Set());
const deletingRegionIds = (globalThis.__vedmakDeletingRegionIds ??= new Set());

/** Безопасное удаление Region: игнорирует гонку, когда область уже удалена или удаляется другим хуком. */
async function safeDeleteRegions(scene, ids) {
  const live = [...new Set(ids)].filter(id => scene?.regions?.has(id) && !deletingRegionIds.has(id));
  if (!live.length) return;
  for (const id of live) deletingRegionIds.add(id);
  try {
    await scene.deleteEmbeddedDocuments("Region", live);
  } catch (err) {
    if (!/does not exist/i.test(String(err?.message ?? err))) throw err;
  } finally {
    for (const id of live) deletingRegionIds.delete(id);
  }
}

/** Сдвинуть фигуру зоны на сцене (при разбросе бомбы): свою — сразу, чужую — через ведущего. */
export async function moveZone(region, shape) {
  if (!region?.parent?.regions?.has(region.id) || !shape) return false;
  const clean = cleanShape(shape);
  if (!clean) return false;
  if (game.user.isGM || region.canUserModify(game.user, "update")) {
    try {
      await region.update({ shapes: [clean] });
      return "local";
    } catch (err) {
      console.warn("vedmak | сдвиг зоны через ведущего", err);
    }
  }
  await asGM("moveZone", { sceneId: region.parent.id, regionId: region.id, shape: clean });
  return "gm";
}

/** Удалить зоны: свои — сразу, чужие (для игрока) — просьбой к ведущему. Возвращает число реально удалённых зон. */
export async function removeZones(regions) {
  // Уже удаляемые не трогаем: время мира, сдвинутое дважды подряд, иначе удаляло бы ту же зону второй раз
  const list = regions.filter(r => r?.parent?.regions?.has(r.id) && !removingZones.has(r.uuid));
  if (!list.length) return 0;
  for (const r of list) removingZones.add(r.uuid);
  let removed = 0;
  try {
    const byScene = new Map();
    for (const r of list) byScene.set(r.parent, [...(byScene.get(r.parent) ?? []), r]);
    for (const [scene, rs] of byScene) {
      const mine = rs.filter(r => game.user.isGM || r.canUserModify(game.user, "delete"));
      const others = rs.filter(r => !mine.includes(r));
      if (mine.length) {
        const before = mine.filter(r => scene.regions?.has(r.id)).length;
        await safeDeleteRegions(scene, mine.map(r => r.id));
        removed += Math.max(0, before - mine.filter(r => scene.regions?.has(r.id)).length);
      }
      if (others.length) {
        const n = await asGM("deleteZones", { sceneId: scene.id, ids: others.map(r => r.id) });
        if (Number.isFinite(Number(n)) && Number(n) > 0) removed += Number(n);
      }
    }
  } finally {
    for (const r of list) removingZones.delete(r.uuid);
  }
  return removed;
}

/* ------------------- Область, присланная игроком, — только из белого списка ------------------- */

const finite = (v, { min = -1e6, max = 1e6 } = {}) => Number.isFinite(v) && v >= min && v <= max;
const text = (v, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");
const flag = v => (typeof v === "boolean" ? v : undefined);

/** Аудит R3 (SEC-16): предел размера зоны от игрока — 50 м в пикселях сцены. */
const MAX_ZONE_M = 50;
function maxZonePx(scene) {
  return MAX_ZONE_M / gridDistUnits(scene) * gridSizePx(scene);
}

/** Фигура области: только известные виды и только числовые поля (иначе null). maxPx — предел радиуса. */
function cleanShape(raw, maxPx = Infinity) {
  if (!raw || typeof raw !== "object") return null;
  const out = { type: raw.type };
  const nums = (keys, opts) => keys.every(k => finite(raw[k], opts) && (out[k] = raw[k]) !== undefined);
  const sizes = (keys, cap) => nums(keys, { min: 0 }) && keys.every(k => raw[k] <= cap);
  const angles = keys => keys.every(k => raw[k] === undefined || (finite(raw[k], { min: -3600, max: 3600 }) && (out[k] = raw[k]) !== undefined));
  let ok = false;
  switch (raw.type) {
    case "circle": ok = nums(["x", "y"]) && sizes(["radius"], maxPx); break;
    case "ellipse": ok = nums(["x", "y"]) && sizes(["radiusX", "radiusY"], maxPx) && angles(["rotation"]); break;
    case "rectangle": ok = nums(["x", "y"]) && sizes(["width", "height"], maxPx * 2) && angles(["rotation"])
      && (raw.anchorX === undefined || nums(["anchorX", "anchorY"], { min: 0, max: 1 })); break;
    case "cone":
      ok = nums(["x", "y"]) && sizes(["radius"], maxPx) && nums(["angle"], { min: 0, max: 360 }) && angles(["rotation"]);
      if (ok && ["round", "flat", "semicircle"].includes(raw.curvature)) out.curvature = raw.curvature;
      break;
    case "polygon":
      ok = Array.isArray(raw.points) && raw.points.length >= 4 && raw.points.length <= 400 && raw.points.length % 2 === 0
        && raw.points.every(n => finite(n));
      if (ok && Number.isFinite(maxPx)) {
        const xs = raw.points.filter((_, i) => i % 2 === 0), ys = raw.points.filter((_, i) => i % 2 === 1);
        ok = Math.max(...xs) - Math.min(...xs) <= maxPx * 2 && Math.max(...ys) - Math.min(...ys) <= maxPx * 2;
      }
      if (ok) out.points = [...raw.points];
      break;
  }
  if (!ok) return null;
  if (flag(raw.gridBased) !== undefined) out.gridBased = raw.gridBased;
  if (flag(raw.hole) !== undefined) out.hole = raw.hole;
  return out;
}

/**
 * Область для создания из присланных игроком данных. Создаёт ведущий, а у него права на всё, поэтому берутся
 * только известные поля (в первую очередь — без поведений: «Выполнить скрипт» исполнился бы с правами ведущего).
 * @returns {object|null} null — данные негодны
 */
/**
 * Особые свойства зоны от игрока: аура («Ирден», «Лунная пыль» — magic/zone-effects.mjs) и запрет магии
 * (двимеритовая бомба). Берутся из справочников по названию; из запроса — только Вын ауры и картинка.
 */
const RANGER_TRAP_KINDS = new Set(["entangle", "disarm", "blind", "trip", "bleed", "disorient"]);

function trustedZoneExtras(z) {
  const out = {};
  const name = text(z.itemName);
  const aura = zoneAuraFor(name);
  if (aura && z.aura) {
    out.aura = { ...aura, value: finite(z.aura.value, { min: 0, max: 20 }) ? z.aura.value : 0, img: text(z.aura.img, 300) };
  }
  if (/ирден|yrden/i.test(name) || z.key === "yrden") out.yrdenSlow = true;
  if (alchemyAuto(name)?.zone?.noMagic) out.noMagic = true;
  if (typeof z.rangerTrap === "string" && z.rangerTrap && z.rangerTrap === z.actorUuid && z.rangerTrapData && typeof z.rangerTrapData === "object") {
    const td = z.rangerTrapData;
    if (RANGER_TRAP_KINDS.has(td.kind)) {
      out.rangerTrap = z.rangerTrap;
      out.rangerTrapData = {
        kind: td.kind,
        label: text(td.label, 80) || "Ловушка следопыта",
        detectDc: finite(td.detectDc, { min: 1, max: 60 }) ? Math.round(td.detectDc) : 14,
        triggered: false
      };
    }
  }
  return out;
}

function cleanRegionData(raw, scene, userId) {
  if (!raw || typeof raw !== "object") return null;
  const maxPx = maxZonePx(scene);
  const shapes = (Array.isArray(raw.shapes) ? raw.shapes : []).map(sh => cleanShape(sh, maxPx));
  if (!shapes.length || shapes.length > 8 || shapes.some(sh => !sh)) return null;
  const z = raw.flags?.vedmak?.zone;
  if (!z || typeof z !== "object") return null;
  const visibilities = Object.values(CONST.REGION_VISIBILITY ?? {});
  const levels = (Array.isArray(raw.levels) ? raw.levels : []).filter(id => typeof id === "string" && scene.levels?.has?.(id));
  const finalLevels = levels.length ? levels : (scene.levels?.size > 1 && scene.initialLevel?.id ? [scene.initialLevel.id] : []);
  const rawElev = raw.elevation && typeof raw.elevation === "object" ? raw.elevation : null;
  let elevation;
  if (rawElev) {
    const eb = rawElev.bottom === null || rawElev.bottom === undefined ? null : (finite(rawElev.bottom) ? rawElev.bottom : null);
    const et = rawElev.top === null || rawElev.top === undefined ? null : (finite(rawElev.top) ? rawElev.top : null);
    if ((eb ?? -Infinity) <= (et ?? Infinity)) elevation = { bottom: eb, top: et };
  }
  // Цвет пользователя по сокету приходит числом (Color — наследник Number), а из окна — строкой «#rrggbb»
  const asCss = c => /^#[0-9a-f]{6}$/i.test(c) ? c
    : (Number.isInteger(c) && c >= 0 && c <= 0xffffff ? `#${c.toString(16).padStart(6, "0")}` : null);
  const color = asCss(raw.color) ?? game.users.get(userId)?.color?.css ?? "#ff6400";
  return {
    name: text(raw.name, 100) || "Зона",
    color,
    shapes,
    ...(finalLevels.length ? { levels: finalLevels } : {}),
    ...(elevation ? { elevation } : {}),
    visibility: visibilities.includes(raw.visibility) ? raw.visibility : (CONST.REGION_VISIBILITY?.ALWAYS ?? 2),
    highlightMode: raw.highlightMode === "shapes" ? "shapes" : "coverage",
    displayMeasurements: raw.displayMeasurements !== false,
    ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE, [userId]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
    flags: {
      core: { MeasuredTemplate: true },
      vedmak: { zone: {
        actorUuid: typeof z.actorUuid === "string" ? z.actorUuid : null,
        itemName: text(z.itemName),
        instant: !!z.instant,
        instantAt: z.instant && !z.combatId
          ? (finite(z.instantAt, { min: 1e12, max: 1e15 }) ? z.instantAt : Date.now())
          : null,
        combatId: typeof z.combatId === "string" ? z.combatId : null,
        until: finite(z.until, { min: 0, max: 1e6 }) ? z.until : null,
        expiresAt: finite(z.expiresAt, { min: 0, max: 1e12 }) ? z.expiresAt : null,
        rounds: finite(z.rounds, { min: 0, max: 1e6 }) ? z.rounds : null,
        maintain: typeof z.maintain === "string" ? z.maintain : null,
        ...(typeof z.itemId === "string" ? { itemId: z.itemId } : {}),
        ...(typeof z.repeat === "boolean" ? { repeat: z.repeat } : {}),
        ...(typeof z.key === "string" ? { key: z.key.slice(0, 32) } : {}),
        ...(typeof z.reqKey === "string" ? { reqKey: z.reqKey.slice(0, 32) } : {}),
        ...(finite(z.createdRound, { min: 0, max: 1e6 }) ? { createdRound: z.createdRound } : {}),
        // Аура, замедление Ирдена, запрет магии и ловушка следопыта — по белому списку
        ...trustedZoneExtras(z)
      } }
    }
  };
}

registerGMHandler("createZone", async ({ sceneId, data }, userId) => {
  const user = game.users.get(userId);
  const scene = game.scenes.get(sceneId);
  const actor = resolveActor(data?.flags?.vedmak?.zone?.actorUuid);
  if (!user || !scene || !userOwnsAny(userId, actor)) return;
  if (!user.isGM && scene.getUserLevel(user) < CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED) return;
  const clean = cleanRegionData(data, scene, userId);
  if (!clean) return console.warn(`vedmak | отклонена область от ${user.name ?? userId}`);
  const [region] = await scene.createEmbeddedDocuments("Region", [clean]);
  const zone = clean.flags.vedmak.zone;
  if (region && zone.instant && !zone.combatId) scheduleRemoval(region);
});

registerGMHandler("moveZone", async ({ sceneId, regionId, shape }, userId) => {
  const scene = game.scenes.get(sceneId);
  const region = scene?.regions?.get(regionId);
  if (!region?.flags?.vedmak?.zone) return;
  if (!userOwnsAny(userId, resolveActor(region.flags.vedmak.zone.actorUuid))) return;
  const clean = cleanShape(shape, game.users.get(userId)?.isGM ? Infinity : maxZonePx(scene));
  if (!clean) return;
  await region.update({ shapes: [clean] });
});

registerGMHandler("deleteZones", async ({ sceneId, ids }, userId) => {
  const scene = game.scenes.get(sceneId);
  if (!scene || !Array.isArray(ids)) return 0;
  // Игрок снимает только свои зоны
  const own = ids.map(id => scene.regions.get(id)).filter(r => r?.flags?.vedmak?.zone
    && userOwnsAny(userId, resolveActor(r.flags.vedmak.zone.actorUuid)));
  if (!own.length) return 0;
  await safeDeleteRegions(scene, own.map(r => r.id));
  return own.length;
});

/* --------------------------------- Цели --------------------------------- */

/** Точки токена: центр и восемь точек по краю — «хотя бы краем в зоне». */
function tokenPoints(token) {
  const b = token.bounds ?? { x: token.x, y: token.y, width: token.w, height: token.h };
  const elevation = Number(token.document?._source?.elevation ?? token.document?.elevation) || 0;
  const pad = 0.1;
  const xs = [b.x + b.width * pad, b.x + b.width / 2, b.x + b.width * (1 - pad)];
  const ys = [b.y + b.height * pad, b.y + b.height / 2, b.y + b.height * (1 - pad)];
  return xs.flatMap(x => ys.map(y => ({ x, y, elevation })));
}

/** Попадает ли точка в фигуру (своя геометрия: круг, конус, прямоугольник, эллипс, многоугольник). */
function inShape(shape, p) {
  if (!shape) return false;
  switch (shape.type) {
    case "circle":
    case "cone": {
      const dx = p.x - shape.x;
      const dy = p.y - shape.y;
      const dist = Math.hypot(dx, dy);
      if (dist > shape.radius + 0.5) return false;
      if (shape.type !== "cone" || dist < 0.5) return true;
      const diff = Math.atan2(dy, dx) - toRad(shape.rotation ?? 0);
      const norm = Math.atan2(Math.sin(diff), Math.cos(diff));
      return Math.abs(norm) <= toRad(shape.angle ?? 53.13) / 2 + 1e-6;
    }
    case "rectangle": {
      const w = Number(shape.width) || 0;
      const h = Number(shape.height) || 0;
      if (w <= 0 || h <= 0) return false;
      const dx = p.x - shape.x;
      const dy = p.y - shape.y;
      const rot = -toRad(shape.rotation ?? 0);
      const cos = Math.cos(rot), sin = Math.sin(rot);
      const lx = dx * cos - dy * sin;
      const ly = dx * sin + dy * cos;
      const ax = Number(shape.anchorX) || 0;
      const ay = Number(shape.anchorY) || 0;
      return lx >= -ax * w - 0.5 && lx <= (1 - ax) * w + 0.5
        && ly >= -ay * h - 0.5 && ly <= (1 - ay) * h + 0.5;
    }
    case "ellipse": {
      const rx = Number(shape.radiusX) || 0;
      const ry = Number(shape.radiusY) || 0;
      if (rx <= 0 || ry <= 0) return false;
      const dx = p.x - shape.x;
      const dy = p.y - shape.y;
      const rot = -toRad(shape.rotation ?? 0);
      const cos = Math.cos(rot), sin = Math.sin(rot);
      const lx = dx * cos - dy * sin;
      const ly = dx * sin + dy * cos;
      return (lx / (rx + 0.5)) ** 2 + (ly / (ry + 0.5)) ** 2 <= 1;
    }
    case "polygon": {
      const pts = shape.points;
      if (!Array.isArray(pts) || pts.length < 6) return false;
      let inside = false;
      for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
        const xi = pts[i], yi = pts[i + 1];
        const xj = pts[j], yj = pts[j + 1];
        const hit = ((yi > p.y) !== (yj > p.y))
          && (p.x < ((xj - xi) * (p.y - yi)) / ((yj - yi) || 1e-12) + xi);
        if (hit) inside = !inside;
      }
      return inside;
    }
    default:
      return false;
  }
}

/** Проверка точки самой областью Foundry, если умеет; иначе своя геометрия. */
function tester(shape, region) {
  if (typeof region?.testPoint === "function") {
    return p => {
      try {
        const elevation = Number.isFinite(p.elevation) ? p.elevation : 0;
        const r = region.testPoint({ x: p.x, y: p.y, elevation });
        return typeof r === "boolean" ? r : inShape(shape, p);
      } catch {
        return inShape(shape, p);
      }
    };
  }
  return p => inShape(shape, p);
}

/** Кого зона может задеть: не заклинатель, не павший; скрытых ведущим токенов игрок не видит — и зона их не выдаёт. */
function eligible(t, exclude, showHidden, region = null, levelId = null) {
  if (!t.actor || t === exclude) return false;
  if (t.document.hidden && !showHidden) return false;
  if (region) {
    if (!docInLevel(region, tokenLevelId(t.document))) return false;
  } else if (levelId && (canvas?.scene?.levels?.size ?? 0) > 1) {
    if (tokenLevelId(t.document) !== levelId) return false;
  }
  return !t.actor.statuses?.has(CONFIG.specialStatusEffects.DEFEATED);
}

/**
 * Токены в зоне (без заклинателя) на холсте.
 * Учитывает принадлежность токена этажам области (`region.includedInLevel`) или явному `levelId` (при разбросе бомбы без локального region).
 * @returns {Token[]}
 */
export function zoneTokens(shape, { region = null, exclude = null, showHidden = game.user.isGM, levelId = null } = {}) {
  const effLvl = levelId ?? (region?.levels?.size === 1 ? [...region.levels][0] : canvas?.level?.id ?? null);
  const pick = test => canvas.tokens.placeables.filter(t => eligible(t, exclude, showHidden, region, effLvl) && tokenPoints(t).some(test));
  if (!region) return pick(p => inShape(shape, p));
  const byRegion = pick(tester(shape, region));
  // На многоуровневой сцене 2D-фоллбек запрещён: если по высоте/этажу никого нет, значит цели действительно вне зоны
  if (region.parent?.levels?.size > 1) return byRegion;
  const own = pick(p => inShape(shape, p));
  return byRegion.length || !own.length ? byRegion : own;
}

/** Точки документа токена (центр + 8 по краю) без зависимости от `token.object` (работает на любом этаже сцены). */
export function tokenDocPoints(td, overrideAt = null) {
  const scene = td.parent;
  const gs = Number(scene?.grid?.size) || 100;
  const w = (Number(td.width) || 1) * gs;
  const h = (Number(td.height) || 1) * gs;
  const x0 = Number(overrideAt?.x ?? td.object?.x ?? td._source?.x ?? td.x) || 0;
  const y0 = Number(overrideAt?.y ?? td.object?.y ?? td._source?.y ?? td.y) || 0;
  const elevation = Number(overrideAt?.elevation ?? tokenElevation(td)) || 0;
  const pad = 0.1;
  const xs = [x0 + w * pad, x0 + w / 2, x0 + w * (1 - pad)];
  const ys = [y0 + h * pad, y0 + h / 2, y0 + h * (1 - pad)];
  return xs.flatMap(x => ys.map(y => ({ x, y, elevation })));
}

/**
 * Токены (TokenDocument) в живой области Region по всей сцене — работает независимо от того, какой этаж
 * или сцену сейчас просматривает клиент ведущего! Всегда проверяет `region.includedInLevel(td.level)`.
 * @returns {TokenDocument[]}
 */
export function zoneTokensInScene(scene, region, { excludeActorUuid = null, showHidden = false } = {}) {
  const shape = region?.shapes?.[0];
  if (!scene || !region || !shape) return [];
  const defeatedId = CONFIG.specialStatusEffects?.DEFEATED ?? "dead";
  const out = [];
  for (const td of scene.tokens ?? []) {
    const a = td.actor;
    if (!a || !["character", "monster"].includes(a.type)) continue;
    if (excludeActorUuid && a.uuid === excludeActorUuid) continue;
    if (td.hidden && !showHidden) continue;
    if (a.statuses?.has(defeatedId)) continue;
    const lvlId = tokenLevelId(td);
    if (!docInLevel(region, lvlId)) continue;
    if (tokenDocPoints(td).some(p => pointInZone(region, p, lvlId))) out.push(td);
  }
  return out;
}

/** Точка в зоне с проверкой этажа (`levelId`) и высоты (на одноуровневой сцене — запас к тесту v14). */
export function pointInZone(region, p, levelId = null) {
  const shape = region?.shapes?.[0];
  if (!shape) return false;
  if (levelId && !docInLevel(region, levelId)) return false;
  if (tester(shape, region)(p)) return true;
  if (!(region.parent?.levels?.size > 1) && region.shapes.length === 1 && !shape.hole
    && ["circle", "cone", "rectangle", "ellipse", "polygon"].includes(shape.type)) {
    return inShape(shape, p);
  }
  return false;
}

/* ------------------------------ Срок действия ------------------------------ */

export const zonesOf = scene => (scene?.regions ?? []).filter(r => r.flags?.vedmak?.zone);

/** Начало хода: снять мгновенные и истёкшие зоны этого актора (не трогая зоны с активным maintainOptional до решения о продлении). */
export async function expireZonesForTurn(actor, combat) {
  const scene = combat?.scene ?? canvas?.scene;
  const expired = zonesOf(scene).filter(r => {
    const z = r.flags.vedmak.zone;
    if (z.actorUuid !== actor.uuid) return false;
    if (z.instant) return true;
    if (z.until === null || z.until === undefined || !combat || combat.round < z.until) return false;
    // Если заклинание имеет активный maintainOptional (ждёт кнопки «Продлить»/«Завершить» в этот ход) — не сносим зону заранее
    if (z.itemId && actor.effects?.some(e => e.active && e.flags?.vedmak?.maintainOptional?.itemId === z.itemId)) {
      return false;
    }
    return true;
  });
  if (!expired.length) return [];
  await removeZones(expired);
  return [`Зоны сняты: ${expired.map(r => r.name).join(", ")}.`];
}

/** Конец поддержания: снять зоны этого заклинания. */
export async function expireMaintainedZones(actor, itemId) {
  const scenes = game.scenes.filter(s => zonesOf(s).length);
  const regions = scenes.flatMap(s => zonesOf(s).filter(r => {
    const z = r.flags.vedmak.zone;
    return z.actorUuid === actor.uuid && z.maintain === itemId;
  }));
  await removeZones(regions);
}

/** Конец боя: снять все зоны с отсчётом раундов и мгновенные. */
export async function expireCombatZones(combat) {
  const regions = game.scenes.contents.flatMap(s => zonesOf(s).filter(r => {
    const z = r.flags.vedmak.zone;
    return z.combatId === combat.id && (z.instant || z.until !== null);
  }));
  await removeZones(regions);
}

/** Снятие зон по событиям: конец поддержания и конец боя (у активного ведущего). */
export function registerZoneHooks() {
  Hooks.on("canvasReady", () => {
    if (!game.users.activeGM?.isSelf) return;
    const now = Date.now();
    const stale = [];
    for (const r of zonesOf(canvas?.scene)) {
      const z = r.flags?.vedmak?.zone;
      if (!z?.instant || z.combatId || !z.instantAt) continue;
      if (now - z.instantAt > INSTANT_SECONDS * 1000) stale.push(r);
      else scheduleRemoval(r);
    }
    if (stale.length) removeZones(stale).catch(err => console.error("vedmak | очистка мгновенных зон", err));
  });
  Hooks.on("deleteRegion", region => {
    const t = scheduledTimers.get(region?.id);
    if (t) { clearTimeout(t); scheduledTimers.delete(region.id); }
  });
  Hooks.on("deleteActiveEffect", effect => {
    const maintain = effect.flags?.vedmak?.maintain;
    if (!maintain || effect.parent?.documentName !== "Actor" || !game.users.activeGM?.isSelf) return;
    expireMaintainedZones(effect.parent, maintain.itemId).catch(err => console.error("vedmak | зоны", err));
  });
  Hooks.on("deleteCombat", combat => {
    if (!game.users.activeGM?.isSelf) return;
    expireCombatZones(combat).catch(err => console.error("vedmak | зоны", err));
  });
  // Зоны со сроком во времени мира (поставлены вне боя): без лишних аллокаций на каждом тике
  Hooks.on("updateWorldTime", worldTime => {
    if (!game.users.activeGM?.isSelf) return;
    let expired = null;
    for (const s of game.scenes) {
      if (!s.regions?.size) continue;
      for (const r of s.regions) {
        const at = r.flags?.vedmak?.zone?.expiresAt;
        if (at !== null && at !== undefined && worldTime >= at) (expired ??= []).push(r);
      }
    }
    if (expired) removeZones(expired).catch(err => console.error("vedmak | зоны", err));
  });
}
