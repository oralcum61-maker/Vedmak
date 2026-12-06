// Снаряжение ведьмачьих школ — «Снаряжение ведьмака» (R. Talsorian, русский перевод «A Witcher's Tools»; PLAN 4.292).
// Справочник без импортов: его берут бой (критические свойства брони) и мастер создания (альтернативный старт).

import { ctOpt, WITCHER_ARMOR_SETS } from "./combat-techniques.mjs";

/**
 * Критические свойства брони школ (стр. 3–5). Свойство даёт надетая броня школы.
 * trigger: "crit" — когда владелец наносит критическое ранение ведьмачьим оружием;
 *          "defense" — когда его Парирование (у Мантикоры — Блок или Парирование щитом школы) выше атаки больше чем на 4.
 */
export const SCHOOL_PERKS = {
  bear: { armor: "Броня школы Медведя", label: "Критическая казнь", trigger: "crit",
    text: "критическое ранение ведьмачьим оружием повышается на один уровень (лёгкое становится средним)." },
  cat: { armor: "Броня школы Кота", label: "Критический натиск", trigger: "crit",
    text: "после критического ранения ведьмачьим оружием — сразу Разоружение или Подсечка без дополнительных штрафов и траты Вын." },
  griffin: { armor: "Броня школы Грифона", label: "Критическая магия", trigger: "crit",
    text: "после критического ранения ведьмачьим оружием — сразу Знак без дополнительных штрафов и затрат Вын, кроме стоимости самого Знака." },
  wolf: { armor: "Броня школы Волка", label: "Критическое ускорение", trigger: "crit",
    text: "после критического ранения ведьмачьим оружием — сразу ещё один удар взятым оружием без дополнительных штрафов и траты Вын." },
  viper: { armor: "Броня школы Змеи", label: "Критическое парирование", trigger: "defense",
    text: "Парирование ведьмачьим оружием выше атаки больше чем на 4 — сразу один удар этим оружием без дополнительных штрафов и траты Вын." },
  manticore: { armor: "Броня школы Мантикоры", label: "Критическое блокирование", trigger: "defense",
    text: "Блок или Парирование щитом школы Мантикоры выше атаки больше чем на 4 — сразу Атака щитом без дополнительных штрафов и траты Вын: атакующий отброшен на 4 м и сбит с ног." }
};

/** Щит, которым срабатывает «Критическое блокирование». */
export const MANTICORE_SHIELD = "Щит школы Мантикоры";

/** На сколько Парирование или Блок должны превысить атаку для свойств защиты: «больше, чем на 4». */
export const SCHOOL_DEFENSE_MARGIN = 4;

/** Книги, всё оружие которых — ведьмачье. */
const WITCHER_BOOKS = new Set(["Снаряжение ведьмака", "Школа Улитки"]);
/** Ведьмачьи мечи корника (стр. 247). */
const WITCHER_SWORDS = ["Стальной ведьмачий меч", "Серебряный ведьмачий меч"];

/**
 * Ведьмачье ли оружие: мечи, арбалеты и клыки школ («Снаряжение ведьмака», «Школа Улитки»), ведьмачьи мечи корника
 * или оружие с флагом vedmak.witcherWeapon (своё оружие ведущего).
 * @param {Item|null} item
 */
export function isWitcherWeapon(item) {
  if (item?.type !== "weapon") return false;
  if (item.flags?.vedmak?.witcherWeapon) return true;
  if (item.flags?.vedmak?.homebrew === "combatTechniques" && /(грифона|мантикоры|кота|медведя|змеи|волка|серебряная цепь|серебряный нож|серебряный кастет)/i.test(item.name)) return true;
  return WITCHER_BOOKS.has(item.system?.source?.book) || WITCHER_SWORDS.includes(item.name);
}

/**
 * Свойство надетой брони школы: ключ SCHOOL_PERKS или "". Броню узнаём по названию из компендиума
 * либо по флагу vedmak.schoolPerk (переименованная или своя броня ведущего).
 * При включённом хоумруле «Боевые приёмы» (witcherSetGear) комплектные доспехи заменяют DLC-свойства.
 * @param {Actor|null} actor
 */
export function schoolPerkOf(actor) {
  if (ctOpt("witcherSetGear")) return "";
  for (const item of actor?.itemTypes?.armor ?? []) {
    if (!item.system.equipped) continue;
    const flag = item.flags?.vedmak?.schoolPerk;
    if (flag && SCHOOL_PERKS[flag]) return flag;
    const key = Object.keys(SCHOOL_PERKS).find(k => SCHOOL_PERKS[k].armor === item.name);
    if (key) return key;
  }
  return "";
}

/* ------------------------------ Альтернативный старт ведьмака (стр. 2) ------------------------------ */

/**
 * Комплект школы: вместо ведьмачьих мечей — мечи школы, вместо выбора из таблицы снаряжения — броня и дополнительное
 * оружие школы (у Змеи — два клыка), медальон — своей школы. Формулы отвара, масел и эликсиров остаются.
 */
export const SCHOOL_KITS = {
  bear: { label: "Школа Медведя", items: ["Стальной меч школы Медведя", "Серебряный меч школы Медведя", "Броня школы Медведя", "Арбалет школы Медведя"], medallion: "Медальон школы Медведя" },
  cat: { label: "Школа Кота", items: ["Стальной меч школы Кота", "Серебряный меч школы Кота", "Броня школы Кота", "Арбалет школы Кота"], medallion: "Медальон школы Кота" },
  griffin: { label: "Школа Грифона", items: ["Стальной меч школы Грифона", "Серебряный меч школы Грифона", "Броня школы Грифона", "Арбалет школы Грифона"], medallion: "Медальон школы Грифона" },
  manticore: { label: "Школа Мантикоры", items: ["Стальной меч школы Мантикоры", "Серебряный меч школы Мантикоры", "Броня школы Мантикоры", "Щит школы Мантикоры"], medallion: "Медальон школы Мантикоры" },
  viper: { label: "Школа Змеи", items: ["Стальной меч школы Змеи", "Серебряный меч школы Змеи", "Броня школы Змеи", "Змеиный клык", "Змеиный клык"], medallion: "Медальон школы Змеи" },
  wolf: { label: "Школа Волка", items: ["Стальной меч школы Волка", "Серебряный меч школы Волка", "Броня школы Волка"], medallion: "Медальон школы Волка" }
};

/** Что заменяет комплект школы в стартовом снаряжении ведьмака-профессии. */
const REPLACED = [...WITCHER_SWORDS, "Ведьмачий медальон"];

/** Есть ли в снаряжении профессии ведьмачьи мечи — тогда доступен комплект школы. */
export const kitAllowsSchoolGear = kit => !!kit?.gearFixed?.some(g => WITCHER_SWORDS.includes(g));

/**
 * Снаряжение профессии с комплектом школы: мечи, броня, оружие и медальон школы вместо ведьмачьих мечей, медальона
 * и выбора из таблицы; начальный капитал — 1d6 × 10 крон. null — школа без комплекта или профессия не ведьмачья.
 * @param {object} kit — professionKit мастера
 * @param {string} school — ключ SCHOOL_KITS
 */
export function schoolKitFor(kit, school) {
  const set = SCHOOL_KITS[school];
  if (!set || !kitAllowsSchoolGear(kit)) return null;
  const rest = kit.gearFixed.filter(g => !REPLACED.includes(g));
  let items = set.items;
  let gearChoice = { count: 0, options: [] };
  // При включённом хоумруле «Боевые приёмы» комплект школы использует разбитую на 2 части броню и мечи хоумрула + выбор особого ведьмачьего снаряжения
  if (ctOpt("witcherSetGear") && WITCHER_ARMOR_SETS[school]) {
    const hbArmor = WITCHER_ARMOR_SETS[school].pieces.map(p => p.name);
    const hbWeapons = school === "viper"
      ? ["Клинок Змеи", "Клинок Змеи"]
      : set.items.filter(n => n !== WITCHER_ARMOR_SETS[school].dlcArmor);
    items = [...hbWeapons, ...hbArmor];
    gearChoice = { count: 1, options: ["Серебряная цепь", "Серебряный нож", "Серебряный кастет"] };
  }
  return { ...kit, gearFixed: [...items, set.medallion, ...rest], gearChoice,
    startingMoney: 10, moneyDice: "1d6", schoolKit: school };
}
