// Единый браузер компендиумов системы «Ведьмак: НРИ» (ApplicationV2).
// Вкладки по всем основным пакетам, кэширование индексов, мгновенная клиентская фильтрация и сортировка,
// перетаскивание на лист/сцену, выдача и покупка предметов, спавн существ из бестиария (только ведущий).

import {
  WEAPON_SKILLS, ARMOR_WEIGHT_CLASS, GEAR_CATEGORIES,
  MAGIC_KINDS, MAGIC_ELEMENTS, MAGIC_LEVELS
} from "../config/items.mjs";
import { levelLabel } from "../config/magic.mjs";
import {
  ALCHEMY_KINDS, RECIPE_KINDS, RECIPE_LEVELS,
  COMPONENT_GROUPS, SUBSTANCES, ENHANCEMENT_KINDS
} from "../config/crafting.mjs";
import { MONSTER_CLASSES, THREAT_COMPLEXITY, THREAT_DIFFICULTY } from "../data/actor/monster.mjs";
import { crownsLabel, STACKABLE } from "../character/storage.mjs";
import { compareRu, esc, normName, once, partyActors, plainText, postCard, refuse, serialByKey, signed } from "../util.mjs";
import { spawnEncounter } from "./encounter-builder.mjs";
import { TECHNIQUE_TIERS, ctEnabled } from "../config/combat-techniques.mjs";
import { isCompendiumDocAllowed } from "../core/homebrews.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

/** Средний урон по формуле вида «4d6+2» для сортировки оружия. */
function avgDamage(formula) {
  const s = String(formula ?? "").replace(/\s+/g, "").replace(/[−–]/g, "-");
  if (!s) return 0;
  let total = 0;
  for (const m of s.matchAll(/([+-]?)(\d*)d(\d+)|([+-]?\d+)/gi)) {
    if (m[3]) {
      const sign = m[1] === "-" ? -1 : 1;
      const count = m[2] ? Number(m[2]) : 1;
      const sides = Number(m[3]);
      total += sign * count * (sides + 1) / 2;
    } else if (m[4]) {
      total += Number(m[4]);
    }
  }
  return total;
}

/** Краткая сводка по ПБ и зонам покрытия брони из сырого индекса. */
function armorSummary(sys) {
  if (sys.isShield) {
    const rel = Number(sys.reliability?.max ?? sys.reliability?.value ?? 0) || 0;
    return { spNum: rel, spLabel: `Над. ${rel}`, coversLabel: "Щит" };
  }
  const sp = sys.sp ?? {};
  const covered = [];
  const vals = [];
  const short = { head: "Гол", torso: "Тул", rightArm: "ПРк", leftArm: "ЛРк", rightLeg: "ПНг", leftLeg: "ЛНг" };
  for (const [k, v] of Object.entries(sp)) {
    const max = Number(v?.max ?? v?.value ?? 0) || 0;
    if (max > 0) { covered.push(k); vals.push(max); }
  }
  if (!vals.length) return { spNum: 0, spLabel: "ПБ 0", coversLabel: "" };
  const min = Math.min(...vals), max = Math.max(...vals);
  const spLabel = min === max ? `ПБ ${max}` : `ПБ ${min}–${max}`;
  const coversLabel = covered.length === 6 ? "Всё тело" : covered.map(k => short[k] ?? k).join(", ");
  return { spNum: max, spLabel, coversLabel };
}

/** Оценка угрозы чудовища числом для сортировки бестиария. */
function monsterThreatScore(sys) {
  const cW = { simple: 1, medium: 2.2, complex: 4 }[sys.threat?.complexity] ?? 1;
  const dW = { easy: 0.85, uncommon: 1.0, hard: 1.4 }[sys.threat?.difficulty] ?? 1;
  const hp = Number(sys.hp?.max ?? sys.hp?.value ?? 0) || 0;
  return cW * dW * 100 + hp * 0.25;
}

/** Описание вкладок браузера компендиумов. */
export const BROWSER_TABS = [
  {
    id: "weapons", pack: "vedmak.weapons", docType: "Item", label: "Оружие", icon: "fa-solid fa-khanda",
    purchasable: true, metricLabel: "Урон ↓",
    fields: ["img", "type", "system.skill", "system.damage", "system.silverDamage", "system.accuracy", "system.hands", "system.relic", "system.cost", "system.weight", "system.effect", "system.effects", "system.description", "system.source.book", "flags.vedmak"],
    sorts: [
      { key: "name", label: "Название (А–Я)" },
      { key: "nameDesc", label: "Название (Я–А)" },
      { key: "metricDesc", label: "Урон ↓" },
      { key: "costAsc", label: "Цена ↑" },
      { key: "costDesc", label: "Цена ↓" }
    ]
  },
  {
    id: "armor", pack: "vedmak.armor", docType: "Item", label: "Броня", icon: "fa-solid fa-shield-halved",
    purchasable: true, metricLabel: "ПБ ↓",
    fields: ["img", "type", "system.weightClass", "system.isShield", "system.sp", "system.reliability", "system.encumbrance", "system.cost", "system.relic", "system.effect", "system.description", "system.source.book", "flags.vedmak"],
    sorts: [
      { key: "name", label: "Название (А–Я)" },
      { key: "nameDesc", label: "Название (Я–А)" },
      { key: "metricDesc", label: "ПБ / Надёжн. ↓" },
      { key: "costAsc", label: "Цена ↑" },
      { key: "costDesc", label: "Цена ↓" }
    ]
  },
  {
    id: "gear", pack: "vedmak.gear", docType: "Item", label: "Снаряжение", icon: "fa-solid fa-bag-shopping",
    purchasable: true,
    fields: ["img", "type", "system.category", "system.cost", "system.weight", "system.availability", "system.effect", "system.description", "system.source.book", "flags.vedmak"],
    sorts: [
      { key: "name", label: "Название (А–Я)" },
      { key: "nameDesc", label: "Название (Я–А)" },
      { key: "costAsc", label: "Цена ↑" },
      { key: "costDesc", label: "Цена ↓" }
    ]
  },
  {
    id: "alchemy", pack: "vedmak.alchemy", docType: "Item", label: "Алхимия", icon: "fa-solid fa-flask",
    purchasable: true,
    fields: ["img", "type", "system.kind", "system.toxicity", "system.duration", "system.cost", "system.oilTarget", "system.effect", "system.description", "system.source.book", "flags.vedmak"],
    sorts: [
      { key: "name", label: "Название (А–Я)" },
      { key: "nameDesc", label: "Название (Я–А)" },
      { key: "metricDesc", label: "Токсичность ↓" },
      { key: "costAsc", label: "Цена ↑" },
      { key: "costDesc", label: "Цена ↓" }
    ]
  },
  {
    id: "magic", pack: "vedmak.magic", docType: "Item", label: "Магия", icon: "fa-solid fa-wand-sparkles",
    purchasable: false,
    fields: ["img", "type", "system.kind", "system.element", "system.level", "system.staCost", "system.variableCost", "system.resource", "system.dc", "system.effect", "system.description", "system.source.book"],
    sorts: [
      { key: "name", label: "Название (А–Я)" },
      { key: "nameDesc", label: "Название (Я–А)" },
      { key: "metricAsc", label: "Стоимость Вын ↑" },
      { key: "metricDesc", label: "Стоимость Вын ↓" }
    ]
  },
  {
    id: "recipes", pack: "vedmak.recipes", docType: "Item", label: "Рецепты", icon: "fa-solid fa-scroll",
    purchasable: true,
    fields: ["img", "type", "system.kind", "system.level", "system.dc", "system.cost", "system.surcharge", "system.effect", "system.description", "system.source.book", "flags.vedmak"],
    sorts: [
      { key: "name", label: "Название (А–Я)" },
      { key: "nameDesc", label: "Название (Я–А)" },
      { key: "metricDesc", label: "СЛ ↓" },
      { key: "costAsc", label: "Цена ↑" },
      { key: "costDesc", label: "Цена ↓" }
    ]
  },
  {
    id: "components", pack: "vedmak.components", docType: "Item", label: "Компоненты", icon: "fa-solid fa-leaf",
    purchasable: true,
    fields: ["img", "type", "system.group", "system.substance", "system.cost", "system.weight", "system.effect", "system.description", "system.source.book", "flags.vedmak"],
    sorts: [
      { key: "name", label: "Название (А–Я)" },
      { key: "nameDesc", label: "Название (Я–А)" },
      { key: "costAsc", label: "Цена ↑" },
      { key: "costDesc", label: "Цена ↓" }
    ]
  },
  {
    id: "enhancements", pack: "vedmak.enhancements", docType: "Item", label: "Усиления", icon: "fa-solid fa-gem",
    purchasable: true,
    fields: ["img", "type", "system.kind", "system.sp", "system.cost", "system.element", "system.effect", "system.description", "system.source.book", "flags.vedmak"],
    sorts: [
      { key: "name", label: "Название (А–Я)" },
      { key: "nameDesc", label: "Название (Я–А)" },
      { key: "costAsc", label: "Цена ↑" },
      { key: "costDesc", label: "Цена ↓" }
    ]
  },
  {
    id: "bestiary", pack: "vedmak.bestiary", docType: "Actor", label: "Бестиарий", icon: "fa-solid fa-dragon",
    gmOnly: true, purchasable: false,
    fields: ["img", "type", "system.monsterClass", "system.threat", "system.hp", "system.bounty", "system.armor", "system.commonKnowledge", "system.info.habitat", "system.description", "system.source.book"],
    sorts: [
      { key: "name", label: "Название (А–Я)" },
      { key: "nameDesc", label: "Название (Я–А)" },
      { key: "metricDesc", label: "Угроза ↓" },
      { key: "costDesc", label: "Награда ↓" },
      { key: "hpDesc", label: "ПЗ ↓" }
    ]
  },
  {
    id: "races", pack: "vedmak.races", docType: "Item", label: "Расы", icon: "fa-solid fa-users",
    purchasable: false,
    fields: ["img", "type", "system.canUseMagic", "system.traits", "system.description", "system.source.book"],
    sorts: [
      { key: "name", label: "Название (А–Я)" },
      { key: "nameDesc", label: "Название (Я–А)" }
    ]
  },
  {
    id: "professions", pack: "vedmak.professions", docType: "Item", label: "Профессии", icon: "fa-solid fa-user-tie",
    purchasable: false,
    fields: ["img", "type", "system.definingSkill", "system.vigor", "system.startingMoney", "system.description", "system.source.book"],
    sorts: [
      { key: "name", label: "Название (А–Я)" },
      { key: "nameDesc", label: "Название (Я–А)" }
    ]
  },
  {
    id: "techniques", pack: "vedmak.techniques", docType: "Item", itemType: "technique", label: "Приёмы", icon: "fa-solid fa-swords",
    ctOnly: true, purchasable: false,
    fields: ["img", "type", "system.tier", "system.isReaction", "system.isMovement", "system.isSchool", "system.staCost", "system.training", "system.effect", "system.description", "system.source.book", "flags.vedmak"],
    sorts: [
      { key: "name", label: "Название (А–Я)" },
      { key: "nameDesc", label: "Название (Я–А)" },
      { key: "metricAsc", label: "Ступень ↑" },
      { key: "metricDesc", label: "Ступень ↓" }
    ]
  },
  {
    id: "tables", pack: "vedmak.tables", extraPacksGm: ["vedmak.generators", "vedmak.chargen"], docType: "RollTable", label: "Таблицы", icon: "fa-solid fa-dice-d20",
    purchasable: false,
    fields: ["img", "formula", "description"],
    sorts: [
      { key: "name", label: "Название (А–Я)" },
      { key: "nameDesc", label: "Название (Я–А)" }
    ]
  },
  {
    id: "rules", pack: "vedmak.rules", docType: "JournalEntry", label: "Правила", icon: "fa-solid fa-book-bookmark",
    purchasable: false,
    fields: ["pages"],
    sorts: [
      { key: "name", label: "Название (А–Я)" },
      { key: "nameDesc", label: "Название (Я–А)" }
    ]
  }
];

const TAB_WORLD_ITEM_TYPE = {
  weapons: "weapon", armor: "armor", gear: "gear", alchemy: "alchemical",
  magic: "spell", recipes: "recipe", components: "component", enhancements: "enhancement",
  races: "race", professions: "profession", techniques: "technique"
};

function browserFavoritesSet() {
  try {
    const raw = game.settings.get("vedmak", "browserFavorites");
    return new Set(Array.isArray(raw) ? raw.filter(Boolean) : []);
  } catch { return new Set(); }
}

async function toggleBrowserFavorite(uuid) {
  if (!uuid) return false;
  const set = browserFavoritesSet();
  const next = !set.has(uuid);
  if (next) set.add(uuid); else set.delete(uuid);
  await game.settings.set("vedmak", "browserFavorites", [...set]);
  return next;
}

const TAB_BY_ID = Object.fromEntries(BROWSER_TABS.map(t => [t.id, t]));
const TAB_ID_BY_PACK = Object.fromEntries(
  BROWSER_TABS.flatMap(t => [t.pack, ...(t.extraPacksGm ?? [])].map(p => [p, t.id]))
);

/* -------------------------------------------------------------------------- */
/*  Постоянный кэш индексов компендиумов в IndexedDB (для Radmin VPN / F5)    */
/* -------------------------------------------------------------------------- */

const CB_IDB_PREFIX = "vedmak-cb-cache-";
const CB_IDB_STORE = "tabs";
const CB_IDB_SCHEMA = 3;
let cbIdbPromise = null;
let cbHooksBound = false;

function hashStr32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Отпечаток содержимого индексов паков (имена, id, иконки, типы и при наличии _stats.modifiedTime). */
function computePacksFingerprint(packs) {
  const baseParts = [];
  const modParts = [];
  let hasModTime = false;
  for (const pack of packs) {
    const baseRows = [];
    const modRows = [];
    for (const e of pack.index ?? []) {
      const id = e._id ?? "";
      baseRows.push(`${id}|${e.name ?? ""}|${e.img ?? ""}|${e.type ?? ""}`);
      const mt = e._stats?.modifiedTime;
      if (mt !== undefined && mt !== null && mt !== "") {
        hasModTime = true;
        modRows.push(`${id}|${mt}`);
      }
    }
    baseRows.sort();
    modRows.sort();
    baseParts.push(`${pack.collection}:${baseRows.length}:${hashStr32(baseRows.join("\n"))}`);
    modParts.push(`${pack.collection}:${modRows.length}:${hashStr32(modRows.join("\n"))}`);
  }
  return {
    fp: baseParts.join(";"),
    modFp: hasModTime ? modParts.join(";") : "",
    hasModTime
  };
}

function openCbIdb() {
  if (typeof globalThis.indexedDB?.open !== "function") return Promise.resolve(null);
  if (cbIdbPromise) return cbIdbPromise;
  const ver = String(game?.system?.version || "4.12.0");
  const dbName = `${CB_IDB_PREFIX}${ver}`;
  cbIdbPromise = new Promise(resolve => {
    try {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(CB_IDB_STORE)) db.createObjectStore(CB_IDB_STORE);
      };
      req.onsuccess = () => {
        if (typeof indexedDB.databases === "function") {
          indexedDB.databases().then(dbs => {
            for (const d of dbs) {
              if (d?.name?.startsWith(CB_IDB_PREFIX) && d.name !== dbName) {
                try { indexedDB.deleteDatabase(d.name); } catch {}
              }
            }
          }).catch(() => {});
        }
        resolve(req.result);
      };
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
  return cbIdbPromise;
}

function cbCacheKey(tabId) {
  return `${game?.world?.id || "w"}:${tabId}`;
}

async function cbIdbGet(tabId) {
  const db = await openCbIdb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const req = db.transaction(CB_IDB_STORE, "readonly").objectStore(CB_IDB_STORE).get(cbCacheKey(tabId));
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

function cbIdbPut(tabId, entries, { fp = "", modFp = "" } = {}) {
  openCbIdb().then(db => {
    if (!db) return;
    try {
      const rec = { v: String(game?.system?.version || "4.12.0"), schema: CB_IDB_SCHEMA, count: entries.length, fp, modFp, ts: Date.now(), entries };
      db.transaction(CB_IDB_STORE, "readwrite").objectStore(CB_IDB_STORE).put(rec, cbCacheKey(tabId));
    } catch { /* ignore quota */ }
  }).catch(() => {});
}

function cbIdbDelete(tabId = null) {
  openCbIdb().then(db => {
    if (!db) return;
    try {
      const st = db.transaction(CB_IDB_STORE, "readwrite").objectStore(CB_IDB_STORE);
      if (tabId) {
        const base = String(tabId).replace(/:gm$/, "");
        st.delete(cbCacheKey(base));
        st.delete(cbCacheKey(`${base}:gm`));
      } else {
        st.clear();
      }
    } catch {}
  }).catch(() => {});
}

function ensureCbInvalidationHooks() {
  if (cbHooksBound || typeof Hooks?.on !== "function") return;
  cbHooksBound = true;
  const onDocChange = doc => {
    const tabId = doc?.pack ? TAB_ID_BY_PACK[doc.pack] : null;
    if (tabId) CompendiumBrowser.clearCache(tabId);
  };
  for (const ev of [
    "createItem", "updateItem", "deleteItem",
    "createActor", "updateActor", "deleteActor",
    "createRollTable", "updateRollTable", "deleteRollTable",
    "createJournalEntry", "updateJournalEntry", "deleteJournalEntry"
  ]) {
    Hooks.on(ev, onDocChange);
  }
  Hooks.on("updateCompendium", pack => {
    const tabId = pack?.collection ? TAB_ID_BY_PACK[pack.collection] : null;
    if (tabId) CompendiumBrowser.clearCache(tabId);
  });
  Hooks.on("vedmak.combatTechniquesChanged", () => {
    const app = foundry.applications.instances.get("vedmak-compendium-browser");
    if (app?.rendered) app.render({ force: true });
  });
  Hooks.on("vedmak.performanceEnhancingChanged", () => {
    const app = foundry.applications.instances.get("vedmak-compendium-browser");
    if (app?.rendered) app.render({ force: true });
  });
  Hooks.on("vedmak.huntersPathChanged", () => {
    const app = foundry.applications.instances.get("vedmak-compendium-browser");
    if (app?.rendered) app.render({ force: true });
  });
  Hooks.on("vedmak.campaignChroniclesChanged", () => {
    const app = foundry.applications.instances.get("vedmak-compendium-browser");
    if (app?.rendered) app.render({ force: true });
  });
}

/** Обрезать плоский текст до ~max символов по границе слова. */
function truncateSnippet(text, max = 240) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s || s.length <= max) return s;
  const cut = s.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.65 ? cut.slice(0, lastSpace) : cut).replace(/[.,;:—–-]+$/, "")}…`;
}

/** Привести запись индекса к единому формату строки браузера с индексацией effect/description/oilTarget и предпросмотром. */
function normalizeEntry(tabId, raw) {
  const entry = normalizeEntryCore(tabId, raw);
  const sys = raw.system ?? {};
  const effectText = plainText(sys.effect ?? "").trim();
  const descText = plainText(sys.description ?? raw.description ?? "").trim();
  const oilTarget = plainText(sys.oilTarget ?? "").trim();
  const weaponEffLabels = Array.isArray(sys.effects)
    ? sys.effects.map(e => {
        const lbl = CONFIG.VEDMAK?.WEAPON_EFFECTS?.[e.key]?.label ?? e.key ?? "";
        return lbl ? `${lbl}${e.value ? ` ${e.value}` : ""}` : "";
      }).filter(Boolean).join(", ")
    : "";
  const traitText = tabId === "races" && Array.isArray(sys.traits)
    ? sys.traits.map(t => [t?.name, plainText(t?.effect ?? "")].filter(Boolean).join(": ")).filter(Boolean).join(" · ")
    : "";
  const bestiaryText = tabId === "bestiary"
    ? [plainText(sys.info?.habitat ?? ""), plainText(sys.commonKnowledge ?? "")].filter(Boolean).join(" — ")
    : "";
  const previewParts = [];
  if (oilTarget) previewParts.push(`Против: ${oilTarget}`);
  if (weaponEffLabels) previewParts.push(`Свойства: ${weaponEffLabels}`);
  if (effectText) previewParts.push(effectText);
  if (traitText) previewParts.push(traitText);
  if (bestiaryText) previewParts.push(bestiaryText);
  if (descText && descText !== effectText) previewParts.push(descText);
  entry.oilTarget = oilTarget;
  entry.preview = truncateSnippet(previewParts.join(" · "), 240);
  const extraSearch = `${oilTarget} ${weaponEffLabels} ${effectText} ${traitText} ${bestiaryText} ${truncateSnippet(descText, 360)}`.trim();
  if (extraSearch) entry.search = normName(`${entry.search} ${extraSearch}`);
  return entry;
}

/** Базовая нормализация по типу вкладки. */
function normalizeEntryCore(tabId, raw) {
  const sys = raw.system ?? {};
  const book = String(sys.source?.book ?? "").trim();
  const base = {
    uuid: raw.uuid,
    name: raw.name,
    img: raw.img || "icons/containers/bags/pack-leather-brown.webp",
    docType: TAB_BY_ID[tabId].docType,
    cost: 0,
    metric: 0,
    hp: 0,
    book,
    homebrew: raw.flags?.vedmak?.homebrew ?? "",
    peSplitTroll: !!raw.flags?.vedmak?.peSplitTroll,
    alsoHomebrew: Array.isArray(raw.flags?.vedmak?.alsoHomebrew) ? raw.flags.vedmak.alsoHomebrew : null,
    canBuy: false,
    canGive: TAB_BY_ID[tabId].docType === "Item",
    canSpawn: TAB_BY_ID[tabId].docType === "Actor",
    chips: [],
    attrs: {},
    search: normName(raw.name)
  };

  if (tabId === "weapons") {
    const skill = sys.skill ?? "swordsmanship";
    const skillLabel = WEAPON_SKILLS[skill] ?? skill;
    const isSilver = !!String(sys.silverDamage ?? "").trim();
    const hands = Number(sys.hands ?? 1);
    const relic = !!sys.relic;
    const dmg = sys.damage || sys.silverDamage || "—";
    const acc = Number(sys.accuracy ?? 0) || 0;
    const cost = Math.max(0, Number(sys.cost ?? 0) || 0);
    base.cost = cost;
    base.canBuy = cost > 0;
    base.metric = Math.max(avgDamage(sys.damage), avgDamage(sys.silverDamage));
    base.attrs = { skill, silver: isSilver ? "1" : "0", hands: String(hands), relic: relic ? "1" : "0" };
    base.chips = [
      { text: skillLabel },
      { text: `Урон ${dmg}`, cls: "cb-emph" },
      ...(isSilver ? [{ text: `Серебро ${sys.silverDamage}`, cls: "cb-silver" }] : []),
      { text: `Точн. ${signed(acc)}` },
      { text: hands === 2 ? "2Р" : hands === 1 ? "1Р" : "Ест." },
      ...(relic ? [{ text: "Реликвия", cls: "cb-relic" }] : []),
      ...(cost ? [{ text: crownsLabel(cost), cls: "cb-gold" }] : [])
    ];
    base.search = normName(`${raw.name} ${skillLabel} ${isSilver ? "серебро" : ""} ${relic ? "реликвия" : ""}`);
    return base;
  }

  if (tabId === "armor") {
    const weightClass = sys.weightClass ?? "light";
    const isShield = !!sys.isShield;
    const relic = !!sys.relic;
    const enc = Number(sys.encumbrance ?? 0) || 0;
    const cost = Math.max(0, Number(sys.cost ?? 0) || 0);
    const { spNum, spLabel, coversLabel } = armorSummary(sys);
    base.cost = cost;
    base.canBuy = cost > 0;
    base.metric = spNum;
    base.attrs = { weightClass, shield: isShield ? "shield" : "armor", relic: relic ? "1" : "0" };
    base.chips = [
      { text: isShield ? "Щит" : (ARMOR_WEIGHT_CLASS[weightClass] ?? weightClass) },
      { text: spLabel, cls: "cb-emph" },
      ...(!isShield && coversLabel ? [{ text: coversLabel }] : []),
      ...(enc ? [{ text: `СД ${enc}` }] : []),
      ...(relic ? [{ text: "Реликвия", cls: "cb-relic" }] : []),
      ...(cost ? [{ text: crownsLabel(cost), cls: "cb-gold" }] : [])
    ];
    base.search = normName(`${raw.name} ${isShield ? "щит" : ARMOR_WEIGHT_CLASS[weightClass] ?? ""}`);
    return base;
  }

  if (tabId === "gear") {
    const category = sys.category ?? "general";
    const catLabel = GEAR_CATEGORIES[category] ?? category;
    const cost = Math.max(0, Number(sys.cost ?? 0) || 0);
    const weight = Number(sys.weight ?? 0) || 0;
    base.cost = cost;
    base.canBuy = cost > 0;
    base.attrs = { category };
    base.chips = [
      { text: catLabel },
      ...(weight ? [{ text: `${weight} кг` }] : []),
      ...(cost ? [{ text: crownsLabel(cost), cls: "cb-gold" }] : [])
    ];
    base.search = normName(`${raw.name} ${catLabel}`);
    return base;
  }

  if (tabId === "alchemy") {
    const kind = sys.kind ?? "preparation";
    const kindLabel = ALCHEMY_KINDS[kind] ?? kind;
    const tox = Number(sys.toxicity ?? 0) || 0;
    const cost = Math.max(0, Number(sys.cost ?? 0) || 0);
    const oilTarget = plainText(sys.oilTarget ?? "").trim();
    base.cost = cost;
    base.canBuy = cost > 0;
    base.metric = tox;
    base.attrs = { kind };
    base.chips = [
      { text: kindLabel },
      ...(oilTarget ? [{ text: `Против: ${oilTarget}`, cls: "cb-tox" }] : []),
      ...(tox ? [{ text: `Токс. ${tox}`, cls: "cb-tox" }] : []),
      ...(sys.duration ? [{ text: sys.duration }] : []),
      ...(cost ? [{ text: crownsLabel(cost), cls: "cb-gold" }] : [])
    ];
    base.search = normName(`${raw.name} ${kindLabel}`);
    return base;
  }

  if (tabId === "magic") {
    const kind = sys.kind ?? "spell";
    const element = sys.element ?? "mixed";
    const level = sys.level ?? "novice";
    const staCost = Number(sys.staCost ?? 0) || 0;
    const costLabel = sys.variableCost
      ? "Вын *"
      : (sys.resource === "blood" ? `ОК ${staCost}` : `Вын ${staCost}`);
    const kindLabel = MAGIC_KINDS[kind] ?? kind;
    const elLabel = MAGIC_ELEMENTS[element] ?? element;
    const lvlLabel = levelLabel(kind, level);
    base.metric = staCost;
    base.attrs = { kind, element, level, book };
    base.chips = [
      { text: kindLabel },
      ...(element && kind !== "hex" ? [{ text: elLabel, cls: `cb-el-${element}` }] : []),
      { text: lvlLabel },
      { text: costLabel, cls: "cb-emph" },
      ...(sys.dc ? [{ text: `СЛ ${sys.dc}` }] : []),
      ...(book ? [{ text: book, cls: "cb-book" }] : [])
    ];
    base.search = normName(`${raw.name} ${kindLabel} ${elLabel} ${lvlLabel} ${book}`);
    return base;
  }

  if (tabId === "recipes") {
    const kind = sys.kind ?? "blueprint";
    const level = sys.level ?? "novice";
    const dc = Number(sys.dc ?? 0) || 0;
    const cost = Math.max(0, Number(sys.cost ?? 0) || 0);
    const kindLabel = RECIPE_KINDS[kind] ?? kind;
    const lvlLabel = RECIPE_LEVELS[level] ?? level;
    base.cost = cost;
    base.canBuy = cost > 0;
    base.metric = dc;
    base.attrs = { kind, level };
    base.chips = [
      { text: kindLabel },
      { text: lvlLabel },
      ...(dc ? [{ text: `СЛ ${dc}`, cls: "cb-emph" }] : []),
      ...(cost ? [{ text: crownsLabel(cost), cls: "cb-gold" }] : [])
    ];
    base.search = normName(`${raw.name} ${kindLabel} ${lvlLabel}`);
    return base;
  }

  if (tabId === "components") {
    const group = sys.group ?? "materials";
    const substance = sys.substance ?? "";
    const groupLabel = COMPONENT_GROUPS[group] ?? group;
    const subCfg = substance ? SUBSTANCES[substance] : null;
    const cost = Math.max(0, Number(sys.cost ?? 0) || 0);
    const weight = Number(sys.weight ?? 0) || 0;
    base.cost = cost;
    base.canBuy = cost > 0;
    base.attrs = { group, substance };
    base.chips = [
      { text: groupLabel },
      ...(subCfg ? [{ text: subCfg.label, cls: "cb-emph" }] : []),
      ...(weight ? [{ text: `${weight} кг` }] : []),
      ...(cost ? [{ text: crownsLabel(cost), cls: "cb-gold" }] : [])
    ];
    base.search = normName(`${raw.name} ${groupLabel} ${subCfg?.label ?? ""}`);
    return base;
  }

  if (tabId === "enhancements") {
    const kind = sys.kind ?? "armor";
    const kindLabel = ENHANCEMENT_KINDS[kind] ?? kind;
    const sp = Number(sys.sp ?? 0) || 0;
    const cost = Math.max(0, Number(sys.cost ?? 0) || 0);
    base.cost = cost;
    base.canBuy = cost > 0;
    base.attrs = { kind };
    base.chips = [
      { text: kindLabel },
      ...(sp ? [{ text: `+${sp} ПБ`, cls: "cb-emph" }] : []),
      ...(cost ? [{ text: crownsLabel(cost), cls: "cb-gold" }] : [])
    ];
    base.search = normName(`${raw.name} ${kindLabel}`);
    return base;
  }

  if (tabId === "bestiary") {
    const monsterClass = sys.monsterClass ?? "humanoid";
    const complexity = sys.threat?.complexity ?? "simple";
    const difficulty = sys.threat?.difficulty ?? "easy";
    const hp = Number(sys.hp?.max ?? sys.hp?.value ?? 0) || 0;
    const bounty = Math.max(0, Number(sys.bounty ?? 0) || 0);
    const armor = Number(sys.armor ?? 0) || 0;
    const clsLabel = MONSTER_CLASSES[monsterClass] ?? monsterClass;
    const compLabel = THREAT_COMPLEXITY[complexity] ?? complexity;
    const diffLabel = THREAT_DIFFICULTY[difficulty] ?? difficulty;
    base.img = raw.img || "systems/vedmak/assets/fan/monsters/mons-wraith.webp";
    base.cost = bounty;
    base.hp = hp;
    base.metric = monsterThreatScore(sys);
    base.attrs = { monsterClass, complexity, difficulty };
    base.chips = [
      { text: clsLabel },
      { text: `${compLabel} · ${diffLabel}`, cls: `cb-t-${complexity}` },
      { text: `ПЗ ${hp}`, cls: "cb-emph" },
      ...(armor ? [{ text: `Броня ${armor}` }] : []),
      ...(bounty ? [{ text: `Награда ${crownsLabel(bounty)}`, cls: "cb-gold" }] : [])
    ];
    base.search = normName(`${raw.name} ${clsLabel} ${compLabel} ${diffLabel}`);
    return base;
  }

  if (tabId === "races") {
    const traits = Array.isArray(sys.traits) ? sys.traits.length : 0;
    base.attrs = { book };
    base.chips = [
      { text: sys.canUseMagic === false ? "Без магии" : "Магия доступна" },
      ...(traits ? [{ text: `Черт: ${traits}` }] : []),
      ...(book ? [{ text: book, cls: "cb-book" }] : [])
    ];
    base.search = normName(`${raw.name} ${book}`);
    return base;
  }

  if (tabId === "professions") {
    const defName = sys.definingSkill?.name ?? "";
    const vigor = Number(sys.vigor ?? 0) || 0;
    const startMoney = Number(sys.startingMoney ?? 0) || 0;
    base.attrs = { book };
    base.chips = [
      ...(defName ? [{ text: defName, cls: "cb-emph" }] : []),
      ...(vigor ? [{ text: `Энергия ${vigor}` }] : []),
      ...(startMoney ? [{ text: `Старт ${startMoney} кр.`, cls: "cb-gold" }] : []),
      ...(book ? [{ text: book, cls: "cb-book" }] : [])
    ];
    base.search = normName(`${raw.name} ${defName} ${book}`);
    return base;
  }

  if (tabId === "techniques") {
    const tier = sys.tier ?? "novice";
    const tCfg = TECHNIQUE_TIERS[tier] ?? TECHNIQUE_TIERS.novice;
    const isReact = !!sys.isReaction;
    const isSchool = !!sys.isSchool;
    const sta = Number(sys.staCost ?? 0) || 0;
    base.metric = { novice: 1, adept: 2, expert: 3 }[tier] ?? 1;
    base.attrs = { tier, reaction: isReact ? "1" : "0", school: isSchool ? "1" : "0" };
    base.chips = [
      { text: tCfg.label, cls: "cb-emph" },
      ...(isReact ? [{ text: "Реакция", cls: "cb-gold" }] : []),
      ...(isSchool ? [{ text: "Школа" }] : []),
      ...(sta ? [{ text: `${sta} Вын` }] : []),
      { text: `СЛ ${sys.training?.dc ?? tCfg.dc} · ${sys.training?.ip ?? tCfg.ip} О.У.` }
    ];
    base.search = normName(`${raw.name} ${tCfg.label} ${isReact ? "реакция" : ""} ${isSchool ? "школа" : ""}`);
    return base;
  }

  if (tabId === "tables") {
    const formula = String(raw.formula ?? "").trim();
    const packTag = raw._packTag || "";
    base.img = raw.img || "icons/svg/d20-grey.svg";
    base.canRoll = true;
    base.attrs = { packTag };
    base.chips = [
      ...(packTag ? [{ text: packTag, cls: "cb-book" }] : []),
      ...(formula ? [{ text: formula, cls: "cb-emph" }] : [])
    ];
    base.search = normName(`${raw.name} ${formula} ${packTag}`);
    return base;
  }

  if (tabId === "rules") {
    const pages = Array.isArray(raw.pages) ? raw.pages.length : (raw.pages?.size ?? 0);
    base.img = raw.img || "icons/svg/book.svg";
    base.chips = [
      { text: "Памятка / правила", cls: "cb-book" },
      ...(pages ? [{ text: `Стр.: ${pages}` }] : [])
    ];
    base.search = normName(`${raw.name} правила памятка`);
    return base;
  }

  return base;
}

/* -------------------------------------------------------------------------- */
/*  Выдача и покупка предметов из компендиума                                  */
/* -------------------------------------------------------------------------- */

/** Подобрать актёра-получателя: явный → выделенный токен → персонаж игрока → выбор ведущего. */
async function resolveRecipient({ actor = null, requireCharacter = false, actionLabel = "Выдать" } = {}) {
  if (actor) {
    if (requireCharacter && actor.type !== "character") {
      return refuse(`Покупать предметы может только персонаж (выбран «${actor.name}»).`);
    }
    if (!actor.isOwner) return refuse(`Нет прав на изменение инвентаря «${actor.name}».`);
    return actor;
  }

  const controlled = canvas?.tokens?.controlled?.find(t =>
    t.actor?.isOwner && (requireCharacter ? t.actor.type === "character" : ["character", "monster", "loot"].includes(t.actor.type))
  );
  if (controlled?.actor) return controlled.actor;

  if (game.user.character?.isOwner && (!requireCharacter || game.user.character.type === "character")) {
    return game.user.character;
  }

  const pool = game.user.isGM
    ? (game.actors.filter(a => a.type === "character" && a.hasPlayerOwner).length
        ? game.actors.filter(a => a.type === "character" && a.hasPlayerOwner)
        : game.actors.filter(a => a.type === "character"))
    : game.actors.filter(a => a.type === "character" && a.isOwner);

  if (!pool.length) {
    return refuse("Выделите токен на сцене или назначьте себе персонажа.");
  }
  if (pool.length === 1) return pool[0];

  const sorted = [...pool].sort((a, b) => compareRu(a.name, b.name));
  const options = sorted.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join("");
  const chosenId = await DialogV2.prompt({
    window: { title: `${actionLabel}: выберите персонажа` },
    classes: ["vedmak", "vedmak-dialog"],
    content: `<div class="form-group"><label>Персонаж</label><select name="actorId">${options}</select></div>`,
    ok: { label: actionLabel, callback: (event, button) => button.form.elements.actorId.value },
    rejectClose: false
  });
  return chosenId ? game.actors.get(chosenId) : null;
}

/** Добавить предмет в инвентарь актёра (складывая одноимённые стакуемые предметы). */
async function addItemToActor(actor, itemDoc) {
  const qty = Number.isFinite(itemDoc.system?.quantity) ? Math.max(1, itemDoc.system.quantity) : 1;
  if (STACKABLE.includes(itemDoc.type)) {
    const same = actor.items.find(i => i.type === itemDoc.type && i.name === itemDoc.name && !i.system?.applied && !i.system?.stored);
    if (same) {
      const prev = Number.isFinite(same.system?.quantity) ? same.system.quantity : 1;
      await same.update({ "system.quantity": prev + qty });
      return same;
    }
  }
  const data = itemDoc.toObject();
  delete data._id;
  if ("equipped" in (data.system ?? {})) data.system.equipped = false;
  if ("stored" in (data.system ?? {})) data.system.stored = false;
  const [created] = await actor.createEmbeddedDocuments("Item", [data]);
  return created ?? null;
}

/** Разрешена ли покупка напрямую из Каталога (ведущему — всегда, игрокам — по настройке allowBrowserBuy). */
function canBuyFromBrowser() {
  if (game.user?.isGM) return true;
  try { return !!game.settings.get("vedmak", "allowBrowserBuy"); } catch { return false; }
}

/** Выдать предмет из компендиума персонажу или выделенному токену (только ведущий). */
export async function giveCompendiumItem(uuid, explicitActor = null) {
  if (!game.user?.isGM) return refuse("Выдавать предметы напрямую может только ведущий.");
  const itemDoc = await fromUuid(uuid);
  if (!itemDoc || itemDoc.documentName !== "Item") return refuse("Предмет не найден.");
  const actor = await resolveRecipient({ actor: explicitActor, requireCharacter: false, actionLabel: "Выдать" });
  if (!actor) return null;
  const created = await addItemToActor(actor, itemDoc);
  ui.notifications.info(`«${itemDoc.name}» добавлено: ${actor.name}.`);
  return { actor, item: created };
}

const buyQueues = new Map();

/** Купить предмет из компендиума со списанием крон из кошелька персонажа (сериализовано по актёру). */
export async function buyCompendiumItem(uuid, explicitActor = null) {
  if (!canBuyFromBrowser()) return refuse("Покупка напрямую из Каталога отключена — используйте лавки мира.");
  const itemDoc = await fromUuid(uuid);
  if (!itemDoc || itemDoc.documentName !== "Item") return refuse("Предмет не найден.");
  const price = Math.ceil(Number(itemDoc.system?.cost) || 0);
  if (price <= 0) return refuse("У этого предмета нет цены — используйте «Выдать».");

  const actor = await resolveRecipient({ actor: explicitActor, requireCharacter: true, actionLabel: "Купить" });
  if (!actor) return null;
  if (!actor.system?.money) return refuse(`У «${actor.name}» нет кошелька.`);

  return serialByKey(buyQueues, actor.uuid, async () => {
    const crowns = Number(actor.system.money.crowns ?? 0) || 0;
    if (crowns < price) {
      return refuse(`«${itemDoc.name}»: нужно ${crownsLabel(price)}, а у «${actor.name}» ${crownsLabel(crowns)}`);
    }

    if (typeof actor.spendCrowns === "function") await actor.spendCrowns(price);
    else await actor.update({ "system.money.crowns": crowns - price });

    const created = await addItemToActor(actor, itemDoc);
    await postCard(actor, "Покупка",
      `<p>${esc(actor.name)} покупает <b>${esc(itemDoc.name)}</b> за <b>${esc(crownsLabel(price))}</b>.</p>`,
      { icon: "fa-solid fa-coins" });
    ui.notifications.info(`${actor.name}: куплено «${itemDoc.name}» за ${crownsLabel(price)}`);
    return { actor, item: created, price };
  });
}

/** Выдать предмет сразу всем героям партии (только ведущий). */
export async function giveCompendiumItemToParty(uuid) {
  if (!game.user?.isGM) return refuse("Выдавать предметы партии может только ведущий.");
  const itemDoc = await fromUuid(uuid);
  if (!itemDoc || itemDoc.documentName !== "Item") return refuse("Предмет не найден.");
  const heroes = partyActors();
  if (!heroes.length) return refuse("В мире нет персонажей партии.");
  const given = [];
  for (const hero of heroes) {
    await addItemToActor(hero, itemDoc);
    given.push(hero.name);
  }
  ui.notifications.info(`«${itemDoc.name}» выдано партии (${given.length}): ${given.join(", ")}.`);
  return { item: itemDoc, actors: heroes };
}

/** Бросить случайную таблицу прямо из браузера. */
export async function rollCompendiumTable(uuid) {
  if (!uuid) return null;
  const doc = await fromUuid(uuid);
  if (!doc || doc.documentName !== "RollTable") return refuse("Таблица не найдена.");
  return doc.draw();
}

/** Выставить существо из бестиария на активную сцену (только ведущий). */
export async function spawnCompendiumActor(uuid) {
  if (!game.user?.isGM) return refuse("Выставлять чудовищ на сцену может только ведущий.");
  if (!uuid) return null;
  const created = await spawnEncounter([{ uuid, count: 1 }], { startCombat: false });
  if (created.length) ui.notifications.info(`«${created[0].name}» выставлен на сцену.`);
  return created;
}

/* -------------------------------------------------------------------------- */
/*  Приложение единого браузера компендиумов                                   */
/* -------------------------------------------------------------------------- */

export class CompendiumBrowser extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-compendium-browser",
    classes: ["vedmak", "vedmak-browser"],
    window: { title: "Каталог компендиумов", icon: "fa-solid fa-book-open", resizable: true },
    position: { width: 1080, height: 720 },
    actions: {
      selectTab: CompendiumBrowser.#onSelectTab,
      openDoc: CompendiumBrowser.#onOpenDoc,
      toggleFav: CompendiumBrowser.#onToggleFav,
      giveItem: CompendiumBrowser.#onGiveItem,
      giveParty: CompendiumBrowser.#onGiveParty,
      buyItem: CompendiumBrowser.#onBuyItem,
      spawnActor: CompendiumBrowser.#onSpawnActor,
      rollTable: CompendiumBrowser.#onRollTable,
      resetFilters: CompendiumBrowser.#onResetFilters
    }
  };

  static PARTS = {
    body: {
      template: "systems/vedmak/templates/apps/compendium-browser.hbs",
      scrollable: [".cb-list"]
    }
  };

  /** Кэш нормализованных индексов по id вкладки (RAM + постоянный IndexedDB). */
  static #cache = new Map();

  static clearCache(tabId = null) {
    if (tabId) {
      const base = String(tabId).replace(/:gm$/, "");
      CompendiumBrowser.#cache.delete(base);
      CompendiumBrowser.#cache.delete(`${base}:gm`);
    } else {
      CompendiumBrowser.#cache.clear();
    }
    cbIdbDelete(tabId);
  }

  /** Загрузить и закэшировать индекс вкладки (мгновенно из IndexedDB после 1-го открытия!). */
  static async loadTab(tabId) {
    ensureCbInvalidationHooks();
    const def = TAB_BY_ID[tabId];
    if (!def) return [];
    if (def.gmOnly && !game.user?.isGM) return [];
    const cacheId = (def.extraPacksGm?.length && game.user?.isGM) ? `${tabId}:gm` : tabId;
    if (!CompendiumBrowser.#cache.has(cacheId)) {
      const promise = (async () => {
        const packIds = [def.pack, ...(game.user?.isGM && def.extraPacksGm ? def.extraPacksGm : [])];
        const packs = packIds.map(id => game.packs.get(id)).filter(Boolean);
        if (!packs.length) return [];
        const ver = String(game?.system?.version || "4.12.0");
        const disk = await cbIdbGet(cacheId);
        const liveSize = packs.reduce((s, p) => s + (p.index?.size ?? 0), 0);
        const liveFp = liveSize > 0 ? computePacksFingerprint(packs) : null;
        const fpMatches = !liveFp || (
          liveSize === disk?.count
          && Boolean(disk?.fp) && disk.fp === liveFp.fp
          && (!liveFp.hasModTime || !disk?.modFp || disk.modFp === liveFp.modFp)
        );
        if (disk && disk.v === ver && disk.schema === CB_IDB_SCHEMA && Array.isArray(disk.entries) && disk.entries.length > 0
            && fpMatches) {
          return disk.entries;
        }
        const fieldsWithStats = def.fields.includes("_stats.modifiedTime") ? def.fields : [...def.fields, "_stats.modifiedTime"];
        const entries = [];
        for (const pack of packs) {
          const index = await pack.getIndex({ fields: fieldsWithStats });
          const packTag = packIds.length > 1 ? (pack.metadata?.label || pack.collection) : "";
          for (const raw of index) {
            entries.push(normalizeEntry(tabId, packTag ? { ...raw, _packTag: packTag } : raw));
          }
        }
        entries.sort((a, b) => compareRu(a.name, b.name));
        cbIdbPut(cacheId, entries, computePacksFingerprint(packs));
        return entries;
      })().catch(err => {
        CompendiumBrowser.#cache.delete(cacheId);
        throw err;
      });
      CompendiumBrowser.#cache.set(cacheId, promise);
    }
    const raw = await CompendiumBrowser.#cache.get(cacheId);
    const itemType = tabId === "weapons" ? "weapon" : tabId === "armor" ? "armor" : "";
    return raw.filter(e => isCompendiumDocAllowed(e, { filterReplaced: true, name: e.name, type: itemType }));
  }

  /** Собрать подходящие документы из самого мира (хоумбрю/ручные записи) для текущей вкладки. */
  static loadWorldEntries(tabId) {
    const def = TAB_BY_ID[tabId];
    if (!def) return [];
    const out = [];
    const wrap = doc => {
      const e = normalizeEntry(tabId, {
        uuid: doc.uuid,
        name: doc.name,
        img: doc.img,
        system: doc.system,
        flags: doc.flags,
        formula: doc.formula,
        description: doc.description,
        pages: doc.pages ? [...doc.pages] : undefined
      });
      e.isWorld = true;
      e.chips = [{ text: "Мир", cls: "cb-world" }, ...e.chips];
      e.search = normName(`${e.search} мир world`);
      return e;
    };
    if (def.docType === "Item") {
      const t = TAB_WORLD_ITEM_TYPE[tabId];
      for (const doc of game.items ?? []) {
        if (t && doc.type !== t) continue;
        if (!game.user?.isGM && !doc.testUserPermission?.(game.user, "OBSERVER")) continue;
        out.push(wrap(doc));
      }
    } else if (def.docType === "Actor" && tabId === "bestiary" && game.user?.isGM) {
      for (const doc of game.actors ?? []) {
        if (doc.type !== "monster") continue;
        out.push(wrap(doc));
      }
    } else if (def.docType === "RollTable") {
      for (const doc of game.tables ?? []) {
        if (!game.user?.isGM && !doc.testUserPermission?.(game.user, "OBSERVER")) continue;
        out.push(wrap(doc));
      }
    } else if (def.docType === "JournalEntry") {
      for (const doc of game.journal ?? []) {
        if (!game.user?.isGM && !doc.testUserPermission?.(game.user, "OBSERVER")) continue;
        out.push(wrap(doc));
      }
    }
    return out;
  }

  tab = "weapons";
  query = "";
  sort = "name";
  /** Показывать только избранное. */
  favOnly = false;
  /** Примешивать документы мира к компендиуму. */
  includeWorld = false;
  /** Значения фильтров по вкладкам: { weapons: { skill: "", hands: "", silver: false, relic: false }, ... } */
  filters = {};
  /** Явно выбранный получатель (опционально, иначе берётся выделенный токен / персонаж игрока). */
  targetActor = null;

  /** Текущие фильтры активной вкладки. */
  get activeFilters() { return (this.filters[this.tab] ??= {}); }

  /** Доступные пользователю вкладки (бестиарий — только ведущему; приёмы — при включённом хоумруле). */
  get allowedTabs() {
    const isGM = !!game.user?.isGM;
    const ctOn = ctEnabled();
    return BROWSER_TABS.filter(t => (!t.gmOnly || isGM) && (!t.ctOnly || ctOn));
  }

  /** Проверить и поправить активную вкладку с учётом прав. */
  #ensureAllowedTab() {
    const allowed = this.allowedTabs;
    if (!allowed.some(t => t.id === this.tab)) this.tab = allowed[0]?.id ?? "weapons";
  }

  /** Собрать описание контролов фильтров для текущей вкладки. */
  #buildFilterControls(tabId, entries) {
    const f = this.activeFilters;
    const selects = [];
    const toggles = [];
    const optMap = (obj, current) => Object.entries(obj).map(([key, val]) => ({
      key, label: typeof val === "string" ? val : val.label, selected: key === (current ?? "")
    }));
    const bookOpts = current => {
      const books = [...new Set(entries.map(e => e.book).filter(Boolean))].sort(compareRu);
      return books.map(b => ({ key: b, label: b, selected: b === (current ?? "") }));
    };

    if (tabId === "weapons") {
      selects.push(
        { name: "skill", placeholder: "Все навыки", options: optMap(WEAPON_SKILLS, f.skill) },
        {
          name: "hands", placeholder: "Любой хват", options: [
            { key: "1", label: "Одноручное", selected: f.hands === "1" },
            { key: "2", label: "Двуручное", selected: f.hands === "2" },
            { key: "0", label: "Естественное / 0", selected: f.hands === "0" }
          ]
        }
      );
      toggles.push(
        { name: "silver", label: "Серебро", checked: !!f.silver },
        { name: "relic", label: "Реликвия", checked: !!f.relic }
      );
    } else if (tabId === "armor") {
      selects.push(
        { name: "weightClass", placeholder: "Любой класс", options: optMap(ARMOR_WEIGHT_CLASS, f.weightClass) },
        {
          name: "shield", placeholder: "Броня и щиты", options: [
            { key: "armor", label: "Только броня", selected: f.shield === "armor" },
            { key: "shield", label: "Только щиты", selected: f.shield === "shield" }
          ]
        }
      );
      toggles.push({ name: "relic", label: "Реликвия", checked: !!f.relic });
    } else if (tabId === "gear") {
      selects.push({ name: "category", placeholder: "Все категории", options: optMap(GEAR_CATEGORIES, f.category) });
    } else if (tabId === "alchemy") {
      selects.push({ name: "kind", placeholder: "Все виды", options: optMap(ALCHEMY_KINDS, f.kind) });
    } else if (tabId === "magic") {
      selects.push(
        { name: "kind", placeholder: "Все виды", options: optMap(MAGIC_KINDS, f.kind) },
        { name: "element", placeholder: "Все стихии", options: optMap(MAGIC_ELEMENTS, f.element) },
        { name: "level", placeholder: "Все уровни", options: optMap(MAGIC_LEVELS, f.level) },
        { name: "book", placeholder: "Все книги", options: bookOpts(f.book) }
      );
    } else if (tabId === "recipes") {
      selects.push(
        { name: "kind", placeholder: "Чертежи и формулы", options: optMap(RECIPE_KINDS, f.kind) },
        { name: "level", placeholder: "Все уровни", options: optMap(RECIPE_LEVELS, f.level) }
      );
    } else if (tabId === "components") {
      selects.push(
        { name: "group", placeholder: "Все группы", options: optMap(COMPONENT_GROUPS, f.group) },
        { name: "substance", placeholder: "Все субстанции", options: optMap(SUBSTANCES, f.substance) }
      );
    } else if (tabId === "enhancements") {
      selects.push({ name: "kind", placeholder: "Все виды", options: optMap(ENHANCEMENT_KINDS, f.kind) });
    } else if (tabId === "bestiary") {
      selects.push(
        { name: "monsterClass", placeholder: "Все классы", options: optMap(MONSTER_CLASSES, f.monsterClass) },
        { name: "complexity", placeholder: "Любая сложность", options: optMap(THREAT_COMPLEXITY, f.complexity) },
        { name: "difficulty", placeholder: "Любая опасность", options: optMap(THREAT_DIFFICULTY, f.difficulty) }
      );
    } else if (tabId === "races" || tabId === "professions") {
      selects.push({ name: "book", placeholder: "Все книги", options: bookOpts(f.book) });
    } else if (tabId === "techniques") {
      selects.push({ name: "tier", placeholder: "Все ступени", options: optMap(TECHNIQUE_TIERS, f.tier) });
      toggles.push(
        { name: "reaction", label: "Только реакции", checked: !!f.reaction },
        { name: "school", label: "Школы ведьмаков", checked: !!f.school }
      );
    }

    return { selects, toggles };
  }

  async _prepareContext() {
    this.#ensureAllowedTab();
    const def = TAB_BY_ID[this.tab];
    const packEntries = await CompendiumBrowser.loadTab(this.tab);
    const worldEntries = this.includeWorld ? CompendiumBrowser.loadWorldEntries(this.tab) : [];
    const entries = worldEntries.length
      ? [...worldEntries, ...packEntries].sort((a, b) => compareRu(a.name, b.name))
      : packEntries;
    const favs = browserFavoritesSet();
    const isGM = !!game.user?.isGM;
    const allowBuy = canBuyFromBrowser();
    const viewEntries = entries.map(e => ({
      ...e,
      isFav: favs.has(e.uuid),
      canGive: isGM && e.docType === "Item",
      canBuy: allowBuy && !!e.canBuy,
      canSpawn: isGM && e.docType === "Actor",
      canRoll: e.docType === "RollTable"
    }));
    this._currentEntries = viewEntries;

    if (!def.sorts.some(s => s.key === this.sort)) this.sort = def.sorts[0].key;
    const { selects, toggles } = this.#buildFilterControls(this.tab, viewEntries);

    return {
      isGM,
      allowBuy,
      favOnly: this.favOnly,
      includeWorld: this.includeWorld,
      favCount: favs.size,
      tabs: this.allowedTabs.map(t => ({
        id: t.id, label: t.label, icon: t.icon, active: t.id === this.tab
      })),
      activeTab: def,
      query: this.query,
      sorts: def.sorts.map(s => ({ ...s, selected: s.key === this.sort })),
      selects,
      toggles,
      entries: viewEntries,
      total: viewEntries.length
    };
  }

  _onClose(options) {
    if (this._searchRaf) { cancelAnimationFrame(this._searchRaf); this._searchRaf = 0; }
    super._onClose?.(options);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    if (!root) return;

    // Ссылка на пары (элемент строки + запись индекса) для мгновенной фильтрации и сортировки без перерисовки
    const byUuid = new Map((this._currentEntries ?? []).map(e => [e.uuid, e]));
    this._rowRefs = [...root.querySelectorAll(".cb-row")].map(el => ({
      el,
      entry: byUuid.get(el.dataset.uuid)
    })).filter(r => r.entry);
    this._countEl = root.querySelector(".cb-count");
    this._emptyEl = root.querySelector(".cb-empty");
    this._listEl = root.querySelector(".cb-list");

    const search = root.querySelector('input[name="cbSearch"]');
    // Аудит R3 (PERF-5): кадр поиска хранится на окне и отменяется при закрытии
    let searchRaf = 0;
    search?.addEventListener("input", () => {
      this.query = search.value;
      if (searchRaf) cancelAnimationFrame(searchRaf);
      searchRaf = this._searchRaf = requestAnimationFrame(() => {
        searchRaf = this._searchRaf = 0;
        if (!this.rendered) return;
        this.#applyClientFilter();
      });
    });

    for (const sel of root.querySelectorAll("select[data-filter]")) {
      sel.addEventListener("change", () => {
        this.activeFilters[sel.dataset.filter] = sel.value;
        this.#applyClientFilter();
      });
    }

    for (const box of root.querySelectorAll('input[type="checkbox"][data-filter]')) {
      box.addEventListener("change", () => {
        this.activeFilters[box.dataset.filter] = box.checked;
        this.#applyClientFilter();
      });
    }

    root.querySelector('input[name="cbFavOnly"]')?.addEventListener("change", ev => {
      this.favOnly = !!ev.currentTarget.checked;
      this.#applyClientFilter();
    });
    root.querySelector('input[name="cbIncludeWorld"]')?.addEventListener("change", ev => {
      this.includeWorld = !!ev.currentTarget.checked;
      this.render({ force: true });
    });

    const sortSel = root.querySelector('select[name="cbSort"]');
    sortSel?.addEventListener("change", () => {
      this.sort = sortSel.value;
      this.#applyClientSort();
    });

    // Один делегированный dragstart на списке вместо сотни слушателей по строкам
    this._listEl?.addEventListener("dragstart", ev => {
      const row = ev.target instanceof Element ? ev.target.closest(".cb-row") : null;
      if (!row?.dataset.uuid) return;
      ev.dataTransfer?.setData("text/plain", JSON.stringify({
        type: row.dataset.docType || TAB_BY_ID[this.tab]?.docType || "Item",
        uuid: row.dataset.uuid
      }));
    });

    // loadTab() уже отсортирован по имени (А–Я): на первой отрисовке не перетасовываем DOM впустую
    if (this.sort !== "name") this.#applyClientSort();
    const f = this.activeFilters;
    const hasFilter = this.favOnly || !!normName(this.query) || Object.values(f).some(v => v !== "" && v !== false && v !== undefined && v !== null);
    if (hasFilter || !this._rowRefs.length) this.#applyClientFilter();
  }

  /** Клиентская фильтрация строк без перерисовки окна. */
  #applyClientFilter() {
    const root = this.element;
    if (!root || !this._rowRefs) return;
    const q = normName(this.query);
    const active = [];
    for (const [key, val] of Object.entries(this.activeFilters)) {
      if (val === "" || val === false || val === undefined || val === null) continue;
      active.push([key, val === true ? "1" : String(val)]);
    }
    const activeLen = active.length;
    const favOnly = this.favOnly;
    let shown = 0;

    for (const { el, entry } of this._rowRefs) {
      let ok = (!favOnly || !!entry.isFav) && (!q || entry.search.includes(q));
      if (ok && activeLen) {
        const attrs = entry.attrs;
        for (let i = 0; i < activeLen; i++) {
          if (attrs[active[i][0]] !== active[i][1]) { ok = false; break; }
        }
      }
      const hide = !ok;
      if (el.hidden !== hide) el.hidden = hide;
      if (ok) shown++;
    }

    const counter = this._countEl ?? root.querySelector(".cb-count");
    if (counter) counter.textContent = `Показано ${shown} из ${this._rowRefs.length}`;
    const empty = this._emptyEl ?? root.querySelector(".cb-empty");
    if (empty) {
      const hideEmpty = shown > 0;
      if (empty.hidden !== hideEmpty) empty.hidden = hideEmpty;
    }
  }

  /** Клиентская сортировка строк в DOM без перерисовки окна. */
  #applyClientSort() {
    const root = this.element;
    const list = root?.querySelector(".cb-list");
    if (!list || !this._rowRefs?.length) return;

    const mode = this.sort;
    const cmp = (a, b) => {
      const ea = a.entry, eb = b.entry;
      if (mode === "nameDesc") return compareRu(eb.name, ea.name);
      if (mode === "costAsc") return (ea.cost - eb.cost) || compareRu(ea.name, eb.name);
      if (mode === "costDesc") return (eb.cost - ea.cost) || compareRu(ea.name, eb.name);
      if (mode === "metricAsc") return (ea.metric - eb.metric) || compareRu(ea.name, eb.name);
      if (mode === "metricDesc") return (eb.metric - ea.metric) || compareRu(ea.name, eb.name);
      if (mode === "hpDesc") return (eb.hp - ea.hp) || compareRu(ea.name, eb.name);
      return compareRu(ea.name, eb.name);
    };

    this._rowRefs.sort(cmp);
    const frag = document.createDocumentFragment();
    for (const { el } of this._rowRefs) frag.append(el);
    const empty = list.querySelector(".cb-empty");
    if (empty) list.insertBefore(frag, empty);
    else list.append(frag);
  }

  static #onSelectTab(event, target) {
    const next = target.dataset.tab;
    if (!next || next === this.tab) return;
    if (TAB_BY_ID[next]?.gmOnly && !game.user?.isGM) return;
    this.tab = next;
    this.render({ force: true });
  }

  static async #onOpenDoc(event, target) {
    const uuid = target.dataset.uuid ?? target.closest("[data-uuid]")?.dataset.uuid;
    if (!uuid) return;
    (await fromUuid(uuid))?.sheet.render(true);
  }

  static async #onToggleFav(event, target) {
    const uuid = target.dataset.uuid ?? target.closest("[data-uuid]")?.dataset.uuid;
    if (!uuid) return;
    const isFav = await toggleBrowserFavorite(uuid);
    const ref = this._rowRefs?.find(r => r.entry.uuid === uuid);
    if (ref) ref.entry.isFav = isFav;
    target.classList.toggle("is-fav", isFav);
    target.setAttribute("aria-pressed", String(isFav));
    const icon = target.querySelector("i");
    if (icon) icon.className = isFav ? "fa-solid fa-star" : "fa-regular fa-star";
    if (this.favOnly) this.#applyClientFilter();
  }

  static async #onGiveItem(event, target) {
    if (!game.user?.isGM) return refuse("Выдавать предметы напрямую может только ведущий.");
    const uuid = target.dataset.uuid ?? target.closest("[data-uuid]")?.dataset.uuid;
    if (!uuid) return;
    await once(this, `give:${uuid}`, () => giveCompendiumItem(uuid, this.targetActor));
  }

  static async #onGiveParty(event, target) {
    if (!game.user?.isGM) return refuse("Выдавать предметы партии может только ведущий.");
    const uuid = target.dataset.uuid ?? target.closest("[data-uuid]")?.dataset.uuid;
    if (!uuid) return;
    await once(this, `giveParty:${uuid}`, () => giveCompendiumItemToParty(uuid));
  }

  static async #onRollTable(event, target) {
    const uuid = target.dataset.uuid ?? target.closest("[data-uuid]")?.dataset.uuid;
    if (!uuid) return;
    await once(this, `roll:${uuid}`, () => rollCompendiumTable(uuid));
  }

  static async #onBuyItem(event, target) {
    if (!canBuyFromBrowser()) return refuse("Покупка напрямую из Каталога отключена — используйте лавки мира.");
    const uuid = target.dataset.uuid ?? target.closest("[data-uuid]")?.dataset.uuid;
    if (!uuid) return;
    await once(this, `buy:${uuid}`, () => buyCompendiumItem(uuid, this.targetActor));
  }

  static async #onSpawnActor(event, target) {
    if (!game.user?.isGM) return refuse("Выставлять чудовищ на сцену может только ведущий.");
    const uuid = target.dataset.uuid ?? target.closest("[data-uuid]")?.dataset.uuid;
    if (!uuid) return;
    await once(this, `spawn:${uuid}`, () => spawnCompendiumActor(uuid));
  }

  static #onResetFilters() {
    this.query = "";
    this.favOnly = false;
    this.filters[this.tab] = {};
    const root = this.element;
    if (!root) return;
    const search = root.querySelector('input[name="cbSearch"]');
    if (search) search.value = "";
    const favBox = root.querySelector('input[name="cbFavOnly"]');
    if (favBox) favBox.checked = false;
    for (const sel of root.querySelectorAll("select[data-filter]")) sel.value = "";
    for (const box of root.querySelectorAll('input[type="checkbox"][data-filter]')) box.checked = false;
    this.#applyClientFilter();
  }
}

/**
 * Открыть единый браузер компендиумов.
 * @param {{ tab?: string, query?: string, actor?: Actor|null }} [opts]
 */
export function openCompendiumBrowser(opts = {}) {
  const app = foundry.applications.instances.get("vedmak-compendium-browser") ?? new CompendiumBrowser();
  if (opts.tab && TAB_BY_ID[opts.tab]) {
    if (!TAB_BY_ID[opts.tab].gmOnly || game.user?.isGM) app.tab = opts.tab;
    else app.tab = "weapons";
  }
  if (opts.query !== undefined) app.query = String(opts.query ?? "");
  if (opts.actor !== undefined) app.targetActor = opts.actor;
  app.render({ force: true });
  return app;
}
