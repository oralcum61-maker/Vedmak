// Лавка мастера создания: разделы, страница выдачи и краткие характеристики товара (вынесено из wizard.mjs).

import { WEAPON_CATEGORIES, ARMOR_WEIGHT_CLASS, GEAR_CATEGORIES } from "../config/items.mjs";
import { ALCHEMY_KINDS, COMPONENT_GROUPS, ENHANCEMENT_KINDS } from "../config/crafting.mjs";
import { plainText } from "../util.mjs";

/** Лавка мастера: какие типы предметов продаются и под каким разделом. */
export const SHOP_PAGE = 120;
export const SHOP_CATS = { weapon: "Оружие", armor: "Броня", gear: "Снаряжение", alchemical: "Алхимия", component: "Компоненты", enhancement: "Усиления" };
export const SHOP_TYPES = { weapon: "weapon", armor: "armor", gear: "gear", alchemical: "alchemical", component: "component", enhancement: "enhancement" };

const ARMOR_SUBS = { head: "Голова", torso: "Туловище", legs: "Ноги", shield: "Щиты", other: "Прочее" };

/** Подкатегория и краткая строка характеристик товара для лавки мастера. */
export function describeShopItem(type, sys, weight) {
  const parts = [];
  let sub = "";
  let subLabel = "";
  if (type === "weapon") {
    sub = sys.category || "other";
    subLabel = WEAPON_CATEGORIES[sub] ?? "Оружие";
    parts.push(subLabel);
    if (sys.damage) parts.push(`Урон ${sys.damage}${sys.silverDamage ? ` / сер. ${sys.silverDamage}` : ""}`);
    if (sys.accuracy) parts.push(`Точн ${sys.accuracy > 0 ? "+" : ""}${sys.accuracy}`);
    if (sys.hands) parts.push(`${sys.hands}р`);
    if (sys.range) parts.push(sys.range);
  } else if (type === "armor") {
    const sp = sys.sp ?? {};
    const vals = Object.entries(sp).filter(([, v]) => Number(v?.max) > 0);
    if (sys.isShield) {
      sub = "shield";
      subLabel = ARMOR_SUBS.shield;
      parts.push(subLabel);
      const rel = Number(sys.reliability?.max) || 0;
      if (rel) parts.push(`Над ${rel}`);
    } else {
      const locs = vals.map(([k]) => k);
      sub = locs.includes("torso") ? "torso" : locs.includes("head") ? "head" : (locs.includes("rightLeg") || locs.includes("leftLeg")) ? "legs" : "other";
      subLabel = ARMOR_SUBS[sub];
      const maxSp = vals.length ? Math.max(...vals.map(([, v]) => Number(v.max) || 0)) : 0;
      const wc = ARMOR_WEIGHT_CLASS[sys.weightClass] ?? "";
      if (wc) parts.push(`${wc} · ${subLabel.toLowerCase()}`);
      else parts.push(subLabel);
      if (maxSp) parts.push(`ПБ ${maxSp}`);
    }
    if (Number(sys.encumbrance) > 0) parts.push(`Сков ${sys.encumbrance}`);
  } else if (type === "alchemical") {
    sub = sys.kind || "preparation";
    subLabel = ALCHEMY_KINDS[sub] ?? "Алхимия";
    parts.push(subLabel);
    if (Number(sys.toxicity) > 0) parts.push(`Токс ${sys.toxicity}%`);
    if (sys.effect) parts.push(plainText(sys.effect).slice(0, 56));
  } else if (type === "gear") {
    sub = sys.category || "general";
    subLabel = GEAR_CATEGORIES[sub] ?? "Снаряжение";
    parts.push(subLabel);
    if (Number(sys.focus) > 0) parts.push(`Фокус ${sys.focus}`);
    else if (sys.effect) parts.push(plainText(sys.effect).slice(0, 56));
  } else if (type === "component") {
    sub = sys.group || "materials";
    subLabel = COMPONENT_GROUPS[sub] ?? "Компоненты";
    parts.push(subLabel);
  } else if (type === "enhancement") {
    sub = sys.kind || "armor";
    subLabel = ENHANCEMENT_KINDS[sub] ?? "Усиление";
    parts.push(subLabel);
    if (Number(sys.sp) > 0) parts.push(`+${sys.sp} ПБ`);
    else if (sys.effect) parts.push(plainText(sys.effect).slice(0, 56));
  }
  if (weight > 0) parts.push(`${weight} кг`);
  return { sub, subLabel, meta: parts.join(" · ") };
}

/** Предметы, у которых есть число штук: докладываются до нужного (остальные при повторе пропускаются). */
export const STACKABLE_TYPES = ["gear", "component", "alchemical"];
