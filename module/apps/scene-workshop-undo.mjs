// Лёгкий стек отмены и повтора (Undo/Redo на 15 шагов по scene.id) для пакетных операций Мастерской сцен.
// Сохраняет минимальный снимок затронутых документов (Scene, Level и 8 embedded-слоёв) до и после транзакции,
// так как пакетные операции и правки Level в Foundry v14 не попадают в штатный PlaceablesLayer.history.

import { LAYER_BY_DOC } from "../core/levels.mjs";

const MAX_STACK = 15;
const STACKS = new Map(); // sceneId -> { undo: Entry[], redo: Entry[] }

function stackOf(sceneId) {
  if (!sceneId) return null;
  let st = STACKS.get(sceneId);
  if (!st) {
    st = { undo: [], redo: [] };
    STACKS.set(sceneId, st);
  }
  return st;
}

/** Проверить состояние стека Undo/Redo для сцены (для кнопок в шапке Мастерской). */
export function getUndoState(scene) {
  const st = scene?.id ? STACKS.get(scene.id) : null;
  const lastUndo = st?.undo?.at(-1) ?? null;
  const lastRedo = st?.redo?.at(-1) ?? null;
  return {
    canUndo: !!lastUndo,
    canRedo: !!lastRedo,
    undoCount: st?.undo?.length ?? 0,
    redoCount: st?.redo?.length ?? 0,
    undoLabel: lastUndo?.label ?? "",
    redoLabel: lastRedo?.label ?? ""
  };
}

/** Снять плоский снимок указанных коллекций сцены (`"Scene"`, `"Level"`, `"Wall"`, `"Region"`, ...). */
export function snapshotSceneState(scene, docNames = []) {
  if (!scene) return null;
  const snap = { scene: null, docs: {} };
  for (const name of docNames) {
    if (name === "Scene") {
      const calFlag = scene.getFlag?.("vedmak", "calendar");
      snap.scene = {
        width: scene.width,
        height: scene.height,
        padding: scene.padding,
        shiftX: scene.shiftX,
        shiftY: scene.shiftY,
        grid: foundry.utils.deepClone(scene._source?.grid ?? {}),
        environment: foundry.utils.deepClone(scene._source?.environment ?? {}),
        weather: scene.weather ?? "",
        tokenVision: !!scene.tokenVision,
        fog: foundry.utils.deepClone(scene._source?.fog ?? {}),
        initial: foundry.utils.deepClone(scene._source?.initial ?? {}),
        initialLevel: scene._source?.initialLevel ?? null,
        playlist: scene._source?.playlist ?? null,
        playlistSound: scene._source?.playlistSound ?? null,
        transition: foundry.utils.deepClone(scene._source?.transition ?? {}),
        "flags.vedmak.calendar": calFlag === undefined ? undefined : foundry.utils.deepClone(calFlag)
      };
      continue;
    }
    const colName = name === "Level" ? "levels" : LAYER_BY_DOC[name]?.collection;
    const col = colName ? scene[colName] : null;
    if (!col) continue;
    const map = new Map();
    for (const d of col) map.set(d.id, d.toObject());
    snap.docs[name] = map;
  }
  return snap;
}

/** Вычислить компактный diff между двумя снимками (`before` → `after`). */
function computeDiff(before, after) {
  const diff = { sceneBefore: null, sceneAfter: null, ops: [] };
  if (before.scene && after.scene && JSON.stringify(before.scene) !== JSON.stringify(after.scene)) {
    diff.sceneBefore = before.scene;
    diff.sceneAfter = after.scene;
  }
  const names = new Set([...Object.keys(before.docs), ...Object.keys(after.docs)]);
  for (const docName of names) {
    const bm = before.docs[docName] ?? new Map();
    const am = after.docs[docName] ?? new Map();
    const created = [];
    const deleted = [];
    const updatedBefore = [];
    const updatedAfter = [];
    for (const [id, aObj] of am) {
      if (!bm.has(id)) {
        created.push(aObj);
      } else {
        const bObj = bm.get(id);
        if (JSON.stringify(bObj) !== JSON.stringify(aObj)) {
          updatedBefore.push(bObj);
          updatedAfter.push(aObj);
        }
      }
    }
    for (const [id, bObj] of bm) {
      if (!am.has(id)) deleted.push(bObj);
    }
    if (created.length || deleted.length || updatedBefore.length) {
      diff.ops.push({ docName, created, deleted, updatedBefore, updatedAfter });
    }
  }
  return diff;
}

function diffHasChanges(diff) {
  return !!(diff.sceneBefore || diff.ops.length);
}

/**
 * Выполнить асинхронную операцию `fn()` и автоматически записать минимальный Undo-шаг по `docNames`.
 * @returns {Promise<*>} результат `fn()`
 */
export async function runWithSceneUndo(scene, label, docNames, fn) {
  if (!scene || !game.user?.isGM) return fn();
  const before = snapshotSceneState(scene, docNames);
  const res = await fn();
  const after = snapshotSceneState(scene, docNames);
  const diff = computeDiff(before, after);
  if (diffHasChanges(diff)) {
    const st = stackOf(scene.id);
    st.undo.push({ label: String(label || "Действие"), diff, ts: Date.now() });
    if (st.undo.length > MAX_STACK) st.undo.shift();
    st.redo.length = 0;
  }
  return res;
}

const IN_FLIGHT = new Set();

async function applyDocMutations(scene, docName, { toCreate = [], toUpdate = [] }) {
  if (toCreate.length) {
    await scene.createEmbeddedDocuments(docName, foundry.utils.deepClone(toCreate), { keepId: true });
  }
  if (toUpdate.length) {
    const opts = docName === "Token" ? { animate: false } : {};
    const FR = foundry.data?.operators?.ForcedReplacement;
    const cloned = foundry.utils.deepClone(toUpdate);
    if (FR) {
      for (const obj of cloned) {
        obj.flags = typeof FR.create === "function" ? FR.create(obj.flags ?? {}) : new FR(obj.flags ?? {});
      }
    } else {
      opts.recursive = false;
    }
    await scene.updateEmbeddedDocuments(docName, cloned, opts);
  }
}

async function applyDiff(scene, diff, reverse = true) {
  const levelOp = diff.ops.find(op => op.docName === "Level") ?? null;
  const layerOps = diff.ops.filter(op => op.docName !== "Level");

  // Фаза 1: сначала создаём и обновляем этажи (без удаления!), чтобы слои и initialLevel ссылались на живые этажи
  let pendingLevelDeletes = [];
  if (levelOp && scene.levels) {
    const col = scene.levels;
    const toCreate = (reverse ? levelOp.deleted : levelOp.created).filter(d => !col.has(d._id));
    const toUpdate = (reverse ? levelOp.updatedBefore : levelOp.updatedAfter).filter(d => col.has(d._id));
    pendingLevelDeletes = (reverse ? levelOp.created : levelOp.deleted).map(d => d._id);
    await applyDocMutations(scene, "Level", { toCreate, toUpdate });
  }

  // Фаза 2: откатываем все 8 embedded-слоёв, затем обновляем саму сцену (включая initialLevel) ДО удаления этажей
  for (const op of layerOps) {
    const { docName } = op;
    const colName = LAYER_BY_DOC[docName]?.collection;
    const col = colName ? scene[colName] : null;
    if (!col) continue;
    const toDelete = (reverse ? op.created : op.deleted).map(d => d._id).filter(id => col.has(id));
    const toCreate = (reverse ? op.deleted : op.created).filter(d => !col.has(d._id));
    const toUpdate = (reverse ? op.updatedBefore : op.updatedAfter).filter(d => col.has(d._id));
    await applyDocMutations(scene, docName, { toCreate, toUpdate });
    if (toDelete.length) await scene.deleteEmbeddedDocuments(docName, toDelete);
  }

  const scPatch = reverse ? diff.sceneBefore : diff.sceneAfter;
  if (scPatch) {
    const cloned = foundry.utils.deepClone(scPatch);
    if ("flags.vedmak.calendar" in scPatch && scPatch["flags.vedmak.calendar"] === undefined) {
      const FD = foundry.data?.operators?.ForcedDeletion;
      if (FD) cloned["flags.vedmak.calendar"] = typeof FD.create === "function" ? FD.create() : new FD();
      else if (typeof globalThis._del !== "undefined") cloned["flags.vedmak.calendar"] = globalThis._del;
      else delete cloned["flags.vedmak.calendar"];
    }
    await scene.update(cloned);
  }

  // Фаза 3: безопасно удаляем этажи (сперва переключаем initialLevel и видимость других этажей с удаляемых)
  if (pendingLevelDeletes.length && scene.levels) {
    const col = scene.levels;
    const liveDeletes = pendingLevelDeletes.filter(id => col.has(id));
    const safeDel = liveDeletes.slice(0, Math.max(0, col.size - 1));
    if (safeDel.length) {
      const delSet = new Set(safeDel);
      const fallback = [...col.sorted].find(l => !delSet.has(l.id)) ?? [...col].find(l => !delSet.has(l.id));
      if (fallback && delSet.has(scene._source?.initialLevel ?? scene.initialLevel?.id)) {
        await scene.update({ initialLevel: fallback.id });
      }
      // Убираем ссылки на удаляемые этажи из visibility.levels выживающих этажей и с токенов, если их не было в diff
      const visFixes = [];
      for (const lvl of col) {
        if (delSet.has(lvl.id)) continue;
        const vis = lvl._source?.visibility?.levels ?? [];
        if (vis.some(id => delSet.has(id))) {
          visFixes.push({ _id: lvl.id, "visibility.levels": vis.filter(id => !delSet.has(id)) });
        }
      }
      if (visFixes.length) await scene.updateEmbeddedDocuments("Level", visFixes);
      if (fallback && scene.tokens?.size) {
        const tokFixes = [...scene.tokens]
          .filter(t => delSet.has(t._source?.level ?? t.level))
          .map(t => ({ _id: t.id, level: fallback.id }));
        if (tokFixes.length) await scene.updateEmbeddedDocuments("Token", tokFixes, { animate: false });
      }
      await scene.deleteEmbeddedDocuments("Level", safeDel);
    }
  }
}

/** Отменить последнее пакетное действие Мастерской на этой сцене. */
export async function undoSceneAction(scene) {
  if (!scene || !game.user?.isGM || IN_FLIGHT.has(scene.id)) return null;
  const st = stackOf(scene.id);
  const entry = st?.undo?.at(-1);
  if (!entry) return null;
  IN_FLIGHT.add(scene.id);
  try {
    await applyDiff(scene, entry.diff, true);
    const idx = st.undo.lastIndexOf(entry);
    if (idx >= 0) st.undo.splice(idx, 1);
    st.redo.push(entry);
    if (st.redo.length > MAX_STACK) st.redo.shift();
    ui.notifications.info(`Отменено: ${entry.label}`);
    return entry.label;
  } catch (err) {
    console.error("vedmak | undoSceneAction", err);
    ui.notifications.warn("Не удалось полностью откатить действие (часть документов могла быть изменена вручную).");
    return null;
  } finally {
    IN_FLIGHT.delete(scene.id);
  }
}

/** Повторить отменённое действие Мастерской на этой сцене. */
export async function redoSceneAction(scene) {
  if (!scene || !game.user?.isGM || IN_FLIGHT.has(scene.id)) return null;
  const st = stackOf(scene.id);
  const entry = st?.redo?.at(-1);
  if (!entry) return null;
  IN_FLIGHT.add(scene.id);
  try {
    await applyDiff(scene, entry.diff, false);
    const idx = st.redo.lastIndexOf(entry);
    if (idx >= 0) st.redo.splice(idx, 1);
    st.undo.push(entry);
    if (st.undo.length > MAX_STACK) st.undo.shift();
    ui.notifications.info(`Повторено: ${entry.label}`);
    return entry.label;
  } catch (err) {
    console.error("vedmak | redoSceneAction", err);
    ui.notifications.warn("Не удалось повторить действие.");
    return null;
  } finally {
    IN_FLIGHT.delete(scene.id);
  }
}

export function clearSceneUndo(sceneId) {
  if (sceneId) STACKS.delete(sceneId);
}
