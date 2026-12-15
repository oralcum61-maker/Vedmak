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
      { key: "hit", label: "Попадание" },
      { key: "hit-crit", label: "Критический удар" },
      { key: "parry", label: "Парирование" },
      { key: "block", label: "Блок щитом" },
      { key: "armor-hit", label: "Удар по латам" },
      { key: "miss", label: "Промах / свист" },
      { key: "bow", label: "Выстрел лука" },
      { key: "crossbow", label: "Арбалет" },
      { key: "arrow-hit", label: "Удар стрелы" },
      { key: "reload", label: "Перезарядка" },
      { key: "grapple", label: "Захват / борьба" },
      { key: "sword-draw", label: "Обнажить сталь" },
      { key: "blood", label: "Кровь / рана" },
      { key: "death", label: "Повержен" }
    ]
  },
  {
    id: "monsters", label: "Чудовища, звери и угроза", icon: "fa-skull",
    pads: [
      { key: "monster-roar", label: "Рёв чудовища" },
      { key: "monster-bite", label: "Укус" },
      { key: "monster-claw", label: "Когти" },
      { key: "wolf-howl", label: "Волчий вой" },
      { key: "crow-caw", label: "Карканье ворона" },
      { key: "wings-flap", label: "Взмах крыльев" },
      { key: "fury", label: "Стук сердца" },
      { key: "medallion-hum", label: "Дрожь медальона" },
      { key: "trap-snap", label: "Щелчок капкана" },
      { key: "bomb", label: "Взрыв бомбы" },
      { key: "harvest", label: "Разделка туши" }
    ]
  },
  {
    id: "magic", label: "Магия, Знаки и порталы", icon: "fa-wand-sparkles",
    pads: [
      { key: "aard", label: "Знак Аард" },
      { key: "igni", label: "Знак Игни" },
      { key: "quen", label: "Знак Квен" },
      { key: "axii", label: "Знак Аксий" },
      { key: "yrden", label: "Знак Ирден" },
      { key: "spell", label: "Заклинание" },
      { key: "hex", label: "Порча / проклятие" },
      { key: "ritual", label: "Ритуал" },
      { key: "portal", label: "Открытие портала" },
      { key: "teleport", label: "Телепортация" },
      { key: "thunder-strike", label: "Удар молнии / гром" },
      { key: "glass-shatter", label: "Звон стекла / склянки" },
      { key: "ghost-wail", label: "Вой призрака" }
    ]
  },
  {
    id: "tavern", label: "Таверна, город и звон монет", icon: "fa-beer-mug-empty",
    pads: [
      { key: "tavern-mug", label: "Кружки в таверне" },
      { key: "tavern-dice", label: "Кости в таверне" },
      { key: "crowd-cheer", label: "Клич / тост толпы" },
      { key: "lute-chord", label: "Аккорд лютни" },
      { key: "ui-coin", label: "Звон монет" },
      { key: "coins-pouch", label: "Кошель о стол" },
      { key: "door-heavy", label: "Тяжёлая дверь" },
      { key: "bell-alarm", label: "Набат / колокол" },
      { key: "chains-rattle", label: "Лязг цепей" }
    ]
  },
  {
    id: "world", label: "Дорога, привал и ремесло", icon: "fa-fire",
    pads: [
      { key: "torch-on", label: "Зажечь факел" },
      { key: "torch-off", label: "Потушить огонь" },
      { key: "camp", label: "Костёр / привал" },
      { key: "wind-gust", label: "Порыв ветра" },
      { key: "water-splash", label: "Плеск воды" },
      { key: "map-march", label: "Марш по карте" },
      { key: "horse-gallop", label: "Топот копыт" },
      { key: "lockpick", label: "Отмычка / замок" },
      { key: "chest-open", label: "Скрип сундука" },
      { key: "drink", label: "Выпить эликсир" },
      { key: "oil", label: "Нанести масло" },
      { key: "craft-forge", label: "Кузня / молот" },
      { key: "craft-alch", label: "Алхимия" },
      { key: "craft-rune", label: "Гравировка руны" },
      { key: "equip-weapon", label: "Достать клинок" },
      { key: "equip-armor", label: "Надеть броню" }
    ]
  },
  {
    id: "signals", label: "Фолианты, война и сигналы", icon: "fa-scroll",
    pads: [
      { key: "parchment", label: "Лист пергамента" },
      { key: "tome-cover", label: "Переплёт фолианта" },
      { key: "tome-wax", label: "Слом сургуча" },
      { key: "tome-stone", label: "Каменная плита" },
      { key: "tome-quill", label: "Скрип пера" },
      { key: "arrival", label: "Заставка: прибытие" },
      { key: "chapter-bell", label: "Заставка: гонг главы" },
      { key: "chapter-omen", label: "Заставка: предвестие" },
      { key: "chapter-cello", label: "Заставка: виолончель" },
      { key: "war-horn", label: "Боевой рог" },
      { key: "war-drums", label: "Боевые барабаны" },
      { key: "ui-turn", label: "Смена хода" },
      { key: "ui-success", label: "Успех" },
      { key: "ui-crit", label: "Крит / триумф" },
      { key: "ui-fail", label: "Провал" },
      { key: "ui-fumble", label: "Критическая ошибка" }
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
    position: { width: 840, height: 680 },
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

  #searchQuery = "";
  #localOnly = false;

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
    const totalPads = groups.reduce((s, g) => s + g.pads.length, 0);
    return {
      playlists,
      groups,
      autoCfg: cfg,
      totalPads,
      searchQuery: this.#searchQuery,
      localOnly: this.#localOnly
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    if (!root) return;
    const applyFilter = () => {
      const q = this.#searchQuery.trim().toLowerCase();
      for (const sec of root.querySelectorAll(".vd-sb-group")) {
        let vis = 0;
        for (const pad of sec.querySelectorAll(".vd-sb-pad")) {
          const hay = `${pad.dataset.key || ""} ${pad.textContent || ""}`.toLowerCase();
          const show = !q || hay.includes(q);
          pad.hidden = !show;
          if (show) vis++;
        }
        sec.hidden = q && vis === 0;
      }
    };
    applyFilter();
    if (root.dataset.vdSbBound) return;
    root.dataset.vdSbBound = "1";
    root.addEventListener("input", ev => {
      const inp = ev.target;
      if (inp instanceof HTMLInputElement && inp.name === "sbSearch") {
        this.#searchQuery = String(inp.value ?? "");
        applyFilter();
      }
    });
    root.addEventListener("change", ev => {
      const inp = ev.target;
      if (inp instanceof HTMLInputElement && inp.name === "sbLocalOnly") {
        this.#localOnly = Boolean(inp.checked);
      }
    });
  }

  static #onPlaySfx(_ev, target) {
    const key = target.dataset.key;
    if (!key) return;
    if (this.#localOnly) playSound(key);
    else broadcastGmSound(key);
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
