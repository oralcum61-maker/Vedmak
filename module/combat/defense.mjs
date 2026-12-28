// Защита от атаки из карточки: уклонение, изменение позиции, блок, парирование, против СЛ (стр. 164).

import { SKILLS } from "../config/skills.mjs";
import { DEFENSE_TYPES, DEFENSE_SITUATIONS, SIZE_MODS, RANGE_BANDS, CRIT_LEVELS, critLevelFor, fumbleText, fumbleEffect } from "../config/combat.mjs";
import { performCheck } from "../dice/check.mjs";
import { treeDefenseParts, crippleOutcome, ignoreBlowOffer, treeLevel, defenseTreeOffers, rageOn } from "./tree-abilities-core.mjs";
import { underwaterBonuses } from "../crafting/alchemy-triggers.mjs";

/** «Гелиотроп» Ведьмака против магии (PLAN 4.354): уровень или 0. */
const heliotropeLevel = actor => treeLevel(actor, "Гелиотроп", ["witcher"]);

/** «Дикие инстинкты» Варвара против магии: уровень или 0. */
const wildInstinctsLevel = actor => treeLevel(actor, "Дикие инстинкты", ["barbarian"]);

/** Атакующий по данным атаки (для поправок против него). */
const attackerOf = attack => attack ? (resolveActor(attack.attacker?.tokenUuid) ?? resolveActor(attack.attacker?.actorUuid)) : null;
import { bindDialog, commonFields, foldState, readCommon } from "../dice/dialog-ui.mjs";
import { renderTemplate } from "../util.mjs";
import { statusRollMods } from "./statuses.mjs";
import { invisibleOpponentPart } from "./monster-traits.mjs";
import { igniSlime } from "../character/snail-school.mjs";
import { witcherSchools } from "../config/character.mjs";
import { magicFumble } from "../config/magic.mjs";
import {
  resolveActor, fallbackDefender, combatantFor, asGM, postCard, defaultMessageMode, armWoundParts, markDone, allowRepeat,
  isReadyWeapon, doneKey
} from "./common.mjs";
import { prostheticStrike, equippedProstheses, wearProsthesis, wearLine, fireProstheses, isFireAttack } from "./prosthetics.mjs";
import { glyphFlag } from "../crafting/glyphs.mjs";
import { weaponRunewords, actorRuneword } from "../crafting/glyphs.mjs";
import { schoolPerkOutcome } from "./school-perks.mjs";
import { ctEnabled, ctOpt } from "../config/combat-techniques.mjs";
import {
  hasTechnique, catSetActive, wolfSetActive, hasWeaponAndShield,
  checkRepositionAllowed, recordReposition, spendReaction, defenseReactionOffers,
  reactionState, openReactionDialog
} from "./combat-techniques.mjs";

/** Обстоятельство защиты с учётом глифов и алхимии («Вращение», «Косатка» / «Отвар из жагницы»). */
function situationFor(actor, key) {
  const sit = DEFENSE_SITUATIONS[key];
  if (key === "unseen") {
    const glyph = glyphFlag(actor, "noUnseen");
    return glyph ? { ...sit, mod: 0, label: `${sit.label} — ${glyph}: без штрафа` } : sit;
  }
  if (key === "water") {
    const uw = underwaterBonuses(actor);
    if (uw.noWaterCombatPenalty) return { ...sit, mod: 0, label: `${sit.label} — ${uw.sources[0] || "Жагница"}: без штрафа` };
    if (uw.clearSight && sit.mod < 0) return { ...sit, mod: Math.trunc(sit.mod / 2), label: `${sit.label} — ${uw.sources[0] || "Косатка"}: штраф ÷2` };
  }
  return sit;
}

/** Снимает ли школа ведьмака штраф парирования щитом («Мастер щита» Мантикоры, своя школа с этим waive). */
function shieldParryWaived(actor) {
  if (actor.type !== "character") return false;
  return !!witcherSchools()[actor.system.details?.school]?.waive?.includes("shieldParry");
}

/** Сломан ли щит или оружие: надёжность кончилась — блок пишет «сломан, больше не защищает». */
const isBroken = i => { const r = i.system.reliability; return r?.max > 0 && r.value <= 0; };

/** Бонус к Парированию от свойства оружия «Парирующее» (+1 по умолчанию или значение эффекта). */
function parryingBonus(entry) {
  const wep = entry?.item;
  if (!wep || entry.shield || entry.prosthetic) return 0;
  const eff = wep.system?.effect?.("parrying") ?? (wep.system?.effects ?? []).find(e => e.key === "parrying");
  if (!eff) return 0;
  const n = Number(eff.value);
  if (Number.isFinite(n) && n !== 0) return Math.abs(n);
  const parsed = parseInt(String(eff.value ?? "").replace(/[−–]/g, "-").replace(/[^\d-]/g, ""), 10);
  return Number.isFinite(parsed) && parsed !== 0 ? Math.abs(parsed) : 1;
}

/** Есть ли у оружия свойство «Ловящий лезвия». */
function hasBladeCatcher(entry) {
  const wep = entry?.item;
  if (!wep || entry.shield || entry.prosthetic) return false;
  return !!(wep.system?.effect?.("bladeCatcher") ?? (wep.system?.effects ?? []).find(e => e.key === "bladeCatcher"));
}

/** Готовое несломанное ближнее оружие с рунным словом «Отражение» (отбивание снарядов −6 или +2 к «Отбиванию стрел»). */
function deflectRuneword(actor) {
  const hit = actorRuneword(actor, "deflect");
  if (!hit?.weapon || hit.weapon.system?.isRanged || !isReadyWeapon(actor, hit.weapon) || isBroken(hit.weapon)) return null;
  return hit;
}

/** Чем можно блокировать или парировать. */
function defenseItems(actor, attack, defense) {
  const out = [];
  if (defense === "block" || defense === "parry") {
    for (const s of actor.itemTypes.armor.filter(i => i.system.isShield && i.system.equipped && !isBroken(i))) {
      const useSword = s.system.weightClass === "light" && hasTechnique(actor, "swordAndBuckler")
        && (actor.system.skills?.swordsmanship?.base ?? 0) >= (actor.system.skills?.melee?.base ?? 0);
      const sk = useSword ? "swordsmanship" : "melee";
      out.push({ id: s.id, label: `${s.name} (щит, ${SKILLS[sk]?.label ?? "Ближний бой"})`, skill: sk, shield: true, item: s });
    }
    if (!(defense === "block" && attack.isRanged)) {
      // Блокируют и парируют тем, что в руках
      const weapons = actor.itemTypes.weapon.filter(w => !w.system.isRanged && isReadyWeapon(actor, w) && !isBroken(w));
      for (const w of weapons) out.push({ id: w.id, label: `${w.name} (${SKILLS[w.system.skill]?.label ?? ""})`, skill: w.system.skill, item: w });
      // Протез с протезным покрытием — блок и парирование Борьбой («Лавка Клауса и Нострадамуса»)
      for (const p of equippedProstheses(actor)) {
        const rel = prostheticStrike(actor, p.id)?.reliability;
        if (rel?.value > 0) out.push({ id: p.id, label: `${p.name} (протез, Борьба)`, skill: "brawling", item: p, prosthetic: true });
      }
    }
    if (defense === "block" && attack.isRanged && isFireAttack(attack)) {
      for (const p of fireProstheses(actor)) {
        out.push({ id: p.id, label: `${p.name} (протез против огня, Борьба)`, skill: "brawling", item: p, prosthetic: true });
      }
    }
  }
  return out;
}

/** Уровень навыка профессии «Отбивание стрел» (ведьмак, ветвь «Убийца»); 0 — навыка нет. */
export function deflectLevel(actor) {
  const prof = actor.itemTypes?.profession?.[0];
  for (const b of prof?.system.branches ?? []) for (const a of b.abilities) if (a.name === "Отбивание стрел") return a.value ?? 0;
  return 0;
}

/** Есть ли в руках оружие ближнего боя: отбивать снаряд голыми руками нельзя. */
const hasMeleeInHand = actor => actor.itemTypes.weapon.some(w => !w.system.isRanged && isReadyWeapon(actor, w) && !isBroken(w));

/** Защиты, которые делаются рукой с оружием или щитом: к ним идёт штраф ран руки. */
const ARM_DEFENSES = ["block", "parry", "brawlBlock", "deflect"];

/**
 * Ограничения защиты (стр. 164) — одни и те же для кнопки, окна и итога окна.
 * Стрелы, болты и метательное не парируют — снаряд отбивает только ведьмак навыком «Отбивание стрел»; без оружия
 * (щита, протеза) не парируют вовсе (решения автора 10.10); дистанционную атаку блокируют только щитом;
 * «Блокирование» без оружия и щита — блок рукой (Борьба).
 * @returns {{error: string}|{defense: string, items: object[]}}
 */
function resolveDefense(actor, attack, defense) {
  if (defense === "dispel") {
    if (!attack.spell) return { error: "Рассеять можно только магию." };
    if (!knowsDispel(actor)) return { error: `${actor.name} не знает заклинания «Рассеивание».` };
    const cost = dispelCost(attack);
    if ((actor.system.sta?.value ?? 0) < cost) return { error: `Рассеивание стоит ${cost} Вын — у ${actor.name} столько нет.` };
    return { defense, items: [] };
  }
  if (defense === "heliotrope") {
    if (!attack.spell) return { error: "«Гелиотроп» — только против заклинания, инвокации или порчи." };
    if (!heliotropeLevel(actor)) return { error: `У ${actor.name} нет способности «Гелиотроп».` };
    const cost = dispelCost(attack);
    if ((actor.system.sta?.value ?? 0) < cost) return { error: `Гелиотроп стоит ${cost} Вын — у ${actor.name} столько нет.` };
    return { defense, items: [] };
  }
  if (defense === "wildInstincts") {
    if (!attack.spell) return { error: "«Дикие инстинкты» — только против заклинания, инвокации или порчи." };
    if (!wildInstinctsLevel(actor)) return { error: `У ${actor.name} нет способности «Дикие инстинкты».` };
    return { defense, items: [] };
  }
  if (defense === "parry" && attack.isRanged) return { error: "Снаряд не парируют: стрелу, болт или метательное отбивает только ведьмак «Отбиванием стрел»." };
  // «Сокрушающая сила» чудовища (стр. 299): такой удар не парируют (у сильвана — не блокируют)
  if (defense === "parry" && attack.crushing?.noParry) return { error: `Удар «${attack.label ?? "чудовища"}» не парируют: сокрушающая сила.` };
  if ((defense === "block" || defense === "brawlBlock") && attack.crushing?.noBlock) return { error: `Удар «${attack.label ?? "чудовища"}» не блокируют: сокрушающая сила.` };
  if (defense === "deflect") {
    if (!attack.isRanged || attack.spell) return { error: "«Отбивание стрел» — только против летящего снаряда." };
    const rwDeflect = deflectRuneword(actor);
    if (!(deflectLevel(actor) > 0) && !rwDeflect) return { error: `У ${actor.name} нет навыка «Отбивание стрел».` };
    if (!hasMeleeInHand(actor)) return { error: "Отбить снаряд можно только оружием в руке." };
    return { defense, items: [] };
  }
  if (defense === "reposition" && ctEnabled()) {
    const rep = checkRepositionAllowed(actor);
    if (!rep.ok) return { error: rep.error };
  }
  if (defense === "brawlBlock" && attack.isRanged) return { error: "Дистанционную атаку можно блокировать только щитом." };
  const items = defenseItems(actor, attack, defense);
  if (defense === "parry" && !items.length) return { error: "Без оружия парировать нельзя." };
  if (defense === "block" && !items.length) {
    if (attack.isRanged) return { error: "Дистанционную атаку можно блокировать только щитом." };
    return { defense: "brawlBlock", items: [] };
  }
  return { defense, items };
}

/** Знает ли защищающийся «Рассеивание» (стр. 102). */
export const knowsDispel = actor => !!actor?.items?.some(i => i.type === "spell" && i.name === "Рассеивание");
/** Карточка настоящей атаки: приглашение защищаться от скрытой атаки ссылается на неё (PLAN 4.263). */
const realAttackId = message => message.flags.vedmak?.defensePrompt?.attackMessageId ?? message.id;
/** Число атаки для защищающегося: у скрытой — «?». */
const shownTotal = attack => (attack.hidden ? "?" : attack.roll.total);

/** Цена Рассеивания: половина Вын, потраченной на рассеиваемое заклинание (не меньше 1). */
const dispelCost = attack => Math.max(1, Math.floor((attack.spell?.cost ?? 0) / 2));

/** Защиты, которые этот клиент прямо сейчас бросает («атака:цель»): автоматика и Shift-клик не создадут две карточки разом. */
const rollingDefense = new Set();

/** Есть ли уже карточка защиты этой цели от этой атаки. Поиск по чату, а не отметка: её может не быть без ведущего. */
function priorDefense(message, defender) {
  const attackId = realAttackId(message);
  const same = d => (defender.tokenUuid && d?.tokenUuid ? d.tokenUuid === defender.tokenUuid : d?.actorUuid === defender.actorUuid);
  const msgs = game.messages.contents;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.id === attackId) break;
    const def = m.flags.vedmak?.defense;
    if (def?.attackMessageId === attackId && !def.reverted && same(def.defender)) return true;
  }
  return false;
}

/**
 * Защититься от атаки из сообщения.
 * @param {ChatMessage} message — карточка атаки
 * @param {object} target — {tokenUuid, actorUuid, name} или пусто (выделенный токен)
 * @param {string} defense — ключ DEFENSE_TYPES или "none"
 * @param {object} [opts] — {skipDialog, messageMode, auto}; messageMode — когда карточку создаёт клиент ведущего за НИП:
 *   режим чата ведущего для неё не годится
 */
export async function defend(message, target, defense, { skipDialog = false, messageMode, auto = false, treeOcelotRebound = false } = {}) {
  const attack = message?.flags?.vedmak?.attack;
  if (!attack) return null;
  const info = target?.tokenUuid || target?.actorUuid ? target : fallbackDefender();
  const actor = resolveActor(info?.tokenUuid) ?? resolveActor(info?.actorUuid);
  if (!actor) return ui.notifications.warn("Выделите токен защищающегося.");
  if (!actor.isOwner) return ui.notifications.warn(`Защищаться за «${actor.name}» может только его владелец или ведущий.`);

  const defender = { actorUuid: actor.uuid, tokenUuid: info.tokenUuid ?? actor.token?.uuid ?? null, name: actor.name, img: info.img ?? actor.img };
  if (attack.spell && !attack.spell.works) return ui.notifications.warn("Магия не сработала — защищаться не от чего.");
  // Одна защита цели от одной атаки: повторная — только ведущим и с подтверждением
  const rollKey = `${realAttackId(message)}:${doneKey(defender.tokenUuid ?? defender.actorUuid)}`;
  const repeated = priorDefense(message, defender);
  if (auto && (repeated || rollingDefense.has(rollKey))) return null;
  if (skipDialog && rollingDefense.has(rollKey)) return null;
  if (repeated && !(await allowRepeat(`${actor.name} уже защищался от этой атаки.`))) return null;
  const mode = messageMode ?? defaultMessageMode();
  if (defense === "none") return defendAgainstDC(message, attack, actor, defender, { skipDialog, messageMode: mode, repeated, rollKey });
  if (defense === "auto") {
    if (rollingDefense.has(rollKey)) return null;
    rollingDefense.add(rollKey);
    try { return await defendAuto(message, attack, actor, defender, { messageMode: mode }); }
    finally { rollingDefense.delete(rollKey); }
  }
  if (defense === "willx3") {
    const dc = actor.system.stats.will.effective * 3;
    return defendAgainstDC(message, attack, actor, defender, { skipDialog: true, dc, label: `Воля ×3 (${dc})`, messageMode: mode, repeated, rollKey });
  }

  // Ограничения защиты (стр. 164)
  let check = resolveDefense(actor, attack, defense);
  if (check.error) return ui.notifications.warn(check.error);
  defense = check.defense;
  let items = check.items;

  // Проверка Выносливости за дополнительную защиту / Рассеивание до открытия окна и броска
  const preCost = defenseCostInfo(actor);
  const preNeed = (defense === "dispel" || defense === "heliotrope" ? dispelCost(attack) : 0) + (!treeOcelotRebound && preCost.combatant ? preCost.cost : 0);
  if (preNeed > 0 && (actor.system.sta?.max ?? 0) > 0 && (actor.system.sta?.value ?? 0) < preNeed) {
    return ui.notifications.warn(`${actor.name}: недостаточно Выносливости для защиты (нужно ${preNeed}, есть ${actor.system.sta?.value ?? 0}).`);
  }

  let cfg = { defense, itemId: items[0]?.id ?? "", situations: [], outnumbered: 1, mod: 0, luck: 0, messageMode: mode };
  if (!skipDialog) {
    cfg = await defenseDialog(actor, attack, cfg, items);
    if (!cfg) return null;
    // Пока окно было открыто, защиту могла бросить автоматика боя (защита НИП сама) — спросить снова
    if (!repeated && (priorDefense(message, defender) || rollingDefense.has(rollKey))
      && !(await allowRepeat(`${actor.name} уже защищался от этой атаки.`))) return null;
    // Итог окна — через те же ограничения: предмет в окне общий для блока и парирования
    check = resolveDefense(actor, attack, cfg.defense);
    if (check.error) return ui.notifications.warn(check.error);
    cfg.defense = check.defense;
    items = check.items;
    if (!items.some(i => i.id === cfg.itemId)) {
      if (cfg.itemId && items.length) ui.notifications.info(`${DEFENSE_TYPES[cfg.defense].label}: ${items[0].item.name}.`);
      cfg.itemId = items[0]?.id ?? "";
    }
  }
  if (rollingDefense.has(rollKey)) return null;
  rollingDefense.add(rollKey);
  try {
    return await rollDefense(message, attack, actor, defender, cfg, items, { skipDialog, auto, treeOcelotRebound });
  } finally {
    rollingDefense.delete(rollKey);
  }
}

/** Какой навык уходит в защиту выбранного вида (с учётом предмета и «Грубой силы» в захвате). */
function defenseSkillKey(type, item, actor = null) {
  if (type.skill === "brawling" && actor && ctOpt("improvedGrappling") && actor.statuses?.has("grappled")) {
    if ((actor.system.skills?.physique?.base ?? 0) > (actor.system.skills?.brawling?.base ?? 0)) return "physique";
  }
  return type.skill === "weapon" ? (item?.skill ?? "brawling") : type.skill;
}

/** Основа защиты — та же арифметика, что в rollDefense. */
function defenseBase(actor, typeKey, item, attack = null) {
  const type = DEFENSE_TYPES[typeKey] ?? DEFENSE_TYPES.dodge;
  if (type.skill === "heliotrope") {
    let base = actor.system.stats.will.effective + heliotropeLevel(actor) + (actor.system.derived?.actionMod ?? 0);
    for (const m of statusRollMods(actor, "defense")) base += Number(m.value) || 0;
    return base;
  }
  if (type.skill === "wildInstincts") {
    let base = actor.system.stats.will.effective + wildInstinctsLevel(actor) + (actor.system.derived?.actionMod ?? 0);
    for (const m of statusRollMods(actor, "defense")) base += Number(m.value) || 0;
    if (attack?.leyDefenseMod) base += Number(attack.leyDefenseMod) || 0;
    return base;
  }
  if (type.skill === "deflect") {
    const lvl = deflectLevel(actor);
    const rwDeflect = deflectRuneword(actor);
    let base;
    if (lvl > 0) {
      base = actor.system.stats.dex.effective + lvl + (actor.system.derived?.actionMod ?? 0);
      if (rwDeflect) base += rwDeflect.fx.deflectBonus ?? 2;
    } else if (rwDeflect) {
      const skKey = rwDeflect.weapon.system.skill || "swordsmanship";
      const skill = actor.system.skills[skKey];
      const stat = actor.system.stats[SKILLS[skKey].stat];
      const sum = stat.effective + skill.total + skill.penalty;
      base = sum;
      if (skill.base !== Math.max(0, sum)) base += skill.base - sum;
    } else {
      base = actor.system.stats.dex.effective + (actor.system.derived?.actionMod ?? 0);
    }
    for (const m of statusRollMods(actor, "defense")) base += Number(m.value) || 0;
    for (const m of treeDefenseParts(actor, attackerOf(attack), { defense: typeKey })) base += m.value;
    for (const m of armWoundParts(actor)) base += m.value;
    if (attack?.leyDefenseMod) base += Number(attack.leyDefenseMod) || 0;
    if (actor.statuses?.has("flying") && actor.system.derived?.crit?.flight) base += actor.system.derived.crit.flight;
    if (ctEnabled()) {
      const atkActor = attack ? (resolveActor(attack.attacker?.tokenUuid) ?? resolveActor(attack.attacker?.actorUuid)) : null;
      if (atkActor?.type === "monster" && wolfSetActive(actor)) base += 2;
    }
    return base;
  }
  const skKey = defenseSkillKey(type, item, actor);
  const skill = actor.system.skills[skKey];
  const stat = actor.system.stats[SKILLS[skKey].stat];
  const sum = stat.effective + skill.total + skill.penalty;
  let base = sum;
  if (skill.base !== Math.max(0, sum)) base += skill.base - sum;
  if (typeKey === "parry") base += parryingBonus(item);
  for (const m of statusRollMods(actor, "defense")) base += Number(m.value) || 0;
  for (const m of treeDefenseParts(actor, attackerOf(attack), { defense: typeKey })) base += m.value;
  if (ARM_DEFENSES.includes(typeKey)) for (const m of armWoundParts(actor)) base += m.value;
  if (attack?.leyDefenseMod) base += Number(attack.leyDefenseMod) || 0;
  if ((typeKey === "block" || typeKey === "parry") && actor.system.fx?.blockParry) base += actor.system.fx.blockParry;
  if (actor.statuses?.has("flying") && actor.system.derived?.crit?.flight) base += actor.system.derived.crit.flight;
  if (ctEnabled()) {
    if ((typeKey === "block" || typeKey === "parry") && ctOpt("dualWieldOverhaul") && hasWeaponAndShield(actor)) base += 2;
    if ((typeKey === "dodge" || typeKey === "reposition") && catSetActive(actor)) base += 1;
    const atkActor = attack ? (resolveActor(attack.attacker?.tokenUuid) ?? resolveActor(attack.attacker?.actorUuid)) : null;
    if (atkActor?.type === "monster" && wolfSetActive(actor)) base += 2;
  }
  return base;
}

/**
 * Лучшая защита для автоматического броска (НИП ведущего): самая высокая основа среди доступных.
 * Магия — только защиты заклинания; «Воля ×3» и «без защиты» не бросаются, их и берём, если других нет.
 * @returns {string} ключ защиты для defend()
 */
export function bestDefense(actor, attack) {
  // Без сознания или дезориентирован — беззащитная цель: атака против СЛ (defendAgainstDC), а не уклонение
  if (["unconscious", "disoriented"].some(s => actor.statuses?.has(s))) return "none";
  const spellDefenses = attack.spell?.defenses;
  if (spellDefenses) {
    const rolled = spellDefenses.filter(k => DEFENSE_TYPES[k]);
    if (!rolled.length) return spellDefenses.includes("willx3") ? "willx3" : spellDefenses[0] ?? "auto";
  }
  let best = { key: "dodge", value: -Infinity };
  for (const [key, type] of Object.entries(DEFENSE_TYPES)) {
    if (key === "wildInstincts") {
      if (!attack.spell || !wildInstinctsLevel(actor)) continue;
    } else if (spellDefenses ? !spellDefenses.includes(key) : type.magicOnly) continue;
    // Рассеивание стоит Вын — его выбирает ведущий сам
    if (key === "brawlBlock" || key === "dispel" || key === "heliotrope") continue;
    const check = resolveDefense(actor, attack, key);
    if (check.error) continue;
    let item = null;
    if (key === "block" || key === "parry") {
      item = check.items[0] ?? null;
      if (!item) continue;
    }
    const mod = key === "parry" && item?.shield && shieldParryWaived(actor)
      ? 0
      : (key === "deflect" && !(deflectLevel(actor) > 0) && deflectRuneword(actor))
        ? (deflectRuneword(actor).fx.deflectPenalty ?? -6)
        : (type.mod ?? 0);
    const value = defenseBase(actor, key, item, attack) + mod;
    if (value > best.value) best = { key, value };
  }
  return best.key;
}

async function defenseDialog(actor, attack, cfg, items) {
  const spellDefenses = attack.spell?.defenses;
  // В списке — только допустимые защиты (стр. 164); «Блокирование» без оружия и щита — это «Блок рукой»
  const allowed = Object.entries(DEFENSE_TYPES).filter(([k, t]) => {
    if (k === "dispel") { if (!attack.spell || !knowsDispel(actor)) return false; }
    else if (k === "heliotrope") { if (!attack.spell || !heliotropeLevel(actor)) return false; }
    else if (k === "wildInstincts") { if (!attack.spell || !wildInstinctsLevel(actor)) return false; }
    else if (spellDefenses ? !spellDefenses.includes(k) : t.magicOnly) return false;
    const check = resolveDefense(actor, attack, k);
    return !check.error && check.defense === k;
  });
  // Чем блокировать и парировать — единый список: вид защиты в окне меняется без перерисовки
  const byId = new Map();
  for (const key of ["block", "parry"]) {
    if (!allowed.some(([k]) => k === key)) continue;
    for (const it of defenseItems(actor, attack, key)) if (!byId.has(it.id)) byId.set(it.id, it);
  }
  const gear = [...byId.values()].map(it => ({
    id: it.id, name: it.item.name, skillLabel: SKILLS[it.skill]?.label ?? "", skill: it.skill,
    selected: it.id === cfg.itemId
  }));
  if (gear.length && !gear.some(g => g.selected)) gear[0].selected = true;
  const pickedItem = () => byId.get(gear.find(g => g.selected)?.id) ?? null;

  // Итог окна — как у броска (defend): щитом у школы с «Парированием щитом» парирование без −3;
  // рунное слово «Отражение» без навыка «Отбивание стрел» бьёт навыком оружия со штрафом −6
  const rwDeflect = deflectRuneword(actor);
  const hasDeflectSkill = deflectLevel(actor) > 0;
  const typeMod = (key, t) => {
    if (key === "deflect" && !hasDeflectSkill && rwDeflect) return rwDeflect.fx.deflectPenalty ?? -6;
    if (key !== "parry") return t.mod ?? 0;
    const it = pickedItem();
    return it?.shield && shieldParryWaived(actor) ? 0 : t.mod ?? 0;
  };
  const types = allowed.map(([key, t]) => ({
    key, ...t, mod: typeMod(key, t), selected: key === cfg.defense,
    note: [typeMod(key, t) ? `${typeMod(key, t)}` : "",
      t.skill === "heliotrope" ? "Воля + Гелиотроп"
      : t.skill === "wildInstincts" ? (rageOn(actor) ? "Воля + Инстинкты (Ярость: 2×)" : "Воля + Инстинкты")
      : t.skill === "deflect"
        ? (hasDeflectSkill ? "Лвк + навык" : (SKILLS[rwDeflect?.weapon?.system?.skill]?.label ?? "Оружие"))
        : SKILLS[defenseSkillKey(t, pickedItem(), actor)]?.label ?? ""].filter(Boolean).join(" · ")
  }));
  const base = defenseBase(actor, cfg.defense, pickedItem(), attack);

  const content = await renderTemplate("systems/vedmak/templates/dialog/defense.hbs", {
    attack, cfg, items: gear, types,
    head: {
      title: `${attack.attacker.name}: ${attack.label}`, img: attack.img, base,
      subtitle: `${attack.typeLabel} · результат атаки ${shownTotal(attack)}${attack.aimLabel ? ` · ${attack.aimLabel}` : ""}`,
      note: [attack.isRanged ? "Дистанционная атака" : "", attack.leyDefenseMod ? `Лей-линия Земли: ${attack.leyDefenseMod} к защите` : ""].filter(Boolean).join(" · ")
    },
    situations: Object.keys(DEFENSE_SITUATIONS).map(key => ({ key, ...situationFor(actor, key) })),
    foldSituations: foldState("defenseSituations", false),
    // Штраф ран руки — в той же строке «уже в основе»: основа окна пересчитывается по выбранной защите
    statusMods: [...statusRollMods(actor, "defense"),
      ...armWoundParts(actor).map(p => ({ ...p, label: `${p.label}: блок и парирование` })),
      ...(actor.statuses?.has("flying") && actor.system.derived?.crit?.flight ? [{ label: "Ранение крыла (в полёте)", value: actor.system.derived.crit.flight }] : []),
      ...(attack.leyDefenseMod ? [{ label: "Лей-линия Земли", value: attack.leyDefenseMod }] : [])],
    extraCost: defenseCostInfo(actor).cost,
    total: { base, hint: attack.hidden ? "Атака скрыта — ведущий знает, сколько нужно" : `Нужно больше ${attack.roll.total}` },
    ...commonFields({ luckMax: actor.system.luck?.value ?? 0 })
  });
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: `Защита: ${actor.name}` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog", "defense-dialog"],
    position: { width: 520 },
    content,
    render: (event, dialog) => bindDialog(dialog, {
      base: form => defenseBase(actor, form.elements.defense.value, byId.get(form.elements.itemId?.value) ?? null, attack),
      mods: form => -(Math.max(1, Number(form.elements.outnumbered?.value) || 1) - 1)
    }),
    buttons: [{
      action: "defend", label: "Защищаться", default: true,
      callback: (event, button) => {
        const f = button.form.elements;
        const defense = f.defense.value;
        return {
          ...readCommon(f, actor.system.luck?.value ?? 0),
          defense,
          itemId: defense === "block" || defense === "parry" ? f.itemId?.value ?? "" : "",
          situations: Object.keys(DEFENSE_SITUATIONS).filter(k => f[`sit.${k}`]?.checked),
          outnumbered: Math.max(1, Number(f.outnumbered.value) || 1)
        };
      }
    }, { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  return result === "cancel" ? null : result;
}

/** Стоимость защиты: каждое действие защиты сверх первого в раунде — 1 Вын (стр. 151). */
function defenseCostInfo(actor) {
  const combatant = combatantFor(actor);
  if (!combatant) return { combatant: null, count: 0, cost: 0 };
  const flag = combatant.getFlag("vedmak", "defenses") ?? {};
  const count = flag.round === game.combat?.round ? flag.count : 0;
  const cost = count >= 1 && !actor.statuses.has("activeDodge") ? 1 : 0;
  return { combatant, count, cost };
}

async function rollDefense(message, attack, actor, defender, cfg, items, { skipDialog = false, auto = false, treeOcelotRebound = false } = {}) {
  // Контроль Выносливости ДО траты реакции и броска: при 0 Вын нельзя делать доп. защиту или Рассеивание
  const cost = defenseCostInfo(actor);
  const dispelSta = cfg.defense === "dispel" || cfg.defense === "heliotrope" ? dispelCost(attack) : 0;
  const totalDefSta = dispelSta + (!treeOcelotRebound && cost.combatant ? cost.cost : 0);
  const curSta = Number(actor.system.sta?.value ?? 0);
  if (totalDefSta > 0 && (actor.system.sta?.max ?? 0) > 0 && curSta < totalDefSta) {
    ui.notifications.warn(`${actor.name}: недостаточно Выносливости для защиты (нужно ${totalDefSta}, есть ${curSta}).`);
    return null;
  }
  // Ответное Изменение позиции: если бесплатная реакция уже потрачена, не сжигаем молча редкие ресурсы
  let repositionReactionNotes = [];
  if (cfg.defense === "reposition" && ctEnabled() && ctOpt("repositionMode") === "reaction") {
    const st = reactionState(actor);
    if (st.enabled) {
      if (st.freeAvailable) {
        const r = await spendReaction(actor, { resource: "free", label: "Ответное изменение позиции" });
        if (r?.lines?.length) repositionReactionNotes = r.lines;
      } else if (!(skipDialog && (auto || (actor.type === "monster" && !actor.hasPlayerOwner)))) {
        const r = await openReactionDialog(actor, { label: "Ответное изменение позиции" });
        if (!r?.ok) return null;
        if (r.lines?.length) repositionReactionNotes = r.lines;
      }
    }
  }
  const type = DEFENSE_TYPES[cfg.defense] ?? DEFENSE_TYPES.dodge;
  const item = items.find(i => i.id === cfg.itemId) ?? null;
  const parts = [];
  const rwDeflect = type.skill === "deflect" ? deflectRuneword(actor) : null;
  const deflectLvl = type.skill === "deflect" ? deflectLevel(actor) : 0;
  if (type.skill === "heliotrope") {
    // «Гелиотроп»: Воля + уровень против броска заклинателя; ничья — в пользу ведьмака
    const will = actor.system.stats.will;
    parts.push({ label: will.label, value: will.effective, always: true }, { label: "Гелиотроп", value: heliotropeLevel(actor), always: true });
    if (actor.system.derived?.actionMod) parts.push({ label: "Ранения: ко всем действиям", value: actor.system.derived.actionMod });
  } else if (type.skill === "wildInstincts") {
    // «Дикие инстинкты» Варвара: Воля + уровень, 0 Вын; в Ярости — два броска, берётся лучший
    const will = actor.system.stats.will;
    parts.push({ label: will.label, value: will.effective, always: true }, { label: "Дикие инстинкты", value: wildInstinctsLevel(actor), always: true });
    if (actor.system.derived?.actionMod) parts.push({ label: "Ранения: ко всем действиям", value: actor.system.derived.actionMod });
  } else if (type.skill === "deflect") {
    if (deflectLvl > 0) {
      // Навык профессии: Лвк + уровень «Отбивания стрел» (+ штрафы ран ко всем действиям и ран руки через ARM_DEFENSES)
      const dex = actor.system.stats.dex;
      parts.push({ label: dex.label, value: dex.effective, always: true }, { label: "Отбивание стрел", value: deflectLvl, always: true });
      if (actor.system.derived?.actionMod) parts.push({ label: "Ранения: ко всем действиям", value: actor.system.derived.actionMod });
      if (rwDeflect) parts.push({ label: rwDeflect.name, value: rwDeflect.fx.deflectBonus ?? 2 });
    } else if (rwDeflect) {
      const skKey = rwDeflect.weapon.system.skill || "swordsmanship";
      const skill = actor.system.skills[skKey];
      const stat = actor.system.stats[SKILLS[skKey].stat];
      parts.push({ label: stat.label, value: stat.effective, always: true }, { label: skill.label, value: skill.total, always: true });
      const sum = stat.effective + skill.total + skill.penalty;
      if (skill.penalty) parts.push({ label: "Ранения и СД", value: skill.penalty });
      if (skill.base !== Math.max(0, sum)) parts.push({ label: "Ранения (множитель)", value: skill.base - sum });
    }
  } else {
    const skillKey = defenseSkillKey(type, item, actor);
    const skill = actor.system.skills[skillKey];
    const stat = actor.system.stats[SKILLS[skillKey].stat];
    parts.push({ label: stat.label, value: stat.effective, always: true }, { label: skill.label, value: skill.total, always: true });
    const sum = stat.effective + skill.total + skill.penalty;
    if (skill.penalty) parts.push({ label: "Ранения и СД", value: skill.penalty });
    if (skill.base !== Math.max(0, sum)) parts.push({ label: "Ранения (множитель)", value: skill.base - sum });
  }
  // Школа Мантикоры и своя школа с «Парированием щитом»: щитом парирует без штрафа; «Отражение» без навыка — −6
  const school = actor.type === "character" ? witcherSchools()[actor.system.details?.school] : null;
  if (type.skill === "deflect" && !(deflectLvl > 0) && rwDeflect) {
    parts.push({ label: `${rwDeflect.name} (отбивание оружием)`, value: rwDeflect.fx.deflectPenalty ?? -6 });
  } else if (type.mod && cfg.defense === "parry" && item?.shield && shieldParryWaived(actor)) {
    parts.push({ label: `${type.label} щитом: ${school.label} — без штрафа`, value: 0, always: true });
  } else if (type.mod) parts.push({ label: type.label, value: type.mod });
  // Свойство оружия «Парирующее» (+1 или значение свойства)
  const parryBonus = cfg.defense === "parry" ? parryingBonus(item) : 0;
  if (parryBonus) parts.push({ label: `${item.item.name}: Парирующее`, value: parryBonus });
  if (cfg.outnumbered > 1) {
    const rawPen = cfg.outnumbered - 1;
    const pen = hasTechnique(actor, "witcherPirouette") ? Math.max(1, Math.floor(rawPen / 2)) : rawPen;
    parts.push({
      label: hasTechnique(actor, "witcherPirouette") ? `Противников: ${cfg.outnumbered} (Ведьмачий пируэт ½)` : `Противников в ближнем бою: ${cfg.outnumbered}`,
      value: -pen
    });
  }
  for (const key of cfg.situations) { const sit = situationFor(actor, key); parts.push({ label: sit.label, value: sit.mod, always: !sit.mod }); }
  parts.push(...statusRollMods(actor, "defense"));
  const attacker = resolveActor(attack.attacker?.tokenUuid) ?? resolveActor(attack.attacker?.actorUuid);
  // «Тактическое преимущество» защищающегося против этого атакующего (PLAN 4.353)
  parts.push(...treeDefenseParts(actor, attacker, { defense: cfg.defense }));
  // «Двойной выстрел»: отбивать два снаряда — −6 вместо −3 (PLAN 4.354)
  if (cfg.defense === "deflect" && attack.tree?.key === "doubleShot") parts.push({ label: "Двойной выстрел: два снаряда", value: -3 });
  if ((cfg.defense === "block" || cfg.defense === "parry") && actor.system.fx?.blockParry) {
    parts.push({ label: "Эликсир («Тиара»)", value: actor.system.fx.blockParry });
  }
  if (actor.statuses?.has("flying") && actor.system.derived?.crit?.flight) {
    parts.push({ label: "Ранение крыла (в полёте)", value: actor.system.derived.crit.flight });
  }
  // Бонусы хоумрула «Боевые приёмы» к защите
  if (ctEnabled()) {
    if ((cfg.defense === "block" || cfg.defense === "parry") && ctOpt("dualWieldOverhaul") && hasWeaponAndShield(actor)) {
      parts.push({ label: "Щит и оружие (переработка парного боя)", value: 2 });
    }
    if ((cfg.defense === "dodge" || cfg.defense === "reposition") && catSetActive(actor)) {
      parts.push({ label: "Комплект Кота", value: 1 });
    }
    if (attacker?.type === "monster" && wolfSetActive(actor)) {
      parts.push({ label: "Комплект Волка (против чудовищ)", value: 2 });
    }
    const ottoTypes = ["pushKick", "grapple", "pin", "throw", "choke", "disarm", "trip", "push"];
    if (ottoTypes.includes(attack.attackType) && hasTechnique(actor, "ottoWrestling")) {
      parts.push({ label: "Борьба Отта Краснолюда", value: 2 });
    }
    if (actor.statuses?.has("prone") && attacker?.statuses?.has("prone") && hasTechnique(actor, "groundFighting")) {
      parts.push({ label: "Бой на земле (враг тоже лежит)", value: 2 });
    }
  }
  // Атакует невидимое чудовище (обычная невидимость): −3 к защите даже заметившему. Атакой невидимость спадает,
  // поэтому сначала — признак из данных атаки, сделанной из невидимости
  if (attack.attackerUnseen) parts.push({ label: `${attack.attacker.name}: невидим`, value: -3 });
  else if (attacker) parts.push(...invisibleOpponentPart(attacker));
  if (ARM_DEFENSES.includes(cfg.defense)) parts.push(...armWoundParts(actor));
  // «Том Хаоса», стр. 9: Лей-линия Земли — любая защита от заклинания земли получает −4
  if (attack.leyDefenseMod) parts.push({ label: "Лей-линия Земли", value: attack.leyDefenseMod });
  // Школа Улитки: слизь Игни на руках — +3 к защите от разоружения
  if (attack.attackType === "disarm" && igniSlime(actor)) parts.push({ label: "Слизь Игни", value: 3 });
  if (cfg.mod) parts.push({ label: "Модификатор", value: cfg.mod });

  const label = item ? `${type.label}: ${item.item.name}` : type.label;
  const notes = [];
  if (treeOcelotRebound) notes.push("Реакция оцелота: повторное уклонение.");
  let roll;
  if (cfg.defense === "wildInstincts" && rageOn(actor)) {
    const r1 = await performCheck({ actor, title: label, parts, luck: cfg.luck, toChat: false });
    const parts2 = cfg.luck ? [...parts, { label: "Удача", value: cfg.luck }] : parts;
    const r2 = await performCheck({ actor, title: label, parts: parts2, luck: 0, toChat: false });
    roll = r2.total > r1.total ? r2 : r1;
    roll.rolls = [...(r1.rolls ?? []), ...(r2.rolls ?? [])];
    notes.push(`Дикие инстинкты (Ярость): два броска (${r1.total} и ${r2.total}), взят лучший — ${roll.total}.`);
  } else {
    roll = await performCheck({ actor, title: label, parts, luck: cfg.luck, toChat: false });
  }
  const attackTotal = attack.roll.total;
  const margin = attackTotal - roll.total;
  // Рассеивание успешно, только если бросок больше броска заклинателя (стр. 102): ничья — в пользу магии
  const hit = cfg.defense === "dispel" ? margin >= 0 : margin > 0;
  let defStaSpent = 0;
  let wearItemId = null;
  let wearLoss = 0;
  if (cfg.defense === "heliotrope") {
    const costVal = dispelCost(attack);
    defStaSpent += costVal;
    await actor.update({ "system.sta.value": Math.max(0, actor.system.sta.value - costVal) });
    notes.push(`Гелиотроп: −${costVal} Вын (половина от ${attack.spell.cost ?? 0}).`);
  }
  if (cfg.defense === "dispel") {
    const costVal = dispelCost(attack);
    defStaSpent += costVal;
    await actor.update({ "system.sta.value": Math.max(0, actor.system.sta.value - costVal) });
    notes.push(`Рассеивание: −${costVal} Вын (половина от ${attack.spell.cost ?? 0}).`);
    if (costVal > (actor.system.derived?.vigor ?? 0)) notes.push("Цена выше Энергии — перегрузка по правилам сотворения.");
  }

  // Вын за дополнительную защиту (повторное уклонение «Реакции оцелота» не списывает повторно)
  if (!treeOcelotRebound && cost.combatant) {
    await cost.combatant.setFlag("vedmak", "defenses", { round: game.combat?.round, count: cost.count + 1 });
    if (cost.cost) {
      defStaSpent += cost.cost;
      await actor.update({ "system.sta.value": Math.max(0, actor.system.sta.value - cost.cost) });
      notes.push(`Дополнительная защита в раунде: −${cost.cost} Вын.`);
    }
  }

  // Последствия успешной защиты
  let damageOnBlock = false, fixedLocation = "";
  if (!hit) {
    if (cfg.defense === "block" && item?.prosthetic) {
      notes.push(wearLine(item.item, await wearProsthesis(actor, item.item, 1)));
    } else if (cfg.defense === "block" && item) {
      // Пишем в исходное значение: в system уже прибавлены модификации арбалета («Стремя» +5),
      // и запись посчитанного числа поднимала бы надёжность с каждым блоком
      const rwWear = weaponRunewords(attack.weapon).reduce((n, r) => n + (r.fx.extraWear || 0), 0);
      // «Сокрушающая сила»: двойной разрушающий урон щиту и оружию (стр. 299)
      wearLoss = (attack.crushing ? 2 : 1) + rwWear;
      wearItemId = item.item.id;
      const src = item.item._source.system.reliability;
      await item.item.update({ "system.reliability.value": Math.max(0, src.value - wearLoss) });
      const rel = item.item.system.reliability;
      notes.push(rel.value > 0 ? `${item.item.name}: надёжность ${rel.value}/${rel.max}.` : `${item.item.name} сломан — больше не защищает.`);
      if (rwWear) notes.push(`Рунное слово «Стригущий»: дополнительный износ надёжности (−${rwWear}).`);
      if (attack.crushing) notes.push("Сокрушающая сила: двойной износ — надёжность −2.");
    }
    if (cfg.defense === "brawlBlock") {
      damageOnBlock = !attack.noDamage && !attack.weapon?.unarmed;
      if (damageOnBlock) {
        fixedLocation = Math.random() < 0.5 ? "rightArm" : "leftArm";
        notes.push("Удар принят на руку: урон по подставленной конечности, броня работает.");
      } else if (attack.weapon?.unarmed) {
        notes.push("Блок в рукопашной: безоружный удар отражён без урона.");
      }
    }
    if (cfg.defense === "parry") {
      notes.push("Парирование: атака отменена, атакующий ошеломлён.");
      if (hasBladeCatcher(item)) {
        notes.push(`${item.item.name} (Ловящий лезвия): клинок противника пойман — +2 к последующему Разоружению.`);
      }
    }
    if (cfg.defense === "deflect") notes.push(`Снаряд отбит. Его можно направить в цель в пределах 10 м: она защищается против броска ${roll.total} или ошеломлена. Бомба взрывается там, куда отбита; если цель уклонилась — разброс.`);
    if (cfg.defense === "dispel") notes.push("Магия рассеяна: заклинание не действует на цель.");
    if (cfg.defense === "heliotrope") notes.push("Гелиотроп: эффект магии отменён.");
    if (cfg.defense === "wildInstincts") notes.push("Дикие инстинкты: магическое воздействие отброшено.");
    if (cfg.defense === "reposition") {
      const step = Math.floor(actor.system.stats.spd.effective / 2);
      notes.push(`Можно сместиться на ${step} м.`);
      if (ctEnabled()) {
        await recordReposition(actor, step);
        if (repositionReactionNotes.length) notes.push(...repositionReactionNotes);
      }
    }
    if (attack.attackType === "charge" && cfg.defense === "block") notes.push("Атака с разбега заблокирована: встречная Сила против Силы, чтобы сбить с ног.");
    if (attack.ctBull && (cfg.defense === "block" || cfg.defense === "brawlBlock")) {
      await actor.toggleStatusEffect("staggered", { active: true });
      notes.push("Приём «Буйвол»: защитник ошеломлён блоком сильной атаки! Атакующий может потратить 2 Вын за 1d6 несмертельного урона мимо брони.");
    }
    if (attack.weapon?.bearSlam && (cfg.defense === "block" || cfg.defense === "brawlBlock")) notes.push(...await bearSlamBlocked(actor, attack));
    // «Сорокопут» (Расширенная алхимия): враг, чью атаку ближнего боя вы блокируете, ошеломлён от боли
    if (!attack.isRanged && !attack.spell && (cfg.defense === "block" || cfg.defense === "brawlBlock")
      && actor.effects.some(e => e.active && e.flags?.vedmak?.shrike)) {
      notes.push("«Сорокопут»: атакующий ошеломлён от боли после блока!");
    }
  } else {
    if (cfg.defense === "parry" && hasBladeCatcher(item)) {
      notes.push(`${item.item.name} (Ловящий лезвия): при успешном парировании даёт +2 к последующему Разоружению.`);
    }
    if (cfg.defense === "reposition" && ctEnabled()) {
      await recordReposition(actor, 0);
      if (repositionReactionNotes.length) notes.push(...repositionReactionNotes);
    }
  }

  const fumbleKind = cfg.defense === "brawlBlock" || cfg.defense === "dodge" || cfg.defense === "reposition"
    ? "unarmed" : "weaponDefense";
  const dispelFumble = cfg.defense === "dispel" && roll.fumble;
  const ctReactions = defenseReactionOffers({ defender: actor, attacker, hit, defense: cfg.defense, defenseItem: item, attack });
  const data = buildOutcome(message, attack, defender, {
    defense: cfg.defense, label, roll, total: roll.total, dc: null, hit, margin, notes,
    damageOnBlock, fixedLocation, defenseItemId: item?.item?.id ?? null, ctReactions,
    treeOcelotRebound: !!treeOcelotRebound,
    fumbleText: dispelFumble ? magicFumble(roll.fumbleValue).text : roll.fumble ? fumbleText(fumbleKind, roll.fumbleValue) : "",
    fumbleLabel: dispelFumble ? "Магический провал" : roll.fumble ? CONFIG.VEDMAK.FUMBLES[fumbleKind].label : "",
    fumble: roll.fumble && !dispelFumble ? { kind: fumbleKind, value: roll.fumbleValue, itemId: item?.item?.id ?? null } : null,
    fumbleAuto: !!(roll.fumble && !dispelFumble && fumbleEffect(fumbleKind, roll.fumbleValue)),
    undoMeta: {
      staSpent: defStaSpent,
      combatantId: cost.combatant?.id ?? null,
      combatId: game.combat?.id ?? null,
      wearItemId,
      wearLoss,
      luckSpent: Number(cfg.luck) || 0
    }
  });
  const card = await postDefense(message, data, actor, { rolls: roll.rolls ?? [], messageMode: cfg.messageMode });
  // Ошеломление атакующего — после карточки: ведущий проверяет по ней, что парирование было и кто парировал
  const attackerUuid = attack.attacker?.tokenUuid ?? attack.attacker?.actorUuid;
  if (!hit && cfg.defense === "parry" && card && attackerUuid) {
    await asGM("setStatus", { uuid: attackerUuid, status: "staggered", active: true, messageId: card.id });
  }
  // «Сорокопут» (Расширенная алхимия): блок в ближнем бою ошеломляет атакующего
  if (!hit && !attack.isRanged && !attack.spell && (cfg.defense === "block" || cfg.defense === "brawlBlock")
    && card && attackerUuid && actor.effects.some(e => e.active && e.flags?.vedmak?.shrike)) {
    await asGM("setStatus", { uuid: attackerUuid, status: "staggered", active: true, messageId: card.id });
  }
  return card;
}

/**
 * «Удар сверху» заблокирован: урона нет, но цель сбита с ног и обездвижена, если не победит во встречной проверке
 * Силы против Силы берсерка; победила — отбрасывает берсерка. Бросок берсерка — здесь же, у защищающегося.
 */
async function bearSlamBlocked(defender, attack) {
  const berserk = resolveActor(attack.attacker?.tokenUuid) ?? resolveActor(attack.attacker?.actorUuid);
  const strength = a => {
    const sk = a.system.skills.physique;
    const st = a.system.stats.body;
    const parts = [
      { label: st.label, value: st.effective, always: true },
      { label: sk.label, value: sk.total, always: true }
    ];
    const sum = st.effective + sk.total + (sk.penalty ?? 0);
    if (sk.penalty) parts.push({ label: "Ранения и СД", value: sk.penalty });
    if (Number.isFinite(sk.base) && sk.base !== Math.max(0, sum)) parts.push({ label: "Ранения (множитель)", value: sk.base - sum });
    parts.push(...statusRollMods(a, "skill", { skill: "physique" }));
    return parts;
  };
  const mine = await performCheck({ actor: defender, title: "Сила против Силы", subtitle: "Блок «Удара сверху»", parts: strength(defender), toChat: false });
  const his = berserk ? await performCheck({ actor: berserk, title: "Сила против Силы", subtitle: "«Удар сверху»", parts: strength(berserk), toChat: false }) : null;
  if (!mine || !his) return ["«Удар сверху» заблокирован: урона нет; встречная Сила против Силы — у ведущего."];
  if (mine.total > his.total) return [`«Удар сверху» заблокирован: Сила ${mine.total} против ${his.total} — ${defender.name} отбрасывает берсерка, урона нет.`];
  // Свои статусы защищающийся ставит себе сам — это его актор
  for (const status of ["prone", "immobilized"]) await defender.toggleStatusEffect(status, { active: true });
  return [`«Удар сверху» заблокирован: урона нет, но Сила ${mine.total} против ${his.total} — ${defender.name} сбит с ног и обездвижен.`];
}

/** Карточка защиты в чат и отметка на карточке атаки (погасить кнопки этой цели). */
async function postDefense(message, data, actor, { rolls = [], messageMode }) {
  const card = await postCard({
    template: "systems/vedmak/templates/chat/defense.hbs", data, actor, flags: { defense: data }, rolls, messageMode
  });
  await markDone(message, card);
  // Защита с приглашения — гасим кнопки и на настоящей (скрытой) карточке атаки
  const realId = realAttackId(message);
  if (realId !== message.id) await markDone(game.messages.get(realId) ?? { id: realId, isOwner: false }, card);
  return card;
}

/** Беззащитная, дезориентированная или ничего не подозревающая цель: атака против СЛ. */
async function defendAgainstDC(message, attack, actor, defender, { skipDialog, dc: fixedDc = null, label = "Без защиты", messageMode, repeated = false, rollKey = null }) {
  let dc = fixedDc ?? (actor.statuses.has("disoriented") || actor.statuses.has("unconscious") ? 10
    : attack.isRanged && !attack.spell ? (RANGE_BANDS[attack.band]?.dc ?? 15) : 10);
  let size = "medium";
  if (!skipDialog) {
    const sizes = Object.entries(SIZE_MODS).map(([k, s]) =>
      `<label class="chip"><input type="radio" name="size" value="${k}" data-mod="${s.mod}" ${k === "medium" ? "checked" : ""}>
        <span>${s.label} <b>${s.mod >= 0 ? "+" : "−"}${Math.abs(s.mod)}</b></span></label>`).join("");
    const content = `<div class="vedmak-roll-dialog against-dc">
      <header class="dlg-head">
        <div class="dlg-ident">
          <span class="dlg-title">${foundry.utils.escapeHTML(actor.name)}: без защиты</span>
          <span class="dlg-sub">${foundry.utils.escapeHTML(attack.attacker.name)}: ${foundry.utils.escapeHTML(attack.label)} · результат атаки ${shownTotal(attack)}</span>
        </div>
        <div class="dlg-base"><span class="cap">ПОПАДАЕТ ОТ</span><b data-against-dc>${dc}</b></div>
      </header>
      <div class="dlg-body">
        <div class="dlg-row">
          <label class="num"><span class="cap">СЛ попадания</span><input type="number" name="dc" value="${dc}"></label>
          <span class="hint grow">Дезориентированная цель — 10. Неподвижная или ничего не подозревающая — СЛ дистанции.</span>
        </div>
        <div class="dlg-group">
          <span class="dlg-label">РАЗМЕР ЦЕЛИ</span>
          <div class="opt-row">${sizes}</div>
        </div>
      </div>
      <footer class="dlg-total">
        <div class="tot"><span class="cap">АТАКА</span><b>${shownTotal(attack)}</b></div>
        <span class="tot-hint">Попадание, если атака больше итоговой СЛ</span>
      </footer></div>`;
    const res = await foundry.applications.api.DialogV2.wait({
      window: { title: `Без защиты: ${actor.name}` },
      classes: ["vedmak", "vedmak-dialog", "check-dialog"], position: { width: 460 }, content,
      render: (event, dialog) => bindDialog(dialog, {
        extra: form => {
          const out = dialog.element.querySelector("[data-against-dc]");
          const size = form.querySelector('[name="size"]:checked');
          if (out) out.textContent = String((Number(form.elements.dc.value) || 0) + (Number(size?.dataset.mod) || 0));
        }
      }),
      buttons: [{ action: "ok", label: "Сравнить", default: true,
        callback: (e, b) => ({ dc: Number(b.form.elements.dc.value) || 0, size: b.form.elements.size.value }) },
        { action: "cancel", label: "Отмена" }],
      rejectClose: false
    });
    if (!res || res === "cancel") return null;
    // Пока окно было открыто, защиту могла бросить автоматика боя — спросить снова
    if (!repeated && (priorDefense(message, defender) || (rollKey && rollingDefense.has(rollKey)))
      && !(await allowRepeat(`${actor.name} уже защищался от этой атаки.`))) return null;
    ({ dc, size } = res);
  }
  if (rollKey && rollingDefense.has(rollKey)) return null;
  if (rollKey) rollingDefense.add(rollKey);
  try {
    const total = dc + (SIZE_MODS[size]?.mod ?? 0);
    const margin = attack.roll.total - total;
    const data = buildOutcome(message, attack, defender, {
      defense: "none", label, roll: null, total, dc: total, hit: margin > 0, margin, notes: []
    });
    return await postDefense(message, data, actor, { messageMode });
  } finally {
    if (rollKey) rollingDefense.delete(rollKey);
  }
}

/** Магия без защиты: срабатывает, если сотворение не провалено (стр. 168). */
async function defendAuto(message, attack, actor, defender, { messageMode } = {}) {
  const data = buildOutcome(message, attack, defender, {
    defense: "auto", label: "Без защиты", roll: null, total: null, dc: null, hit: true, margin: 0, notes: [], auto: true
  });
  return postDefense(message, data, actor, { messageMode });
}

function buildOutcome(message, attack, defender, r) {
  const critAllowed = !attack.spell || attack.spell.canCrit;
  // Гавенкарский разбрызгивающий: после попадания +N к результату атаки — для крита (AMMO_PROPS.afterHit)
  const afterHit = r.hit ? attack.weapon?.ammo?.afterHit ?? 0 : 0;
  if (afterHit) r.notes = [...(r.notes ?? []), `${attack.weapon.ammo.name}: наконечник раскрылся — +${afterHit} к результату атаки для крита.`];
  let critLevel = r.hit && critAllowed && !r.auto && !attack.noDamage ? critLevelFor(r.margin + afterHit) : null;
  // Критические свойства брони школ (PLAN 4.292): «Критическая казнь» — крит на уровень выше; прочие — кнопка приёма
  const perk = schoolPerkOutcome({ attack, defender, hit: r.hit, critLevel, margin: r.margin, defense: r.defense,
    defenseItemId: r.defenseItemId ?? null, damageOnBlock: !!r.damageOnBlock });
  critLevel = perk.critLevel;
  if (perk.notes.length) r.notes = [...(r.notes ?? []), ...perk.notes];
  const canDamage = (r.hit || r.damageOnBlock) && !attack.noDamage;
  const spell = attack.spell ?? null;
  const canApplyEffects = r.hit && !!spell && attack.noDamage && !!(spell.statuses?.length || spell.regen || spell.hex || spell.buff);
  return {
    kind: "defense",
    attackMessageId: realAttackId(message),
    attack: {
      hidden: !!attack.hidden,
      attacker: attack.attacker, label: attack.label, img: attack.img, typeLabel: attack.typeLabel,
      weapon: attack.weapon, skill: attack.skill ?? "", attackType: attack.attackType, aim: attack.aim, isRanged: attack.isRanged,
      damageFormula: attack.damageFormula, damageMult: attack.damageMult, nonLethal: attack.nonLethal,
      ignoreArmor: !!attack.ignoreArmor,
      damageMod: attack.damageMod ?? 0, chargeFormula: attack.chargeFormula ?? "",
      chargeDice: attack.chargeDice ?? 0, crushing: attack.crushing ?? null,
      noDamage: attack.noDamage, fixedLocation: attack.fixedLocation, hitText: attack.hitText,
      hitStatus: attack.hitStatus, hitStatus2: attack.hitStatus2 ?? "",
      hitRemoveStatuses: attack.hitRemoveStatuses ?? [],
      hitStatusRounds: attack.hitStatusRounds ?? 0, tree: attack.tree ?? null,
      stunSaveMod: attack.stunSaveMod, total: attack.roll.total,
      declaredAdrenaline: attack.declaredAdrenaline ?? 0,
      ctKickAttack: !!attack.ctKickAttack,
      ctLethalLight: !!attack.ctLethalLight,
      ctChargeImprovedAP: !!attack.ctChargeImprovedAP,
      ctMordhau: !!attack.ctMordhau,
      ctCombatWrestling: !!attack.ctCombatWrestling,
      spell, drain: attack.drain ?? null
    },
    defender,
    ...r,
    fixedLocation: r.fixedLocation || attack.fixedLocation || "",
    critLevel: r.damageOnBlock ? null : critLevel,
    critLabel: critLevel && !r.damageOnBlock ? CRIT_LEVELS[critLevel].label : "",
    canDamage, canApplyEffects,
    schoolPerk: perk.offer,
    // «Калечащая рана» (PLAN 4.353): параметр цели −1 за каждые 3 сверх защиты
    treeCripple: crippleOutcome(attack, r.hit, r.margin),
    // «Игнорировать удар» Воина: кнопка отмены крита (PLAN 4.354)
    treeIgnore: r.damageOnBlock ? null : ignoreBlowOffer(defender, critLevel),
    // «Воспользоваться моментом» и «Расчётный выстрел» (PLAN 4.355)
    ...defenseTreeOffers(attack, defender, r),
    hitStatusLabel: r.hit && attack.hitStatus ? [
      [attack.hitStatus, attack.hitStatus2].filter(Boolean)
        .map(id => CONFIG.statusEffects.find(s => s.id === id)?.name ?? id).join(" и "),
      attack.hitRemoveStatuses?.length ? "разрыв захвата" : ""
    ].filter(Boolean).join(" · ") : "",
    showHitText: r.hit && attack.hitText,
    stunSave: r.hit && attack.stunSaveMod !== null && attack.stunSaveMod !== undefined && attack.noDamage
  };
}
