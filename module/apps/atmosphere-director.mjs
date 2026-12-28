// «Режиссёр атмосферы» — режиссёрский пульт ведущего с разделением игроков по хроникам
// (Хроника 1 / Хроника 2 / … до 8 групп + «Все игроки»):
//   1) Микшер процедурного эмбиента (9 слоёв Web Audio, 8 ведьмачьих пресетов, независимые миксы на каждую хронику);
//   2) Заставки глав и локаций (#vd-title-card) с римской нумерацией по хроникам и авто-датой из календаря мира;
//   3) Медальон и тайные предчувствия (дрожь медальона HUD #vedmak-combat-hud .hm-medal + баннер #vd-medallion-omen).

import { SYSTEM_ID, esc, refuse, motionOn, compareRu } from "../util.mjs";
import { setWorldSetting, broadcast } from "../core/sockets.mjs";
import { registerChatAction } from "../core/chat-actions.mjs";
import { ensureRareCss } from "./lazy-ui.mjs";
import { playSound } from "../fx/sounds.mjs";
import {
  AMBIENT_LAYERS, AMBIENT_LAYER_KEYS, AMBIENT_PRESETS,
  normalizeAmbientLayers, ambientEngine, playMedallionHum
} from "../fx/ambient-engine.mjs";
import { dateOf, holidaysOn } from "../calendar/calendar.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export const ATMO_SETTING = "atmosphereDirector";
export const MAX_CHRONICLE_GROUPS = 8;
const SAVED_CHAPTERS_MAX = 30;

export const CHRONICLE_COLORS = [
  { hex: "#c9a352", label: "Латунь" },
  { hex: "#7f9a6c", label: "Мох Велена" },
  { hex: "#6f94b8", label: "Сталь Скеллиге" },
  { hex: "#b85c44", label: "Киноварь" },
  { hex: "#957cc9", label: "Чары" },
  { hex: "#c48a4c", label: "Янтарь корчмы" },
  { hex: "#5c9c92", label: "Поморская" },
  { hex: "#b8768c", label: "Туссент" }
];

export const CHAPTER_STYLES = {
  engraver: { key: "engraver", label: "Сталь и латунь", hint: "Классическая гравюра Континента" },
  blood:    { key: "blood",    label: "Кровь и пепел",  hint: "Тревога, война, охота на чудовищ" },
  arcane:   { key: "arcane",   label: "Чары и Сфера",   hint: "Магия, руины эльфов, порталы" },
  dawn:     { key: "dawn",     label: "Рассвет",        hint: "Дорога, прибытие в город, передышка" }
};

export const CHAPTER_SOUNDS = {
  arrival:          { key: "arrival",          label: "Прибытие",    icon: "fa-compass" },
  bell:             { key: "bell",             label: "Гонг главы",  icon: "fa-bell" },
  "chapter-omen":   { key: "chapter-omen",     label: "Предвестие",  icon: "fa-moon" },
  "chapter-cello":  { key: "chapter-cello",    label: "Виолончель",  icon: "fa-music" },
  "lute-chord":     { key: "lute-chord",       label: "Лютня",       icon: "fa-guitar" },
  "war-horn":       { key: "war-horn",         label: "Боевой рог",  icon: "fa-bullhorn" },
  "war-drums":      { key: "war-drums",        label: "Барабаны",    icon: "fa-drum" },
  "bell-alarm":     { key: "bell-alarm",       label: "Набат",       icon: "fa-triangle-exclamation" },
  ritual:           { key: "ritual",           label: "Ритуал",      icon: "fa-wand-sparkles" },
  "sword-draw":     { key: "sword-draw",       label: "Клинок",      icon: "fa-sword" },
  "crow-caw":       { key: "crow-caw",         label: "Ворон",       icon: "fa-crow" },
  "thunder-strike": { key: "thunder-strike",   label: "Гром",        icon: "fa-cloud-bolt" },
  "map-march":      { key: "map-march",        label: "Фанфара",     icon: "fa-flag" },
  none:             { key: "none",             label: "Без звука",   icon: "fa-volume-xmark" }
};

export const MEDALLION_THREATS = {
  monster: { key: "monster", label: "Чудовище рядом",       badge: "Чудовище рядом",       icon: "fa-skull",                hint: "Медальон дёргается на звериный след и нечисть" },
  magic:   { key: "magic",   label: "Магия / Место силы",   badge: "Магия рядом",          icon: "fa-wand-sparkles",        hint: "Ровный звон на источник Силы, иллюзию или чары" },
  curse:   { key: "curse",   label: "Проклятие / Порча",    badge: "Проклятие",            icon: "fa-eye",                  hint: "Холодная тяжёлая вибрация тёмного заклятия" },
  danger:  { key: "danger",  label: "Тревога / Засада",     badge: "Опасность",            icon: "fa-triangle-exclamation", hint: "Резкий толчок — чьё-то враждебное присутствие" }
};

export const MEDALLION_INTENSITIES = {
  low:  { key: "low",  label: "Слабая",   hint: "Лёгкая дрожь цепочки" },
  med:  { key: "med",  label: "Сильная",  hint: "Отчётливый звон и рывок" },
  high: { key: "high", label: "Яростная", hint: "Медальон рвётся с груди!" }
};

export const QUICK_OMENS = [
  { threat: "monster", text: "Медальон дрожит. Рядом пахнет озоном и гарью." },
  { threat: "danger",  text: "Волосы на затылке встают дыбом — за вами наблюдают из тени." },
  { threat: "curse",   text: "Цепочка натянулась и похолодела: впереди старое проклятие." },
  { threat: "monster", text: "Серебряная голова зверя дёрнулась — в темноте притаилось чудовище." },
  { threat: "magic",   text: "Воздух звенит от сосредоточенной Силы: рядом скрытый портал или иллюзия." },
  { threat: "danger",  text: "Внезапная тишина. Птицы смолкли, и по ветру тянет свежей кровью." }
];

const VALID_COLORS = new Set(CHRONICLE_COLORS.map(c => c.hex));
const clamp01 = v => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
};
const clampInt = (v, min, max, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
};

/** Преобразовать положительное целое в римское число (1 → I, 14 → XIV). */
export function toRoman(num) {
  let n = clampInt(num, 1, 999, 1);
  const table = [
    [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"],
    [100, "C"], [90, "XC"], [50, "L"], [40, "XL"],
    [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]
  ];
  let out = "";
  for (const [val, sym] of table) {
    while (n >= val) { out += sym; n -= val; }
  }
  return out;
}

/** Дата из календаря Континента + праздник, если он приходится на этот день. */
export function buildCalendarSubtitle() {
  try {
    const d = dateOf();
    const fests = holidaysOn(d.year, d.month, d.day);
    if (fests?.length) return `${d.dateLabel} · ${fests[0].name}`;
    return `${d.dateLabel} · ${d.seasonLabel}`;
  } catch {
    return "";
  }
}

function makeAmbientBlock(presetKey = "campfireNight", raw = null) {
  const pKey = AMBIENT_PRESETS[raw?.preset] ? raw.preset : (AMBIENT_PRESETS[presetKey] ? presetKey : "campfireNight");
  const base = AMBIENT_PRESETS[pKey];
  return {
    playing: Boolean(raw?.playing),
    preset: pKey,
    master: raw && Number.isFinite(Number(raw.master)) ? Math.round(clamp01(raw.master) * 100) / 100 : (base?.master ?? 0.55),
    layers: normalizeAmbientLayers(raw?.layers ?? base?.layers ?? {})
  };
}

function sanitizeColor(hex, idx = 0) {
  const s = String(hex ?? "").trim().toLowerCase();
  if (VALID_COLORS.has(s) || /^#[0-9a-f]{6}$/.test(s)) return s;
  return CHRONICLE_COLORS[idx % CHRONICLE_COLORS.length].hex;
}

function makeChapterDraftBlock(raw = null, chapterNum = 1) {
  const r = raw && typeof raw === "object" ? raw : {};
  return {
    chapter: r.chapter !== undefined ? String(r.chapter).slice(0, 60) : `ГЛАВА ${toRoman(chapterNum)}`,
    title: String(r.title ?? "").slice(0, 120),
    subtitle: String(r.subtitle ?? "").slice(0, 140),
    epigraph: String(r.epigraph ?? "").slice(0, 260),
    style: CHAPTER_STYLES[r.style] ? r.style : "engraver",
    sound: CHAPTER_SOUNDS[r.sound] ? r.sound : "bell",
    duration: clampInt(r.duration, 4, 10, 6)
  };
}

/** Состояние «Режиссёра атмосферы» по умолчанию. */
export function defaultAtmosphereState() {
  return {
    v: 1,
    selectedGroupId: "all",
    allAmbient: makeAmbientBlock("campfireNight"),
    allChapterNum: 1,
    allChapterDraft: makeChapterDraftBlock(null, 1),
    groups: [
      {
        id: "chron1",
        name: "Хроника 1",
        color: "#c9a352",
        userIds: [],
        sceneId: "",
        autoScene: false,
        chapterNum: 1,
        chapterDraft: makeChapterDraftBlock(null, 1),
        ambient: makeAmbientBlock("noisyTavern")
      },
      {
        id: "chron2",
        name: "Хроника 2",
        color: "#7f9a6c",
        userIds: [],
        sceneId: "",
        autoScene: false,
        chapterNum: 1,
        chapterDraft: makeChapterDraftBlock(null, 1),
        ambient: makeAmbientBlock("ancientCrypt")
      }
    ],
    savedChapters: []
  };
}

function sanitizeStore(raw) {
  const def = defaultAtmosphereState();
  if (!raw || typeof raw !== "object") return def;

  const groupsRaw = Array.isArray(raw.groups) ? raw.groups : def.groups;
  const seenIds = new Set();
  const groups = [];
  for (let i = 0; i < groupsRaw.length && groups.length < MAX_CHRONICLE_GROUPS; i++) {
    const g = groupsRaw[i];
    if (!g || typeof g !== "object") continue;
    let id = String(g.id ?? "").trim();
    if (!id || id === "all" || seenIds.has(id)) id = `chron_${foundry.utils.randomID(6)}`;
    seenIds.add(id);
    const userIds = Array.isArray(g.userIds)
      ? [...new Set(g.userIds.map(x => String(x ?? "").trim()).filter(Boolean))]
      : [];
    const cNum = clampInt(g.chapterNum, 1, 999, 1);
    groups.push({
      id,
      name: String(g.name ?? "").trim().slice(0, 40) || `Хроника ${groups.length + 1}`,
      color: sanitizeColor(g.color, groups.length),
      userIds,
      sceneId: String(g.sceneId ?? "").trim(),
      autoScene: Boolean(g.autoScene),
      chapterNum: cNum,
      chapterDraft: makeChapterDraftBlock(g.chapterDraft, cNum),
      ambient: makeAmbientBlock("campfireNight", g.ambient)
    });
  }

  const sel = String(raw.selectedGroupId ?? "all");
  const selectedGroupId = sel === "all" || groups.some(g => g.id === sel) ? sel : "all";

  const savedRaw = Array.isArray(raw.savedChapters) ? raw.savedChapters : [];
  const savedChapters = savedRaw
    .filter(c => c && typeof c === "object" && (c.title || c.chapter))
    .slice(0, SAVED_CHAPTERS_MAX)
    .map(c => ({
      id: String(c.id ?? "").trim() || foundry.utils.randomID(8),
      chapter: String(c.chapter ?? "").trim().slice(0, 60),
      title: String(c.title ?? "").trim().slice(0, 120),
      subtitle: String(c.subtitle ?? "").trim().slice(0, 140),
      epigraph: String(c.epigraph ?? "").trim().slice(0, 260),
      style: CHAPTER_STYLES[c.style] ? c.style : "engraver",
      sound: CHAPTER_SOUNDS[c.sound] ? c.sound : "bell",
      duration: clampInt(c.duration, 4, 10, 6)
    }));

  const allCNum = clampInt(raw.allChapterNum, 1, 999, 1);
  return {
    v: 1,
    selectedGroupId,
    allAmbient: makeAmbientBlock("campfireNight", raw.allAmbient),
    allChapterNum: allCNum,
    allChapterDraft: makeChapterDraftBlock(raw.allChapterDraft, allCNum),
    groups,
    savedChapters
  };
}

/** Безопасное чтение состояния «Режиссёра атмосферы» из настройки мира. */
export function readAtmosphereStore() {
  try {
    const raw = game.settings.get(SYSTEM_ID, ATMO_SETTING);
    if (raw && typeof raw === "object") return sanitizeStore(foundry.utils.deepClone(raw));
  } catch {}
  return defaultAtmosphereState();
}

async function saveAtmosphereStore(next) {
  if (!game.user?.isGM) return null;
  const clean = sanitizeStore(next);
  await setWorldSetting(ATMO_SETTING, clean);
  return clean;
}

/* -------------------------------------------------------------------------- */
/*  Разрешение аудитории / разделение по хроникам                             */
/* -------------------------------------------------------------------------- */

function sceneIdForUser(userId, explicitSceneId = null) {
  if (explicitSceneId) return String(explicitSceneId);
  if (userId && userId === game.user?.id) {
    return String(canvas?.scene?.id || game.user?.viewedScene || "");
  }
  return String(game.users?.get(userId)?.viewedScene || "");
}

/**
 * Определить активную группу/хронику для пользователя:
 * 1) Явное участие в `group.userIds`;
 * 2) Автопривязка по сцене (`group.autoScene && group.sceneId === currentSceneId`);
 * 3) Иначе — общая группа `"all"` (`allAmbient`).
 */
export function resolveGroupForUser(userId, store = readAtmosphereStore(), sceneId = null) {
  const uid = String(userId ?? "");
  const st = store && typeof store === "object" ? store : readAtmosphereStore();
  const groups = Array.isArray(st.groups) ? st.groups : [];

  if (uid) {
    const explicit = groups.find(g => Array.isArray(g.userIds) && g.userIds.includes(uid));
    if (explicit) {
      return {
        id: explicit.id,
        isAll: false,
        group: explicit,
        name: explicit.name,
        color: explicit.color,
        ambient: explicit.ambient
      };
    }
    const sid = sceneIdForUser(uid, sceneId);
    if (sid) {
      const byScene = groups.find(g => g.autoScene && g.sceneId && g.sceneId === sid);
      if (byScene) {
        return {
          id: byScene.id,
          isAll: false,
          group: byScene,
          name: byScene.name,
          color: byScene.color,
          ambient: byScene.ambient
        };
      }
    }
  }
  return {
    id: "all",
    isAll: true,
    group: null,
    name: "Все игроки",
    color: "#c9a352",
    ambient: st.allAmbient
  };
}

/**
 * Список ID пользователей-игроков для выбранной группы:
 * - Для конкретной Хроники: `group.userIds` + игроки на `group.sceneId` при `autoScene` (не закреплённые явно за другой Хроникой).
 * - Для `"all"`:
 *   - при `mode === "all"` (заставки, полный стоп): все не-ГМ пользователи;
 *   - по умолчанию (`mode === "ambient"`): все не-ГМ пользователи, НЕ перекрытые другой активно играющей Хроникой.
 */
export function targetUserIdsForGroup(groupId, store = readAtmosphereStore(), { mode = "ambient", activeOnly = false } = {}) {
  const st = store && typeof store === "object" ? store : readAtmosphereStore();
  const nonGm = [...(game.users ?? [])].filter(u => !u.isGM && (!activeOnly || u.active));

  if (groupId && groupId !== "all") {
    const g = (st.groups ?? []).find(x => x.id === groupId);
    if (!g) return [];
    const validIds = new Set(nonGm.map(u => u.id));
    const out = new Set();
    for (const uid of g.userIds ?? []) {
      if (validIds.has(uid)) out.add(uid);
    }
    if (g.autoScene && g.sceneId) {
      const explicitlyElsewhere = new Set();
      for (const other of st.groups ?? []) {
        if (other.id === g.id) continue;
        for (const uid of other.userIds ?? []) explicitlyElsewhere.add(uid);
      }
      for (const u of nonGm) {
        if (!explicitlyElsewhere.has(u.id) && String(u.viewedScene || "") === g.sceneId) {
          out.add(u.id);
        }
      }
    }
    return [...out];
  }

  if (mode === "all") return nonGm.map(u => u.id);
  return nonGm
    .filter(u => {
      const r = resolveGroupForUser(u.id, st);
      return r.isAll || !r.ambient?.playing;
    })
    .map(u => u.id);
}

/**
 * Список всех Хроник кампании: общая группа `"all"` плюс каждая Хроника из `atmosphereDirector`.
 * Используется в «Режиссёре атмосферы», «Штабе кампании» и «Журнале ведьмака».
 */
export function listChronicles(store = readAtmosphereStore()) {
  const st = store && typeof store === "object" ? store : readAtmosphereStore();
  const nonGmCount = [...(game.users ?? [])].filter(u => !u.isGM).length;
  const groups = Array.isArray(st.groups) ? st.groups : [];
  return [
    {
      id: "all",
      isAll: true,
      name: "Общее",
      color: "#c9a352",
      sceneId: "",
      autoScene: false,
      userIds: [],
      userCount: nonGmCount
    },
    ...groups.map(g => ({
      id: String(g.id),
      isAll: false,
      name: String(g.name || "Хроника"),
      color: String(g.color || "#c9a352"),
      sceneId: String(g.sceneId || ""),
      autoScene: Boolean(g.autoScene),
      userIds: Array.isArray(g.userIds) ? [...g.userIds] : [],
      userCount: Array.isArray(g.userIds) ? g.userIds.length : 0
    }))
  ];
}

/** Метаданные конкретной Хроники (`"all"` при неизвестном или пустом идентификаторе). */
export function chronicleMeta(chronicleId, store = readAtmosphereStore()) {
  const list = listChronicles(store);
  const id = String(chronicleId ?? "").trim();
  if (!id || id === "all") return list[0];
  return list.find(c => c.id === id) ?? list[0];
}

function ambientLabelOf(amb) {
  const preset = AMBIENT_PRESETS[amb?.preset];
  if (preset && amb.preset !== "silence") return preset.label;
  const active = AMBIENT_LAYERS.filter(l => (amb?.layers?.[l.key] ?? 0) > 0.05);
  if (!active.length) return "Тишина";
  return active.slice(0, 2).map(l => l.label).join(" · ");
}

function ambientShortOf(amb) {
  const preset = AMBIENT_PRESETS[amb?.preset];
  if (preset) return preset.short;
  const active = AMBIENT_LAYERS.filter(l => (amb?.layers?.[l.key] ?? 0) > 0.05);
  return active[0]?.label ?? "Микс";
}

/* -------------------------------------------------------------------------- */
/*  Локальный мониторинг ГМ                                                   */
/* -------------------------------------------------------------------------- */

let gmMonitorGroupId = null; // null | "all" | group.id

function applyGmMonitorIfActive(store, groupId, overrideAmbient = null) {
  if (!game.user?.isGM || !gmMonitorGroupId) return;
  if (groupId && gmMonitorGroupId !== groupId) return;
  const targetId = gmMonitorGroupId;
  const grp = targetId === "all" ? null : store.groups.find(g => g.id === targetId);
  if (targetId !== "all" && !grp) {
    gmMonitorGroupId = null;
    ambientEngine.stop();
    return;
  }
  const amb = overrideAmbient ?? (grp ? grp.ambient : store.allAmbient);
  const label = ambientLabelOf(amb);
  const groupName = grp ? `${grp.name} (монитор ГМ)` : "Все игроки (монитор ГМ)";
  ambientEngine.applyState({
    playing: true,
    master: amb.master,
    layers: amb.layers,
    label,
    groupName,
    preset: amb.preset
  });
}

/* -------------------------------------------------------------------------- */
/*  Оверлей заставки главы / локации (#vd-title-card)                         */
/* -------------------------------------------------------------------------- */

let titleCardTimer = null;
let titleCardKeyFn = null;

function playChapterAudio(soundKey) {
  const key = String(soundKey ?? "").trim();
  if (!key || key === "none") return;
  if (key === "bell") return playSound("chapter-bell");
  if (CHAPTER_SOUNDS[key]) return playSound(key);
}

/** Отрисовать кинематографичную неблокирующую заставку главы / локации (#vd-title-card). */
export function renderTitleCardOverlay(data) {
  if (!data || typeof data !== "object") return null;
  const isGmPreview = Boolean(data.preview && game.user?.isGM);
  if (!isGmPreview && !game.user?.isGM) {
    const list = Array.isArray(data.targetUsers) ? data.targetUsers : null;
    if (data.scoped && (!list || !list.includes(game.user?.id))) return null;
    if (list && list.length && !list.includes(game.user?.id)) return null;
  }

  const title = String(data.title ?? "").trim();
  const chapter = String(data.chapter ?? data.kicker ?? "").trim();
  const subtitle = String(data.subtitle ?? "").trim();
  const epigraph = String(data.epigraph ?? "").trim();
  if (!title && !chapter) return null;

  const styleKey = CHAPTER_STYLES[data.style] ? data.style : "engraver";
  const soundKey = CHAPTER_SOUNDS[data.sound] ? data.sound : "bell";
  const durationSec = clampInt(data.duration, 4, 10, 6);

  if (titleCardTimer) { clearTimeout(titleCardTimer); titleCardTimer = null; }
  if (titleCardKeyFn) { window.removeEventListener("keydown", titleCardKeyFn); titleCardKeyFn = null; }
  document.getElementById("vd-title-card")?.remove();

  const overlay = document.createElement("div");
  overlay.id = "vd-title-card";
  overlay.className = `vd-tc-overlay is-${styleKey}`;
  overlay.setAttribute("role", "status");
  overlay.setAttribute("aria-live", "polite");
  overlay.innerHTML = `
    <div class="vd-tc-frame" title="Нажмите, чтобы скрыть заставку">
      <div class="vd-tc-rule top" aria-hidden="true"><span></span><i></i><span></span></div>
      ${chapter ? `<div class="vd-tc-kicker">${esc(chapter)}</div>` : ""}
      ${title ? `<h1 class="vd-tc-title">${esc(title)}</h1>` : ""}
      ${subtitle ? `<div class="vd-tc-sub">${esc(subtitle)}</div>` : ""}
      ${epigraph ? `<blockquote class="vd-tc-epigraph">${esc(epigraph)}</blockquote>` : ""}
      <div class="vd-tc-rule bot" aria-hidden="true"><span></span><i></i><span></span></div>
    </div>
  `;

  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    if (titleCardTimer) { clearTimeout(titleCardTimer); titleCardTimer = null; }
    if (titleCardKeyFn) { window.removeEventListener("keydown", titleCardKeyFn); titleCardKeyFn = null; }
    if (!motionOn() || document.body.classList.contains("vd-lite")) {
      overlay.remove();
      return;
    }
    overlay.classList.remove("is-visible");
    overlay.classList.add("is-leaving");
    setTimeout(() => overlay.remove(), 480);
  };

  overlay.querySelector(".vd-tc-frame")?.addEventListener("click", dismiss);
  titleCardKeyFn = ev => { if (ev.key === "Escape") dismiss(); };
  window.addEventListener("keydown", titleCardKeyFn);

  document.body.append(overlay);
  requestAnimationFrame(() => overlay.classList.add("is-visible"));
  playChapterAudio(soundKey);

  titleCardTimer = setTimeout(dismiss, durationSec * 1000);
  return overlay;
}

/* -------------------------------------------------------------------------- */
/*  Медальон и тайные предчувствия (HUD shake + #vd-medallion-omen)           */
/* -------------------------------------------------------------------------- */

let omenBannerTimer = null;
let omenRingTimer = null;

function playMedallionThemeSound(threat) {
  if (threat === "monster") playSound("fury", { volume: 0.72 });
  else if (threat === "magic") playSound("yrden", { volume: 0.62 });
  else if (threat === "curse") playSound("hex", { volume: 0.64 });
  else playSound("ui-will", { volume: 0.68 });
}

/**
 * Вызвать дрожь ведьмачьего медальона на HUD и показать тайное предчувствие (#vd-medallion-omen).
 * Строго фильтруется по `data.targetUsers` (кроме локального превью у ГМ).
 */
export function triggerMedallionTremor(data) {
  if (!data || typeof data !== "object") return null;
  const isGmPreview = Boolean(data.preview && game.user?.isGM);
  if (!isGmPreview) {
    const targets = Array.isArray(data.targetUsers) ? data.targetUsers : [];
    if (!targets.includes(game.user?.id)) return null;
  }

  const threatKey = MEDALLION_THREATS[data.threat] ? data.threat : "monster";
  const threat = MEDALLION_THREATS[threatKey];
  const intensity = MEDALLION_INTENSITIES[data.intensity] ? data.intensity : "med";
  const text = String(data.text ?? "").trim() || "Медальон ощутимо задрожал на груди.";

  // 1. Встряхнуть медальон HUD (#vedmak-combat-hud .hm-medal) и повесить кольцо предчувствия
  const medal = document.querySelector("#vedmak-combat-hud .hm-medal");
  if (medal) {
    medal.querySelector(".hm-omen-ring")?.remove();
    if (omenRingTimer) { clearTimeout(omenRingTimer); omenRingTimer = null; }
    const ring = document.createElement("span");
    ring.className = `hm-omen-ring hm-t-${threatKey} hm-i-${intensity} is-${threatKey}`;
    ring.setAttribute("aria-hidden", "true");
    medal.append(ring);
    const ringMs = intensity === "high" ? 4600 : intensity === "low" ? 2600 : 3500;
    omenRingTimer = setTimeout(() => { ring.remove(); omenRingTimer = null; }, ringMs);

    if (motionOn()) {
      const px = intensity === "high" ? 5.5 : intensity === "low" ? 1.8 : 3.4;
      const deg = intensity === "high" ? 2.8 : intensity === "low" ? 0.9 : 1.7;
      const cycles = intensity === "high" ? 6 : intensity === "low" ? 3 : 4;
      try {
        medal.animate([
          { transform: "none" },
          { transform: `translate(${-px}px, ${px * 0.4}px) rotate(${-deg}deg)`, offset: 0.16 },
          { transform: `translate(${px}px, ${-px * 0.45}px) rotate(${deg}deg)`, offset: 0.34 },
          { transform: `translate(${-px * 0.85}px, ${-px * 0.3}px) rotate(${-deg * 0.8}deg)`, offset: 0.52 },
          { transform: `translate(${px * 0.75}px, ${px * 0.35}px) rotate(${deg * 0.7}deg)`, offset: 0.70 },
          { transform: `translate(${-px * 0.35}px, 0px) rotate(${-deg * 0.3}deg)`, offset: 0.86 },
          { transform: "none" }
        ], { duration: 420, iterations: cycles, easing: "ease-in-out" });
      } catch {}
    }
  }

  // 2. Показать фиксированный нижний баннер предчувствия (работает даже при скрытом/свёрнутом HUD)
  if (omenBannerTimer) { clearTimeout(omenBannerTimer); omenBannerTimer = null; }
  document.getElementById("vd-medallion-omen")?.remove();

  const banner = document.createElement("aside");
  banner.id = "vd-medallion-omen";
  banner.className = `vd-mo-banner vd-mo-${threatKey} is-${threatKey}`;
  banner.setAttribute("role", "status");
  banner.setAttribute("aria-live", "polite");
  banner.innerHTML = `
    <span class="vd-mo-ico" aria-hidden="true"><i class="fa-solid ${esc(threat.icon)}"></i></span>
    <div class="vd-mo-body">
      <div class="vd-mo-tag">${esc(threat.badge)}</div>
      <div class="vd-mo-text">${esc(text)}</div>
    </div>
    <button type="button" class="vd-mo-close" aria-label="Скрыть предчувствие" title="Скрыть"><i class="fa-solid fa-xmark"></i></button>
  `;

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (omenBannerTimer) { clearTimeout(omenBannerTimer); omenBannerTimer = null; }
    if (!motionOn() || document.body.classList.contains("vd-lite")) {
      banner.remove();
      return;
    }
    banner.classList.add("vd-mo-leaving");
    setTimeout(() => banner.remove(), 320);
  };
  banner.querySelector(".vd-mo-close")?.addEventListener("click", close);
  document.body.append(banner);
  omenBannerTimer = setTimeout(close, 9000);

  // 3. Звук дрожи медальона
  playMedallionHum(threatKey, intensity);
  playMedallionThemeSound(threatKey);
  return banner;
}

/* -------------------------------------------------------------------------- */
/*  Обработчики сокет-рассылок и синхронизация на входе / смене сцены         */
/* -------------------------------------------------------------------------- */

export function handleAmbientBroadcast(data, senderId) {
  if (!game.users?.get(senderId)?.isGM) return;
  if (!data || typeof data !== "object") return;

  if (data.action === "stopAll") {
    gmMonitorGroupId = null;
    ambientEngine.stop();
    return;
  }

  // На клиенте ГМ дистанционные рассылки игроков не включают звук автоматически
  if (game.user?.isGM) return;

  const list = Array.isArray(data.targetUsers) ? data.targetUsers : null;
  if (!list || !list.includes(game.user?.id)) return;

  if (data.action === "stop") {
    ambientEngine.stop();
    return;
  }
  if (data.action === "apply") {
    ambientEngine.applyState({
      playing: Boolean(data.playing),
      master: data.master,
      layers: data.layers,
      label: data.label,
      groupName: data.groupName,
      preset: data.preset
    });
  }
}

export function handleTitleCardBroadcast(data, senderId) {
  if (!game.users?.get(senderId)?.isGM) return;
  renderTitleCardOverlay(data);
}

export function handleMedallionBroadcast(data, senderId) {
  if (!game.users?.get(senderId)?.isGM) return;
  triggerMedallionTremor(data);
}

/** Синхронизировать live-эмбиент для списка игроков по их актуальной Хронике (исключает утечки между группами). */
function syncUsersAmbientBroadcast(userIds, store) {
  const unique = [...new Set((userIds ?? []).filter(Boolean))];
  if (!unique.length) return;
  const nonGm = new Set([...(game.users ?? [])].filter(u => !u.isGM).map(u => u.id));
  const buckets = new Map();
  const stopUsers = [];
  for (const uid of unique) {
    if (!nonGm.has(uid)) continue;
    const resolved = resolveGroupForUser(uid, store);
    if (!resolved.isAll && resolved.ambient?.playing) {
      const k = `g:${resolved.id}`;
      let b = buckets.get(k);
      if (!b) {
        b = {
          payload: {
            action: "apply",
            groupId: resolved.id,
            playing: true,
            master: resolved.ambient.master,
            layers: resolved.ambient.layers,
            preset: resolved.ambient.preset,
            label: ambientLabelOf(resolved.ambient),
            groupName: resolved.name
          },
          users: []
        };
        buckets.set(k, b);
      }
      b.users.push(uid);
    } else if (store.allAmbient?.playing) {
      const k = "all";
      let b = buckets.get(k);
      if (!b) {
        b = {
          payload: {
            action: "apply",
            groupId: "all",
            playing: true,
            master: store.allAmbient.master,
            layers: store.allAmbient.layers,
            preset: store.allAmbient.preset,
            label: ambientLabelOf(store.allAmbient),
            groupName: ""
          },
          users: []
        };
        buckets.set(k, b);
      }
      b.users.push(uid);
    } else {
      stopUsers.push(uid);
    }
  }
  for (const { payload, users } of buckets.values()) {
    broadcast("gmAmbient", { ...payload, targetUsers: users }, { recipients: users });
  }
  if (stopUsers.length) {
    broadcast("gmAmbient", { action: "stop", targetUsers: stopUsers }, { recipients: stopUsers });
  }
}

/** Восстановить актуальный эмбиент хроники текущего игрока (на ready и при смене сцены). */
export function syncClientAmbientFromSetting(sceneId = null) {
  if (!game.user) return null;
  const store = readAtmosphereStore();
  if (game.user.isGM) {
    if (gmMonitorGroupId) applyGmMonitorIfActive(store, gmMonitorGroupId);
    return null;
  }
  const resolved = resolveGroupForUser(game.user.id, store, sceneId);
  if (!resolved.isAll && resolved.ambient?.playing) {
    return ambientEngine.applyState({
      playing: true,
      master: resolved.ambient.master,
      layers: resolved.ambient.layers,
      label: ambientLabelOf(resolved.ambient),
      groupName: resolved.name,
      preset: resolved.ambient.preset
    });
  }
  if (store.allAmbient?.playing) {
    return ambientEngine.applyState({
      playing: true,
      master: store.allAmbient.master,
      layers: store.allAmbient.layers,
      label: ambientLabelOf(store.allAmbient),
      groupName: "",
      preset: store.allAmbient.preset
    });
  }
  return ambientEngine.stop();
}

/* -------------------------------------------------------------------------- */
/*  Быстрые API открытия и заставки прибытия                                  */
/* -------------------------------------------------------------------------- */

/** Показать кинематографичную заставку локации в 1 клик (например, по прибытию на карте Континента). */
export async function quickShowLocationCard({
  title = "",
  subtitle = "",
  kicker = "ПРИБЫТИЕ",
  epigraph = "",
  groupId = "all",
  style = "dawn",
  sound = "arrival",
  duration = 6
} = {}) {
  if (!game.user?.isGM) return refuse("Показать заставку локации может только ведущий.");
  const cleanTitle = String(title ?? "").trim();
  if (!cleanTitle) return refuse("Не указано название локации для заставки.");

  const store = readAtmosphereStore();
  const cal = buildCalendarSubtitle();
  const rawSub = String(subtitle ?? "").trim();
  const fullSub = rawSub && cal && !rawSub.includes(cal)
    ? `${rawSub} · ${cal}`
    : (rawSub || cal);

  const scoped = Boolean(groupId && groupId !== "all");
  const targetUsers = targetUserIdsForGroup(scoped ? groupId : "all", store, { mode: "all" });
  const payload = {
    chapter: String(kicker ?? "ПРИБЫТИЕ").trim(),
    title: cleanTitle,
    subtitle: fullSub,
    epigraph: String(epigraph ?? "").trim(),
    style: CHAPTER_STYLES[style] ? style : "dawn",
    sound: CHAPTER_SOUNDS[sound] ? sound : "arrival",
    duration: clampInt(duration, 4, 10, 6),
    scoped,
    targetUsers
  };

  renderTitleCardOverlay({ ...payload, preview: true });
  const gmIds = [...(game.users ?? [])].filter(u => u.isGM).map(u => u.id);
  const titleRecips = scoped || targetUsers.length ? [...new Set([...targetUsers, ...gmIds])] : null;
  broadcast("gmTitleCard", payload, titleRecips ? { recipients: titleRecips } : null);
  ui.notifications.info(`Заставка «${cleanTitle}» показана.`);
  return payload;
}

/** Открыть окно «Режиссёр атмосферы» (поддерживает вкладку, группу и предзаполнение заставки). */
export function openAtmosphereDirector(opts = {}) {
  if (!game.user?.isGM) return refuse("Режиссёр атмосферы доступен только ведущему.");
  return AtmosphereDirectorApp.open(opts);
}

/* -------------------------------------------------------------------------- */
/*  Приложение «Режиссёр атмосферы» (ApplicationV2)                           */
/* -------------------------------------------------------------------------- */

export class AtmosphereDirectorApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-atmosphere-director",
    classes: ["vedmak", "vd-tool-win", "vd-atmo-app"],
    window: { title: "Режиссёр атмосферы", icon: "fa-solid fa-clapperboard", resizable: true },
    position: { width: 980, height: 720 },
    actions: {
      toggleGmMonitor:           AtmosphereDirectorApp.#onToggleGmMonitor,
      muteGmAudio:               AtmosphereDirectorApp.#onMuteGmAudio,
      stopAllAmbient:            AtmosphereDirectorApp.#onStopAllAmbient,
      selectGroup:               AtmosphereDirectorApp.#onSelectGroup,
      addGroup:                  AtmosphereDirectorApp.#onAddGroup,
      toggleRoster:              AtmosphereDirectorApp.#onToggleRoster,
      setGroupColor:             AtmosphereDirectorApp.#onSetGroupColor,
      toggleGroupMember:         AtmosphereDirectorApp.#onToggleGroupMember,
      grabScenePlayers:          AtmosphereDirectorApp.#onGrabScenePlayers,
      deleteGroup:               AtmosphereDirectorApp.#onDeleteGroup,
      switchTab:                 AtmosphereDirectorApp.#onSwitchTab,
      selectPreset:              AtmosphereDirectorApp.#onSelectPreset,
      applyAmbient:              AtmosphereDirectorApp.#onApplyAmbient,
      stopGroupAmbient:          AtmosphereDirectorApp.#onStopGroupAmbient,
      togglePlaylist:            AtmosphereDirectorApp.#onTogglePlaylist,
      stopAllPlaylists:          AtmosphereDirectorApp.#onStopAllPlaylists,
      decChapter:                AtmosphereDirectorApp.#onDecChapter,
      incChapter:                AtmosphereDirectorApp.#onIncChapter,
      setKickerPreset:           AtmosphereDirectorApp.#onSetKickerPreset,
      fillCalendarDate:          AtmosphereDirectorApp.#onFillCalendarDate,
      selectChapterStyle:        AtmosphereDirectorApp.#onSelectChapterStyle,
      selectChapterSound:        AtmosphereDirectorApp.#onSelectChapterSound,
      previewChapterSound:       AtmosphereDirectorApp.#onPreviewChapterSound,
      previewChapter:            AtmosphereDirectorApp.#onPreviewChapter,
      saveChapterTemplate:       AtmosphereDirectorApp.#onSaveChapterTemplate,
      showChapter:               AtmosphereDirectorApp.#onShowChapter,
      loadChapterTemplate:       AtmosphereDirectorApp.#onLoadChapterTemplate,
      showSavedChapter:          AtmosphereDirectorApp.#onShowSavedChapter,
      deleteChapterTemplate:     AtmosphereDirectorApp.#onDeleteChapterTemplate,
      toggleMedRecipient:        AtmosphereDirectorApp.#onToggleMedRecipient,
      selectChronicleRecipients: AtmosphereDirectorApp.#onSelectChronicleRecipients,
      clearRecipients:           AtmosphereDirectorApp.#onClearRecipients,
      selectThreat:              AtmosphereDirectorApp.#onSelectThreat,
      selectIntensity:           AtmosphereDirectorApp.#onSelectIntensity,
      pickQuickOmen:             AtmosphereDirectorApp.#onPickQuickOmen,
      previewMedallion:          AtmosphereDirectorApp.#onPreviewMedallion,
      sendMedallion:             AtmosphereDirectorApp.#onSendMedallion
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/atmosphere-director.hbs", scrollable: [".vd-atmo-scroll"] }
  };

  #tab = "ambient";
  #rosterExpanded = true;
  #lastRenderedGroupId = "";
  #draftAmb = null; // { groupId, preset, master, layers, dirty }
  #chapterDrafts = new Map(); // groupId -> { chapter, title, subtitle, epigraph, style, sound, duration }
  #medDraft = {
    threat: "monster",
    intensity: "med",
    text: QUICK_OMENS[0].text,
    whisper: false,
    recipients: null // null = авто-синхронизация с активной Хроникой; Set<string> = ручной выбор
  };

  #getChapterDraft(store = null, gid = null) {
    const st = store ?? readAtmosphereStore();
    const targetId = gid ?? st.selectedGroupId ?? "all";
    if (!this.#chapterDrafts.has(targetId)) {
      const grp = targetId === "all" ? null : st.groups.find(g => g.id === targetId);
      const saved = grp ? grp.chapterDraft : st.allChapterDraft;
      const num = grp ? grp.chapterNum : st.allChapterNum;
      this.#chapterDrafts.set(targetId, makeChapterDraftBlock(saved, num));
    }
    return this.#chapterDrafts.get(targetId);
  }

  #commitChapterDraftToStore(store, draft, gid = store.selectedGroupId) {
    const grp = gid === "all" ? null : store.groups.find(g => g.id === gid);
    const num = grp ? grp.chapterNum : store.allChapterNum;
    const clean = makeChapterDraftBlock(draft, num);
    if (grp) grp.chapterDraft = clean;
    else store.allChapterDraft = clean;
  }

  static async open(opts = {}) {
    if (!game.user?.isGM) return refuse("Режиссёр атмосферы доступен только ведущему.");
    await ensureRareCss();
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    const app = existing ?? new this();
    await app.applyOpenOptions(opts);
    await app.render({ force: true });
    if (app.element) app.bringToFront?.();
    return app;
  }

  async applyOpenOptions(opts = {}) {
    if (!opts || typeof opts !== "object") return;
    if (["ambient", "chapter", "medallion"].includes(opts.tab)) this.#tab = opts.tab;
    if (opts.groupId) {
      const st = readAtmosphereStore();
      if (opts.groupId === "all" || st.groups.some(g => g.id === opts.groupId)) {
        st.selectedGroupId = opts.groupId;
        this.#draftAmb = null;
        this.#medDraft.recipients = null;
        await saveAtmosphereStore(st);
      }
    }
    const stNow = readAtmosphereStore();
    const draft = this.#getChapterDraft(stNow);
    if (opts.chapterPrefill && typeof opts.chapterPrefill === "object") {
      const p = opts.chapterPrefill;
      this.#tab = "chapter";
      if (p.kicker !== undefined || p.chapter !== undefined) {
        draft.chapter = String(p.kicker ?? p.chapter ?? "").trim();
      }
      if (p.title !== undefined) draft.title = String(p.title ?? "").trim();
      if (p.subtitle !== undefined) draft.subtitle = String(p.subtitle ?? "").trim();
      if (p.epigraph !== undefined) draft.epigraph = String(p.epigraph ?? "").trim();
      if (p.style && CHAPTER_STYLES[p.style]) draft.style = p.style;
      if (p.sound && CHAPTER_SOUNDS[p.sound]) draft.sound = p.sound;
    }
  }

  #getActiveAmbient(store) {
    const gid = store.selectedGroupId;
    const grp = gid === "all" ? null : store.groups.find(g => g.id === gid);
    return grp ? grp.ambient : store.allAmbient;
  }

  #ensureAmbientDraft(store) {
    const gid = store.selectedGroupId;
    if (!this.#draftAmb || this.#draftAmb.groupId !== gid) {
      const live = this.#getActiveAmbient(store);
      this.#draftAmb = {
        groupId: gid,
        preset: live.preset,
        master: live.master,
        layers: normalizeAmbientLayers(live.layers),
        dirty: false
      };
    }
    return this.#draftAmb;
  }

  #captureVisibleFields(store = null) {
    const root = this.element;
    if (!root) return;
    const st = store ?? readAtmosphereStore();
    if (this.#tab === "chapter") {
      const draft = this.#getChapterDraft(st);
      const ch = root.querySelector('input[name="chKicker"]');
      const ti = root.querySelector('input[name="chTitle"]');
      const su = root.querySelector('input[name="chSubtitle"]');
      const ep = root.querySelector('textarea[name="chEpigraph"]');
      const du = root.querySelector('input[name="chDuration"]');
      if (ch) draft.chapter = String(ch.value ?? "");
      if (ti) draft.title = String(ti.value ?? "");
      if (su) draft.subtitle = String(su.value ?? "");
      if (ep) draft.epigraph = String(ep.value ?? "");
      if (du) draft.duration = clampInt(du.value, 4, 10, 6);
    } else if (this.#tab === "medallion") {
      const tx = root.querySelector('textarea[name="medText"]');
      const wh = root.querySelector('input[name="medWhisper"]');
      if (tx) this.#medDraft.text = String(tx.value ?? "");
      if (wh) this.#medDraft.whisper = Boolean(wh.checked);
    }
  }

  #resolveMedRecipients(store) {
    const nonGmIds = new Set([...(game.users ?? [])].filter(u => !u.isGM).map(u => u.id));
    if (this.#medDraft.recipients instanceof Set) {
      return new Set([...this.#medDraft.recipients].filter(id => nonGmIds.has(id)));
    }
    const defaults = targetUserIdsForGroup(store.selectedGroupId, store, { mode: "all" });
    return new Set(defaults);
  }

  async _prepareContext() {
    const store = readAtmosphereStore();
    const gid = store.selectedGroupId;
    const activeGroup = gid === "all" ? null : (store.groups.find(g => g.id === gid) ?? null);
    const activeName = activeGroup ? activeGroup.name : "Все игроки";
    const activeColor = activeGroup ? activeGroup.color : "#c9a352";
    const liveAmb = activeGroup ? activeGroup.ambient : store.allAmbient;
    const draftAmb = this.#ensureAmbientDraft(store);

    const nonGmUsers = [...(game.users ?? [])]
      .filter(u => !u.isGM)
      .sort((a, b) => compareRu(a.name, b.name));

    // Карта: в какой Хронике сейчас состоит каждый игрок (для бейджей)
    const userGroupMap = new Map();
    for (const u of nonGmUsers) {
      const r = resolveGroupForUser(u.id, store);
      if (!r.isAll) userGroupMap.set(u.id, { id: r.id, name: r.name, color: r.color });
    }

    // Пилюли переключателя аудитории (Все игроки + Хроники)
    const allTargetsCount = targetUserIdsForGroup("all", store, { mode: "ambient" }).length;
    const groupTabs = [
      {
        id: "all",
        name: "Все игроки",
        color: "#c9a352",
        isAll: true,
        selected: gid === "all",
        playing: Boolean(store.allAmbient.playing),
        count: nonGmUsers.length,
        effectiveCount: allTargetsCount,
        shortMood: store.allAmbient.playing ? ambientShortOf(store.allAmbient) : "",
        tooltip: store.allAmbient.playing
          ? `Общий эмбиент: ${ambientLabelOf(store.allAmbient)}`
          : "Все игроки (кроме тех, у кого играет своя Хроника)"
      },
      ...store.groups.map(g => {
        const memCount = targetUserIdsForGroup(g.id, store, { mode: "all" }).length;
        return {
          id: g.id,
          name: g.name,
          color: g.color,
          isAll: false,
          selected: gid === g.id,
          playing: Boolean(g.ambient.playing),
          count: memCount,
          effectiveCount: memCount,
          shortMood: g.ambient.playing ? ambientShortOf(g.ambient) : "",
          tooltip: g.ambient.playing
            ? `${g.name}: ${ambientLabelOf(g.ambient)} (участников: ${memCount})`
            : `${g.name} (участников: ${memCount})`
        };
      })
    ];

    // Участники для полосы «Состав группы»
    const explicitGroupMap = new Map();
    for (const g of store.groups) {
      for (const id of g.userIds) {
        if (!explicitGroupMap.has(id)) explicitGroupMap.set(id, g.id);
      }
    }
    const rosterPlayers = nonGmUsers.map(u => {
      const char = u.character ?? null;
      const inGroup = Boolean(activeGroup && activeGroup.userIds.includes(u.id));
      const inByScene = Boolean(
        activeGroup && !inGroup && activeGroup.autoScene && activeGroup.sceneId
        && String(u.viewedScene || "") === activeGroup.sceneId
        && !explicitGroupMap.has(u.id)
      );
      const other = userGroupMap.get(u.id);
      const otherGroupName = other && other.id !== activeGroup?.id ? other.name : "";
      return {
        id: u.id,
        name: u.name,
        charName: char?.name ?? "",
        avatar: char?.img || "",
        online: Boolean(u.active),
        inGroup,
        inByScene,
        otherGroupName
      };
    });

    const scenes = [...(game.scenes ?? [])]
      .sort((a, b) => compareRu(a.name, b.name))
      .map(s => ({ id: s.id, name: s.name, selected: Boolean(activeGroup && activeGroup.sceneId === s.id) }));

    const colorSwatches = CHRONICLE_COLORS.map(c => ({
      ...c,
      selected: Boolean(activeGroup && activeGroup.color.toLowerCase() === c.hex.toLowerCase())
    }));

    // Вкладка 1: Эмбиент
    const presets = Object.values(AMBIENT_PRESETS).map(p => ({
      ...p,
      active: draftAmb.preset === p.key
    }));
    const layers = AMBIENT_LAYERS.map(l => {
      const val = Math.round(clamp01(draftAmb.layers[l.key] ?? 0) * 100);
      return { ...l, pct: val, lit: val > 0 };
    });
    const playlists = [...(game.playlists ?? [])]
      .sort((a, b) => compareRu(a.name, b.name))
      .map(p => ({
        id: p.id,
        name: p.name,
        playing: Boolean(p.playing),
        count: p.sounds?.size ?? 0
      }));

    // Вкладка 2: Заставки глав (строго для текущей выбранной Хроники!)
    const chapterNum = activeGroup ? activeGroup.chapterNum : store.allChapterNum;
    const chapterRoman = toRoman(chapterNum);
    const chDraft = this.#getChapterDraft(store, gid);
    if (!chDraft.subtitle) chDraft.subtitle = buildCalendarSubtitle();
    const chapterStyles = Object.values(CHAPTER_STYLES).map(s => ({
      ...s,
      active: chDraft.style === s.key
    }));
    const chapterSounds = Object.values(CHAPTER_SOUNDS).map(s => ({
      ...s,
      active: chDraft.sound === s.key
    }));
    const savedChapters = store.savedChapters.map(c => ({
      ...c,
      styleLabel: CHAPTER_STYLES[c.style]?.label ?? "Сталь и латунь"
    }));

    // Вкладка 3: Медальон
    const medRecSet = this.#resolveMedRecipients(store);
    const medPlayers = nonGmUsers.map(u => {
      const char = u.character ?? null;
      const grpInfo = userGroupMap.get(u.id);
      return {
        id: u.id,
        name: u.name,
        charName: char?.name ?? "",
        avatar: char?.img || "",
        online: Boolean(u.active),
        selected: medRecSet.has(u.id),
        groupTag: grpInfo?.name ?? ""
      };
    });
    const threats = Object.values(MEDALLION_THREATS).map(t => ({
      ...t,
      active: this.#medDraft.threat === t.key
    }));
    const intensities = Object.values(MEDALLION_INTENSITIES).map(i => ({
      ...i,
      active: this.#medDraft.intensity === i.key
    }));
    const quickOmens = QUICK_OMENS.map((o, idx) => ({
      idx,
      threat: o.threat,
      icon: MEDALLION_THREATS[o.threat]?.icon ?? "fa-bolt",
      text: o.text
    }));

    const anyPlaying = Boolean(store.allAmbient.playing || store.groups.some(g => g.ambient.playing));
    const gmMonitorActive = Boolean(gmMonitorGroupId);
    const gmMonitorOnSelected = gmMonitorGroupId === gid;
    const gmMonitorLabel = !gmMonitorGroupId
      ? ""
      : gmMonitorGroupId === "all"
        ? "Все игроки"
        : (store.groups.find(g => g.id === gmMonitorGroupId)?.name ?? "");

    return {
      tab: this.#tab,
      isAmbientTab: this.#tab === "ambient",
      isChapterTab: this.#tab === "chapter",
      isMedallionTab: this.#tab === "medallion",
      groupTabs,
      canAddGroup: store.groups.length < MAX_CHRONICLE_GROUPS,
      activeGroup,
      activeGroupId: gid,
      activeName,
      activeColor,
      activeTargetCount: targetUserIdsForGroup(gid, store, { mode: "all" }).length,
      rosterExpanded: this.#rosterExpanded,
      rosterPlayers,
      scenes,
      colorSwatches,
      anyPlaying,
      gmMonitorActive,
      gmMonitorOnSelected,
      gmMonitorLabel,
      // Ambient tab
      livePlaying: Boolean(liveAmb.playing),
      draftDirty: Boolean(draftAmb.dirty),
      masterPct: Math.round(clamp01(draftAmb.master) * 100),
      presets,
      layers,
      playlists,
      // Chapter tab
      chapterNum,
      chapterRoman,
      chapterDraft: { ...chDraft },
      chapterStyles,
      chapterSounds,
      savedChapters,
      // Medallion tab
      medPlayers,
      medSelectedCount: medRecSet.size,
      threats,
      intensities,
      quickOmens,
      medDraft: { ...this.#medDraft }
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;
    if (!el) return;

    // Явно синхронизируем live .value у полей формы (предотвращает «залипание» текста между Хрониками при morphdom!)
    const curGid = context?.activeGroupId ?? "all";
    const groupSwitched = this.#lastRenderedGroupId !== curGid;
    this.#lastRenderedGroupId = curGid;
    const syncVal = (sel, val) => {
      const f = el.querySelector(sel);
      if (f && (groupSwitched || document.activeElement !== f) && f.value !== String(val ?? "")) f.value = String(val ?? "");
    };
    if (context?.activeGroup) syncVal('input[name="groupName"]', context.activeGroup.name);
    if (context?.chapterDraft) {
      syncVal('input[name="chKicker"]', context.chapterDraft.chapter);
      syncVal('input[name="chTitle"]', context.chapterDraft.title);
      syncVal('input[name="chSubtitle"]', context.chapterDraft.subtitle);
      syncVal('textarea[name="chEpigraph"]', context.chapterDraft.epigraph);
      syncVal('input[name="chDuration"]', context.chapterDraft.duration);
    }
    if (context?.medDraft) {
      syncVal('textarea[name="medText"]', context.medDraft.text);
    }

    if (el.dataset.vdAtmoBound) return;
    el.dataset.vdAtmoBound = "1";

    // Живые ползунки эмбиента без перерисовки DOM (60 FPS) + превью на монитор ГМ + сохранение черновиков полей
    el.addEventListener("input", ev => {
      const inp = ev.target;
      if (inp instanceof HTMLTextAreaElement) {
        if (inp.name === "chEpigraph") this.#getChapterDraft().epigraph = String(inp.value ?? "");
        else if (inp.name === "medText") this.#medDraft.text = String(inp.value ?? "");
        return;
      }
      if (!(inp instanceof HTMLInputElement)) return;

      if (inp.name === "chKicker") { this.#getChapterDraft().chapter = String(inp.value ?? ""); return; }
      if (inp.name === "chTitle") { this.#getChapterDraft().title = String(inp.value ?? ""); return; }
      if (inp.name === "chSubtitle") { this.#getChapterDraft().subtitle = String(inp.value ?? ""); return; }

      if (inp.name === "ambMaster") {
        const pct = clampInt(inp.value, 0, 100, 55);
        const out = el.querySelector("[data-master-pct]");
        if (out) out.textContent = `${pct}%`;
        const store = readAtmosphereStore();
        const draft = this.#ensureAmbientDraft(store);
        draft.master = pct / 100;
        draft.dirty = true;
        applyGmMonitorIfActive(store, store.selectedGroupId, draft);
        return;
      }

      if (inp.dataset.layer && AMBIENT_LAYER_KEYS.includes(inp.dataset.layer)) {
        const key = inp.dataset.layer;
        const pct = clampInt(inp.value, 0, 100, 0);
        const card = inp.closest(".vd-atmo-layer");
        const valEl = card?.querySelector(".vd-atmo-lv");
        if (valEl) valEl.textContent = `${pct}%`;
        card?.classList.toggle("is-lit", pct > 0);
        const store = readAtmosphereStore();
        const draft = this.#ensureAmbientDraft(store);
        draft.layers[key] = pct / 100;
        draft.preset = "";
        draft.dirty = true;
        el.querySelectorAll(".vd-atmo-preset.is-on").forEach(b => b.classList.remove("is-on"));
        applyGmMonitorIfActive(store, store.selectedGroupId, draft);
        return;
      }

      if (inp.name === "chDuration") {
        const sec = clampInt(inp.value, 4, 10, 6);
        this.#getChapterDraft().duration = sec;
        const lbl = el.querySelector("[data-ch-dur-val]");
        if (lbl) lbl.textContent = `${sec} с`;
      }
    });

    // Сохранение полей состава группы (переименование, автосцена) и черновика шёпота
    el.addEventListener("change", async ev => {
      const target = ev.target;
      if (!(target instanceof HTMLElement)) return;

      if (target.matches('input[name="medWhisper"]')) {
        this.#medDraft.whisper = Boolean(target.checked);
        return;
      }

      if (target.matches('input[name="groupName"]')) {
        this.#captureVisibleFields();
        const store = readAtmosphereStore();
        const grp = store.groups.find(g => g.id === store.selectedGroupId);
        if (!grp) return;
        const nextName = String(target.value ?? "").trim().slice(0, 40) || grp.name;
        if (nextName === grp.name) return;
        grp.name = nextName;
        await saveAtmosphereStore(store);
        return;
      }

      if (target.matches('select[name="groupSceneId"]')) {
        this.#captureVisibleFields();
        const store = readAtmosphereStore();
        const grp = store.groups.find(g => g.id === store.selectedGroupId);
        if (!grp) return;
        grp.sceneId = String(target.value ?? "");
        await saveAtmosphereStore(store);
        syncUsersAmbientBroadcast([...(game.users ?? [])].filter(u => !u.isGM).map(u => u.id), store);
        return;
      }

      if (target.matches('input[name="groupAutoScene"]')) {
        this.#captureVisibleFields();
        const store = readAtmosphereStore();
        const grp = store.groups.find(g => g.id === store.selectedGroupId);
        if (!grp) return;
        grp.autoScene = Boolean(target.checked);
        await saveAtmosphereStore(store);
        syncUsersAmbientBroadcast([...(game.users ?? [])].filter(u => !u.isGM).map(u => u.id), store);
      }
    });
  }

  /* ── Управление аудио ГМ ──────────────────────────────────────────────── */

  static #onToggleGmMonitor() {
    this.#captureVisibleFields();
    const store = readAtmosphereStore();
    const gid = store.selectedGroupId;
    if (gmMonitorGroupId === gid) {
      gmMonitorGroupId = null;
      ambientEngine.stop();
      ui.notifications.info("Прослушивание группы у ведущего выключено.");
    } else {
      gmMonitorGroupId = gid;
      const draft = this.#ensureAmbientDraft(store);
      applyGmMonitorIfActive(store, gid, draft);
      const grp = gid === "all" ? null : store.groups.find(g => g.id === gid);
      ui.notifications.info(`Прослушивание у ГМ: ${grp ? grp.name : "Все игроки"}.`);
    }
    this.render();
  }

  static #onMuteGmAudio() {
    this.#captureVisibleFields();
    gmMonitorGroupId = null;
    ambientEngine.stop();
    ui.notifications.info("Локальный эмбиент у ведущего заглушён.");
    this.render();
  }

  static async #onStopAllAmbient() {
    this.#captureVisibleFields();
    const store = readAtmosphereStore();
    store.allAmbient.playing = false;
    for (const g of store.groups) g.ambient.playing = false;
    await saveAtmosphereStore(store);
    gmMonitorGroupId = null;
    ambientEngine.stop();
    broadcast("gmAmbient", { action: "stopAll" });
    if (this.#draftAmb) this.#draftAmb.dirty = false;
    ui.notifications.info("Эмбиент остановлен во всех хрониках.");
    this.render();
  }

  /* ── Переключатель и состав Хроник ────────────────────────────────────── */

  static async #onSelectGroup(_ev, target) {
    const store = readAtmosphereStore();
    const prevGid = store.selectedGroupId;
    this.#captureVisibleFields(store);
    const prevDraft = this.#getChapterDraft(store, prevGid);
    this.#commitChapterDraftToStore(store, prevDraft, prevGid);

    const id = target?.dataset?.groupId || target?.closest("[data-group-id]")?.dataset?.groupId;
    if (!id) return;
    if (id !== "all" && !store.groups.some(g => g.id === id)) return;
    store.selectedGroupId = id;
    await saveAtmosphereStore(store);
    this.#draftAmb = null;
    this.#medDraft.recipients = null;
    if (gmMonitorGroupId) {
      gmMonitorGroupId = id;
      applyGmMonitorIfActive(store, id);
    }
    this.render();
  }

  static async #onAddGroup() {
    const store = readAtmosphereStore();
    const prevGid = store.selectedGroupId;
    this.#captureVisibleFields(store);
    this.#commitChapterDraftToStore(store, this.#getChapterDraft(store, prevGid), prevGid);
    if (store.groups.length >= MAX_CHRONICLE_GROUPS) {
      return ui.notifications.warn(`Максимум хроник — ${MAX_CHRONICLE_GROUPS}.`);
    }
    const idx = store.groups.length;
    const presetCycle = ["campfireNight", "noisyTavern", "ancientCrypt", "velenSwamp", "rainyNovigrad", "skelligeStorm", "dawnRoad", "kaerMorhen"];
    const pKey = presetCycle[idx % presetCycle.length];
    const newGroup = {
      id: `chron_${foundry.utils.randomID(6)}`,
      name: `Хроника ${idx + 1}`,
      color: CHRONICLE_COLORS[idx % CHRONICLE_COLORS.length].hex,
      userIds: [],
      sceneId: "",
      autoScene: false,
      chapterNum: 1,
      chapterDraft: makeChapterDraftBlock(null, 1),
      ambient: makeAmbientBlock(pKey)
    };
    store.groups.push(newGroup);
    store.selectedGroupId = newGroup.id;
    await saveAtmosphereStore(store);
    this.#draftAmb = null;
    this.#medDraft.recipients = null;
    this.#rosterExpanded = true;
    this.render();
  }

  static #onToggleRoster() {
    this.#captureVisibleFields();
    this.#rosterExpanded = !this.#rosterExpanded;
    this.render();
  }

  static async #onSetGroupColor(_ev, target) {
    this.#captureVisibleFields();
    const hex = target?.dataset?.color;
    if (!hex) return;
    const store = readAtmosphereStore();
    const grp = store.groups.find(g => g.id === store.selectedGroupId);
    if (!grp) return;
    grp.color = sanitizeColor(hex);
    await saveAtmosphereStore(store);
    this.render();
  }

  static async #onToggleGroupMember(_ev, target) {
    this.#captureVisibleFields();
    const uid = target?.dataset?.userId || target?.closest("[data-user-id]")?.dataset?.userId;
    if (!uid) return;
    const store = readAtmosphereStore();
    const grp = store.groups.find(g => g.id === store.selectedGroupId);
    if (!grp) return;

    const alreadyIn = grp.userIds.includes(uid);
    if (alreadyIn) {
      grp.userIds = grp.userIds.filter(id => id !== uid);
    } else {
      // Переносим игрока из других хроник в текущую (1 клик без конфликтов!)
      for (const other of store.groups) {
        if (other.id !== grp.id) other.userIds = other.userIds.filter(id => id !== uid);
      }
      grp.userIds.push(uid);
    }
    await saveAtmosphereStore(store);
    this.#medDraft.recipients = null;

    // Точная синхронизация звука перемещённого игрока (без утечки из старой Хроники)
    syncUsersAmbientBroadcast([uid], store);
    this.render();
  }

  static async #onGrabScenePlayers() {
    this.#captureVisibleFields();
    const scene = canvas?.scene;
    if (!scene) return ui.notifications.warn("Нет активной сцены на холсте.");
    const store = readAtmosphereStore();
    const grp = store.groups.find(g => g.id === store.selectedGroupId);
    if (!grp) return;

    const found = new Set();
    const nonGm = [...(game.users ?? [])].filter(u => !u.isGM);
    // 1) Игроки, которые сейчас просматривают эту сцену
    for (const u of nonGm) {
      if (String(u.viewedScene || "") === scene.id) found.add(u.id);
    }
    // 2) Игроки, чьи персонажи стоят открытыми токенами на этой сцене
    for (const td of scene.tokens ?? []) {
      const actor = td.actor;
      if (!actor || actor.type !== "character") continue;
      for (const u of nonGm) {
        if (actor.testUserPermission?.(u, "OWNER")) found.add(u.id);
      }
    }
    if (!found.size) {
      return ui.notifications.info(`На сцене «${scene.name}» не найдено игроков или токенов персонажей.`);
    }
    for (const uid of found) {
      for (const other of store.groups) {
        if (other.id !== grp.id) other.userIds = other.userIds.filter(id => id !== uid);
      }
      if (!grp.userIds.includes(uid)) grp.userIds.push(uid);
    }
    await saveAtmosphereStore(store);
    this.#medDraft.recipients = null;
    syncUsersAmbientBroadcast([...found], store);
    ui.notifications.info(`В «${grp.name}» добавлено со сцены «${scene.name}»: ${found.size}.`);
    this.render();
  }

  static async #onDeleteGroup() {
    this.#captureVisibleFields();
    const store = readAtmosphereStore();
    const grp = store.groups.find(g => g.id === store.selectedGroupId);
    if (!grp) return;
    const needsConfirm = grp.userIds.length > 0 || grp.ambient.playing;
    if (needsConfirm) {
      const ok = await DialogV2.confirm({
        classes: ["vedmak", "vedmak-dialog"],
        window: { title: `Удалить «${grp.name}»?` },
        content: `<p>Удалить хронику <b>${esc(grp.name)}</b>? Её игроки вернутся в общую группу «Все игроки».</p>`,
        yes: { label: "Удалить", icon: "fa-solid fa-trash" },
        no: { label: "Отмена" }
      });
      if (!ok) return;
    }
    const prevTargets = targetUserIdsForGroup(grp.id, store, { mode: "all" });
    store.groups = store.groups.filter(g => g.id !== grp.id);
    store.selectedGroupId = "all";
    await saveAtmosphereStore(store);
    if (gmMonitorGroupId === grp.id) {
      gmMonitorGroupId = null;
      ambientEngine.stop();
    }
    if (prevTargets.length) {
      syncUsersAmbientBroadcast(prevTargets, store);
    }
    this.#draftAmb = null;
    this.#chapterDrafts.delete(grp.id);
    this.#medDraft.recipients = null;
    ui.notifications.info(`Хроника «${grp.name}» удалена.`);
    this.render();
  }

  /* ── Вкладки окна ─────────────────────────────────────────────────────── */

  static #onSwitchTab(_ev, target) {
    this.#captureVisibleFields();
    const next = target?.dataset?.tab || target?.closest("[data-tab]")?.dataset?.tab;
    if (!["ambient", "chapter", "medallion"].includes(next) || next === this.#tab) return;
    this.#tab = next;
    this.render();
  }

  /* ── Вкладка 1: Микшер эмбиента ───────────────────────────────────────── */

  static #onSelectPreset(_ev, target) {
    const key = target?.dataset?.preset || target?.closest("[data-preset]")?.dataset?.preset;
    const preset = AMBIENT_PRESETS[key];
    if (!preset) return;
    const store = readAtmosphereStore();
    const draft = this.#ensureAmbientDraft(store);
    draft.preset = preset.key;
    draft.master = preset.master;
    draft.layers = normalizeAmbientLayers(preset.layers);
    draft.dirty = true;
    applyGmMonitorIfActive(store, store.selectedGroupId, draft);
    this.render();
  }

  static async #onApplyAmbient() {
    const store = readAtmosphereStore();
    const gid = store.selectedGroupId;
    const draft = this.#ensureAmbientDraft(store);
    const hasSound = Object.values(draft.layers).some(v => v > 0.005);

    const nextAmb = {
      playing: hasSound,
      preset: draft.preset,
      master: draft.master,
      layers: normalizeAmbientLayers(draft.layers)
    };
    const grp = gid === "all" ? null : store.groups.find(g => g.id === gid);
    if (grp) grp.ambient = nextAmb;
    else store.allAmbient = nextAmb;
    await saveAtmosphereStore(store);
    draft.dirty = false;

    const targetUsers = targetUserIdsForGroup(gid, store, { mode: "ambient" });
    const label = ambientLabelOf(nextAmb);
    const groupName = grp ? grp.name : "";

    if (hasSound) {
      broadcast("gmAmbient", {
        action: "apply",
        groupId: gid,
        playing: true,
        master: nextAmb.master,
        layers: nextAmb.layers,
        preset: nextAmb.preset,
        label,
        groupName,
        targetUsers
      }, { recipients: targetUsers });
      applyGmMonitorIfActive(store, gid, nextAmb);
      ui.notifications.info(`Эмбиент «${label}» включён для: ${grp ? grp.name : "Все игроки"}.`);
    } else {
      syncUsersAmbientBroadcast(targetUsers, store);
      if (gmMonitorGroupId === gid) ambientEngine.stop();
      ui.notifications.info(`Тишина установлена для: ${grp ? grp.name : "Все игроки"}.`);
    }
    this.render();
  }

  static async #onStopGroupAmbient() {
    const store = readAtmosphereStore();
    const gid = store.selectedGroupId;
    const grp = gid === "all" ? null : store.groups.find(g => g.id === gid);
    if (grp) grp.ambient.playing = false;
    else store.allAmbient.playing = false;
    await saveAtmosphereStore(store);
    if (this.#draftAmb && this.#draftAmb.groupId === gid) this.#draftAmb.dirty = false;

    const affectedUsers = targetUserIdsForGroup(gid, store, { mode: "ambient" });
    syncUsersAmbientBroadcast(affectedUsers, store);
    if (gmMonitorGroupId === gid) ambientEngine.stop();
    ui.notifications.info(`Эмбиент остановлен для: ${grp ? grp.name : "Все игроки"}.`);
    this.render();
  }

  static async #onTogglePlaylist(_ev, target) {
    const id = target?.dataset?.id || target?.closest("[data-id]")?.dataset?.id;
    const pl = id ? game.playlists?.get(id) : null;
    if (!pl) return;
    if (pl.playing) {
      await pl.stopAll().catch(() => {});
    } else {
      for (const other of game.playlists ?? []) {
        if (other.id !== pl.id && other.playing) await other.stopAll().catch(() => {});
      }
      await pl.playAll().catch(() => {});
    }
    this.render();
  }

  static async #onStopAllPlaylists() {
    for (const pl of game.playlists ?? []) {
      if (pl.playing) await pl.stopAll().catch(() => {});
    }
    this.render();
  }

  /* ── Вкладка 2: Заставки глав и локаций ───────────────────────────────── */

  static async #onDecChapter() {
    const store = readAtmosphereStore();
    this.#captureVisibleFields(store);
    const grp = store.groups.find(g => g.id === store.selectedGroupId);
    const next = Math.max(1, (grp ? grp.chapterNum : store.allChapterNum) - 1);
    if (grp) grp.chapterNum = next;
    else store.allChapterNum = next;
    const d = this.#getChapterDraft(store);
    d.chapter = `ГЛАВА ${toRoman(next)}`;
    this.#commitChapterDraftToStore(store, d);
    await saveAtmosphereStore(store);
    this.render();
  }

  static async #onIncChapter() {
    const store = readAtmosphereStore();
    this.#captureVisibleFields(store);
    const grp = store.groups.find(g => g.id === store.selectedGroupId);
    const next = Math.min(999, (grp ? grp.chapterNum : store.allChapterNum) + 1);
    if (grp) grp.chapterNum = next;
    else store.allChapterNum = next;
    const d = this.#getChapterDraft(store);
    d.chapter = `ГЛАВА ${toRoman(next)}`;
    this.#commitChapterDraftToStore(store, d);
    await saveAtmosphereStore(store);
    this.render();
  }

  static #onSetKickerPreset(_ev, target) {
    this.#captureVisibleFields();
    const val = String(target?.dataset?.kicker ?? "").trim();
    if (!val) return;
    this.#getChapterDraft().chapter = val;
    this.render();
  }

  static #onFillCalendarDate() {
    this.#captureVisibleFields();
    this.#getChapterDraft().subtitle = buildCalendarSubtitle();
    this.render();
  }

  static #onSelectChapterStyle(_ev, target) {
    this.#captureVisibleFields();
    const key = target?.dataset?.style;
    if (CHAPTER_STYLES[key]) this.#getChapterDraft().style = key;
    this.render();
  }

  static #onSelectChapterSound(_ev, target) {
    this.#captureVisibleFields();
    const key = target?.dataset?.sound;
    if (CHAPTER_SOUNDS[key]) this.#getChapterDraft().sound = key;
    this.render();
  }

  static #onPreviewChapterSound() {
    this.#captureVisibleFields();
    const key = this.#getChapterDraft().sound;
    playChapterAudio(key);
  }

  static #onPreviewChapter() {
    this.#captureVisibleFields();
    const d = this.#getChapterDraft();
    if (!d.title.trim() && !d.chapter.trim()) {
      return ui.notifications.warn("Введите надзаголовок или название локации/главы.");
    }
    renderTitleCardOverlay({ ...d, preview: true });
  }

  static async #onSaveChapterTemplate() {
    const store = readAtmosphereStore();
    this.#captureVisibleFields(store);
    const d = this.#getChapterDraft(store);
    if (!d.title.trim() && !d.chapter.trim()) {
      return ui.notifications.warn("Введите название заставки, чтобы сохранить шаблон.");
    }
    this.#commitChapterDraftToStore(store, d);
    const entry = {
      id: foundry.utils.randomID(8),
      chapter: d.chapter.trim(),
      title: d.title.trim(),
      subtitle: d.subtitle.trim(),
      epigraph: d.epigraph.trim(),
      style: d.style,
      sound: d.sound,
      duration: clampInt(d.duration, 4, 10, 6)
    };
    store.savedChapters = [entry, ...store.savedChapters].slice(0, SAVED_CHAPTERS_MAX);
    await saveAtmosphereStore(store);
    ui.notifications.info(`Шаблон заставки «${entry.title || entry.chapter}» сохранён.`);
    this.render();
  }

  static async #onShowChapter() {
    const store = readAtmosphereStore();
    this.#captureVisibleFields(store);
    const d = this.#getChapterDraft(store);
    if (!d.title.trim() && !d.chapter.trim()) {
      return ui.notifications.warn("Введите заголовок или номер главы.");
    }
    this.#commitChapterDraftToStore(store, d);
    await saveAtmosphereStore(store);
    const gid = store.selectedGroupId;
    const grp = gid === "all" ? null : store.groups.find(g => g.id === gid);
    const scoped = Boolean(grp);
    const targetUsers = targetUserIdsForGroup(gid, store, { mode: "all" });
    if (scoped && !targetUsers.length) {
      ui.notifications.warn(`В «${grp.name}» пока нет игроков — заставка показана только ведущему.`);
    }
    const payload = {
      chapter: d.chapter.trim(),
      title: d.title.trim(),
      subtitle: d.subtitle.trim(),
      epigraph: d.epigraph.trim(),
      style: d.style,
      sound: d.sound,
      duration: clampInt(d.duration, 4, 10, 6),
      scoped,
      targetUsers
    };
    renderTitleCardOverlay({ ...payload, preview: true });
    const gmIds = [...(game.users ?? [])].filter(u => u.isGM).map(u => u.id);
    const titleRecips = scoped || targetUsers.length ? [...new Set([...targetUsers, ...gmIds])] : null;
    broadcast("gmTitleCard", payload, titleRecips ? { recipients: titleRecips } : null);
    ui.notifications.info(`Заставка показана: ${grp ? grp.name : "Все игроки"}.`);
  }

  static #onLoadChapterTemplate(_ev, target) {
    const id = target?.dataset?.id || target?.closest("[data-id]")?.dataset?.id;
    const store = readAtmosphereStore();
    const entry = store.savedChapters.find(c => c.id === id);
    if (!entry) return;
    this.#chapterDrafts.set(store.selectedGroupId, {
      chapter: entry.chapter,
      title: entry.title,
      subtitle: entry.subtitle,
      epigraph: entry.epigraph,
      style: entry.style,
      sound: entry.sound,
      duration: entry.duration
    });
    this.render();
  }

  static #onShowSavedChapter(_ev, target) {
    const id = target?.dataset?.id || target?.closest("[data-id]")?.dataset?.id;
    const store = readAtmosphereStore();
    const entry = store.savedChapters.find(c => c.id === id);
    if (!entry) return;
    const gid = store.selectedGroupId;
    const grp = gid === "all" ? null : store.groups.find(g => g.id === gid);
    const payload = {
      ...entry,
      scoped: Boolean(grp),
      targetUsers: targetUserIdsForGroup(gid, store, { mode: "all" })
    };
    renderTitleCardOverlay({ ...payload, preview: true });
    const gmIds = [...(game.users ?? [])].filter(u => u.isGM).map(u => u.id);
    const titleRecips = payload.scoped || payload.targetUsers.length ? [...new Set([...payload.targetUsers, ...gmIds])] : null;
    broadcast("gmTitleCard", payload, titleRecips ? { recipients: titleRecips } : null);
    ui.notifications.info(`Заставка «${entry.title || entry.chapter}» показана: ${grp ? grp.name : "Все игроки"}.`);
  }

  static async #onDeleteChapterTemplate(_ev, target) {
    this.#captureVisibleFields();
    const id = target?.dataset?.id || target?.closest("[data-id]")?.dataset?.id;
    if (!id) return;
    const store = readAtmosphereStore();
    store.savedChapters = store.savedChapters.filter(c => c.id !== id);
    await saveAtmosphereStore(store);
    this.render();
  }

  /* ── Вкладка 3: Медальон и тайные предчувствия ────────────────────────── */

  static #onToggleMedRecipient(_ev, target) {
    this.#captureVisibleFields();
    const uid = target?.dataset?.userId || target?.closest("[data-user-id]")?.dataset?.userId;
    if (!uid) return;
    const store = readAtmosphereStore();
    const set = this.#resolveMedRecipients(store);
    if (set.has(uid)) set.delete(uid);
    else set.add(uid);
    this.#medDraft.recipients = set;
    this.render();
  }

  static #onSelectChronicleRecipients() {
    this.#captureVisibleFields();
    const store = readAtmosphereStore();
    this.#medDraft.recipients = new Set(targetUserIdsForGroup(store.selectedGroupId, store, { mode: "all" }));
    this.render();
  }

  static #onClearRecipients() {
    this.#captureVisibleFields();
    this.#medDraft.recipients = new Set();
    this.render();
  }

  static #onSelectThreat(_ev, target) {
    this.#captureVisibleFields();
    const key = target?.dataset?.threat;
    if (MEDALLION_THREATS[key]) this.#medDraft.threat = key;
    this.render();
  }

  static #onSelectIntensity(_ev, target) {
    this.#captureVisibleFields();
    const key = target?.dataset?.intensity;
    if (MEDALLION_INTENSITIES[key]) this.#medDraft.intensity = key;
    this.render();
  }

  static #onPickQuickOmen(_ev, target) {
    this.#captureVisibleFields();
    const idx = Number(target?.dataset?.idx);
    const omen = QUICK_OMENS[idx];
    if (!omen) return;
    this.#medDraft.text = omen.text;
    if (MEDALLION_THREATS[omen.threat]) this.#medDraft.threat = omen.threat;
    this.render();
  }

  static #onPreviewMedallion() {
    this.#captureVisibleFields();
    triggerMedallionTremor({
      threat: this.#medDraft.threat,
      intensity: this.#medDraft.intensity,
      text: this.#medDraft.text,
      preview: true
    });
  }

  static async #onSendMedallion() {
    this.#captureVisibleFields();
    const store = readAtmosphereStore();
    const targets = [...this.#resolveMedRecipients(store)];
    if (!targets.length) {
      return ui.notifications.warn("Выберите хотя бы одного игрока для предчувствия медальона.");
    }
    const threatKey = MEDALLION_THREATS[this.#medDraft.threat] ? this.#medDraft.threat : "monster";
    const threat = MEDALLION_THREATS[threatKey];
    const intensity = MEDALLION_INTENSITIES[this.#medDraft.intensity] ? this.#medDraft.intensity : "med";
    const text = String(this.#medDraft.text ?? "").trim() || "Медальон ощутимо задрожал на груди.";

    const payload = { threat: threatKey, intensity, text, targetUsers: targets };
    const gmIds = [...(game.users ?? [])].filter(u => u.isGM).map(u => u.id);
    broadcast("gmMedallionTremor", payload, { recipients: [...targets, ...gmIds] });

    if (this.#medDraft.whisper) {
      const gmIds = ChatMessage.getWhisperRecipients("GM").map(u => u.id);
      const whisper = [...new Set([...targets, ...gmIds])];
      await ChatMessage.create({
        speaker: { alias: "Медальон" },
        whisper,
        content: `<div class="vedmak-card vd-omen-card">
          <header class="card-head">
            <span class="card-glyph"><i class="fa-solid ${esc(threat.icon)}"></i></span>
            <div class="card-ident">
              <span class="card-name">Дрожь медальона</span>
              <span class="card-sub">${esc(threat.badge)}</span>
            </div>
          </header>
          <div class="card-body"><p>${esc(text)}</p></div>
        </div>`
      });
    }

    const names = targets.map(id => game.users?.get(id)?.name).filter(Boolean);
    ui.notifications.info(`Дрожь медальона отправлена: ${names.join(", ")}.`);
  }
}

/* -------------------------------------------------------------------------- */
/*  Кнопка чата «Заставка прибытия» из карты Континента (vedmak-map)          */
/* -------------------------------------------------------------------------- */

let chatActionBound = false;
export function registerAtmosphereChatActions() {
  if (chatActionBound) return;
  chatActionBound = true;
  registerChatAction("mapArrivalTitleCard", async (_message, button) => {
    if (!game.user?.isGM) return refuse("Показать заставку прибытия может только ведущий.");
    const title = String(button?.dataset?.title ?? "").trim();
    const realm = String(button?.dataset?.realm ?? "").trim();
    if (!title) return;
    await quickShowLocationCard({
      kicker: "ПРИБЫТИЕ",
      title,
      subtitle: realm
    });
  });
}
registerAtmosphereChatActions();
