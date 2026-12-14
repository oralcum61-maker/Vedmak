// Усиления брони, руны и глифы (корник стр. 90, 256).
//
//  • Усиление брони — набор накладок на все надетые части: полный ход, инструменты ремесленника, Изготовление СЛ 14.
//    Даёт +ПБ и сопротивления; снять — Изготовление СЛ 15. Уничтожение брони уничтожает и усиление.
//  • Руна — на оружие, глиф — на броню, в свободную ячейку усиления; снять нельзя, камень одноразовый.

import { CRAFTING, CROSSBOW_MODS, crossbowModLimit, ENCHANT_SLOTS, MAX_ENHANCEMENT_SLOTS, glyphFx } from "../config/crafting.mjs";
import { buildSkillParts } from "../core/skill-parts.mjs";
import { spPlus, RUNEWORD_FX, runewordFx, weaponRunewords, actorRuneword } from "./glyphs.mjs";
export { RUNEWORD_FX, runewordFx, weaponRunewords, actorRuneword };
import { ARMOR_LOCATIONS } from "../config/items.mjs";
import { dialogCheck } from "../dice/check.mjs";
import { postCard, spendOne, esc, once, serialByKey } from "../util.mjs";
import { hasTool, findItemData, giveItem } from "./craft.mjs";
import { playSound } from "../fx/sounds.mjs";

const { DialogV2 } = foundry.applications.api;
const enhQueues = new Map();

function hasLiveItem(actor, item) {
  const live = actor?.items?.get(item?.id);
  return live && (Number(live.system?.quantity ?? 1) || 0) > 0 ? live : null;
}

async function craftingCheck(actor, dc, title) {
  const extra = !hasTool(actor, "craftsman") ? [{ label: "Без инструментов ремесленника", value: -4 }] : [];
  return dialogCheck({ actor, title, parts: buildSkillParts(actor, "crafting", { extra }), dc });
}

/** Выбрать предметы галочками. */
async function pickTargets(title, candidates, { multiple = false, hint = "" } = {}) {
  if (!candidates.length) return null;
  const rows = candidates.map((c, i) => multiple
    ? `<label class="check"><input type="checkbox" name="t${i}" ${c.checked ? "checked" : ""}> ${esc(c.label)}</label>`
    : `<option value="${i}">${esc(c.label)}</option>`).join("");
  const content = `<div class="vedmak-roll-dialog">${multiple ? rows : `<div class="form-group"><label>Куда</label><select name="target">${rows}</select></div>`}
    ${hint ? `<p class="hint">${hint}</p>` : ""}</div>`;
  const result = await DialogV2.wait({
    window: { title }, classes: ["vedmak", "vedmak-dialog"], content,
    buttons: [{ action: "ok", label: "Далее", default: true,
      callback: (e, b) => multiple ? candidates.filter((c, i) => b.form.elements[`t${i}`].checked) : [candidates[Number(b.form.elements.target.value)]] },
      { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  return result && result !== "cancel" && result.length ? result : null;
}

/**
 * Что усиление делает с оружием — по его данным: эффект оружия (зазубривание — кровотечение), «Серебряное (2d6)»,
 * «+N к надёжности», «+N к точности». Прежде такие наборы шли веткой брони и тратились впустую.
 */
function weaponEnhancementPlan(s) {
  const text = `${s.effect ?? ""} ${s.description ?? ""}`;
  return {
    effect: s.weaponEffect?.key ? { key: s.weaponEffect.key, value: s.weaponEffect.value ?? "" } : null,
    silver: text.match(/Серебрян\S*\s*\(([^)]+)\)/i)?.[1]?.trim() ?? "",
    reliability: Number(text.match(/\+\s*(\d+)\s*к\s*надёжности/i)?.[1] ?? 0),
    accuracy: Number(text.match(/\+\s*(\d+)\s*к\s*точности/i)?.[1] ?? 0)
  };
}

/** Усиление оружия: проверка Изготовления, правка оружия, набор расходуется. */
async function attachWeaponEnhancement(actor, item) {
  const plan = weaponEnhancementPlan(item.system);
  if (!plan.effect && !plan.silver && !plan.reliability && !plan.accuracy) {
    return ui.notifications.warn(`«${item.name}»: непонятно, что усиление делает с оружием — правьте оружие вручную.`);
  }
  const weapons = actor.itemTypes.weapon.filter(w => w.system.category !== "natural");
  const chosen = await pickTargets(`${item.name}: на какое оружие`, weapons.map(w => ({
    item: w, label: `${w.name}${w.system.equipped ? "" : " (не в руках)"}`
  })), { hint: `Изготовление СЛ ${CRAFTING.attachDc}, полный ход, нужны инструменты ремесленника. Изменение постоянное.` });
  if (!chosen) return null;
  const weapon = chosen[0].item;
  const check = await craftingCheck(actor, CRAFTING.attachDc, `Усиление оружия: ${item.name}`);
  if (!check?.success) return null;

  return serialByKey(enhQueues, actor.uuid, async () => {
    const liveItem = hasLiveItem(actor, item);
    const liveWeapon = actor.items.get(weapon.id);
    if (!liveItem || !liveWeapon || liveWeapon.system.category === "natural") {
      return ui.notifications.warn("Оружие или набор усиления больше недоступны.");
    }
    const src = liveWeapon.system.toObject();
    const update = {};
    const lines = [];
    if (plan.effect) {
      const effects = foundry.utils.deepClone(src.effects ?? []);
      const same = effects.find(e => e.key === plan.effect.key);
      const pct = v => parseInt(String(v).replace(/[^\d]/g, ""), 10) || 0;
      if (same) {
        if (/%/.test(String(plan.effect.value)) && /%/.test(String(same.value))) {
          same.value = `${pct(same.value) + pct(plan.effect.value)}%`;
        } else if (plan.effect.value) {
          same.value = plan.effect.value;
        }
      } else {
        effects.push({ ...plan.effect });
      }
      update["system.effects"] = effects;
      lines.push(`Эффект «${CONFIG.VEDMAK.WEAPON_EFFECTS?.[plan.effect.key]?.label ?? plan.effect.key}»: ${same ? same.value : plan.effect.value}.`);
    }
    if (plan.silver) { update["system.silverDamage"] = plan.silver; lines.push(`Серебро: ${plan.silver}.`); }
    if (plan.reliability) {
      update["system.reliability.max"] = (src.reliability?.max ?? 0) + plan.reliability;
      update["system.reliability.value"] = (src.reliability?.value ?? 0) + plan.reliability;
      lines.push(`Надёжность +${plan.reliability}.`);
    }
    if (plan.accuracy) { update["system.accuracy"] = (src.accuracy ?? 0) + plan.accuracy; lines.push(`Точность +${plan.accuracy}.`); }
    await liveWeapon.update(update);
    await spendOne(liveItem);
    playSound("craft-forge");
    return postCard(actor, `${liveItem.name} → ${liveWeapon.name}`, lines.map(l => `<p>${esc(l)}</p>`).join(""), { icon: "fa-solid fa-hammer" });
  });
}

/** Прикрепить усиление, руну или глиф из инвентаря. */
export async function attachEnhancement(actor, item) {
  if (!actor || !item) return null;
  return once(item, "attachEnhancement", async () => {
    const s = item.system;
    if (s.kind === "rune") return attachRune(actor, item);
    if (s.kind === "glyph") return attachGlyph(actor, item);
    if (s.kind === "crossbow") return attachCrossbowMod(actor, item);
    if (s.kind === "runeword" || s.kind === "glyphword") return attachEnchantment(actor, item);
    if (s.kind === "weapon") return attachWeaponEnhancement(actor, item);
    if (s.kind === "slot") return attachSlot(actor, item);

    const armors = actor.itemTypes.armor.filter(a => !a.system.isShield && a.system.covers.length);
    const candidates = armors.map(a => ({
      item: a, checked: a.system.equipped && a.system.freeSlots > 0,
      label: `${a.name}${a.system.equipped ? "" : " (не надета)"} — ячеек свободно: ${a.system.freeSlots}`
    }));
    const chosen = await pickTargets(`${item.name}: на какую броню`, candidates, {
      multiple: true, hint: `Один набор ставится на все выбранные части и снимается с них разом. Изготовление СЛ ${CRAFTING.attachDc}, полный ход, нужны инструменты ремесленника.`
    });
    if (!chosen) return null;
    const noSlot = chosen.filter(c => c.item.system.freeSlots <= 0);
    if (noSlot.length) return ui.notifications.warn(`Нет свободных ячеек: ${noSlot.map(c => c.item.name).join(", ")}.`);
    const check = await craftingCheck(actor, CRAFTING.attachDc, `Усиление брони: ${item.name}`);
    if (!check?.success) return null;

    return serialByKey(enhQueues, actor.uuid, async () => {
      const liveItem = hasLiveItem(actor, item);
      if (!liveItem) return ui.notifications.warn("Набор усиления больше не найден в инвентаре.");
      const liveArmors = chosen.map(c => actor.items.get(c.item.id)).filter(Boolean);
      if (liveArmors.length !== chosen.length) {
        return ui.notifications.warn("Одна из выбранных частей брони была удалена — усиление отменено.");
      }
      const noSlotNow = liveArmors.filter(a => a.system.freeSlots <= 0);
      if (noSlotNow.length) {
        return ui.notifications.warn(`Нет свободных ячеек: ${noSlotNow.map(a => a.name).join(", ")}.`);
      }

      // Один набор — одно наложение (стр. 90): все выбранные части помнят общий номер набора
      // во флаге `armorKits`, чтобы снять набор целиком и вернуть ровно один. Вес набора — на первой части.
      const kit = foundry.utils.randomID();
      const updates = [];
      for (const [i, armor] of liveArmors.entries()) {
        const sp = foundry.utils.deepClone(armor.system.toObject().sp);
        for (const loc of Object.keys(ARMOR_LOCATIONS)) {
          if (sp[loc].max > 0) { sp[loc].max += s.sp; sp[loc].value += s.sp; }
        }
        const ctEnh = liveItem.flags?.vedmak?.ctEnhancement ?? "";
        const enhancements = [...armor.system.toObject().enhancements,
          {
            name: liveItem.name, kind: "armor", sp: s.sp, resist: [...s.resistances],
            effect: s.effect, element: "", kitId: kit,
            ...(ctEnh ? { ctEnhancement: ctEnh } : {})
          }];
        const weight = i === 0 ? s.weight : 0;
        const update = {
          _id: armor.id,
          "system.sp": sp, "system.enhancements": enhancements,
          "flags.vedmak.armorKits": [...armorKits(armor), { id: kit, name: liveItem.name, weight, ...(ctEnh ? { ctEnhancement: ctEnh } : {}) }]
        };
        if (weight) update["system.weight"] = Math.round((armor.system.weight + weight) * 10) / 10;
        updates.push(update);
      }
      if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
      await spendOne(liveItem);
      playSound("craft-forge");
      return postCard(actor, "Усиление брони", `<p><b>${esc(liveItem.name)}</b> → ${liveArmors.map(a => esc(a.name)).join(", ")}: +${s.sp} ПБ${s.resistances.length ? `, сопротивления: ${s.resistances.map(r => resistLabel(r)).join(", ")}` : ""}.</p>`,
        { icon: "fa-solid fa-shield-halved" });
    });
  });
}

function resistLabel(key) {
  return { slashing: "режущему", piercing: "колющему", bludgeoning: "дробящему", elemental: "огню/стихиям", bleeding: "кровотечению", poison: "яду" }[key] ?? key;
}

/** Наборы усиления на части брони: [{id, name, weight}] — общий номер у всех частей одного набора. */
function armorKits(armor) {
  return foundry.utils.deepClone(armor.flags?.vedmak?.armorKits ?? []);
}

/**
 * Снять усиление брони (Изготовление СЛ 15), вернуть набор в инвентарь.
 * Набор, наложенный на несколько частей, снимается со всех разом и возвращается один (стр. 90);
 * его вес уходит с той части, на которую был записан.
 */
export async function detachEnhancement(actor, armor, index) {
  const e = armor?.system?.enhancements?.[index];
  if (!e) return null;
  if (e.kind !== "armor") return ui.notifications.warn("Руны и глифы снять нельзя.");
  const kitId = e.kitId || armorKits(armor).find(k => k.name === e.name)?.id || "";
  const sig = { name: e.name, sp: Number(e.sp) || 0, effect: String(e.effect ?? ""), kitId };
  return once(armor, `detach:${kitId || `${index}:${e.name}`}`, async () => {
    const check = await craftingCheck(actor, CRAFTING.detachDc, `Снять усиление: ${sig.name}`);
    if (!check?.success) return null;
    return serialByKey(enhQueues, actor.uuid, async () => {
      const liveArmor = actor.items.get(armor.id);
      const pieces = sig.kitId
        ? actor.itemTypes.armor.filter(a => armorKits(a).some(k => k.id === sig.kitId))
        : (liveArmor ? [liveArmor] : []);
      const matchesSig = x => x?.kind === "armor" && (
        sig.kitId
          ? x.kitId === sig.kitId
          : (x.name === sig.name && (Number(x.sp) || 0) === sig.sp && String(x.effect ?? "") === sig.effect)
      );
      const updates = [];
      const touched = [];
      for (const piece of pieces) {
        const enhancements = piece.system.toObject().enhancements;
        let resolvedAt = -1;
        if (piece.id === armor.id && matchesSig(enhancements[index])) {
          resolvedAt = index;
        } else {
          resolvedAt = enhancements.findIndex(matchesSig);
        }
        if (resolvedAt < 0 && sig.kitId) {
          resolvedAt = enhancements.findIndex(x => x.kind === "armor" && x.name === sig.name);
        }
        if (resolvedAt < 0) continue;
        const [removed] = enhancements.splice(resolvedAt, 1);
        const deltaSp = Math.max(0, Number(removed.sp) || 0);
        const sp = foundry.utils.deepClone(piece.system.toObject().sp);
        for (const loc of Object.keys(ARMOR_LOCATIONS)) {
          if (sp[loc].max > 0) {
            const newMax = Math.max(0, sp[loc].max - deltaSp);
            sp[loc].max = newMax;
            sp[loc].value = Math.max(0, Math.min(newMax, (Number(sp[loc].value) || 0) - deltaSp));
          }
        }
        const update = { _id: piece.id, "system.sp": sp, "system.enhancements": enhancements };
        if (sig.kitId) {
          const kits = armorKits(piece);
          const own = kits.find(k => k.id === sig.kitId);
          if (own?.weight) update["system.weight"] = Math.max(0, Math.round((piece.system.weight - own.weight) * 10) / 10);
          update["flags.vedmak.armorKits"] = kits.filter(k => k.id !== sig.kitId);
        }
        updates.push(update);
        touched.push(piece);
      }
      if (!updates.length) return ui.notifications.warn(`Усиление «${sig.name}» уже снято.`);
      await actor.updateEmbeddedDocuments("Item", updates);
      await giveItem(actor, await findItemData(sig.name, "enhancement"), 1);
      const from = touched.map(p => `«${esc(p.name)}»`).join(", ");
      return postCard(actor, "Усиление снято", `<p><b>${esc(sig.name)}</b> снято с ${from} и возвращено в снаряжение.</p>`, { icon: "fa-solid fa-shield-halved" });
    });
  });
}

/** Стоит ли на предмете рунное или глифово слово: зачарование других рун и глифов не пускает (PLAN 4.11). */
export function isEnchanted(item) {
  if (item.type === "weapon") return item.system.runes.some(e => (e.slots || 1) > 1);
  if (item.type === "armor") return item.system.enhancements.some(e => e.kind === "glyph" && (e.slots || 1) > 1);
  return false;
}

async function attachRune(actor, item) {
  // Поверх рунного слова руну не нанести, даже если ячейка свободна
  const weapons = actor.itemTypes.weapon.filter(w => w.system.freeSlots > 0 && !isEnchanted(w));
  if (!weapons.length) return ui.notifications.warn("Нет оружия со свободной ячейкой усиления (на зачарованное руну не нанести).");
  const chosen = await pickTargets(`${item.name}: на какое оружие`, weapons.map(w => ({ item: w, label: `${w.name} — ячеек: ${w.system.freeSlots}` })),
    { hint: "Руну нельзя снять; камень расходуется." });
  if (!chosen) return null;
  const weapon = chosen[0].item;
  return serialByKey(enhQueues, actor.uuid, async () => {
    const liveItem = hasLiveItem(actor, item);
    const liveWeapon = actor.items.get(weapon.id);
    if (!liveItem || !liveWeapon || liveWeapon.system.freeSlots <= 0 || isEnchanted(liveWeapon)) {
      return ui.notifications.warn("Нет свободной ячейки усиления или оружие уже зачаровано.");
    }
    const we = liveItem.system.weaponEffect;
    const effects = liveWeapon.system.toObject().effects;
    effects.push({ key: we.key || "rune", value: we.key ? we.value : liveItem.system.effect, source: liveItem.name });
    await liveWeapon.update({ "system.effects": effects });
    await spendOne(liveItem);
    playSound("craft-rune");
    return postCard(actor, "Руна нанесена", `<p><b>${esc(liveItem.name)}</b> → «${esc(liveWeapon.name)}»: ${esc(liveItem.system.effect)}</p>`, { icon: "fa-solid fa-gem" });
  });
}

async function attachGlyph(actor, item) {
  // Поверх глифова слова глиф не нанести, даже если ячейка свободна
  const armors = actor.itemTypes.armor.filter(a => a.system.freeSlots > 0 && !isEnchanted(a));
  if (!armors.length) return ui.notifications.warn("Нет брони со свободной ячейкой усиления (на зачарованную глиф не нанести).");
  const chosen = await pickTargets(`${item.name}: на какую броню`, armors.map(a => ({ item: a, label: `${a.name} — ячеек: ${a.system.freeSlots}` })),
    { hint: "Глиф нельзя снять; камень расходуется." });
  if (!chosen) return null;
  const armor = chosen[0].item;
  return serialByKey(enhQueues, actor.uuid, async () => {
    const liveItem = hasLiveItem(actor, item);
    const liveArmor = actor.items.get(armor.id);
    if (!liveItem || !liveArmor || liveArmor.system.freeSlots <= 0 || isEnchanted(liveArmor)) {
      return ui.notifications.warn("Нет свободной ячейки усиления или броня уже зачарована.");
    }
    // «Глиф укрепления» прибавляет ПБ брони сразу, как набор усиления (PLAN 4.179); прочие эффекты — из справочника
    const sp = glyphFx(liveItem.name)?.sp ?? 0;
    const enhancements = [...liveArmor.system.toObject().enhancements,
      { name: liveItem.name, kind: "glyph", sp, resist: [], effect: liveItem.system.effect, element: liveItem.system.element }];
    const update = { "system.enhancements": enhancements };
    if (sp) update["system.sp"] = spPlus(liveArmor.system.toObject().sp, sp);
    await liveArmor.update(update);
    await spendOne(liveItem);
    playSound("craft-rune");
    return postCard(actor, "Глиф нанесён", `<p><b>${esc(liveItem.name)}</b> → «${esc(liveArmor.name)}»: ${esc(liveItem.system.effect)}</p>`, { icon: "fa-solid fa-gem" });
  });
}

/** Целы ли оружие или броня: полная надёжность, у брони — полная ПБ во всех частях. */
function isIntact(item) {
  const s = item.system;
  if (item.type === "armor") {
    const parts = Object.values(s.sp ?? {}).filter(p => (p?.max ?? 0) > 0);
    if (parts.some(p => p.value < p.max)) return false;
  }
  return !(s.reliability?.max > 0) || s.reliability.value >= s.reliability.max;
}

/**
 * Слот зачарования («Том Хаоса», стр. 115): пустая ячейка усиления оружию или броне. Работа и проверка Ремесла —
 * при изготовлении по чертежу; здесь ячейка ставится на выбранный предмет. Предмет цел, ячеек меньше трёх.
 */
async function attachSlot(actor, item) {
  const candidates = [...actor.itemTypes.weapon, ...actor.itemTypes.armor]
    .filter(i => i.system.category !== "natural" && (i.system.enhancementSlots ?? 0) < MAX_ENHANCEMENT_SLOTS && isIntact(i));
  if (!candidates.length) {
    return ui.notifications.warn(`Нет оружия или брони, куда встанет ячейка: нужна полная надёжность (у брони — ПБ), и ячеек меньше ${MAX_ENHANCEMENT_SLOTS}.`);
  }
  const chosen = await pickTargets(`${item.name}: какому предмету`, candidates.map(i => ({
    item: i, label: `${i.name} — ячеек: ${i.system.enhancementSlots ?? 0} из ${MAX_ENHANCEMENT_SLOTS}`
  })), { hint: "В ячейку войдут только руны и глифы. Убрать ячейку нельзя." });
  if (!chosen) return null;
  const target = chosen[0].item;
  return serialByKey(enhQueues, actor.uuid, async () => {
    const liveItem = hasLiveItem(actor, item);
    const liveTarget = actor.items.get(target.id);
    if (!liveItem || !liveTarget || liveTarget.system.category === "natural"
      || (liveTarget.system.enhancementSlots ?? 0) >= MAX_ENHANCEMENT_SLOTS || !isIntact(liveTarget)) {
      return ui.notifications.warn(`Нельзя добавить ячейку: предмет повреждён или уже достиг предела (${MAX_ENHANCEMENT_SLOTS}).`);
    }
    const slots = (liveTarget.system.enhancementSlots ?? 0) + 1;
    await liveTarget.update({ "system.enhancementSlots": slots });
    await spendOne(liveItem);
    playSound("craft-rune");
    return postCard(actor, "Слот зачарования", `<p>«${esc(liveTarget.name)}»: новая ячейка усиления — теперь их ${slots}.</p>`, { icon: "fa-solid fa-gem" });
  });
}

/** Поставить модификацию на арбалет: полный ход, без проверки (DLC «Фургончик Родольфа»). */
async function attachCrossbowMod(actor, item) {
  const key = modKey(item.name);
  const bows = actor.itemTypes.weapon.filter(w => w.system.isCrossbow);
  if (!bows.length) return ui.notifications.warn("Нет арбалета, на который это ставится.");
  const candidates = bows.map(w => ({
    item: w,
    label: `${w.name} — модификаций: ${w.system.crossbowMods.length} из ${crossbowModLimit(w)}`
  }));
  const chosen = await pickTargets(`${item.name}: на какой арбалет`, candidates,
    { hint: "Полный ход, без проверки. Снять — тоже полный ход." });
  if (!chosen) return null;
  const bow = chosen[0].item;
  return serialByKey(enhQueues, actor.uuid, async () => {
    const liveItem = hasLiveItem(actor, item);
    const liveBow = actor.items.get(bow.id);
    if (!liveItem || !liveBow) return ui.notifications.warn("Арбалет или модификация больше недоступны.");
    const mods = liveBow.system.toObject().crossbowMods;
    if (mods.length >= crossbowModLimit(liveBow)) {
      return ui.notifications.warn(`На «${liveBow.name}» больше модификаций не влезает.`);
    }
    if (mods.some(m => m.key === key)) {
      return ui.notifications.warn("Модификация такого вида на этом арбалете уже стоит.");
    }
    mods.push({ name: liveItem.name, key });
    await liveBow.update({ "system.crossbowMods": mods });
    await spendOne(liveItem);
    playSound("craft-forge");
    return postCard(actor, "Модификация поставлена",
      `<p><b>${esc(liveItem.name)}</b> → «${esc(liveBow.name)}»: ${esc(liveItem.system.effect)}</p>`,
      { icon: "fa-solid fa-screwdriver-wrench" });
  });
}

/** Снять модификацию с арбалета и вернуть её в снаряжение. */
export async function detachCrossbowMod(actor, weapon, index) {
  const initialMod = weapon?.system?.crossbowMods?.[index];
  if (!initialMod) return null;
  return serialByKey(enhQueues, actor.uuid, async () => {
    const liveWeapon = actor.items.get(weapon.id);
    if (!liveWeapon) return null;
    const mods = liveWeapon.system.toObject().crossbowMods;
    let at = mods[index]?.key === initialMod.key && mods[index]?.name === initialMod.name ? index
      : mods.findIndex(m => m.key === initialMod.key && m.name === initialMod.name);
    if (at < 0) return null;
    const [mod] = mods.splice(at, 1);
    await liveWeapon.update({ "system.crossbowMods": mods });
    await giveItem(actor, await findItemData(mod.name, "enhancement"), 1);
    return postCard(actor, "Модификация снята",
      `<p><b>${esc(mod.name)}</b> снята с «${esc(liveWeapon.name)}» и возвращена в снаряжение.</p>`,
      { icon: "fa-solid fa-screwdriver-wrench" });
  });
}

/** Вид модификации по названию — ключ из CROSSBOW_MODS. */
function modKey(name) {
  const n = name.toLowerCase();
  if (n.includes("прицел")) return "sight";
  if (n.includes("ворот")) return "windlass";
  if (n.includes("тетива")) return "string";
  if (n.includes("балансировочное")) return "balance";
  if (n.includes("стремя")) return "stirrup";
  return Object.keys(CROSSBOW_MODS)[0];
}

/** Сколько ячеек доступно под рунное/глифовое слово после сжигания старых рун и глифов (накладки брони не сгорают). */
function enchantableSlots(t, isWeapon) {
  const total = Number(t.system.enhancementSlots ?? 0);
  if (isWeapon) return total;
  const nonBurnable = (t.system.enhancements ?? []).filter(e => e.kind === "armor").length;
  return Math.max(0, total - nonBurnable);
}

/** Рунное или глифово слово: зачарование занимает две-три ячейки и не терпит других рун и глифов. */
async function attachEnchantment(actor, item) {
  const s = item.system;
  const weapon = s.kind === "runeword";
  const slots = ENCHANT_SLOTS[s.size] ?? ENCHANT_SLOTS.small;
  const rwFx = weapon ? runewordFx(item.name) : null;
  const allowsShield = /щит/i.test(s.effect ?? "");
  const targets = weapon
    ? [
        ...actor.itemTypes.weapon,
        ...(allowsShield ? actor.itemTypes.armor.filter(a => a.system.isShield) : [])
      ]
    : actor.itemTypes.armor.filter(a => !a.system.isShield || allowsShield);
  // Предмет несёт только одно зачарование: второе слово поверх первого не ляжет.
  // Старые руны/глифы сгорают при наложении, поэтому считаем все ячейки за вычетом несгораемых накладок брони.
  const free = targets.filter(t => enchantableSlots(t, t.type === "weapon") >= slots && !isEnchanted(t));
  if (!free.length) {
    return ui.notifications.warn(`Нужен незачарованный предмет с достаточным числом ячеек усиления: ${slots}.`);
  }
  const chosen = await pickTargets(`${item.name}: на что наложить`,
    free.map(t => ({ item: t, label: `${t.name} — ячеек под зачарование: ${enchantableSlots(t, t.type === "weapon")} (свободно: ${t.system.freeSlots})` })),
    { hint: `Зачарование занимает ${slots} ячейки. Другие руны и глифы на предмете при этом сгорают, `
          + "и новых наложить уже нельзя." });
  if (!chosen) return null;
  const target = chosen[0].item;
  const check = await craftingCheck(actor, s.size === "large" ? 21 : 15, `Зачарование: ${item.name}`);
  if (!check?.success) return null;

  return serialByKey(enhQueues, actor.uuid, async () => {
    const liveItem = hasLiveItem(actor, item);
    const liveTarget = actor.items.get(target.id);
    if (!liveItem || !liveTarget || isEnchanted(liveTarget) || enchantableSlots(liveTarget, liveTarget.type === "weapon") < slots) {
      return ui.notifications.warn(`Невозможно наложить зачарование: предмет уже зачарован или не хватает ячеек (${slots}).`);
    }
    const extraLines = [];
    if (liveTarget.type === "weapon") {
      const srcObj = liveTarget.system.toObject();
      const effects = (srcObj.effects ?? []).filter(e => !e.source);
      effects.push({ key: "rune", value: s.effect, source: liveItem.name, slots });
      const update = { "system.effects": effects };
      if (rwFx?.reliability) {
        update["system.reliability.max"] = (srcObj.reliability?.max ?? 0) + rwFx.reliability;
        update["system.reliability.value"] = (srcObj.reliability?.value ?? 0) + rwFx.reliability;
        extraLines.push(`Надёжность +${rwFx.reliability}.`);
      }
      if (rwFx?.accuracy) {
        update["system.accuracy"] = (srcObj.accuracy ?? 0) + rwFx.accuracy;
        extraLines.push(`Точность +${rwFx.accuracy}.`);
      }
      await liveTarget.update(update);
    } else {
      const srcObj = liveTarget.system.toObject();
      const all = srcObj.enhancements;
      const kept = all.filter(e => e.kind === "armor");
      // Сгоревшие глифы уносят свою ПБ («Глиф укрепления»), слово «Вес» приносит свою (PLAN 4.179)
      const burnt = all.filter(e => e.kind !== "armor").reduce((n, e) => n + (e.sp || 0), 0);
      const sp = weapon ? 0 : (glyphFx(liveItem.name)?.sp ?? 0);
      kept.push({ name: liveItem.name, kind: "glyph", sp, resist: [], effect: s.effect,
                  element: s.element, slots });
      const update = { "system.enhancements": kept };
      if (sp - burnt) update["system.sp"] = spPlus(srcObj.sp, sp - burnt);
      if (rwFx?.reliability) {
        update["system.reliability.max"] = (srcObj.reliability?.max ?? 0) + rwFx.reliability;
        update["system.reliability.value"] = (srcObj.reliability?.value ?? 0) + rwFx.reliability;
        extraLines.push(`Надёжность +${rwFx.reliability}.`);
      }
      await liveTarget.update(update);
    }
    await spendOne(liveItem);
    playSound("craft-rune");
    const suffix = extraLines.length ? ` (${extraLines.join(" ")})` : "";
    return postCard(actor, "Зачарование наложено",
      `<p><b>${esc(liveItem.name)}</b> → «${esc(liveTarget.name)}»: ${esc(s.effect)}${suffix}</p>`, { icon: "fa-solid fa-wand-sparkles" });
  });
}
