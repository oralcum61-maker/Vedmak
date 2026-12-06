// Хоумрул «Боевые приёмы для НРИ „Ведьмак“» — единый справочник правил, таблиц, ребаланса оружия и комплектов ведьмаков.
// Нулевой уровень (зависит только от util.mjs): используется в моделях данных, бою, листах, браузере и мастере создания без циклов.

import { worldSetting, memoBySource } from "../util.mjs";

/** Ключ флага хоумрульных документов в компендиумах. */
export const CT_HOMEBREW_TAG = "combatTechniques";

/** Нормализация названия для устойчивого поиска предметов (без «ё», кавычек и лишних пробелов). */
export const ctNorm = s => String(s ?? "").toLowerCase().replace(/ё/g, "е").replace(/[«»"„“”]/g, "").replace(/\s+/g, " ").trim();

/** Под-настройки хоумрула «Боевые приёмы» (все включаются вместе с главной настройкой и правятся в меню ведущего). */
export const COMBAT_TECH_DEFAULTS = {
  // Боевые приёмы и реакции (стр. 3–6)
  reactions: true,
  reactionPayRef: true,
  reactionPayAdrenaline: true,
  reactionPayLuck: true,
  extraActionReactionPenalty: true, // −3 к реакции от собственного доп. действия
  // Дополнительные боевые правила (стр. 1–2)
  beatAndStrike: true,       // Отбив и удар
  menace: true,              // Угроза (Запугивание vs Храбрость)
  repositionMode: "once",    // "raw" | "once" | "reaction" | "speedLimit"
  dualWieldOverhaul: true,   // Переработка боя парным оружием (+2 блок/парир со щитом, +1 быстрые двумя оружиями, +2 Змея)
  deadlyDaggers: true,       // Смертоносные кинжалы (+2d6 в захвате / по обездвиженному)
  fastStrongPommel: true,    // Быстрые и сильные удары эфесом и щитом
  nonLethalCrits: true,      // Несмертельные критические ранения (выбор: травма или вырубить)
  lethalUnarmed: true,       // Смертельные безоружные удары (тип Л — Лёгкий)
  lowKicks: true,            // Низкие удары ногами (переброс и штрафы прицеливания без Техники ударов ногами)
  catSchoolAlt: false,       // Альтернативная особенность Школы Кота (−2 к штрафам прицеливания, мин. 0)
  dominantHand: true,        // Ведущая рука (штраф до −2 на неведущую / занятая ведущая −2)
  oneAndQuarterHand: true,   // В одну с четвертью руку (−1 при удержании двуруча одной рукой / запасного клинка)
  sidearmMilitary: true,     // Поясное и армейское оружие (метки и подсказки)
  handfulOfBlades: true,     // Пригоршня клинков
  armorLimbStrip: true,      // Руки и доспехи (снятие наручей/поножей −1 СД)
  complexCrits: true,        // Усложнённые критические ранения по типу урона
  // Улучшенная борьба (стр. 2)
  improvedGrappling: true,   // Толчок/Захват/Разоружение/Подсечка/Обездвиживание с уроном, Сила −2, Грубая сила
  chokeVariant: "meleeBonus", // "meleeBonus" | "punch" | "kick"
  // Опасности и криты (стр. 7)
  mishapRoll: true,          // Бросок несчастного случая 3d10 (без взрыва)
  // Снаряжение и комплекты (стр. 8–14)
  swordWeights: true,        // Правка веса 17 базовых мечей
  polearmRebalance: true,    // Ребаланс копий, кавалерийских копий и древкового
  complexPolearms: true,     // Сложное древковое оружие (разные эффекты для Р/К/Д)
  witcherSetGear: true       // Комплектная ведьмачья броня (разбивка на 2 предмета + правило комплектов) и мечи хоумрула
};

/** Включён ли хоумрул «Боевые приёмы» в текущем мире. */
export function ctEnabled() {
  return Boolean(worldSetting("combatTechniques", false));
}

const mergeCtOptions = memoBySource(saved => ({
  ...COMBAT_TECH_DEFAULTS,
  ...(saved && typeof saved === "object" ? saved : {})
}));

/** Все под-настройки хоумрула (с подстановкой значений по умолчанию). */
export function ctOptions() {
  return mergeCtOptions(worldSetting("combatTechniquesOpts", null));
}

/** Значение конкретной под-настройки (всегда false, если главный переключатель выключен). */
export function ctOpt(key) {
  if (!ctEnabled()) return false;
  return ctOptions()[key];
}

/** Ступени боевых приёмов (стр. 3–6). */
export const TECHNIQUE_TIERS = {
  novice: { label: "Новичок", days: "4 дня",   ip: 10, dc: 14, checks: 2 },
  adept:  { label: "Адепт",   days: "1 неделя", ip: 20, dc: 18, checks: 4 },
  expert: { label: "Эксперт", days: "3 недели", ip: 30, dc: 22, checks: 6 }
};

/** «Любой фехтовальный навык» — все навыки ближнего боя от Реакции (стр. 3). */
export const MELEE_FENCING_SKILLS = ["brawling", "melee", "smallBlades", "staffSpear", "swordsmanship"];

/** Штрафы прицельной атаки ногой без приёма «Техника ударов ногами» (стр. 1). */
export const KICK_AIM_PENALTIES = {
  head: -10,
  rightArm: -4, leftArm: -4, rightLimb: -4, leftLimb: -4,
  torso: -3,
  rightLeg: -1, leftLeg: -1, tail: -1
};

/** Бонусный урон врезки с. 159 (для опции «Вырубить» несмертельного критического ранения, стр. 1). */
export const NONLETHAL_CRIT_EXTRA = {
  simple: 5, complex: 10, difficult: 15, deadly: 20
};

/** Правка веса 17 базовых мечей (стр. 8): ключ — нормализованное название. */
export const SWORD_WEIGHT_OVERRIDES = {
  "железный полуторный меч": 1.8,
  "рыцарский меч": 1.2,
  "гледдиф": 2.0,
  "охотничий фальшион": 1.2,
  "кригсверд": 1.0,
  "эсбода": 1.3,
  "корд": 1.2,
  "клинок из виковаро": 2.0,
  "торрур": 3.2,
  "эльфский мессер": 1.0,
  "клинок врихедд": 1.1,
  "меч из метеоритной стали": 1.0,
  "гномий гвихир": 1.2,
  "клинок из тир тохаира": 1.5,
  "герцогский меч": 1.4,
  "фламберг": 3.7,
  "клинок из вироледо": 1.8
};

/** Ребаланс базовых копий и древкового оружия (стр. 9). */
export const POLEARM_OVERRIDES = {
  "копье": { hands: 1, damageTypes: ["piercing"], weight: 1.2, charge: "+1d6" },
  "затупленное копье": { hands: 2, charge: "+4d6", lance: true },
  "боевое копье": { hands: 2, charge: "+4d6", lance: true },
  "секира": { cost: 700, addEffects: [{ key: "grappling", value: "" }], piercingCharge: "+1d6" },
  "красная алебарда": { accuracy: -1, addEffects: [{ key: "grappling", value: "" }], piercingCharge: "+1d6" },
  "краснолюдский боевой молот": { addEffects: [{ key: "grappling", value: "" }], piercingCharge: "+1d6" },
  "эльфская глефа": { removeDamageTypes: ["bludgeoning"], piercingCharge: "+1d6" },
  "партизан": { removeDamageTypes: ["bludgeoning"], addEffects: [{ key: "grappling", value: "" }], piercingCharge: "+1d6" },
  "человеколов": { grappleBonus: 1 }
};

/** (Опционально) Сложное древковое оружие — эффекты в зависимости от выбранного типа урона (стр. 9). */
export const COMPLEX_POLEARMS = {
  "секира": {
    slashing:    [{ key: "armorPiercing", value: "" }, { key: "bleeding", value: "25%" }],
    piercing:    [{ key: "longReach", value: "" }, { key: "armorPiercing", value: "" }, { key: "charge", value: "+1d6" }],
    bludgeoning: [{ key: "armorPiercing", value: "" }, { key: "ablating", value: "" }]
  },
  "красная алебарда": {
    slashing:    [{ key: "longReach", value: "" }, { key: "armorPiercing", value: "" }, { key: "bleeding", value: "25%" }],
    piercing:    [{ key: "veryLongReach", value: "" }, { key: "armorPiercing", value: "" }, { key: "charge", value: "+1d6" }],
    bludgeoning: [{ key: "longReach", value: "" }, { key: "armorPiercing", value: "" }, { key: "ablating", value: "" }]
  },
  "краснолюдский боевой молот": {
    piercing:    [{ key: "longReach", value: "" }, { key: "armorPiercing", value: "" }, { key: "charge", value: "+1d6" }],
    bludgeoning: [{ key: "armorPiercing", value: "" }, { key: "stun", value: "-2" }]
  }
};

/**
 * Динамическая подмена параметров DLC-мечей ведьмачьих школ (стр. 11) при включённом хоумруле:
 * у владельца сохраняются нанесённые руны и масло, а базовые параметры соответствуют таблице хоумрула.
 */
export const WITCHER_SWORD_OVERRIDES = {
  "стальной меч школы грифона": {
    accuracy: 1, damage: "5d6+2", reliability: 20, hands: 1, enhancementSlots: 3, weight: 1.1, concealment: "large",
    effects: [{ key: "greaterFocus", value: "Знаки" }, { key: "armorPiercing", value: "" }, { key: "meteorite", value: "" }]
  },
  "серебряный меч школы грифона": {
    accuracy: 1, damage: "1d6+2", silverDamage: "4d6", reliability: 10, hands: 1, enhancementSlots: 3, weight: 1.0, concealment: "large",
    effects: [{ key: "greaterFocus", value: "Знаки" }, { key: "armorPiercing", value: "" }]
  },
  "стальной меч школы мантикоры": {
    accuracy: 1, damage: "5d6+1", reliability: 20, hands: 1, enhancementSlots: 2, weight: 0.9, concealment: "large",
    effects: [{ key: "ablating", value: "" }, { key: "armorPiercing", value: "" }, { key: "meteorite", value: "" }]
  },
  "серебряный меч школы мантикоры": {
    accuracy: 1, damage: "1d6+1", silverDamage: "4d6", reliability: 10, hands: 1, enhancementSlots: 2, weight: 1.1, concealment: "large",
    effects: [{ key: "ablating", value: "" }, { key: "armorPiercing", value: "" }]
  },
  "стальной меч школы кота": {
    accuracy: 2, damage: "4d6+2", reliability: 15, hands: 1, enhancementSlots: 2, weight: 0.8, concealment: "large",
    effects: [{ key: "bleeding", value: "100%" }, { key: "balanced", value: "" }, { key: "meteorite", value: "" }]
  },
  "серебряный меч школы кота": {
    accuracy: 2, damage: "1d6+2", silverDamage: "3d6", reliability: 10, hands: 1, enhancementSlots: 2, weight: 0.8, concealment: "large",
    effects: [{ key: "bleeding", value: "100%" }, { key: "balanced", value: "" }]
  },
  "стальной меч школы медведя": {
    accuracy: 0, damage: "6d6+3", reliability: 30, hands: 2, enhancementSlots: 2, weight: 1.8, concealment: "none",
    effects: [{ key: "improvedAP", value: "" }, { key: "meteorite", value: "" }]
  },
  "серебряный меч школы медведя": {
    accuracy: 0, damage: "1d6+3", silverDamage: "6d6", reliability: 15, hands: 2, enhancementSlots: 2, weight: 1.5, concealment: "none",
    effects: [{ key: "improvedAP", value: "" }]
  },
  "стальной меч школы змеи": {
    accuracy: 2, damage: "4d6+3", silverDamage: "0", reliability: 15, hands: 1, enhancementSlots: 2, weight: 0.9, concealment: "large",
    effects: [{ key: "bleeding", value: "100%" }, { key: "poison", value: "100%" }, { key: "meteorite", value: "" }]
  },
  "серебряный меч школы змеи": {
    accuracy: 2, damage: "4d6+3", silverDamage: "0", reliability: 15, hands: 1, enhancementSlots: 2, weight: 0.9, concealment: "large",
    effects: [{ key: "bleeding", value: "100%" }, { key: "poison", value: "100%" }, { key: "meteorite", value: "" }]
  },
  "стальной меч школы волка": {
    accuracy: 1, damage: "5d6+1", reliability: 20, hands: 1, enhancementSlots: 2, weight: 1.4, concealment: "none", wolfVersatile: true,
    effects: [{ key: "balanced", value: "" }, { key: "armorPiercing", value: "" }, { key: "meteorite", value: "" }]
  },
  "серебряный меч школы волка": {
    accuracy: 1, damage: "1d6+1", silverDamage: "4d6", reliability: 10, hands: 1, enhancementSlots: 2, weight: 1.3, concealment: "none", wolfVersatile: true,
    effects: [{ key: "balanced", value: "" }, { key: "armorPiercing", value: "" }]
  }
};

/**
 * 6 ведьмачьих комплектов брони из хоумрула (стр. 12): каждый разбивает цельный DLC-доспех на 2 предмета.
 * Правило комплектов: особые эффекты действуют, только когда надеты обе части комплекта.
 */
export const WITCHER_ARMOR_SETS = {
  manticore: {
    label: "Комплект Мантикоры",
    dlcArmor: "Броня школы Мантикоры",
    bonusText: "Сопротивление кровотечению, Сопротивление огню.",
    pieces: [
      {
        name: "Куртка Мантикоры", slot: "upper", weightClass: "light", sp: 10, encumbrance: 0, enhancementSlots: 3, weight: 2.0, cost: 1650,
        covers: ["torso", "rightArm", "leftArm"], img: "icons/equipment/chest/breastplate-layered-leather-brown.webp",
        effectsText: "Комплект Мантикоры (с Шоссами Мантикоры): сопротивление кровотечению, сопротивление огню."
      },
      {
        name: "Шоссы Мантикоры", slot: "lower", weightClass: "light", sp: 10, encumbrance: 0, enhancementSlots: 3, weight: 2.0, cost: 1450,
        covers: ["rightLeg", "leftLeg"], img: "icons/equipment/leg/pants-breeches-leather-brown.webp",
        effectsText: "Комплект Мантикоры (с Курткой Мантикоры): сопротивление кровотечению, сопротивление огню."
      }
    ]
  },
  cat: {
    label: "Комплект Кота",
    dlcArmor: "Броня школы Кота",
    bonusText: "Штраф и стоимость доп. действий снижены на 1 (−2 и 2 Вын); +1 к Уклонению и Изменению позиции.",
    pieces: [
      {
        name: "Дублет Кота", slot: "upper", weightClass: "light", sp: 10, encumbrance: 0, enhancementSlots: 3, weight: 2.5, cost: 1560,
        covers: ["torso", "rightArm", "leftArm"], img: "icons/equipment/chest/breastplate-layered-leather-blue.webp",
        effectsText: "Комплект Кота (с Шоссами Кота): штраф к броскам и стоимость в Вын дополнительных действий снижены на 1."
      },
      {
        name: "Шоссы Кота", slot: "lower", weightClass: "light", sp: 10, encumbrance: 0, enhancementSlots: 3, weight: 1.5, cost: 1190,
        covers: ["rightLeg", "leftLeg"], img: "icons/equipment/leg/cuisses-studded-blue.webp",
        effectsText: "Комплект Кота (с Дублетом Кота): +1 к защитам Уклонением и Изменением позиции."
      }
    ]
  },
  viper: {
    label: "Комплект Змеи",
    dlcArmor: "Броня школы Змеи",
    bonusText: "+2 к Скрытности (+1 от жюпона + +1 от шоссов, суммируется).",
    pieces: [
      {
        name: "Жюпон Змеи", slot: "upper", weightClass: "light", sp: 10, encumbrance: 0, enhancementSlots: 3, weight: 3.0, cost: 1540,
        covers: ["torso", "rightArm", "leftArm"], img: "icons/equipment/chest/breastplate-layered-leather-green.webp",
        effectsText: "Комплект Змеи (с Шоссами Змеи): +1 к Скрытности (суммируется с шоссами)."
      },
      {
        name: "Шоссы Змеи", slot: "lower", weightClass: "light", sp: 10, encumbrance: 0, enhancementSlots: 3, weight: 1.0, cost: 1080,
        covers: ["rightLeg", "leftLeg"], img: "icons/equipment/leg/pants-armored-leather-green.webp",
        effectsText: "Комплект Змеи (с Жюпоном Змеи): +1 к Скрытности (суммируется с жюпоном)."
      }
    ]
  },
  griffin: {
    label: "Комплект Грифона",
    dlcArmor: "Броня школы Грифона",
    bonusText: "+2 к Сотворению заклинаний, +1 к Сопротивлению магии.",
    pieces: [
      {
        name: "Кираса Грифона", slot: "upper", weightClass: "medium", sp: 18, encumbrance: 1, enhancementSlots: 3, weight: 6.0, cost: 2390,
        covers: ["torso", "rightArm", "leftArm"], img: "icons/equipment/chest/breastplate-banded-steel-gold.webp",
        effectsText: "Комплект Грифона (с Шоссами Грифона): +2 к Сотворению заклинаний."
      },
      {
        name: "Шоссы Грифона", slot: "lower", weightClass: "medium", sp: 18, encumbrance: 0, enhancementSlots: 3, weight: 4.0, cost: 1520,
        covers: ["rightLeg", "leftLeg"], img: "icons/equipment/leg/tasset-reticulated-steel-gold.webp",
        effectsText: "Комплект Грифона (с Кирасой Грифона): +1 к Сопротивлению магии."
      }
    ]
  },
  wolf: {
    label: "Комплект Волка",
    dlcArmor: "Броня школы Волка",
    bonusText: "+2 ко всем защитам против чудовищ; испытание Лвк, чтобы избежать ошеломления.",
    pieces: [
      {
        name: "Бригантина Волка", slot: "upper", weightClass: "medium", sp: 18, encumbrance: 1, enhancementSlots: 3, weight: 5.0, cost: 2220,
        covers: ["torso", "rightArm", "leftArm"], img: "icons/equipment/chest/breastplate-layered-steel-black.webp",
        effectsText: "Комплект Волка (с Шоссами Волка): +2 ко всем защитам против чудовищ."
      },
      {
        name: "Шоссы Волка", slot: "lower", weightClass: "medium", sp: 18, encumbrance: 0, enhancementSlots: 3, weight: 3.0, cost: 1480,
        covers: ["rightLeg", "leftLeg"], img: "icons/equipment/leg/pants-tasset-steel-grey.webp",
        effectsText: "Комплект Волка (с Бригантиной Волка): позволяют проходить испытания Лвк, чтобы избежать эффектов ошеломления."
      }
    ]
  },
  bear: {
    label: "Комплект Медведя",
    dlcArmor: "Броня школы Медведя",
    bonusText: "+2 к Запугиванию, +2 к Стойкости (+5 против холода), Сопротивление замораживанию. Забрало Шлема: +5 ПБ, +2 СД, Ограничение зрения.",
    pieces: [
      {
        name: "Шлем Медведя", slot: "head", weightClass: "heavy", sp: 25, encumbrance: 0, enhancementSlots: 3, weight: 2.5, cost: 1200,
        covers: ["head"], img: "icons/equipment/head/helm-barbute-steel-grey.webp", hasVisor: true,
        effectsText: "Комплект Медведя (с Хауберком Медведя): +2 к Запугиванию. Личина (забрало): +5 ПБ (30), но +2 СД и Ограничение зрения."
      },
      {
        name: "Хауберк Медведя", slot: "body", weightClass: "heavy", sp: 30, encumbrance: 2, enhancementSlots: 3, weight: 20.0, cost: 4670,
        covers: ["torso", "rightArm", "leftArm", "rightLeg", "leftLeg"], img: "icons/equipment/chest/breastplate-collared-steel.webp",
        effectsText: "Комплект Медведя (со Шлемом Медведя): +2 к Стойкости (+5 против холода), сопротивление замораживанию."
      }
    ]
  }
};

/** Предвычисленные нормализованные названия частей комплектов ведьмачьей брони (один раз при загрузке модуля). */
const WITCHER_SET_ENTRIES = Object.entries(WITCHER_ARMOR_SETS).map(([key, set]) => {
  for (const p of set.pieces) p.normName = ctNorm(p.name);
  return [key, set.pieces.map(p => p.normName)];
});

/** Названия базовых DLC-доспехов (в исходном и нормализованном виде), скрываемые при включённом хоумруле. */
export const REPLACED_DLC_ARMORS = new Set(Object.values(WITCHER_ARMOR_SETS).flatMap(s => [s.dlcArmor, ctNorm(s.dlcArmor)]));

/** Особые стартовые предметы ведьмаков (стр. 11). */
export const WITCHER_STARTER_SPECIALS = ["Серебряная цепь", "Серебряный нож", "Серебряный кастет"];

/** Школьные боевые приёмы эксперта (стр. 6): выдаются ведьмаку своей школы со старта при включённом хоумруле. */
export const SCHOOL_TECHNIQUE_KEYS = {
  bear: "schoolBear",
  cat: "schoolCat",
  catAlt: "schoolCatAlt",
  griffin: "schoolGriffin",
  viper: "schoolViper",
  viperAlt: "schoolViperAlt",
  wolf: "schoolWolf"
};

/**
 * Определить, собрал ли актёр полный ведьмачий комплект брони хоумрула (стр. 12).
 * Возвращает Set ключей активных комплектов ("manticore" | "cat" | "viper" | "griffin" | "wolf" | "bear").
 */
export function activeWitcherSets(actor) {
  const out = new Set();
  if (!actor || !ctOpt("witcherSetGear")) return out;
  const armors = actor.itemTypes?.armor;
  if (!armors?.length) return out;
  const worn = new Set();
  for (const i of armors) {
    if (i.system?.equipped && !i.system?.isShield) worn.add(ctNorm(i.name));
  }
  if (worn.size < 2) return out;
  for (const [key, pieceNorms] of WITCHER_SET_ENTRIES) {
    if (pieceNorms.every(n => worn.has(n))) out.add(key);
  }
  return out;
}

/**
 * Классификация «Поясное» / «Армейское» оружие (стр. 2).
 * @returns {"sidearm" | "military" | ""}
 */
export function weaponCarryClass(item) {
  if (!item) return "";
  if (item.type === "armor" && item.system?.isShield) {
    return item.system.weightClass === "light" ? "sidearm" : "military";
  }
  if (item.type !== "weapon") return "";
  const s = item.system;
  const nm = ctNorm(item.name);
  if (s.category === "natural") return "";
  if (s.category === "smallBlade" || s.category === "thrown") return "sidearm";
  if (s.category === "sword") return (nm === "торрур" || nm === "фламберг") ? "military" : "sidearm";
  if (s.category === "axe" || s.category === "bludgeon") return (s.hands ?? 1) >= 2 ? "military" : "sidearm";
  if (["pole", "staff", "bow", "crossbow"].includes(s.category)) return "military";
  return (s.hands ?? 1) >= 2 ? "military" : "sidearm";
}

/** Предел «Пригоршни клинков» в неведущей руке для метательного оружия (стр. 2). */
export function handfulLimit(item) {
  if (!item || item.type !== "weapon") return 0;
  const s = item.system;
  const nm = ctNorm(item.name);
  if (nm.includes("орион") || nm.includes("метательный нож")) return 5;
  if (s.category === "smallBlade") return 3;
  if (s.isThrown || s.category === "thrown" || s.range) return 1;
  return 0;
}

/** Построить данные Embedded Item для одного предмета комплекта ведьмачьей брони (стр. 12). */
export function buildWitcherArmorPiece(setKey, piece, { equipped = false, spRatio = 1, splitMeta = null } = {}) {
  const sp = {};
  for (const loc of ["head", "torso", "rightArm", "leftArm", "rightLeg", "leftLeg"]) {
    const max = piece.covers.includes(loc) ? piece.sp : 0;
    const val = max ? Math.max(0, Math.min(max, Math.round(max * spRatio))) : 0;
    sp[loc] = { value: val, max };
  }
  const flags = {
    vedmak: {
      homebrew: CT_HOMEBREW_TAG,
      witcherSet: setKey,
      witcherSetSlot: piece.slot,
      ...(piece.hasVisor ? { hasVisor: true, visorDown: false } : {}),
      ...(splitMeta ? splitMeta : {})
    }
  };
  return {
    name: piece.name,
    type: "armor",
    img: piece.img,
    system: {
      description: `<p>${piece.effectsText}</p>`,
      weightClass: piece.weightClass,
      isShield: false,
      sp,
      encumbrance: piece.encumbrance,
      enhancementSlots: piece.enhancementSlots,
      weight: piece.weight,
      cost: piece.cost,
      availability: "unique",
      concealment: "none",
      equipped,
      effectsText: piece.effectsText,
      source: { book: "Боевые приёмы", page: "12" }
    },
    flags
  };
}
