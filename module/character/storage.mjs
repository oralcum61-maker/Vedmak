// Хранилища — сундук, сумка, повозка, склад, умная лавка (актёр «loot», PLAN 4.115, 4.289).
//
// Взять / купить вещь — в инвентарь персонажа (с учётом наценки лавки, репутации фракции и встречного торга).
// Продать вещь в лавку — перетаскиванием или кнопкой «Продать» (с выкупом, оценкой износа и встречным торгом).
// Все мутации чужого хранилища сериализованы на активном ведущем (asGM + serialByStorage).

import { asGM, notifyUser, findRecentMessage, verifiedCheckTotal } from "../core/sockets.mjs";
import { CURRENCY_KEYS, currencies, toCrowns, moneySetting, formatRate } from "../config/money.mjs";
import { STORAGE_KINDS } from "../data/actor/loot.mjs";
import { rollD10 } from "../dice/check.mjs";
import { factionShopModifiers } from "../campaign/contracts.mjs";
import { wantedShopModifiers, handleContrabandSaleRisk, scanPartyContraband } from "../campaign/wanted.mjs";
import { computeLivePriceModifiers } from "./live-prices.mjs";
import { ccEnabled, isContrabandItem } from "../config/campaign-chronicles.mjs";
import { postCard, esc, refuse, serialByKey } from "../util.mjs";
import { isContainer } from "../config/containers.mjs";

const { DialogV2 } = foundry.applications.api;
const CONSUMED_ITEM_HAGGLES = new Set();

/** Такие вещи складываются с одноимёнными у персонажа (как при перетаскивании на лист персонажа). */
export const STACKABLE = ["gear", "component", "alchemical", "enhancement"];

/** Можно ли безопасно объединять предмет со стопкой одноимённых вещей (никогда не сливать уникальные чеки, тома, трофеи, контейнеры, тату/мутагены). */
export function isStackMergeable(item) {
  if (!item || !STACKABLE.includes(item.type)) return false;
  if (isContainer(item)) return false;
  if (item.system?.applied || item.system?.tattoo?.applied) return false;
  const fl = item.flags?.vedmak;
  if (fl?.bankCheck || fl?.tomeUuid || fl?.tomePageFrag || fl?.trophy || fl?.tattoo?.applied || fl?.mutagen?.applied) return false;
  return true;
}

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

/** Эффективная наценка лавки (%) с учётом личной репутации персонажа, живых цен, торга за визит и личной Дурной славы (Ур. 1: ×2). */
export function effectiveMarkup(storage, actor = null, item = null) {
  const base = Number(storage?.system?.markup ?? 100);
  const { markupDelta } = factionShopModifiers(storage?.system?.factionId, actor);
  const { markupDelta: liveDelta } = computeLivePriceModifiers(storage, item);
  const haggleDelta = Number(activeVisitHaggle(storage)?.markupDelta) || 0;
  const raw = Math.max(25, base + markupDelta + liveDelta + haggleDelta);
  const { markupMult } = wantedShopModifiers(storage, null, actor);
  return Math.round(raw * (markupMult || 1));
}

/** Эффективный процент выкупа лавки (%) с учётом личной репутации, живых цен, торга и чёрного рынка. */
export function effectiveBuyback(storage, item = null, actor = null) {
  const wm = wantedShopModifiers(storage, null, actor);
  if (wm.enabled && wm.isFence && (!item || isContrabandItem(item))) {
    const haggleDelta = Number(activeVisitHaggle(storage)?.buybackDelta) || 0;
    return Math.max(10, Math.min(100, wm.contrabandBuybackPct + haggleDelta));
  }
  const base = Number(storage?.system?.buyback ?? 50);
  const { buybackDelta } = factionShopModifiers(storage?.system?.factionId, actor);
  const { buybackDelta: liveBuyDelta } = computeLivePriceModifiers(storage, item);
  const haggleDelta = Number(activeVisitHaggle(storage)?.buybackDelta) || 0;
  return Math.max(10, Math.min(90, base + buybackDelta + liveBuyDelta + haggleDelta));
}

/** Коэффициент сохранности оружия или брони (повреждённая вещь выкупается дешевле, минимум 25%). */
export function conditionFactor(item) {
  const s = item?.system;
  if (!s) return 1;
  if ((item.type === "weapon" || s.isShield) && s.reliability?.max > 0) {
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
  return cost * effectiveMarkup(storage, actor, item) / 100;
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

/**
 * Рассчитать списание суммы `priceCrowns` из кошелька `actor` с авторазменом прочих валют при нехватке крон.
 * Возвращает план обновления (`ok`, `converted`, `update`, `rollbackUpdate`, `exchanged`, `changeCrowns`, `note`, `totalCrowns`).
 */
export function planSpendWithConversion(actor, priceCrowns) {
  const price = Math.max(0, Math.ceil(Number(priceCrowns) || 0));
  const money = actor?.system?.money ?? {};
  const rawCrowns = Number.isFinite(Number(money.crowns)) ? Math.floor(Number(money.crowns)) : 0;
  const crowns = Math.max(0, rawCrowns);
  const totalAll = Math.floor(toCrowns(money) + 1e-6);
  if (price <= 0) {
    return { ok: true, converted: false, price: 0, crowns: rawCrowns, totalCrowns: totalAll, update: null, rollbackUpdate: null, exchanged: [], changeCrowns: 0, note: "" };
  }
  if (rawCrowns >= price) {
    return {
      ok: true,
      converted: false,
      price,
      crowns: rawCrowns,
      totalCrowns: totalAll,
      update: { "system.money.crowns": rawCrowns - price },
      rollbackUpdate: { "system.money.crowns": rawCrowns },
      exchanged: [],
      changeCrowns: 0,
      note: ""
    };
  }
  const others = currencies()
    .filter(c => c.key !== "crowns" && c.rate > 0 && Math.floor(Number(money[c.key]) || 0) > 0)
    .map(c => ({ ...c, have: Math.floor(Number(money[c.key]) || 0) }));
  const deficit = price - crowns;
  const otherTotal = others.reduce((s, c) => s + c.have * c.rate, 0);
  const totalCrowns = Math.floor(crowns + otherTotal + 1e-6);
  if (otherTotal + 1e-6 < deficit) {
    return { ok: false, converted: false, price, crowns, totalCrowns, deficit, update: null, rollbackUpdate: null, exchanged: [], changeCrowns: 0, note: "" };
  }

  const used = Object.create(null);
  let remaining = deficit;
  let gained = 0;

  // Фаза 1: забираем целые монеты, не перебирая сверх нехватки
  for (const c of others) {
    if (remaining <= 1e-9) break;
    const take = Math.min(c.have, Math.floor((remaining + 1e-9) / c.rate));
    if (take > 0) {
      used[c.key] = take;
      remaining -= take * c.rate;
      gained += take * c.rate;
    }
  }
  // Фаза 2: остаток покрываем самыми дешёвыми доступными монетами; сдачу возвращаем в кроны
  if (remaining > 1e-9) {
    const bySmallRate = others
      .map(c => ({ ...c, left: c.have - (used[c.key] ?? 0) }))
      .filter(c => c.left > 0)
      .sort((a, b) => a.rate - b.rate);
    for (const c of bySmallRate) {
      if (remaining <= 1e-9) break;
      const take = Math.min(c.left, Math.ceil((remaining - 1e-9) / c.rate));
      if (take > 0) {
        used[c.key] = (used[c.key] ?? 0) + take;
        remaining -= take * c.rate;
        gained += take * c.rate;
      }
    }
    // Если крупная монета из фазы 2 перекрыла часть мелких из фазы 1 — вернуть лишние мелкие монеты
    for (const c of [...others].sort((a, b) => a.rate - b.rate)) {
      const taken = used[c.key] ?? 0;
      if (taken <= 0) continue;
      const excess = gained - deficit;
      if (excess + 1e-9 < c.rate) continue;
      const putBack = Math.min(taken, Math.floor((excess + 1e-9) / c.rate));
      if (putBack > 0) {
        used[c.key] = taken - putBack;
        gained -= putBack * c.rate;
      }
    }
  }

  const gainedCrowns = Math.floor(gained + 1e-6);
  if (gainedCrowns < deficit) {
    return { ok: false, converted: false, price, crowns, totalCrowns, deficit, update: null, rollbackUpdate: null, exchanged: [], changeCrowns: 0, note: "" };
  }
  const changeCrowns = Math.max(0, gainedCrowns - deficit);
  const debtCrowns = rawCrowns < 0 ? rawCrowns : 0;
  const update = { "system.money.crowns": debtCrowns + changeCrowns };
  const rollbackUpdate = { "system.money.crowns": rawCrowns };
  const exchanged = [];
  for (const c of others) {
    const count = used[c.key] ?? 0;
    if (count <= 0) continue;
    update[`system.money.${c.key}`] = c.have - count;
    rollbackUpdate[`system.money.${c.key}`] = c.have;
    exchanged.push({ key: c.key, label: c.label, abbr: c.abbr, count, crownsValue: Math.round(count * c.rate * 100) / 100 });
  }
  const coinsText = exchanged.map(e => `${e.count} ${e.abbr}`).join(", ");
  const note = changeCrowns > 0
    ? `авторазмен: ${coinsText} (сдача ${crownsLabel(changeCrowns)})`
    : `авторазмен: ${coinsText}`;
  return { ok: true, converted: true, price, crowns, totalCrowns, update, rollbackUpdate, exchanged, changeCrowns, note };
}

/**
 * Списать `priceCrowns` крон из кошелька `actor`; при нехватке крон автоматически разменяет прочие валюты кошелька.
 * @param {Actor} actor
 * @param {number} priceCrowns
 * @param {{notify?: boolean}} [opts]
 */
export async function spendWithConversion(actor, priceCrowns, { notify = false } = {}) {
  const plan = planSpendWithConversion(actor, priceCrowns);
  if (!plan.ok) return plan;
  if (plan.update) await actor.update(plan.update);
  if (notify && plan.converted && plan.note) {
    ui.notifications?.info?.(`${actor.name}: ${plan.note}.`);
  }
  return plan;
}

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

/** Проверка, что бросок сообщения торга — честный 1d10 и основа не превышает реальный навык «Торговля» героя. */
export function isValidHaggleRoll(msg, hero) {
  const chk = msg?.flags?.vedmak?.check;
  const rolls = msg?.rolls ?? [];
  if (!chk || !rolls.length) return false;
  const isPureD10 = roll => {
    if (!roll || !Array.isArray(roll.dice) || roll.dice.length !== 1) return false;
    if (Array.isArray(roll.terms) && roll.terms.length !== 1) return false;
    const die = roll.dice[0];
    if (!die || die.faces !== 10 || die.number !== 1) return false;
    const formula = String(roll.formula ?? "").replace(/\s+/g, "").toLowerCase();
    if (formula !== "1d10x10" && formula !== "1d10") return false;
    const sum = (die.results ?? []).reduce((s, r) => s + (r?.active === false ? 0 : (Number(r?.result) || 0)), 0);
    return sum === Number(roll.total);
  };
  const natural = Number(rolls[0]?.dice?.[0]?.results?.[0]?.result);
  if (!isPureD10(rolls[0])) return false;
  if (natural === 1 && !isPureD10(rolls[1])) return false;
  const luck = Number(chk.luck) || 0;
  const maxLuck = Math.max(0, Number(hero?.system?.luck?.max ?? hero?.system?.stats?.luck?.total ?? 10));
  if (luck < 0 || luck > maxLuck) return false;
  const businessBase = Number(hero?.system?.skills?.business?.base ?? 0);
  const base = Number(chk.base);
  const maxBase = businessBase + maxLuck + 10;
  if (!Number.isFinite(base) || base > maxBase) return false;
  return true;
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
  // Аудит R3 (SEC-13): итог торга — сверенный с настоящими чистыми 1d10 кубами и реальным навыком героя
  const realTotal = msg && isValidHaggleRoll(msg, hero) ? verifiedCheckTotal(msg) : null;
  if (!msg || realTotal === null || CONSUMED_ITEM_HAGGLES.has(nonce)) return { pct: 0, note: "" };
  CONSUMED_ITEM_HAGGLES.add(nonce);
  if (CONSUMED_ITEM_HAGGLES.size > 200) {
    CONSUMED_ITEM_HAGGLES.delete(CONSUMED_ITEM_HAGGLES.values().next().value);
  }
  const chk = msg.flags.vedmak.check;
  const sf = msg.flags.vedmak.shopItemHaggle;
  const merchBase = Number(storage?.system?.merchantSkill ?? 12);
  // Бросок лавочника выполняется на стороне ведущего (activeGM): клиент не может подделать заниженную СЛ.
  const d = await rollD10();
  const gmMerchTotal = d.fumble ? Math.max(0, merchBase - d.fumbleValue) : merchBase + d.rollValue;
  const claimed = Number(chk.dc ?? sf.merchTotal);
  const verifiedDc = Number.isFinite(claimed) ? Math.max(gmMerchTotal, Math.min(claimed, merchBase + 10)) : gmMerchTotal;
  const res = computeItemHaggle(realTotal - verifiedDc, mode);
  return { ...res, note: `${res.note}, лавочник: ${verifiedDc}` };
}

/**
 * Провести встречный торг героя (`Торговля`) против лавочника (`merchantSkill + 1d10`).
 * @param {"buy"|"sell"} mode
 * @returns {Promise<{pct: number, note: string, nonce: string, pendingGmVerify?: boolean}|null>}
 */
export async function runShopHaggle(storage, hero, itemName, mode = "buy") {
  const merchBase = Number(storage?.system?.merchantSkill ?? 12);
  const label = mode === "buy" ? `Торг при покупке «${itemName}»` : `Торг при продаже «${itemName}»`;
  const nonce = foundry.utils.randomID();
  if (!game.user?.isGM) {
    const res = await hero.rollSkill("business", {
      subtitle: `${label} (лавочник: база ${merchBase} + 1d10)`,
      flags: { shopItemHaggle: { storageUuid: storage.uuid, heroUuid: hero.uuid, mode, merchBase, nonce } }
    });
    if (!res) return null;
    return { pct: 0, note: "", nonce, pendingGmVerify: true };
  }
  const d = await rollD10();
  const merchTotal = d.fumble ? Math.max(0, merchBase - d.fumbleValue) : merchBase + d.rollValue;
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
    classes: ["vedmak", "vedmak-dialog"],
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
    classes: ["vedmak", "vedmak-dialog"],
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
  let pendingGmVerify = false;
  if (shop && wantHaggle && (item.system?.cost ?? 0) > 0) {
    const hr = await runShopHaggle(storage, hero, item.name, "buy");
    if (!hr) return null;
    hagglePct = hr.pct;
    haggleNote = hr.note;
    haggleNonce = hr.nonce;
    pendingGmVerify = Boolean(hr.pendingGmVerify);
  }

  const price = shop ? priceFor(storage, item, qty, pendingGmVerify ? -20 : hagglePct, hero) : 0;
  if (price > 0) {
    const plan = planSpendWithConversion(hero, price);
    if (!plan.ok) {
      const extra = plan.totalCrowns > plan.crowns ? ` (всего в валютах ≈ ${crownsLabel(plan.totalCrowns)})` : "";
      return ui.notifications.warn(`«${item.name}»: нужно ${crownsLabel(price)}, а у «${hero.name}» ${crownsLabel(plan.crowns)}${extra}.`);
    }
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
  if (price > 0 && !planSpendWithConversion(hero, price).ok) {
    notifyUser(userId, `«${item.name}»: не хватает монет (нужно ${crownsLabel(price)}).`, "warn");
    return null;
  }

  const origData = item.toObject();
  const itemName = item.name;
  const itemType = item.type;
  const mergeable = isStackMergeable(item);
  const itemHasQty = hasQty(item);
  const deleteSource = !itemHasQty || n >= have;

  // Сначала списываем/удаляем у источника, затем выдаём получателю (с откатом при сбое)
  if (deleteSource) await item.delete();
  else await item.update({ "system.quantity": have - n });

  let createdHeroId = null;
  let mergedHeroItem = null;
  let mergedPrevQty = 0;
  try {
    // В инвентарь персонажа: одинаковое складывается (не в сумки, не «не при себе» и не уникальные чеки/тома/контейнеры)
    const same = mergeable
      && hero.items.find(i => i.type === itemType && i.name === itemName && !i.system.applied && !i.system.inside && !i.system.stored && isStackMergeable(i));
    if (same) {
      mergedHeroItem = same;
      mergedPrevQty = qtyOf(same);
      await same.update({ "system.quantity": mergedPrevQty + n });
    } else {
      const data = foundry.utils.deepClone(origData);
      delete data._id;
      if (itemHasQty) data.system.quantity = n;
      if ("equipped" in data.system) data.system.equipped = false;
      if ("stored" in data.system) data.system.stored = false;
      if ("inside" in data.system) data.system.inside = "";
      const created = await hero.createEmbeddedDocuments("Item", [data]);
      createdHeroId = created?.[0]?.id ?? null;
    }
  } catch (err) {
    if (deleteSource) {
      const restore = foundry.utils.deepClone(origData);
      delete restore._id;
      await storage.createEmbeddedDocuments("Item", [restore]).catch(() => {});
    } else {
      const cur = storage.items.get(itemId);
      if (cur) await cur.update({ "system.quantity": qtyOf(cur) + n }).catch(() => {});
    }
    throw err;
  }

  let payRes = null;
  if (price) {
    payRes = await spendWithConversion(hero, price);
    if (!payRes?.ok) {
      // Откатить выдачу на случай гонки кошелька
      if (createdHeroId && hero.items.has(createdHeroId)) await hero.deleteEmbeddedDocuments("Item", [createdHeroId]).catch(() => {});
      if (mergedHeroItem && hero.items.has(mergedHeroItem.id)) await mergedHeroItem.update({ "system.quantity": mergedPrevQty }).catch(() => {});
      if (deleteSource) {
        const restore = foundry.utils.deepClone(origData);
        delete restore._id;
        await storage.createEmbeddedDocuments("Item", [restore]).catch(() => {});
      } else {
        const cur = storage.items.get(itemId);
        if (cur) await cur.update({ "system.quantity": qtyOf(cur) + n }).catch(() => {});
      }
      notifyUser(userId, `«${itemName}»: недостаточно монет (нужно ${crownsLabel(price)}).`, "warn");
      return null;
    }
    await storage.update({ "system.money.crowns": (storage.system.money.crowns ?? 0) + price });
    if (payRes.converted && payRes.note) notifyUser(userId, `${hero.name}: ${payRes.note}.`, "info");
  }
  const what = `<b>${esc(itemName)}</b>${n > 1 ? ` ×${n}` : ""}`;
  const noteParts = [
    safeNote ? esc(String(safeNote).slice(0, 80)) : "",
    payRes?.converted && payRes.note ? esc(payRes.note) : ""
  ].filter(Boolean);
  const noteTail = noteParts.length ? ` (${noteParts.join("; ")})` : "";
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
      classes: ["vedmak", "vedmak-dialog"],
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
  let pendingGmVerify = false;
  if (wantHaggle) {
    const hr = await runShopHaggle(storage, hero, item.name, "sell");
    if (!hr) return null;
    hagglePct = hr.pct;
    haggleNote = hr.note;
    haggleNonce = hr.nonce;
    pendingGmVerify = Boolean(hr.pendingGmVerify);
  }

  const payout = buybackPriceFor(storage, item, n, pendingGmVerify ? -10 : hagglePct, hero);
  const shopCrowns = storage.system.money?.crowns ?? 0;
  if (shopCrowns < payout) {
    return ui.notifications.warn(`В кассе лавки «${storage.name}» только ${crownsLabel(shopCrowns)}, а за товар нужно ${crownsLabel(payout)}.`);
  }

  const request = { storageUuid: storage.uuid, itemUuid: item.uuid, qty: n, hagglePct, haggleNote, haggleNonce, dealMode };
  return asGM("storageSell", request);
}

/**
 * Массовая продажа партии предметов героя в лавку за один проход с одной сводной карточкой в чат.
 * @param {Actor} storage
 * @param {Actor} hero
 * @param {Array<{itemUuid: string, qty?: number}>} items
 * @param {{dealMode?: string}} [opts]
 */
export async function sellBatchToShop(storage, hero, items, { dealMode = "" } = {}) {
  if (storage?.type !== "loot" || storage.system.kind !== "shop" || hero?.documentName !== "Actor" || hero === storage) return null;
  if (!hero.isOwner) return ui.notifications.warn(`Продавать вещи «${hero.name}» может владелец персонажа или ведущий.`);
  if (!game.user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) return ui.notifications.warn(refusal);
  }
  const clean = (Array.isArray(items) ? items : [])
    .filter(x => x?.itemUuid)
    .map(x => ({ itemUuid: String(x.itemUuid), qty: Math.max(1, Math.floor(Number(x.qty) || 1)) }));
  if (!clean.length) return null;
  return asGM("storageSell", { storageUuid: storage.uuid, batch: true, heroUuid: hero.uuid, items: clean, dealMode });
}

async function performSellBatch({ storageUuid, heroUuid, items = [], dealMode = "" }, userId) {
  const user = game.users.get(userId);
  const storage = await fromUuid(storageUuid);
  const hero = await fromUuid(heroUuid);
  if (!user || storage?.type !== "loot" || storage.system.kind !== "shop" || hero?.documentName !== "Actor" || hero === storage) return null;
  if (!storage.testUserPermission(user, "OBSERVER") || !hero.testUserPermission(user, "OWNER")) return null;
  if (!user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) { notifyUser(userId, refusal, "warn"); return null; }
  }

  const seenIds = new Set();
  const valid = [];
  for (const entry of items ?? []) {
    const item = await fromUuid(entry?.itemUuid).catch(() => null);
    if (!item || item.documentName !== "Item" || item.parent !== hero) continue;
    if (seenIds.has(item.id)) continue;
    if (item.system?.equipped || item.system?.applied || item.system?.tattoo?.applied) continue;
    const have = qtyOf(item);
    if (have <= 0) continue;
    const n = hasQty(item) ? Math.max(1, Math.min(have, Math.floor(Number(entry.qty) || have))) : 1;
    const payout = buybackPriceFor(storage, item, n, 0, hero);
    if (payout <= 0) continue;
    seenIds.add(item.id);
    valid.push({
      item,
      name: item.name,
      have,
      n,
      payout,
      contra: ccEnabled("wantedHeat") && isContrabandItem(item)
    });
  }
  if (!valid.length) return null;

  const totalPayout = valid.reduce((s, v) => s + v.payout, 0);
  const shopCrowns = storage.system.money?.crowns ?? 0;
  if (shopCrowns < totalPayout) {
    notifyUser(userId, `В кассе лавки «${storage.name}» только ${crownsLabel(shopCrowns)}, а за партию нужно ${crownsLabel(totalPayout)}.`, "warn");
    return null;
  }

  const storageCreates = [];
  const storageStackAdd = new Map();
  const storageStackPrev = new Map();
  const heroUpdates = [];
  const heroDeletes = [];
  const rollbackRecreate = [];
  const rollbackUpdates = [];
  const pendingNewStacks = new Map();

  for (const v of valid) {
    const { item, have, n } = v;
    const orig = item.toObject();
    const mergeable = isStackMergeable(item);
    if (mergeable) {
      const existing = storage.items.find(i => i.type === item.type && i.name === item.name && isStackMergeable(i));
      if (existing) {
        if (!storageStackPrev.has(existing.id)) storageStackPrev.set(existing.id, qtyOf(existing));
        storageStackAdd.set(existing.id, (storageStackAdd.get(existing.id) ?? qtyOf(existing)) + n);
      } else {
        const key = `${item.type}\u0000${item.name}`;
        const prevNew = pendingNewStacks.get(key);
        if (prevNew) {
          prevNew.system.quantity = (prevNew.system.quantity ?? 1) + n;
        } else {
          const data = foundry.utils.deepClone(orig);
          delete data._id;
          if (hasQty(item)) data.system.quantity = n;
          if ("equipped" in data.system) data.system.equipped = false;
          if ("stored" in data.system) data.system.stored = false;
          if ("inside" in data.system) data.system.inside = "";
          pendingNewStacks.set(key, data);
          storageCreates.push(data);
        }
      }
    } else {
      const data = foundry.utils.deepClone(orig);
      delete data._id;
      if (hasQty(item)) data.system.quantity = n;
      if ("equipped" in data.system) data.system.equipped = false;
      if ("stored" in data.system) data.system.stored = false;
      if ("inside" in data.system) data.system.inside = "";
      storageCreates.push(data);
    }

    if (!hasQty(item) || n >= have) {
      heroDeletes.push(item.id);
      const copy = foundry.utils.deepClone(orig);
      delete copy._id;
      rollbackRecreate.push(copy);
    } else {
      heroUpdates.push({ _id: item.id, "system.quantity": have - n });
      rollbackUpdates.push({ _id: item.id, "system.quantity": have });
    }
  }

  // Сначала списываем/удаляем у героя, затем начисляем лавке (с полным пошаговым откатом при сбое)
  let heroUpdated = false;
  let heroDeleted = false;
  let storageUpdated = false;
  const storageUpdates = [...storageStackAdd].map(([_id, quantity]) => ({ _id, "system.quantity": quantity }));
  const storageRollbackUpdates = [...storageStackPrev].map(([_id, quantity]) => ({ _id, "system.quantity": quantity }));
  try {
    if (heroUpdates.length) {
      await hero.updateEmbeddedDocuments("Item", heroUpdates);
      heroUpdated = true;
    }
    if (heroDeletes.length) {
      await hero.deleteEmbeddedDocuments("Item", heroDeletes);
      heroDeleted = true;
    }
    if (storageUpdates.length) {
      await storage.updateEmbeddedDocuments("Item", storageUpdates);
      storageUpdated = true;
    }
    if (storageCreates.length) await storage.createEmbeddedDocuments("Item", storageCreates);
  } catch (err) {
    if (storageUpdated && storageRollbackUpdates.length) {
      await storage.updateEmbeddedDocuments("Item", storageRollbackUpdates).catch(() => {});
    }
    if (heroUpdated && rollbackUpdates.length) {
      await hero.updateEmbeddedDocuments("Item", rollbackUpdates).catch(() => {});
    }
    if (heroDeleted && rollbackRecreate.length) {
      await hero.createEmbeddedDocuments("Item", rollbackRecreate).catch(() => {});
    }
    throw err;
  }

  await storage.update({ "system.money.crowns": shopCrowns - totalPayout });
  await hero.update({ "system.money.crowns": (hero.system.money?.crowns ?? 0) + totalPayout });

  const listHtml = valid.map(v =>
    `<li><b>${esc(v.name)}</b>${v.n > 1 ? ` ×${v.n}` : ""} — ${crownsLabel(v.payout)}</li>`
  ).join("");
  const msg = await postCard(hero, "Продажа партией в лавку",
    `<p>${esc(hero.name)} продал <b>${valid.length}</b> поз. в лавку «${esc(storage.name)}»:</p>`
    + `<ul class="vd-bsell-chat-list">${listHtml}</ul>`
    + `<p>Итого получено: <b>${crownsLabel(totalPayout)}</b>.</p>`,
    { icon: "fa-solid fa-sack-dollar" });

  const contraItems = valid.filter(v => v.contra);
  if (contraItems.length) {
    const isFence = storage.system.shopProfile === "fence";
    const validModes = new Set(["clean", "standard", "dirty"]);
    const hasDen = scanPartyContraband(hero).hasSmugglersDen;
    let safeDealMode = dealMode;
    if (!validModes.has(safeDealMode) || (safeDealMode === "clean" && !hasDen && !user.isGM)) {
      safeDealMode = hasDen ? "clean" : (isFence ? "standard" : "dirty");
    }
    const contraPayout = contraItems.reduce((s, v) => s + v.payout, 0);
    const contraNames = contraItems.map(v => v.name).join(", ");
    await handleContrabandSaleRisk({ itemName: contraNames, payout: contraPayout, dealMode: safeDealMode, heroName: hero.name, actorUuid: hero.uuid });
  }
  return msg;
}

async function performSell(request, userId) {
  if (request?.batch) return performSellBatch(request, userId);
  const { storageUuid, itemUuid, qty, hagglePct = 0, haggleNote = "", haggleNonce = "", dealMode = "" } = request ?? {};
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
  if (payout <= 0 || shopCrowns < payout) {
    if (shopCrowns < payout) {
      notifyUser(userId, `В кассе лавки «${storage.name}» только ${crownsLabel(shopCrowns)}, а за товар нужно ${crownsLabel(payout)}.`, "warn");
    }
    return null;
  }

  const itemName = item.name;
  const itemType = item.type;
  const itemId = item.id;
  const itemHasQty = hasQty(item);
  const mergeable = isStackMergeable(item);
  const origData = item.toObject();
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

  // Сначала списываем/удаляем у героя, затем добавляем в лавку (с откатом при сбое)
  const deleteSource = !itemHasQty || n >= have;
  if (deleteSource) await item.delete();
  else await item.update({ "system.quantity": have - n });

  try {
    const same = mergeable && storage.items.find(i => i.type === itemType && i.name === itemName && isStackMergeable(i));
    if (same) await same.update({ "system.quantity": qtyOf(same) + n });
    else {
      const data = foundry.utils.deepClone(origData);
      delete data._id;
      if (itemHasQty) data.system.quantity = n;
      if ("equipped" in data.system) data.system.equipped = false;
      if ("stored" in data.system) data.system.stored = false;
      if ("inside" in data.system) data.system.inside = "";
      await storage.createEmbeddedDocuments("Item", [data]);
    }
  } catch (err) {
    if (deleteSource) {
      const restore = foundry.utils.deepClone(origData);
      delete restore._id;
      await hero.createEmbeddedDocuments("Item", [restore]).catch(() => {});
    } else {
      const cur = hero.items.get(itemId);
      if (cur) await cur.update({ "system.quantity": qtyOf(cur) + n }).catch(() => {});
    }
    throw err;
  }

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
  const itemName = item.name;
  const itemType = item.type;
  const mergeable = isStackMergeable(item);
  const origData = item.toObject();

  // Удаляем у источника ДО создания в целевом хранилище (с откатом при сбое) — исключает дюп между двумя хранилищами
  await item.delete();
  try {
    const same = mergeable && storage.items.find(i => i.type === itemType && i.name === itemName && isStackMergeable(i));
    if (same) await same.update({ "system.quantity": qtyOf(same) + n });
    else {
      const data = foundry.utils.deepClone(origData);
      delete data._id;
      if ("equipped" in data.system) data.system.equipped = false;
      if ("stored" in data.system) data.system.stored = false;
      if ("inside" in data.system) data.system.inside = "";
      await storage.createEmbeddedDocuments("Item", [data]);
    }
  } catch (err) {
    const restore = foundry.utils.deepClone(origData);
    delete restore._id;
    await source.createEmbeddedDocuments("Item", [restore]).catch(() => {});
    throw err;
  }
  return postCard(source, "Положено в хранилище",
    `<p>${esc(source.name)}: <b>${esc(itemName)}</b>${n > 1 ? ` ×${n}` : ""} — в «${esc(storage.name)}».</p>`,
    { icon: `fa-solid ${STORAGE_KINDS[storage.system.kind]?.icon ?? "fa-box-archive"}` });
}

/**
 * Единая карта очередей по каноническому UUID актёра (героя или хранилища):
 * при переносе между двумя актёрами/хранилищами блокируем ОБА в детерминированном отсортированном порядке UUID,
 * что исключает и дюп между двумя loot-хранилищами, и риск взаимной блокировки (deadlock).
 */
const actorQueues = new Map();

function canonicalActorKey(uuid) {
  if (!uuid) return "";
  const doc = fromUuidSync(uuid);
  return doc?.actor?.uuid ?? doc?.uuid ?? uuid;
}

function resolveRequestHeroUuid(request) {
  if (!request || typeof request !== "object") return "";
  if (typeof request.heroUuid === "string" && request.heroUuid) return canonicalActorKey(request.heroUuid);
  if (typeof request.itemUuid === "string" && request.itemUuid) {
    const item = fromUuidSync(request.itemUuid);
    if (item?.parent?.uuid) return canonicalActorKey(item.parent.uuid);
    const idx = request.itemUuid.lastIndexOf(".Item.");
    if (idx > 0) return canonicalActorKey(request.itemUuid.slice(0, idx));
  }
  if (request.storageUuid && request.orderId) {
    const st = fromUuidSync(request.storageUuid);
    const ord = st?.system?.orders?.find?.(o => o.id === request.orderId);
    if (ord?.heroUuid) return canonicalActorKey(ord.heroUuid);
  }
  return "";
}

export function serialByStorage(fn) {
  return (request, userId) => {
    const storageKey = canonicalActorKey(request?.storageUuid ?? "");
    const heroKey = resolveRequestHeroUuid(request);
    const keys = [...new Set([storageKey, heroKey].filter(Boolean))].sort();
    if (!keys.length) return fn(request, userId);
    if (keys.length === 1) return serialByKey(actorQueues, keys[0], () => fn(request, userId));
    return serialByKey(actorQueues, keys[0], () => serialByKey(actorQueues, keys[1], () => fn(request, userId)));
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
