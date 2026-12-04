// Критические свойства брони ведьмачьих школ в бою («Снаряжение ведьмака», стр. 3–5; PLAN 4.292): что срабатывает
// на карточке защиты. «Критическая казнь» Медведя — сама (крит на уровень выше); остальные — предложение бесплатного
// приёма кнопкой на карточке (кнопки — school-perk-actions.mjs). Модуль не зависит от атаки и чата: его зовёт защита.

import { CRIT_LEVELS } from "../config/combat.mjs";
import { SCHOOL_PERKS, MANTICORE_SHIELD, SCHOOL_DEFENSE_MARGIN, isWitcherWeapon, schoolPerkOf } from "../config/school-gear.mjs";
import { resolveActor } from "./common.mjs";

const CRIT_ORDER = ["simple", "complex", "difficult", "deadly"];

/** Кнопки приёма каждого свойства. */
const BUTTONS = {
  cat: [{ mode: "disarm", label: "Разоружение" }, { mode: "trip", label: "Подсечка" }],
  griffin: [{ mode: "sign", label: "Знак" }],
  wolf: [{ mode: "strike", label: "Удар" }],
  viper: [{ mode: "strike", label: "Ответный удар" }],
  manticore: [{ mode: "shield", label: "Атака щитом" }]
};

const ref = who => who ? { tokenUuid: who.tokenUuid ?? null, actorUuid: who.actorUuid ?? null, name: who.name ?? "", img: who.img ?? "" } : null;

/** Предложение приёма на карточке защиты: кто действует, каким предметом и против кого. */
function offerFor(key, actor, itemId, target) {
  const perk = SCHOOL_PERKS[key];
  return { key, label: perk.label, text: perk.text, actor: ref(actor), itemId, target: ref(target), buttons: BUTTONS[key] };
}

/**
 * Свойства брони школ для исхода защиты (зовёт buildOutcome в defense.mjs).
 * @param {object} p
 * @param {object} p.attack — данные карточки атаки (attacker, source, spell)
 * @param {object} p.defender — {tokenUuid, actorUuid, name, img}
 * @param {boolean} p.hit
 * @param {string|null} p.critLevel — уровень крита до свойств
 * @param {number} p.margin — атака минус защита
 * @param {string} p.defense — ключ защиты (parry, block…)
 * @param {string|null} p.defenseItemId — оружие или щит защиты
 * @param {boolean} p.damageOnBlock
 * @returns {{critLevel: string|null, notes: string[], offer: object|null}}
 */
export function schoolPerkOutcome({ attack, defender, hit, critLevel, margin, defense, defenseItemId, damageOnBlock }) {
  const out = { critLevel, notes: [], offer: null };

  // Атакующий нанёс критическое ранение ведьмачьим оружием
  if (hit && critLevel && !damageOnBlock && attack?.source?.kind === "weapon" && !attack.spell) {
    const attacker = resolveActor(attack.attacker?.tokenUuid) ?? resolveActor(attack.attacker?.actorUuid);
    const weapon = attacker?.items.get(attack.source.itemId) ?? null;
    const key = isWitcherWeapon(weapon) ? schoolPerkOf(attacker) : "";
    const perk = SCHOOL_PERKS[key];
    if (key === "bear") {
      const i = CRIT_ORDER.indexOf(critLevel);
      if (i >= 0 && i < CRIT_ORDER.length - 1) {
        out.critLevel = CRIT_ORDER[i + 1];
        out.notes.push(`${perk.label} (${perk.armor.toLowerCase()}): ранение на уровень выше — `
          + `${CRIT_LEVELS[critLevel].label.toLowerCase()} → ${CRIT_LEVELS[out.critLevel].label.toLowerCase()}.`);
      } else {
        out.notes.push(`${perk.label} (${perk.armor.toLowerCase()}): ранение уже смертельное — выше уровня нет.`);
      }
    } else if (perk?.trigger === "crit") {
      out.offer = offerFor(key, attack.attacker, weapon.id, defender);
    }
  }

  // Парирование (у Мантикоры — и Блок) выше атаки больше чем на 4
  if (!hit && Number.isFinite(margin) && margin < -SCHOOL_DEFENSE_MARGIN && (defense === "parry" || defense === "block") && defenseItemId) {
    const actor = resolveActor(defender?.tokenUuid) ?? resolveActor(defender?.actorUuid);
    const item = actor?.items.get(defenseItemId) ?? null;
    const key = schoolPerkOf(actor);
    if (key === "viper" && defense === "parry" && isWitcherWeapon(item)) {
      out.offer = offerFor(key, defender, item.id, attack.attacker);
    } else if (key === "manticore" && item && (item.name === MANTICORE_SHIELD || item.flags?.vedmak?.manticoreShield)) {
      out.offer = offerFor(key, defender, item.id, attack.attacker);
    }
  }
  return out;
}
