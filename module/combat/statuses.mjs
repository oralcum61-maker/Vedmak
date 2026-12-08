// Статусы «Ведьмака» (эффекты стр. 161, состояния боя стр. 153–163) и их влияние на броски.

import { invisibilityParts } from "./monster-traits.mjs";
import { antivenomMatches } from "../crafting/alchemy-triggers.mjs";

const change = (key, value) => ({ key, type: "add", value, phase: "initial" });

/** Статусы для HUD токена. Механика без `changes` учитывается при бросках (см. statusRollMods). */
export const STATUS_EFFECTS = [
  { id: "dead",         name: "Мёртв",               img: "systems/vedmak/assets/fan/status/st-dead.webp" },
  { id: "dying",        name: "При смерти",          img: "systems/vedmak/assets/fan/status/st-dying.webp" },
  { id: "unconscious",  name: "Без сознания",        img: "systems/vedmak/assets/fan/status/st-unconscious.webp" },
  { id: "disoriented",  name: "Дезориентация",       img: "systems/vedmak/assets/fan/status/st-disoriented.webp" },
  { id: "staggered",    name: "Ошеломление",         img: "systems/vedmak/assets/fan/status/st-staggered.webp" },
  { id: "bleeding",     name: "Кровотечение",        img: "systems/vedmak/assets/fan/status/st-bleeding.webp" },
  { id: "poisoned",     name: "Отравление",          img: "systems/vedmak/assets/fan/status/st-poisoned.webp" },
  { id: "burning",      name: "Горение",             img: "systems/vedmak/assets/fan/status/st-burning.webp" },
  { id: "frozen",       name: "Замораживание",       img: "systems/vedmak/assets/fan/status/st-frozen.webp",
    system: { changes: [change("system.stats.spd.mod", -3), change("system.stats.ref.mod", -1)] } },
  { id: "intoxicated",  name: "Опьянение",           img: "systems/vedmak/assets/fan/status/st-intoxicated.webp",
    system: { changes: [change("system.stats.ref.mod", -2), change("system.stats.dex.mod", -2), change("system.stats.int.mod", -2)] } },
  { id: "hallucinating", name: "Галлюцинации",       img: "systems/vedmak/assets/fan/status/st-hallucinating.webp" },
  { id: "nauseated",    name: "Тошнота",             img: "systems/vedmak/assets/fan/status/st-nauseated.webp" },
  { id: "suffocating",  name: "Удушье",              img: "systems/vedmak/assets/fan/status/st-suffocating.webp" },
  { id: "blind",        name: "Слепота",             img: "systems/vedmak/assets/fan/status/st-blind.webp" },
  { id: "prone",        name: "Сбит с ног",          img: "systems/vedmak/assets/fan/status/st-prone.webp" },
  { id: "grappled",     name: "В захвате",           img: "systems/vedmak/assets/fan/status/st-grappled.webp" },
  { id: "immobilized",  name: "Обездвижен",          img: "systems/vedmak/assets/fan/status/st-immobilized.webp" },
  { id: "activeDodge",  name: "Активное уклонение",  img: "systems/vedmak/assets/fan/status/st-activeDodge.webp" },
  { id: "invisible",    name: "Невидимость",         img: "systems/vedmak/assets/fan/status/st-invisible.webp" },
  { id: "withdrawal",   name: "Ломка",               img: "systems/vedmak/assets/fan/status/st-withdrawal.webp" },
  // Ужас Истинной формы высшего вампира, «Парализующий ужас» Монарха
  { id: "frightened",   name: "Страх",               img: "systems/vedmak/assets/icons/status-frightened.svg" },
  // Летающие чудовища (способность «Полёт»): сбивает урон выше порога и дезориентация (combat/monster-traits.mjs)
  { id: "flying",       name: "В полёте",            img: "systems/vedmak/assets/icons/status-flying.svg" },
  // Временная бесплотность: «Ускользание» призрака и покаянника, Скрытый в облике дыма (combat/monster-traits.mjs)
  { id: "incorporeal",  name: "Бесплотен",           img: "systems/vedmak/assets/icons/status-incorporeal.svg" }
];

/** Описания статусов для подсказок и листа. */
export const STATUS_HINTS = {
  dying: "Все параметры ×⅓. Каждый раунд — испытание против смерти с накапливающимся −1.",
  unconscious: "Без сознания: считается дезориентированным, пока не восстановит 20 Вын и не пройдёт испытание Уст.",
  disoriented: "Не может действовать; попасть по нему — СЛ 10. Выход — испытание Уст полным ходом или любое попадание.",
  staggered: "−2 к атаке и защите до начала своего следующего хода.",
  bleeding: "2 урона за ход. Остановить — лечащее заклинание или Первая помощь СЛ 15 (действие).",
  poisoned: "3 урона за ход мимо брони. Стойкость СЛ 15 (действие).",
  burning: "5 урона по каждой части тела за ход; броня поглощает и теряет 1 ПБ. Потушить — ход.",
  frozen: "−3 Скор, −1 Реа. Сила СЛ 16 (действие).",
  intoxicated: "−2 Реа, Лвк, Инт; −3 в словесной дуэли.",
  hallucinating: "Отличить иллюзию — Дедукция СЛ 15.",
  nauseated: "Каждые 3 раунда d10 < Тел, иначе раунд рвоты.",
  suffocating: "3 урона за раунд мимо брони.",
  blind: "−3 к атаке и защите, −5 к Вниманию (зрение). Ход — восстановить зрение.",
  prone: "−2 к атаке и защите. Встать — потратить перемещение.",
  grappled: "Не может отойти, −2 к физическим действиям. Освобождение — Уклонение против Борьбы.",
  immobilized: "Не может двигаться и действовать. Атаки по нему +4.",
  activeDodge: "Полный ход: атакующие в ближнем бою −2, доп. защиты без затрат Вын.",
  withdrawal: "Зависимость без дозы: −5 ко всем действиям, не связанным с получением объекта зависимости.",
  flying: "В воздухе: сбивает урон одной атакой больше порога из «Полёта» (у птиц — любой) или дезориентация — падает и сбит с ног.",
  incorporeal: "Бесплотен: оружие и физические эффекты не действуют, магия — как обычно. Круг Ирдена и облако лунной пыли делают материальным.",
  frightened: "Напуган (ужас): не может добровольно приблизиться к источнику страха, −3 к атакам против него; в начале хода — проверка Храбрости для снятия (или окончание длительности)."
};

/** Активный эффект страха на акторе. */
export function fearEffect(actor) {
  return actor?.effects?.find(e => e.active && e.statuses?.has("frightened")) ?? null;
}

/** Напуган ли актор этой целью (или вообще, если источник страха не записан). */
export function isFrightenedOf(actor, target = null) {
  const fear = fearEffect(actor);
  if (!fear) return false;
  const source = fear.getFlag("vedmak", "fearSource");
  if (!source) return true;
  if (!target) return false;
  return source === target.uuid || source === target.token?.uuid || source === target.baseActor?.uuid;
}

export function registerStatusEffects() {
  CONFIG.statusEffects.length = 0;
  for (const s of STATUS_EFFECTS) CONFIG.statusEffects[s.id] = { ...s, description: STATUS_HINTS[s.id] ?? "" };
  CONFIG.specialStatusEffects.DEFEATED = "dead";
  CONFIG.specialStatusEffects.BLIND = "blind";
  CONFIG.specialStatusEffects.INVISIBLE = "invisible";
}

/** Невидимость, которую Ирден и лунная пыль ослабляют: предел бонуса атаки и защиты и поправка Скрытности. */
const PARTIAL_REVEAL = { "Покров": { attack: 3, defense: 3, stealth: -5 } };

/**
 * Модификаторы бросков от статусов.
 * @param {Actor} actor
 * @param {"attack"|"defense"|"skill"} kind
 * @param {object} [opts]
 * @param {string} [opts.skill] — ключ навыка (для Внимания при слепоте)
 * @returns {{label: string, value: number}[]}
 */
// Социальные навыки (Эмпатия) — для штрафа Шкалы Зверя «на грани»
const SOCIAL_SKILLS = ["charisma", "deceit", "perception", "persuasion", "seduction", "leadership", "performance", "grooming", "gambling", "fineArts"];

export function statusRollMods(actor, kind, { skill } = {}) {
  const has = id => actor?.statuses?.has(id);
  // Шкала Зверя высшего вампира: голод (5–7) — −1 к Харизме, Убеждению и Соблазнению; на грани (8–9) — −2 к социальным
  const beastParts = [];
  const beast = actor?.system?.blood?.enabled ? (actor.system.beast?.value ?? 0) : 0;
  if (beast >= 5 && beast <= 7 && ["charisma", "persuasion", "seduction"].includes(skill)) beastParts.push({ label: "Шкала Зверя: голод", value: -1 });
  if (beast >= 8 && beast <= 9 && SOCIAL_SKILLS.includes(skill)) beastParts.push({ label: "Шкала Зверя: на грани", value: -2 });
  const parts = [];
  const physical = kind === "attack" || kind === "defense" ||
    ["athletics", "physique", "dodge", "brawling", "melee", "swordsmanship", "smallBlades", "staffSpear",
     "archery", "crossbow", "riding", "stealth", "sleight"].includes(skill);
  // «Ива» (Расширенная алхимия): не получает штрафов от состояний Захват, Сбит с ног и Ошеломление
  const ignoredCtrl = new Set();
  for (const eff of actor?.effects ?? []) {
    if (eff.active && Array.isArray(eff.flags?.vedmak?.ignoreControlPenalties)) {
      for (const id of eff.flags.vedmak.ignoreControlPenalties) ignoredCtrl.add(id);
    }
  }
  if (kind === "attack" || kind === "defense") {
    if (has("staggered") && !ignoredCtrl.has("staggered")) parts.push({ label: "Ошеломление", value: -2 });
    if (has("prone") && !ignoredCtrl.has("prone")) parts.push({ label: "Сбит с ног", value: -2 });
    if (has("blind")) parts.push({ label: "Слепота", value: -3 });
  }
  if (physical && has("grappled") && !ignoredCtrl.has("grappled")) parts.push({ label: "В захвате", value: -2 });
  if (has("withdrawal")) parts.push({ label: "Ломка", value: -5 });
  if (skill === "awareness") {
    if (has("blind")) parts.push({ label: "Слепота (зрение)", value: -5 });
    const sight = actor?.system?.derived?.sightMod;
    if (sight) parts.push({ label: "Ранение глаза (зрение)", value: sight });
  }
  // Проявлен: стоит в круге Ирдена или облаке лунной пыли (аура зоны с `reveals`, magic/zone-effects.mjs)
  const revealed = (actor?.effects ?? []).some(e => e.active && e.flags?.vedmak?.reveals);
  // Специфические противоядия подавляют вторичные штрафы (`rollMods`) совпадающего яда (например, Кринфридское −2)
  const specificAntivenoms = (actor?.effects ?? [])
    .filter(e => e.active && e.flags?.vedmak?.poisonSuppressed && !e.flags.vedmak.poisonSuppressed.general)
    .map(e => e.flags.vedmak.poisonSuppressed);
  // Модификаторы бросков от эффектов («Покров» +5 к атаке и защите, «Чемпион реки» +5 ко всему)
  for (const effect of actor?.effects ?? []) {
    // active: истёкший эффект v14 не удаляет, а помечает — его правки к броскам уже не действуют
    const mods = effect.active && effect.flags?.vedmak?.rollMods;
    if (!mods) continue;
    const pMeta = effect.flags?.vedmak?.poisonMeta;
    if (pMeta && specificAntivenoms.some(sup => antivenomMatches(sup, pMeta, { allowGeneral: false }))) continue;
    let value = (mods[kind] ?? 0) + (mods.all ?? 0);
    // «Покров» у проявленного — лишь частичная невидимость: +3 вместо +5 к атаке и защите (стр. 108)
    const partial = revealed && PARTIAL_REVEAL[effect.flags?.vedmak?.spellBuff?.name];
    if (partial && value > partial[kind]) value = partial[kind] ?? value;
    if (value) parts.push({ label: partial ? `${effect.name}: частично виден` : effect.name, value });
  }
  // …и Скрытность +5 вместо +10
  if (skill === "stealth" && revealed) {
    for (const effect of actor?.effects ?? []) {
      const partial = effect.active && PARTIAL_REVEAL[effect.flags?.vedmak?.spellBuff?.name];
      if (partial?.stealth) parts.push({ label: `${effect.name}: частично виден`, value: partial.stealth });
    }
  }
  // Невидимость чудовищ («Превосходная невидимость», «Невидимость») — по статусу и способности
  parts.push(...invisibilityParts(actor, kind, skill));
  parts.push(...beastParts);
  return parts;
}
