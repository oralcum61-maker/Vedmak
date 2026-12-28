// Общие помощники атаки: описание источников атаки, дистанция, боеприпасы, медленная перезарядка,
// проверки доступности оружия/конечностей и снятие штрафов школ ведьмаков (стр. 151–164).
// Нулевой слой пакета combat/attack/ — без импортов из соседних файлов.

import { punchSteps } from "../../config/stats.mjs";
import { witcherSchools } from "../../config/character.mjs";
import { ATTACK_TYPES, UNARMED_ATTACKS, MOUNTS } from "../../config/combat.mjs";
import { ammoProps, CONCEALMENT, DAMAGE_TYPES, WEAPON_EFFECTS } from "../../config/items.mjs";
import { isAway } from "../../config/containers.mjs";
import { ctEnabled, ctOpt } from "../../config/combat-techniques.mjs";
import { inTrueForm } from "../../character/forms-state.mjs";
import { prostheticStrike, equippedProstheses } from "../prosthetics.mjs";
import { hasTechnique, hasArmorEnhancement, isSwordWeapon } from "../combat-techniques.mjs";
import { actorToken, actorTokenDoc, tokenDistance, isReadyWeapon } from "../common.mjs";
import { treeAttackTypes, treeAdjustTypes, treeUnarmed } from "../tree-abilities-core.mjs";

const SHIELD_STEPS = { light: 0, medium: 2, heavy: 4 };

/** Удары протезом: рукой и ногой, разбег, захват и его приёмы (двимеритовый протез — касание двимерита). */
const PROSTHETIC_ATTACKS = ["punch", "punchStrong", "kick", "kickStrong", "pushKick", "charge", "grapple", "pin", "choke", "throw"];

function pick(map, keys) {
  return Object.fromEntries(keys.filter(k => map[k]).map(k => [k, map[k]]));
}

/** Уровень «Удара сверху» берсерка; 0 — не в медвежьей форме или способности нет. */
function bearSlamLevel(actor) {
  if (actor?.type !== "character" || !actor.system.derived?.bearForm) return 0;
  for (const b of actor.system.profession?.system.branches ?? []) for (const a of b.abilities) if (a.name === "Удар сверху") return a.value ?? 0;
  return 0;
}

/**
 * Высасывание крови («Высший вампир. Вторая редакция», стр. 9): укус вампира с запасом Очков Крови.
 * @returns {{trueForm: boolean}|null}
 */
export function drainOption(actor, src) {
  if (!actor?.system.blood?.enabled || !/укус/i.test(src.item?.name ?? "")) return null;
  return { trueForm: inTrueForm(actor) };
}

/** Досягаемость оружия ближнего боя в метрах: 4 м (Сверхдлинное), 3 м (Очень длинное), 2 м (Длинное), иначе 1 м. */
export function weaponReachMeters(weapon) {
  if (!weapon) return 1;
  const sys = weapon.system ?? weapon;
  if (sys.isRanged) return 0;
  const effs = sys.effects ?? [];
  if (effs.some(e => e.key === "superLongReach")) return 4;
  if (effs.some(e => e.key === "veryLongReach")) return 3;
  if (effs.some(e => e.key === "longReach")) return 2;
  return 1;
}

/** Подпись свойства досягаемости («Длинное (2 м)» / «Очень длинное (3 м)» / «Сверхдлинное (4 м)») или "". */
export function weaponReachLabel(weapon) {
  const m = weaponReachMeters(weapon);
  if (m >= 4) return "Сверхдлинное (4 м)";
  if (m === 3) return "Очень длинное (3 м)";
  if (m === 2) return "Длинное (2 м)";
  return "";
}

/** Расстояние в метрах до первой цели на сцене (3D, работает между этажами) или null. */
export function targetDistance(actor, targets) {
  const targetDoc = (() => { try { return targets?.[0]?.tokenUuid ? fromUuidSync(targets[0].tokenUuid) : null; } catch { return null; } })();
  const fromDoc = actorTokenDoc(actor, targetDoc?.parent ?? canvas?.scene);
  return tokenDistance(fromDoc ?? actorToken(actor), targetDoc ?? targetDoc?.object);
}

/** Максимальная досягаемость ближнего боя у цели (среди готового оружия ближнего боя; 1 м без длинного оружия). */
export function targetMeleeReach(targetActor) {
  if (!targetActor) return 0;
  let best = 1;
  for (const w of targetActor.itemTypes?.weapon ?? []) {
    if (w.system?.isRanged || !isReadyWeapon(targetActor, w)) continue;
    best = Math.max(best, weaponReachMeters(w));
  }
  return best;
}

/** Экипированное (в руках) одноручное изготовленное оружие актёра — для базового парного боя корника. */
export function equippedOneHandedWeapons(actor) {
  return (actor?.itemTypes?.weapon ?? []).filter(w =>
    w.system?.equipped && w.system?.category !== "natural" && (w.system?.hands ?? 1) === 1
  );
}

/** Штраф атаки неосновной рукой (корник −3; Школа Змеи и приёмы/навыки двуручного владения снимают или снижают штраф). */
export function offhandPenalty(actor) {
  const waive = schoolWaiveLabel(actor, "dual");
  if (waive) return { value: 0, reason: waive };
  if (hasTechnique(actor, "dualWieldFlurry")) return { value: 0, reason: "Шквал парного оружия" };
  for (const b of actor?.system?.profession?.system?.branches ?? []) {
    for (const a of b.abilities ?? []) {
      if ((a.value ?? 0) > 0 && /двум(?:я|\s+руками)|парн\S*\s+(?:оружи|бо)|амбидекстр/i.test(a.name ?? "")) {
        return { value: Math.min(0, -3 + Math.min(3, Math.ceil(a.value / 3))), reason: a.name };
      }
    }
  }
  return { value: -3, reason: "" };
}

/**
 * Описание источника атаки.
 * @param {Actor} actor
 * @param {{kind: "weapon"|"unarmed"|"shield", itemId?: string, key?: string}} source
 */
export function describeSource(actor, source) {
  const d = actor.system.derived;
  const isMonster = actor.type === "monster";

  // «Удар сверху» берсерка в медвежьей форме («Новые профессии»): полный ход, Реа + уровень способности; при
  // попадании 6d6 в туловище, цель сбита с ног и обездвижена. Блок отменяет урон, но не падение (defense.mjs)
  if (source.kind === "bearSlam") {
    const level = bearSlamLevel(actor);
    if (!level) return null;
    return {
      kind: "bearSlam", key: "bearSlam", label: "Удар сверху", img: "icons/creatures/abilities/bear-roar-bite-brown.webp",
      skill: "brawling", ability: { stat: "ref", label: "Удар сверху", value: level }, accuracy: 0, isRanged: false,
      types: { slam: { label: "Удар сверху (полный ход)", mod: 0, damage: 1, location: "torso", status: "prone", status2: "immobilized",
        hint: "Встав на задние лапы — всеми когтями по цели рядом. Полный ход.",
        hit: "Цель сбита с ног и обездвижена." } },
      defaultType: "slam",
      weapon: { name: "Удар сверху", damage: "6d6", damageTypes: ["slashing"], effects: [], silverDamage: "", bearSlam: true }
    };
  }

  if (source.kind === "unarmed") {
    const ath = actor.system.skills?.athletics?.base ?? 0;
    const brw = actor.system.skills?.brawling?.base ?? 0;
    const imp = !!ctOpt("improvedGrappling");
    const chokeVar = ctOpt("chokeVariant") || "meleeBonus";
    const mb = d.meleeBonus ?? 0;
    const chokeDmg = !imp ? "1d6"
      : chokeVar === "kick" ? d.kick
      : chokeVar === "punch" ? d.punch
      : (mb ? `1d6 ${mb > 0 ? "+" : "-"} ${Math.abs(mb)}` : "1d6");
    const types = {
      ...UNARMED_ATTACKS,
      pin: {
        ...UNARMED_ATTACKS.pin,
        skill: ath > brw ? "athletics" : "brawling",
        ...(imp ? { damage: "kick", mult: 1, nonLethal: true, hit: `${UNARMED_ATTACKS.pin.hit} Наносит урон удара ногой. Свободным действием можно выполнить Повал (Бросок — оба падают).` } : {})
      },
      ...(imp ? {
        pushKick: {
          label: "Толчок", mod: 0, damage: "punch", mult: 1, nonLethal: true, location: "torso",
          hit: "Толчок руками, плечом или ногой: урон удара рукой в туловище и отброс на Тел/3 м."
        },
        grapple: {
          ...UNARMED_ATTACKS.grapple, damage: "punch", mult: 1, nonLethal: true,
          hit: `${UNARMED_ATTACKS.grapple.hit} Дополнительно наносит урон удара рукой.`
        },
        disarm: {
          ...UNARMED_ATTACKS.disarm, damage: "punch", mult: 1, nonLethal: true,
          hit: "Оружие отлетает на 1d6/2 м (найти до след. хода атакующего — действие и Внимание СЛ 16) и урон удара рукой по вооружённой руке."
        },
        trip: {
          ...UNARMED_ATTACKS.trip, damage: "kick", mult: 1, nonLethal: true,
          hit: "Цель сбита с ног и получает урон удара ногой."
        },
        throw: {
          ...UNARMED_ATTACKS.throw, damage: "kick", mult: 2, fixedDamage: false, ignoreArmor: false, nonLethal: true,
          hit: "Из захвата: разрывает захват, сбивает с ног, двойной урон удара ногой и испытание Уст."
        },
        choke: {
          ...UNARMED_ATTACKS.choke, damage: chokeDmg, fixedDamage: true,
          hit: `Из захвата: ${chokeDmg} урона мимо брони (мин. 1) и состояние «Удушье».`
        }
      } : {})
    };
    return {
      kind: "unarmed", key: "unarmed", label: "Без оружия", img: "icons/skills/melee/unarmed-punch-fist.webp",
      skill: "brawling", accuracy: 0, isRanged: false,
      types, defaultType: "punch",
      // «Крепче стали» Кулачного бойца: кости к кулакам и ногам, урон по ПЗ (PLAN 4.355)
      weapon: treeUnarmed(actor, {
        name: "Без оружия", damageTypes: ["bludgeoning"], effects: [], nonLethal: true, unarmed: true,
        punch: d.punch, kick: d.kick,
        ctArmMeteorite: hasArmorEnhancement(actor, "meteorite", "arms"),
        ctLegMeteorite: hasArmorEnhancement(actor, "meteorite", "legs"),
        ctArmSilver: hasArmorEnhancement(actor, "silver", "arms"),
        ctLegSilver: hasArmorEnhancement(actor, "silver", "legs")
      })
    };
  }

  // Удар протезом: Борьба, удары рукой и ногой со свойствами протеза и модификаций (prosthetics.mjs)
  if (source.kind === "prosthetic") {
    const p = prostheticStrike(actor, source.itemId);
    if (!p) return null;
    const extra = p.damage ? ` + ${p.damage}` : "";
    const types = Object.fromEntries(Object.entries(pick(UNARMED_ATTACKS, PROSTHETIC_ATTACKS)).map(([k, t]) => {
      const out = p.lethal && t.nonLethal ? { ...t, nonLethal: false } : { ...t };
      if (p.dimeritium && k === "grapple") out.hit = `${t.hit} Двимеритовый протез: касание двимерита.`;
      return [k, out];
    }));
    return {
      kind: "prosthetic", key: p.item.id, label: `${p.item.name}: удар`, img: p.item.img, item: p.item,
      skill: "brawling", accuracy: p.accuracy, isRanged: false, types, defaultType: "punch",
      reliability: p.reliability, fallsOff: p.fallsOff,
      weapon: { id: p.item.id, name: p.item.name, img: p.item.img, damageTypes: ["bludgeoning"], effects: p.effects,
        silverDamage: p.silver, nonLethal: !p.lethal, unarmed: true, prosthetic: true, dimeritium: p.dimeritium,
        punch: `${d.punch}${extra}`, kick: `${d.kick}${extra}`, mods: p.mods }
    };
  }

  if (source.kind === "ram") {
    const m = MOUNTS[source.key] ?? MOUNTS.horse;
    return {
      kind: "ram", key: source.key, label: `Таран: ${m.label}`, img: "icons/environment/people/cavalry.webp",
      skill: m.skill, accuracy: 0, isRanged: false, mounted: true,
      types: pick(ATTACK_TYPES, ["single"]), defaultType: "single",
      weapon: { name: m.label, damage: m.ram, damageTypes: ["bludgeoning"], effects: [], silverDamage: "", ram: true }
    };
  }

  const item = actor.items.get(source.itemId);
  if (!item) return null;

  if (source.kind === "shield") {
    const steps = SHIELD_STEPS[item.system.weightClass] ?? 0;
    const shieldSkill = item.system.weightClass === "light" && hasTechnique(actor, "swordAndBuckler") ? "swordsmanship" : "melee";
    const shieldTypes = pick(ATTACK_TYPES, ["fast", "strong"]);
    if (ctEnabled() && ctOpt("fastStrongPommel")) {
      shieldTypes.pommel = { ...ATTACK_TYPES.pommel, label: "Удар щитом (быстр., несмерт.)", hint: "Быстрый несмертельный удар щитом: половина урона, несмертельный." };
      shieldTypes.pommelStrong = { label: "Удар щитом (сильн., несмерт.)", mod: -3, damage: 1, nonLethal: true, hint: "Сильный несмертельный удар щитом: полный урон щита, несмертельный." };
    }
    if (ctOpt("improvedGrappling")) {
      shieldTypes.push = {
        label: "Толчок щитом", mod: 0, damage: 1, nonLethal: true, location: "torso",
        hit: "Толчок щитом: урон атаки щитом в туловище и отброс на Тел/3 м."
      };
    }
    return {
      kind: "shield", key: item.id, label: `${item.name}: атака щитом`, img: item.img, item,
      skill: shieldSkill, accuracy: 0, isRanged: false,
      types: shieldTypes, defaultType: "fast",
      weapon: { id: item.id, name: item.name, img: item.img, damage: punchSteps(actor.system.derived?.meleeBody ?? actor.system.stats.body.raw, steps),
        damageTypes: ["bludgeoning"], effects: [], silverDamage: "", shield: true }
    };
  }

  const w = item.system;
  let types;
  if (isMonster) {
    // Чудовище выбирает вид атаки, как персонаж; первой стоит обычная — со скоростью атаки (СА), как в книге.
    // Быстрая и сильная — по просьбе автора (PLAN 4.40); приёмы оружием — только у изготовленного оружия ближнего боя
    if (w.isCrossbow) types = pick(ATTACK_TYPES, ["single"]);
    // Из лука — один выстрел за ход даже быстрой атакой (стр. 153): быстрой у лука нет
    else if (w.isRanged) types = pick(ATTACK_TYPES, w.isThrown ? ["single", "fast", "strong"] : ["single", "strong"]);
    else types = pick(ATTACK_TYPES, w.category === "natural" ? ["single", "fast", "strong"]
      : ["single", "fast", "strong", "pommel", "disarm", "trip"]);
  } else if (w.isCrossbow) types = pick(ATTACK_TYPES, ["single"]);
  // Лук: «стрелять можно только один раз за ход, даже если использовать быструю атаку» (стр. 153)
  else if (w.isBow) types = pick(ATTACK_TYPES, ["single", "strong"]);
  else if (w.isThrown) types = pick(ATTACK_TYPES, ["fast", "strong"]);
  else {
    const meleeKeys = ctOpt("dualWieldOverhaul")
      ? ["fast", "strong", "charge", "pommel", "disarm", "trip", "feint"]
      : ["fast", "strong", "charge", "pommel", "disarm", "trip", "feint", "dual"];
    types = pick(ATTACK_TYPES, meleeKeys);
  }
  // Дополнительные виды атак из хоумрула «Боевые приёмы» (только для ближнего оружия)
  if (!w.isRanged && w.category !== "natural" && ctEnabled()) {
    if (ctOpt("fastStrongPommel") && types.pommel) {
      types.pommel = { ...types.pommel, label: "Удар эфесом (быстр.)" };
      types.pommelStrong = { label: "Удар эфесом (сильн.)", mod: -3, damage: 1, nonLethal: true, hint: "Сильный удар эфесом: полный урон оружия, несмертельный." };
    }
    if (ctOpt("beatAndStrike")) {
      const noPen = hasTechnique(actor, "seizeTheCenter") && isSwordWeapon(item);
      types.beatStrike = {
        label: "Отбив и удар", mod: noPen ? 0 : -3, damage: 0, status: "staggered",
        hint: "Вместо 1-го удара быстрой атаки: упреждающее парирование. При успехе цель ошеломлена; если попадёт 2-й удар — не сможет бить этим оружием в след. действие/реакцию.",
        hit: "Оружие противника отбито — цель ошеломлена (после 2-го удара быстрой атаки не может бить этим оружием)."
      };
    }
    if (ctOpt("menace")) {
      types.menace = {
        label: "Угроза (Запугив.)", mod: 0, damage: 0, skill: "intimidation",
        hint: "Запугивание против Храбрости: +3 ко второй атаке. Не действует на ведьмаков и невосприимчивых к запугиванию.",
        hit: "Угроза удалась: +3 ко второй атаке в этом раунде."
      };
    }
    if (ctOpt("improvedGrappling")) {
      if (["bludgeon", "pole", "staff"].includes(w.category)) {
        types.push = {
          label: "Толчок оружием", mod: 0, damage: 0.5, nonLethal: true, location: "torso",
          hit: "Толчок древком/дробящим: урон эфесом (½ несмерт.) в туловище и отброс на Тел/3 м."
        };
      }
      if (w.effect("grappling")) {
        types.grapple = {
          label: "Захват оружием", mod: 0, damage: 0, status: "grappled",
          hit: "Цель в захвате оружия: не может отойти, −2 к физ. действиям."
        };
      }
    }
  }

  // Способности древа профессии — свои виды атаки (PLAN 4.353): «Двуручник», «Прямо в глаз», «Калечащая рана», «Вихрь»
  if (!isMonster) { Object.assign(types, treeAttackTypes(actor, w)); treeAdjustTypes(actor, types); }

  // Урон: рукопашное оружие добавляет удар рукой; ближнее и метательное — бонус урона по Тел (стр. 48, 72)
  let damage = w.damage || "0";
  if (w.effect("hands")) damage = `${damage} + ${d.punch}`;
  else if ((!w.isRanged || w.isThrown) && d.meleeBonus) damage = `${damage} ${d.meleeBonus > 0 ? "+" : "-"} ${Math.abs(d.meleeBonus)}`;

  const reach = w.isRanged ? 0 : weaponReachMeters(w);
  const reachLabel = w.isRanged ? "" : weaponReachLabel(w);
  const isConcealable = !!w.effect("concealable");
  const cCfg = CONCEALMENT[w.concealment];
  const concealNote = isConcealable
    ? `Незаметное${cCfg && w.concealment !== "none" ? ` (${cCfg.abbr})` : ""}`
    : "";

  return {
    kind: "weapon", key: item.id, label: item.name, img: item.img, item,
    skill: w.skill, accuracy: w.accuracy, isRanged: w.isRanged,
    reach, reachLabel, concealable: isConcealable, concealNote,
    types, defaultType: Object.keys(types)[0],
    weapon: {
      id: item.id, name: item.name, img: item.img, damage, rawDamage: w.damage,
      oil: w.activeOil ? { name: w.oil.name, target: w.oil.target } : null,
      // Яд на клинке (alchemy.mjs, coatWeapon): срок проверяет урон
      coat: item.flags?.vedmak?.coat ?? null,
      damageTypes: w.damageTypes.length ? [...w.damageTypes] : ["bludgeoning"],
      silverDamage: w.silverDamage, effects: w.effects.map(e => ({ ...e })),
      isRanged: w.isRanged, isThrown: w.isThrown, isBow: w.isBow, isCrossbow: w.isCrossbow,
      range: w.rangeMeters(actor.system.stats.body.raw), attackSpeed: w.attackSpeed,
      reach, reachLabel, concealable: isConcealable, concealNote,
      nonLethal: !!w.effect("nonLethal"), category: w.category, hands: w.hands,
      wolfVersatile: !!w.wolfVersatile,
      complexPolearm: w.complexPolearmEffects ?? null,
      carryClass: w.carryClass || "",
      handfulMax: w.handfulMax || 0,
      grappleBonus: w._ctGrappleBonus || 0,
      lance: !!w._ctLance,
      piercingCharge: w._ctPiercingCharge || ""
    }
  };
}

/** Ведьмачья школа персонажа (корника или своя) — с видами атаки без штрафа. */
function schoolOf(actor) {
  if (actor.type !== "character") return null;
  return witcherSchools()[actor.system.details?.school] ?? null;
}

/** Причина снятия штрафа вида атаки (школа ведьмака или изученный межшкольный приём), либо null. */
export function schoolWaiveLabel(actor, attackType) {
  const school = schoolOf(actor);
  if (school?.waive?.includes(attackType)) return school.label;
  if (attackType === "strong" && hasTechnique(actor, "schoolWolf")) return "Фехтование ведьмака Школы Волка";
  if (attackType === "dual" && hasTechnique(actor, "schoolViper")) return "Фехтование ведьмака Школы Змеи";
  return null;
}

/** Проверка запрета атаки сломанным/потерянным крылом или хвостом (хоумрул Tails & Wings). */
export function checkDisabledLimbAttack(actor, src) {
  const crit = actor?.system?.derived?.crit;
  if (!crit || !src) return true;
  if (/крыл/i.test(src.label) && crit.wingDisabled) {
    ui.notifications.warn(`${actor.name}: крыло повреждено или потеряно — атаковать крылом невозможно.`);
    return false;
  }
  if (/хвост/i.test(src.label) && crit.tailDisabled) {
    ui.notifications.warn(`${actor.name}: хвост повреждён или потерян — атаковать хвостом невозможно.`);
    return false;
  }
  return true;
}

/** Все доступные источники атак актора (для листа). */
export function attackSources(actor) {
  const out = [];
  // В бой идёт только то, что в руках (isReadyWeapon): ненадетое оружие персонажа не предлагается
  const weapons = actor.itemTypes.weapon.filter(w => isReadyWeapon(actor, w)).sort((a, b) => a.sort - b.sort);
  for (const w of weapons) out.push(describeSource(actor, { kind: "weapon", itemId: w.id }));
  for (const s of actor.itemTypes.armor.filter(i => i.system.isShield && i.system.equipped)) {
    out.push(describeSource(actor, { kind: "shield", itemId: s.id }));
  }
  out.push(describeSource(actor, { kind: "unarmed" }));
  for (const p of equippedProstheses(actor)) out.push(describeSource(actor, { kind: "prosthetic", itemId: p.id }));
  if (bearSlamLevel(actor)) out.push(describeSource(actor, { kind: "bearSlam" }));
  return out.filter(Boolean);
}

/** Предложить дистанцию стрельбы (или расстояние в ближнем бою) до первой цели. */
export function suggestBand(actor, src, targets) {
  const distance = targetDistance(actor, targets);
  if (!src.isRanged) return { band: "", distance };
  const range = src.weapon.range || 0;
  if (distance === null || !range) return { band: "close", distance };
  let band = "beyond";
  if (distance <= (canvas.grid?.distance ?? 2)) band = "pointBlank";
  else if (distance <= range * 0.25) band = "close";
  else if (distance <= range * 0.5) band = "medium";
  else if (distance <= range) band = "long";
  else if (distance <= range * 2) band = "extreme";
  return { band, distance };
}

/** Есть ли у оружия свойство «Медленно перезаряжающееся» (стр. 72). */
export const hasSlowReload = item => !!item?.system?.effect?.("slowReload");

/** Разряжен ли сейчас арбалет или другое оружие с «Медленной перезарядкой». */
export const isWeaponUnloaded = item => hasSlowReload(item) && !!item?.getFlag?.("vedmak", "unloaded");

/**
 * Действует ли рукой: оружие, щит, удар рукой и приёмы Борьбы — да; пинки, подсечка, таран и приём
 * другим навыком (финт — Обман) — нет. К таким атакам идёт штраф ран руки (стр. 158–160).
 */
export function usesArm(src, typeKey) {
  const typeCfg = src.types[typeKey] ?? Object.values(src.types)[0];
  if (typeCfg.skill) return false;
  if (src.kind === "unarmed") return typeCfg.damage !== "kick" && typeKey !== "trip";
  return src.kind === "weapon" || src.kind === "shield";
}

/** Короткая подпись особых свойств боеприпаса (для списка выбора в атаке и HUD). */
function ammoTraitsLabel(name) {
  const p = ammoProps(name);
  if (!p) return "";
  const tags = [];
  if (p.damageTypes?.length) {
    for (const dt of p.damageTypes) tags.push(DAMAGE_TYPES[dt]?.label ?? dt);
  }
  if (p.nonLethal) tags.push("несмерт.");
  for (const e of p.effects ?? []) {
    const lbl = WEAPON_EFFECTS[e.key]?.label ?? e.key;
    tags.push(e.value ? `${lbl} ${e.value}` : lbl);
  }
  if (p.silver) tags.push(`Серебро +${p.silver}`);
  if (p.explode) tags.push(`Взрыв ${p.explode.formula}${p.explode.radius ? ` (${p.explode.radius} м)` : ""}`);
  if (p.split) tags.push(`Разделение ×${p.split}`);
  if (p.afterHit) tags.push(`+${p.afterHit} к криту`);
  if (!tags.length && p.note) tags.push(/выслежив/i.test(p.note) ? "Выслеживание" : p.note.slice(0, 42));
  return tags.join(", ");
}

/**
 * Подходящие носимые (не убранные в хранилище/повозку) стопки боеприпасов для оружия, в порядке приоритета:
 * сначала экипированные, затем профильные (стрелы/болты) перед нейтральными, затем стандартные.
 */
function matchingAmmoItems(actor, weapon = null) {
  if (!actor) return [];
  const w = weapon?.system ?? weapon ?? null;
  const isBow = Boolean(w?.isBow || w?.skill === "archery");
  const isCrossbow = Boolean(w?.isCrossbow || w?.skill === "crossbow");
  if (w && (w.isThrown || (!isBow && !isCrossbow && w.skill))) return [];

  const all = (actor.itemTypes?.gear ?? []).filter(g =>
    g.system.category === "ammo"
    && (Number(g.system.quantity) || 0) > 0
    && !isAway(g, actor)
    && !/скорпио/i.test(g.name)
  );
  const isArrow = g => /стрел/i.test(g.name) && !/болт/i.test(g.name);
  const isBolt = g => /болт/i.test(g.name) && !/стрел/i.test(g.name);
  const isNeutral = g => !/стрел/i.test(g.name) && !/болт/i.test(g.name);

  let pool = all;
  let isSpecific = () => false;
  if (isBow) {
    pool = all.filter(g => isArrow(g) || isNeutral(g));
    isSpecific = isArrow;
  } else if (isCrossbow) {
    pool = all.filter(g => isBolt(g) || isNeutral(g));
    isSpecific = isBolt;
  }

  return pool.slice().sort((a, b) => {
    const eq = Number(!!b.system.equipped) - Number(!!a.system.equipped);
    if (eq) return eq;
    const sp = Number(isSpecific(b)) - Number(isSpecific(a));
    if (sp) return sp;
    const std = Number(/стандартн/i.test(b.name)) - Number(/стандартн/i.test(a.name));
    if (std) return std;
    return ((a.sort ?? 0) - (b.sort ?? 0)) || a.name.localeCompare(b.name, "ru");
  });
}

/**
 * Список всех носимых подходящих боеприпасов актёра для лука/арбалета (или всех носимых, если оружие не указано).
 * @returns {Array<{id: string, name: string, qty: number, equipped: boolean, traitsLabel: string}>}
 */
export function listAvailableAmmo(actor, weapon = null) {
  return matchingAmmoItems(actor, weapon).map(g => ({
    id: g.id,
    name: g.name,
    qty: Number(g.system.quantity) || 0,
    equipped: !!g.system.equipped,
    traitsLabel: ammoTraitsLabel(g.name)
  }));
}

/** Боеприпас для лука или арбалета: выбранный в окне (если при себе) или лучший подходящий носимый (без болтов скорпио). */
function pickAmmo(actor, w, preferredId = "") {
  const list = matchingAmmoItems(actor, w);
  if (preferredId) {
    const chosen = list.find(g => g.id === preferredId);
    if (chosen) return chosen;
  }
  return list[0] ?? null;
}

/**
 * Выстрел или бросок метательного тратит 1 шт. (персонажи, настройка «Бой: расход боеприпасов»).
 * Если в окне атаки выбран конкретный боеприпас (`ammoId` или `src.ammoId`), расходуется именно он
 * и его свойства передаются в `withAmmo`.
 * @returns {Promise<{note: string, item: Item|null}|null|false>} строка для карточки и боеприпас; false — нечем стрелять/бросать
 */
export async function spendAmmo(actor, src, ammoId = "") {
  const w = src.item?.system;
  if (!w) return null;
  const chosenId = ammoId || src.ammoId || "";
  const trackAmmo = actor.type === "character" && game.settings.get("vedmak", "ammo");
  if (!trackAmmo) {
    if ((w.isBow || w.isCrossbow) && chosenId) {
      const ammo = pickAmmo(actor, w, chosenId);
      if (ammo) return { note: `Боеприпас: ${ammo.name}.`, item: ammo, consumed: false };
    }
    return null;
  }
  if (w.isThrown) {
    const qty = Number(w.quantity ?? 0);
    if (qty <= 0) {
      ui.notifications.warn(`${actor.name}: закончились «${src.item.name}». Пополните запас или выключите расход в настройках.`);
      return false;
    }
    const left = qty - 1;
    await src.item.update({ "system.quantity": left });
    return { note: `Метательное: ${src.item.name} (осталось ${left}).${left ? "" : " Последний!"}`, item: null, thrown: true, consumed: true };
  }
  if (!(w.isBow || w.isCrossbow)) return null;
  const ammo = pickAmmo(actor, w, chosenId);
  if (!ammo) {
    const kind = w.isBow ? "стрел" : "болтов";
    ui.notifications.warn(`${actor.name}: нет подходящих боеприпасов (${kind}) при себе для «${src.item.name}». Проверьте снаряжение и контейнеры или выключите расход в настройках.`);
    return false;
  }
  const left = ammo.system.quantity - 1;
  await ammo.update({ "system.quantity": left });
  return { note: `Боеприпас: ${ammo.name} (осталось ${left}).${left ? "" : " Последний!"}`, item: ammo, consumed: true };
}

/** Оружие выстрела со свойствами боеприпаса (AMMO_PROPS): тип урона, эффекты, серебро, взрыв, разделение. */
export function withAmmo(weapon, ammo) {
  const p = ammo && ammoProps(ammo.name);
  if (!p) return weapon;
  const w = { ...weapon, effects: [...(weapon.effects ?? [])] };
  if (p.damageTypes) w.damageTypes = [...p.damageTypes];
  for (const e of p.effects ?? []) if (!w.effects.some(x => x.key === e.key)) w.effects.push({ ...e });
  if (p.nonLethal) w.nonLethal = true;
  if (p.silver && !w.silverDamage?.trim?.()) w.silverDamage = p.silver;
  w.ammo = { name: ammo.name, explode: p.explode ?? null, split: p.split ?? 0, afterHit: p.afterHit ?? 0, note: p.note ?? "" };
  return w;
}

/** Настройка «НИП: дополнительное действие атаки». */
export function monsterExtraAction() {
  try { return !!game.settings.get("vedmak", "monsterExtraAction"); } catch { return false; }
}
