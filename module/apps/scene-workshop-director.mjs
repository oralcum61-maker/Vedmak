// Режиссёр живой сессии: Закладки камеры (с притягиванием партии), Волны подкреплений / Засады
// (связка с Конструктором столкновений + v14 region.spawnTokens), Общий туман войны и Предзагрузка этажей (Фаза 3).

import { SYSTEM_ID } from "../util.mjs";
import { broadcast } from "../core/sockets.mjs";
import { waitCanvasReady, levelBaseElevation, tokenLevelId, documentCenterXY } from "../core/levels.mjs";
import { playSound } from "../fx/sounds.mjs";
import { runWithSceneUndo } from "./scene-workshop-undo.mjs";

/* -------------------------------------------------------------------------- */
/*  Закладки камеры (Camera Bookmarks)                                         */
/* -------------------------------------------------------------------------- */

export function getCameraBookmarks(scene) {
  const raw = scene?.getFlag?.(SYSTEM_ID, "bookmarks");
  return Array.isArray(raw) ? raw : [];
}

/** Сохранить текущий вид камеры холста как закладку на сцене. */
export async function saveCameraBookmark(scene, name) {
  if (!scene || !game.user?.isGM || !canvas?.ready || canvas.scene?.id !== scene.id) return null;
  const list = getCameraBookmarks(scene);
  const label = String(name || "").trim() || `Камера ${list.length + 1}`;
  const entry = {
    id: foundry.utils.randomID(),
    name: label,
    x: Math.round(canvas.stage?.pivot?.x ?? (scene.width / 2)),
    y: Math.round(canvas.stage?.pivot?.y ?? (scene.height / 2)),
    scale: Math.round((Number(canvas.stage?.scale?.x) || 1) * 100) / 100,
    levelId: canvas.level?.id ?? scene.initialLevel?.id ?? null
  };
  await scene.setFlag(SYSTEM_ID, "bookmarks", [...list, entry]);
  return entry;
}

export async function deleteCameraBookmark(scene, bookmarkId) {
  if (!scene || !bookmarkId || !game.user?.isGM) return false;
  const next = getCameraBookmarks(scene).filter(b => b.id !== bookmarkId);
  await scene.setFlag(SYSTEM_ID, "bookmarks", next);
  return true;
}

/** Перейти к закладке камеры (себе и при `pullPlayers = true` — всем игрокам с переходом v14 и пингом). */
export async function goToCameraBookmark(scene, bookmarkId, {
  pullPlayers = false, ping = true, transitionType = ""
} = {}) {
  if (!scene || !bookmarkId || !game.user?.isGM) return false;
  const bm = getCameraBookmarks(scene).find(b => b.id === bookmarkId);
  if (!bm) return false;
  const lvlId = bm.levelId && scene.levels?.has(bm.levelId) ? bm.levelId : null;
  const transition = transitionType && CONFIG.Canvas?.sceneTransitions?.[transitionType]
    ? { type: transitionType, duration: 800 }
    : null;

  if (canvas?.scene?.id !== scene.id || (lvlId && canvas?.level?.id !== lvlId)) {
    await scene.view({ ...(lvlId ? { level: lvlId } : {}), ...(transition ? { transition } : {}) });
    await waitCanvasReady(5000, { sceneId: scene.id, levelId: lvlId });
  }
  await canvas.animatePan({ x: bm.x, y: bm.y, scale: bm.scale || 1, duration: 480 });
  if (ping) canvas.controls?.drawPing?.({ x: bm.x, y: bm.y }, { user: game.user });

  if (pullPlayers) {
    broadcast("cameraPull", {
      sceneId: scene.id,
      levelId: lvlId,
      x: bm.x,
      y: bm.y,
      scale: bm.scale || 1,
      duration: 520,
      ping: !!ping,
      transition
    });
    ui.notifications.info(`Камеры игроков переведены на «${bm.name}».`);
  }
  return true;
}

/** Назначить закладку стартовым видом сцены (`scene.initial` + `scene.initialLevel`). */
export async function setBookmarkAsInitial(scene, bookmarkId) {
  if (!scene || !bookmarkId || !game.user?.isGM) return false;
  const bm = getCameraBookmarks(scene).find(b => b.id === bookmarkId);
  if (!bm) return false;
  const patch = { initial: { x: bm.x, y: bm.y, scale: bm.scale || 1 } };
  if (bm.levelId && scene.levels?.has(bm.levelId)) patch.initialLevel = bm.levelId;
  await runWithSceneUndo(scene, `Стартовый вид «${bm.name}»`, ["Scene"], async () => {
    await scene.update(patch);
  });
  ui.notifications.info(`Стартовый вид сцены установлен по закладке «${bm.name}».`);
  return true;
}

/* -------------------------------------------------------------------------- */
/*  Волны подкреплений / Засады (связка с EncounterBuilder)                    */
/* -------------------------------------------------------------------------- */

export function getSceneWaves(scene) {
  const raw = scene?.getFlag?.(SYSTEM_ID, "waves");
  return Array.isArray(raw) ? raw : [];
}

/** Объединить выделенные на холсте токены в именованную волну засады (опционально скрыв их). */
export async function createWaveFromControlled(scene, name, { hideNow = true } = {}) {
  if (!scene || !game.user?.isGM || !canvas?.ready) return null;
  const docs = (canvas.tokens?.controlled ?? []).map(t => t.document).filter(d => d?.parent?.id === scene.id);
  if (!docs.length) {
    ui.notifications.warn("Выделите токены врагов на карте, чтобы объединить их в волну засады.");
    return null;
  }
  const list = getSceneWaves(scene);
  const label = String(name || "").trim() || `Волна ${list.length + 1}`;
  if (hideNow) {
    const upd = docs.filter(d => !d.hidden).map(d => ({ _id: d.id, hidden: true }));
    if (upd.length) await scene.updateEmbeddedDocuments("Token", upd, { animate: false });
  }
  const entry = {
    id: foundry.utils.randomID(),
    name: label,
    mode: "tokens",
    tokenIds: docs.map(d => d.id),
    levelId: tokenLevelId(docs[0]) ?? canvas.level?.id ?? null,
    triggered: false
  };
  await scene.setFlag(SYSTEM_ID, "waves", [...list, entry]);
  return entry;
}

/** Привязать сохранённый пресет Конструктора столкновений к точке на карте (текущий центр камеры и этаж). */
export async function createWaveFromEncounterPreset(scene, { name = "", presetId } = {}) {
  if (!scene || !presetId || !game.user?.isGM) return null;
  const presets = game.settings.get(SYSTEM_ID, "encounterPresets")?.list ?? [];
  const pre = presets.find(p => p.id === presetId);
  if (!pre) return null;
  const list = getSceneWaves(scene);
  const entry = {
    id: foundry.utils.randomID(),
    name: String(name || pre.name || `Волна ${list.length + 1}`).trim(),
    mode: "preset",
    presetId: pre.id,
    presetName: pre.name,
    x: Math.round(canvas?.stage?.pivot?.x ?? (scene.width / 2)),
    y: Math.round(canvas?.stage?.pivot?.y ?? (scene.height / 2)),
    levelId: canvas?.level?.id ?? scene.initialLevel?.id ?? null,
    triggered: false
  };
  await scene.setFlag(SYSTEM_ID, "waves", [...list, entry]);
  return entry;
}

export async function deleteSceneWave(scene, waveId) {
  if (!scene || !waveId || !game.user?.isGM) return false;
  const next = getSceneWaves(scene).filter(w => w.id !== waveId);
  await scene.setFlag(SYSTEM_ID, "waves", next);
  return true;
}

/** Выпустить волну подкреплений / засаду: раскрывает/спавнит токены, включает в бой, бросает инициативу и наводит камеру. */
export async function triggerSceneWave(scene, waveId, {
  startCombat = true, pan = true, roar = true, sameLevelOnly = true
} = {}) {
  if (!scene || !waveId || !game.user?.isGM) return 0;
  const list = getSceneWaves(scene);
  const wave = list.find(w => w.id === waveId);
  if (!wave) return 0;

  let affected = [];
  if (wave.mode === "tokens") {
    const docs = (wave.tokenIds ?? []).map(id => scene.tokens.get(id)).filter(Boolean);
    if (!docs.length) {
      ui.notifications.warn(`Волна «${wave.name}»: токены уже удалены со сцены.`);
      return 0;
    }
    const toReveal = docs.filter(d => d.hidden).map(d => ({ _id: d.id, hidden: false }));
    if (toReveal.length) await scene.updateEmbeddedDocuments("Token", toReveal, { animate: false });
    affected = docs;

    if (startCombat) {
      let combat = game.combats.find(c => c.scene?.id === scene.id) ?? game.combat;
      if (!combat) combat = await Combat.create({ scene: scene.id, active: true });
      if (combat && !combat.active) await combat.activate();
      const existingIds = new Set(combat.combatants.map(c => c.tokenId));
      const lvl = wave.levelId ?? tokenLevelId(docs[0]);
      const heroes = scene.tokens.filter(t => !t.hidden && t.actor?.type === "character" && t.actor.hasPlayerOwner
        && (!sameLevelOnly || !lvl || tokenLevelId(t) === lvl));
      const toAdd = [...docs, ...heroes]
        .filter(t => t && !existingIds.has(t.id))
        .map(t => ({ tokenId: t.id, sceneId: scene.id, actorId: t.actorId, hidden: false }));
      if (toAdd.length) await combat.createEmbeddedDocuments("Combatant", toAdd);
      const missing = combat.combatants.filter(c => c.initiative === null && !c.isDefeated).map(c => c.id);
      if (missing.length) await combat.rollInitiative(missing);
    }
  } else if (wave.mode === "preset") {
    const presets = game.settings.get(SYSTEM_ID, "encounterPresets")?.list ?? [];
    const pre = presets.find(p => p.id === wave.presetId);
    const entries = pre?.items?.length ? pre.items : pre?.entries;
    if (!entries?.length) {
      ui.notifications.warn(`Пресет столкновения для волны «${wave.name}» не найден.`);
      return 0;
    }
    const { spawnEncounter } = await import("./encounter-builder.mjs");
    affected = await spawnEncounter(entries, {
      scene,
      center: { x: wave.x, y: wave.y },
      levelId: wave.levelId,
      hidden: false,
      startCombat,
      sameLevelOnly
    });
  }

  // Отмечаем волну выпущенной
  const updated = list.map(w => w.id === waveId ? { ...w, triggered: true } : w);
  await scene.setFlag(SYSTEM_ID, "waves", updated);

  if (roar) playSound("monster-roar");
  if (pan && affected.length) {
    const first = affected[0];
    const lvlId = tokenLevelId(first) ?? wave.levelId;
    if (lvlId && canvas?.scene?.id === scene.id && canvas.level?.id !== lvlId) {
      await scene.view({ level: lvlId });
      await waitCanvasReady(4000, { sceneId: scene.id, levelId: lvlId });
    }
    const pt = documentCenterXY(first);
    if (pt && canvas?.animatePan) await canvas.animatePan({ x: pt.x, y: pt.y, duration: 380 });
  }
  ui.notifications.info(`Выпущена волна «${wave.name}» (токенов: ${affected.length}).`);
  return affected.length;
}

/** Найти волну сцены по имени (без учёта регистра и ё/е) и выпустить её. */
export async function spawnSceneWaveByName(scene, name, opts = {}) {
  if (!scene || !game.user?.isGM) return null;
  const norm = s => String(s ?? "").trim().toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ");
  const target = norm(name);
  if (!target) return null;
  const list = getSceneWaves(scene);
  const wave = list.find(w => norm(w?.name) === target)
    ?? list.find(w => norm(w?.name).includes(target));
  if (!wave) return null;
  return triggerSceneWave(scene, wave.id, opts);
}

/* -------------------------------------------------------------------------- */
/*  Туман войны v14 (SHARED / INDIVIDUAL / syncFog) и предзагрузка этажа       */
/* -------------------------------------------------------------------------- */

export async function setSceneFogMode(scene, mode) {
  if (!scene || !game.user?.isGM) return false;
  const m = [0, 1, 2].includes(Number(mode)) ? Number(mode) : 1;
  await scene.update({ "fog.mode": m });
  const names = { 0: "выключен", 1: "личный (у каждого игрока свой)", 2: "общий для всей партии (SHARED)" };
  ui.notifications.info(`Туман войны: ${names[m]}.`);
  return true;
}

export async function syncFogFromUser(fromUserId = null) {
  if (!game.user?.isGM || !canvas?.fog || typeof canvas.fog.sync !== "function") return false;
  const players = game.users.filter(u => !u.isGM && u.active);
  const src = fromUserId ? game.users.get(fromUserId) : (players[0] ?? game.user);
  if (!src) return false;
  const targets = game.users.filter(u => u.id !== src.id && !u.isGM);
  if (!targets.length) {
    ui.notifications.info("Нет других игроков для синхронизации тумана.");
    return false;
  }
  await canvas.fog.sync(src, targets);
  ui.notifications.info(`Разведка тумана от «${src.name}» передана остальным игрокам (${targets.length}).`);
  return true;
}

export async function preloadLevelForAll(scene, levelId) {
  if (!scene || !levelId || !game.user?.isGM) return false;
  const lvl = scene.levels?.get(levelId);
  if (!lvl) return false;
  await game.scenes.preload(scene.id, { level: lvl.id, broadcast: true });
  ui.notifications.info(`Предзагрузка этажа «${lvl.name}» отправлена всем игрокам.`);
  return true;
}
