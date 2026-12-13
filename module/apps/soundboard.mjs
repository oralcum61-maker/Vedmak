// Аудиопульт ведущего и Soundboard (PLAN 4.363):
// 1) Общий Soundboard ~45 встроенных студийных OGG-звуков (broadcast всем игрокам по сокету!);
// 2) Переключатель плейлистов настроения в 1 клик;
// 3) Автосмена боевой/спокойной музыки при старте и завершении боя (`combatAutoPlaylist`).

import { SYSTEM_ID, refuse } from "../util.mjs";
import { setWorldSetting, broadcast } from "../core/sockets.mjs";
import { playSound, SOUNDS } from "../fx/sounds.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export const AUTO_PLAYLIST_SETTING = "combatAutoPlaylist";

export const SOUNDBOARD_GROUPS = [
  {
    id: "combat", label: "Бой и клинки", icon: "fa-swords",
    pads: [
      { key: "swing", label: "Взмах меча" },
      { key: "swing-heavy", label: "Тяжёлый удар" },
      { key: "parry", label: "Парирование" },
      { key: "block", label: "Блок щитом" },
      { key: "bow", label: "Выстрел лука" },
      { key: "crossbow", label: "Арбалет" },
      { key: "reload", label: "Перезарядка" },
      { key: "grapple", label: "Захват / борьба" },
      { key: "blood", label: "Кровь / рана" },
      { key: "death", label: "Повержен" }
    ]
  },
  {
    id: "monsters", label: "Чудовища и опасность", icon: "fa-skull",
    pads: [
      { key: "monster-roar", label: "Рёв чудовища" },
      { key: "monster-bite", label: "Укус" },
      { key: "monster-claw", label: "Когти" },
      { key: "fury", label: "Стук сердца" },
      { key: "bomb", label: "Взрыв бомбы" },
      { key: "harvest", label: "Разделка туши" }
    ]
  },
  {
    id: "magic", label: "Магия и Знаки", icon: "fa-wand-sparkles",
    pads: [
      { key: "aard", label: "Знак Аард" },
      { key: "igni", label: "Знак Игни" },
      { key: "quen", label: "Знак Квен" },
      { key: "axii", label: "Знак Аксий" },
      { key: "yrden", label: "Знак Ирден" },
      { key: "spell", label: "Заклинание" },
      { key: "hex", label: "Порча / проклятие" },
      { key: "ritual", label: "Ритуал" }
    ]
  },
  {
    id: "world", label: "Мир, таверна и ремесло", icon: "fa-fire",
    pads: [
      { key: "torch-on", label: "Зажечь факел" },
      { key: "torch-off", label: "Потушить огонь" },
      { key: "camp", label: "Костёр / привал" },
      { key: "parchment", label: "Пергамент / письмо" },
      { key: "tavern-mug", label: "Кружки в таверне" },
      { key: "tavern-dice", label: "Кости в таверне" },
      { key: "map-march", label: "Марш по карте" },
      { key: "drink", label: "Выпить эликсир" },
      { key: "oil", label: "Нанести масло" },
      { key: "craft-forge", label: "Кузня / молот" },
      { key: "craft-alch", label: "Алхимия" },
      { key: "craft-rune", label: "Гравировка руны" },
      { key: "equip-weapon", label: "Достать клинок" },
      { key: "equip-armor", label: "Надеть броню" }
    ]
  }
];

export function readAutoPlaylistConfig() {
  try {
    const raw = game.settings.get(SYSTEM_ID, AUTO_PLAYLIST_SETTING);
    if (raw && typeof raw === "object") return foundry.utils.deepClone(raw);
  } catch {}
  return { enabled: false, combatPlaylistId: "", calmPlaylistId: "" };
}

/** Воспроизвести звук из библиотеки системы на ВСЕХ подключённых клиентах (только ГМ). */
export function broadcastGmSound(key, { local = true } = {}) {
  if (!game.user?.isGM) return false;
  if (!(key in SOUNDS)) return false;
  if (local) playSound(key);
  broadcast("gmSound", { key });
  return true;
}

/** Включить плейлист по id или имени (остановив остальные). */
export async function playMoodPlaylist(idOrName, { stopOthers = true } = {}) {
  if (!game.user?.isGM) return null;
  const query = String(idOrName ?? "").trim();
  if (!query) return null;
  const low = query.toLowerCase();
  const pls = [...(game.playlists ?? [])];
  const target = pls.find(p => p.id === query)
    ?? pls.find(p => p.name.toLowerCase() === low)
    ?? pls.find(p => p.name.toLowerCase().includes(low));
  if (!target) return null;
  if (stopOthers) {
    for (const p of pls) {
      if (p.id !== target.id && p.playing) await p.stopAll().catch(() => {});
    }
  }
  await target.playAll().catch(() => {});
  return target;
}

let audioHooksBound = false;
export function registerCombatAudioHooks() {
  if (audioHooksBound) return false;
  audioHooksBound = true;
  Hooks.on("combatStart", async () => {
    if (!game.users.activeGM?.isSelf) return;
    const cfg = readAutoPlaylistConfig();
    if (!cfg.enabled || !cfg.combatPlaylistId) return;
    await playMoodPlaylist(cfg.combatPlaylistId);
  });
  Hooks.on("deleteCombat", async () => {
    if (!game.users.activeGM?.isSelf) return;
    const cfg = readAutoPlaylistConfig();
    if (!cfg.enabled) return;
    if (cfg.calmPlaylistId) await playMoodPlaylist(cfg.calmPlaylistId);
    else if (cfg.combatPlaylistId) {
      const pl = game.playlists?.get(cfg.combatPlaylistId);
      if (pl?.playing) await pl.stopAll().catch(() => {});
    }
  });
  return true;
}

export class SoundboardApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-soundboard",
    classes: ["vedmak", "vd-tool-win", "vd-soundboard"],
    window: { title: "Аудиопульт ведущего", icon: "fa-solid fa-music", resizable: true },
    position: { width: 780, height: 620 },
    actions: {
      playSfx: SoundboardApp.#onPlaySfx,
      togglePlaylist: SoundboardApp.#onTogglePlaylist,
      stopAllPlaylists: SoundboardApp.#onStopAllPlaylists,
      saveAutoConfig: SoundboardApp.#onSaveAutoConfig
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/soundboard.hbs", scrollable: [".vd-sb-scroll"] }
  };

  static open() {
    if (!game.user?.isGM) return refuse("Аудиопульт доступен только ведущему.");
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (existing) { existing.render({ force: true }); existing.bringToFront?.(); return existing; }
    const app = new this();
    app.render({ force: true });
    return app;
  }

  async _prepareContext() {
    const cfg = readAutoPlaylistConfig();
    const playlists = [...(game.playlists ?? [])].map(p => ({
      id: p.id,
      name: p.name,
      playing: Boolean(p.playing),
      count: p.sounds?.size ?? 0,
      isCombat: p.id === cfg.combatPlaylistId,
      isCalm: p.id === cfg.calmPlaylistId
    }));
    const groups = SOUNDBOARD_GROUPS.map(g => ({
      ...g,
      pads: g.pads.filter(p => p.key in SOUNDS)
    }));
    return { playlists, groups, autoCfg: cfg };
  }

  static #onPlaySfx(_ev, target) {
    const key = target.dataset.key;
    if (key) broadcastGmSound(key);
  }

  static async #onTogglePlaylist(_ev, target) {
    const pl = game.playlists?.get(target.dataset.id);
    if (!pl) return;
    if (pl.playing) await pl.stopAll();
    else await playMoodPlaylist(pl.id);
    this.render();
  }

  static async #onStopAllPlaylists() {
    for (const p of game.playlists ?? []) {
      if (p.playing) await p.stopAll().catch(() => {});
    }
    this.render();
  }

  static async #onSaveAutoConfig() {
    const root = this.element;
    const next = {
      enabled: Boolean(root?.querySelector('input[name="autoEnabled"]')?.checked),
      combatPlaylistId: String(root?.querySelector('select[name="combatPl"]')?.value ?? ""),
      calmPlaylistId: String(root?.querySelector('select[name="calmPl"]')?.value ?? "")
    };
    await setWorldSetting(AUTO_PLAYLIST_SETTING, next);
    registerCombatAudioHooks();
    ui.notifications.info("Настройки автомузыки боя сохранены.");
    this.render();
  }
}
