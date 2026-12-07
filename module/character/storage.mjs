// Хранилища — сундук, сумка, повозка, склад, умная лавка (актёр «loot», PLAN 4.115, 4.289).
//
// Взять / купить вещь — в инвентарь персонажа (с учётом наценки лавки, репутации фракции и встречного торга).
// Продать вещь в лавку — перетаскиванием или кнопкой «Продать» (с выкупом, оценкой износа и встречным торгом).
// Все мутации чужого хранилища сериализованы на активном ведущем (asGM + serialByStorage).

import { asGM, notifyUser, findRecentMessage } from "../core/sockets.mjs";
import { CURRENCY_KEYS, moneySetting, formatRate } from "../config/money.mjs";
import { STORAGE_KINDS } from "../data/actor/loot.mjs";
import { rollD10 } from "../dice/check.mjs";
import { factionShopModifiers } from "../campaign/contracts.mjs";
import { wantedShopModifiers, handleContrabandSaleRisk, scanPartyContraband } from "../campaign/wanted.mjs";
import { ccEnabled, isContrabandItem } from "../config/campaign-chronicles.mjs";
import { postCard, esc, refuse } from "../util.mjs";

const { DialogV2 } = foundry.applications.api;
const CONSUMED_ITEM_HAGGLES = new Set();

/** Такие вещи складываются с одноимёнными у персонажа (как при перетаскивании на лист персонажа). */
export const STACKABLE = ["gear", "component", "alchemical", "enhancement"];

/** Группы списка хранилища — по типу вещи, в этом порядке. */
export const STORAGE_GROUPS = [
  ["weapon", "Оружие"], ["armor", "Броня"], ["gear", "Снаряжение"], ["alchemical", "Алхимия"],
  ["component", "Компоненты"], ["recipe", "Чертежи и формулы"], ["enhancement", "Усиления"]
];

/** Количество вещи: у предметов без количества (заклинание, раса) — одна. */
export const qtyOf = item => (Number.isFinite(item.system?.quantity) ? item.system.quantity : 1);
export const hasQty = item => Number.isFinite(item.system?.quantity);

/** Текущий календарный день мира (для срока временного торга в лавке). */
export const currentWorldDay = () => Math.floor((game.time?.worldTime ?? 0) / 86400);

/** Активный итог торга на текущий день в лавке (или null, если истёк / не торговались). */
export function activeVisitHaggle(storage) {
  const vh = storage?.flags?.vedmak?.visitHaggle;
  if (!vh || typeof vh !== "object") return null;
  if (vh.day !== currentWorldDay()) return null;
  return vh;
}

/** Подобрать покупателя для предпросмотра цен/отказа на листе лавки (без диалога). */
export function resolveShopBuyer(storage = null) {
  const token = canvas?.tokens?.controlled?.find(t => t.actor?.type === "character" && t.actor !== storage && (game.user?.isGM || t.actor.isOwner));
  if (token) return token.actor;
  if (game.user?.character?.type === "character" && game.user.character !== storage) return game.user.character;
  if (!game.user?.isGM) {
    return game.actors?.find(a => a.type === "character" && a.isOwner && a !== storage) ?? null;
  }
  return null;
}

/** Причина отказа торговца в обслуживании конкретного персонажа (Заклятый враг фракции или Дурная слава Ур. 2+ в обычной лавке). */
export function shopRefusalReason(storage, actor = null) {
  if (storage?.system?.kind !== "shop") return "";
  const fac = factionShopModifiers(storage?.system?.factionId, actor);
  if (fac.refuse) {
    return `Заклятый враг фракции «${fac.faction?.name ?? ""}»: торговец отказывается обслуживать или донесёт страже.`;
  }
  const wm = wantedShopModifiers(storage, null, actor);
  if (wm.refuse) {
    return `Дурная слава Ур. ${wm.level} (${wm.regionLabel}): обычные купцы отказываются обслуживать — ищите Скупщика / Чёрный рынок.`;
  }
  return "";
}

/** Эффективная наценка лавки (%) с учётом личной репутации персонажа, торга за визит и личной Дурной славы (Ур. 1: ×2). */
export function effectiveMarkup(storage, actor = null) {
  const base = Number(storage?.system?.markup ?? 100);
  const { markupDelta } = factionShopModifiers(storage?.system?.factionId, actor);
  const haggleDelta = Number(activeVisitHaggle(storage)?.markupDelta) || 0;
  const raw = Math.max(25, base + markupDelta + haggleDelta);
  const { markupMult } = wantedShopModifiers(storage, null, actor);
  return Math.round(raw * (markupMult || 1));
}

/** Эффективный процент выкупа лавки (%) с учётом личной репутации, торга и чёрного рынка (70% контрабанда / 100% Поборник Гавенкаров). */
export function effectiveBuyback(storage, item = null, actor = null) {
  const wm = wantedShopModifiers(storage, null, actor);
  if (wm.enabled && wm.isFence && (!item || isContrabandItem(item))) {
    const haggleDelta = Number(activeVisitHaggle(storage)?.buybackDelta) || 0;
    return Math.max(10, Math.min(100, wm.contrabandBuybackPct + haggleDelta));
  }
  const base = Number(storage?.system?.buyback ?? 50);
  const { buybackDelta } = factionShopModifiers(storage?.system?.factionId, actor);
  const haggleDelta = Number(activeVisitHaggle(storage)?.buybackDelta) || 0;
  return Math.max(10, Math.min(90, base + buybackDelta + haggleDelta));
}

/** Коэффициент сохранности оружия или брони (повреждённая вещь выкупается дешевле, минимум 25%). */
export function conditionFactor(item) {
  const s = item?.system;
  if (!s) return 1;
  if (item.type === "weapon" && s.reliability?.max > 0) {
    return Math.max(0.25, Math.min(1, (s.reliability.value ?? s.reliability.max) / s.reliability.max));
  }
  if (item.type === "armor" && s.sp) {
    let cur = 0, max = 0;
    for (const loc of Object.values(s.sp)) {
      if ((loc?.max ?? 0) > 0) { cur += Math.max(0, loc.value ?? 0); max += loc.max; }
    }
    if (max > 0) return Math.max(0.25, Math.min(1, cur / max));
  }
  return 1;
}

/** Цена одной вещи в лавке (покупка), кроны: цена по книге × эффективная наценка. */
export function unitPrice(storage, item, actor = null) {
  const cost = typeof item.system?.cost === "number" ? item.system.cost : 0;
  return cost * effectiveMarkup(storage, actor) / 100;
}

/** Цена покупки нескольких с необязательной поправкой торга (% от −20 до +10) — целыми кронами вверх. */
export function priceFor(storage, item, qty, hagglePct = 0, actor = null) {
  const pct = Math.max(-20, Math.min(10, Math.round(Number(hagglePct) || 0)));
  const raw = unitPrice(storage, item, actor) * qty * (100 + pct) / 100;
  return raw > 0 ? Math.max(1, Math.ceil(raw - 1e-9)) : 0;
}

/** Цена выкупа одной вещи лавкой, кроны: цена × % выкупа × сохранность. */
export function buybackUnitPrice(storage, item, actor = null) {
  const cost = typeof item.system?.cost === "number" ? item.system.cost : 0;
  return cost * (effectiveBuyback(storage, item, actor) / 100) * conditionFactor(item);
}

/** Сумма выкупа нескольких штук при продаже в лавку (торг от −10% до +20%) — целыми кронами вниз (минимум 1 если стоит > 0). */
export function buybackPriceFor(storage, item, qty, hagglePct = 0, actor = null) {
  const pct = Math.max(-10, Math.min(20, Math.round(Number(hagglePct) || 0)));
  const raw = buybackUnitPrice(storage, item, actor) * qty * (100 + pct) / 100;
  return raw > 0 ? Math.max(1, Math.floor(raw + 1e-9)) : 0;
}

/** Кроны словами: «12 кр.». */
export const crownsLabel = n => `${formatRate(n)} ${moneySetting().list.crowns.abbr}`;

/** Точка в конце фразы — если её уже не поставило сокращение («кр.»). */
const sentence = s => (/[.!?…]$/.test(s) ? s : `${s}.`);

function computeItemHaggle(margin, mode = "buy") {
  if (mode === "buy") {
    if (margin >= 6) return { pct: -20, note: `торг удался (+${margin}): скидка 20%` };
    if (margin >= 3) return { pct: -15, note: `торг удался (+${margin}): скидка 15%` };
    if (margin >= 1) return { pct: -10, note: `торг удался (+${margin}): скидка 10%` };
    if (margin <= -5) return { pct: 10, note: `торговец рассердился (${margin}): наценка +10%` };
    return { pct: 0, note: "лавочник не уступил в цене" };
  }
  if (margin >= 6) return { pct: 20, note: `торг удался (+${margin}): выкуп +20%` };
  if (margin >= 3) return { pct: 15, note: `торг удался (+${margin}): выкуп +15%` };
  if (margin >= 1) return { pct: 10, note: `торг удался (+${margin}): выкуп +10%` };
  if (margin <= -5) return { pct: -10, note: `торговец сбил цену (${margin}): выкуп −10%` };
  return { pct: 0, note: "лавочник не прибавил к цене" };
}

async function verifyItemHagglePct({ userId, storage, hero, mode, nonce }) {
  if (!nonce || CONSUMED_ITEM_HAGGLES.has(nonce)) return { pct: 0, note: "" };
  const msg = await findRecentMessage(m => {
    if ((m.author?.id ?? m.user?.id) !== userId) return false;
    const sf = m.flags?.vedmak?.shopItemHaggle;
    const chk = m.flags?.vedmak?.check;
    if (!sf || !chk) return false;
    return sf.nonce === nonce && sf.mode === mode && sf.storageUuid === storage.uuid && sf.heroUuid === hero.uuid;
  });
  if (!msg || CONSUMED_ITEM_HAGGLES.has(nonce)) return { pct: 0, note: "" };
  CONSUMED_ITEM_HAGGLES.add(nonce);
  if (CONSUMED_ITEM_HAGGLES.size > 200) {
    CONSUMED_ITEM_HAGGLES.delete(CONSUMED_ITEM_HAGGLES.values().next().value);
  }
  const chk = msg.flags.vedmak.check;
  const sf = msg.flags.vedmak.shopItemHaggle;
  const merchBase = Number(storage?.system?.merchantSkill ?? 12);
  const verifiedDc = Math.max(Number(chk.dc ?? sf.merchTotal ?? merchBase) || 0, Math.max(0, merchBase - 10));
  return computeItemHaggle((Number(chk.total) || 0) - verifiedDc, mode);
}

/**
 * Провести встречный торг героя (`Торговля`) против лавочника (`merchantSkill + 1d10`).
 * @param {"buy"|"sell"} mode
 * @returns {Promise<{pct: number, note: string, nonce: string}|null>}
 */
export async function runShopHaggle(storage, hero, itemName, mode = "buy") {
  const merchBase = Number(storage?.system?.merchantSkill ?? 12);
  const d = await rollD10();
  const merchTotal = d.fumble ? Math.max(0, merchBase - d.fumbleValue) : merchBase + d.rollValue;
  const label = mode === "buy" ? `Торг при покупке «${itemName}»` : `Торг при продаже «${itemName}»`;
  const nonce = foundry.utils.randomID();
  const res = await hero.rollSkill("business", {
    dc: merchTotal,
    subtitle: `${label} (лавочник: ${merchTotal})`,
    flags: { shopItemHaggle: { storageUuid: storage.uuid, heroUuid: hero.uuid, mode, merchTotal, nonce } }
  });
  if (!res) return null;
  const margin = res.total - merchTotal;
  return { ...computeItemHaggle(margin, mode), nonce };
}

/**
 * Кому достаётся вещь: выделенный токен своего персонажа, назначенный пользователю персонаж, единственный свой
 * персонаж — или выбор из своих.
 */
export async function chooseHero(storage) {
  const token = canvas?.tokens?.controlled?.find(t => t.actor?.type === "character" && t.actor !== storage && t.actor.isOwner);
  if (token) return token.actor;
  if (game.user.character?.isOwner && game.user.character !== storage) return game.user.character;
  // Ведущему — персонажи игроков, игроку — свои
  const pool = game.actors.filter(a => a.type === "character" && a.isOwner && (!game.user.isGM || a.hasPlayerOwner));
  if (pool.length === 1) return pool[0];
  if (!pool.length) {
    ui.notifications.warn("Выделите токен персонажа или назначьте себе персонажа — ему достанется вещь.");
    return null;
  }
  const options = pool.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join("");
  const id = await DialogV2.prompt({
    window: { title: "Кому" },
    content: `<div class="form-group"><label>Персонаж</label><select name="hero">${options}</select></div>`,
    ok: { label: "Выбрать", callback: (event, button) => button.form.elements.hero.value },
    rejectClose: false
  });
  return id ? game.actors.get(id) : null;
}

/** Сколько взять / купить (в лавке также опция «Торговаться»). */
async function askTakeOptions(storage, item, shop, hero = null) {
  const have = qtyOf(item);
  const askQty = hasQty(item) && have > 1;
  if (!shop && !askQty) return { qty: 1, haggle: false };
  const each = shop ? ` · ${crownsLabel(unitPrice(storage, item, hero))} за штуку` : "";
  const qtyHtml = askQty
    ? `<div class="form-group"><label>Сколько</label><input type="number" name="qty" value="${shop ? 1 : have}" min="1" max="${have}" autofocus></div>`
    : `<input type="hidden" name="qty" value="1">`;
  const haggleHtml = shop && (item.system?.cost ?? 0) > 0
    ? `<label class="vd-cb-chk" style="margin-top:6px"><input type="checkbox" name="haggle"> Поторговаться (Торговля против ${storage.system.merchantSkill ?? 12} + d10)</label>`
    : "";
  const res = await DialogV2.prompt({
    window: { title: shop ? "Купить в лавке" : "Взять" },
    content: `<p>${esc(item.name)}${askQty ? ` — есть ${have}` : ""}${each}.</p>${qtyHtml}${haggleHtml}`,
    ok: {
      label: shop ? "Купить" : "Взять",
      callback: (event, button) => ({
        qty: Number(button.form.elements.qty?.value) || 1,
        haggle: !!button.form.elements.haggle?.checked
      })
    },
    rejectClose: false
  });
  if (!res) return null;
  return { qty: Math.max(1, Math.min(have, Math.floor(res.qty))), haggle: res.haggle };
}

/**
 * Взять (или купить в лавке) вещь из хранилища.
 * @param {Actor} storage — хранилище (актёр «loot», может быть токеном)
 * @param {Item} item — вещь хранилища
 * @param {{hero?: Actor, qty?: number, haggle?: boolean}} [opts]
 */
export async function takeFromStorage(storage, item, { hero = null, qty = null, haggle = null } = {}) {
  if (storage?.type !== "loot" || item?.parent !== storage) return null;
  hero ??= await chooseHero(storage);
  if (!hero) return null;
  if (!hero.isOwner) return ui.notifications.warn(`Брать вещи в инвентарь «${hero.name}» может его владелец или ведущий.`);
  const shop = storage.system.kind === "shop";
  if (shop && !game.user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) return ui.notifications.warn(refusal);
  }
  let wantHaggle = !!haggle;
  if (qty === null) {
    const picked = await askTakeOptions(storage, item, shop, hero);
    if (!picked) return null;
    qty = picked.qty;
    wantHaggle = picked.haggle;
  }
  if (!qty) return null;

  let hagglePct = 0;
  let haggleNote = "";
  let haggleNonce = "";
  if (shop && wantHaggle && (item.system?.cost ?? 0) > 0) {
    const hr = await runShopHaggle(storage, hero, item.name, "buy");
    if (!hr) return null;
    hagglePct = hr.pct;
    haggleNote = hr.note;
    haggleNonce = hr.nonce;
  }

  const price = shop ? priceFor(storage, item, qty, hagglePct, hero) : 0;
  const crowns = hero.system.money?.crowns ?? 0;
  if (price > crowns) {
    return ui.notifications.warn(`«${item.name}»: нужно ${crownsLabel(price)}, а у «${hero.name}» ${crownsLabel(crowns)} `
      + "Другие монеты можно обменять в кошельке на листе.");
  }
  const request = { storageUuid: storage.uuid, itemId: item.id, qty, heroUuid: hero.uuid, hagglePct, haggleNote, haggleNonce };
  // Всегда через единую очередь на activeGM — устраняет дюп между совладельцами одного хранилища/лавки
  return asGM("storageTake", request);
}

/** Взять / купить: выполняется строго в единой очереди на activeGM (от имени отправителя). */
async function performTake({ storageUuid, itemId, qty, heroUuid, hagglePct = 0, haggleNote = "", haggleNonce = "" }, userId) {
  const user = game.users.get(userId);
  const storage = await fromUuid(storageUuid);
  const hero = await fromUuid(heroUuid);
  if (!user || storage?.documentName !== "Actor" || storage.type !== "loot" || hero?.documentName !== "Actor" || hero === storage) return null;
  if (!storage.testUserPermission(user, "OBSERVER") || !hero.testUserPermission(user, "OWNER")) return null;
  const item = storage.items.get(itemId);
  if (!item) return null;
  const have = qtyOf(item);
  if (have <= 0) return null;
  const n = hasQty(item) ? Math.max(1, Math.min(have, Math.floor(Number(qty) || 1))) : 1;
  const shop = storage.system.kind === "shop";
  if (shop && !user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) { notifyUser(userId, refusal, "warn"); return null; }
  }
  // Цена — заново здесь; для игрока скидка подтверждается свежим броском торга в чате
  let safePct = shop ? Math.max(-20, Math.min(10, Math.round(Number(hagglePct) || 0))) : 0;
  let safeNote = haggleNote;
  if (shop && !user.isGM && (safePct !== 0 || haggleNonce)) {
    const verified = await verifyItemHagglePct({ userId, storage, hero, mode: "buy", nonce: haggleNonce });
    safePct = verified.pct;
    safeNote = verified.note;
  }
  const price = shop ? priceFor(storage, item, n, safePct, hero) : 0;
  const crowns = hero.system.money?.crowns ?? 0;
  if (price > crowns) return null;

  // В инвентарь персонажа: одинаковое складывается
  const same = STACKABLE.includes(item.type)
    && hero.items.find(i => i.type === item.type && i.name === item.name && !i.system.applied);
  if (same) await same.update({ "system.quantity": qtyOf(same) + n });
  else {
    const data = item.toObject();
    delete data._id;
    if (hasQty(item)) data.system.quantity = n;
    if ("equipped" in data.system) data.system.equipped = false;
    if ("stored" in data.system) data.system.stored = false;
    await hero.createEmbeddedDocuments("Item", [data]);
  }
  // Из хранилища
  if (!hasQty(item) || n >= have) await item.delete();
  else await item.update({ "system.quantity": have - n });
  if (price) {
    await hero.update({ "system.money.crowns": crowns - price });
    await storage.update({ "system.money.crowns": (storage.system.money.crowns ?? 0) + price });
  }
  const what = `<b>${esc(item.name)}</b>${n > 1 ? ` ×${n}` : ""}`;
  const noteTail = safeNote ? ` (${esc(String(safeNote).slice(0, 80))})` : "";
  return postCard(hero, shop ? "Покупка" : "Взято из хранилища",
    `<p>${sentence(`${esc(hero.name)}: ${what} — ${shop ? "в лавке" : "из"} «${esc(storage.name)}»${price ? ` за ${crownsLabel(price)}` : ""}${noteTail}`)}</p>`,
    { icon: `fa-solid ${STORAGE_KINDS[storage.system.kind]?.icon ?? "fa-box-archive"}` });
}

/**
 * Продать предмет героя в лавку (с оценкой сохранности, опцией торга и списанием из кассы лавки).
 */
export async function sellToShop(storage, item, { qty = null, haggle = null } = {}) {
  const hero = item?.parent;
  if (storage?.type !== "loot" || storage.system.kind !== "shop" || hero?.documentName !== "Actor" || hero === storage) return null;
  if (!hero.isOwner) return ui.notifications.warn(`Продавать вещи «${hero.name}» может владелец персонажа или ведущий.`);
  if (!game.user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) return ui.notifications.warn(refusal);
  }
  if (item.system?.equipped) return ui.notifications.warn(`«${item.name}» надето или в руках — сначала снимите.`);
  if (item.system?.applied || item.system?.tattoo?.applied) return ui.notifications.warn(`«${item.name}» уже применено к персонажу — продать нельзя.`);

  const have = qtyOf(item);
  const unitPay = buybackUnitPrice(storage, item, hero);
  if (unitPay <= 0) return ui.notifications.warn(`Лавочник не покупает «${item.name}» (нулевая цена).`);

  const contra = ccEnabled("wantedHeat") && isContrabandItem(item);
  const isFence = storage.system.shopProfile === "fence";
  const scan = contra ? scanPartyContraband(hero) : null;
  let dealMode = contra ? (scan?.hasSmugglersDen ? "clean" : (isFence ? "standard" : "dirty")) : "";

  let n = qty;
  let wantHaggle = !!haggle;
  if (n === null) {
    const askQty = hasQty(item) && have > 1;
    const cond = Math.round(conditionFactor(item) * 100);
    const condLine = cond < 100 ? ` · сохранность ${cond}%` : "";
    const qtyHtml = askQty
      ? `<div class="form-group"><label>Сколько продать (есть ${have})</label><input type="number" name="qty" value="${have}" min="1" max="${have}" autofocus></div>`
      : `<input type="hidden" name="qty" value="1">`;
    const contraHtml = contra ? `
      <div class="form-group" style="margin-top:8px">
        <label>Сбыт контрабанды (место передачи)</label>
        <select name="dealMode">
          <option value="clean"${dealMode === "clean" ? " selected" : ""}${!scan?.hasSmugglersDen && !game.user.isGM ? " disabled" : ""}>Чистая сделка (Притон контрабандистов · 0 Дурной славы)</option>
          <option value="standard"${dealMode === "standard" ? " selected" : ""}>Обычный скупщик (крупная продажа → проверка расследования ГМа)</option>
          <option value="dirty"${dealMode === "dirty" ? " selected" : ""}>Грязная сделка (корчма / рынок → автоматически +1 Дурной славы)</option>
        </select>
      </div>` : "";
    const picked = await DialogV2.prompt({
      window: { title: `Продать в лавку «${storage.name}»` },
      content: `<p><b>${esc(item.name)}</b>${contra ? ` <span class="vd-contra-tag">Контрабанда</span>` : ""} — выкуп ~${crownsLabel(unitPay)} за шт. (${effectiveBuyback(storage, item, hero)}%${condLine}).</p>
        ${qtyHtml}${contraHtml}
        <label class="vd-cb-chk" style="margin-top:6px"><input type="checkbox" name="haggle"> Поторговаться за цену (Торговля против ${storage.system.merchantSkill ?? 12} + d10)</label>`,
      ok: {
        label: "Продать",
        callback: (e, btn) => ({
          qty: Number(btn.form.elements.qty?.value) || 1,
          haggle: !!btn.form.elements.haggle?.checked,
          dealMode: btn.form.elements.dealMode?.value ?? dealMode
        })
      },
      rejectClose: false
    });
    if (!picked) return null;
    n = Math.max(1, Math.min(have, Math.floor(picked.qty)));
    wantHaggle = picked.haggle;
    if (contra) dealMode = picked.dealMode || dealMode;
  }

  let hagglePct = 0;
  let haggleNote = "";
  let haggleNonce = "";
  if (wantHaggle) {
    const hr = await runShopHaggle(storage, hero, item.name, "sell");
    if (!hr) return null;
    hagglePct = hr.pct;
    haggleNote = hr.note;
    haggleNonce = hr.nonce;
  }

  const payout = buybackPriceFor(storage, item, n, hagglePct, hero);
  const shopCrowns = storage.system.money?.crowns ?? 0;
  if (shopCrowns < payout) {
    return ui.notifications.warn(`В кассе лавки «${storage.name}» только ${crownsLabel(shopCrowns)}, а за товар нужно ${crownsLabel(payout)}.`);
  }

  const request = { storageUuid: storage.uuid, itemUuid: item.uuid, qty: n, hagglePct, haggleNote, haggleNonce, dealMode };
  return asGM("storageSell", request);
}

async function performSell({ storageUuid, itemUuid, qty, hagglePct = 0, haggleNote = "", haggleNonce = "", dealMode = "" }, userId) {
  const user = game.users.get(userId);
  const storage = await fromUuid(storageUuid);
  const item = await fromUuid(itemUuid);
  const hero = item?.parent;
  if (!user || storage?.type !== "loot" || storage.system.kind !== "shop" || item?.documentName !== "Item" || hero?.documentName !== "Actor" || hero === storage) return null;
  if (!storage.testUserPermission(user, "OBSERVER") || !hero.testUserPermission(user, "OWNER")) return null;
  if (!user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) { notifyUser(userId, refusal, "warn"); return null; }
  }
  if (item.system?.equipped || item.system?.applied || item.system?.tattoo?.applied) return null;

  const have = qtyOf(item);
  const n = hasQty(item) ? Math.max(1, Math.min(have, Math.floor(Number(qty) || 1))) : 1;
  let safePct = Math.max(-10, Math.min(20, Math.round(Number(hagglePct) || 0)));
  let safeNote = haggleNote;
  if (!user.isGM && (safePct !== 0 || haggleNonce)) {
    const verified = await verifyItemHagglePct({ userId, storage, hero, mode: "sell", nonce: haggleNonce });
    safePct = verified.pct;
    safeNote = verified.note;
  }
  const payout = buybackPriceFor(storage, item, n, safePct, hero);
  const shopCrowns = storage.system.money?.crowns ?? 0;
  if (payout <= 0 || shopCrowns < payout) return null;

  const itemName = item.name;
  const contra = ccEnabled("wantedHeat") && isContrabandItem(item);
  const isFence = storage.system.shopProfile === "fence";
  let safeDealMode = dealMode;
  if (contra) {
    const validModes = new Set(["clean", "standard", "dirty"]);
    const hasDen = scanPartyContraband(hero).hasSmugglersDen;
    if (!validModes.has(safeDealMode) || (safeDealMode === "clean" && !hasDen && !user.isGM)) {
      safeDealMode = hasDen ? "clean" : (isFence ? "standard" : "dirty");
    }
  }

  const same = STACKABLE.includes(item.type) && storage.items.find(i => i.type === item.type && i.name === item.name);
  if (same) await same.update({ "system.quantity": qtyOf(same) + n });
  else {
    const data = item.toObject();
    delete data._id;
    if (hasQty(item)) data.system.quantity = n;
    if ("equipped" in data.system) data.system.equipped = false;
    if ("stored" in data.system) data.system.stored = false;
    await storage.createEmbeddedDocuments("Item", [data]);
  }
  if (!hasQty(item) || n >= have) await item.delete();
  else await item.update({ "system.quantity": have - n });

  await storage.update({ "system.money.crowns": shopCrowns - payout });
  await hero.update({ "system.money.crowns": (hero.system.money?.crowns ?? 0) + payout });

  const what = `<b>${esc(itemName)}</b>${n > 1 ? ` ×${n}` : ""}`;
  const noteTail = safeNote ? ` (${esc(String(safeNote).slice(0, 80))})` : "";
  const msg = await postCard(hero, "Продажа в лавку",
    `<p>${sentence(`${esc(hero.name)} продал ${what} в лавку «${esc(storage.name)}» за ${crownsLabel(payout)}${noteTail}`)}</p>`,
    { icon: "fa-solid fa-coins" });

  if (contra) {
    await handleContrabandSaleRisk({ itemName, payout, dealMode: safeDealMode, heroName: hero.name, actorUuid: hero.uuid });
  }
  return msg;
}

/** Забрать все деньги хранилища (кроме лавки: её касса — у ведущего). */
export async function takeStorageMoney(storage) {
  if (storage?.type !== "loot") return null;
  if (storage.system.kind === "shop" && !game.user.isGM) return ui.notifications.warn("Касса лавки — у ведущего.");
  if (!CURRENCY_KEYS.some(k => storage.system.money[k] > 0)) return ui.notifications.info(`В «${storage.name}» нет денег.`);
  const hero = await chooseHero(storage);
  if (!hero) return null;
  if (!hero.isOwner) return ui.notifications.warn(`Класть деньги в кошелёк «${hero.name}» может его владелец или ведущий.`);
  const request = { storageUuid: storage.uuid, heroUuid: hero.uuid };
  return asGM("storageMoney", request);
}

async function performTakeMoney({ storageUuid, heroUuid }, userId) {
  const user = game.users.get(userId);
  const storage = await fromUuid(storageUuid);
  const hero = await fromUuid(heroUuid);
  if (!user || storage?.type !== "loot" || hero?.documentName !== "Actor" || !hero.system?.money) return null;
  if (!storage.testUserPermission(user, "OBSERVER") || !hero.testUserPermission(user, "OWNER")) return null;
  if (storage.system.kind === "shop" && !user.isGM) return null;
  const { list } = moneySetting();
  const heroUpdate = {}, storageUpdate = {}, parts = [];
  for (const k of CURRENCY_KEYS) {
    const n = storage.system.money[k] ?? 0;
    if (n <= 0) continue;
    heroUpdate[`system.money.${k}`] = (hero.system.money?.[k] ?? 0) + n;
    storageUpdate[`system.money.${k}`] = 0;
    parts.push(`${n} ${list[k].abbr}`);
  }
  if (!parts.length) return null;
  await storage.update(storageUpdate);
  await hero.update(heroUpdate);
  return postCard(hero, "Деньги из хранилища", `<p>${esc(hero.name)}: <b>${parts.join(", ")}</b> — из «${esc(storage.name)}».</p>`,
    { icon: "fa-solid fa-coins" });
}

/**
 * Положить свою вещь в хранилище (перетаскиванием с листа персонажа): для обычного хранилища — переносится,
 * для лавки — запускает продажу (`sellToShop`), либо ведущий может положить даром (Shift).
 */
export async function putIntoStorage(storage, item, { asGift = false } = {}) {
  const source = item?.parent;
  if (storage?.type !== "loot" || source?.documentName !== "Actor" || source === storage) return null;
  if (!source.isOwner) return ui.notifications.warn(`Брать вещи у «${source.name}» может его владелец или ведущий.`);
  if (storage.system.kind === "shop" && !asGift) {
    return sellToShop(storage, item);
  }
  if (item.system?.equipped) return ui.notifications.warn(`«${item.name}» в руках или надето — сначала снимите.`);
  if (item.system?.applied || item.system?.tattoo?.applied) return ui.notifications.warn(`«${item.name}» уже применено к персонажу — убрать в хранилище нельзя.`);
  const request = { storageUuid: storage.uuid, itemUuid: item.uuid };
  return asGM("storagePut", request);
}

async function performPut({ storageUuid, itemUuid }, userId) {
  const user = game.users.get(userId);
  const storage = await fromUuid(storageUuid);
  const item = await fromUuid(itemUuid);
  const source = item?.parent;
  if (!user || storage?.type !== "loot" || item?.documentName !== "Item" || source?.documentName !== "Actor" || source === storage) return null;
  if (!storage.testUserPermission(user, "OBSERVER") || !source.testUserPermission(user, "OWNER")) return null;
  if (storage.system.kind === "shop" && !user.isGM) return null;
  if (item.system?.equipped || item.system?.applied || item.system?.tattoo?.applied) return null;
  const n = qtyOf(item);
  const same = STACKABLE.includes(item.type) && storage.items.find(i => i.type === item.type && i.name === item.name);
  if (same) await same.update({ "system.quantity": qtyOf(same) + n });
  else {
    const data = item.toObject();
    delete data._id;
    if ("equipped" in data.system) data.system.equipped = false;
    if ("stored" in data.system) data.system.stored = false;
    await storage.createEmbeddedDocuments("Item", [data]);
  }
  await item.delete();
  return postCard(source, "Положено в хранилище",
    `<p>${esc(source.name)}: <b>${esc(item.name)}</b>${n > 1 ? ` ×${n}` : ""} — в «${esc(storage.name)}».</p>`,
    { icon: `fa-solid ${STORAGE_KINDS[storage.system.kind]?.icon ?? "fa-box-archive"}` });
}

/**
 * Изменения одного хранилища — по очереди: каждое читает остаток в начале, а пишет после ответа сервера.
 */
const storageQueues = new Map();
export function serialByStorage(fn) {
  return (request, userId) => {
    const key = request?.storageUuid ?? "";
    const run = (storageQueues.get(key) ?? Promise.resolve()).then(() => fn(request, userId));
    const tail = run.catch(() => {});
    storageQueues.set(key, tail);
    tail.then(() => { if (storageQueues.get(key) === tail) storageQueues.delete(key); });
    return run;
  };
}
export const takeQueued = serialByStorage(performTake);
export const sellQueued = serialByStorage(performSell);
export const moneyQueued = serialByStorage(performTakeMoney);
export const putQueued = serialByStorage(performPut);

/** Вид хранилища по названию — для перенесённых из старой системы: «Повозка», «Портной», «Склад». */
export function guessStorageKind(name) {
  const n = String(name ?? "").toLowerCase();
  if (/повозк|телег|фургон|карет|(?:^|[^а-яё])воз(?=$|[^а-яё])/.test(n)) return "cart";
  if (/сумк|мешок|рюкзак|котомк|ножны|кошел/.test(n)) return "bag";
  if (/лавк|магазин|портн|кузн|мастерск|банк|торгов|сыновья|аптек|трактир|корчм|каменщ|каменьщ|алхими/.test(n)) return "shop";
  if (/склад|амбар|дом|жил|лагер|шахт|тайник|подвал|хранилищ/.test(n)) return "stash";
  return "chest";
}

/**
 * Перенос из TheWitcherTRPG (PLAN 4.108) делал «добычу» персонажами с отметкой `vedmak.migratedLoot`: своего
 * хранилища тогда не было. Теперь они становятся хранилищами — вещи (и на токенах), деньги и описание сохраняются.
 * @returns {Promise<number>} сколько преобразовано
 */
export async function convertMigratedLoot() {
  const { ForcedReplacement, ForcedDeletion } = foundry.data.operators;
  const list = game.actors.filter(a => a.type === "character" && a.getFlag("vedmak", "migratedLoot"));
  for (const actor of list) {
    const src = actor._source.system ?? {};
    const notes = String(src.notes ?? "");
    const capacity = Number(notes.match(/вместимость ([\d.,]+) кг/)?.[1]?.replace(",", ".")) || 0;
    const description = notes.replace(/<p>Перенесено из старой системы: хранилище \(«добыча»\)[^<]*<\/p>/, "");
    await actor.update({
      type: "loot",
      system: ForcedReplacement.create({
        kind: guessStorageKind(actor.name), capacity, markup: 100, money: { ...(src.money ?? {}) }, description
      }),
      "flags.vedmak.migratedLoot": ForcedDeletion.create()
    });
  }
  return list.length;
}

/**
 * Создать хранилище на сцене или в папке «Хранилища» и открыть его лист (удобно из макроса или консоли).
 */
export async function createStorage({ name = "Сундук", kind = "chest", markup = 100 } = {}) {
  if (!game.user.isGM) return refuse("Создавать хранилища может только ведущий.");
  const folder = game.folders.find(f => f.type === "Actor" && f.name === "Хранилища")
    ?? await Folder.create({ name: "Хранилища", type: "Actor", color: "#5c4a28" });
  const doc = await Actor.create({
    name,
    type: "loot",
    folder: folder.id,
    ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER },
    system: { kind, markup }
  });
  doc?.sheet?.render(true);
  return doc;
}
