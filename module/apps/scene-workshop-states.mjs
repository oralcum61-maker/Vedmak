// Режиссёр атмосферы и «Состояния сцены» (Scene States / Слепки) с дружбой с Календарём (Фаза 3).
// — 8 готовых пресетов атмосферы Ведьмака (Полдень, Закат, Лунная ночь, Кромешная тьма, Гроза, Туман, Пожар, Сопряжение).
// — Снятие и переключение пользовательских слепков текущей сцены (environment + weather + fog + playlist + свет/тайлы/двери/звуки).
// — Совместимость с module/calendar/scene-sync.mjs: явный тумблер следования календарю и автопауза при ручной режиссуре.

import { SYSTEM_ID } from "../util.mjs";
import { syncScene } from "../calendar/scene-sync.mjs";
import { runWithSceneUndo } from "./scene-workshop-undo.mjs";

/** 8 встроенных состояний атмосферы в стиле «Ведьмака». */
export const WITCHER_SCENE_STATES = Object.freeze([
  {
    key: "noon", label: "Полдень", icon: "fa-solid fa-sun", color: "#e6c36e",
    environment: { darknessLevel: 0, globalLight: { enabled: true, bright: false, luminosity: 0 }, base: { hue: 0.1, intensity: 0.05, luminosity: 0.05, saturation: 0, shadows: 0 }, dark: { hue: 0.62, intensity: 0.25, luminosity: -0.2, saturation: -0.1, shadows: 0 } },
    weather: ""
  },
  {
    key: "dusk", label: "Рассвет / Закат", icon: "fa-solid fa-cloud-sun", color: "#e08558",
    environment: { darknessLevel: 0.42, globalLight: { enabled: true, bright: false, luminosity: -0.1 }, base: { hue: 0.06, intensity: 0.35, luminosity: -0.05, saturation: 0.12, shadows: 0.15 }, dark: { hue: 0.08, intensity: 0.3, luminosity: -0.25, saturation: 0.05, shadows: 0.2 } },
    weather: ""
  },
  {
    key: "moonlight", label: "Лунная ночь", icon: "fa-solid fa-moon", color: "#8cb4e8",
    environment: { darknessLevel: 0.78, globalLight: { enabled: false }, base: { hue: 0.6, intensity: 0.15, luminosity: -0.1, saturation: -0.15, shadows: 0.1 }, dark: { hue: 0.61, intensity: 0.48, luminosity: -0.28, saturation: -0.15, shadows: 0.2 } },
    weather: ""
  },
  {
    key: "pitchDark", label: "Кромешная тьма", icon: "fa-solid fa-circle-half-stroke", color: "#5f657a",
    environment: { darknessLevel: 0.98, globalLight: { enabled: false }, base: { hue: 0.62, intensity: 0.1, luminosity: -0.2, saturation: -0.3, shadows: 0.2 }, dark: { hue: 0.65, intensity: 0.2, luminosity: -0.55, saturation: -0.4, shadows: 0.35 } },
    weather: ""
  },
  {
    key: "storm", label: "Ливень и гроза", icon: "fa-solid fa-cloud-bolt", color: "#6f98bd",
    environment: { darknessLevel: 0.68, globalLight: { enabled: false }, base: { hue: 0.58, intensity: 0.25, luminosity: -0.18, saturation: -0.25, shadows: 0.2 }, dark: { hue: 0.59, intensity: 0.42, luminosity: -0.35, saturation: -0.3, shadows: 0.25 } },
    weather: "rainStorm"
  },
  {
    key: "fog", label: "Густой туман", icon: "fa-solid fa-smog", color: "#9eb3b8",
    environment: { darknessLevel: 0.52, globalLight: { enabled: true, bright: false, luminosity: -0.15 }, base: { hue: 0.52, intensity: 0.22, luminosity: 0.06, saturation: -0.45, shadows: 0 }, dark: { hue: 0.54, intensity: 0.28, luminosity: -0.15, saturation: -0.5, shadows: 0 } },
    weather: "vedmakDrizzle"
  },
  {
    key: "fire", label: "Пожар / Осада", icon: "fa-solid fa-fire", color: "#d95b38",
    environment: { darknessLevel: 0.62, globalLight: { enabled: false }, base: { hue: 0.04, intensity: 0.55, luminosity: -0.05, saturation: 0.25, shadows: 0.25 }, dark: { hue: 0.03, intensity: 0.5, luminosity: -0.25, saturation: 0.2, shadows: 0.3 } },
    weather: "autumnLeaves"
  },
  {
    key: "conjunction", label: "Сопряжение Сфер", icon: "fa-solid fa-wand-sparkles", color: "#b787f0",
    environment: { darknessLevel: 0.72, globalLight: { enabled: false }, base: { hue: 0.78, intensity: 0.42, luminosity: -0.1, saturation: 0.2, shadows: 0.2 }, dark: { hue: 0.76, intensity: 0.55, luminosity: -0.25, saturation: 0.25, shadows: 0.25 } },
    weather: "vedmakWind"
  }
]);

/** Список пользовательских слепков состояний на данной сцене. */
export function getSavedSceneStates(scene) {
  const raw = scene?.getFlag?.(SYSTEM_ID, "states");
  return Array.isArray(raw) ? raw : [];
}

/** Включена ли синхронизация сцены с календарём «Ведьмака». */
export function isSceneCalendarSynced(scene) {
  return !!scene && scene.getFlag?.(SYSTEM_ID, "calendar") !== false;
}

/** Включить или поставить на паузу следование сцены календарю (при включении сразу синхронизирует). */
export async function setSceneCalendarSync(scene, follow) {
  if (!scene || !game.user?.isGM) return false;
  await scene.setFlag(SYSTEM_ID, "calendar", !!follow);
  if (follow) await syncScene(scene, { force: true });
  return !!follow;
}

/** Снять полный слепок текущего состояния сцены (атмосфера, погода, туман, музыка, свет, тайлы, двери, звуки). */
export async function captureSceneState(scene, name, { includeObjects = true } = {}) {
  if (!scene || !game.user?.isGM) return null;
  const label = String(name || "").trim() || `Слепок ${getSavedSceneStates(scene).length + 1}`;
  const entry = {
    id: foundry.utils.randomID(),
    label,
    environment: foundry.utils.deepClone(scene._source?.environment ?? {}),
    weather: scene.weather ?? "",
    fogColors: foundry.utils.deepClone(scene._source?.fog?.colors ?? {}),
    playlist: scene._source?.playlist ?? null,
    playlistSound: scene._source?.playlistSound ?? null,
    objects: null
  };
  if (includeObjects) {
    entry.objects = {
      lights: Object.fromEntries([...(scene.lights ?? [])].map(l => [l.id, !!l.hidden])),
      tiles: Object.fromEntries([...(scene.tiles ?? [])].map(t => [t.id, !!t.hidden])),
      sounds: Object.fromEntries([...(scene.sounds ?? [])].map(s => [s.id, !!s.hidden])),
      doors: Object.fromEntries([...(scene.walls ?? [])].filter(w => Number(w.door) > 0).map(w => [w.id, Number(w.ds) || 0]))
    };
  }
  const next = [...getSavedSceneStates(scene), entry];
  await scene.setFlag(SYSTEM_ID, "states", next);
  return entry;
}

/** Удалить сохранённый слепок состояния сцены. */
export async function deleteSceneState(scene, stateId) {
  if (!scene || !stateId || !game.user?.isGM) return false;
  const next = getSavedSceneStates(scene).filter(s => s.id !== stateId);
  await scene.setFlag(SYSTEM_ID, "states", next);
  return true;
}

/**
 * Плавно применить встроенный пресет (по `key`) или сохранённый слепок сцены (по `id` или объекту).
 * При `pauseCalendar = true` автоматически отключает автоперезапись календарём.
 */
export async function applySceneState(scene, stateOrKey, { pauseCalendar = true, animateMs = 1800 } = {}) {
  if (!scene || !game.user?.isGM) return false;
  const st = typeof stateOrKey === "string"
    ? (WITCHER_SCENE_STATES.find(s => s.key === stateOrKey) ?? getSavedSceneStates(scene).find(s => s.id === stateOrKey))
    : stateOrKey;
  if (!st) return false;

  const docsToTrack = ["Scene"];
  if (st.objects) docsToTrack.push("AmbientLight", "Tile", "AmbientSound", "Wall");

  await runWithSceneUndo(scene, `Состояние сцены «${st.label}»`, docsToTrack, async () => {
    const patch = {};
    if (st.environment) patch.environment = foundry.utils.deepClone(st.environment);
    if ("weather" in st) {
      const eff = st.weather || "";
      patch.weather = !eff || CONFIG.weatherEffects?.[eff] ? eff : "";
    }
    if (st.fogColors && (st.fogColors.explored || st.fogColors.unexplored)) {
      patch["fog.colors"] = foundry.utils.deepClone(st.fogColors);
    }
    if ("playlist" in st) patch.playlist = st.playlist;
    if ("playlistSound" in st) patch.playlistSound = st.playlistSound;
    if (pauseCalendar && isSceneCalendarSynced(scene)) {
      patch[`flags.${SYSTEM_ID}.calendar`] = false;
    }
    if (Object.keys(patch).length) {
      await scene.update(patch, animateMs > 0 ? { animateDarkness: animateMs } : {});
    }

    if (st.objects) {
      const lUpd = Object.entries(st.objects.lights ?? {})
        .filter(([id, h]) => scene.lights.has(id) && !!scene.lights.get(id).hidden !== !!h)
        .map(([_id, hidden]) => ({ _id, hidden: !!hidden }));
      if (lUpd.length) await scene.updateEmbeddedDocuments("AmbientLight", lUpd);

      const tUpd = Object.entries(st.objects.tiles ?? {})
        .filter(([id, h]) => scene.tiles.has(id) && !!scene.tiles.get(id).hidden !== !!h)
        .map(([_id, hidden]) => ({ _id, hidden: !!hidden }));
      if (tUpd.length) await scene.updateEmbeddedDocuments("Tile", tUpd);

      const sUpd = Object.entries(st.objects.sounds ?? {})
        .filter(([id, h]) => scene.sounds.has(id) && !!scene.sounds.get(id).hidden !== !!h)
        .map(([_id, hidden]) => ({ _id, hidden: !!hidden }));
      if (sUpd.length) await scene.updateEmbeddedDocuments("AmbientSound", sUpd);

      const dUpd = Object.entries(st.objects.doors ?? {})
        .filter(([id, ds]) => scene.walls.has(id) && Number(scene.walls.get(id).ds) !== Number(ds))
        .map(([_id, ds]) => ({ _id, ds: Number(ds) || 0 }));
      if (dUpd.length) await scene.updateEmbeddedDocuments("Wall", dUpd);
    }

    // Если в слепке задан трек/плейлист — запускаем его плавно
    if (st.playlist) {
      const pl = game.playlists?.get(st.playlist);
      const snd = st.playlistSound ? pl?.sounds?.get(st.playlistSound) : null;
      if (snd && !snd.playing) pl.playSound(snd).catch(() => {});
      else if (pl && !st.playlistSound && !pl.playing) pl.playAll().catch(() => {});
    }
  });
  return true;
}
