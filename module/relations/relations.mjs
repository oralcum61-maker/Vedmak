// Карта отношений: одна на весь мир, общая для ведущего и игроков (PLAN 4.307).
// Здесь — лёгкая часть, которая грузится при старте: настройка мира, виды связей, правки через ведущего
// по сокету и обновление открытых карт. Сама карта (SVG, перетаскивание, окна правки) — relation-map-ui.mjs.
//
// Хранится всё в мировой настройке `relationMap`: игроки её читают, а пишет только ведущий — правки игроков
// идут операциями `relationMapOp` на activeGM, по одной за раз. Узел запоминает имя и картинку жетона, поэтому
// актёр, к которому у игрока нет доступа, всё равно виден на карте жетоном и именем.

import { asGM, registerGMHandler } from "../core/sockets.mjs";

const SYS = "vedmak";
export const REL_SETTING = "relationMap";

/**
 * Виды связей. `dir: true` — связь направленная (кто к кому), по умолчанию со стрелкой;
 * `false` — взаимная, без стрелок. Цвет — по смыслу: тёплые — близость, киноварь — вражда, холодные — расчёт.
 */
export const REL_TYPES = [
  { key: "family",   label: "Семья",       color: "#d2b48a", dir: false },
  { key: "love",     label: "Любовь",      color: "#d98a9c", dir: true },
  { key: "friend",   label: "Друг",        color: "#93b58f", dir: false },
  { key: "ally",     label: "Союзник",     color: "#86a3c0", dir: false },
  { key: "mentor",   label: "Наставник",   color: "#b2a8d8", dir: true },
  { key: "respect",  label: "Уважение",    color: "#d8d2c2", dir: true },
  { key: "debt",     label: "Долг",        color: "#c9a35c", dir: true, dash: "10 5" },
  { key: "employer", label: "Наниматель",  color: "#9fb0a8", dir: true, dash: "10 5" },
  { key: "rival",    label: "Соперник",    color: "#d79a5e", dir: false, dash: "12 6" },
  { key: "distrust", label: "Недоверие",   color: "#a19b8f", dir: true, dash: "4 5" },
  { key: "envy",     label: "Зависть",     color: "#b7ba62", dir: true, dash: "8 5" },
  { key: "fear",     label: "Страх",       color: "#9a8fc0", dir: true, dash: "2 5" },
  { key: "enemy",    label: "Враг",        color: "#d0553a", dir: false },
  { key: "hate",     label: "Ненависть",   color: "#e0442a", dir: true, width: 3.2 },
  // Своя линия: название, цвет и штрих задаёт тот, кто её провёл (ключ "other" — бывшее «Другое»)
  { key: "other",    label: "Своя",        color: "#bab4a8", dir: false, dash: "2 5", custom: true }
];
export const REL_TYPE = Object.fromEntries(REL_TYPES.map(t => [t.key, t]));

/** Цвета своей линии — приглушённые, в духе листа. */
export const REL_COLORS = ["#e2ddd0", "#bab4a8", "#d2b48a", "#c9a35c", "#d79a5e", "#d0553a", "#d98a9c", "#b2a8d8", "#86a3c0", "#93b58f"];
/** Штрих своей линии. */
export const REL_DASHES = { solid: { label: "Сплошная", dash: null }, dash: { label: "Штрих", dash: "10 5" }, dot: { label: "Точки", dash: "2 5" } };

/** Как рисовать связь: у своей линии — её название, цвет и штрих, у остальных — по виду. */
export function edgeStyle(e) {
  const t = REL_TYPE[e?.type] ?? REL_TYPE.other;
  if (!t.custom) return { label: t.label, color: t.color, dash: t.dash ?? null, width: t.width ?? 2.2 };
  return {
    label: e.label || t.label,
    color: REL_COLORS.includes(e.color) ? e.color : t.color,
    dash: e.dash && REL_DASHES[e.dash] ? REL_DASHES[e.dash].dash : t.dash,
    width: 2.2
  };
}

const DIRS = new Set(["none", "ab", "ba"]);
const MAX_NOTE = 200;
const MAX_EDGE_LABEL = 40;
const MAX_BEND = 800;
const MAX_LABEL = 60;
const MAX_NODES = 400;
const MAX_EDGES = 1200;

/** Пустая карта. */
export function emptyMap() {
  return { v: 1, locked: false, nodes: [], edges: [] };
}

/** Карта из настройки — всегда целая и с массивами, даже если там мусор. */
export function readMap() {
  let raw;
  try { raw = game.settings.get(SYS, REL_SETTING); } catch { raw = null; }
  return normalizeMap(raw);
}

export function normalizeMap(raw) {
  const map = emptyMap();
  if (!raw || typeof raw !== "object") return map;
  map.locked = !!raw.locked;
  const ids = new Set();
  for (const n of Array.isArray(raw.nodes) ? raw.nodes : []) {
    if (!n || typeof n.id !== "string" || ids.has(n.id) || typeof n.uuid !== "string") continue;
    ids.add(n.id);
    map.nodes.push({
      id: n.id, uuid: n.uuid,
      name: String(n.name ?? ""), img: String(n.img ?? ""), label: String(n.label ?? ""),
      x: Number.isFinite(Number(n.x)) ? Number(n.x) : 0,
      y: Number.isFinite(Number(n.y)) ? Number(n.y) : 0,
      hidden: !!n.hidden, by: String(n.by ?? "")
    });
  }
  const eids = new Set();
  for (const e of Array.isArray(raw.edges) ? raw.edges : []) {
    if (!e || typeof e.id !== "string" || eids.has(e.id) || !ids.has(e.a) || !ids.has(e.b) || e.a === e.b) continue;
    eids.add(e.id);
    map.edges.push({
      id: e.id, a: e.a, b: e.b,
      type: REL_TYPE[e.type] ? e.type : "other",
      dir: DIRS.has(e.dir) ? e.dir : "none",
      note: String(e.note ?? ""), hidden: !!e.hidden, by: String(e.by ?? ""),
      label: String(e.label ?? "").slice(0, MAX_EDGE_LABEL),
      color: REL_COLORS.includes(e.color) ? e.color : "",
      dash: REL_DASHES[e.dash] ? e.dash : "",
      bend: Number.isFinite(e.bend) ? Math.max(-MAX_BEND, Math.min(MAX_BEND, Math.round(e.bend))) : null
    });
  }
  return map;
}

/**
 * Что видит пользователь: ведущему — всё (скрытое помечено), игроку — без скрытых связей и узлов,
 * а со скрытым узлом пропадают и все его связи.
 */
export function visibleMap(map = readMap(), user = game.user) {
  if (user?.isGM) return map;
  const nodes = map.nodes.filter(n => !n.hidden);
  const ids = new Set(nodes.map(n => n.id));
  const edges = map.edges.filter(e => !e.hidden && ids.has(e.a) && ids.has(e.b));
  return { ...map, nodes, edges };
}

/** Картинка жетона актёра: у шаблона жетона со звёздочкой (случайный образ) — портрет. */
export function actorTokenImg(actor) {
  const tex = actor?.token?.texture?.src ?? actor?.prototypeToken?.texture?.src ?? "";
  if (tex && !tex.includes("*")) return tex;
  return actor?.img || "icons/svg/mystery-man.svg";
}

/** Имя, которое видно на жетоне (у незнакомца это может быть не настоящее имя актёра). */
export function actorTokenName(actor) {
  return String(actor?.token?.name || actor?.prototypeToken?.name || actor?.name || "—");
}

/** Базовый актёр: у жетона без связи — актёр мира, чтобы один персонаж был одним узлом. */
function baseActor(doc) {
  if (!doc) return null;
  const actor = doc.documentName === "Actor" ? doc : doc.actor ?? null;
  if (!actor) return null;
  return actor.isToken ? (game.actors.get(actor.id) ?? actor) : actor;
}

/* ------------------------------------------------------------------ Правки */

/**
 * Применить операцию к карте. Вызывается только у activeGM (обработчик сокета) — права проверяются здесь же,
 * по пользователю, которого назвал сервер Foundry, а не по данным запроса.
 * @returns {{ok: boolean, id?: string, error?: string}}
 */
async function applyOp(data, userId) {
  const user = game.users.get(userId);
  if (!user) return { ok: false, error: "Нет пользователя." };
  const gm = !!user.isGM;
  const map = readMap();
  const op = String(data?.op ?? "");
  const nodeById = id => map.nodes.find(n => n.id === id);
  const edgeById = id => map.edges.find(e => e.id === id);
  const seesNode = n => !!n && (gm || !n.hidden);
  if (!gm && map.locked && op !== "noop") return { ok: false, error: "Ведущий закрыл карту для правки." };

  switch (op) {
    case "addNode": {
      const actor = baseActor(await fromUuid(String(data.uuid ?? "")));
      if (!actor) return { ok: false, error: "Актёр не найден." };
      if (!gm && !actor.testUserPermission(user, "LIMITED")) return { ok: false, error: "Этого актёра вам не видно." };
      const existing = map.nodes.find(n => n.uuid === actor.uuid);
      if (existing) {
        if (!seesNode(existing)) return { ok: false, error: "Актёр уже на карте." };
        return { ok: true, id: existing.id, existed: true };
      }
      if (map.nodes.length >= MAX_NODES) return { ok: false, error: "На карте уже слишком много узлов." };
      const id = foundry.utils.randomID(10);
      map.nodes.push({
        id, uuid: actor.uuid, name: actorTokenName(actor), img: actorTokenImg(actor), label: "",
        x: Math.round(Number(data.x) || 0), y: Math.round(Number(data.y) || 0), hidden: false, by: userId
      });
      await save(map);
      return { ok: true, id };
    }
    case "moveNode": {
      const n = nodeById(data.id);
      if (!seesNode(n)) return { ok: false, error: "Узел не найден." };
      const x = Number(data.x), y = Number(data.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, error: "Неверные координаты." };
      n.x = Math.round(Math.max(-1e5, Math.min(1e5, x)));
      n.y = Math.round(Math.max(-1e5, Math.min(1e5, y)));
      await save(map);
      return { ok: true, id: n.id };
    }
    case "setNode": {
      const n = nodeById(data.id);
      if (!n) return { ok: false, error: "Узел не найден." };
      if (!gm) return { ok: false, error: "Это может только ведущий." };
      if ("hidden" in data) n.hidden = !!data.hidden;
      if ("label" in data) n.label = String(data.label ?? "").trim().slice(0, MAX_LABEL);
      await save(map);
      return { ok: true, id: n.id };
    }
    case "removeNode": {
      const n = nodeById(data.id);
      if (!seesNode(n)) return { ok: false, error: "Узел не найден." };
      const touching = map.edges.filter(e => e.a === n.id || e.b === n.id);
      if (!gm && (n.by !== userId || touching.some(e => e.by !== userId))) {
        return { ok: false, error: "Убрать с карты можно только своего актёра без чужих связей." };
      }
      map.nodes = map.nodes.filter(x => x.id !== n.id);
      map.edges = map.edges.filter(e => e.a !== n.id && e.b !== n.id);
      await save(map);
      return { ok: true, id: n.id };
    }
    case "addEdge": {
      const a = nodeById(data.a), b = nodeById(data.b);
      if (!seesNode(a) || !seesNode(b) || a.id === b.id) return { ok: false, error: "Связь нужна между двумя разными узлами." };
      const type = REL_TYPE[data.type] ? data.type : "other";
      const dir = DIRS.has(data.dir) ? data.dir : (REL_TYPE[type].dir ? "ab" : "none");
      // Повтор того же вида между теми же двумя не заводим; своих линий может быть сколько угодно
      const dup = !REL_TYPE[type].custom && map.edges.find(e => e.type === type && ((e.a === a.id && e.b === b.id) || (e.a === b.id && e.b === a.id)));
      if (dup && (gm || !dup.hidden)) return { ok: true, id: dup.id, existed: true };
      if (map.edges.length >= MAX_EDGES) return { ok: false, error: "На карте уже слишком много связей." };
      const id = foundry.utils.randomID(10);
      map.edges.push(customFields(data, {
        id, a: a.id, b: b.id, type, dir,
        note: String(data.note ?? "").trim().slice(0, MAX_NOTE),
        hidden: gm ? !!data.hidden : false, by: userId,
        label: "", color: "", dash: "", bend: null
      }));
      await save(map);
      return { ok: true, id };
    }
    case "setEdge": {
      const e = edgeById(data.id);
      if (!e || (!gm && e.hidden)) return { ok: false, error: "Связь не найдена." };
      if (!gm && e.by !== userId) return { ok: false, error: "Чужую связь меняет только ведущий." };
      if ("type" in data && REL_TYPE[data.type]) e.type = data.type;
      if ("dir" in data && DIRS.has(data.dir)) e.dir = data.dir;
      if ("note" in data) e.note = String(data.note ?? "").trim().slice(0, MAX_NOTE);
      if ("hidden" in data && gm) e.hidden = !!data.hidden;
      customFields(data, e);
      await save(map);
      return { ok: true, id: e.id };
    }
    case "bendEdge": {
      const e = edgeById(data.id);
      if (!e || (!gm && e.hidden)) return { ok: false, error: "Связь не найдена." };
      const v = data.bend === null || data.bend === undefined ? null : Number(data.bend);
      if (v !== null && !Number.isFinite(v)) return { ok: false, error: "Неверный изгиб." };
      e.bend = v === null ? null : Math.max(-MAX_BEND, Math.min(MAX_BEND, Math.round(v)));
      await save(map);
      return { ok: true, id: e.id };
    }
    case "removeEdge": {
      const e = edgeById(data.id);
      if (!e || (!gm && e.hidden)) return { ok: false, error: "Связь не найдена." };
      if (!gm && e.by !== userId) return { ok: false, error: "Чужую связь убирает только ведущий." };
      map.edges = map.edges.filter(x => x.id !== e.id);
      await save(map);
      return { ok: true, id: e.id };
    }
    case "setLocked": {
      if (!gm) return { ok: false, error: "Это может только ведущий." };
      map.locked = !!data.locked;
      await save(map);
      return { ok: true };
    }
    default:
      return { ok: false, error: "Неизвестная правка карты." };
  }
}

/** Название, цвет и штрих своей линии из запроса (чужие значения отбрасываются). */
function customFields(data, into) {
  if ("label" in data) into.label = String(data.label ?? "").trim().slice(0, MAX_EDGE_LABEL);
  if ("color" in data) into.color = REL_COLORS.includes(data.color) ? data.color : "";
  if ("dash" in data) into.dash = REL_DASHES[data.dash] ? data.dash : "";
  return into;
}

async function save(map) {
  await game.settings.set(SYS, REL_SETTING, normalizeMap(map));
}

/**
 * Правка карты от лица текущего пользователя: у ведущего сразу, у игрока — через ведущего.
 * Отказ показывает уведомлением и возвращает null.
 */
export async function relationOp(data) {
  const res = await asGM("relationMapOp", data);
  if (!res) {
    if (game.users.activeGM) ui.notifications.warn("Карта отношений: ведущий не ответил, правка не сохранена.");
    return null;
  }
  if (!res.ok) {
    ui.notifications.warn(`Карта отношений: ${res.error ?? "правка отклонена."}`);
    return null;
  }
  return res;
}

/* --------------------------------------------------------- Открытые карты */

/** Смонтированные карты (на листах и в окне): каждая умеет `refresh()`. */
export const MOUNTED = (globalThis.__vedmakRelationMaps ??= new Set());

function refreshAll() {
  for (const view of [...MOUNTED]) {
    if (!view.alive) { MOUNTED.delete(view); continue; }
    try { view.refresh(); } catch (err) { console.error("vedmak | карта отношений", err); }
  }
}

let uiModule = null;
export const loadRelationUi = () => (uiModule ??= import("./relation-map-ui.mjs"));

/** Открыть карту отношений отдельным окном (с выделенным актёром, если он есть). */
export async function openRelationMap(focusUuid = "") {
  const [{ ensureRareCss }, m] = await Promise.all([import("../apps/lazy-ui.mjs"), loadRelationUi()]);
  await ensureRareCss();
  return m.openRelationWindow(focusUuid);
}

/* -------------------------------------------------------------- Регистрация */

export function registerRelations() {
  game.settings.register(SYS, "relationMap", {
    scope: "world", config: false, type: Object, default: emptyMap(),
    onChange: () => refreshAll()
  });

  registerGMHandler("relationMapOp", (data, userId) => applyOp(data, userId), {
    auth: "active", queueGroup: "relationMap", serialKey: () => "map"
  });

  // Имя и жетон узла следуют за актёром: обновляет только activeGM, одной записью
  let pending = null;
  const touch = actor => {
    if (!game.users.activeGM?.isSelf || !actor || actor.isToken) return;
    const map = readMap();
    if (!map.nodes.some(n => n.uuid === actor.uuid)) return;
    clearTimeout(pending);
    pending = setTimeout(async () => {
      const fresh = readMap();
      let changed = false;
      for (const n of fresh.nodes) {
        const a = n.uuid.startsWith("Actor.") ? game.actors.get(n.uuid.slice(6)) : null;
        if (!a) continue;
        const name = actorTokenName(a), img = actorTokenImg(a);
        if (n.name !== name || n.img !== img) { n.name = name; n.img = img; changed = true; }
      }
      if (changed) await save(fresh);
    }, 400);
  };
  Hooks.on("updateActor", (actor, change) => {
    if (!("name" in change) && !("img" in change) && !("prototypeToken" in change)) return;
    touch(actor);
  });

  // Кнопка в каталоге актёров — для всех: карта общая
  Hooks.on("renderActorDirectory", (_app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector(".directory-header .header-actions") ?? root?.querySelector(".directory-header");
    if (!header || header.querySelector(".vd-rel-open")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-rel-open";
    btn.dataset.tooltip = "Карта отношений: кто кому друг, враг, родня";
    btn.textContent = "Карта отношений";
    btn.addEventListener("click", () => openRelationMap());
    header.append(btn);
  });
}
