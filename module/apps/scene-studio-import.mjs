// Импорт 2.0 многоэтажных карт (PNG/WebP/JPG/WebM/MP4 и Universal Battlemap .dd2vtt/.uvtt с клиентским WebP-сжатием),
// склейка нескольких существующих сцен Foundry в этажи одной и полноценный мигратор старого модуля Levels / Wall Height → v14.

import { SYSTEM_ID } from "../util.mjs";
import {
  SCENE_LAYERS, setLevelIndoor, nextLevelElevation, tokenLevelId, levelBaseElevation,
  syncSurfaceHolesForStairs, countLayerDocsOnLevel
} from "../core/levels.mjs";
import { runWithSceneUndo } from "./scene-workshop-undo.mjs";

const EDGE_SENSE = () => CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES ?? { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40 };
const EDGE_MOVE = () => CONST.EDGE_MOVEMENT_TYPES ?? CONST.WALL_MOVEMENT_TYPES ?? { NONE: 0, NORMAL: 20 };

/* -------------------------------------------------------------------------- */
/*  Парсер Universal Battlemap (.dd2vtt / .uvtt) + упрощение полилиний стен    */
/* -------------------------------------------------------------------------- */

function parseDd2vttColor(raw) {
  if (!raw) return "#ffd89b";
  const s = String(raw).trim().replace(/^#/, "");
  if (s.length === 8) return `#${s.slice(2)}`;
  if (s.length === 6) return `#${s}`;
  return "#ffd89b";
}

/** Упростить ломаную линию алгоритмом Дугласа–Пекера (снимает 30–60% лишних коллинеарных стен Dungeondraft). */
function simplifyPoints(pts, tol = 1.6) {
  if (!Array.isArray(pts) || pts.length <= 2) return pts ?? [];
  const perpDist = (p, a, b) => {
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
    return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
  };
  let maxD = 0, idx = 0;
  const first = pts[0], last = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDist(pts[i], first, last);
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD > tol) {
    const left = simplifyPoints(pts.slice(0, idx + 1), tol);
    const right = simplifyPoints(pts.slice(idx), tol);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

export function parseDd2vtt(jsonText) {
  const data = typeof jsonText === "string" ? JSON.parse(jsonText) : jsonText;
  if (!data || typeof data !== "object" || !data.resolution) {
    throw new Error("Некорректный формат .dd2vtt / .uvtt (отсутствует поле resolution).");
  }
  const ppg = Number(data.resolution.pixels_per_grid) || 140;
  const originX = Number(data.resolution.map_origin?.x) || 0;
  const originY = Number(data.resolution.map_origin?.y) || 0;
  const sizeX = Number(data.resolution.map_size?.x) || 20;
  const sizeY = Number(data.resolution.map_size?.y) || 20;
  const walls = Array.isArray(data.line_of_sight) ? data.line_of_sight : [];
  const objectWalls = Array.isArray(data.objects_line_of_sight) ? data.objects_line_of_sight : [];
  const segCount = walls.reduce((s, p) => s + Math.max(0, (p?.length || 0) - 1), 0)
    + objectWalls.reduce((s, p) => s + (p?.length || 0), 0);

  return {
    ppg,
    originX,
    originY,
    sizeX,
    sizeY,
    pixelWidth: Math.round(sizeX * ppg),
    pixelHeight: Math.round(sizeY * ppg),
    imageBase64: typeof data.image === "string" ? data.image : "",
    walls,
    objectWalls,
    portals: Array.isArray(data.portals) ? data.portals : [],
    lights: Array.isArray(data.lights) ? data.lights : [],
    segmentCount: segCount
  };
}

/** Сконвертировать данные .dd2vtt в массивы Wall и AmbientLight для конкретного v14 Level. */
export function dd2vttToDocuments(parsed, scene, levelDoc, { simplifyWalls = true, windowAsProximity = true } = {}) {
  const rect = scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width || parsed.pixelWidth, height: scene.height || parsed.pixelHeight };
  const scaleX = rect.width / Math.max(1, parsed.sizeX);
  const scaleY = rect.height / Math.max(1, parsed.sizeY);
  const toX = gx => Math.round(rect.x + (Number(gx) - parsed.originX) * scaleX);
  const toY = gy => Math.round(rect.y + (Number(gy) - parsed.originY) * scaleY);
  const baseElev = levelBaseElevation(scene, levelDoc);
  const gridDist = Number(scene.grid?.distance) || 2;
  const ES = EDGE_SENSE();
  const EM = EDGE_MOVE();

  const walls = [];
  const pushPolyline = (rawPts, opts = {}, closeLoop = false) => {
    if (!Array.isArray(rawPts) || rawPts.length < 2) return;
    let pts = rawPts.map(p => ({ x: toX(p.x), y: toY(p.y) }));
    if (closeLoop && pts.length >= 3) {
      const f = pts[0], l = pts[pts.length - 1];
      if (Math.hypot(l.x - f.x, l.y - f.y) >= 2) pts.push({ x: f.x, y: f.y });
    }
    if (simplifyWalls && pts.length > 2) pts = simplifyPoints(pts, 1.8);
    for (let i = 0; i < pts.length - 1; i++) {
      const x1 = pts[i].x, y1 = pts[i].y;
      const x2 = pts[i + 1].x, y2 = pts[i + 1].y;
      if (Math.hypot(x2 - x1, y2 - y1) < 2) continue;
      walls.push({
        c: [x1, y1, x2, y2],
        levels: [levelDoc.id],
        move: EM.NORMAL,
        sight: ES.NORMAL,
        light: ES.NORMAL,
        sound: ES.NORMAL,
        ...opts
      });
    }
  };

  for (const poly of parsed.walls) pushPolyline(poly, {}, false);
  // В Dungeondraft objects_line_of_sight — замкнутые контуры колонн/деревьев/валунов (LIMITED = 10!)
  for (const poly of parsed.objectWalls) {
    pushPolyline(poly, { sight: ES.LIMITED, light: ES.LIMITED }, true);
  }
  for (const portal of parsed.portals) {
    const b = portal.bounds;
    if (!Array.isArray(b) || b.length < 2) continue;
    const x1 = toX(b[0].x), y1 = toY(b[0].y);
    const x2 = toX(b[1].x), y2 = toY(b[1].y);
    if (Math.hypot(x2 - x1, y2 - y1) < 2) continue;
    const isWindow = portal.closed === false && portal.rotation !== undefined && !portal.freestanding;
    walls.push({
      c: [x1, y1, x2, y2],
      levels: [levelDoc.id],
      door: isWindow ? (CONST.WALL_DOOR_TYPES?.NONE ?? 0) : (CONST.WALL_DOOR_TYPES?.DOOR ?? 1),
      ds: portal.closed === false ? (CONST.WALL_DOOR_STATES?.OPEN ?? 1) : (CONST.WALL_DOOR_STATES?.CLOSED ?? 0),
      move: EM.NORMAL,
      sight: isWindow ? (windowAsProximity ? ES.PROXIMITY : ES.NONE) : ES.NORMAL,
      light: isWindow ? ES.NONE : ES.NORMAL,
      sound: ES.NORMAL,
      ...(isWindow && windowAsProximity ? { threshold: { sight: 2, light: null, sound: null, attenuation: true } } : {}),
      ...(!isWindow ? { doorSound: "woodCreaky" } : {})
    });
  }

  const lights = [];
  for (const l of parsed.lights) {
    const pos = l.position;
    if (!pos) continue;
    const rangeCells = Math.max(0.5, Number(l.range) || 3);
    const dim = Math.round(rangeCells * gridDist * 10) / 10;
    const bright = Math.round(dim * 0.5 * 10) / 10;
    lights.push({
      x: toX(pos.x),
      y: toY(pos.y),
      elevation: baseElev + 1,
      levels: [levelDoc.id],
      config: {
        dim,
        bright,
        color: parseDd2vttColor(l.color),
        alpha: Math.max(0.1, Math.min(0.9, (Number(l.intensity) || 1) * 0.35)),
        shadows: l.shadows !== false ? 0.4 : 0
      }
    });
  }

  return { walls, lights };
}

/* -------------------------------------------------------------------------- */
/*  Загрузка изображений (+ клиентская перекодировка PNG → WebP для Radmin!)   */
/* -------------------------------------------------------------------------- */

function getFilePickerCls() {
  return foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
}

function base64ToBlob(base64) {
  const clean = base64.replace(/^data:[^;]+;base64,/, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
  const isWebp = bytes[0] === 0x52 && bytes[1] === 0x49;
  const mime = isPng ? "image/png" : isWebp ? "image/webp" : "image/jpeg";
  const ext = isPng ? "png" : isWebp ? "webp" : "jpg";
  return { blob: new Blob([bytes], { type: mime }), ext };
}

/** Сжать растровую картинку (PNG/JPG Blob) в WebP на клиенте — уменьшает вес .dd2vtt в 5–10 раз. */
async function transcodeBlobToWebP(blob, quality = 0.85) {
  try {
    if (!blob || blob.type === "image/webp" || blob.type.startsWith("video/")) return null;
    if (typeof globalThis.createImageBitmap !== "function") return null;
    const bmp = await globalThis.createImageBitmap(blob);
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext("2d");
    ctx.drawImage(bmp, 0, 0);
    bmp.close?.();
    const out = await new Promise(res => c.toBlob(b => res(b), "image/webp", quality));
    return (out && out.type === "image/webp" && out.size < blob.size) ? out : null;
  } catch {
    return null;
  }
}

/** Загрузить File или base64-картинку в `worlds/<id>/vedmak-maps` через Foundry FilePicker. */
export async function uploadMapAsset(fileOrBase64, rawName, { compressWebp = true } = {}) {
  const FP = getFilePickerCls();
  const folder = `worlds/${game.world.id}/vedmak-maps`;
  try { await FP.createDirectory("data", folder, {}); } catch { /* папка уже существует */ }

  const safeBase = String(rawName || "floor")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9а-яА-ЯёЁ_-]+/g, "_")
    .slice(0, 48) || "floor";
  const stamp = Date.now().toString(36).slice(-4);

  let file;
  if (typeof fileOrBase64 === "string") {
    const { blob, ext } = base64ToBlob(fileOrBase64);
    const webp = compressWebp ? await transcodeBlobToWebP(blob, 0.85) : null;
    file = webp
      ? new File([webp], `${safeBase}_${stamp}.webp`, { type: "image/webp" })
      : new File([blob], `${safeBase}_${stamp}.${ext}`, { type: blob.type });
  } else {
    const isImg = (fileOrBase64.type || "").startsWith("image/") && fileOrBase64.type !== "image/webp";
    const webp = compressWebp && isImg ? await transcodeBlobToWebP(fileOrBase64, 0.85) : null;
    if (webp) {
      file = new File([webp], `${safeBase}_${stamp}.webp`, { type: "image/webp" });
    } else {
      const ext = (fileOrBase64.name?.split(".").pop() || "webp").toLowerCase();
      file = new File([fileOrBase64], `${safeBase}_${stamp}.${ext}`, { type: fileOrBase64.type || "image/webp" });
    }
  }
  const resp = await FP.upload("data", folder, file, {}, { notify: false });
  return resp?.path ?? null;
}

export async function importMultiFloorEntries(scene, entries, {
  stepHeight = 4,
  seeBelow = true,
  indoor = true,
  importWalls = true,
  importLights = true,
  createSurfaces = false,
  compressWebp = true,
  fitScene = false,
  replaceEmpty = false
} = {}) {
  if (!scene || !entries?.length || !game.user?.isGM) return { levels: 0, walls: 0, lights: 0 };
  const span = Math.max(1, Number(stepHeight) || 4);

  // Опционально подгоняем размеры и сетку сцены под первый .dd2vtt
  const firstParsed = entries.find(e => e.dd2vtt)?.dd2vtt ?? null;
  if (fitScene && firstParsed) {
    await scene.update({
      width: firstParsed.pixelWidth,
      height: firstParsed.pixelHeight,
      "grid.size": Math.max(50, Math.round(firstParsed.ppg)),
      padding: 0,
      shiftX: 0,
      shiftY: 0
    });
  }

  const oldLevels = [...scene.levels.sorted];
  const emptyOldIds = [];
  if (replaceEmpty && oldLevels.length === 1) {
    const only = oldLevels[0];
    const hasDocs = SCENE_LAYERS.some(m => countLayerDocsOnLevel(scene, m.collection, only.id, { includeAllLevels: false }) > 0);
    if (!hasDocs && !only.background?.src) emptyOldIds.push(only.id);
  }

  const auto = nextLevelElevation(scene, 1);
  let cursor = emptyOldIds.length ? 0 : (Number.isFinite(auto.bottom) ? auto.bottom : 0);
  let sortCursor = auto.sort ?? CONST.SORT_INTEGER_DENSITY;
  let prevId = emptyOldIds.length ? null : (scene.levels.sorted.at(-1)?.id ?? null);

  let levelsCreated = 0;
  let wallsCreated = 0;
  let lightsCreated = 0;
  let firstCreatedId = null;

  for (let i = 0; i < entries.length; i++) {
    const ent = entries[i];
    const parsed = ent.dd2vtt ?? null;
    let bgPath = ent.path || null;
    if (!bgPath && parsed?.imageBase64) {
      bgPath = await uploadMapAsset(parsed.imageBase64, ent.name || `floor_${i + 1}`, { compressWebp });
    } else if (!bgPath && ent.file) {
      bgPath = await uploadMapAsset(ent.file, ent.name || ent.file.name, { compressWebp });
    }

    const vis = (seeBelow && prevId) ? [prevId] : [];
    const [lvl] = await scene.createEmbeddedDocuments("Level", [{
      name: String(ent.name || `Этаж ${i + 1}`).trim(),
      elevation: { bottom: cursor, top: cursor + span },
      sort: sortCursor,
      visibility: { levels: vis },
      ...(bgPath ? { background: { src: bgPath } } : {})
    }]);
    cursor += span;
    sortCursor += CONST.SORT_INTEGER_DENSITY;
    if (!lvl) continue;

    levelsCreated++;
    if (!firstCreatedId) firstCreatedId = lvl.id;
    if (ent.indoor ?? indoor) await setLevelIndoor(lvl, true, { withRegion: true });

    if (parsed) {
      const { walls, lights } = dd2vttToDocuments(parsed, scene, lvl, { simplifyWalls: true });
      if (importWalls && walls.length) {
        await scene.createEmbeddedDocuments("Wall", walls);
        wallsCreated += walls.length;
      }
      if (importLights && lights.length) {
        await scene.createEmbeddedDocuments("AmbientLight", lights);
        lightsCreated += lights.length;
      }
    }

    if (createSurfaces && i > 0) {
      const rect = scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width || 2000, height: scene.height || 2000 };
      const [surf] = await scene.createEmbeddedDocuments("Region", [{
        name: `Пол: ${lvl.name}`,
        color: "#d69a5c",
        levels: [lvl.id],
        elevation: { bottom: lvl._source.elevation.bottom, top: lvl._source.elevation.top },
        visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
        shapes: [{ type: "rectangle", x: rect.x, y: rect.y, width: rect.width, height: rect.height }],
        behaviors: [{
          name: "Пол", type: "defineSurface", disabled: false,
          system: { placement: "bottom", light: true, sight: true, sound: true, move: true, occlusion: true, exposure: true, culling: false }
        }]
      }]);
      if (surf) await syncSurfaceHolesForStairs(scene, surf);
    }

    prevId = lvl.id;
  }

  if (emptyOldIds.length && firstCreatedId) {
    await scene.update({ initialLevel: firstCreatedId });
    await scene.deleteEmbeddedDocuments("Level", emptyOldIds);
  }
  if (firstCreatedId) await scene.view({ level: firstCreatedId });
  return { levels: levelsCreated, walls: wallsCreated, lights: lightsCreated };
}

/* -------------------------------------------------------------------------- */
/*  Склейка нескольких существующих сцен Foundry в этажи одной сцены           */
/* -------------------------------------------------------------------------- */

/** Объединить выбранные сцены мира в этажи текущей сцены (снизу вверх) с переносом фонов и всех 8 слоёв. */
export async function mergeScenesIntoLevels(targetScene, sourceSceneIds = [], {
  stepHeight = 4, seeBelow = true, createSurfaces = true
} = {}) {
  if (!targetScene || !game.user?.isGM) return { levels: 0, docs: 0 };
  const sources = sourceSceneIds.map(id => game.scenes.get(id)).filter(s => s && s.id !== targetScene.id);
  if (!sources.length) return { levels: 0, docs: 0 };

  const span = Math.max(1, Number(stepHeight) || 4);
  const auto = nextLevelElevation(targetScene, 1);
  let cursor = Number.isFinite(auto.bottom) ? auto.bottom : 0;
  let sortCursor = auto.sort ?? CONST.SORT_INTEGER_DENSITY;
  let prevId = targetScene.levels.sorted.at(-1)?.id ?? null;
  const tgtRect = targetScene.dimensions?.sceneRect ?? { x: 0, y: 0, width: targetScene.width || 2000, height: targetScene.height || 2000 };

  let levelsCreated = 0;
  let docsCopied = 0;
  let firstId = null;

  await runWithSceneUndo(targetScene, `Склейка ${sources.length} сцен в этажи`, ["Level", "Token", "Tile", "Drawing", "Wall", "AmbientLight", "AmbientSound", "Region", "Note"], async () => {
    for (let i = 0; i < sources.length; i++) {
      const src = sources[i];
      const srcLvl = src.initialLevel ?? src.levels?.sorted?.[0] ?? null;
      const srcRect = src.dimensions?.sceneRect ?? { x: 0, y: 0, width: src.width || tgtRect.width, height: src.height || tgtRect.height };
      const dx = tgtRect.x - srcRect.x;
      const dy = tgtRect.y - srcRect.y;

      const vis = (seeBelow && (i > 0 || prevId) && prevId) ? [prevId] : [];
      const [created] = await targetScene.createEmbeddedDocuments("Level", [{
        name: src.name || `Этаж ${i + 1}`,
        elevation: { bottom: cursor, top: cursor + span },
        sort: sortCursor,
        visibility: { levels: vis },
        background: foundry.utils.deepClone(srcLvl?._source?.background ?? src._source?.background ?? {}),
        foreground: foundry.utils.deepClone(srcLvl?._source?.foreground ?? src._source?.foreground ?? {}),
        textures: foundry.utils.deepClone(srcLvl?._source?.textures ?? {})
      }]);
      const baseNew = cursor;
      cursor += span;
      sortCursor += CONST.SORT_INTEGER_DENSITY;
      if (!created) continue;
      levelsCreated++;
      if (!firstId) firstId = created.id;

      const srcBase = srcLvl ? levelBaseElevation(src, srcLvl) : 0;
      const dZ = baseNew - srcBase;

      for (const meta of SCENE_LAYERS) {
        const col = src[meta.collection];
        if (!col?.size) continue;
        const creates = [];
        for (const d of col) {
          if (d.flags?.[SYSTEM_ID]?.weatherShelter || d.flags?.[SYSTEM_ID]?.levelDarkness) continue;
          const obj = d.toObject();
          delete obj._id;
          if (meta.singleLevel) {
            obj.level = created.id;
            obj.elevation = (Number(obj.elevation) || 0) + dZ;
          } else {
            obj.levels = [created.id];
            if (meta.hasElev && Number.isFinite(Number(obj.elevation))) obj.elevation = Number(obj.elevation) + dZ;
            if (meta.hasElevRange && obj.elevation) {
              obj.elevation = { bottom: created._source.elevation.bottom, top: created._source.elevation.top };
            }
          }
          if (meta.docName === "Wall" && Array.isArray(obj.c)) {
            obj.c = [Math.round(obj.c[0] + dx), Math.round(obj.c[1] + dy), Math.round(obj.c[2] + dx), Math.round(obj.c[3] + dy)];
          } else if (meta.docName === "Region" && Array.isArray(obj.shapes)) {
            for (const sh of obj.shapes) {
              if (Number.isFinite(sh.x)) sh.x = Math.round(sh.x + dx);
              if (Number.isFinite(sh.y)) sh.y = Math.round(sh.y + dy);
              if (Array.isArray(sh.points)) {
                for (let k = 0; k < sh.points.length; k += 2) {
                  sh.points[k] = Math.round(sh.points[k] + dx);
                  sh.points[k + 1] = Math.round(sh.points[k + 1] + dy);
                }
              }
            }
          } else if (Number.isFinite(obj.x) && Number.isFinite(obj.y)) {
            obj.x = Math.round(obj.x + dx);
            obj.y = Math.round(obj.y + dy);
          }
          creates.push(obj);
        }
        if (creates.length) {
          await targetScene.createEmbeddedDocuments(meta.docName, creates);
          docsCopied += creates.length;
        }
      }

      if (createSurfaces && i > 0) {
        await targetScene.createEmbeddedDocuments("Region", [{
          name: `Пол: ${created.name}`,
          color: "#d69a5c",
          levels: [created.id],
          elevation: { bottom: created._source.elevation.bottom, top: created._source.elevation.top },
          visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
          shapes: [{ type: "rectangle", x: tgtRect.x, y: tgtRect.y, width: tgtRect.width, height: tgtRect.height }],
          behaviors: [{
            name: "Пол", type: "defineSurface", disabled: false,
            system: { placement: "bottom", light: true, sight: true, sound: true, move: true, occlusion: true, exposure: true, culling: false }
          }]
        }]);
      }

      prevId = created.id;
    }
  });

  if (firstId) await targetScene.view({ level: firstId });
  return { levels: levelsCreated, docs: docsCopied };
}

/* -------------------------------------------------------------------------- */
/*  Мигратор карт со старого модуля Levels / Wall Height (v11–v13 → v14)       */
/* -------------------------------------------------------------------------- */

function readLegacyRange(doc) {
  const lf = doc?.flags?.levels;
  const wh = doc?.flags?.["wall-height"];
  const rawBot = lf?.rangeBottom ?? wh?.bottom;
  const rawTop = lf?.rangeTop ?? wh?.top;
  const b = rawBot === null || rawBot === undefined || rawBot === "" ? null : Number(rawBot);
  const t = rawTop === null || rawTop === undefined || rawTop === "" ? null : Number(rawTop);
  if (Number.isFinite(b) || Number.isFinite(t)) {
    return { bottom: Number.isFinite(b) ? b : null, top: Number.isFinite(t) ? t : null };
  }
  return null;
}

export function detectLegacyLevelsData(scene) {
  if (!scene) return { found: false, bands: [], docCount: 0, drawingStairs: 0, byLayer: {} };
  const bandMap = new Map();
  const addBand = (bottom, top, name = "") => {
    const b = Number.isFinite(Number(bottom)) ? Number(bottom) : 0;
    const t = Number.isFinite(Number(top)) ? Number(top) : (b + 10);
    if (t <= b) return;
    const key = `${b}:${t}`;
    if (!bandMap.has(key)) bandMap.set(key, { bottom: b, top: t, name: String(name || "").trim() });
    else if (name && !bandMap.get(key).name) bandMap.get(key).name = String(name).trim();
  };

  const rawSceneLevels = scene.flags?.levels?.sceneLevels;
  if (Array.isArray(rawSceneLevels)) {
    for (const row of rawSceneLevels) {
      if (Array.isArray(row) && row.length >= 2) addBand(Number(row[0]), Number(row[1]), row[2] ?? "");
      else if (row && typeof row === "object") addBand(row.bottom, row.top, row.name ?? "");
    }
  }

  const byLayer = {};
  let docCount = 0;
  let drawingStairs = 0;
  for (const meta of SCENE_LAYERS) {
    if (meta.singleLevel) continue;
    let cnt = 0;
    for (const d of scene[meta.collection] ?? []) {
      const dm = meta.docName === "Drawing" ? Number(d.flags?.levels?.drawingMode) : 0;
      if ([1, 2, 3, 20, 21, 22].includes(dm)) drawingStairs++;
      const r = readLegacyRange(d);
      if (!r) continue;
      cnt++;
      docCount++;
      if (r.bottom !== null && r.top !== null && r.top > r.bottom) addBand(r.bottom, r.top);
      else if (r.bottom !== null && r.top === null) addBand(r.bottom, r.bottom + 10);
    }
    if (cnt) byLayer[meta.label] = cnt;
  }

  const bands = [...bandMap.values()]
    .sort((a, b) => a.bottom - b.bottom || a.top - b.top)
    .map((b, i) => ({ ...b, name: b.name || `Ярус ${i + 1} (${b.bottom}–${b.top})` }));

  return {
    found: bands.length > 0 || docCount > 0 || drawingStairs > 0,
    bands,
    docCount,
    drawingStairs,
    byLayer
  };
}

/**
 * Конвертировать найденные данные старого модуля `levels` / `wall-height` в нативные `Level` v14,
 * перенести Drawing-лестницы в `changeLevel` и (при `cleanFlags = true`) очистить старые флаги.
 */
export async function migrateLegacyLevels(scene, { cleanFlags = true } = {}) {
  if (!scene || !game.user?.isGM) return { levelsCreated: 0, docsUpdated: 0, stairsCreated: 0 };
  const scan = detectLegacyLevelsData(scene);
  if (!scan.found) return { levelsCreated: 0, docsUpdated: 0, stairsCreated: 0 };

  const existing = [...scene.levels.sorted];
  // Сужаем безразмерный стартовый этаж [-Infinity, Infinity] до границ базового яруса, чтобы он не поглотил 100% мигрируемых документов и токенов
  const isUnbounded = l => !Number.isFinite(l._source?.elevation?.bottom) && !Number.isFinite(l._source?.elevation?.top);
  let clampedStarter = false;
  if (scan.bands.length && existing.length === 1 && isUnbounded(existing[0])) {
    const starter = existing[0];
    const baseBand = scan.bands.find(b => b.bottom <= 0 && b.top > 0) ?? scan.bands[0];
    const baseIdx = scan.bands.indexOf(baseBand);
    const patch = {
      elevation: { bottom: baseBand.bottom, top: baseBand.top },
      sort: (baseIdx + 1) * CONST.SORT_INTEGER_DENSITY
    };
    const rawName = String(starter.name ?? "").trim();
    if (!rawName || /^(level|этаж)\s*1$/i.test(rawName)) patch.name = baseBand.name;
    await starter.update(patch);
    clampedStarter = true;
  }

  const currentLevels = [...scene.levels.sorted];
  let sortCursor = (currentLevels.at(-1)?.sort ?? 0) + CONST.SORT_INTEGER_DENSITY;
  let levelsCreated = 0;
  let prevLevelId = null;

  for (let i = 0; i < scan.bands.length; i++) {
    const band = scan.bands[i];
    const match = currentLevels.find(l => l._source.elevation.bottom === band.bottom && l._source.elevation.top === band.top);
    if (match) {
      prevLevelId = match.id;
      continue;
    }
    const targetSort = clampedStarter ? (i + 1) * CONST.SORT_INTEGER_DENSITY : sortCursor;
    const [created] = await scene.createEmbeddedDocuments("Level", [{
      name: band.name,
      elevation: { bottom: band.bottom, top: band.top },
      sort: targetSort,
      visibility: { levels: prevLevelId ? [prevLevelId] : [] }
    }]);
    sortCursor = Math.max(sortCursor, targetSort) + CONST.SORT_INTEGER_DENSITY;
    if (created) {
      levelsCreated++;
      prevLevelId = created.id;
    }
  }

  const allLevels = [...scene.levels.sorted];
  const finiteLevels = allLevels.filter(l => Number.isFinite(l.elevation.bottom) || Number.isFinite(l.elevation.top));
  const candidateLevels = finiteLevels.length ? finiteLevels : allLevels;
  const matchLevelsForRange = (b, t) => {
    const lo = b ?? -Infinity;
    const hi = t ?? Infinity;
    const hits = candidateLevels.filter(l => l.elevation.top > lo && l.elevation.bottom < hi);
    return hits.length ? hits.map(l => l.id) : [];
  };

  let docsUpdated = 0;
  let stairsCreated = 0;
  const stairRegionsToCreate = [];

  for (const meta of SCENE_LAYERS) {
    if (meta.singleLevel) continue;
    const upd = [];
    for (const d of scene[meta.collection] ?? []) {
      const r = readLegacyRange(d);
      const dm = meta.docName === "Drawing" ? Number(d.flags?.levels?.drawingMode) : 0;
      if (meta.docName === "Drawing" && [2, 3, 20, 21, 22].includes(dm) && r) {
        const ids = matchLevelsForRange(r.bottom, r.top);
        if (ids.length >= 2) {
          const sw = Number(d.shape?.width) || 100;
          const sh = Number(d.shape?.height) || 100;
          stairRegionsToCreate.push({
            name: d.text || "Лестница (Legacy)",
            color: "#5ec7d4",
            levels: ids,
            elevation: { bottom: r.bottom, top: r.top },
            visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
            shapes: [{ type: "rectangle", x: Math.round(d.x), y: Math.round(d.y), width: Math.round(sw), height: Math.round(sh) }],
            behaviors: [{ name: "Смена этажа", type: "changeLevel", disabled: false, system: { movementActions: ["walk", "climb"] } }]
          });
        }
      }
      if (!r && !cleanFlags) continue;
      const patch = { _id: d.id };
      let changed = false;
      if (r) {
        const ids = matchLevelsForRange(r.bottom, r.top);
        if (ids.length) {
          patch.levels = ids;
          if (meta.hasElev && Number.isFinite(r.bottom)) patch.elevation = r.bottom;
          changed = true;
        }
      }
      if (cleanFlags && (d.flags?.levels || d.flags?.["wall-height"])) {
        if (d.flags?.levels) patch["flags.levels"] = _del;
        if (d.flags?.["wall-height"]) patch["flags.wall-height"] = _del;
        changed = true;
      }
      if (changed) upd.push(patch);
    }
    if (upd.length) {
      await scene.updateEmbeddedDocuments(meta.docName, upd);
      docsUpdated += upd.length;
    }
  }

  if (stairRegionsToCreate.length) {
    const made = await scene.createEmbeddedDocuments("Region", stairRegionsToCreate);
    stairsCreated = made.length;
  }

  const tokUpd = [];
  for (const t of scene.tokens ?? []) {
    const e = Number(t._source?.elevation ?? t.elevation) || 0;
    const hit = candidateLevels.find(l => e >= l.elevation.bottom && e < l.elevation.top)
      ?? candidateLevels.find(l => e >= l.elevation.bottom && e <= l.elevation.top);
    if (hit && tokenLevelId(t) !== hit.id) {
      tokUpd.push({ _id: t.id, level: hit.id });
    }
  }
  if (tokUpd.length) {
    await scene.updateEmbeddedDocuments("Token", tokUpd, { animate: false });
    docsUpdated += tokUpd.length;
  }

  if (cleanFlags && scene.flags?.levels) {
    await scene.update({ "flags.levels": _del });
  }

  return { levelsCreated, docsUpdated, stairsCreated };
}
