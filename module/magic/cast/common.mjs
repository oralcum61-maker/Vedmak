// Общие помощники сотворения магии: Энергия, ингредиенты ритуалов, вампирская магия,
// формулы урона/шансов, кнопки защиты, эффекты со сроком, регенерация и порчи (стр. 99–123).
// Нулевой слой пакета magic/cast/ — без импортов из соседних файлов.

import { inCombat, roundsAsTime, normName } from "../../util.mjs";
import { statusRollMods } from "../../combat/statuses.mjs";
import { combatantFor } from "../../combat/common.mjs";
import { buffDuration } from "../buffs.mjs";
import { aggregateDiseaseFlags } from "../../config/diseases-flags.mjs";
import { actorRuneword } from "../../crafting/glyphs.mjs";

/** Сколько Энергии уже израсходовано в текущем раунде боя. */
export function vigorUsed(actor) {
  const combatant = combatantFor(actor);
  if (!combatant) return { combatant: null, used: 0 };
  const flag = combatant.getFlag("vedmak", "vigor") ?? {};
  return { combatant, used: flag.round === game.combat.round ? flag.used ?? 0 : 0 };
}

export async function addVigorUsed(actor, amount) {
  const { combatant, used } = vigorUsed(actor);
  if (combatant && amount) await combatant.setFlag("vedmak", "vigor", { round: game.combat.round, used: used + amount });
}

/**
 * Потолок переменной стоимости: свой у заклинания, иначе 7 — но не ниже базовой Вын: у ступенчатых заклинаний
 * («потратив 14 Вын, вы можете…») базовая стоимость — старшая ступень, и до неё должно хватать выбора.
 */
export function variableMax(s) {
  return s.maxCost || Math.max(7, s.staCost || 0);
}

/* ----------------------- Ингредиенты ритуалов (стр. 117) ----------------------- */

const RITUAL_ITEM_TYPES = new Set(["component", "gear", "alchemical", "enhancement", "weapon", "armor"]);
const RITUAL_NORM = s => normName(String(s ?? "").replace(/^\*+\s*/, ""));
const RITUAL_STRIP_PACK = s => RITUAL_NORM(String(s ?? "").replace(/\s*\(\s*[×xх*]?\s*\d+\s*(?:шт\.?|ед\.?)?\s*\)\s*$/i, ""));
const RITUAL_SYNONYMS = {
  "мел": ["мелок"],
  "мелок": ["мел"],
  "свеча": ["свечи", "свечка"],
  "свечи": ["свеча", "свечка"],
  "свечка": ["свечи", "свеча"]
};

/**
 * Разобрать строку ингредиентов ритуала вида
 * «Мел (×4), Пятая эссенция (×5), Свечи (×5)» или «труп, мелок (x4), вороний глаз (x2)»
 * в массив `{ name, quantity }`. Запятые внутри скобок не разбивают элемент.
 */
export function parseRitualIngredients(ingredientsText) {
  const raw = String(ingredientsText ?? "").trim();
  if (!raw || /^[-—–]+$/.test(raw)) return [];
  const parts = [];
  let cur = "";
  let depth = 0;
  for (const ch of raw) {
    if (ch === "(") depth++;
    else if (ch === ")" && depth > 0) depth--;
    if ((ch === "," || ch === ";") && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());

  const out = [];
  for (let part of parts) {
    part = part.replace(/^\s*[-•·]+\s*/, "").replace(/\.$/, "").trim();
    if (!part) continue;
    let quantity = 1;
    let name = part;
    const parenQty = name.match(/^(.*?)\s*\(\s*[×xх*]?\s*(\d+)\s*(?:шт\.?|ед\.?)?\s*\)\s*$/i);
    if (parenQty) {
      name = parenQty[1].trim();
      quantity = Math.max(1, Number(parenQty[2]) || 1);
    } else {
      const trailQty = name.match(/^(.*?)\s+[×xх*]\s*(\d+)\s*$/i);
      if (trailQty) {
        name = trailQty[1].trim();
        quantity = Math.max(1, Number(trailQty[2]) || 1);
      } else {
        const leadMult = name.match(/^(\d+)\s*[×xх*]\s*(.+)$/i);
        if (leadMult) {
          quantity = Math.max(1, Number(leadMult[1]) || 1);
          name = leadMult[2].trim();
        }
      }
    }
    if (!name) continue;
    const key = RITUAL_NORM(name);
    const prev = out.find(x => RITUAL_NORM(x.name) === key);
    if (prev) prev.quantity += quantity;
    else out.push({ name, quantity });
  }
  return out;
}

/** Найти подходящие предметы в инвентаре заклинателя для ингредиента ритуала (без регистра и ё/е). */
function matchRitualItems(actor, ingredientName) {
  if (!actor?.items) return [];
  const target = RITUAL_NORM(ingredientName);
  if (!target) return [];
  const altTargets = new Set([target, ...(RITUAL_SYNONYMS[target] ?? [])]);
  const eligible = item => {
    if (!RITUAL_ITEM_TYPES.has(item.type)) return false;
    if (item.type === "alchemical" && item.system?.applied) return false;
    if (item.type === "enhancement" && !["rune", "glyph"].includes(item.system?.kind)) return false;
    if ((item.system?.quantity ?? 1) <= 0) return false;
    const n = RITUAL_NORM(item.name);
    if (altTargets.has(n)) return true;
    const stripped = RITUAL_STRIP_PACK(item.name);
    return altTargets.has(stripped);
  };
  const order = i => (i.type === "component" ? 0 : 1) + (i.system?.stored ? 4 : 0) + (i.system?.equipped ? 2 : 0);
  return actor.items.filter(eligible).sort((a, b) => order(a) - order(b));
}

/** Проверить наличие ингредиентов ритуала у заклинателя. */
export function checkRitualIngredients(actor, ingredientsText) {
  const parsed = parseRitualIngredients(ingredientsText);
  const items = parsed.map(({ name, quantity }) => {
    const matches = matchRitualItems(actor, name);
    const have = matches.reduce((sum, i) => sum + (i.system?.quantity ?? 1), 0);
    const status = have >= quantity ? "ok" : have > 0 ? "partial" : "missing";
    return { name, need: quantity, have, status };
  });
  return {
    items,
    allOk: items.length > 0 && items.every(x => x.status === "ok"),
    anyHave: items.some(x => x.have > 0)
  };
}

/** Списать найденные ингредиенты ритуала из сумки заклинателя одним пакетом. */
export async function spendRitualIngredients(actor, ingredientsText) {
  const parsed = parseRitualIngredients(ingredientsText);
  if (!parsed.length || !actor?.items) return { spent: [], missing: [] };
  const remaining = new Map();
  const spent = [];
  const missing = [];
  for (const { name, quantity } of parsed) {
    let need = quantity;
    let takenTotal = 0;
    for (const item of matchRitualItems(actor, name)) {
      if (need <= 0) break;
      const have = remaining.has(item.id) ? remaining.get(item.id) : (item.system?.quantity ?? 1);
      if (have <= 0) continue;
      const take = Math.min(have, need);
      remaining.set(item.id, have - take);
      need -= take;
      takenTotal += take;
    }
    if (takenTotal > 0) spent.push({ name, quantity: takenTotal });
    if (need > 0) missing.push({ name, need: quantity, spent: takenTotal });
  }
  const updates = [];
  const deletes = [];
  for (const [id, left] of remaining) {
    if (!actor.items.has(id)) continue;
    if (left <= 0) deletes.push(id);
    else updates.push({ _id: id, "system.quantity": left });
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  if (deletes.length) await actor.deleteEmbeddedDocuments("Item", deletes);
  return { spent, missing };
}

/** Поддерживаемые заклинания актора (эффекты с флагом maintain). */
export function maintainedSpells(actor) {
  return actor.effects.filter(e => e.flags?.vedmak?.maintain);
}

/** Подставить @sta в формулу; @margin остаётся до броска урона. */
export function resolveSta(formula, sta) {
  return String(formula ?? "").replaceAll("@sta", String(sta));
}

/** Шанс статуса: число или формула с @sta. */
export function resolveChance(chance, sta) {
  try {
    const expr = Roll.replaceFormulaData(String(chance ?? "100"), { sta });
    return Math.max(0, Math.min(100, Math.round(Roll.safeEval(expr))));
  } catch {
    return 100;
  }
}

/** Что даёт вложенная Выносливость: урон и шансы статусов. */
export function costNote(a, cost) {
  const bits = [];
  const damage = resolveSta(a.damage, cost);
  if (damage) bits.push(`урон ${damage}`);
  const staDamage = resolveSta(a.staDamage, cost);
  if (staDamage) bits.push(`Вын цели ${staDamage}`);
  for (const st of a.statuses.filter(x => x.status)) {
    const chance = resolveChance(st.chance, cost);
    bits.push(`${CONFIG.statusEffects.find(e => e.id === st.status)?.name ?? st.status}${chance < 100 ? ` ${chance}%` : ""}`);
  }
  return bits.join(" · ");
}

/**
 * Вампирская магия («Высший вампир. Вторая редакция»): проверка — базовый навык роли заклинания
 * (уровень + d10, без параметра), у чудовища без расы — 0.
 */
export function vampireBase(actor, s) {
  const power = actor.system.race?.system.roleBase?.(s.branch);
  const name = power?.name ?? (CONFIG.VEDMAK.MAGIC_BRANCHES[s.branch] ?? "Навык роли");
  // Персонаж (homebrew v3): Воля + навык роли + d10; чудовище бестиария — как записано у него
  const will = actor.type === "character" ? (actor.system.stats.will?.effective ?? 0) : 0;
  return { name, skill: power?.value ?? 0, will, value: will + (power?.value ?? 0) };
}

/**
 * Допуск к уровням вампирских инвокаций (homebrew v3): Подмастерье — навык роли 4 и пробуждённый навык древа I,
 * Мастер — навык роли 8 и навык древа II. Новичок — без условий. Возвращает причину отказа или "".
 */
export function vampireLevelLock(actor, s) {
  if (actor.type !== "character" || !s.isVampire) return "";
  const need = { journeyman: [4, 1], master: [8, 2] }[s.level];
  if (!need) return "";
  const rs = actor.system.race?.system;
  const skill = rs?.roleBase?.(s.branch);
  const tree = (rs?.powers ?? []).filter(p => p.group === s.branch && p.kind === "tree");
  const lacks = [];
  if ((skill?.value ?? 0) < need[0]) lacks.push(`${skill?.name ?? "навык роли"} ${need[0]}`);
  const t = tree[need[1] - 1];
  if (t && !(t.value > 0)) lacks.push(`пробуждённый навык древа «${t.name}»`);
  return lacks.length ? `для уровня «${s.level === "master" ? "Мастер" : "Подмастерье"}» нужно: ${lacks.join(" и ")}.` : "";
}

/** Сколько ОК вампир уже пропустил через себя в этом раунде (для Порога крови): в бою — по раунду, вне боя — 0. */
export function bloodSpentThisRound(actor) {
  const r = actor.getFlag("vedmak", "bloodRound");
  const key = game.combat?.started ? `${game.combat.id}:${game.combat.round}` : null;
  return key && r?.key === key ? (r.spent ?? 0) : 0;
}

export async function addBloodSpent(actor, n) {
  if (!n || !game.combat?.started) return;
  const key = `${game.combat.id}:${game.combat.round}`;
  await actor.setFlag("vedmak", "bloodRound", { key, spent: bloodSpentThisRound(actor) + n });
}

/** «Кровавый провал» (homebrew v3) по величине 1d10. */
export function bloodFumble(value) {
  if (value <= 6) return { works: true, hp: value, beast: 0, text: `Кровавый провал ${value}: кровь вскипает — −${value} ПЗ сквозь броню, инвокация срабатывает.` };
  if (value <= 9) return { works: false, hp: 0, beast: 1, text: `Кровавый провал ${value}: сила уходит в пустоту — инвокация не срабатывает, ОК потрачены, +1 пункт Шкалы Зверя.` };
  return { works: false, hp: 0, beast: 1, bleed: true, text: `Кровавый провал ${value}: кровь рвётся наружу — инвокация не срабатывает, +1 пункт Шкалы Зверя, Кровотечение; все в 2 м видят истинную природу вампира.` };
}

/** Чем платить вампирское заклинание по умолчанию: ОК, если хватает, иначе Выносливостью. */
export function vampirePay(actor, s) {
  if (!s.isVampire) return "";
  if (s.resource === "sta") return "sta";
  // Есть хоть немного ОК — платим ими, остаток доберётся Выносливостью
  return (actor.system.blood?.value ?? 0) > 0 ? "blood" : "sta";
}

/** Основа проверки сотворения: Воля + навык магии со всеми постоянными правками. */
export function castBase(actor, skillKey) {
  const skill = actor.system.skills[skillKey];
  const will = actor.system.stats.will;
  const sum = will.effective + skill.total + skill.penalty;
  let base = sum;
  if (skill.base !== Math.max(0, sum)) base += skill.base - sum;
  for (const m of statusRollMods(actor, "skill", { skill: skillKey })) base += Number(m.value) || 0;
  return Math.max(0, base);
}

/** Кнопки защиты в карточке магии; `short` — подпись под иконкой, `label` — подсказка. */
const DEFENSE_BUTTONS = {
  dodge:       { label: "Уклонение", short: "Уклон" },
  reposition:  { label: "Изменение позиции", short: "Позиция" },
  block:       { label: "Блокирование щитом", short: "Щит" },
  resistMagic: { label: "Сопротивление магии", short: "Магия" },
  willx3:      { label: "Против Воли ×3", short: "Воля ×3" },
  auto:        { label: "Эффект без защиты", short: "Сразу" },
  none:        { label: "Без защиты: против СЛ", short: "СЛ" },
  dispel:        { label: "Рассеивание: Сотворение заклинаний против броска заклинателя, половина Вын заклинания (нужно знать заклинание)", short: "Рассеять" },
  heliotrope:    { label: "Гелиотроп (ведьмак): Воля + уровень против броска заклинателя, половина Вын заклинания", short: "Гелиотроп" },
  wildInstincts: { label: "Дикие инстинкты (варвар): Воля + уровень против магии (0 Вын; в Ярости — два броска, лучший итог)", short: "Инстинкты" }
};

export function spellDefenseButtons(keys) {
  // Рассеиванием можно защититься от любой магической атаки (стр. 102)
  // «Гелиотроп» ведьмака и «Дикие инстинкты» варвара — тоже от любой магии, нацеленной на него
  return [...keys, "dispel", "heliotrope", "wildInstincts"].map(key => ({ key, ...DEFENSE_BUTTONS[key] }));
}

/* -------------------------------------------------------------------------- */
/*  Эффекты с длительностью                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Эффект-метка со сроком. В бою — отсчёт раундов в начале хода носителя, вне боя раунды считать некому:
 * срок ставится временем мира (после боя остаток переводит timed.mjs). Ни раундов, ни минут — без срока
 * (щит до исчерпания, поддерживаемое заклинание).
 */
export async function setTimedEffect(actor, { name, img, key, rounds = 0, minutes = 0, extra = {} }) {
  const existing = actor.effects.find(e => e.flags?.vedmak?.timed?.key === key);
  // Замена: новый щит ставится следом — снятие старой метки его не обнуляет (timed.mjs)
  if (existing) await existing.delete({ vedmakKeepShield: true });
  const combat = inCombat(actor);
  const data = {
    name, img, transfer: false,
    flags: { vedmak: { timed: { key, rounds: combat && !minutes ? rounds : 0 }, ...extra } }
  };
  // `expiry: null`: схема v14 для числового срока ставит «turnStart», и эффект участника боя по времени не снимается
  if (minutes) data.duration = { value: minutes, units: "minutes", expiry: null };
  else if (rounds && !combat) data.duration = roundsAsTime(rounds);
  const [effect] = await actor.createEmbeddedDocuments("ActiveEffect", [data]);
  return effect;
}

/**
 * Данные регенерации заклинания для карточки: {hp, rounds, minutes, maintain, casterUuid, itemId}.
 * rounds — число или формула из автоматизации; пусто — срок из «Длительности» или поддержание.
 */
export async function regenData(actor, item, auto, cost) {
  const doubleRoll = !!actorRuneword(actor, "doubleDurationRoll");
  const regen = { hp: auto.hp, rounds: auto.rounds || "", casterUuid: actor.uuid, itemId: item.id, ...(doubleRoll ? { doubleRoll: true } : {}) };
  if (regen.rounds) return regen;
  if (item.system.maintainFor(cost) > 0) return { ...regen, maintain: true };
  const time = await buffDuration(item.system.duration, { doubleRoll });
  if (time.rounds) regen.rounds = String(time.rounds);
  else if (time.minutes) regen.minutes = time.minutes;
  return regen;
}

/**
 * Регенерация: +N ПЗ в начале каждого хода. rounds — число или формула, minutes — срок временем,
 * maintain — пока заклинатель поддерживает заклинание (снимает buffs.mjs вместе с поддержанием).
 * @returns {Promise<{effect: ActiveEffect, term: string, blocked: boolean}>} term — срок для карточки: « (5 раундов)»
 */
export async function applyRegen(actor, { hp, rounds, minutes = 0, maintain = false, doubleRoll = false, casterUuid, itemId, name, img, cast = null }) {
  if (actor?.system?.derived?.diseaseFlags?.noMagicHeal || aggregateDiseaseFlags(actor).noMagicHeal) {
    return { effect: null, term: "", blocked: true };
  }
  let n = 0;
  if (rounds) {
    if (Number.isFinite(Number(rounds))) n = Number(rounds);
    else {
      const r1 = (await new Roll(String(rounds)).evaluate()).total;
      n = doubleRoll ? Math.max(r1, (await new Roll(String(rounds)).evaluate()).total) : r1;
    }
  }
  const extra = { regen: hp };
  if (cast) extra.cast = cast;
  if (casterUuid) extra.spellLink = { casterUuid, itemId, maintain: !!maintain };
  const effect = await setTimedEffect(actor, { name: `Регенерация: ${name}`, img, key: `regen:${name}`, rounds: n, minutes, extra });
  const term = n ? ` (${n} раундов)` : minutes ? ` (${minutes} мин)` : maintain ? ", пока поддерживается" : "";
  return { effect, term, blocked: false };
}

/** Порча как эффект на жертве: название, опасность, заклинатель и точные условия снятия. */
export async function applyHex(actor, item, cast = null, casterName = "") {
  const caster = casterName || item?.parent?.name || "";
  const hex = {
    name: item.name,
    removal: item.system?.removal || "",
    danger: item.system?.danger || "",
    caster
  };
  return actor.createEmbeddedDocuments("ActiveEffect", [{
    name: `Порча: ${item.name}`, img: item.img, transfer: false,
    description: item.system?.description || "",
    flags: { vedmak: { hex, ...(cast ? { cast } : {}) } }
  }]);
}

/** Действующие порчи на акторе (поддерживает и новый объектный формат флага, и прежний строковый). */
export function activeHexesOf(actor) {
  if (!actor?.effects) return [];
  const out = [];
  for (const e of actor.effects) {
    const h = e.flags?.vedmak?.hex;
    if (!h || e.disabled) continue;
    const obj = typeof h === "object" ? h : { name: String(h), removal: "", danger: "", caster: "" };
    out.push({
      id: e.id,
      name: obj.name || e.name.replace(/^Порча:\s*/i, ""),
      img: e.img || "icons/magic/symbols/runes-star-pentagon-orange.webp",
      removal: obj.removal || "",
      danger: obj.danger || "",
      caster: obj.caster || "",
      description: e.description || ""
    });
  }
  return out;
}
