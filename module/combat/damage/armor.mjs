// Броня, укрытие, магический щит (Квен), износ ПБ (по _source.sp — безопасно для забрала Медведя и снятых конечностей)
// и снимок/откат износа ПБ для ведущего (листовой модуль без локальных циклов).

import { COVER } from "../../config/combat.mjs";

/**
 * Прочитать производную броню для части тела (крыло чудовища при отсутствии своего слота берёт хвост).
 * @param {object|undefined} derivedArmor — actor.system.derived.armor
 * @param {string} location
 * @returns {{sp: number, resist: string[], outer?: object, slot?: string}}
 */
export function armorForLocation(derivedArmor, location) {
  return derivedArmor?.[location] ?? (location === "wing" ? derivedArmor?.tail : null) ?? { sp: 0, resist: [] };
}

/**
 * Поглощение урона укрытием (стр. 155).
 * @param {number} rawDamage
 * @param {string} cover
 * @returns {{dmg: number, coverSp: number, note: string|null}}
 */
export function applyCover(rawDamage, cover) {
  const coverSp = COVER[cover]?.sp ?? 0;
  if (!coverSp) return { dmg: rawDamage, coverSp: 0, note: null };
  return {
    dmg: Math.max(0, rawDamage - coverSp),
    coverSp,
    note: `Укрытие «${COVER[cover].label}» поглотило ${Math.min(rawDamage, coverSp)}.`
  };
}

/**
 * Снизить ПБ самого тяжёлого слоя брони на частях тела.
 * Читает исходный `_source.system.sp`, чтобы временные накрутки (забрало Шлема Медведя visorDown и т.п.) не портили запись.
 * @param {Actor} actor
 * @param {{location: string, amount: number}[]} wear
 * @returns {Promise<string[]>} строки отчёта
 */
export async function wearArmor(actor, wear) {
  const lines = [];
  const armor = actor.system.derived.armor ?? {};
  const byItem = new Map();
  let natural = 0;
  for (const { location, amount } of wear) {
    if (!amount) continue;
    const loc = armor[location] ?? (location === "wing" ? armor.tail : null);
    const outer = loc?.outer;
    if (!outer) continue;
    if (outer.item) {
      const slots = byItem.get(outer.item) ?? {};
      const current = slots[loc.slot] ?? outer.item._source.system.sp[loc.slot].value;
      slots[loc.slot] = Math.max(0, current - amount);
      byItem.set(outer.item, slots);
    } else {
      natural = Math.max(natural, amount);
    }
  }
  // Вся изношенная броня (надетая — предметы самого актора) одним запросом: по отдельности каждый предмет
  // заново пересчитывал актора и перерисовывал лист
  const updates = [];
  for (const [item, slots] of byItem) {
    updates.push({ _id: item.id, ...Object.fromEntries(Object.entries(slots).map(([slot, v]) => [`system.sp.${slot}.value`, v])) });
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  for (const [item, slots] of byItem) {
    const labels = Object.entries(slots).map(([slot, v]) => `${CONFIG.VEDMAK.ARMOR_LOCATIONS[slot] ?? slot} ${item.system.sp?.[slot]?.value ?? v}`);
    lines.push(`${item.name}: ПБ ${labels.join(", ")}.`);
  }
  if (natural && actor.type === "monster") {
    const value = Math.max(0, actor.system.armor - natural);
    await actor.update({ "system.armor": value });
    lines.push(`Броня чудовища: ${value}.`);
  }
  return lines;
}

/** Снимок исходных ПБ (`_source.system.sp`) всей надетой не-щитовой брони актора до удара (для отката). */
export function snapshotArmorSp(actor) {
  const armorBefore = {};
  for (const item of actor.itemTypes.armor ?? []) {
    if (!item.system.equipped || item.system.isShield) continue;
    armorBefore[item.id] = Object.fromEntries(Object.entries(item._source.system.sp ?? {}).map(([k, v]) => [k, v.value]));
  }
  return armorBefore;
}

/** Вычислить изменившиеся слоты ПБ по `_source.system.sp` относительно снимка `armorBefore`. */
export function diffArmorSp(actor, armorBefore) {
  const armorDeltas = {};
  for (const [id, beforeSlots] of Object.entries(armorBefore)) {
    const item = actor.items.get(id);
    if (!item) continue;
    const diff = {};
    for (const [slot, v] of Object.entries(beforeSlots)) {
      if ((item._source.system.sp?.[slot]?.value ?? v) !== v) diff[slot] = v;
    }
    if (Object.keys(diff).length) armorDeltas[id] = diff;
  }
  return armorDeltas;
}

/** Откатить износ ПБ надетой брони по сохранённым дельтам `armorDeltas`. */
export async function undoArmorWear(actor, armorDeltas) {
  const armorUpdates = [];
  for (const [id, slots] of Object.entries(armorDeltas ?? {})) {
    if (!actor.items.has(id)) continue;
    armorUpdates.push({ _id: id, ...Object.fromEntries(Object.entries(slots).map(([slot, v]) => [`system.sp.${slot}.value`, v])) });
  }
  if (armorUpdates.length) await actor.updateEmbeddedDocuments("Item", armorUpdates);
}

/** Снять эффекты-метки щита, когда щит исчерпан. */
export async function removeShieldEffects(actor) {
  const ids = actor.effects.filter(e => e.flags?.vedmak?.timed?.key === "shield" || e.flags?.vedmak?.maintain?.shield).map(e => e.id);
  if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
}

/**
 * Поглощение урона магическим щитом (Квен) — только для блокируемых атак (стр. 114).
 * @returns {Promise<{final: number, lines: string[]}>}
 */
export async function absorbByShield(actor, final, blockable = true) {
  const shieldVal = actor.system.shield?.value ?? 0;
  if (blockable === false || !(shieldVal > 0) || !(final > 0)) {
    return { final, lines: [] };
  }
  const absorbed = Math.min(final, shieldVal);
  const nextFinal = final - absorbed;
  const left = shieldVal - absorbed;
  await actor.update({ "system.shield.value": left });
  const lines = [`Щит поглотил ${absorbed} (осталось ${left}).`];
  if (!left) await removeShieldEffects(actor);
  return { final: nextFinal, lines };
}
