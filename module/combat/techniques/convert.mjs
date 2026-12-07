// Переключатели доспехов (наручи/поножи, забрало Шлема Медведя) и обратимая конвертация актёров мира
// при включении/выключении хоумрула «Боевые приёмы».

import {
  CT_HOMEBREW_TAG, ctNorm, ctEnabled, ctOpt,
  WITCHER_ARMOR_SETS, SCHOOL_TECHNIQUE_KEYS, buildWitcherArmorPiece
} from "../../config/combat-techniques.mjs";
import { refuse } from "../../util.mjs";
import { TECH_NAME_ALIASES, hasTechnique } from "./common.mjs";

const SYS = "vedmak";

/* ------------------------- Руки/ноги доспеха и забрало Шлема Медведя ------------------------- */

/** Переключить снятие наручей или поножей брони (−1 СД за пару, стр. 2). */
export async function toggleArmorLimb(actor, item, part) {
  if (!actor?.isOwner && !game.user?.isGM) return refuse("Менять доспех может владелец персонажа или ведущий.");
  if (!item || item.type !== "armor" || !ctOpt("armorLimbStrip")) return null;
  const flagKey = part === "legs" ? "strippedLegs" : "strippedArms";
  const next = !item.getFlag(SYS, flagKey);
  await item.setFlag(SYS, flagKey, next);
  const what = part === "legs" ? "Поножи" : "Наручи";
  ui.notifications?.info?.(`${item.name}: ${what} ${next ? "сняты (−1 СД)" : "возвращены на место"}.`);
  return next;
}

/** Переключить забрало (личину) Шлема Медведя (+5 ПБ, +2 СД, Ограничение зрения, стр. 12). */
export async function toggleArmorVisor(actor, item) {
  if (!actor?.isOwner && !game.user?.isGM) return refuse("Менять доспех может владелец персонажа или ведущий.");
  if (!item || item.type !== "armor" || !ctOpt("witcherSetGear")) return null;
  const next = !item.getFlag(SYS, "visorDown");
  await item.setFlag(SYS, "visorDown", next);
  ui.notifications?.info?.(`${item.name}: личина (забрало) ${next ? "опущена (+5 ПБ, +2 СД, ограничение зрения)" : "снята"}.`);
  return next;
}

/* ------------------------- Обратимая конвертация актёров мира ------------------------- */

/** Найти подходящий комплект ведьмачьей брони по названию базового DLC-доспеха. */
function setKeyForDlcArmor(name) {
  const norm = ctNorm(name);
  for (const [key, set] of Object.entries(WITCHER_ARMOR_SETS)) {
    if (ctNorm(set.dlcArmor) === norm) return key;
  }
  return null;
}

/** Среднее отношение прочности (для сохранения износа при разбивке/слиянии брони). */
function avgSpRatio(spObj) {
  let val = 0, max = 0;
  for (const s of Object.values(spObj ?? {})) {
    if (s?.max > 0) { val += Math.max(0, s.value ?? 0); max += s.max; }
  }
  return max > 0 ? Math.max(0, Math.min(1, val / max)) : 1;
}

/** Загрузить школьный боевой приём из компендиума `vedmak.techniques` для указанной школы ведьмака. */
export async function loadSchoolTechniqueData(schoolKey) {
  if (!schoolKey || !ctEnabled()) return null;
  let techKey = SCHOOL_TECHNIQUE_KEYS[schoolKey];
  if (schoolKey === "cat" && ctOpt("catSchoolAlt")) techKey = SCHOOL_TECHNIQUE_KEYS.catAlt;
  if (schoolKey === "viper" && ctOpt("dualWieldOverhaul")) techKey = SCHOOL_TECHNIQUE_KEYS.viperAlt;
  if (!techKey) return null;

  const pack = game.packs?.get(`${SYS}.techniques`);
  if (!pack) return null;
  const idx = await pack.getIndex({ fields: ["system.key", "system.schoolKey", "system.alt"] });
  const aliases = TECH_NAME_ALIASES[techKey] ?? [];
  const entry = [...idx].find(e => e.system?.key === techKey || aliases.includes(ctNorm(e.name)));
  if (!entry) return null;
  const doc = await pack.getDocument(entry._id);
  if (!doc) return null;
  const data = doc.toObject();
  delete data._id;
  data.system.learned = true;
  data.flags ??= {};
  data.flags[SYS] = { ...(data.flags[SYS] ?? {}), homebrew: CT_HOMEBREW_TAG, ctAutoSchool: true };
  return data;
}

/**
 * Конвертировать одного актёра под хоумрул «Боевые приёмы»:
 * 1) разбивает цельные DLC-доспехи ведьмачьих школ на 2 предмета комплекта с сохранением снимка оригинала;
 * 2) выдаёт ведьмаку стартовый школьный приём эксперта (с флагом ctAutoSchool для чистого отката).
 */
export async function convertActorToCombatTechniques(actor) {
  if (!actor || !actor.items) return { splitCount: 0, techAdded: 0 };
  let splitCount = 0;
  let techAdded = 0;

  if (ctOpt("witcherSetGear")) {
    const toCreate = [];
    const toDelete = [];
    for (const item of actor.itemTypes?.armor ?? []) {
      if (item.system?.isShield || item.getFlag(SYS, "ctSplitGroup")) continue;
      const setKey = setKeyForDlcArmor(item.name);
      if (!setKey) continue;
      const set = WITCHER_ARMOR_SETS[setKey];
      const groupId = foundry.utils.randomID(12);
      const origin = item.toObject();
      delete origin._id;
      const ratio = avgSpRatio(item._source?.system?.sp ?? item.system?.sp);
      const equipped = !!item.system?.equipped;
      set.pieces.forEach((piece, idx) => {
        const splitMeta = idx === 0
          ? { ctSplitGroup: groupId, ctSplitOrigin: origin, ctSplitSlot: piece.slot, ctSplitExpected: set.pieces.length }
          : { ctSplitGroup: groupId, ctSplitSlot: piece.slot, ctSplitExpected: set.pieces.length };
        const built = buildWitcherArmorPiece(setKey, piece, { equipped, spRatio: ratio, splitMeta });
        // Переносим усиления и глифы с исходного доспеха на основную часть (верх/корпус)
        if (idx === 0 && Array.isArray(origin.system?.enhancements) && origin.system.enhancements.length) {
          built.system.enhancements = foundry.utils.deepClone(origin.system.enhancements);
        }
        toCreate.push(built);
      });
      toDelete.push(item.id);
      splitCount++;
    }
    if (toCreate.length && isLiveActor(actor)) await actor.createEmbeddedDocuments("Item", toCreate);
    if (toDelete.length && isLiveActor(actor)) await actor.deleteEmbeddedDocuments("Item", toDelete);
  }

  // Стартовый школьный приём ведьмака (убираем устаревший авто-приём при переключении catSchoolAlt / dualWieldOverhaul)
  if (isLiveActor(actor) && actor.type === "character" && actor.system?.details?.school) {
    const schoolKey = actor.system.details.school;
    const targetKey = schoolKey === "cat" && ctOpt("catSchoolAlt") ? "schoolCatAlt"
      : schoolKey === "viper" && ctOpt("dualWieldOverhaul") ? "schoolViperAlt"
      : SCHOOL_TECHNIQUE_KEYS[schoolKey];
    const staleAuto = (actor.itemTypes?.technique ?? [])
      .filter(t => t.getFlag(SYS, "ctAutoSchool") && t.system?.key !== targetKey)
      .map(t => t.id);
    if (staleAuto.length && isLiveActor(actor)) await actor.deleteEmbeddedDocuments("Item", staleAuto);
    if (targetKey && !hasTechnique(actor, targetKey)) {
      const data = await loadSchoolTechniqueData(schoolKey);
      if (data && isLiveActor(actor)) {
        await actor.createEmbeddedDocuments("Item", [data]);
        techAdded++;
      }
    }
  }
  return { splitCount, techAdded };
}

/**
 * Откатить конвертацию актёра при выключении хоумрула:
 * склеивает разбитые ведьмачьи комплекты обратно в исходные DLC-доспехи и убирает авто-выданные школьные приёмы.
 */
export async function revertActorFromCombatTechniques(actor, { keepTechniques = false } = {}) {
  if (!actor || !actor.items) return { mergedCount: 0, techRemoved: 0 };
  let mergedCount = 0;
  let techRemoved = 0;

  const groups = new Map();
  for (const item of actor.itemTypes?.armor ?? []) {
    const g = item.getFlag(SYS, "ctSplitGroup");
    if (!g) continue;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(item);
  }

  const toCreate = [];
  const toDelete = [];
  for (const [, pieces] of groups) {
    const anchor = pieces.find(p => p.getFlag(SYS, "ctSplitOrigin"));
    const origin = anchor?.getFlag(SYS, "ctSplitOrigin");
    if (!origin) continue;
    // Группируем по слоту: защита от осиротевшего одиночного куска и от слияния клонов в один предмет
    const bySlot = new Map();
    for (const p of pieces) {
      const slot = p.getFlag(SYS, "ctSplitSlot") || (p.system?.covers?.join(",") || p.name);
      if (!bySlot.has(slot)) bySlot.set(slot, []);
      bySlot.get(slot).push(p);
    }
    const expected = Number(anchor.getFlag(SYS, "ctSplitExpected")) || 2;
    if (bySlot.size < expected) continue;
    const pairsCount = Math.min(...[...bySlot.values()].map(arr => arr.length));
    for (let i = 0; i < pairsCount; i++) {
      const pair = [...bySlot.values()].map(arr => arr[i]);
      const restored = foundry.utils.deepClone(origin);
      delete restored._id;
      restored.system.equipped = pair.some(p => p.system?.equipped);
      // Сохраняем средний износ по _source.sp (без накрутки visorDown / strippedArms)
      const ratio = pair.reduce((s, p) => s + avgSpRatio(p._source?.system?.sp ?? p.system?.sp), 0) / pair.length;
      for (const s of Object.values(restored.system.sp ?? {})) {
        if (s?.max > 0) s.value = Math.max(0, Math.min(s.max, Math.round(s.max * ratio)));
      }
      // Переносим актуальные усиления и глифы с текущих частей комплекта (не старый снимок ctSplitOrigin)
      const currentEnhs = [];
      for (const p of pair) {
        for (const enh of p._source?.system?.enhancements ?? p.system?.enhancements ?? []) {
          currentEnhs.push(foundry.utils.deepClone(enh));
        }
      }
      restored.system.enhancements = currentEnhs;
      toCreate.push(restored);
      for (const p of pair) toDelete.push(p.id);
      mergedCount++;
    }
  }
  if (!keepTechniques) {
    for (const t of actor.itemTypes?.technique ?? []) {
      if (t.getFlag(SYS, "ctAutoSchool")) {
        toDelete.push(t.id);
        techRemoved++;
      }
    }
  }
  if (toCreate.length && isLiveActor(actor)) await actor.createEmbeddedDocuments("Item", toCreate);
  if (toDelete.length && isLiveActor(actor)) await actor.deleteEmbeddedDocuments("Item", toDelete);
  if (!keepTechniques && isLiveActor(actor) && actor.getFlag(SYS, "ctRefSpent")) await actor.unsetFlag(SYS, "ctRefSpent");
  return { mergedCount, techRemoved };
}

/** Актёр (или его непривязанный токен) ещё существует в коллекции мира/сцены. */
function isLiveActor(actor) {
  if (!actor) return false;
  if (actor.isToken) return !!actor.token?.parent?.tokens?.has?.(actor.token.id);
  return !!game.actors?.has?.(actor.id);
}

/** Собрать всех актёров мира + несвязанных токенов на активных сценах. */
function allWorldAndTokenActors() {
  const seen = new Set();
  const list = [];
  const push = a => { if (a && !seen.has(a.uuid)) { seen.add(a.uuid); list.push(a); } };
  for (const a of game.actors ?? []) push(a);
  for (const sc of game.scenes ?? []) {
    for (const tok of sc.tokens ?? []) if (!tok.actorLink && tok.actor) push(tok.actor);
  }
  return list;
}

/** Очередь синхронизаций мира: исключает гонки при быстром переключении настройки и позволяет дождаться конца. */
let _syncQueue = Promise.resolve();
export const whenSynced = () => _syncQueue;

/**
 * Синхронизировать мир при переключении правила «Боевые приёмы» (или при ручном запуске из меню настроек).
 * На активном ГМ конвертирует / откатывает актёров; на всех клиентах пересчитывает данные и перерисовывает UI.
 */
export function syncWorldForCombatTechniques(enabled, opts = {}) {
  const run = () => _doSyncWorld(enabled, opts);
  const next = _syncQueue.then(run, run);
  _syncQueue = next.catch(() => {});
  return next;
}

async function _doSyncWorld(enabled, { silent = false, convertActors = true, revertArmorsOnly = false } = {}) {
  let splitCount = 0, techAdded = 0, mergedCount = 0, techRemoved = 0;

  if (convertActors && game.users?.activeGM?.isSelf) {
    // Предзагрузить индекс приёмов один раз на весь мир вместо N запросов
    if (enabled && !revertArmorsOnly) await game.packs?.get(`${SYS}.techniques`)?.getIndex({ fields: ["system.key", "system.schoolKey", "system.alt"] });
    const actors = allWorldAndTokenActors();
    const results = await Promise.all(actors.map(async actor => {
      if (!actor || (!actor.isToken && !game.actors?.has(actor.id))) return {};
      try {
        if (revertArmorsOnly) return await revertActorFromCombatTechniques(actor, { keepTechniques: true });
        return enabled
          ? await convertActorToCombatTechniques(actor)
          : await revertActorFromCombatTechniques(actor);
      } catch (err) {
        if (/does not exist/i.test(String(err?.message ?? err))) return {};
        console.error(`vedmak | syncWorldForCombatTechniques (${actor.name})`, err);
        return {};
      }
    }));
    for (const r of results) {
      splitCount += r.splitCount || 0;
      techAdded += r.techAdded || 0;
      mergedCount += r.mergedCount || 0;
      techRemoved += r.techRemoved || 0;
    }
  }

  // Пересчитать все предметы и актёры на клиенте (веса мечей, копья, комплекты, фокусы)
  for (const a of allWorldAndTokenActors()) {
    for (const i of a.items ?? []) i.prepareData();
    a.prepareData();
    if (a.sheet?.rendered) a.sheet.render();
  }
  for (const i of game.items ?? []) {
    i.prepareData();
    if (i.sheet?.rendered) i.sheet.render();
  }
  Hooks.callAll("vedmak.combatTechniquesChanged", !!enabled);

  if (!silent && game.user?.isGM) {
    if (enabled) {
      const bits = [];
      if (splitCount) bits.push(`комплектов брони разбито: ${splitCount}`);
      if (techAdded) bits.push(`школьных приёмов выдано: ${techAdded}`);
      ui.notifications?.info?.(`Хоумрул «Боевые приёмы» включён${bits.length ? ` (${bits.join(", ")})` : ""}.`);
    } else {
      const bits = [];
      if (mergedCount) bits.push(`комплектов возвращено в цельные: ${mergedCount}`);
      if (techRemoved) bits.push(`авто-приёмов школ убрано: ${techRemoved}`);
      ui.notifications?.info?.(`Хоумрул «Боевые приёмы» выключен${bits.length ? ` (${bits.join(", ")})` : ""}.`);
    }
  }
  return { splitCount, techAdded, mergedCount, techRemoved };
}
