// Хелперы Handlebars и предзагрузка шаблонов.

import { signed, ringHtml } from "./util.mjs";

export function registerHelpers() {
  const H = Handlebars;

  H.registerHelper("vedmakSigned", n => signed(n));

  /** Сумма массива чисел (кости d10 в карточке). */
  H.registerHelper("vedmakSum", arr => (Array.isArray(arr) ? arr.reduce((s, v) => s + (Number(v) || 0), 0) : 0));

  /** Кольцо медальона в карточке чата: десять насечек, десятка сверху; выпавшие грани d10 светятся
      (десятка — калёная, единица первой кости — киноварь). Без костей — простое кольцо. */
  H.registerHelper("vedmakRing", (dice, options) => new H.SafeString(ringHtml(dice, { plain: !!options?.hash?.plain })));

  /** Насечки вместо полосы (надёжность, прочность): value светлых из max, не больше limit штук. */
  H.registerHelper("vedmakNotches", (value, max, options) => {
    const m = Math.max(0, Math.min(Number(max) || 0, 30));
    const v = Math.max(0, Math.min(Number(value) || 0, m));
    return new H.SafeString(`<span class="vd-notches" aria-hidden="true">${"<i></i>".repeat(v)}${'<i class="off"></i>'.repeat(m - v)}</span>`);
  });

  /** Порог испытания d10 «меньше порога»: какие грани проходят — «1–7», «никакие», «все». */
  H.registerHelper("vedmakSaveRange", threshold => {
    const t = Number(threshold) || 0;
    if (t <= 1) return "не пройти";
    if (t > 10) return "любой бросок";
    return t === 2 ? "только 1" : `1–${t - 1}`;
  });

  H.registerHelper("vedmakSub", (a, b) => (Number(a) || 0) - (Number(b) || 0));

  /** Подпись из справочника CONFIG.VEDMAK[group][key] (строка или {label}). */
  H.registerHelper("vedmakLabel", (group, key) => {
    const v = CONFIG.VEDMAK[group]?.[key];
    if (v === undefined) return key ?? "";
    return typeof v === "string" ? v : v.label;
  });

  H.registerHelper("vedmakDamageTypes", types =>
    (types ?? []).map(t => CONFIG.VEDMAK.DAMAGE_TYPES[t]?.abbr ?? t).join(", "));

  /** Какие части тела закрывает броня — коротко. */
  H.registerHelper("vedmakArmorCovers", item => {
    const covers = item.system.covers ?? [];
    if (item.system.isShield) return "Щит";
    if (covers.length === 6) return "Всё тело";
    const short = { head: "Гол", torso: "Тул", rightArm: "ПРк", leftArm: "ЛРк", rightLeg: "ПНг", leftLeg: "ЛНг" };
    return covers.map(k => short[k]).join(", ") || "—";
  });

  /** Прочность брони: одно число, если везде одинаково, иначе по частям. */
  H.registerHelper("vedmakArmorSp", item => {
    const sys = item.system;
    if (sys.isShield) return `${sys.reliability.value}/${sys.reliability.max}`;
    const vals = (sys.covers ?? []).map(k => sys.sp[k]);
    if (!vals.length) return "—";
    const same = vals.every(v => v.value === vals[0].value && v.max === vals[0].max);
    return same ? `${vals[0].value}/${vals[0].max}` : vals.map(v => v.value).join("·");
  });

  H.registerHelper("vedmakIncludes", (arr, v) => Array.isArray(arr) && arr.includes(v));
}

// Подшаблоны редких окон: в бандле компилируются лениво при первом вызове `{{> …}}` (0 мс на старте),
// а при откате без бандла догружаются вместе с TEMPLATE_PATHS.
const LAZY_PARTIAL_PATHS = [
  "systems/vedmak/templates/apps/tavern-hand.hbs",
  "systems/vedmak/templates/apps/scene-studio/compact-strip.hbs",
  "systems/vedmak/templates/apps/scene-studio/tab-map.hbs",
  "systems/vedmak/templates/apps/scene-studio/tab-presets.hbs",
  "systems/vedmak/templates/dialog/craft.hbs",
  "systems/vedmak/templates/dialog/tome-procedure.hbs",
  "systems/vedmak/templates/dialog/investigation-check.hbs",
  "systems/vedmak/templates/apps/npc-forge.hbs",
  "systems/vedmak/templates/apps/downtime.hbs",
  "systems/vedmak/templates/apps/chase-stealth.hbs",
  "systems/vedmak/templates/apps/travel-planner.hbs",
  "systems/vedmak/templates/apps/party-bestiary.hbs",
  "systems/vedmak/templates/apps/clocks-timers.hbs",
  "systems/vedmak/templates/apps/soundboard.hbs",
  "systems/vedmak/templates/apps/handouts-spotlight.hbs",
  "systems/vedmak/templates/apps/campaign-hub.hbs",
  "systems/vedmak/templates/apps/gm-generators.hbs",
  "systems/vedmak/templates/apps/verbal-duel.hbs",
  "systems/vedmak/templates/apps/party-journal.hbs",
  "systems/vedmak/templates/apps/player-trade.hbs",
  "systems/vedmak/templates/apps/wanted-poster.hbs",
  "systems/vedmak/templates/apps/tome-library.hbs",
  "systems/vedmak/templates/apps/party-transport.hbs",
  "systems/vedmak/templates/apps/ritual-master.hbs",
  "systems/vedmak/templates/apps/atmosphere-director.hbs",
  "systems/vedmak/templates/journal/tome-page.hbs",
  "systems/vedmak/templates/journal/tome-sheet.hbs",
  "systems/vedmak/templates/actor/loot-sheet.hbs",
  "systems/vedmak/templates/effect/changes.hbs",
  "systems/vedmak/templates/effect/header.hbs",
  "systems/vedmak/templates/effect/details.hbs",
  "systems/vedmak/templates/effect/duration.hbs",
  "systems/vedmak/templates/item/physical.hbs",
  "systems/vedmak/templates/item/parts/mods.hbs",
  "systems/vedmak/templates/item/description.hbs",
  "systems/vedmak/templates/item/details-alchemical.hbs",
  "systems/vedmak/templates/item/details-armor.hbs",
  "systems/vedmak/templates/item/details-component.hbs",
  "systems/vedmak/templates/item/details-critWound.hbs",
  "systems/vedmak/templates/item/details-enhancement.hbs",
  "systems/vedmak/templates/item/details-gear.hbs",
  "systems/vedmak/templates/item/details-profession.hbs",
  "systems/vedmak/templates/item/details-race.hbs",
  "systems/vedmak/templates/item/details-recipe.hbs",
  "systems/vedmak/templates/item/details-spell.hbs",
  "systems/vedmak/templates/item/details-technique.hbs",
  "systems/vedmak/templates/item/details-weapon.hbs",
  "systems/vedmak/templates/item/effects.hbs",
  "systems/vedmak/templates/item/header.hbs"
];

export const TEMPLATE_PATHS = [
  "systems/vedmak/templates/chat/check.hbs",
  "systems/vedmak/templates/chat/initiative.hbs",
  "systems/vedmak/templates/chat/item.hbs",
  "systems/vedmak/templates/dialog/roll.hbs",
  "systems/vedmak/templates/dialog/parts/head.hbs",
  "systems/vedmak/templates/dialog/parts/mods.hbs",
  "systems/vedmak/templates/dialog/parts/visibility.hbs",
  "systems/vedmak/templates/dialog/parts/total.hbs",
  "systems/vedmak/templates/dialog/save.hbs",
  "systems/vedmak/templates/chat/parts/roll.hbs",
  "systems/vedmak/templates/chat/parts/die.hbs",
  "systems/vedmak/templates/chat/attack.hbs",
  "systems/vedmak/templates/chat/defense.hbs",
  "systems/vedmak/templates/chat/damage.hbs",
  "systems/vedmak/templates/chat/save.hbs",
  "systems/vedmak/templates/chat/turn.hbs",
  "systems/vedmak/templates/dialog/attack.hbs",
  "systems/vedmak/templates/dialog/defense.hbs",
  "systems/vedmak/templates/dialog/damage.hbs",
  "systems/vedmak/templates/dialog/manual-damage.hbs",
  "systems/vedmak/templates/chat/manual-damage.hbs",
  "systems/vedmak/templates/dialog/control.hbs",
  "systems/vedmak/templates/chat/control.hbs",
  "systems/vedmak/templates/dialog/cast.hbs",
  "systems/vedmak/templates/chat/cast.hbs",
  "systems/vedmak/templates/chat/craft.hbs",
  "systems/vedmak/templates/chat/alchemy.hbs",
  "systems/vedmak/templates/actor/parts/vitals-rail.hbs",
  "systems/vedmak/templates/actor/parts/armor-part.hbs",
  "systems/vedmak/templates/hud/combat-hud.hbs",
  "systems/vedmak/templates/actor/tab-stats.hbs",
  "systems/vedmak/templates/actor/parts/effects.hbs",
  "systems/vedmak/templates/actor/parts/profession.hbs",
  "systems/vedmak/templates/actor/parts/race-powers.hbs",
  "systems/vedmak/templates/actor/parts/dragon-form.hbs",
  "systems/vedmak/templates/actor/parts/skill-list.hbs",
  "systems/vedmak/templates/actor/parts/combat-fight.hbs",
  "systems/vedmak/templates/actor/parts/combat-techniques.hbs",
  "systems/vedmak/templates/actor/parts/combat-social.hbs",
  "systems/vedmak/templates/actor/parts/social-status.hbs",
  "systems/vedmak/templates/actor/parts/monster-abilities.hbs",
  "systems/vedmak/templates/chat/verbal.hbs",
  "systems/vedmak/templates/chat/verbal-outcome.hbs",
  "systems/vedmak/templates/parts/lifepath-cards.hbs",
  "systems/vedmak/templates/parts/lifepath-story.hbs",
  "systems/vedmak/templates/actor/tab-effects.hbs",
  "systems/vedmak/templates/actor/tab-skills.hbs",
  "systems/vedmak/templates/actor/tab-gear.hbs",
  "systems/vedmak/templates/actor/tab-craft.hbs",
  "systems/vedmak/templates/actor/parts/medal.hbs",
  // Части базовых листов и предметов — заранее (PLAN 4.54); редкие окна, эффекты и формы предметов компилируются лениво из бандла
  "systems/vedmak/templates/actor/character-rail.hbs",
  "systems/vedmak/templates/actor/limited.hbs",
  "systems/vedmak/templates/actor/monster-header.hbs",
  "systems/vedmak/templates/actor/monster-lore.hbs",
  "systems/vedmak/templates/actor/monster-stats.hbs",
  "systems/vedmak/templates/actor/tab-bio.hbs",
  "systems/vedmak/templates/actor/tab-combat.hbs",
  "systems/vedmak/templates/actor/tab-magic.hbs"
];

const TPL_IDB_PREFIX = "vedmak-tpl-cache-";
const TPL_IDB_STORE = "blobs";
// Ключ кэша шаблонов в IndexedDB: при сборке tools/build-bundle.mjs подставляет SHA-256 content-hash автоматически.
const TPL_REV = typeof __VEDMAK_TPL_HASH__ === "string" ? __VEDMAK_TPL_HASH__ : "r15";

function tplIdbOpen(dbName) {
  if (typeof globalThis.indexedDB?.open !== "function") return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(TPL_IDB_STORE)) db.createObjectStore(TPL_IDB_STORE);
      };
      req.onsuccess = () => {
        if (typeof indexedDB.databases === "function") {
          const cleanupOldDbs = () => {
            indexedDB.databases().then(dbs => {
              for (const d of dbs) {
                if (d?.name?.startsWith(TPL_IDB_PREFIX) && d.name !== dbName) {
                  try { indexedDB.deleteDatabase(d.name); } catch {}
                }
              }
            }).catch(() => {});
          };
          if (typeof globalThis.requestIdleCallback === "function") {
            globalThis.requestIdleCallback(cleanupOldDbs, { timeout: 5000 });
          } else {
            setTimeout(cleanupOldDbs, 3000);
          }
        }
        resolve(req.result);
      };
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

async function loadTemplatesBundleMap() {
  if (typeof DecompressionStream !== "function") return null;
  const ver = `${String(game?.system?.version || "4.12.0")}-${TPL_REV}`;
  const dbName = `${TPL_IDB_PREFIX}${ver}`;
  const key = `templates-bundle-${ver}`;
  const db = await tplIdbOpen(dbName);
  if (db) {
    const cached = await new Promise(resolve => {
      try {
        const req = db.transaction(TPL_IDB_STORE, "readonly").objectStore(TPL_IDB_STORE).get(key);
        req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null);
        req.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
    if (cached) {
      try { return JSON.parse(cached); } catch {}
    }
  }
  try {
    const rel = `systems/vedmak/templates/templates-bundle.json.gz?v=${encodeURIComponent(ver)}`;
    const url = globalThis.foundry?.utils?.getRoute ? foundry.utils.getRoute(rel) : `/${rel}`;
    const resp = await fetch(url, { cache: "force-cache", priority: "high" });
    if (!resp?.ok) return null;
    const rawBuf = await resp.arrayBuffer();
    const bytes = new Uint8Array(rawBuf);
    let text;
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      const ds = new DecompressionStream("gzip");
      text = await new Response(new Blob([rawBuf]).stream().pipeThrough(ds)).text();
    } else {
      text = new TextDecoder("utf-8").decode(rawBuf);
    }
    const parsed = JSON.parse(text);
    if (db && parsed && typeof parsed === "object") {
      try { db.transaction(TPL_IDB_STORE, "readwrite").objectStore(TPL_IDB_STORE).put(text, key); } catch {}
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Быстрая предзагрузка ВСЕХ шаблонов системы «Ведьмак» одним сжатым пакетом (~55 КБ) + IndexedDB:
 * на Radmin VPN убирает ~93..278 сокет-запросов `template` на каждого игрока при входе и после F5!
 */
export async function preloadTemplates() {
  const bundle = await loadTemplatesBundleMap();
  if (bundle && typeof bundle === "object") {
    const eager = new Set(TEMPLATE_PATHS);
    for (const [path, html] of Object.entries(bundle)) {
      if (typeof html !== "string" || path in Handlebars.partials) continue;
      if (eager.has(path)) {
        Handlebars.registerPartial(path, Handlebars.compile(html, { preventIndent: true }));
      } else {
        // Ленивая компиляция редких окон при первом обращении (0 мс на старте, 0 сокет-запросов по Radmin!)
        const lazyFn = function (data, opts) {
          const compiled = Handlebars.compile(html, { preventIndent: true });
          Handlebars.registerPartial(path, compiled);
          return compiled(data, opts);
        };
        Handlebars.registerPartial(path, lazyFn);
      }
      Handlebars.templateIds ??= {};
      Handlebars.templateIds[path] ??= new Set();
      Handlebars.templateIds[path].add(path);
    }
    const missing = [...TEMPLATE_PATHS, ...LAZY_PARTIAL_PATHS].filter(p => !(p in Handlebars.partials));
    if (!missing.length) return [];
    return foundry.applications.handlebars.loadTemplates(missing);
  }
  return foundry.applications.handlebars.loadTemplates([...TEMPLATE_PATHS, ...LAZY_PARTIAL_PATHS]);
}
