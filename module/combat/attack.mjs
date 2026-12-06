// Атака: выбор оружия и вида атаки, бросок, карточка с кнопками защиты целей (стр. 151–164).

import { SKILLS } from "../config/skills.mjs";
import { punchSteps } from "../config/stats.mjs";
import { witcherSchools } from "../config/character.mjs";
import {
  ATTACK_TYPES, UNARMED_ATTACKS, ATTACK_SITUATIONS, RANGE_BANDS, LOCATIONS_HUMANOID, LOCATIONS_MONSTER, MOUNTS, WEIGHT_MODS,
  fumbleText, fumbleEffect, locationGlyph, locationsForActor
} from "../config/combat.mjs";
import { performCheck } from "../dice/check.mjs";
import { bindDialog, commonFields, foldState, readCommon } from "../dice/dialog-ui.mjs";
import { renderTemplate, tidyDamage, esc } from "../util.mjs";
import { statusRollMods, isFrightenedOf } from "./statuses.mjs";
import { weatherAttackParts } from "../calendar/calendar.mjs";
import { inTrueForm } from "../character/true-form.mjs";
import { prostheticStrike, equippedProstheses, weaponMount } from "./prosthetics.mjs";
import { ammoProps } from "../config/items.mjs";
import { aimBonus, clearAim } from "./manual.mjs";
import { invisibleOpponentPart, monsterInvisibility, dropInvisibility } from "./monster-traits.mjs";
import { isSnail, GRAB_ATTACKS } from "../character/snail-school.mjs";
import { SCHOOL_PERKS } from "../config/school-gear.mjs";
import { playSound } from "../fx/sounds.mjs";
import { ctEnabled, ctOpt, KICK_AIM_PENALTIES } from "../config/combat-techniques.mjs";
import {
  hasTechnique, catAimReduction, viperDualBonus, catSetActive,
  hasTwoDifferentWeapons, hasArmorEnhancement, isSpearOrLance, isSwordWeapon
} from "./combat-techniques.mjs";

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
function drainOption(actor, src) {
  if (!actor?.system.blood?.enabled || !/укус/i.test(src.item?.name ?? "")) return null;
  return { trueForm: inTrueForm(actor) };
}
import {
  currentTargets, actorToken, tokenDistance, resolveActor, postCard, defaultMessageMode, armWoundParts, isReadyWeapon
} from "./common.mjs";

const SHIELD_STEPS = { light: 0, medium: 2, heavy: 4 };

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
      weapon: {
        name: "Без оружия", damageTypes: ["bludgeoning"], effects: [], nonLethal: true, unarmed: true,
        punch: d.punch, kick: d.kick,
        ctArmMeteorite: hasArmorEnhancement(actor, "meteorite", "arms"),
        ctLegMeteorite: hasArmorEnhancement(actor, "meteorite", "legs"),
        ctArmSilver: hasArmorEnhancement(actor, "silver", "arms"),
        ctLegSilver: hasArmorEnhancement(actor, "silver", "legs")
      }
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
    else if (w.isRanged) types = pick(ATTACK_TYPES, w.isThrown ? ["single", "fast", "strong"] : ["single", "strong"]);
    else types = pick(ATTACK_TYPES, w.category === "natural" ? ["single", "fast", "strong"]
      : ["single", "fast", "strong", "pommel", "disarm", "trip"]);
  } else if (w.isCrossbow) types = pick(ATTACK_TYPES, ["single"]);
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

  // Урон: рукопашное оружие добавляет удар рукой; ближнее и метательное — бонус урона по Тел (стр. 48, 72)
  let damage = w.damage || "0";
  if (w.effect("hands")) damage = `${damage} + ${d.punch}`;
  else if ((!w.isRanged || w.isThrown) && d.meleeBonus) damage = `${damage} ${d.meleeBonus > 0 ? "+" : "-"} ${Math.abs(d.meleeBonus)}`;

  return {
    kind: "weapon", key: item.id, label: item.name, img: item.img, item,
    skill: w.skill, accuracy: w.accuracy, isRanged: w.isRanged,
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
function schoolWaiveLabel(actor, attackType) {
  const school = schoolOf(actor);
  if (school?.waive?.includes(attackType)) return school.label;
  if (attackType === "strong" && hasTechnique(actor, "schoolWolf")) return "Фехтование ведьмака Школы Волка";
  if (attackType === "dual" && hasTechnique(actor, "schoolViper")) return "Фехтование ведьмака Школы Змеи";
  return null;
}

/** Проверка запрета атаки сломанным/потерянным крылом или хвостом (хоумрул Tails & Wings). */
function checkDisabledLimbAttack(actor, src) {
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

/** Удары протезом: рукой и ногой, разбег, захват и его приёмы (двимеритовый протез — касание двимерита). */
const PROSTHETIC_ATTACKS = ["punch", "punchStrong", "kick", "kickStrong", "pushKick", "charge", "grapple", "pin", "choke", "throw"];

function pick(map, keys) {
  return Object.fromEntries(keys.filter(k => map[k]).map(k => [k, map[k]]));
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

/** Предложить дистанцию стрельбы по расстоянию до первой цели. */
function suggestBand(actor, src, targets) {
  if (!src.isRanged) return { band: "", distance: null };
  const target = targets[0] ? fromUuidSync(targets[0].tokenUuid)?.object : null;
  const distance = tokenDistance(actorToken(actor), target);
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

/** Перезарядить оружие с «Медленной перезарядкой» (полное действие). */
export async function reloadWeapon(actor, item) {
  if (!actor?.isOwner) {
    ui.notifications.warn("Перезарядить оружие может только владелец или ведущий.");
    return false;
  }
  if (!item) return false;
  await item.unsetFlag("vedmak", "unloaded");
  playSound("reload");
  const line = `«${item.name}» перезаряжен (полное действие).`;
  ui.notifications.info(`${actor.name}: ${line}`);
  await postCard({
    template: "systems/vedmak/templates/chat/turn.hbs",
    data: { name: actor.name, img: item.img || actor.img, round: game.combat?.started ? game.combat.round : null, lines: [line], buttons: [] },
    actor, flags: { reload: { itemId: item.id } },
    messageMode: defaultMessageMode()
  });
  return true;
}

/**
 * Атаковать. Без `skipDialog` откроет окно выбора.
 * @param {Actor} actor
 * @param {object} source — см. describeSource
 * @param {object} [opts] — {attackType, aim, band, situations[], extraAction, mod, luck, messageMode, skipDialog, targets,
 *   perk — ключ SCHOOL_PERKS: бесплатный приём свойства брони школы (не доп. действие)}
 */
export async function attack(actor, source, opts = {}) {
  const src = describeSource(actor, source);
  if (!src) return null;
  if ((src.kind === "weapon" || src.kind === "shield") && !(src.kind === "shield" ? src.item?.system.equipped : isReadyWeapon(actor, src.item))) {
    ui.notifications.warn(`«${src.item?.name ?? src.label}» не в руках — наденьте на вкладке «Снаряжение», тогда можно атаковать.`);
    return null;
  }
  if (!checkDisabledLimbAttack(actor, src)) return null;
  let firedUnloaded = false;
  if (src.kind === "weapon" && isWeaponUnloaded(src.item) && !opts.ignoreReload) {
    if (!opts.skipDialog) {
      const choice = await foundry.applications.api.DialogV2.wait({
        window: { title: `Разряжен: ${src.item.name}` },
        classes: ["vedmak", "vedmak-dialog"],
        content: `<div class="vedmak-roll-dialog"><p>«<b>${esc(src.item.name)}</b>» имеет свойство <i>Медленно перезаряжающееся</i> и сейчас разряжен. Перезарядка занимает полное действие.</p></div>`,
        buttons: [
          { action: "reload", label: "Перезарядить", default: true },
          { action: "shoot", label: "Всё равно выстрелить" },
          { action: "cancel", label: "Отмена" }
        ],
        rejectClose: false
      });
      if (!choice || choice === "cancel") return null;
      if (choice === "reload") {
        await reloadWeapon(actor, src.item);
        return null;
      }
      firedUnloaded = true;
    } else {
      firedUnloaded = true;
    }
  }
  const targets = opts.targets ?? currentTargets();
  // Набранное прицеливание по этой цели — отмеченным пунктом «Прицеливание N раунд(а)»
  const aimed = aimBonus(actor, targets[0]?.tokenUuid ?? null);
  const situations = [...(opts.situations ?? [])];
  if (aimed && !situations.some(k => /^aim\d$/.test(k))) situations.push(`aim${aimed}`);
  // «Страх»: −3 к атакам против источника страха (или всех целей, если источник не указан) — работает и при skipDialog
  const firstTarget = resolveActor(targets[0]?.tokenUuid ?? targets[0]?.actorUuid);
  if (isFrightenedOf(actor, firstTarget) && !situations.includes("frightened")) situations.push("frightened");
  let cfg = {
    attackType: opts.attackType ?? src.defaultType, aim: opts.aim ?? "", band: opts.band,
    chargeMeters: opts.chargeMeters ?? 0, gallop: !!opts.gallop, weight: opts.weight ?? "light",
    situations, extraAction: !!opts.extraAction, mod: opts.mod ?? 0,
    damageMod: opts.damageMod ?? 0, luck: opts.luck ?? 0,
    adrenaline: Math.max(0, Number(opts.adrenaline) || 0),
    ctTwoHandWolf: !!opts.ctTwoHandWolf,
    ctLethalUnarmed: !!opts.ctLethalUnarmed,
    ctDualWield: opts.ctDualWield ?? (!!ctOpt("dualWieldOverhaul") && src.kind === "weapon" && !src.isRanged && (src.weapon.hands ?? 1) === 1 && hasTwoDifferentWeapons(actor)),
    ctMordhau: !!opts.ctMordhau,
    ctLunge: !!opts.ctLunge,
    ctSlashThrust: !!opts.ctSlashThrust,
    ctCouchedLance: !!opts.ctCouchedLance,
    ctPhysiqueGrapple: !!opts.ctPhysiqueGrapple,
    ctOneQuarter: !!opts.ctOneQuarter,
    ctOffHand: !!opts.ctOffHand,
    messageMode: opts.messageMode ?? defaultMessageMode()
  };

  const suggested = suggestBand(actor, src, targets);
  cfg.band ??= suggested.band === "beyond" ? "extreme" : suggested.band;

  if (!opts.skipDialog) {
    cfg = await attackDialog(actor, src, targets, cfg, suggested);
    if (!cfg) return null;
  }
  // Бесплатный приём свойства брони школы (school-perk-actions.mjs): окно возвращает свои настройки — признак сверху
  if (opts.perk) cfg.perk = opts.perk;
  if (firedUnloaded) cfg.firedUnloaded = true;
  return rollAttack(actor, src, targets, cfg);
}

/**
 * Действует ли рукой: оружие, щит, удар рукой и приёмы Борьбы — да; пинки, подсечка, таран и приём
 * другим навыком (финт — Обман) — нет. К таким атакам идёт штраф ран руки (стр. 158–160).
 */
function usesArm(src, typeKey) {
  const typeCfg = src.types[typeKey] ?? Object.values(src.types)[0];
  if (typeCfg.skill) return false;
  if (src.kind === "unarmed") return typeCfg.damage !== "kick" && typeKey !== "trip";
  return src.kind === "weapon" || src.kind === "shield";
}

/** Основа броска для вида атаки — та же арифметика, что в rollAttack. */
function attackBase(actor, src, typeKey) {
  const typeCfg = src.types[typeKey] ?? Object.values(src.types)[0];
  let base;
  if (src.ability && !typeCfg.skill) {
    const stat = actor.system.stats[src.ability.stat];
    base = (stat?.effective ?? 0) + (src.ability.value ?? 0) + (actor.system.derived?.actionMod ?? 0);
  } else {
    const skillKey = typeCfg.skill ?? src.skill;
    const skill = actor.system.skills[skillKey];
    const stat = actor.system.stats[SKILLS[skillKey].stat];
    const sum = stat.effective + skill.total + skill.penalty;
    base = sum;
    if (skill.base !== Math.max(0, sum)) base += skill.base - sum;
  }
  if (src.accuracy && !typeCfg.skill) base += src.accuracy;
  if (actor.system.fx?.accuracy && !typeCfg.skill) base += actor.system.fx.accuracy;
  if (src.kind === "weapon") base += weaponMount(actor, src.item)?.mod ?? 0;
  for (const m of statusRollMods(actor, "attack")) base += Number(m.value) || 0;
  for (const m of weatherAttackParts(actor, src)) base += m.value;
  if (usesArm(src, typeKey)) for (const m of armWoundParts(actor)) base += m.value;
  if (actor.statuses?.has("flying") && actor.system.derived?.crit?.flight) base += actor.system.derived.crit.flight;
  return base;
}

/** Формула урона вида атаки для показа в окне: то же, что уйдёт в карточку. */
function previewDamage(actor, src, typeKey) {
  const typeCfg = src.types[typeKey] ?? Object.values(src.types)[0];
  const unarmed = src.kind === "unarmed" || src.kind === "prosthetic";
  let formula = src.weapon.damage;
  let mult = typeCfg.damage ?? 1;
  if (unarmed) {
    formula = typeCfg.damage === "kick" ? src.weapon.kick
      : typeCfg.damage === "punch" ? src.weapon.punch
      : (typeof typeCfg.damage === "string" ? typeCfg.damage : "");
    mult = typeCfg.mult ?? 1;
  }
  if (!formula || !mult) return { formula: "", mult: 1 };
  const bonus = actor.system.derived?.damageBonus ?? 0;
  if (bonus && !src.weapon.ram && !typeCfg.fixedDamage) formula = `${formula} ${bonus > 0 ? "+" : "-"} ${Math.abs(bonus)}`;
  return { formula, mult };
}

/** Мелкая подпись на кнопке вида атаки: штраф и что с уроном. */
function typeNote(typeCfg, mod, damage) {
  const bits = [];
  if (mod) bits.push(mod > 0 ? `+${mod}` : `−${Math.abs(mod)}`);
  if (!damage.formula) bits.push("без урона");
  else if (damage.mult === 0.5) bits.push("урон ½");
  else if (damage.mult !== 1) bits.push(`урон ×${damage.mult}`);
  if (typeCfg.ignoreArmor) bits.push("мимо брони");
  if (typeCfg.nonLethal) bits.push("несмертельно");
  return bits.join(" · ");
}

async function attackDialog(actor, src, targets, cfg, suggested) {
  const target = resolveActor(targets[0]?.tokenUuid ?? targets[0]?.actorUuid);
  const autoSituations = new Set(cfg.situations);
  if (target?.statuses.has("immobilized")) autoSituations.add("immobilized");
  if (!src.isRanged && target?.statuses.has("activeDodge")) autoSituations.add("activeDodge");
  // «Страх» уже добавлен в cfg.situations в attack() — здесь страхуемся на случай прямого вызова
  if (isFrightenedOf(actor, target)) autoSituations.add("frightened");

  const types = Object.entries(src.types).map(([key, t]) => {
    const waived = !!schoolWaiveLabel(actor, key);
    const mod = waived ? 0 : t.mod ?? 0;
    const damage = previewDamage(actor, src, key);
    return {
      key, label: t.label, hint: t.hint ?? t.hit ?? "", mod,
      base: attackBase(actor, src, key), dmult: damage.mult, damage: damage.formula,
      note: typeNote(t, mod, damage), selected: key === cfg.attackType
    };
  });
  const current = types.find(t => t.selected) ?? types[0];

  const locList = locationsForActor(target);
  const aimReduce = catAimReduction(actor);
  const locations = [{ key: "", label: "Случайно", note: "d10", mod: 0, selected: !cfg.aim, glyph: locationGlyph("") }].concat(
    Object.entries(locList).map(([key, l]) => {
      const pen = Math.min(0, (l.penalty ?? 0) + aimReduce);
      return { key, label: l.label, note: String(pen), mod: pen, selected: key === cfg.aim, glyph: locationGlyph(key, l) };
    })
  );

  // Доступные опции хоумрула «Боевые приёмы» для этого источника атаки
  const ctOpts = [];
  if (ctEnabled()) {
    const isMeleeWep = src.kind === "weapon" && !src.isRanged;
    if (src.weapon?.wolfVersatile) {
      ctOpts.push({ name: "ctTwoHandWolf", label: "Меч Волка двумя руками", note: "+1 Т, +1d6 У", mod: 1, checked: cfg.ctTwoHandWolf });
    }
    if (ctOpt("lethalUnarmed") && (src.kind === "unarmed" || isMeleeWep || src.kind === "shield")) {
      ctOpts.push({ name: "ctLethalUnarmed", label: "Смертельный удар без оружия / эфесом", note: "тип Л (Лёгкий)", mod: 0, checked: cfg.ctLethalUnarmed });
    }
    if (ctOpt("dualWieldOverhaul") && isMeleeWep && (src.weapon.hands ?? 1) === 1 && hasTwoDifferentWeapons(actor)) {
      const bonus = viperDualBonus(actor);
      ctOpts.push({ name: "ctDualWield", label: "Парное оружие (разные клинки)", note: `+${bonus} к быстрой`, mod: bonus, checked: cfg.ctDualWield });
    }
    if (isMeleeWep && isSwordWeapon(src.item) && hasTechnique(actor, "mordhau")) {
      ctOpts.push({ name: "ctMordhau", label: "Мордшлаг (сильная)", note: "1 Вын · Д + ошеломл.", mod: 0, checked: cfg.ctMordhau });
    }
    if (isMeleeWep && src.weapon.category !== "smallBlade" && hasTechnique(actor, "lunge")) {
      ctOpts.push({ name: "ctLunge", label: "Выпад (без движения)", note: "3 Вын · +1 м", mod: 0, checked: cfg.ctLunge });
    }
    if (isMeleeWep && (src.weapon.damageTypes?.length ?? 0) > 1 && hasTechnique(actor, "slashAndThrust")) {
      ctOpts.push({ name: "ctSlashThrust", label: "Рубка и укол (2-й удар др. типа)", note: "+1 к атаке", mod: 1, checked: cfg.ctSlashThrust });
    }
    if (isMeleeWep && isSpearOrLance(src.item) && hasTechnique(actor, "couchedLance")) {
      ctOpts.push({ name: "ctCouchedLance", label: "Копьё наперевес (верхом)", note: "3 Вын · до 10d6", mod: 0, checked: cfg.ctCouchedLance });
    }
    if (ctOpt("improvedGrappling") && (src.kind === "unarmed" || src.weapon?.category === "natural")) {
      const inGrapple = actor.statuses?.has("grappled") || target?.statuses?.has("grappled");
      ctOpts.push({
        name: "ctPhysiqueGrapple",
        label: inGrapple ? "Грубая сила (Сила в захвате)" : "Борьба через Силу",
        note: inGrapple ? "Сила без штрафа" : "Сила −2",
        mod: 0, checked: cfg.ctPhysiqueGrapple
      });
    }
    if (ctOpt("oneAndQuarterHand") && !src.isRanged) {
      ctOpts.push({ name: "ctOneQuarter", label: "В одну с четвертью руку", note: "−1", mod: -1, checked: cfg.ctOneQuarter });
    }
    if (ctOpt("dominantHand")) {
      ctOpts.push({ name: "ctOffHand", label: "Неведущая рука", note: "−2", mod: -2, checked: cfg.ctOffHand });
    }
  }
  const catExtraDiscount = catSetActive(actor);

  const skillLabel = (src.ability && !src.types[current.key]?.skill)
    ? src.ability.label
    : SKILLS[src.types[current.key]?.skill ?? src.skill].label;
  const targetNames = targets.map(t => t.name).join(", ");
  const content = await renderTemplate("systems/vedmak/templates/dialog/attack.hbs", {
    src, targets, cfg, types, locations, ctOpts,
    extraActionMod: catExtraDiscount ? -2 : -3,
    extraActionCost: catExtraDiscount ? 2 : 3,
    head: {
      title: targetNames || src.label, img: src.img, base: current.base,
      subtitle: [targetNames ? src.label : "", `${skillLabel} ${current.base}`,
        current.damage ? `урон ${tidyDamage(current.damage)}` : "без урона"].filter(Boolean).join(" · "),
      note: targets.length ? "" : "Цель не выбрана — защиту бросят из карточки выделенным токеном.",
      noteWarn: !targets.length
    },
    bands: Object.entries(RANGE_BANDS).map(([key, b]) => ({ key, ...b, selected: key === cfg.band })),
    suggested, beyond: suggested.band === "beyond",
    situations: Object.entries(ATTACK_SITUATIONS).map(([key, s]) => ({ key, ...s, checked: autoSituations.has(key) })),
    foldSituations: foldState("attackSituations", false),
    // Штраф ран руки — в строке «уже в основе»; основа каждого вида атаки считает его сама (пинку — нет)
    statusMods: [...statusRollMods(actor, "attack"), ...weatherAttackParts(actor, src),
      ...armWoundParts(actor).map(p => ({ ...p, label: `${p.label}: атаки рукой` })),
      ...(actor.statuses?.has("flying") && actor.system.derived?.crit?.flight ? [{ label: "Ранение крыла (в полёте)", value: actor.system.derived.crit.flight }] : [])],
    weights: Object.entries(WEIGHT_MODS).map(([key, w]) => ({ key, label: w.label, selected: key === cfg.weight })),
    // Доп. действие атаки: у персонажа всегда, у НИП — если ведущий включил настройку (PLAN 4.264)
    staCost: actor.type === "character" || (actor.type === "monster" && monsterExtraAction()),
    adrenalineMax: game.settings.get("vedmak", "adrenaline") && actor.type === "character" ? (actor.system.adrenaline?.value ?? 0) : 0,
    isMonster: actor.type === "monster",
    drain: drainOption(actor, src),
    total: { base: current.base, damage: tidyDamage(current.damage) },
    ...commonFields({ luckMax: actor.system.luck?.value ?? 0, mod: cfg.mod, damage: current.damage, damageMod: cfg.damageMod })
  });

  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: `Атака: ${src.label}` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog", "attack-dialog"],
    position: { width: 560 },
    content,
    render: (event, dialog) => bindDialog(dialog, {
      // Разбег — после множителя сильной атаки, как и в броске урона (стр. 171)
      damageExtra: form => {
        const dice = form.elements.gallop?.checked ? 5 : Math.min(5, Math.floor((Number(form.elements.chargeMeters?.value) || 0) / 2));
        const w = WEIGHT_MODS[form.elements.weight?.value]?.mult ?? 1;
        const adren = Math.max(0, Number(form.elements.adrenaline?.value) || 0);
        const parts = [];
        if (dice) parts.push(` + ${dice}d6${w === 0.5 ? " ×½" : w !== 1 ? ` ×${w}` : ""}`);
        if (adren) parts.push(` + ${adren}d6`);
        const adrenNote = dialog.element.querySelector("[data-attack-adren-note]");
        if (adrenNote) {
          const staNow = actor.system.sta?.value ?? 0;
          const staCost = adren * 10;
          adrenNote.textContent = adren ? `+${adren}d6, −${staCost} Вын${staCost > staNow ? " (не хватает!)" : ""}` : `есть ${actor.system.adrenaline?.value ?? 0}, −10 Вын/кость`;
          adrenNote.classList.toggle("warn", staCost > staNow);
        }
        return parts.join("");
      }
    }),
    buttons: [{
      action: "attack", label: "Атаковать", default: true,
      callback: (event, button) => {
        const f = button.form.elements;
        return {
          ...readCommon(f, actor.system.luck?.value ?? 0),
          attackType: f.attackType.value,
          aim: f.aim.value,
          band: f.band?.value ?? "",
          situations: Object.keys(ATTACK_SITUATIONS).filter(k => f[`sit.${k}`]?.checked),
          extraAction: !!f.extraAction?.checked,
          adrenaline: Math.max(0, Number(f.adrenaline?.value) || 0),
          drain: f.drain?.checked ? (f.drainMode?.value || "blood") : "",
          chargeMeters: Number(f.chargeMeters?.value) || 0,
          gallop: !!f.gallop?.checked,
          weight: f.weight?.value ?? "light",
          ctTwoHandWolf: !!f.ctTwoHandWolf?.checked,
          ctLethalUnarmed: !!f.ctLethalUnarmed?.checked,
          ctDualWield: !!f.ctDualWield?.checked,
          ctMordhau: !!f.ctMordhau?.checked,
          ctLunge: !!f.ctLunge?.checked,
          ctSlashThrust: !!f.ctSlashThrust?.checked,
          ctCouchedLance: !!f.ctCouchedLance?.checked,
          ctPhysiqueGrapple: !!f.ctPhysiqueGrapple?.checked,
          ctOneQuarter: !!f.ctOneQuarter?.checked,
          ctOffHand: !!f.ctOffHand?.checked
        };
      }
    }, { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  return result === "cancel" ? null : result;
}

/** Бросок атаки и карточка. */
/** Боеприпас для лука или арбалета: надетый, иначе стандартный, иначе любой с остатком (кроме болтов скорпио). */
function pickAmmo(actor) {
  const ammo = actor.itemTypes.gear.filter(g => g.system.category === "ammo" && (g.system.quantity ?? 0) > 0
    && !/скорпио/i.test(g.name));
  return ammo.find(g => g.system.equipped) ?? ammo.find(g => /стандартн/i.test(g.name)) ?? ammo[0] ?? null;
}

/**
 * Выстрел тратит боеприпас (персонажи, настройка «Бой: расход боеприпасов»).
 * @returns {Promise<{note: string, item: Item}|null|false>} строка для карточки и боеприпас; false — стрелять нечем
 */
async function spendAmmo(actor, src) {
  const w = src.item?.system;
  if (!w || !(w.isBow || w.isCrossbow) || actor.type !== "character" || !game.settings.get("vedmak", "ammo")) return null;
  const ammo = pickAmmo(actor);
  if (!ammo) {
    ui.notifications.warn(`${actor.name}: нет боеприпасов для «${src.item.name}». Добавьте их в снаряжение или выключите расход в настройках.`);
    return false;
  }
  const left = ammo.system.quantity - 1;
  await ammo.update({ "system.quantity": left });
  return { note: `Боеприпас: ${ammo.name} (осталось ${left}).${left ? "" : " Последний!"}`, item: ammo };
}

/** Оружие выстрела со свойствами боеприпаса (AMMO_PROPS): тип урона, эффекты, серебро, взрыв, разделение. */
function withAmmo(weapon, ammo) {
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

export async function rollAttack(actor, src, targets, cfg) {
  const spent = await spendAmmo(actor, src);
  if (spent === false) return null;
  const ammoNote = spent?.note ?? null;
  // Особый боеприпас меняет оружие этого выстрела (урон, эффекты), не сам предмет
  const weapon = withAmmo(src.weapon, spent?.item);
  const typeCfg = src.types[cfg.attackType] ?? Object.values(src.types)[0];
  const target0 = resolveActor(targets[0]?.tokenUuid ?? targets[0]?.actorUuid);
  const inGrappleNow = !!(actor.statuses?.has("grappled") || target0?.statuses?.has("grappled"));
  const usePhysiqueGrapple = !!(cfg.ctPhysiqueGrapple && ctOpt("improvedGrappling") && (src.kind === "unarmed" || weapon.category === "natural"));
  const skillKey = usePhysiqueGrapple ? "physique" : (typeCfg.skill ?? src.skill);
  const skill = actor.system.skills[skillKey];
  const stat = actor.system.stats[src.ability?.stat ?? SKILLS[skillKey].stat];

  const parts = [{ label: stat.label, value: stat.effective, always: true }];
  if (src.ability) {
    // Способность древа профессии вместо навыка («Удар сверху»): параметр + уровень, ранения — ко всем действиям
    parts.push({ label: src.ability.label, value: src.ability.value, always: true });
    if (actor.system.derived?.actionMod) parts.push({ label: "Ранения: ко всем действиям", value: actor.system.derived.actionMod });
  } else {
    parts.push({ label: skill.label, value: skill.total, always: true });
    const sum = stat.effective + skill.total + skill.penalty;
    if (skill.penalty) parts.push({ label: "Ранения и СД", value: skill.penalty });
    if (skill.base !== Math.max(0, sum)) parts.push({ label: "Ранения (множитель)", value: skill.base - sum });
  }
  if (usePhysiqueGrapple && !inGrappleNow) parts.push({ label: "Улучшенная борьба через Силу", value: -2 });
  if (src.accuracy && !typeCfg.skill) parts.push({ label: "Точность", value: src.accuracy });
  // Оружие в протезе: ручной арбалет −3, скрытый клинок +4
  const mount = src.kind === "weapon" ? weaponMount(actor, src.item) : null;
  if (mount) parts.push({ label: mount.label, value: mount.mod });
  const waiveLabel = schoolWaiveLabel(actor, cfg.attackType);
  if (typeCfg.mod && waiveLabel) parts.push({ label: `${typeCfg.label}: ${waiveLabel} — без штрафа`, value: 0, always: true });
  else if (typeCfg.mod) parts.push({ label: typeCfg.label, value: typeCfg.mod });

  // Бонусы и опции хоумрула «Боевые приёмы» к атаке
  const isPunchAtk = src.kind === "unarmed" && (cfg.attackType === "punch" || cfg.attackType === "punchStrong");
  const isKickAtk = src.kind === "unarmed" && (cfg.attackType === "kick" || cfg.attackType === "kickStrong");
  if (ctEnabled()) {
    if (isPunchAtk && hasTechnique(actor, "fistFighting")) parts.push({ label: "Кулачный бой", value: 1 });
    if (src.kind === "weapon" && weapon.category === "smallBlade" && hasTechnique(actor, "knifeFighting")) {
      parts.push({ label: "Ножевой бой", value: 1 });
      if (inGrappleNow) parts.push({ label: "Ножевой бой (в захвате)", value: 2 });
    }
    const ottoTypes = ["pushKick", "grapple", "pin", "throw", "choke", "disarm", "trip"];
    if (skillKey === "brawling" && ottoTypes.includes(cfg.attackType) && hasTechnique(actor, "ottoWrestling")) {
      parts.push({ label: "Борьба Отта Краснолюда", value: 2 });
    }
    if (weapon.grappleBonus && ["grapple", "pin", "trip", "disarm"].includes(cfg.attackType)) {
      parts.push({ label: `${weapon.name} (захватное)`, value: weapon.grappleBonus });
    }
    if (cfg.ctTwoHandWolf && weapon.wolfVersatile) parts.push({ label: "Меч Волка (двуручный хват)", value: 1 });
    if (cfg.ctDualWield && ctOpt("dualWieldOverhaul") && cfg.attackType === "fast" && !src.isRanged) {
      const b = viperDualBonus(actor);
      parts.push({ label: b > 1 ? "Парное оружие (Школа Змеи)" : "Парное оружие", value: b });
    }
    if (cfg.ctSlashThrust && hasTechnique(actor, "slashAndThrust") && cfg.attackType === "fast") {
      parts.push({ label: "Рубка и укол", value: 1 });
    }
    if (cfg.ctOneQuarter && ctOpt("oneAndQuarterHand")) parts.push({ label: "В одну с четвертью руку", value: -1 });
    if (cfg.ctOffHand && ctOpt("dominantHand")) parts.push({ label: "Неведущая рука", value: -2 });
    if (actor.statuses?.has("prone") && target0?.statuses?.has("prone") && hasTechnique(actor, "groundFighting")) {
      parts.push({ label: "Бой на земле (цель тоже лежит)", value: 2 });
    }
  }

  if (actor.system.fx?.accuracy && !typeCfg.skill) {
    parts.push({ label: "Эликсир: точность («Грач»)", value: actor.system.fx.accuracy });
  }
  // Прицельная атака (с учётом альтернативы Школы Кота, «Низких ударов ногами» и Tails & Wings)
  let aimLabel = "";
  if (cfg.aim) {
    const locMap = target0 ? locationsForActor(target0) : null;
    const loc = locMap?.[cfg.aim] ?? LOCATIONS_HUMANOID[cfg.aim] ?? LOCATIONS_MONSTER[cfg.aim]
      ?? (cfg.aim === "wing" ? { label: "Крыло", penalty: -2, mult: 0.5, crit: "wing" } : null);
    if (loc) {
      let pen = loc.penalty;
      const targetProne = !!target0?.statuses?.has("prone");
      if (isKickAtk && ctOpt("lowKicks") && !targetProne && KICK_AIM_PENALTIES[cfg.aim] !== undefined) {
        const kickPen = KICK_AIM_PENALTIES[cfg.aim];
        pen = hasTechnique(actor, "kickTechnique") ? Math.max(pen, kickPen) : kickPen;
      }
      const reduce = catAimReduction(actor);
      if (reduce) pen = Math.min(0, pen + reduce);
      parts.push({ label: `Прицельно: ${loc.label}`, value: pen });
      aimLabel = loc.label;
    }
  }
  // Дистанция
  if (src.isRanged && cfg.band && RANGE_BANDS[cfg.band]) {
    parts.push({ label: `Дистанция: ${RANGE_BANDS[cfg.band].label}`, value: RANGE_BANDS[cfg.band].mod });
  }
  for (const key of cfg.situations ?? []) {
    const s = ATTACK_SITUATIONS[key];
    if (s) parts.push({ label: s.label, value: s.mod });
  }
  parts.push(...statusRollMods(actor, "attack"));
  // Погода календаря на сцене: штормовой ветер — стрельба −2 (корник, «Песнь небес»; PLAN 4.266)
  parts.push(...weatherAttackParts(actor, src));
  // Цель — невидимое чудовище (обычная невидимость): −3 даже заметившему
  if (target0) parts.push(...invisibleOpponentPart(target0));
  // Школа Улитки: схватить или удержать покрытого слизью ведьмака — −3
  if (target0 && isSnail(target0) && GRAB_ATTACKS.includes(cfg.attackType)) parts.push({ label: "Слизь Улитки: выскальзывает", value: -3 });
  if (usesArm(src, cfg.attackType)) parts.push(...armWoundParts(actor));

  // Заметки карточки: объявляем ДО добавления предупреждений крит-ран и доп. действий
  const notes = ammoNote ? [ammoNote] : [];
  if (weapon.ammo?.note) notes.push(weapon.ammo.note);

  // Штрафы ранений крыльев и хвоста (хоумрул Tails & Wings)
  const critMods = actor.system.derived?.crit;
  if (actor.statuses?.has("flying") && critMods?.flight) {
    parts.push({ label: "Ранение крыла (в полёте)", value: critMods.flight });
  }
  if (critMods?.wingAction && /крыл/i.test(src.label)) {
    parts.push({ label: "Ранение крыла", value: critMods.wingAction });
  }
  if (critMods?.tailAction && /хвост/i.test(src.label)) {
    parts.push({ label: "Ранение хвоста", value: critMods.tailAction });
  }
  const tailBalanceSave = !!critMods?.tailBalanceSave;
  if (tailBalanceSave) notes.push("Потеря хвоста: после атаки нужно пройти испытание Лвк (1d10 ≤ Лвк), иначе падает.");

  // Дополнительное действие атаки: 3 Вын, −3 (стр. 151); с полным Комплектом Кота — 2 Вын, −2
  // Приём свойства брони школы — «без дополнительных штрафов и траты Вын»: доп. действием не считается
  const perk = cfg.perk ? SCHOOL_PERKS[cfg.perk] ?? null : null;
  if (perk) notes.push(`${perk.label} (${perk.armor.toLowerCase()}): без дополнительных штрафов и траты Вын.`);
  if (cfg.extraAction && !perk) {
    const catDisc = catSetActive(actor);
    const eCost = catDisc ? 2 : 3;
    const eMod = catDisc ? -2 : -3;
    parts.push({ label: catDisc ? "Доп. действие (Комплект Кота)" : "Доп. действие", value: eMod });
    const sta = actor.system.sta.value;
    if (sta < eCost) notes.push("Не хватает Вын на дополнительное действие.");
    await actor.update({ "system.sta.value": Math.max(0, sta - eCost) });
    notes.push(`Потрачено ${eCost} Вын на дополнительное действие.`);
  }
  // Затраты Вын боевых приёмов (Мордшлаг 1, Выпад 3, Копьё наперевес 3)
  let ctTechSta = 0;
  if (cfg.ctMordhau && hasTechnique(actor, "mordhau") && isSwordWeapon(src.item)) {
    ctTechSta += 1;
    notes.push("Мордшлаг (1 Вын): дробящий урон и ошеломление при попадании (без кровотечения и яда).");
  }
  if (cfg.ctLunge && hasTechnique(actor, "lunge")) {
    ctTechSta += 3;
    notes.push("Выпад (3 Вын, без перемещения): досягаемость атаки увеличена на +1 м.");
  }
  if (cfg.ctCouchedLance && hasTechnique(actor, "couchedLance") && isSpearOrLance(src.item)) {
    ctTechSta += 3;
    notes.push("Копьё наперевес (3 Вын): предел разбега до 10d6. При попадании — доп. действие Верховая езда СЛ 18, иначе копьё вырывается и теряет надёжность.");
  }
  if (ctTechSta > 0) {
    const sta = actor.system.sta.value;
    await actor.update({ "system.sta.value": Math.max(0, sta - ctTechSta) });
  }
  // Заявленный до броска Адреналин (корник, стр. 175): +1d6 к урону и −10 Вын за кость (работает и при автоуроне)
  let declaredAdrenaline = 0;
  if (cfg.adrenaline > 0 && actor.type === "character" && game.settings.get("vedmak", "adrenaline")) {
    declaredAdrenaline = Math.min(cfg.adrenaline, actor.system.adrenaline?.value ?? 0);
    if (declaredAdrenaline > 0) {
      const sta = actor.system.sta.value;
      const staCost = declaredAdrenaline * 10;
      if (sta < staCost) notes.push(`Не хватает Вын на адреналин (−${staCost} Вын, обнулена).`);
      await actor.update({
        "system.adrenaline.value": actor.system.adrenaline.value - declaredAdrenaline,
        "system.sta.value": Math.max(0, sta - staCost)
      });
      notes.push(`Адреналин: +${declaredAdrenaline}d6 к урону (−${staCost} Вын).`);
    }
  }
  if (cfg.mod) parts.push({ label: "Модификатор", value: cfg.mod });

  // Высасывание крови: заявка до укуса, d10 — срывается только на критическом провале (1); в Истинной форме — без проверки
  let drain = null;
  if (cfg.drain && drainOption(actor, src)) {
    const free = inTrueForm(actor);
    const r = free ? null : await new Roll("1d10").evaluate();
    drain = { mode: cfg.drain, ok: free || r.total > 1, roll: r?.total ?? null };
    notes.push(free ? "Высасывание крови (Истинная форма, без проверки): при уроне +1d6."
      : drain.ok ? `Высасывание крови: d10 = ${r.total} — при уроне укусом +1d6.` : "Высасывание крови: d10 = 1 — сорвалось.");
  }

  const roll = await performCheck({ actor, title: src.label, parts, luck: cfg.luck, toChat: false });
  // Атака тратит прицеливание, даже если его не отметили
  await clearAim(actor);
  // «Медленно перезаряжающееся» (стр. 72): после выстрела оружие разряжено, нужно действие на перезарядку
  if (src.kind === "weapon" && hasSlowReload(src.item)) {
    if (cfg.firedUnloaded) notes.push("Оружие было разряжено (выстрел по решению ведущего/игрока).");
    await src.item.setFlag("vedmak", "unloaded", true);
    notes.push("Медленная перезарядка: оружие разряжено — требуется действие на перезарядку.");
  }

  // Урон и эффекты вида атаки
  const unarmed = src.kind === "unarmed" || src.kind === "prosthetic";
  // Модификации протеза — строкой; «Лёгкое покрытие» без Надёжности: протез отпадает после удара
  if (src.kind === "prosthetic") {
    if (src.weapon.mods?.length) notes.push(`Модификации: ${src.weapon.mods.join(", ")}.`);
    if (src.fallsOff && typeCfg.damage) {
      await src.item.update({ "system.equipped": false });
      notes.push(`${src.item.name}: без Надёжности протез отпадает после удара — снят.`);
    }
  }
  let damageFormula = src.weapon.damage;
  let damageMult = typeCfg.damage ?? 1;
  let nonLethal = !!(typeCfg.nonLethal || weapon.nonLethal);
  if (unarmed) {
    damageFormula = typeCfg.damage === "kick" ? src.weapon.kick
      : typeCfg.damage === "punch" ? src.weapon.punch
      : (typeof typeCfg.damage === "string" ? typeCfg.damage : "");
    damageMult = typeCfg.mult ?? 1;
    nonLethal = typeCfg.nonLethal ?? true;
  }
  // Хоумрул «Боевые приёмы»: бонусы урона приёмов, хват меча Волка, смертельные безоружные (тип Л), Мордшлаг, усиления брони на руках/ногах
  const ctLethalLight = !!(cfg.ctLethalUnarmed && ctOpt("lethalUnarmed") && (unarmed || cfg.attackType === "pommel" || cfg.attackType === "pommelStrong"));
  if (ctLethalLight) {
    nonLethal = false;
    weapon.damageTypes = ["light"];
    notes.push("Смертельный удар (тип Л — Лёгкий): половинится любым физ. сопротивлением, без эффектов кроме рун.");
  }
  if (cfg.ctMordhau && hasTechnique(actor, "mordhau") && isSwordWeapon(src.item)) {
    weapon.damageTypes = ["bludgeoning"];
    weapon.effects = (weapon.effects ?? []).filter(e => e.key !== "bleeding" && e.key !== "poison");
  }
  if (cfg.ctTwoHandWolf && weapon.wolfVersatile && damageFormula) {
    damageFormula = `${damageFormula} + 1d6`;
  }
  if (isPunchAtk && hasTechnique(actor, "fistFighting") && damageFormula) {
    damageFormula = `${damageFormula} + 2`;
  }
  if (isKickAtk && hasTechnique(actor, "kickTechnique") && damageFormula) {
    damageFormula = `${damageFormula} + 2`;
  }
  if (src.kind === "unarmed" && ctOpt("witcherSetGear")) {
    if (isPunchAtk && weapon.ctArmMeteorite && !weapon.effects.some(e => e.key === "meteorite")) {
      weapon.effects.push({ key: "meteorite", value: "" });
    }
    if (isKickAtk && weapon.ctLegMeteorite && !weapon.effects.some(e => e.key === "meteorite")) {
      weapon.effects.push({ key: "meteorite", value: "" });
    }
    if (isPunchAtk && weapon.ctArmSilver && !weapon.silverDamage) weapon.silverDamage = "1d6";
    if (isKickAtk && weapon.ctLegSilver && !weapon.silverDamage) weapon.silverDamage = "1d6";
  }

  const noDamage = unarmed ? !typeCfg.damage : !damageMult;
  // Эликсиры, мутагены и реликвии: +N к урону физическими атаками (стр. 247)
  const damageBonus = actor.system.derived?.damageBonus ?? 0;
  if (!noDamage && damageFormula && damageBonus && !src.weapon.ram && !typeCfg.fixedDamage) {
    damageFormula = `${damageFormula} ${damageBonus > 0 ? "+" : "-"} ${Math.abs(damageBonus)}`;
  }
  // Ручная правка урона из окна атаки — отдельно от формулы: прибавляется после множителя сильной атаки,
  // как и написано в окне («2d6+2 ×2 + 2»)
  const damageMod = !noDamage && damageFormula ? cfg.damageMod ?? 0 : 0;
  if (damageMod) notes.push(`Правка урона: ${damageMod > 0 ? "+" : "−"}${Math.abs(damageMod)}.`);

  // Разбег верхом или таран: (метры/2, максимум 5 — или 10 с «Копьём наперевес»; галоп — 5)d6 × модификатор веса цели (стр. 171).
  // Плюс эффект оружия «Разбег (+Nd6)» из хоумрула (стр. 9) при атаке с разбега!
  const maxChargeDice = cfg.ctCouchedLance && hasTechnique(actor, "couchedLance") && isSpearOrLance(src.item) ? 10 : 5;
  const chargeDice = cfg.gallop ? Math.max(5, Math.min(maxChargeDice, Math.floor((cfg.chargeMeters ?? 0) / 2) || 5))
    : Math.min(maxChargeDice, Math.floor((cfg.chargeMeters ?? 0) / 2));
  const weightMult = WEIGHT_MODS[cfg.weight]?.mult ?? 1;
  const chargeParts = [];
  if (chargeDice && !noDamage && damageFormula) {
    chargeParts.push(weightMult === 1 ? `${chargeDice}d6` : `floor(${chargeDice}d6 * ${weightMult})`);
  }
  let ctChargeImprovedAP = false;
  if ((cfg.attackType === "charge" || chargeDice > 0) && ctOpt("polearmRebalance") && !noDamage && damageFormula) {
    const chEff = (weapon.effects ?? []).find(e => e.key === "charge");
    const m = String(chEff?.value ?? "").match(/(\d+d\d+)/i);
    if (m) {
      chargeParts.push(m[1]);
      if (/улучш\.\s*пробив/i.test(chEff.value)) ctChargeImprovedAP = true;
    }
  }
  const chargeFormula = chargeParts.join(" + ");

  const fumbleKind = unarmed ? "unarmed" : src.isRanged ? "ranged" : "melee";
  // Обычная невидимость чудовища спадает, когда оно атакует, — но эта атака сделана из невидимости: защита от неё
  // ещё с −3 (защиту бросают после карточки, когда статус уже снят, поэтому признак едет в данных атаки)
  const inv = monsterInvisibility(actor);
  const unveil = inv?.kind === "basic";
  const data = {
    kind: "attack",
    attacker: { actorUuid: actor.uuid, tokenUuid: actor.token?.uuid ?? actorToken(actor)?.document.uuid ?? null, name: actor.name },
    source: { kind: src.kind, itemId: src.item?.id ?? null, key: src.kind === "ram" ? src.key : undefined },
    label: src.label, img: src.img,
    weapon,
    skill: skillKey,
    attackType: cfg.attackType, typeLabel: typeCfg.label, typeHint: typeCfg.hint ?? "",
    aim: cfg.aim, aimLabel,
    band: cfg.band ?? "", bandLabel: src.isRanged ? RANGE_BANDS[cfg.band]?.label ?? "" : "",
    isRanged: src.isRanged,
    damageFormula, damageMult, damageMod, chargeFormula, nonLethal, noDamage, ignoreArmor: !!typeCfg.ignoreArmor, drain,
    declaredAdrenaline,
    fixedLocation: typeCfg.location ?? "",
    chargeDice, weightMult, mounted: !!src.mounted || chargeDice > 0,
    // «Критическое блокирование» Мантикоры: Атака щитом отбрасывает атаковавшего на 4 м и сбивает с ног
    hitText: cfg.perk === "manticore" ? [typeCfg.hit, "Отброшен на 4 м и сбит с ног."].filter(Boolean).join(" ") : typeCfg.hit ?? "",
    hitStatus: cfg.perk === "manticore" ? "prone" : (cfg.ctMordhau && hasTechnique(actor, "mordhau") ? "staggered" : typeCfg.status ?? ""),
    hitStatus2: typeCfg.status2 ?? "",
    hitRemoveStatuses: [...(typeCfg.removeStatuses ?? [])],
    stunSaveMod: typeCfg.stunSave ?? null,
    ctKickAttack: isKickAtk,
    ctLethalLight,
    ctChargeImprovedAP,
    ctMordhau: !!(cfg.ctMordhau && hasTechnique(actor, "mordhau")),
    ctBull: hasTechnique(actor, "bull") && cfg.attackType === "strong",
    ctCombatWrestling: hasTechnique(actor, "combatWrestling") && (skillKey === "brawling" || weapon.category === "smallBlade"),
    tailBalanceSave,
    // СА — сколько обычных атак за действие; у быстрой и сильной её нет
    attackSpeed: actor.type === "monster" && cfg.attackType === "single" ? src.weapon.attackSpeed : null,
    roll,
    fumbleText: roll.fumble ? fumbleText(fumbleKind, roll.fumbleValue) : "",
    fumbleLabel: roll.fumble ? CONFIG.VEDMAK.FUMBLES[fumbleKind].label : "",
    fumble: roll.fumble ? { kind: fumbleKind, value: roll.fumbleValue, itemId: src.item?.id ?? null } : null,
    fumbleAuto: !!(roll.fumble && fumbleEffect(fumbleKind, roll.fumbleValue)),
    targets,
    notes,
    attackerUnseen: unveil && !inv.revealed,
    config: cfg
  };

  if (unveil) notes.push(`${actor.name} атакует и становится видимым.`);
  const card = await postCard({
    template: "systems/vedmak/templates/chat/attack.hbs",
    data: { ...data, hasTargets: targets.length > 0 },
    actor, flags: { attack: data }, rolls: roll.rolls ?? [], messageMode: cfg.messageMode
  });
  if (unveil) await dropInvisibility(actor, "attack");
  // Скрытая атака (ведущему, вслепую, себе) — владельцам цели отдельная карточка с кнопками защиты, без числа атаки
  // (PLAN 4.263): ведущий бросает попадание скрыто, игрок защищается сам
  if (card && HIDDEN_MODES.has(cfg.messageMode) && targets.length) await postDefensePrompt(card, data, targets, actor);
  return card;
}

/** Режимы чата, в которых карточку атаки видит не каждый. */
const HIDDEN_MODES = new Set(["gm", "blind", "self", "gmroll", "blindroll", "selfroll"]);

/**
 * Приглашение защищаться от скрытой атаки: владельцам целей (игрокам) и ведущим. В отметках — копия данных атаки
 * (защита бросается по ней) со ссылкой на настоящую карточку; число атаки на карточке не показано.
 */
async function postDefensePrompt(card, data, targets, actor) {
  const owners = new Set();
  for (const t of targets) {
    const a = resolveActor(t.tokenUuid) ?? resolveActor(t.actorUuid);
    for (const u of game.users) if (!u.isGM && a?.testUserPermission(u, "OWNER")) owners.add(u.id);
  }
  if (!owners.size) return null;
  const whisper = [...owners, ...game.users.filter(u => u.isGM).map(u => u.id)];
  const content = await renderTemplate("systems/vedmak/templates/chat/defense-prompt.hbs", { ...data, hasTargets: true });
  return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content, whisper,
    flags: { vedmak: { attack: { ...data, hidden: true }, defensePrompt: { attackMessageId: card.id } } } });
}

/** Настройка «НИП: дополнительное действие атаки». */
function monsterExtraAction() {
  try { return !!game.settings.get("vedmak", "monsterExtraAction"); } catch { return false; }
}

const ONE_SHOT_SITUATIONS = new Set(["aim1", "aim2", "aim3", "ambush", "quickDraw"]);

/** Повторить атаку с теми же настройками (вторая быстрая атака, СА чудовища). */
export async function repeatAttack(message) {
  const data = message.flags.vedmak?.attack;
  const actor = resolveActor(data?.attacker.tokenUuid) ?? resolveActor(data?.attacker.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Повторить атаку может только её владелец.");
  const src = describeSource(actor, data.source);
  if (!src) return null;
  // Как и первая атака — только тем, что в руках (оружие могли убрать между атаками)
  if ((src.kind === "weapon" || src.kind === "shield") && !(src.kind === "shield" ? src.item?.system.equipped : isReadyWeapon(actor, src.item))) {
    return ui.notifications.warn(`«${src.item?.name ?? src.label}» не в руках — наденьте на вкладке «Снаряжение», тогда можно атаковать.`);
  }
  if (!checkDisabledLimbAttack(actor, src)) return null;
  if (src.kind === "weapon" && isWeaponUnloaded(src.item)) {
    return ui.notifications.warn(`«${src.item.name}» разряжен (Медленная перезарядка) — сначала перезарядите оружие.`);
  }
  const situations = (data.config?.situations ?? []).filter(k => !ONE_SHOT_SITUATIONS.has(k));
  return rollAttack(actor, src, data.targets, {
    ...data.config,
    situations,
    extraAction: false,
    luck: 0,
    adrenaline: 0,
    ctLunge: false,
    ctMordhau: false,
    ctCouchedLance: false,
    drain: "",
    perk: null,
    firedUnloaded: false
  });
}
