// Справочник алиасов боевых приёмов и запросы к приёмам/снаряжению актёра (листовой модуль без локальных циклов).

import { ctNorm, ctEnabled, ctOpt, activeWitcherSets } from "../../config/combat-techniques.mjs";

/** Карта канонический ключ → нормализованные русские названия приёмов (устойчивый поиск). */
export const TECH_NAME_ALIASES = {
  aggressiveReposition: ["агрессивное изменение позиции"],
  blockAndStrike:       ["блок и удар"],
  fistFighting:         ["кулачный бой"],
  brilliantDistraction: ["блестящее отвлечение"],
  distanceControl:      ["контроль дистанции"],
  counterattack:        ["контратака"],
  mercilessStrike:      ["удар без пощады"],
  slashAndThrust:       ["рубка и укол"],
  dirtyFighting:        ["грязный бой"],
  bladeRelease:         ["освобождение клинка"],
  dualWeaponDefense:    ["защита парным оружием"],
  desperateDefense:     ["отчаянная защита"],
  hipThrow:             ["бросок через бедро"],
  infantryDrill:        ["пехотная выучка"],
  lunge:                ["выпад"],
  mordhau:              ["мордшлаг"],
  protector:            ["защитник"],
  swordGrappling:       ["борьба на мечах"],
  shieldCover:          ["прикрытие щитом"],
  sharpshooter:         ["меткий стрелок"],
  sniper:               ["снайпер"],
  overcome:             ["превозмогание"],
  unbreakableDefense:   ["несокрушимая защита"],
  swordAndBuckler:      ["меч и баклер"],
  seizeTheCenter:       ["захват центра"],
  quickWits:            ["быстрая сообразительность"],
  berserkAdrenaline:    ["берсерк"],
  bull:                 ["буйвол"],
  cataphract:           ["катафрактарий"],
  mountedSkirmisher:    ["конный застрельщик"],
  couchedLance:         ["копье наперевес"],
  dancingStrike:        ["танцующий удар"],
  dualWieldFlurry:      ["шквал парного оружия"],
  dualParryStrike:      ["парное парирование и удар"],
  groundFighting:       ["бой на земле"],
  kickTechnique:        ["техника ударов ногами"],
  knifeFighting:        ["ножевой бой"],
  ottoWrestling:        ["борьба отта краснолюда"],
  suddenBetrayal:       ["внезапное, но неизбежное предательство"],
  interceptTrap:        ["перехват и ловушка"],
  witcherPirouette:     ["ведьмачий пируэт"],
  combatWrestling:      ["боевая борьба"],
  lancer:               ["копейщик"],
  masterStrike:         ["мастерский удар"],
  masterGrappling:      ["мастерская борьба"],
  parryAndRiposte:      ["парирование и рипост"],
  secretStrike:         ["тайный удар"],
  wheelOfSteel:         ["стальное колесо"],
  witcherImprovisation: ["ведьмачья импровизация"],
  schoolBear:           ["закалка ведьмака школы медведя"],
  schoolCat:            ["закалка ведьмака школы кота"],
  schoolCatAlt:         ["фехтование ведьмака школы кота (альтернатива)", "(альтернатива) фехтование ведьмака школы кота", "фехтование ведьмака школы кота"],
  schoolGriffin:        ["подготовка ведьмака школы грифона"],
  schoolViper:          ["фехтование ведьмака школы змеи"],
  schoolViperAlt:       ["фехтование ведьмака школы змеи (альтернатива)", "(альтернатива) фехтование ведьмака школы змеи"],
  schoolWolf:           ["фехтование ведьмака школы волка"]
};

/** Все изученные боевые приёмы актёра (пусто, если хоумрул выключен). */
export function learnedTechniques(actor) {
  if (!actor || !ctEnabled()) return [];
  return (actor.itemTypes?.technique ?? []).filter(i => i.system?.learned !== false);
}

/** Есть ли у актёра изученный боевой приём по ключу или названию. */
export function hasTechnique(actor, key) {
  if (!actor || !key || !ctEnabled()) return false;
  const aliases = TECH_NAME_ALIASES[key] ?? [ctNorm(key)];
  return learnedTechniques(actor).some(i => i.system?.key === key || aliases.includes(ctNorm(i.name)));
}

/** Найти конкретный предмет изученного приёма по ключу. */
export function findTechnique(actor, key) {
  if (!actor || !key || !ctEnabled()) return null;
  const aliases = TECH_NAME_ALIASES[key] ?? [ctNorm(key)];
  return learnedTechniques(actor).find(i => i.system?.key === key || aliases.includes(ctNorm(i.name))) ?? null;
}

/** Все изученные приёмы-реакции актёра. */
export function reactionTechniques(actor) {
  return learnedTechniques(actor).filter(i => i.system?.isReaction);
}

/** Снижение штрафов прицеливания по альтернативной особенности Школы Кота (−2, минимум 0). */
export function catAimReduction(actor) {
  if (!actor || actor.type !== "character" || !ctEnabled()) return 0;
  if (hasTechnique(actor, "schoolCatAlt")) return 2;
  if (ctOpt("catSchoolAlt") && actor.system.details?.school === "cat") return 2;
  return 0;
}

/** Бонус Школы Змеи для переработки боя парным оружием (+2 вместо +1). */
export function viperDualBonus(actor) {
  if (!actor || !ctOpt("dualWieldOverhaul")) return 0;
  if (hasTechnique(actor, "schoolViperAlt") || (actor.type === "character" && actor.system.details?.school === "viper")) return 2;
  return 1;
}

/** Активен ли полный комплект Волка (+2 к защитам против чудовищ, испытания Лвк от ошеломления). */
export function wolfSetActive(actor) {
  return activeWitcherSets(actor).has("wolf");
}

/** Активен ли полный комплект Кота (доп. действие 2 Вын / −2; +1 к Уклонению и Изменению позиции). */
export function catSetActive(actor) {
  return activeWitcherSets(actor).has("cat");
}

/** Надет ли предмет оружия с 2 разными одноручными оружиями в руках (для переработки парного боя). */
export function hasTwoDifferentWeapons(actor) {
  const ready = (actor?.itemTypes?.weapon ?? []).filter(w => w.system?.equipped && !w.system?.isRanged && (w.system?.hands ?? 1) === 1);
  return ready.length >= 2;
}

/** Держит ли персонаж в руках щит вместе с оружием ближнего боя (+2 к блоку и парированию). */
export function hasWeaponAndShield(actor) {
  const hasShield = (actor?.itemTypes?.armor ?? []).some(a => a.system?.isShield && a.system?.equipped);
  if (!hasShield) return false;
  return (actor?.itemTypes?.weapon ?? []).some(w => w.system?.equipped && !w.system?.isRanged && (w.system?.hands ?? 1) <= 1);
}

/** Есть ли на надетой броне актёра указанное ведьмачье усиление ("meteorite" | "silver") на нужной зоне ("arms"|"legs"|"torso"|null). */
export function hasArmorEnhancement(actor, kind, zone = null) {
  if (!actor || !ctOpt("witcherSetGear")) return false;
  const rx = kind === "meteorite" ? /метеоритн/i : /серебрян/i;
  const wantLocs = zone === "arms" ? ["rightArm", "leftArm"]
    : zone === "legs" ? ["rightLeg", "leftLeg"]
    : zone === "torso" ? ["torso"]
    : null;
  for (const armor of actor.itemTypes?.armor ?? []) {
    if (!armor.system?.equipped || armor.system?.isShield) continue;
    const enhs = armor.system?.enhancements ?? [];
    if (!enhs.some(e => rx.test(e.name ?? "") || e.ctEnhancement === kind)) continue;
    if (!wantLocs) return true;
    const covers = armor.system.covers ?? [];
    if (wantLocs.some(loc => covers.includes(loc))) return true;
  }
  return false;
}

/** Является ли оружие копьём или кавалерийским копьём. */
export function isSpearOrLance(item) {
  if (!item) return false;
  if (item.system?._ctLance) return true;
  const nm = ctNorm(item.name);
  return nm.includes("копье") || nm.includes("пика") || nm === "дорио" || nm === "контос";
}

/** Является ли оружие мечом (навык Владение мечом или категория sword). */
export function isSwordWeapon(item) {
  if (!item) return false;
  return item.system?.category === "sword" || item.system?.skill === "swordsmanship";
}
