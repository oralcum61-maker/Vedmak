// Умная лавка и заказы ремесленникам (PLAN 4.289):
//  - Автонаполнение ассортимента по профилю торговца (кузнец, бронник, алхимик, корчмарь, купец, чародей, конюх)
//    и размеру поселения с учётом доступности (availability);
//  - Диалог «Продать из сумки» для игроков и ведущего;
//  - Заказы на починку повреждённого оружия/брони и ковку/варку по чертежу с таймером календаря `vedmak`
//    и безопасной выдачей через сокет ведущего.

import { asGM, registerGMHandler } from "../combat/common.mjs";
import { SHOP_PROFILES, SETTLEMENT_SIZES } from "../data/actor/loot.mjs";
import {
  STACKABLE, qtyOf, hasQty, effectiveMarkup, buybackUnitPrice, crownsLabel,
  chooseHero, sellToShop, serialByStorage
} from "./storage.mjs";
import { giveItems } from "../crafting/craft.mjs";
import { compareRu, esc, normName, postCard, refuse } from "../util.mjs";

const { DialogV2 } = foundry.applications.api;
const HOUR_SEC = 3600;

/** Подобрать часы изготовления из текстового поля рецепта («9 часов», «2 дня», «30 мин»). */
export function parseCraftHours(timeText) {
  const s = String(timeText ?? "").toLowerCase();
  const mDay = s.match(/(\d+(?:[.,]\d+)?)\s*(?:дн|ден|сут)/);
  if (mDay) return Math.max(1, Math.round(Number(mDay[1].replace(",", ".")) * 24));
  const mHour = s.match(/(\d+(?:[.,]\d+)?)\s*час/);
  if (mHour) return Math.max(1, Math.round(Number(mHour[1].replace(",", "."))));
  const mMin = s.match(/(\d+)\s*мин/);
  if (mMin) return Math.max(1, Math.ceil(Number(mMin[1]) / 60));
  return 6;
}

/** Проверить, повреждён ли предмет (оружие или броня), и посчитать долю износа + стоимость починки. */
export function repairQuote(storage, item) {
  const s = item?.system;
  if (!s) return null;
  let lost = 0, max = 0;
  if (item.type === "weapon" && s.reliability?.max > 0) {
    max = s.reliability.max;
    lost = Math.max(0, max - (s.reliability.value ?? max));
  } else if (item.type === "armor" && s.sp) {
    for (const loc of Object.values(s.sp)) {
      if ((loc?.max ?? 0) > 0) {
        max += loc.max;
        lost += Math.max(0, loc.max - (loc.value ?? loc.max));
      }
    }
  }
  if (lost <= 0 || max <= 0) return null;
  const ratio = lost / max;
  const baseCost = Math.max(20, Number(s.cost) || 50);
  const rawPrice = Math.min(baseCost * 0.5, Math.max(5, Math.round(baseCost * ratio * 0.45)));
  const price = Math.max(5, Math.ceil(rawPrice * effectiveMarkup(storage) / 100));
  const hours = Math.max(2, Math.min(12, Math.ceil(lost * 0.5) + 1));
  return { lost, max, price, hours };
}

/** Подходит ли предмет компендиума профилю лавки. */
function matchesProfile(profile, packKey, doc) {
  const s = doc.system ?? {};
  const cat = String(s.category ?? "").toLowerCase();
  const kind = String(s.kind ?? "").toLowerCase();
  const nm = normName(doc.name);
  if (profile === "innkeeper") {
    if (packKey === "alchemy") return ["preparation", "other"].includes(kind) || /чай|суп|отвар/.test(nm);
    return ["food", "drink", "service", "general", "clothing", "container"].includes(cat) || /паёк|вино|пиво|хлеб|вода|ночлег|комнат|факел/.test(nm);
  }
  if (profile === "stable") {
    return ["mount", "vehicle", "tack"].includes(cat) || /лошад|конь|мул|седл|повозк|телег|упряж|подков|перемёт/.test(nm);
  }
  if (profile === "blacksmith") {
    if (packKey === "recipes") return s.kind === "blueprint" && ["weapons", "enhancements"].includes(s.category);
    if (packKey === "enhancements") return ["weapon", "rune", "crossbow"].includes(kind);
    if (packKey === "components") return ["materials", "ingots", "hides"].includes(s.group) || /желез|стал|дерев|кож|угол/.test(nm);
    return packKey === "weapons";
  }
  if (profile === "armorer") {
    if (packKey === "recipes") return s.kind === "blueprint" && ["armor", "enhancements"].includes(s.category);
    if (packKey === "enhancements") return ["armor", "glyph"].includes(kind);
    if (packKey === "components") return ["materials", "ingots", "hides"].includes(s.group) || /кож|ткан|желез|стал|нитки/.test(nm);
    return packKey === "armor";
  }
  if (profile === "alchemist") {
    if (packKey === "recipes") return s.kind === "formula";
    return packKey === "alchemy" || packKey === "components";
  }
  if (profile === "arcane") {
    if (packKey === "enhancements") return ["rune", "glyph", "runeword", "glyphword"].includes(kind);
    if (packKey === "recipes") return s.kind === "formula" || /маг|рун|глиф/.test(nm);
    return packKey === "alchemy" || packKey === "components";
  }
  return true;
}

/**
 * Автоматически наполнить лавку по профилю торговца и размеру поселения (только ведущий).
 */
export async function stockShop(storage, { profile = null, size = null, replace = true } = {}) {
  if (!game.user.isGM) return refuse("Наполнять лавку товаром может только ведущий.");
  if (storage?.type !== "loot" || storage.system.kind !== "shop") return null;

  const profKey = profile ?? storage.system.shopProfile ?? "merchant";
  const sizeKey = size ?? storage.system.settlementSize ?? "town";
  const profCfg = SHOP_PROFILES[profKey] ?? SHOP_PROFILES.merchant;
  const sizeCfg = SETTLEMENT_SIZES[sizeKey] ?? SETTLEMENT_SIZES.town;
  const allowAvail = new Set(sizeCfg.avail);

  const pool = [];
  for (const packKey of profCfg.packs) {
    const pack = game.packs.get(`vedmak.${packKey}`);
    if (!pack) continue;
    const docs = await pack.getDocuments();
    for (const d of docs) {
      const s = d.system ?? {};
      const cost = Number(s.cost) || 0;
      if (cost <= 0) continue;
      if (s.relic) continue;
      if (s.availability && !allowAvail.has(s.availability)) continue;
      if (!matchesProfile(profKey, packKey, d)) continue;
      pool.push(d);
    }
  }

  // Перемешиваем по Фишеру-Йейтсу и отбираем sizeCfg.lots уникальных лотов
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked = pool.slice(0, sizeCfg.lots);
  if (!picked.length) {
    ui.notifications.warn("Не нашлось подходящих предметов в компендиумах для этого профиля лавки.");
    return [];
  }

  if (replace && storage.items.size) {
    await storage.deleteEmbeddedDocuments("Item", storage.items.map(i => i.id));
  }

  const toCreate = picked.map(d => {
    const data = d.toObject();
    delete data._id;
    if ("equipped" in (data.system ?? {})) data.system.equipped = false;
    if ("stored" in (data.system ?? {})) data.system.stored = false;
    if (STACKABLE.includes(data.type)) {
      const avail = data.system?.availability ?? "common";
      data.system.quantity = avail === "everywhere" ? 3 + Math.floor(Math.random() * 5)
        : avail === "common" ? 2 + Math.floor(Math.random() * 3)
        : 1 + Math.floor(Math.random() * 2);
    }
    return data;
  });

  await storage.createEmbeddedDocuments("Item", toCreate);
  const upd = { "system.shopProfile": profKey, "system.settlementSize": sizeKey };
  if (replace || (storage.system.money?.crowns ?? 0) <= 0) {
    upd["system.money.crowns"] = sizeCfg.crowns;
  }
  await storage.update(upd);
  ui.notifications.info(`Лавка «${storage.name}» наполнена (${toCreate.length} позиций, профиль «${profCfg.label}»).`);
  return toCreate;
}

/** Открыть окно «Продать из сумки» (удобно игрокам без перетаскивания). */
export async function openSellDialog(storage, hero = null) {
  if (storage?.type !== "loot" || storage.system.kind !== "shop") return null;
  hero ??= await chooseHero(storage);
  if (!hero) return null;
  const sellable = hero.items
    .filter(i => !i.system?.equipped && !i.system?.applied && !i.system?.tattoo?.applied && (i.system?.cost ?? 0) > 0
      && ["weapon", "armor", "gear", "alchemical", "component", "recipe", "enhancement"].includes(i.type))
    .sort((a, b) => compareRu(a.name, b.name));
  if (!sellable.length) {
    ui.notifications.info(`У «${hero.name}» нет свободных предметов на продажу (надетое сначала снимите).`);
    return null;
  }
  const opts = sellable.map(i => {
    const q = qtyOf(i);
    const price = crownsLabel(buybackUnitPrice(storage, i));
    return `<option value="${esc(i.id)}">${esc(i.name)}${q > 1 ? ` (×${q})` : ""} — ~${price}/шт.</option>`;
  }).join("");
  const itemId = await DialogV2.prompt({
    window: { title: `Продать в лавку «${storage.name}»`, icon: "fa-solid fa-coins" },
    content: `<div class="form-group"><label>Что продаёт ${esc(hero.name)}</label><select name="itemId">${opts}</select></div>`,
    ok: { label: "Далее…", callback: (e, btn) => btn.form.elements.itemId.value },
    rejectClose: false
  });
  if (!itemId) return null;
  const item = hero.items.get(itemId);
  return item ? sellToShop(storage, item) : null;
}

/* --------------------- Заказы мастеру: починка и ковка по чертежу --------------------- */

/** Оформить заказ на починку повреждённого оружия или брони. */
export async function openRepairOrderDialog(storage, hero = null) {
  if (storage?.type !== "loot" || storage.system.kind !== "shop") return null;
  hero ??= await chooseHero(storage);
  if (!hero) return null;
  const damaged = hero.items
    .filter(i => ["weapon", "armor"].includes(i.type) && !i.system?.equipped)
    .map(i => ({ item: i, quote: repairQuote(storage, i) }))
    .filter(x => x.quote);
  if (!damaged.length) {
    ui.notifications.info(`У «${hero.name}» нет снятого повреждённого оружия или брони (сначала снимите вещь).`);
    return null;
  }

  const opts = damaged.map(({ item, quote }) =>
    `<option value="${esc(item.id)}">${esc(item.name)} (износ −${quote.lost}) — ${crownsLabel(quote.price)}, ~${quote.hours} ч.</option>`
  ).join("");
  const itemId = await DialogV2.prompt({
    window: { title: `Заказать починку: ${storage.name}`, icon: "fa-solid fa-wrench" },
    content: `<p>Вещь останется в мастерской до окончания починки по календарю Континента.</p>
      <div class="form-group"><label>Предмет (${esc(hero.name)})</label><select name="itemId">${opts}</select></div>`,
    ok: { label: "Сдать в починку", callback: (e, btn) => btn.form.elements.itemId.value },
    rejectClose: false
  });
  if (!itemId) return null;
  const hit = damaged.find(x => x.item.id === itemId);
  if (!hit) return null;
  if ((hero.system.money?.crowns ?? 0) < hit.quote.price) {
    return ui.notifications.warn(`Нужно ${crownsLabel(hit.quote.price)}, а у «${hero.name}» не хватает крон.`);
  }
  const req = { storageUuid: storage.uuid, kind: "repair", heroUuid: hero.uuid, itemUuid: hit.item.uuid };
  if (storage.isOwner) return orderCreateQueued(req, game.user.id);
  return asGM("shopOrderCreate", req);
}

/** Оформить заказ мастеру на изготовление по чертежу или формуле. */
export async function openCraftOrderDialog(storage, hero = null) {
  if (storage?.type !== "loot" || storage.system.kind !== "shop") return null;
  hero ??= await chooseHero(storage);
  if (!hero) return null;

  const heroRecipes = hero.items.filter(i => i.type === "recipe")
    .map(r => ({ uuid: r.uuid, label: `[Свой] ${r.name} · доплата ~${crownsLabel(craftFee(storage, r))}` }));
  const pack = game.packs.get("vedmak.recipes");
  const packDocs = pack ? await pack.getDocuments() : [];
  const prof = storage.system.shopProfile || "";
  const packRecipes = packDocs
    .filter(r => !prof || matchesProfile(prof, "recipes", r))
    .sort((a, b) => compareRu(a.name, b.name))
    .slice(0, 120)
    .map(r => ({ uuid: r.uuid, label: `${r.name} — ~${crownsLabel(craftFee(storage, r))}, ${parseCraftHours(r.system.time)} ч.` }));
  const all = [...heroRecipes, ...packRecipes];
  if (!all.length) return ui.notifications.info("Нет подходящих чертежей для заказа у этого мастера.");

  const picked = await DialogV2.prompt({
    window: { title: `Заказать работу мастеру: ${storage.name}`, icon: "fa-solid fa-hammer" },
    content: `<p>Оплата включает работу мастера и его материалы (с учётом наценки лавки). Изделие будет готово по времени календаря.</p>
      <div class="form-group"><label>Чертёж / формула (${esc(hero.name)})</label>
        <select name="recipeUuid">${all.map(r => `<option value="${esc(r.uuid)}">${esc(r.label)}</option>`).join("")}</select>
      </div>`,
    ok: { label: "Оформить заказ", callback: (e, btn) => btn.form.elements.recipeUuid.value },
    rejectClose: false
  });
  if (!picked) return null;
  const req = { storageUuid: storage.uuid, kind: "craft", heroUuid: hero.uuid, recipeUuid: picked };
  if (storage.isOwner) return orderCreateQueued(req, game.user.id);
  return asGM("shopOrderCreate", req);
}

/** Оформить заказ мастеру программно (для макросов и автотестов; для игрока уходит на сокет ведущего). */
export async function placeShopOrder(storage, hero, { kind = "repair", itemUuid = "", recipeUuid = "" } = {}) {
  if (storage?.type !== "loot" || storage.system.kind !== "shop" || !hero) return null;
  const req = { storageUuid: storage.uuid, kind, heroUuid: hero.uuid, itemUuid, recipeUuid };
  if (storage.isOwner) return orderCreateQueued(req, game.user.id);
  return asGM("shopOrderCreate", req);
}

function craftFee(storage, recipe) {
  const s = recipe?.system ?? {};
  const base = (Number(s.surcharge) || 0) > 0
    ? Number(s.surcharge)
    : Math.max(25, Math.round((Number(s.cost) || 100) * 0.55));
  return Math.max(10, Math.ceil(base * effectiveMarkup(storage) / 100));
}

async function performOrderCreate({ storageUuid, kind, heroUuid, itemUuid = "", recipeUuid = "" }, userId) {
  const user = game.users.get(userId);
  const storage = await fromUuid(storageUuid);
  const hero = await fromUuid(heroUuid);
  if (!user || storage?.type !== "loot" || storage.system.kind !== "shop" || hero?.documentName !== "Actor") return null;
  if (!storage.testUserPermission(user, "OBSERVER") || !hero.testUserPermission(user, "OWNER")) return null;

  const now = game.time?.worldTime ?? 0;
  const orders = foundry.utils.deepClone(storage.system.orders ?? []);
  const crowns = hero.system.money?.crowns ?? 0;

  if (kind === "repair") {
    const item = await fromUuid(itemUuid);
    if (!item || item.parent !== hero || item.system?.equipped) return null;
    const quote = repairQuote(storage, item);
    if (!quote || crowns < quote.price) return null;

    const itemData = item.toObject();
    delete itemData._id;
    // Чиним копию заранее — при выдаче герой получит исправный предмет
    if (itemData.type === "weapon" && itemData.system?.reliability) {
      itemData.system.reliability.value = itemData.system.reliability.max;
    } else if (itemData.type === "armor" && itemData.system?.sp) {
      for (const loc of Object.values(itemData.system.sp)) {
        if (loc && (loc.max ?? 0) > 0) loc.value = loc.max;
      }
    }

    const order = {
      id: foundry.utils.randomID(),
      kind: "repair",
      heroUuid: hero.uuid,
      heroName: hero.name,
      itemName: item.name,
      itemImg: item.img,
      itemData,
      recipeUuid: "",
      paidCrowns: quote.price,
      createdAt: now,
      readyAt: now + quote.hours * HOUR_SEC,
      hours: quote.hours,
      note: `Починка (износ −${quote.lost})`,
      status: "pending"
    };
    orders.push(order);
    await item.delete();
    await hero.update({ "system.money.crowns": crowns - quote.price });
    await storage.update({
      "system.money.crowns": (storage.system.money.crowns ?? 0) + quote.price,
      "system.orders": orders
    });
    await postCard(hero, "Заказ на починку",
      `<p>${esc(hero.name)} сдал <b>${esc(item.name)}</b> в «${esc(storage.name)}» за ${crownsLabel(quote.price)}. Готовность через ${quote.hours} ч.</p>`,
      { icon: "fa-solid fa-wrench" });
    return order;
  }

  if (kind === "craft") {
    const recipe = await fromUuid(recipeUuid);
    if (!recipe || recipe.type !== "recipe") return null;
    const price = craftFee(storage, recipe);
    if (crowns < price) return null;
    const hours = parseCraftHours(recipe.system.time);
    const resultName = recipe.system.result?.name || recipe.name.replace(/^(?:Чертёж|Формула):\s*/i, "");
    const order = {
      id: foundry.utils.randomID(),
      kind: "craft",
      heroUuid: hero.uuid,
      heroName: hero.name,
      itemName: resultName,
      itemImg: recipe.img,
      itemData: {},
      recipeUuid: recipe.uuid,
      paidCrowns: price,
      createdAt: now,
      readyAt: now + hours * HOUR_SEC,
      hours,
      note: `Изготовление по «${recipe.name}»`,
      status: "pending"
    };
    orders.push(order);
    await hero.update({ "system.money.crowns": crowns - price });
    await storage.update({
      "system.money.crowns": (storage.system.money.crowns ?? 0) + price,
      "system.orders": orders
    });
    await postCard(hero, "Заказ мастеру",
      `<p>${esc(hero.name)} заказал <b>${esc(resultName)}</b> в «${esc(storage.name)}» за ${crownsLabel(price)}. Готовность через ${hours} ч.</p>`,
      { icon: "fa-solid fa-hammer" });
    return order;
  }
  return null;
}

/** Найти готовый предмет в компендиумах по названию результата чертежа. */
async function resolveCraftedItemData(recipe) {
  const res = recipe?.system?.result ?? {};
  const targetName = res.name || recipe?.name?.replace(/^(?:Чертёж|Формула):\s*/i, "") || "Изделие";
  const packs = ["weapons", "armor", "gear", "alchemy", "enhancements", "components"];
  for (const k of packs) {
    const p = game.packs.get(`vedmak.${k}`);
    if (!p) continue;
    const hit = (await p.getIndex()).find(e => normName(e.name) === normName(targetName));
    if (hit) {
      const doc = await p.getDocument(hit._id);
      if (doc) return { data: doc.toObject(), quantity: Math.max(1, Number(res.quantity) || 1) };
    }
  }
  return {
    data: {
      name: targetName,
      type: ["weapon", "armor", "gear", "alchemical", "component", "enhancement"].includes(res.type) ? res.type : "gear",
      img: recipe?.img || "icons/tools/smithing/anvil.webp",
      system: { quantity: Math.max(1, Number(res.quantity) || 1), cost: recipe?.system?.cost ?? 0, description: recipe?.system?.description ?? "" }
    },
    quantity: Math.max(1, Number(res.quantity) || 1)
  };
}

/** Забрать готовый заказ из мастерской (игрок — когда вышел срок; ведущий — в любой момент). */
export async function claimShopOrder(storage, orderId) {
  if (storage?.type !== "loot") return null;
  const order = (storage.system.orders ?? []).find(o => o.id === orderId && o.status === "pending");
  if (!order) return null;
  const now = game.time?.worldTime ?? 0;
  if (!game.user.isGM && now < (order.readyAt ?? 0)) {
    const leftH = Math.ceil(((order.readyAt ?? 0) - now) / HOUR_SEC);
    return ui.notifications.info(`Заказ «${order.itemName}» ещё в работе (осталось ~${leftH} ч.).`);
  }
  const req = { storageUuid: storage.uuid, orderId };
  if (storage.isOwner) return orderClaimQueued(req, game.user.id);
  return asGM("shopOrderClaim", req);
}

async function performOrderClaim({ storageUuid, orderId }, userId) {
  const user = game.users.get(userId);
  const storage = await fromUuid(storageUuid);
  if (!user || storage?.type !== "loot") return null;
  const orders = foundry.utils.deepClone(storage.system.orders ?? []);
  const idx = orders.findIndex(o => o.id === orderId && o.status === "pending");
  if (idx < 0) return null;
  const order = orders[idx];
  const hero = await fromUuid(order.heroUuid);
  if (!hero || (!user.isGM && !hero.testUserPermission(user, "OWNER"))) return null;
  const now = game.time?.worldTime ?? 0;
  if (!user.isGM && now < (order.readyAt ?? 0)) return null;

  if (order.kind === "repair" && order.itemData?.name) {
    const data = foundry.utils.deepClone(order.itemData);
    delete data._id;
    await hero.createEmbeddedDocuments("Item", [data]);
  } else {
    const recipe = order.recipeUuid ? await fromUuid(order.recipeUuid).catch(() => null) : null;
    const itemEntry = await resolveCraftedItemData(recipe);
    await giveItems(hero, [itemEntry]);
  }

  orders.splice(idx, 1);
  await storage.update({ "system.orders": orders });
  await postCard(hero, "Заказ выдан",
    `<p>${esc(hero.name)} забрал готовый заказ <b>${esc(order.itemName)}</b> из «${esc(storage.name)}».</p>`,
    { icon: "fa-solid fa-check" });
  return true;
}

/** Отменить заказ и вернуть деньги (и предмет, если это починка) — только ведущий. */
export async function cancelShopOrder(storage, orderId) {
  if (!game.user.isGM || storage?.type !== "loot") return null;
  const orders = foundry.utils.deepClone(storage.system.orders ?? []);
  const idx = orders.findIndex(o => o.id === orderId);
  if (idx < 0) return null;
  const [order] = orders.splice(idx, 1);
  const hero = await fromUuid(order.heroUuid).catch(() => null);
  if (hero) {
    if (order.paidCrowns > 0) {
      await hero.update({ "system.money.crowns": (hero.system.money?.crowns ?? 0) + order.paidCrowns });
      await storage.update({ "system.money.crowns": Math.max(0, (storage.system.money?.crowns ?? 0) - order.paidCrowns) });
    }
    if (order.kind === "repair" && order.itemData?.name) {
      const data = foundry.utils.deepClone(order.itemData);
      delete data._id;
      await hero.createEmbeddedDocuments("Item", [data]);
    }
  }
  await storage.update({ "system.orders": orders });
  ui.notifications.info(`Заказ «${order.itemName}» отменён, оплата возвращена.`);
  return true;
}

const orderCreateQueued = serialByStorage(performOrderCreate);
const orderClaimQueued = serialByStorage(performOrderClaim);
registerGMHandler("shopOrderCreate", orderCreateQueued);
registerGMHandler("shopOrderClaim", orderClaimQueued);

let shopHooksRegistered = false;
export function registerShopHooks() {
  if (shopHooksRegistered) return;
  shopHooksRegistered = true;
  // Когда календарь движется вперёд — обновляем открытые листы лавок с активными заказами
  Hooks.on("updateWorldTime", () => {
    for (const app of foundry.applications.instances.values()) {
      if (app.actor?.type === "loot" && app.actor.system.orders?.length && app.rendered) {
        app.render();
      }
    }
  });
}
