// Удары протезом («Лавка Клауса и Нострадамуса»): надетый протез — свой источник атаки (Борьба, удары рукой и ногой)
// со свойствами протеза и надетых модификаций (config/items.mjs, PROSTHETIC_PARTS). Протезное покрытие даёт
// Надёжность 15 и позволяет блокировать и парировать протезом Борьбой; Надёжность живёт во флаге протеза
// vedmak.reliability. Двимеритовый протез: цели — касание двимерита (кнопка в карточке урона), носителю — Энергия 0
// (data/actor/common.mjs).
//
// Модификация стоит на протезе, выбранном в её листе (флаг vedmak.prosthesis — id протеза у того же персонажа);
// без выбора — на всех надетых протезах, как было до PLAN 4.124. Починка — craft.mjs `repair`.

import { PROSTHETIC_RELIABILITY, prostheticPart, prostheticKey } from "../config/items.mjs";

const isProsthesis = i => i.type === "gear" && i.system.equipped && i.system.category === "prosthetic";
const isMod = i => i.type === "gear" && i.system.equipped && i.system.category === "prostheticMod";

/**
 * Оружие в протезе («Лавка Клауса и Нострадамуса»): модификация с выбранным в её листе оружием (флаг vedmak.weapon).
 * Ручной арбалет — выстрелы −3, но без штрафов протеза; скрытый клинок — +4 к атаке им и к скрытному выхватыванию.
 * Такое оружие готово к бою, даже если не «в руках».
 */
export const PROSTHETIC_WEAPON_MODS = {
  "ручной арбалет (протез)": { label: "Ручной арбалет в протезе", mod: -3, fits: w => !!w.system.isCrossbow },
  "скрытый клинок": { label: "Скрытый клинок", mod: 4, fits: w => !w.system.isRanged && w.system.category !== "natural" }
};
export const prostheticWeaponCfg = mod => PROSTHETIC_WEAPON_MODS[prostheticKey(mod?.name)] ?? null;

/** Модификация, в которой стоит это оружие, — надетая и на надетом протезе (или без привязки к протезу). */
export function weaponMount(actor, weapon) {
  if (!actor || !weapon) return null;
  const mod = actor.itemTypes?.gear?.find(m => isMod(m) && prostheticWeaponCfg(m) && m.flags?.vedmak?.weapon === weapon.id);
  if (!mod) return null;
  const on = actor.items.get(mod.flags?.vedmak?.prosthesis);
  if (on && !on.system.equipped) return null;
  return { mod, ...prostheticWeaponCfg(mod) };
}

/** Надетые протезы актора. */
export const equippedProstheses = actor => actor?.itemTypes?.gear?.filter(isProsthesis) ?? [];

/** Протез — предмет снаряжения «Протезы». */
export const isProstheticItem = item => item?.type === "gear" && item.system.category === "prosthetic";

/** Модификация стоит на этом протезе: выбран он или не выбран никакой. */
export const modOnProsthesis = (mod, item) => {
  const on = mod.flags?.vedmak?.prosthesis;
  return !on || on === item.id || !mod.parent?.items.has(on);
};

/**
 * Что даёт удар протезом: сам протез и надетые модификации, стоящие на нём.
 * @returns {{item: Item, accuracy: number, effects: object[], silver: string, lethal: boolean, damage: string,
 *   dimeritium: boolean, coating: boolean, relMod: number, mods: string[], reliability: {value, max}|null,
 *   fallsOff: boolean}|null}
 */
export function prostheticStrike(actor, itemId = null) {
  const list = equippedProstheses(actor);
  const item = itemId ? list.find(i => i.id === itemId) : list[0];
  if (!item) return null;
  return prostheticStats(actor, item);
}

/** Свойства протеза с его модификациями — и у снятого (лист предмета, починка). */
export function prostheticStats(actor, item) {
  const baseCfg = prostheticPart(item?.name);
  const noMods = !!baseCfg?.noMods;
  const out = { item, accuracy: 0, effects: [], silver: "", lethal: false, damage: "", dimeritium: false, coating: false,
    focus: 0, fireBlock: false, fireResist: false, noMods, relMod: 0, mods: [] };
  const attached = noMods ? [] : (actor?.itemTypes?.gear ?? []).filter(i => isMod(i) && modOnProsthesis(i, item));
  for (const part of [item, ...attached]) {
    const cfg = prostheticPart(part.name);
    if (part !== item) out.mods.push(part.name);
    out.focus = Math.max(out.focus, Number(part.system?.focus) || 0, cfg?.focus ?? 0);
    if (!cfg) continue;
    out.accuracy += cfg.accuracy ?? 0;
    for (const e of cfg.effects ?? []) if (!out.effects.some(x => x.key === e.key)) out.effects.push({ ...e });
    if (cfg.silver) out.silver = cfg.silver;
    if (cfg.lethal) out.lethal = true;
    if (cfg.damage) out.damage = cfg.damage;
    if (cfg.dimeritium) out.dimeritium = true;
    if (cfg.coating) out.coating = true;
    if (cfg.fireBlock) out.fireBlock = true;
    if (cfg.fireResist) out.fireResist = true;
    out.relMod += cfg.reliability ?? 0;
  }
  const max = (out.coating ? PROSTHETIC_RELIABILITY : 0) + out.relMod;
  out.reliability = max > 0 ? { value: Math.max(0, Math.min(max, item.flags?.vedmak?.reliability ?? max)), max } : null;
  // «Лёгкое покрытие»: без Надёжности протез отпадает после удара
  out.fallsOff = out.relMod < 0 && max <= 0;
  return out;
}

/** Лучший надетый протез-фокус («Протез из дерева Древнего Лешего»). */
export function prostheticFocus(actor) {
  let best = { focus: 0, item: null };
  for (const p of equippedProstheses(actor)) {
    const focus = Math.max(Number(p.system?.focus) || 0, prostheticPart(p.name)?.focus ?? 0);
    if (focus > best.focus) best = { focus, item: p };
  }
  return best;
}

/** Целые надетые протезы с защитой от огня («Масштабируемый протез», Надёжность > 0). */
export function fireProstheses(actor) {
  return equippedProstheses(actor).filter(p => {
    const st = prostheticStats(actor, p);
    return (st.fireBlock || st.fireResist) && (!st.reliability || st.reliability.value > 0);
  });
}

/** Надет ли целый протез с защитой от огня. */
export const hasFireProsthesis = actor => fireProstheses(actor).length > 0;

/** Сводка защиты от огня от надетых протезов. */
export function prostheticFireDefense(actor) {
  const items = fireProstheses(actor);
  return {
    resist: items.length > 0,
    canBlockFire: items.length > 0,
    items,
    names: items.map(i => i.name)
  };
}

const NON_FIRE_ELEMENTS = new Set(["water", "air", "earth"]);

/** Является ли атака или заклинание огненными (для блока и сопротивления «Масштабируемого протеза»). */
export function isFireAttack(attack = null, damageType = "") {
  const spell = attack?.spell ?? null;
  if (spell?.element === "fire") return true;
  if ((spell?.statuses ?? []).some(s => s.status === "burning")) return true;
  if ((attack?.weapon?.effects ?? []).some(e => e.key === "burning")) return true;
  if (/огн|плам|игни|дракон|пожар|пепел|горен/i.test(attack?.label ?? "")) return true;
  if (damageType === "elemental" && (!spell?.element || !NON_FIRE_ELEMENTS.has(spell.element))) return true;
  return false;
}

/**
 * Причина сопротивления урону от огненного протеза (для подключения в combat/damage.mjs):
 * возвращает название протеза (сопротивление ×½), если на цели надет целый «Масштабируемый протез»
 * и урон относится к огню; иначе пустую строку.
 */
export function prostheticFireResistReason(actor, { attack = null, damageType = "" } = {}) {
  if (!actor) return "";
  const fire = fireProstheses(actor)[0];
  if (!fire) return "";
  return isFireAttack(attack, damageType) ? fire.name : "";
}

/**
 * Износ протеза (блок, критический провал защиты). Надёжность 0 — протез отпадает (снимается).
 * @returns {Promise<{value: number, max: number, fell: boolean}|null>} null — у протеза нет Надёжности
 */
export async function wearProsthesis(actor, item, amount = 1) {
  const rel = prostheticStrike(actor, item.id)?.reliability;
  if (!rel) return null;
  const value = Math.max(0, rel.value - amount);
  await item.setFlag("vedmak", "reliability", value);
  if (!value) await item.update({ "system.equipped": false });
  return { value, max: rel.max, fell: !value };
}

/** Строка отчёта об износе протеза. */
export function wearLine(item, wear) {
  if (!wear) return "";
  return wear.fell ? `${item.name}: Надёжность 0 — протез отпал (снят).` : `${item.name}: Надёжность ${wear.value}/${wear.max}.`;
}
