// Карты отношений: несколько на мир, общие для ведущего и игроков (PLAN 4.307, 4.311).
// Здесь — лёгкая часть, которая грузится при старте: настройка мира, виды связей, правки через ведущего
// по сокету и обновление открытых карт. Сама карта (SVG, перетаскивание, окна правки) — relation-map-ui.mjs.
//
// Хранится всё в мировой настройке `relationMaps` ({ v: 2, maps: [...] }): игроки её читают, а пишет только ведущий —
// правки игроков идут операциями `relationMapOp` на activeGM, по одной за раз. Узел — актёр (запоминает имя и картинку
// жетона, поэтому актёр без доступа игроку всё равно виден жетоном и именем) или просто картинка с подписью.
// Прежняя единственная карта (настройка `relationMap`, 4.307) читается как первая карта, пока набор карт не записан.

import { asGM, registerGMHandler, setWorldSetting } from "../core/sockets.mjs";

const SYS = "vedmak";
export const REL_SETTING = "relationMaps";
/** Настройка 4.307 с одной картой — только для чтения прежних миров. */
export const REL_LEGACY = "relationMap";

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
const MAX_MAP_NAME = 60;
const MAX_IMG = 500;
const MAX_NODES = 400;
const MAX_EDGES = 1200;
export const MAX_MAPS = 30;
export const DEFAULT_MAP_NAME = "Карта отношений";

/**
 * Путь картинки узла: файл Foundry или ссылка. Пустая строка — нельзя (схемы javascript:/data:/vbscript:, переводы
 * строк, слишком длинный путь): картинка уходит в настройку мира и в атрибут href у всех клиентов.
 */
export function safeImg(src) {
  const s = String(src ?? "").trim();
  if (!s || s.length > MAX_IMG || /[\u0000-\u001f"<>]/.test(s)) return "";
  if (/^\s*(javascript|data|vbscript|blob):/i.test(s)) return "";
  return s;
}

/** Подпись картинки по имени файла: «stary_zamok.webp» → «stary zamok». */
export function imgTitle(src) {
  const file = String(src ?? "").split(/[?#]/)[0].split("/").pop() ?? "";
  let name = file.replace(/\.[a-z0-9]{2,5}$/i, "");
  try { name = decodeURIComponent(name); } catch { /* имя как есть */ }
  return name.replace(/[_-]+/g, " ").trim().slice(0, MAX_LABEL);
}

/** Узел-картинка (без актёра). */
export const isImageNode = n => !!n && !n.uuid;

/** Пустая карта. */
export function emptyMap(name = DEFAULT_MAP_NAME, id = "main") {
  return { id, name, locked: false, hidden: false, nodes: [], edges: [] };
}

/** Пустой набор карт: одна пустая карта. */
export function emptyStore() {
  return { v: 2, maps: [emptyMap()] };
}

/** Одна карта — всегда целая и с массивами, даже если в настройке мусор. */
export function normalizeMap(raw, fallbackId = "main", fallbackName = DEFAULT_MAP_NAME) {
  const map = emptyMap(fallbackName, fallbackId);
  if (!raw || typeof raw !== "object") return map;
  if (typeof raw.id === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(raw.id)) map.id = raw.id;
  const name = String(raw.name ?? "").trim().slice(0, MAX_MAP_NAME);
  if (name) map.name = name;
  map.locked = !!raw.locked;
  map.hidden = !!raw.hidden;
  const ids = new Set();
  for (const n of Array.isArray(raw.nodes) ? raw.nodes : []) {
    if (!n || typeof n.id !== "string" || ids.has(n.id)) continue;
    const uuid = typeof n.uuid === "string" ? n.uuid : "";
    const img = uuid ? String(n.img ?? "") : safeImg(n.img);
    // Узел — актёр (uuid) или картинка (без uuid, но с путём)
    if (!uuid && !img) continue;
    ids.add(n.id);
    map.nodes.push({
      id: n.id, uuid,
      name: String(n.name ?? "").slice(0, uuid ? 200 : MAX_LABEL), img, label: String(n.label ?? ""),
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

/** Набор карт: целый, с уникальными id и хотя бы одной картой. */
export function normalizeStore(raw) {
  const store = { v: 2, maps: [] };
  const seen = new Set();
  for (const m of Array.isArray(raw?.maps) ? raw.maps.slice(0, MAX_MAPS) : []) {
    const map = normalizeMap(m, `map${store.maps.length + 1}`);
    if (seen.has(map.id)) map.id = `${map.id}${store.maps.length + 1}`;
    if (seen.has(map.id)) continue;
    seen.add(map.id);
    store.maps.push(map);
  }
  if (!store.maps.length) store.maps.push(emptyMap());
  return store;
}

const getSetting = key => {
  try { return game.settings.get(SYS, key); } catch { return null; }
};

/** Все карты мира. Пока набор не записан (мир до 4.311), единственная карта — прежняя `relationMap`. */
export function readStore() {
  const raw = getSetting(REL_SETTING);
  if (raw?.v === 2) return normalizeStore(raw);
  return { v: 2, maps: [normalizeMap(getSetting(REL_LEGACY), "main", DEFAULT_MAP_NAME)] };
}

/** Карты, которые видит пользователь: игроку — без скрытых ведущим. */
export function visibleMaps(store = readStore(), user = game.user) {
  return user?.isGM ? store.maps : store.maps.filter(m => !m.hidden);
}

/** Карта по id; без id или по неизвестному id — первая видимая пользователю. */
export function readMap(mapId = "", user = game.user) {
  const maps = visibleMaps(readStore(), user);
  return maps.find(m => m.id === mapId) ?? (mapId ? null : maps[0] ?? null) ?? emptyMap();
}

/**
 * Что видит пользователь на карте: ведущему — всё (скрытое помечено), игроку — без скрытых связей и узлов,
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
export function actorTokenName(actor, { forGM = false } = {}) {
  const hidden = String(actor?.getFlag?.("vedmak", "hiddenName") || actor?.token?.getFlag?.("vedmak", "hiddenName") || "").trim();
  if (hidden && !forGM) return hidden;
  return String(actor?.token?.name || actor?.prototypeToken?.name || actor?.name || "—");
}

/** Базовый актёр: у жетона без связи — актёр мира, чтобы один персонаж был одним узлом. */
function baseActor(doc) {
  if (!doc) return null;
  const actor = doc.documentName === "Actor" ? doc : doc.actor ?? null;
  if (!actor) return null;
  return actor.isToken ? (game.actors.get(actor.id) ?? actor) : actor;
}

const clampXY = v => Math.round(Math.max(-1e5, Math.min(1e5, Number(v) || 0)));

/* ------------------------------------------------------------------ Правки */

/**
 * Применить операцию к картам. Вызывается только у activeGM (обработчик сокета) — права проверяются здесь же,
 * по пользователю, которого назвал сервер Foundry, а не по данным запроса.
 * Операции над узлами и связями берут карту из `data.map` (без неё — первая видимая карта пользователя).
 * @returns {{ok: boolean, id?: string, error?: string}}
 */
async function applyOp(data, userId) {
  const user = game.users.get(userId);
  if (!user) return { ok: false, error: "Нет пользователя." };
  const gm = !!user.isGM;
  const store = readStore();
  const op = String(data?.op ?? "");
  const seesMap = m => !!m && (gm || !m.hidden);
  const mapById = id => store.maps.find(m => m.id === id);

  // Карты целиком — только ведущий
  switch (op) {
    case "createMap": {
      if (!gm) return { ok: false, error: "Новую карту заводит ведущий." };
      if (store.maps.length >= MAX_MAPS) return { ok: false, error: `Карт уже ${MAX_MAPS} — больше не завести.` };
      const id = foundry.utils.randomID(10);
      const name = String(data.name ?? "").trim().slice(0, MAX_MAP_NAME) || `Карта ${store.maps.length + 1}`;
      store.maps.push({ ...emptyMap(name, id), hidden: !!data.hidden });
      await save(store);
      return { ok: true, id };
    }
    case "syncActors": {
      if (!gm) return { ok: false, error: "Это может только ведущий." };
      let changed = false;
      for (const map of store.maps) {
        for (const n of map.nodes) {
          const a = n.uuid.startsWith("Actor.") ? game.actors.get(n.uuid.slice(6)) : null;
          if (!a) continue;
          const name = actorTokenName(a), img = actorTokenImg(a);
          if (n.name !== name || n.img !== img) { n.name = name; n.img = img; changed = true; }
        }
      }
      if (changed) await save(store);
      return { ok: true, changed };
    }
    case "setMap": {
      if (!gm) return { ok: false, error: "Карту меняет ведущий." };
      const m = mapById(data.id);
      if (!m) return { ok: false, error: "Карта не найдена." };
      if ("name" in data) m.name = String(data.name ?? "").trim().slice(0, MAX_MAP_NAME) || m.name;
      if ("hidden" in data) m.hidden = !!data.hidden;
      if ("locked" in data) m.locked = !!data.locked;
      await save(store);
      return { ok: true, id: m.id };
    }
    case "deleteMap": {
      if (!gm) return { ok: false, error: "Карту удаляет ведущий." };
      const m = mapById(data.id);
      if (!m) return { ok: false, error: "Карта не найдена." };
      if (store.maps.length <= 1) return { ok: false, error: "Последнюю карту не удалить — её можно очистить." };
      store.maps = store.maps.filter(x => x.id !== m.id);
      await save(store);
      return { ok: true, id: m.id };
    }
  }

  // Остальное — внутри одной карты
  const map = data?.map ? mapById(String(data.map)) : visibleMaps(store, user)[0];
  if (!seesMap(map)) return { ok: false, error: "Карта не найдена." };
  const nodeById = id => map.nodes.find(n => n.id === id);
  const edgeById = id => map.edges.find(e => e.id === id);
  const seesNode = n => !!n && (gm || !n.hidden);
  if (!gm && map.locked && op !== "noop") return { ok: false, error: "Ведущий закрыл карту для правки." };
  /** Убрать узел может ведущий; игрок — только свой и без чужих связей. */
  const canRemove = n => gm || (n.by === userId && map.edges.every(e => (e.a !== n.id && e.b !== n.id) || e.by === userId));

  switch (op) {
    case "addNode": {
      if (map.nodes.length >= MAX_NODES) return { ok: false, error: "На карте уже слишком много узлов." };
      const x = clampXY(data.x), y = clampXY(data.y);
      // Картинка без актёра: файл Foundry или ссылка, подпись — своя или по имени файла
      if (!data.uuid) {
        const img = safeImg(data.img);
        if (!img) return { ok: false, error: "Нужна картинка: путь к файлу или ссылка." };
        const id = foundry.utils.randomID(10);
        const name = String(data.name ?? "").trim().slice(0, MAX_LABEL);
        map.nodes.push({ id, uuid: "", name, img, label: "", x, y, hidden: false, by: userId });
        await save(store);
        return { ok: true, id };
      }
      const actor = baseActor(await fromUuid(String(data.uuid ?? "")));
      if (!actor || (!gm && !actor.testUserPermission(user, "LIMITED"))) {
        return { ok: false, error: "Актёр не найден." };
      }
      const existing = map.nodes.find(n => n.uuid === actor.uuid);
      if (existing) {
        if (!seesNode(existing)) return { ok: false, error: "Актёр не найден." };
        return { ok: true, id: existing.id, existed: true };
      }
      const id = foundry.utils.randomID(10);
      map.nodes.push({
        id, uuid: actor.uuid, name: actorTokenName(actor), img: actorTokenImg(actor), label: "",
        x, y, hidden: false, by: userId
      });
      await save(store);
      return { ok: true, id };
    }
    case "moveNode": {
      const n = nodeById(data.id);
      if (!seesNode(n)) return { ok: false, error: "Узел не найден." };
      const x = Number(data.x), y = Number(data.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, error: "Неверные координаты." };
      n.x = clampXY(x);
      n.y = clampXY(y);
      await save(store);
      return { ok: true, id: n.id };
    }
    case "moveNodes": {
      // Перестановка выделенной группы одной записью
      const moves = Array.isArray(data.moves) ? data.moves.slice(0, MAX_NODES) : [];
      let moved = 0;
      for (const mv of moves) {
        const n = nodeById(mv?.id);
        const x = Number(mv?.x), y = Number(mv?.y);
        if (!seesNode(n) || !Number.isFinite(x) || !Number.isFinite(y)) continue;
        n.x = clampXY(x);
        n.y = clampXY(y);
        moved++;
      }
      if (!moved) return { ok: false, error: "Узлы не найдены." };
      await save(store);
      return { ok: true, moved };
    }
    case "setNode": {
      const n = nodeById(data.id);
      if (!seesNode(n)) return { ok: false, error: "Узел не найден." };
      const own = isImageNode(n) && n.by === userId;
      if (!gm && !own) return { ok: false, error: "Это может только ведущий." };
      if (!gm && ("hidden" in data || "label" in data)) return { ok: false, error: "Это может только ведущий." };
      if ("hidden" in data) n.hidden = !!data.hidden;
      if ("label" in data) n.label = String(data.label ?? "").trim().slice(0, MAX_LABEL);
      // Подпись и картинку узла-картинки правят ведущий и тот, кто её поставил
      if (isImageNode(n) && "name" in data) n.name = String(data.name ?? "").trim().slice(0, MAX_LABEL);
      if (isImageNode(n) && "img" in data) {
        const img = safeImg(data.img);
        if (!img) return { ok: false, error: "Нужна картинка: путь к файлу или ссылка." };
        n.img = img;
      }
      await save(store);
      return { ok: true, id: n.id };
    }
    case "setNodes": {
      if (!gm) return { ok: false, error: "Это может только ведущий." };
      const ids = new Set(Array.isArray(data.ids) ? data.ids : []);
      const list = map.nodes.filter(n => ids.has(n.id));
      if (!list.length) return { ok: false, error: "Узлы не найдены." };
      for (const n of list) if ("hidden" in data) n.hidden = !!data.hidden;
      await save(store);
      return { ok: true, changed: list.length };
    }
    case "removeNode": {
      const n = nodeById(data.id);
      if (!seesNode(n)) return { ok: false, error: "Узел не найден." };
      if (!canRemove(n)) return { ok: false, error: "Убрать с карты можно только своего актёра без чужих связей." };
      map.nodes = map.nodes.filter(x => x.id !== n.id);
      map.edges = map.edges.filter(e => e.a !== n.id && e.b !== n.id);
      await save(store);
      return { ok: true, id: n.id };
    }
    case "removeNodes": {
      // Убрать выделенное: только то, что пользователю можно убрать; остальное остаётся
      const ids = new Set(Array.isArray(data.ids) ? data.ids : []);
      const gone = new Set(map.nodes.filter(n => ids.has(n.id) && seesNode(n) && canRemove(n)).map(n => n.id));
      if (!gone.size) return { ok: false, error: "Из выделенного вам нечего убрать: только своё и без чужих связей." };
      map.nodes = map.nodes.filter(n => !gone.has(n.id));
      map.edges = map.edges.filter(e => !gone.has(e.a) && !gone.has(e.b));
      await save(store);
      return { ok: true, removed: gone.size, kept: ids.size - gone.size };
    }
    case "copyNodes": {
      // Скопировать выделенное на другую карту вместе со связями между ними (актёр, уже стоящий там, не двоится)
      const to = mapById(String(data.to ?? ""));
      if (!seesMap(to) || to.id === map.id) return { ok: false, error: "Карта, куда копировать, не найдена." };
      if (!gm && to.locked) return { ok: false, error: "Ведущий закрыл ту карту для правки." };
      const ids = new Set(Array.isArray(data.ids) ? data.ids : []);
      const src = map.nodes.filter(n => ids.has(n.id) && seesNode(n));
      if (!src.length) return { ok: false, error: "Нечего копировать." };
      const idMap = new Map();
      let added = 0, edgesAdded = 0;
      for (const n of src) {
        const there = n.uuid ? to.nodes.find(x => x.uuid === n.uuid) : null;
        if (there) { if (gm || !there.hidden) idMap.set(n.id, there.id); continue; }
        if (to.nodes.length >= MAX_NODES) break;
        const id = foundry.utils.randomID(10);
        to.nodes.push({ ...n, id, hidden: gm ? n.hidden : false });
        idMap.set(n.id, id);
        added++;
      }
      for (const e of map.edges) {
        if (!idMap.has(e.a) || !idMap.has(e.b) || (!gm && e.hidden)) continue;
        if (to.edges.length >= MAX_EDGES) break;
        const a = idMap.get(e.a), b = idMap.get(e.b);
        const dup = to.edges.find(x => x.type === e.type && !REL_TYPE[e.type]?.custom
          && ((x.a === a && x.b === b) || (x.a === b && x.b === a)));
        if (dup) continue;
        to.edges.push({ ...e, id: foundry.utils.randomID(10), a, b });
        edgesAdded++;
      }
      await save(store);
      return { ok: true, id: to.id, added, edges: edgesAdded };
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
      await save(store);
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
      await save(store);
      return { ok: true, id: e.id };
    }
    case "bendEdge": {
      const e = edgeById(data.id);
      if (!e || (!gm && e.hidden)) return { ok: false, error: "Связь не найдена." };
      const v = data.bend === null || data.bend === undefined ? null : Number(data.bend);
      if (v !== null && !Number.isFinite(v)) return { ok: false, error: "Неверный изгиб." };
      e.bend = v === null ? null : Math.max(-MAX_BEND, Math.min(MAX_BEND, Math.round(v)));
      await save(store);
      return { ok: true, id: e.id };
    }
    case "removeEdge": {
      const e = edgeById(data.id);
      if (!e || (!gm && e.hidden)) return { ok: false, error: "Связь не найдена." };
      if (!gm && e.by !== userId) return { ok: false, error: "Чужую связь убирает только ведущий." };
      map.edges = map.edges.filter(x => x.id !== e.id);
      await save(store);
      return { ok: true, id: e.id };
    }
    case "setLocked": {
      if (!gm) return { ok: false, error: "Это может только ведущий." };
      map.locked = !!data.locked;
      await save(store);
      return { ok: true, id: map.id };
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

async function save(store) {
  await setWorldSetting(REL_SETTING, normalizeStore(store));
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
  // Док экрана ведущего показывает список карт и их скрытость — обновить только его шапку
  const gs = foundry.applications.instances.get("vedmak-gm-screen");
  if (gs?.rendered) gs.render({ parts: ["head"] });
}

let uiModule = null;
export const loadRelationUi = () => (uiModule ??= import("./relation-map-ui.mjs"));

/** Открыть карту отношений отдельным окном (с выделенным актёром и на нужной карте, если они заданы). */
export async function openRelationMap(focusUuid = "", mapId = "") {
  const [{ ensureRareCss }, m] = await Promise.all([import("../apps/lazy-ui.mjs"), loadRelationUi()]);
  await ensureRareCss();
  return m.openRelationWindow(focusUuid, mapId);
}

/* -------------------------------------------------------------- Регистрация */

export function registerRelations() {
  game.settings.register(SYS, "relationMaps", {
    scope: "world", config: false, type: Object, default: { v: 0, maps: [] },
    onChange: () => refreshAll()
  });
  // Прежняя единственная карта (4.307): читается, пока набор карт не записан
  game.settings.register(SYS, "relationMap", {
    scope: "world", config: false, type: Object, default: { v: 1, locked: false, nodes: [], edges: [] },
    onChange: () => refreshAll()
  });

  registerGMHandler("relationMapOp", (data, userId) => applyOp(data, userId), {
    auth: "active", queueGroup: "relationMap", serialKey: () => "map"
  });

  // Имя и жетон узла следуют за актёром: обновляет только activeGM, сериализованно через очередь relationMap
  let pending = null;
  let syncInFlight = false;
  let syncDirty = false;
  const flushSync = async () => {
    if (syncInFlight) { syncDirty = true; return; }
    syncInFlight = true;
    try {
      do {
        syncDirty = false;
        if (!game.users.activeGM?.isSelf) break;
        await asGM("relationMapOp", { op: "syncActors" });
      } while (syncDirty);
    } catch (err) {
      console.warn("vedmak | relation syncActors", err);
    } finally {
      syncInFlight = false;
    }
  };
  const touch = actor => {
    if (!game.users.activeGM?.isSelf || !actor || actor.isToken) return;
    if (!readStore().maps.some(m => m.nodes.some(n => n.uuid === actor.uuid))) return;
    clearTimeout(pending);
    pending = setTimeout(() => {
      pending = null;
      flushSync();
    }, 400);
  };
  Hooks.on("updateActor", (actor, change) => {
    if (!("name" in change) && !("img" in change) && !("prototypeToken" in change) && !change?.flags?.vedmak) return;
    touch(actor);
  });

  // Кнопка в каталоге актёров — для всех: карты общие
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
