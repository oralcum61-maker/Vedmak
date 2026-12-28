// Выполнение атаки: бросок, провал, расход боеприпасов и Вын, перезарядка, публикация карточки и повтор атаки.

import { SKILLS } from "../../config/skills.mjs";
import {
  ATTACK_SITUATIONS, RANGE_BANDS, LOCATIONS_HUMANOID, LOCATIONS_MONSTER, WEIGHT_MODS,
  fumbleText, fumbleEffect, locationsForActor
} from "../../config/combat.mjs";
import { performCheck } from "../../dice/check.mjs";
import { renderTemplate, esc } from "../../util.mjs";
import { statusRollMods, isFrightenedOf } from "../statuses.mjs";
import { weatherAttackParts } from "../../calendar/calendar.mjs";
import { inTrueForm } from "../../character/forms-state.mjs";
import { weaponMount } from "../prosthetics.mjs";
import { aimBonus } from "../aim.mjs";
import { computeNextTurnEcon } from "../combat.mjs";
import { invisibleOpponentPart, monsterInvisibility, dropInvisibility, crushingAttack } from "../monster-traits.mjs";
import { isSnail, GRAB_ATTACKS } from "../../character/snail-school.mjs";
import { SCHOOL_PERKS } from "../../config/school-gear.mjs";
import { playSound } from "../../fx/sounds.mjs";
import { ctEnabled, ctOpt, KICK_AIM_PENALTIES } from "../../config/combat-techniques.mjs";
import {
  hasTechnique, catAimReduction, viperDualBonus, catSetActive,
  hasTwoDifferentWeapons, isSpearOrLance, isSwordWeapon
} from "../combat-techniques.mjs";
import {
  currentTargets, actorToken, resolveActor, postCard, defaultMessageMode, armWoundParts, isReadyWeapon, combatantFor
} from "../common.mjs";
import {
  describeSource, drainOption, schoolWaiveLabel, checkDisabledLimbAttack, suggestBand,
  hasSlowReload, isWeaponUnloaded, usesArm, spendAmmo, withAmmo,
  weaponReachMeters, weaponReachLabel, targetDistance, targetMeleeReach, offhandPenalty
} from "./common.mjs";
import { weaponRunewords, actorRuneword } from "../../crafting/glyphs.mjs";
import { attackDialog } from "./dialog.mjs";
import { treeAttackParts, applyTreeArmorPiercing, treeDamageBonuses, consumeNextAttack, attackClarityOffer } from "../tree-abilities-core.mjs";
import { underwaterBonuses } from "../../crafting/alchemy-triggers.mjs";

/** Ситуационный модификатор атаки с учётом алхимии под водой («Косатка» / «Отвар из жагницы»). */
function attackSituationFor(actor, key) {
  const s = ATTACK_SITUATIONS[key];
  if (!s || key !== "water") return s;
  const uw = underwaterBonuses(actor);
  if (uw.noWaterCombatPenalty) return { ...s, mod: 0, label: `${s.label} — ${uw.sources[0] || "Жагница"}: без штрафа` };
  if (uw.clearSight && s.mod < 0) return { ...s, mod: Math.trunc(s.mod / 2), label: `${s.label} — ${uw.sources[0] || "Косатка"}: штраф ÷2` };
  return s;
}

/** Режимы чата, в которых карточку атаки видит не каждый. */
const HIDDEN_MODES = new Set(["gm", "blind", "self", "gmroll", "blindroll", "selfroll"]);

const ONE_SHOT_SITUATIONS = new Set(["aim1", "aim2", "aim3", "ambush", "quickDraw"]);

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

/** Бросок атаки и карточка. */
export async function rollAttack(actor, src, targets, cfg) {
  // Проверка Мордшлага (только сильная атака) и достаточности Выносливости ДО расхода боеприпасов и любых обновлений
  const perk = cfg.perk ? SCHOOL_PERKS[cfg.perk] ?? null : null;
  const catDisc = catSetActive(actor);
  const eCost = cfg.extraAction && !perk ? (catDisc ? 2 : 3) : 0;
  const wantsMordhau = !!(cfg.ctMordhau && hasTechnique(actor, "mordhau") && isSwordWeapon(src.item));
  const useMordhau = wantsMordhau && cfg.attackType === "strong";
  if (wantsMordhau && !useMordhau) {
    ui.notifications?.warn?.("Мордшлаг выполняется только сильной атакой — приём не применён.");
  }
  const useLunge = !!(cfg.ctLunge && hasTechnique(actor, "lunge"));
  const useCouchedLance = !!(cfg.ctCouchedLance && hasTechnique(actor, "couchedLance") && isSpearOrLance(src.item));
  const ctTechSta = (useMordhau ? 1 : 0) + (useLunge ? 3 : 0) + (useCouchedLance ? 3 : 0);
  const declaredAdrenaline = cfg.adrenaline > 0 && actor.type === "character" && game.settings.get("vedmak", "adrenaline")
    ? Math.min(cfg.adrenaline, actor.system.adrenaline?.value ?? 0) : 0;
  const rwAdren = weaponRunewords(src.weapon).find(r => r.fx.adrenalineStaCost)
    ?? actorRuneword(actor, "adrenalineStaCost");
  const adrenStaPerDie = rwAdren?.fx.adrenalineStaCost ?? 10;
  const adrenStaCost = declaredAdrenaline * adrenStaPerDie;
  // Способность древа с ценой в Вын («Двуручник» — 10)
  const treeSta = Number((src.types[cfg.attackType] ?? Object.values(src.types)[0])?.staCost) || 0;
  const totalStaCost = eCost + ctTechSta + adrenStaCost + treeSta;
  const curSta = Number(actor.system.sta?.value ?? 0);
  if (totalStaCost > 0 && (actor.system.sta?.max ?? 0) > 0 && curSta < totalStaCost) {
    ui.notifications.warn(`${actor.name}: недостаточно Выносливости (нужно ${totalStaCost}, есть ${curSta}).`);
    return null;
  }

  const spent = await spendAmmo(actor, src, cfg.ammoId);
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
  // Способность древа вместо навыка: у вида атаки («Двуручник», «Прямо в глаз»…) или у источника («Удар сверху»)
  const ability = typeCfg.ability ?? (typeCfg.skill ? null : src.ability);
  const stat = actor.system.stats[ability?.stat ?? SKILLS[skillKey].stat];

  const parts = [{ label: stat.label, value: stat.effective, always: true }];
  if (ability) {
    // Способность древа профессии вместо навыка («Удар сверху»): параметр + уровень, ранения — ко всем действиям
    parts.push({ label: ability.label, value: ability.value, always: true });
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
  // «Ловящий лезвия» (корник / дополнения): +2 к Разоружению
  if (!src.isRanged && (weapon.effects ?? []).some(e => e.key === "bladeCatcher") && cfg.attackType === "disarm") {
    parts.push({ label: `${weapon.name}: Ловящий лезвия`, value: 2 });
  }
  // Базовый парный бой корника: неосновная рука (−3, с учётом перков/приёмов); не суммируем с «Парным оружием» (dual уже даёт −3)
  if (cfg.offhand && cfg.attackType !== "dual") {
    const oh = offhandPenalty(actor);
    if (oh.value) {
      parts.push({ label: oh.reason ? `Неосновная рука (${oh.reason})` : "Неосновная рука", value: oh.value });
    } else {
      parts.push({ label: `Неосновная рука: ${oh.reason} — без штрафа`, value: 0, always: true });
    }
  }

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
      // «Мёртвый глаз» Ловчего (PLAN 4.355): без штрафа части тела
      if (typeCfg.tree?.noAimPenalty && pen < 0) pen = 0;
      parts.push({ label: `Прицельно: ${loc.label}${typeCfg.tree?.noAimPenalty ? " (Мёртвый глаз — без штрафа)" : ""}`, value: pen, always: true });
      aimLabel = loc.label;
    }
  }
  // Дистанция
  if (src.isRanged && cfg.band && RANGE_BANDS[cfg.band]) {
    parts.push({ label: `Дистанция: ${RANGE_BANDS[cfg.band].label}`, value: RANGE_BANDS[cfg.band].mod });
  }
  for (const key of cfg.situations ?? []) {
    const s = attackSituationFor(actor, key);
    if (s) parts.push({ label: s.label, value: s.mod, always: key === "water" && !s.mod });
  }
  // «Взгляд охотника» (Браконьер / Охотник): прицеливание свыше 3 раундов отдельным слагаемым (не действует при Быстром выхватывании)
  const hunterAim = !cfg.situations?.includes("quickDraw") && !cfg.situations?.some(k => /^aim\d$/.test(k))
    ? Math.max(0, Math.floor(Number(cfg.hunterAimBonus) || 0))
    : 0;
  if (hunterAim > 3) {
    parts.push({ label: `Прицеливание (${hunterAim} р., Взгляд охотника)`, value: hunterAim });
  }
  // Способности древа: «Тактическое преимущество» против цели, «Максимальная дистанция» против штрафа дистанции
  parts.push(...treeAttackParts(actor, target0, {
    isRanged: src.isRanged, bandMod: src.isRanged && cfg.band ? RANGE_BANDS[cfg.band]?.mod ?? 0 : 0, skill: skillKey
  }));
  // Бонус к следующей атаке («Верхний рубящий», «Слабое место», PLAN 4.355) — забирается этой атакой
  const nextBuff = await consumeNextAttack(actor, { isRanged: src.isRanged, aimed: !!cfg.aim });
  if (nextBuff) parts.push(...nextBuff.parts);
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
  if (cfg.reactionLabel) notes.push(`Боевой приём-реакция: ${cfg.reactionLabel}.`);
  if (Array.isArray(cfg.extraNotes)) for (const n of cfg.extraNotes) if (n) notes.push(n);
  // Досягаемость ближнего боя (2 / 3 / 4 м): предупреждение при превышении дистанции и подсказка преимущества
  if (!src.isRanged) {
    const baseReach = weaponReachMeters(weapon);
    const effReach = baseReach + (useLunge ? 1 : 0);
    const dist = targetDistance(actor, targets);
    const gridLimit = canvas.grid?.distance ?? 2;
    const effLimit = effReach > 1 ? effReach : Math.max(effReach, gridLimit);
    if (dist !== null && dist > effLimit) {
      notes.push(`Досягаемость (${effReach} м): до цели ${Math.round(dist * 10) / 10} м — цель дальше досягаемости оружия.`);
    } else if (baseReach > 1) {
      const foeReach = target0 ? targetMeleeReach(target0) : 0;
      const rLabel = weapon.reachLabel || weaponReachLabel(weapon) || `${effReach} м`;
      if (foeReach > 0 && effReach > foeReach) {
        notes.push(`Досягаемость: ${rLabel} против ${foeReach} м у цели — преимущество дистанции.`);
      } else {
        notes.push(`Досягаемость: ${rLabel}.`);
      }
    }
  }
  const hasEntangling = (weapon.effects ?? []).some(e => e.key === "entangling");
  const entangleNote = "Опутывающее: при попадании цель обездвижена до освобождения (Атлетика/Ловкость).";
  if (hasEntangling) notes.push(entangleNote);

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
  if (perk) notes.push(`${perk.label} (${perk.armor.toLowerCase()}): без дополнительных штрафов и траты Вын.`);
  if (cfg.extraAction && !perk) {
    const eMod = catDisc ? -2 : -3;
    parts.push({ label: catDisc ? "Доп. действие (Комплект Кота)" : "Доп. действие", value: eMod });
    notes.push(`Потрачено ${eCost} Вын на дополнительное действие.`);
  }
  // Заметки по боевым приёмам (Мордшлаг 1, Выпад 3, Копьё наперевес 3)
  if (useMordhau) {
    notes.push("Мордшлаг (1 Вын): дробящий урон и ошеломление при попадании (без кровотечения и яда).");
  }
  if (useLunge) {
    notes.push("Выпад (3 Вын, без перемещения): досягаемость атаки увеличена на +1 м.");
  }
  if (useCouchedLance) {
    notes.push("Копьё наперевес (3 Вын): предел разбега до 10d6. При попадании — доп. действие Верховая езда СЛ 18, иначе копьё вырывается и теряет надёжность.");
  }
  if (treeSta) notes.push(`${typeCfg.label}: потрачено ${treeSta} Вын.`);
  if (declaredAdrenaline > 0) {
    notes.push(`Адреналин: +${declaredAdrenaline}d6 к урону (−${adrenStaCost} Вын${rwAdren ? `, ${rwAdren.name}` : ""}).`);
  }
  // Объединяем расход Вын/Адреналина, сброс прицеливания и отметку экономики хода в один запрос actor.update
  const actorPatch = {};
  if (totalStaCost > 0) actorPatch["system.sta.value"] = Math.max(0, Number(actor.system.sta?.value ?? 0) - totalStaCost);
  if (declaredAdrenaline > 0) actorPatch["system.adrenaline.value"] = Math.max(0, (actor.system.adrenaline?.value ?? 0) - declaredAdrenaline);
  if (actor.getFlag("vedmak", "aim")) actorPatch["flags.vedmak.aim"] = _del;
  const activeCombat = game.combat?.started ? game.combat : null;
  if (activeCombat && actor.isOwner && combatantFor(actor)) {
    const isFreePerk = Boolean(cfg.perk || cfg.reactionLabel);
    const atkSpeed = actor.type === "monster" && cfg.attackType === "single" ? Number(src.weapon.attackSpeed) || 0 : 0;
    let seriesMax = 0, seriesLabel = "";
    if (!isFreePerk) {
      if (atkSpeed > 1) { seriesMax = atkSpeed; seriesLabel = `СА ${atkSpeed}`; }
      else if (["fast", "dual", "beatStrike"].includes(cfg.attackType)) {
        seriesMax = 2;
        seriesLabel = cfg.attackType === "dual" ? "Парное оружие" : "Быстрая атака";
      } else if (src.kind === "unarmed" && (cfg.attackType === "punch" || cfg.attackType === "kick")) {
        seriesMax = 2;
        seriesLabel = "Быстрая атака";
      }
    }
    const nextEcon = computeNextTurnEcon(actor, activeCombat, {
      markAction: !isFreePerk && !cfg.extraAction,
      markExtra: !isFreePerk && Boolean(cfg.extraAction),
      seriesMax,
      seriesLabel
    });
    if (nextEcon) actorPatch["flags.vedmak.turnEcon"] = nextEcon;
  }
  if (Object.keys(actorPatch).length) await actor.update(actorPatch);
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
  // «Медленно перезаряжающееся» (стр. 72): после выстрела оружие разряжено, нужно действие на перезарядку
  const wasLoaded = Boolean(src.kind === "weapon" && hasSlowReload(src.item) && !isWeaponUnloaded(src.item) && !cfg.firedUnloaded);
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
    // «Крепче стали» Кулачного бойца: кулаки и ноги бьют по ПЗ
    if (src.weapon.treeSteelFists) nonLethal = false;
  }
  // Хоумрул «Боевые приёмы»: бонусы урона приёмов, хват меча Волка, смертельные безоружные (тип Л), Мордшлаг, удар навершием, усиления брони на руках/ногах
  const isPommel = cfg.attackType === "pommel" || cfg.attackType === "pommelStrong";
  const ctLethalLight = !!(cfg.ctLethalUnarmed && ctOpt("lethalUnarmed") && (unarmed || isPommel));
  if (ctLethalLight) {
    nonLethal = false;
    weapon.damageTypes = ["light"];
    notes.push("Смертельный удар (тип Л — Лёгкий): половинится любым физ. сопротивлением, без эффектов кроме рун.");
  }
  if (isPommel) {
    if (!ctLethalLight) weapon.damageTypes = ["bludgeoning"];
    weapon.silverDamage = "";
    weapon.coat = null;
    const pommelStrip = new Set(["bleeding", "poison", "armorPiercing", "improvedAP", "ablating"]);
    weapon.effects = (weapon.effects ?? []).filter(e => !pommelStrip.has(e.key));
  }
  if (useMordhau) {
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

  // Способности древа: свой урон («Прямо в глаз» — 2d6), пробивание («Двуручник»), «Ярость» отравленного ведьмака
  if (typeCfg.formula && !unarmed) damageFormula = typeCfg.formula;
  if (typeCfg.tree?.ap && damageFormula) {
    const ap = applyTreeArmorPiercing(weapon, damageFormula);
    damageFormula = ap.formula;
    notes.push(ap.note);
  }
  if (damageFormula && !typeCfg.fixedDamage) {
    for (const b of treeDamageBonuses(actor, { isRanged: src.isRanged, itemId: src.item?.id ?? null })) {
      damageFormula = `${damageFormula} + ${b.value}`;
      notes.push(b.note);
    }
  }
  if (nextBuff) {
    if (nextBuff.formula && damageFormula) damageFormula = `${damageFormula} + ${nextBuff.formula}`;
    if (nextBuff.mult !== 1) damageMult *= nextBuff.mult;
    notes.push(nextBuff.note);
  }
  // «Шквал» Варвара и подобные: доп. атака с уменьшенным вдвое уроном
  if (cfg.treeHalf) { damageMult *= 0.5; notes.push("Урон вдвое меньше (дополнительная атака способности)."); }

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
    // «Критическое блокирование» Мантикоры: Атака щитом отбрасывает атаковавшего на 4 м и сбивает с ног;
    // «Опутывающее»: при попадании накладывает «Обездвижен»
    hitText: (() => {
      const base = cfg.perk === "manticore" ? [typeCfg.hit, "Отброшен на 4 м и сбит с ног."].filter(Boolean).join(" ") : (typeCfg.hit ?? "");
      return hasEntangling && !/опутыва/i.test(base) ? [base, entangleNote].filter(Boolean).join(" ") : base;
    })(),
    ...(() => {
      const primary = cfg.perk === "manticore" ? "prone" : (useMordhau ? "staggered" : (typeCfg.status ?? ""));
      let hitStatus = primary || (hasEntangling ? "immobilized" : "");
      const rawSecond = typeCfg.status2 ?? "";
      let hitStatus2 = rawSecond || (hasEntangling && hitStatus !== "immobilized" ? "immobilized" : "");
      if (nextBuff?.status) {
        if (!hitStatus) hitStatus = nextBuff.status;
        else if (!hitStatus2 && nextBuff.status !== hitStatus) hitStatus2 = nextBuff.status;
      }
      return { hitStatus, hitStatus2 };
    })(),
    hitRemoveStatuses: [...(typeCfg.removeStatuses ?? [])],
    // Длительность состояния от попадания («Прямо в глаз» — ослеплён на уровень раундов) и признаки способности древа
    hitStatusRounds: Number(typeCfg.statusRounds) || 0,
    tree: typeCfg.tree ? { ...typeCfg.tree } : null,
    stunSaveMod: typeCfg.stunSave ?? null,
    ctKickAttack: isKickAtk,
    ctLethalLight,
    ctChargeImprovedAP,
    ctMordhau: useMordhau,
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
    treeClarity: attackClarityOffer(actor, src.item?.id ?? null, roll),
    targets,
    notes,
    attackerUnseen: unveil && !inv.revealed,
    // «Сокрушающая сила» (стр. 299): защита и износ смотрят на этот признак в данных атаки
    crushing: actor.type === "monster" ? crushingAttack(actor, src) : null,
    config: cfg,
    // Метаданные для полного отката атаки ведущим (PLAN 4.363)
    undoMeta: {
      staSpent: totalStaCost,
      ammoConsumed: Boolean(spent?.consumed),
      ammoItemId: spent?.consumed ? (spent?.item?.id ?? (spent?.thrown ? src.item?.id ?? null : null)) : null,
      weaponItemId: src.item?.id ?? null,
      wasLoaded,
      setUnloaded: wasLoaded,
      droppedInvis: Boolean(unveil),
      luckSpent: Number(cfg.luck) || 0,
      adrenSpent: declaredAdrenaline
    }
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
  // Набранное прицеливание по этой цели — отмеченным пунктом «Прицеливание N раунд(а)» или «Взглядом охотника» (> 3)
  const aimed = aimBonus(actor, targets[0]?.tokenUuid ?? null);
  let situations = [...(opts.situations ?? [])];
  // Заявленное в трекере «Быстрое выхватывание» (стр. 153): −3 к атаке, бонусы прицеливания не действуют
  const combat = game.combat?.started ? game.combat : null;
  const cb = combatantFor(actor);
  if (cb && cb.getFlag("vedmak", "quickDraw")?.round === combat.round && !situations.includes("quickDraw")) situations.push("quickDraw");
  let hunterAimBonus = 0;
  if (situations.includes("quickDraw")) {
    situations = situations.filter(k => !/^aim\d$/.test(k));
  } else if (aimed > 3 && !situations.some(k => /^aim\d$/.test(k))) {
    hunterAimBonus = aimed;
  } else if (aimed > 0 && !situations.some(k => /^aim\d$/.test(k))) {
    situations.push(`aim${aimed}`);
  }
  // «Страх»: −3 к атакам против источника страха (или всех целей, если источник не указан) — работает и при skipDialog
  const firstTarget = resolveActor(targets[0]?.tokenUuid ?? targets[0]?.actorUuid);
  if (isFrightenedOf(actor, firstTarget) && !situations.includes("frightened")) situations.push("frightened");
  let cfg = {
    attackType: opts.attackType ?? src.defaultType, aim: opts.aim ?? "", band: opts.band,
    chargeMeters: opts.chargeMeters ?? 0, gallop: !!opts.gallop, weight: opts.weight ?? "light",
    situations, hunterAimBonus, extraAction: !!opts.extraAction, mod: opts.mod ?? 0,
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
    offhand: !!opts.offhand,
    treeHalf: !!opts.treeHalf,
    messageMode: opts.messageMode ?? defaultMessageMode()
  };

  const suggested = suggestBand(actor, src, targets);
  cfg.band ??= suggested.band === "beyond" ? "extreme" : suggested.band;

  if (!opts.skipDialog) {
    cfg = await attackDialog(actor, src, targets, cfg, suggested);
    if (!cfg) return null;
  }
  // Бесплатный приём свойства брони школы (school-perk-actions.mjs) и реакции приёмов: окно возвращает свои настройки — признаки сверху
  if (opts.perk) cfg.perk = opts.perk;
  if (opts.reactionLabel) cfg.reactionLabel = opts.reactionLabel;
  if (opts.extraNotes?.length) cfg.extraNotes = opts.extraNotes;
  if (opts.treeHalf) cfg.treeHalf = true;
  if (firedUnloaded) cfg.firedUnloaded = true;
  return rollAttack(actor, src, targets, cfg);
}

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
    hunterAimBonus: 0,
    extraAction: false,
    luck: 0,
    adrenaline: 0,
    ctLunge: false,
    ctMordhau: false,
    ctCouchedLance: false,
    drain: "",
    perk: null,
    reactionLabel: "",
    extraNotes: [],
    firedUnloaded: false
  });
}
