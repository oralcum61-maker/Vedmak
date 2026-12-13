// Ремесло и алхимия: изготовление, доплата, переработка, собирательство, починка, разборка (корник стр. 127–147, 140).
//
//  • Чертёж или формула перед глазами — +2 к проверке; запомнить можно столько, сколько Инт.
//  • Компоненты чертежа заменять нельзя; формула требует субстанции (любые ингредиенты нужной субстанции).
//  • Инструменты ремесленника/алхимика обязательны, для металла нужна кузница.
//  • Провал — материалы потрачены; переработка той же СЛ возвращает ½ материалов (формула — одну субстанцию).
//  • Доплата в поселении — заплатить и сразу получить все материалы.

import { SKILLS } from "../config/skills.mjs";
import { STATS } from "../config/stats.mjs";
import { SUBSTANCES, CRAFTING, RECIPE_CATEGORIES } from "../config/crafting.mjs";
import { buildSkillParts } from "../core/skill-parts.mjs";
import { normKey } from "../core/homebrews.mjs";
import { statusRollMods } from "../combat/statuses.mjs";
import { performCheck, dialogCheck, askCheck, checkWithChoice } from "../dice/check.mjs";
import { bindDialog, commonFields, readCommon } from "../dice/dialog-ui.mjs";
import { renderTemplate, compareRu, esc } from "../util.mjs";
import { isAway } from "../config/containers.mjs";
import { resolveActor, asGM, registerGMHandler, userOwnsAny } from "../core/sockets.mjs";
import { postCard } from "../core/cards.mjs";
import { registerChatAction } from "../core/chat-actions.mjs";
import { isProstheticItem, prostheticStats } from "../combat/prosthetics.mjs";
import { playSound } from "../fx/sounds.mjs";
import { peOpt } from "../config/performance-enhancing.mjs";

const { DialogV2 } = foundry.applications.api;

export const PHYSICAL_TYPES = ["weapon", "armor", "gear", "component", "alchemical", "enhancement"];
const STACKABLE = ["gear", "component", "alchemical", "enhancement"];

// Звёздочка впереди — метка домашних правил модуля BS & Tobi, а не часть названия
const norm = s => String(s ?? "").toLowerCase().replace(/ё/g, "е").replace(/[«»"„“”]/g, "").replace(/^\*+\s*/, "").replace(/\s+/g, " ").trim();

/* ------------------------------- Инвентарь ------------------------------- */

/**
 * Годится ли предмет в материалы. Принятый мутаген уже в крови, а не в сумке. Из усилений в чертежи
 * идут только руны и глифы (рунные и глифовы слова): набор накладок «Укреплённая кожа» — не то же самое,
 * что компонент «Укреплённая кожа», и ни один чертёж не требует набор усиления или модификацию арбалета.
 */
function isMaterial(item) {
  if (!PHYSICAL_TYPES.includes(item.type)) return false;
  // «Не при себе» — сама вещь или её контейнер (сундук дома): в дело не идёт (PLAN 4.332)
  if (isAway(item, item.parent)) return false;
  if (item.type === "alchemical" && item.system.applied) return false;
  if (item.type === "enhancement" && !["rune", "glyph"].includes(item.system.kind)) return false;
  return true;
}

/** Материалы с этим названием: сперва компоненты, надетое и взятое в руки — последним. */
export function itemsNamed(actor, name) {
  const n = norm(name);
  const order = i => (i.type === "component" ? 0 : 1) + (i.system.equipped ? 2 : 0);
  return actor.items.filter(i => isMaterial(i) && norm(i.name) === n).sort((a, b) => order(a) - order(b));
}

export function countNamed(actor, name) {
  return itemsNamed(actor, name).reduce((s, i) => s + (i.system.quantity ?? 1), 0);
}

/** Ингредиенты с нужной субстанцией, дешёвые — первыми. */
export function substanceItems(actor, key) {
  return actor.items.filter(i => i.type === "component" && i.system.substance === key && i.system.quantity > 0 && !isAway(i, actor))
    .sort((a, b) => (a.system.cost - b.system.cost) || compareRu(a.name, b.name));
}

export function substanceCount(actor, key) {
  return substanceItems(actor, key).reduce((s, i) => s + i.system.quantity, 0);
}

export function hasTool(actor, kind) {
  return actor.items.some(i => i.type === "gear" && i.system.tool === kind && (i.system.quantity ?? 1) > 0 && !isAway(i, actor));
}

/**
 * Построить O(I)-индекс инвентаря актёра для массовой проверки рецептов (вместо O(R·C·I) обхода на каждый чертёж):
 *  - byName: Map<norm(name), Item[]> (компоненты первыми, не надетые раньше надетых)
 *  - bySubstance: Map<substanceKey, Item[]> (дешёвые первыми, затем по алфавиту)
 *  - tools: Set<toolKind>
 */
export function buildCraftInventoryIndex(actor) {
  const byName = new Map();
  const bySubstance = new Map();
  const tools = new Set();
  for (const item of actor?.items ?? []) {
    if (isAway(item, actor)) continue;
    if (isMaterial(item)) {
      const key = norm(item.name);
      let list = byName.get(key);
      if (!list) byName.set(key, list = []);
      list.push(item);
    }
    if (item.type === "component" && item.system.substance && item.system.quantity > 0) {
      let list = bySubstance.get(item.system.substance);
      if (!list) bySubstance.set(item.system.substance, list = []);
      list.push(item);
    }
    if (item.type === "gear" && item.system.tool && (item.system.quantity ?? 1) > 0) {
      tools.add(item.system.tool);
    }
  }
  const order = i => (i.type === "component" ? 0 : 1) + (i.system.equipped ? 2 : 0);
  for (const list of byName.values()) {
    if (list.length > 1) list.sort((a, b) => order(a) - order(b));
  }
  for (const list of bySubstance.values()) {
    if (list.length > 1) list.sort((a, b) => (a.system.cost - b.system.cost) || compareRu(a.name, b.name));
  }
  return { byName, bySubstance, tools };
}

/** Списать несколько предметов одним пакетом (updates + deletes). Возвращает снимки израсходованного. */
async function spendBatch(actor, plan) {
  const remaining = new Map();
  const consumed = [];
  for (const { item, take, extra } of plan) {
    const have = remaining.has(item.id) ? remaining.get(item.id) : (item.system.quantity ?? 1);
    const n = Math.min(have, take);
    if (n <= 0) continue;
    remaining.set(item.id, have - n);
    const data = item.toObject();
    delete data._id;
    consumed.push({ data, quantity: n, ...(extra ?? {}) });
  }
  const updates = [], deletes = [];
  for (const [id, left] of remaining) {
    if (!actor.items.has(id)) continue;
    if (left <= 0) deletes.push(id);
    else updates.push({ _id: id, "system.quantity": left });
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  if (deletes.length) await actor.deleteEmbeddedDocuments("Item", deletes);
  return consumed;
}

/** Добавить несколько предметов одним пакетом (объединяя складываемые в инвентаре и между собой). */
export async function giveItems(actor, entries) {
  const updateQty = new Map();
  const createMap = new Map();
  const creates = [];
  for (const { data: raw, quantity = 1 } of entries) {
    if (!(quantity > 0)) continue;
    const data = foundry.utils.deepClone(raw);
    delete data._id;
    if (STACKABLE.includes(data.type)) {
      const isStored = !!data.system?.stored;
      const key = `${data.type}|${norm(data.name)}|${isStored ? 1 : 0}`;
      const same = !isStored && actor.items.find(i => i.type === data.type && norm(i.name) === norm(data.name)
        && !i.system.applied && !i.system.inside && !i.system.stored);
      if (same) {
        updateQty.set(same.id, (updateQty.get(same.id) ?? (same.system.quantity ?? 1)) + quantity);
        continue;
      }
      const pending = createMap.get(key);
      if (pending) {
        pending.system.quantity = (pending.system.quantity ?? 1) + quantity;
        continue;
      }
      data.system ??= {};
      data.system.quantity = quantity;
      if ("inside" in data.system) data.system.inside = "";
      createMap.set(key, data);
      creates.push(data);
      continue;
    }
    if (data.system) data.system.quantity = data.type === "weapon" ? quantity : 1;
    const copies = data.type === "weapon" ? 1 : quantity;
    for (let i = 0; i < copies; i++) creates.push(foundry.utils.deepClone(data));
  }
  if (updateQty.size) {
    const liveUpdates = [...updateQty]
      .filter(([_id]) => actor.items.has(_id))
      .map(([_id, q]) => ({ _id, "system.quantity": q }));
    if (liveUpdates.length) await actor.updateEmbeddedDocuments("Item", liveUpdates);
  }
  if (creates.length) await actor.createEmbeddedDocuments("Item", creates);
}

/** Добавить предмет: складываемое — к одноимённому в инвентаре. */
export async function giveItem(actor, data, quantity = 1) {
  return giveItems(actor, [{ data, quantity }]);
}

/** Данные предмета по названию: компендиумы, затем мир, иначе простой предмет. */
export async function findItemData(name, type = null) {
  const n = norm(name);
  const match = e => norm(e.name) === n && (!type || e.type === type);
  for (const pack of game.packs.filter(p => p.documentName === "Item")) {
    const index = await pack.getIndex({ fields: ["type"] });
    const entry = index.find(match);
    if (entry) return (await pack.getDocument(entry._id)).toObject();
  }
  const world = game.items.find(match);
  if (world) return world.toObject();
  const fallbackType = type && type !== "recipe" ? type : "gear";
  return { name, type: fallbackType, system: {} };
}

/** Изделия чертежей, названные в книге иначе, чем предмет в компендиуме. */
const RESULT_ALIASES = { "дополнительный слот улучшения": "Слот улучшения" };

/**
 * Изделие рецепта: точное имя (сначала нужного типа); иначе — варианты «Имя (Рука)» / «Имя (Нога)» с выбором
 * (чертежи протезов называют протез целиком, а в компендиуме он двумя предметами); иначе — простой предмет.
 */
async function resultData(result, { skipDialog = false } = {}) {
  const name = RESULT_ALIASES[norm(result.name)] ?? result.name;
  for (const type of [result.type, null]) {
    const data = await findItemData(name, type);
    if (data._id) return data;
  }
  const n = norm(name);
  const variants = [];
  for (const pack of game.packs.filter(p => p.documentName === "Item")) {
    const index = await pack.getIndex({ fields: ["type"] });
    for (const e of index) if (PHYSICAL_TYPES.includes(e.type) && norm(e.name).startsWith(`${n} (`)) variants.push({ pack, e });
  }
  if (!variants.length) return findItemData(name, result.type);
  let pick = variants[0];
  if (variants.length > 1 && !skipDialog) {
    const i = await DialogV2.wait({
      window: { title: `Изготовление: ${result.name}` }, classes: ["vedmak", "vedmak-dialog"],
      content: `<p>Какой именно предмет изготовлен?</p>`,
      buttons: variants.map((v, k) => ({ action: `v${k}`, label: v.e.name, default: k === 0, callback: () => k })),
      rejectClose: false
    });
    if (Number.isInteger(i)) pick = variants[i];
  }
  return (await pick.pack.getDocument(pick.e._id)).toObject();
}

/** Чертёж для предмета: сначала у персонажа, потом в компендиумах (с откатом на имя без суффикса ремесла в скобках). */
export async function findRecipeFor(actor, itemName) {
  const n = norm(itemName);
  const bare = n.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const names = bare && bare !== n ? [n, bare] : [n];
  for (const target of names) {
    const own = actor.items.find(i => i.type === "recipe" && norm(i.system.result.name) === target);
    if (own) return own;
  }
  const packs = game.packs.filter(p => p.documentName === "Item");
  const indices = await Promise.all(packs.map(p => p.getIndex({ fields: ["type", "system.result.name"] })));
  for (const target of names) {
    for (let i = 0; i < packs.length; i++) {
      const entry = indices[i].find(e => e.type === "recipe" && norm(e.system?.result?.name) === target);
      if (entry) return packs[i].getDocument(entry._id);
    }
    const world = game.items.find(i => i.type === "recipe" && norm(i.system.result.name) === target);
    if (world) return world;
  }
  return null;
}

/* ------------------------------ Требования ------------------------------ */

/**
 * Итоговый список компонентов рецепта с учётом опционального правила «Алкагестизм» (Расширенная алхимия):
 *  • ведьмачьи эликсиры (category === "elixirs") требуют +1 Крепкий алкоголь (или Алкагест), если алкоголь ещё не указан;
 *  • ведьмачьи отвары (category === "decoctions") требуют Алкагест вместо Крепкого алкоголя.
 */
export function effectiveComponents(recipe) {
  const r = recipe.system;
  const list = r.components.map(c => ({ name: c.name, quantity: c.quantity, alts: [] }));
  if (!peOpt("alcohestism") || !r.isFormula) return list;
  if (r.category === "elixirs") {
    const hasAlcohol = list.some(c => ["крепкий алкоголь", "алкагест", "белая чайка"].includes(normKey(c.name)))
      || normKey(r.result?.name) === "черная чайка";
    if (!hasAlcohol) list.push({ name: "Крепкий алкоголь", quantity: 1, alts: ["Алкагест"] });
  } else if (r.category === "decoctions") {
    let replaced = false;
    for (const c of list) {
      if (norm(c.name) === "крепкий алкоголь") { c.name = "Алкагест"; replaced = true; }
    }
    if (!replaced && !list.some(c => norm(c.name) === "алкагест")) {
      list.push({ name: "Алкагест", quantity: 1, alts: [] });
    }
  }
  return list;
}

/**
 * Что есть и чего не хватает для рецепта.
 * @param {object} [optsOrIndex] — `{ perComponent, invIndex }` или готовый `invIndex` из `buildCraftInventoryIndex(actor)`
 */
export function requirements(actor, recipe, optsOrIndex = {}) {
  const { perComponent = null, invIndex = null } = optsOrIndex?.byName ? { invIndex: optsOrIndex } : (optsOrIndex ?? {});
  const r = recipe.system;
  const compList = perComponent ? r.components.map(c => ({ name: c.name, quantity: c.quantity, alts: [] })) : effectiveComponents(recipe);
  // Резервируем именованные компоненты ДО подсчёта субстанций, чтобы компонент с субстанцией
  // (например, «Собачье сало» — fulgur) не учитывался дважды.
  const avail = new Map();
  const leftOf = item => (avail.has(item.id) ? avail.get(item.id) : (item.system.quantity ?? 1));
  const reserve = (item, want) => {
    const left = leftOf(item);
    const take = Math.min(left, want);
    if (take > 0) avail.set(item.id, left - take);
    return take;
  };
  const namedLookup = invIndex
    ? name => invIndex.byName.get(norm(name)) ?? []
    : name => itemsNamed(actor, name);
  const subLookup = invIndex
    ? key => invIndex.bySubstance.get(key) ?? []
    : key => substanceItems(actor, key);
  const toolCheck = invIndex
    ? kind => invIndex.tools.has(kind)
    : kind => hasTool(actor, kind);

  const components = compList.map(c => {
    const need = perComponent ?? c.quantity;
    const seen = new Set();
    const candidates = [];
    for (const candidateName of [c.name, ...(c.alts ?? [])]) {
      for (const item of namedLookup(candidateName)) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        candidates.push(item);
      }
    }
    const have = candidates.reduce((sum, item) => sum + leftOf(item), 0);
    let toReserve = need;
    for (const item of candidates) {
      if (toReserve <= 0) break;
      toReserve -= reserve(item, toReserve);
    }
    const label = c.alts?.length ? `${c.name} (или ${c.alts.join(" / ")})` : c.name;
    return { name: label, baseName: c.name, need, have, ok: have >= need };
  });
  const substances = perComponent ? [] : r.substanceList.map(([key, need]) => {
    const items = subLookup(key);
    const have = items.reduce((sum, item) => sum + leftOf(item), 0);
    let toReserve = need;
    for (const item of items) {
      if (toReserve <= 0) break;
      toReserve -= reserve(item, toReserve);
    }
    return { key, label: SUBSTANCES[key].label, color: SUBSTANCES[key].color, symbol: SUBSTANCES[key].symbol, need, have, ok: have >= need };
  });
  const toolKind = r.isFormula ? "alchemist" : "craftsman";
  const tools = [{ label: r.isFormula ? "Инструменты алхимика" : "Инструменты ремесленника", ok: toolCheck(toolKind) }];
  if (r.needsForge) tools.push({ label: "Кузница (походная или в поселении)", ok: toolCheck("forge"), forge: true });
  const materialsOk = components.every(c => c.ok) && substances.every(s => s.ok);
  return { components, substances, tools, materialsOk, toolsOk: tools.every(t => t.ok) };
}

/* ------------------------- Способности ремесла ------------------------- */

/** Уровень способности древа профессии по названию (0 — нет такой). */
export function abilityLevel(actor, name) {
  let best = 0;
  for (const b of actor.system.profession?.system?.branches ?? []) {
    for (const a of b.abilities ?? []) if (norm(a.name) === norm(name)) best = Math.max(best, Number(a.value) || 0);
  }
  return best;
}

/** Что усиливает «Дистилляция» (на выбор мага). */
export const DISTILL_TARGETS = { duration: "длительность", damage: "урон", dc: "СЛ сопротивления" };

/**
 * Способности, которые меняют изготовление, — у кого они есть и к чему применимы:
 * «Подмастерье» (Ремесленник) — оружие и броня; «Двойная порция» (Ремесленник, Алхимик) и «Дистилляция» (Маг) —
 * алхимия; «Адаптация» (Ремесленник) — ведьмачьи эликсиры.
 */
async function craftAbilities(actor, recipe) {
  const r = recipe.system;
  const type = r.result.type;
  const alchemy = r.isFormula || type === "alchemical";
  const out = {};
  const journeyman = abilityLevel(actor, "Подмастерье");
  if (journeyman && ["weapon", "armor"].includes(type)) out.journeyman = { level: journeyman, dc: r.dc, armor: type === "armor" };
  if (!alchemy) return out;
  const double = abilityLevel(actor, "Двойная порция");
  if (double) out.double = { level: double, dc: r.dc };
  const adaptation = abilityLevel(actor, "Адаптация");
  if (adaptation && (await findItemData(r.result.name, type)).system?.kind === "elixir") out.adaptation = { level: adaptation, dc: 3 + r.dc };
  const distill = abilityLevel(actor, "Дистилляция");
  if (distill) out.distill = { level: distill, dc: r.dc };
  return out;
}

/** Проверка способности: Рем + уровень (+ модификаторы статусов), без Удачи («Подмастерье» её запрещает, у прочих она не нужна). */
function abilityCheck(actor, label, level, dc) {
  const parts = [
    { label: STATS.cra.label, value: actor.system.stats.cra.effective, always: true },
    { label, value: level, always: true },
    ...statusRollMods(actor, "skill")
  ];
  return performCheck({ actor, title: label, parts, dc, toChat: false });
}

/**
 * Применить способности к готовому изделию (данные предмета до выдачи). Изменённое изделие получает приписку
 * в названии, чтобы не сложиться в одну стопку с обычным.
 * @returns {Promise<{data: object, quantity: number, lines: string[], rolls: Roll[]}>}
 */
async function applyCraftAbilities(actor, recipe, data, quantity, abilities, cfg) {
  const lines = [], rolls = [], tags = [];
  const r = recipe.system;
  const s = data.system ?? (data.system = {});
  if (cfg.abilities.journeyman && abilities.journeyman) {
    const a = abilities.journeyman;
    const c = await abilityCheck(actor, "Подмастерье", a.level, a.dc);
    rolls.push(...(c.rolls ?? []));
    const bonus = c.success ? Math.min(5, Math.floor((c.total - a.dc) / 2)) : 0;
    if (bonus > 0 && a.armor) {
      const spLocs = Object.values(s.sp ?? {}).filter(loc => (loc?.max ?? 0) > 0);
      const isShield = !!s.isShield || (!spLocs.length && (s.reliability?.max ?? 0) > 0);
      if (isShield && s.reliability) {
        s.reliability.max = (Number(s.reliability.max) || 0) + bonus;
        s.reliability.value = (Number(s.reliability.value) || 0) + bonus;
        for (const loc of spLocs) { loc.max += bonus; loc.value += bonus; }
        tags.push(`Подмастерье +${bonus}`);
        lines.push(`Подмастерье ${c.total} против ${a.dc}: Надёжность щита +${bonus}${spLocs.length ? ` и ПБ +${bonus}` : ""}.`);
      } else {
        for (const loc of spLocs) { loc.max += bonus; loc.value += bonus; }
        tags.push(`Подмастерье +${bonus}`);
        lines.push(`Подмастерье ${c.total} против ${a.dc}: ПБ +${bonus} по всем частям брони.`);
      }
    } else if (bonus > 0) {
      // «2d6+2» и +5 → «2d6+7»: прибавка складывается с числом в конце формулы
      const m = String(s.damage || "0").match(/^(.*?)([+-]\s*\d+)\s*$/);
      s.damage = m ? `${m[1]}${(n => (n < 0 ? `${n}` : `+${n}`))(Number(m[2].replace(/\s/g, "")) + bonus)}` : `${s.damage || "0"}+${bonus}`;
      tags.push(`Подмастерье +${bonus}`);
      lines.push(`Подмастерье ${c.total} против ${a.dc}: урон +${bonus}.`);
    } else lines.push(`Подмастерье ${c.total} против ${a.dc}: ${c.success ? "сверх СЛ меньше 2 — без прибавки" : "провал, изделие обычное"}.`);
  }
  if (cfg.abilities.double && abilities.double) {
    const a = abilities.double;
    const c = await abilityCheck(actor, "Двойная порция", a.level, a.dc);
    rolls.push(...(c.rolls ?? []));
    if (c.success) quantity *= 2;
    lines.push(`Двойная порция ${c.total} против ${a.dc}: ${c.success ? `две порции, всего ${quantity}` : "провал, одна порция"}.`);
  }
  if (cfg.abilities.adaptation && abilities.adaptation) {
    const a = abilities.adaptation;
    const c = await abilityCheck(actor, "Адаптация", a.level, a.dc);
    rolls.push(...(c.rolls ?? []));
    if (c.success) {
      // −1 за каждый пункт сверх СЛ изготовления (стр. корника, «Адаптация»), не ниже 12
      const dc = Math.max(12, CRAFTING.toxicitySaveDc - Math.max(0, c.total - r.dc));
      s.poisonDc = dc;
      tags.push(`адаптирован, СЛ ${dc}`);
      lines.push(`Адаптация ${c.total} против ${a.dc}: не-мутант выпивает со Стойкостью СЛ ${dc} вместо ${CRAFTING.toxicitySaveDc}.`);
    } else lines.push(`Адаптация ${c.total} против ${a.dc}: провал, ядовитость эликсира прежняя.`);
  }
  if (cfg.abilities.distill && abilities.distill) {
    // Дистилляция заменила Алхимию в самой проверке: здесь — только усиление изделия
    const target = cfg.distillTarget in DISTILL_TARGETS ? cfg.distillTarget : "duration";
    if (target === "duration") {
      const hadNumeric = !!(s.durationRounds || s.durationMinutes);
      if (s.durationRounds) s.durationRounds = Math.floor(s.durationRounds * 1.5);
      if (s.durationMinutes) s.durationMinutes = Math.floor(s.durationMinutes * 1.5);
      if (s.duration) s.duration = `${s.duration} ×1,5`;
      data.flags ??= {};
      data.flags.vedmak ??= {};
      data.flags.vedmak.distillMult = 1.5;
      if (hadNumeric) data.flags.vedmak.distillScaledFields = true;
    } else if (target === "damage" && s.use?.damage) {
      s.use.damage = `floor((${s.use.damage}) * 1.5)`;
    }
    const note = `Дистилляция: ${DISTILL_TARGETS[target]} ×1,5 (округление вниз)${target === "dc" ? " — учитывает ведущий" : ""}.`;
    s.effect = [s.effect, note].filter(Boolean).join(" ");
    tags.push("дистиллят");
    lines.push(note);
  }
  if (tags.length) data.name = `${data.name} (${tags.join(", ")})`;
  return { data, quantity, lines, rolls };
}

/* ----------------------------- Изготовление ----------------------------- */

/**
 * Окно изготовления и проверка.
 * @param {Actor} actor
 * @param {Item} recipe — чертёж или формула (у персонажа)
 */
export async function craft(actor, recipe, { skipDialog = false } = {}) {
  // Процедурные чертежи «Слот зачарования / Дополнительный слот улучшения» (PLAN 4.362):
  // открывают интерактивный мастер выбора целевого оружия/брони и реально добавляют +1 слот.
  if (/(?:слот\s+зачарования|дополнительный\s+слот\s+улучшения)/i.test(`${recipe?.name ?? ""} ${recipe?.system?.result?.name ?? ""}`)) {
    const { runSlotProcedure } = await import("./tome-procedures.mjs");
    return runSlotProcedure(actor, recipe, { skipDialog });
  }
  const r = recipe.system;
  const skillKey = r.skill === "alchemy" || r.isFormula ? "alchemy" : "crafting";
  const req = requirements(actor, recipe);
  const crowns = actor.system.money?.crowns ?? 0;

  const abilities = await craftAbilities(actor, recipe);
  let cfg = { blueprint: true, surcharge: false, toolsOverride: false, mod: 0, luck: 0, abilities: {}, distillTarget: "duration",
    messageMode: game.settings.get("core", "messageMode") };
  if (!skipDialog) {
    const stat = actor.system.stats.cra;
    const skill = actor.system.skills[skillKey];
    // Способности — переключателями; «Дистилляция» меняет навык проверки, поэтому её разница идёт правкой (data-mod)
    const abilityPlates = [];
    if (abilities.journeyman) abilityPlates.push({ key: "journeyman", label: "Подмастерье", value: `СЛ ${abilities.journeyman.dc}`,
      text: `Рем + ${abilities.journeyman.level}: +1 к ${abilities.journeyman.armor ? "ПБ (или Надёжности щита)" : "урону"} за каждые 2 сверх СЛ, до +5; без Удачи` });
    if (abilities.double) abilityPlates.push({ key: "double", label: "Двойная порция", value: `СЛ ${abilities.double.dc}`,
      text: `Рем + ${abilities.double.level}: при успехе две порции из ингредиентов на одну` });
    if (abilities.adaptation) abilityPlates.push({ key: "adaptation", label: "Адаптация", value: `СЛ ${abilities.adaptation.dc}`,
      text: `Рем + ${abilities.adaptation.level}: СЛ отравления не-мутанта −1 за каждый пункт сверх СЛ изготовления, не ниже 12` });
    if (abilities.distill) abilityPlates.push({ key: "distill", label: "Дистилляция", value: `${abilities.distill.level}`,
      mod: abilities.distill.level - skill.total, targets: DISTILL_TARGETS,
      text: `вместо Алхимии в проверке (${skill.total} → ${abilities.distill.level}); при успехе ×1,5 к выбранному` });
    // Чертёж перед глазами в основу не входит: он висит на плашке как правка (+2)
    const base = Math.max(0, stat.effective + skill.total + (skill.penalty || 0));
    const content = await renderTemplate("systems/vedmak/templates/dialog/craft.hbs", {
      recipe, r, req, skill: SKILLS[skillKey].label, crowns, canSurcharge: r.surcharge > 0 && crowns >= r.surcharge, abilities: abilityPlates,
      bonus: CRAFTING.blueprintBonus,
      categoryLabel: RECIPE_CATEGORIES[r.category] ?? "", memorizedNote: r.memorized,
      head: {
        title: `${r.result.name}${r.result.quantity > 1 ? ` ×${r.result.quantity}` : ""}`, img: recipe.img, base,
        baseHint: `Рем + ${SKILLS[skillKey].label}`,
        subtitle: [RECIPE_CATEGORIES[r.category] ?? "", r.time ? `время: ${r.time}` : "", recipe.name].filter(Boolean).join(" · ")
      },
      total: { base, hint: `Нужно больше ${r.dc}` },
      ...commonFields({ luckMax: actor.system.luck?.value ?? 0 })
    });
    cfg = await DialogV2.wait({
      window: { title: `Изготовление: ${r.result.name}`, icon: r.isFormula ? "fa-solid fa-flask" : "fa-solid fa-hammer" },
      classes: ["vedmak", "vedmak-dialog", "check-dialog", "craft-window"], position: { width: 520 }, content,
      render: (event, dialog) => bindDialog(dialog),
      buttons: [{
        action: "craft", label: "Изготовить", default: true,
        callback: (event, button) => {
          const f = button.form.elements;
          return {
            ...readCommon(f, actor.system.luck?.value ?? 0),
            blueprint: f.blueprint.checked, surcharge: !!f.surcharge?.checked, toolsOverride: !!f.toolsOverride?.checked,
            abilities: Object.fromEntries(["journeyman", "double", "adaptation", "distill"].map(k => [k, !!f[`ab.${k}`]?.checked])),
            distillTarget: f.distillTarget?.value ?? "duration",
            messageMode: game.settings.get("core", "messageMode")
          };
        }
      }, { action: "cancel", label: "Отмена" }],
      rejectClose: false
    });
    if (!cfg || cfg === "cancel") return null;
  }

  // Пересчитываем требования после закрытия окна: материалы или инструменты могли потратить в другом окне
  const reqNow = requirements(actor, recipe);
  if (!reqNow.toolsOk && !cfg.toolsOverride) {
    return ui.notifications.warn(`Нет инструментов: ${reqNow.tools.filter(t => !t.ok).map(t => t.label).join(", ")}.`);
  }
  if (!reqNow.materialsOk && !cfg.surcharge) {
    return ui.notifications.warn("Не хватает материалов. Можно доплатить в поселении, если есть кроны.");
  }

  // Материалы: доплата или расход из инвентаря одним пакетом (расходуются и при провале)
  let consumed = [];
  if (cfg.surcharge) {
    // Кошелёк перечитывается сейчас: пока окно было открыто, кроны могли потратить или получить,
    // и запись прежнего числа затёрла бы эти изменения
    const now = actor.system.money?.crowns ?? 0;
    if (now < r.surcharge) return ui.notifications.warn(`Не хватает крон на доплату: нужно ${r.surcharge}, есть ${now}.`);
    await actor.update({ "system.money.crowns": now - r.surcharge });
  } else {
    const plan = [];
    const avail = new Map();
    const takeFrom = (item, want, extra = null) => {
      const left = avail.has(item.id) ? avail.get(item.id) : (item.system.quantity ?? 1);
      const n = Math.min(left, want);
      if (n <= 0) return 0;
      avail.set(item.id, left - n);
      plan.push({ item, take: n, extra });
      return n;
    };
    for (const c of effectiveComponents(recipe)) {
      let left = c.quantity;
      for (const candidateName of [c.name, ...(c.alts ?? [])]) {
        for (const item of itemsNamed(actor, candidateName)) {
          if (left <= 0) break;
          left -= takeFrom(item, left);
        }
        if (left <= 0) break;
      }
    }
    for (const [key, need] of r.substanceList) {
      let left = need;
      for (const item of substanceItems(actor, key)) {
        if (left <= 0) break;
        left -= takeFrom(item, left, { substance: key });
      }
    }
    consumed = await spendBatch(actor, plan);
  }

  const stat = actor.system.stats.cra;
  const skill = actor.system.skills[skillKey];
  // «Дистилляция» (Маг): проверка Дистилляции вместо Алхимии
  const distill = cfg.abilities.distill && abilities.distill;
  const extra = [];
  if (cfg.blueprint) extra.push({ label: r.isFormula ? "Формула перед глазами" : "Чертёж перед глазами", value: CRAFTING.blueprintBonus });
  if (cfg.mod) extra.push({ label: "Модификатор", value: cfg.mod });
  const parts = distill
    ? [
        { label: STATS.cra.label, value: stat.effective, always: true },
        { label: "Дистилляция", value: abilities.distill.level, always: true },
        ...(skill.penalty ? [{ label: "Ранения и СД", value: skill.penalty }] : []),
        ...statusRollMods(actor, "skill", { skill: skillKey }),
        ...extra
      ]
    : buildSkillParts(actor, skillKey, { extra });
  const roll = await performCheck({ actor, title: `Изготовление: ${r.result.name}`, parts, dc: r.dc, luck: cfg.luck, toChat: false });

  let created = null;
  let abilityLines = [], abilityRolls = [];
  if (roll.success) {
    const base = await resultData(r.result, { skipDialog });
    const done = await applyCraftAbilities(actor, recipe, base, r.result.quantity, abilities, cfg);
    abilityLines = done.lines;
    abilityRolls = done.rolls;
    await giveItem(actor, done.data, done.quantity);
    created = `${done.data.name}${done.quantity > 1 ? ` ×${done.quantity}` : ""}`;
    playSound(r.isFormula || skillKey === "alchemy" ? "craft-alch" : "craft-forge");
  }

  const flags = {
    craft: {
      actorUuid: actor.uuid, recipeName: recipe.name, resultName: r.result.name, dc: r.dc, skill: skillKey,
      formula: r.isFormula, blueprint: cfg.blueprint, consumed: roll.success ? [] : consumed, recycled: false
    }
  };
  return postCard({
    template: "systems/vedmak/templates/chat/craft.hbs",
    data: {
      ...roll, recipeName: recipe.name, resultName: r.result.name, time: r.time, created, surcharge: cfg.surcharge ? r.surcharge : 0,
      consumedList: consumed.map(c => `${c.data.name} ×${c.quantity}`).join(", "),
      canRecycle: !roll.success && consumed.length > 0, actorUuid: actor.uuid, abilityLines
    },
    actor, flags, rolls: [...(roll.rolls ?? []), ...abilityRolls], messageMode: cfg.messageMode
  });
}

/* ------------------------------ Переработка ------------------------------ */

/** Карточки, которые перерабатываются прямо сейчас: двойной щелчок не должен вернуть материалы дважды. */
const recycling = new Set();

registerGMHandler("craftRecycled", async ({ messageId, recycled }, userId) => {
  const message = game.messages.get(messageId);
  const c = message?.flags?.vedmak?.craft;
  if (!c) return;
  const actor = resolveActor(c.actorUuid);
  if (!userOwnsAny(userId, actor)) return;
  await message.setFlag("vedmak", "craft.recycled", !!recycled);
});

async function markRecycled(message, recycled) {
  if (message.isOwner) await message.setFlag("vedmak", "craft.recycled", !!recycled);
  else await asGM("craftRecycled", { messageId: message.id, recycled: !!recycled });
}

registerChatAction("recycle", async message => {
  const c = message.flags.vedmak?.craft;
  if (!c || c.recycled || recycling.has(message.id)) return ui.notifications.info("Переработка уже была.");
  const actor = resolveActor(c.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Переработать может владелец персонажа или ведущий.");
  if (!message.isOwner && !game.users.activeGM) return ui.notifications.warn("Чтобы отметить чужую карточку переработанной, нужен ведущий в игре.");
  recycling.add(message.id);
  try {
    // Метка ставится до броска: пока бросок и выдача идут, второй щелчок уже видит «переработано»
    await markRecycled(message, true);
    const done = await recycle(c, actor);
    // Окно броска закрыли — переработка не состоялась, кнопка снова доступна
    if (done === null) await markRecycled(message, false);
    return done;
  } finally {
    recycling.delete(message.id);
  }
});

/** Переработка после провала: та же СЛ, возвращается половина материалов (формула — одна субстанция). */
async function recycle(c, actor) {
  const extra = c.blueprint
    ? [{ label: c.formula ? "Формула перед глазами" : "Чертёж перед глазами", value: CRAFTING.blueprintBonus }]
    : [];
  const parts = buildSkillParts(actor, c.skill, { extra });
  const roll = await dialogCheck({ actor, title: `Переработка: ${c.resultName}`, parts, dc: c.dc, toChat: false });
  if (!roll) return null;
  const returned = [];
  if (roll.success) {
    if (c.formula) {
      // Возвращается одна из потраченных субстанций в чистом виде
      const sub = c.consumed.find(x => x.substance) ?? c.consumed[0];
      if (sub) { await giveItem(actor, sub.data, 1); returned.push(`${sub.data.name} ×1`); }
    } else {
      const batch = c.consumed.map(x => {
        const n = Math.ceil(x.quantity / 2);
        returned.push(`${x.data.name} ×${n}`);
        return { data: x.data, quantity: n };
      });
      await giveItems(actor, batch);
    }
  }
  return postCard({
    template: "systems/vedmak/templates/chat/craft.hbs",
    data: { ...roll, recycle: true, recipeName: c.recipeName, resultName: c.resultName, returned: returned.join(", ") },
    actor, rolls: roll.rolls
  });
}

/* ----------------------------- Собирательство ---------------------------- */

/** Собрать компонент в подходящей местности: Выживание в дикой природе против СЛ собирания (стр. 128). */
export async function forage(actor, item) {
  const f = item.system.forage;
  if (!f.dc && !f.quantity) return ui.notifications.info(`«${item.name}» нельзя собрать — только купить, изготовить или добыть с чудовища.`);
  const result = await actor.rollSkill("wilderness", { dc: f.dc || null, subtitle: `Собирательство: ${item.name} (${f.where})` });
  // Окно проверки закрыли — не собрано (без СЛ иначе компоненты появлялись бы и при отмене)
  if (!result) return null;
  if (!result.success && f.dc) return result;
  let amount = 0;
  const q = String(f.quantity || "1").replace(/\s/g, "");
  if (/^\d+$/.test(q)) amount = Number(q);
  else if (/^\d*d\d+(\/\d+)?$/.test(q)) {
    const [dice, div] = q.split("/");
    const r = await new Roll(dice).evaluate();
    amount = Math.max(1, Math.floor(r.total / (Number(div) || 1)));
    await r.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `${item.name}: найдено ${amount}` });
  } else {
    amount = 1;
  }
  await item.update({ "system.quantity": item.system.quantity + amount });
  ui.notifications.info(`${actor.name}: +${amount} «${item.name}».`);
  return result;
}

/* ------------------------------- Починка ------------------------------- */

/** Сколько рун, глифов и усилений на предмете. */
function enhancementCount(item) {
  if (item.type === "weapon") return item.system.runes.length;
  if (item.type === "armor") return item.system.enhancements.length;
  return 0;
}

/**
 * Починка сломанного оружия или брони (стр. 140): СЛ чертежа − 5, +2 за каждую руну/глиф/усиление;
 * по 1 единице каждого компонента чертежа; при провале компоненты пропадают, возможна переработка.
 */
export async function repair(actor, item) {
  if (isProstheticItem(item)) return repairProsthesis(actor, item);
  const recipe = await findRecipeFor(actor, item.name);
  if (!recipe) return ui.notifications.warn(`Нет чертежа для «${item.name}» — без него не понять, как чинить.`);
  const dc = Math.max(0, recipe.system.dc - CRAFTING.repairDcMinus + CRAFTING.repairPerEnhancement * enhancementCount(item));
  const req = requirements(actor, recipe, { perComponent: 1 });
  const lines = req.components.map(c => `<li class="${c.ok ? "ok" : "no"}">${esc(c.name)}: ${c.have}/${c.need}</li>`).join("");
  const tools = req.tools.map(t => `<li class="${t.ok ? "ok" : "no"}">${esc(t.label)}</li>`).join("");
  // Что тратится и откуда Сложность — в том же окне, что правка и Удача (одно окно вместо двух)
  const intro = `<div class="craft-dialog"><p>Изготовление, СЛ <b>${dc}</b> (чертёж ${recipe.system.dc} − 5${enhancementCount(item) ? ` + 2 × ${enhancementCount(item)}` : ""}).</p>
      <p>Нужно по 1 единице компонентов:</p><ul class="req">${lines}</ul><ul class="req">${tools}</ul>
      ${req.materialsOk && req.toolsOk ? "" : `<p class="warn">Чего-то не хватает — ведущий может разрешить починку.</p>`}</div>`;
  const parts = buildSkillParts(actor, "crafting");
  // Окно правок — до расхода компонентов: отмена ничего не тратит
  const choice = await askCheck({ actor, title: `Починка: ${item.name}`, parts, dc, intro });
  if (!choice) return null;
  const plan = [];
  for (const c of recipe.system.components) {
    const it = itemsNamed(actor, c.name)[0];
    if (it) plan.push({ item: it, take: 1 });
  }
  const consumed = await spendBatch(actor, plan);
  const roll = await checkWithChoice({ actor, title: `Починка: ${item.name}`, parts, dc, toChat: false }, choice);
  if (roll.success) {
    if (item.type === "weapon" || item.system.isShield) {
      // Восстанавливаем исходный максимум (_source.max): производная надёжность (witcherSetGear / моды арбалета)
      // считается как derivedMax - (src.max - src.value), поэтому _source.value = _source.max даёт ровно 100% derived max.
      const srcMax = Number(item._source?.system?.reliability?.max ?? item.system.reliability?.max ?? 0);
      await item.update({ "system.reliability.value": srcMax });
    } else {
      const sp = foundry.utils.deepClone(item._source?.system?.sp ?? item.system.toObject().sp);
      for (const loc of Object.values(sp)) loc.value = loc.max;
      await item.update({ "system.sp": sp });
    }
    playSound("craft-forge");
  }
  return postCard({
    template: "systems/vedmak/templates/chat/craft.hbs",
    data: { ...roll, repair: true, resultName: item.name, created: roll.success ? item.name : null,
      consumedList: consumed.map(c => `${c.data.name} ×${c.quantity}`).join(", "), canRecycle: !roll.success && consumed.length > 0 },
    actor, rolls: roll.rolls,
    flags: { craft: { actorUuid: actor.uuid, recipeName: recipe.name, resultName: item.name, dc, skill: "crafting", formula: false,
      blueprint: false, consumed: roll.success ? [] : consumed, recycled: false } }
  });
}

/**
 * Починка протеза: Надёжность покрытия до максимума проверкой Ремесла. СЛ — чертёж протеза − 5, если он есть;
 * иначе 18 — «особые протезы чинит любой Ремесленник (СЛ 18)» («Лавка Клауса и Нострадамуса»); в окне её можно поменять.
 */
async function repairProsthesis(actor, item) {
  const rel = prostheticStats(actor, item).reliability;
  if (!rel) return ui.notifications.warn(`У «${item.name}» нет Надёжности — чинить нечего (её даёт протезное покрытие).`);
  if (rel.value >= rel.max) return ui.notifications.info(`«${item.name}» цел: Надёжность ${rel.value}/${rel.max}.`);
  const recipe = await findRecipeFor(actor, item.name);
  const suggested = recipe ? Math.max(0, recipe.system.dc - CRAFTING.repairDcMinus) : 18;
  // Сложность — поле в том же окне, что правка и Удача (назначает ведущий, если чертежа нет)
  const intro = `<div class="craft-dialog"><p>Надёжность ${rel.value}/${rel.max}. Ремесло + Изготовление против СЛ;
      успех — Надёжность до ${rel.max}.</p>
      <p class="hint">${recipe ? `Чертёж «${esc(recipe.name)}»: СЛ ${recipe.system.dc} − 5.` : "Особые протезы чинит любой Ремесленник, СЛ 18; модификации — только Нострадамус и Клаус."}</p></div>`;
  const parts = buildSkillParts(actor, "crafting");
  const roll = await dialogCheck({ actor, title: `Починка: ${item.name}`, subtitle: `Надёжность ${rel.value}/${rel.max}`, parts,
    dc: suggested, intro, editDc: true });
  if (!roll) return null;
  if (roll.success) {
    await item.setFlag("vedmak", "reliability", rel.max);
    playSound("craft-forge");
    ui.notifications.info(`«${item.name}» починен: Надёжность ${rel.max}/${rel.max}.`);
  }
  return roll;
}

/* ------------------------------- Разборка ------------------------------- */

/** Разобрать оружие или броню: половина компонентов чертежа, минимум по 1 (стр. 140). */
export async function disassemble(actor, item) {
  const recipe = await findRecipeFor(actor, item.name);
  if (!recipe) return ui.notifications.warn(`Нет чертежа для «${item.name}» — неизвестно, из чего он сделан.`);
  const parts = recipe.system.components.map(c => ({ name: c.name, n: Math.max(1, Math.floor(c.quantity / 2)) }));
  const ok = await DialogV2.confirm({
    window: { title: `Разборка: ${item.name}` },
    content: `<p>Разобрать «${foundry.utils.escapeHTML(item.name)}»? Получите: ${parts.map(p => `${foundry.utils.escapeHTML(p.name)} ×${p.n}`).join(", ")}.</p>`
  });
  if (!ok) return null;
  const datas = await Promise.all(parts.map(p => findItemData(p.name, "component")));
  await giveItems(actor, parts.map((p, i) => ({ data: datas[i], quantity: p.n })));
  if ((item.system.quantity ?? 1) > 1) await item.update({ "system.quantity": item.system.quantity - 1 });
  else await item.delete();
  playSound("craft-forge");
  return postCard({
    template: "systems/vedmak/templates/chat/craft.hbs",
    data: { disassembled: true, resultName: item.name, returned: parts.map(p => `${p.name} ×${p.n}`).join(", ") },
    actor
  });
}

/* ----------------------------- Запоминание ----------------------------- */

/** Запомнить или забыть рецепт; запомнить можно столько, сколько Инт (стр. 127). */
export async function toggleMemorized(actor, recipe) {
  const next = !recipe.system.memorized;
  await recipe.update({ "system.memorized": next });
  if (next) {
    const count = actor.items.filter(i => i.type === "recipe" && i.system.memorized).length;
    const limit = actor.system.stats.int.total;
    if (count > limit) ui.notifications.warn(`Запомнено ${count} рецептов при Инт ${limit}: сверх лимита помогают «Большой каталог» и «Список лекарств» ремесленника.`);
  }
}
