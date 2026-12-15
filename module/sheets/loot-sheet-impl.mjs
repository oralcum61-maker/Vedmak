// Лист хранилища — сундук, сумка, повозка, склад, умная лавка (актёр «loot», PLAN 4.115, 4.289):
// вещи одним списком по группам, вес и вместимость, деньги, автонаполнение лавки, продажа с торгом и заказы мастеру.

import { STORAGE_KINDS, SHOP_PROFILES, SETTLEMENT_SIZES } from "../data/actor/loot.mjs";
import {
  STORAGE_GROUPS, takeFromStorage, takeStorageMoney, putIntoStorage, priceFor, unitPrice, resolveShopBuyer,
  effectiveMarkup, effectiveBuyback, activeVisitHaggle, STACKABLE, isStackMergeable, crownsLabel,
  shopRefusalReason, qtyOf, hasQty, chooseHero, serialByStorage, planSpendWithConversion
} from "../character/storage.mjs";
import { wantedShopModifiers } from "../campaign/wanted.mjs";
import { computeLivePriceModifiers, LIVE_PRICE_REALMS } from "../character/live-prices.mjs";
import { ccEnabled, isContrabandItem } from "../config/campaign-chronicles.mjs";
import {
  stockShop, openSellDialog, openBatchSellDialog, openRepairOrderDialog, openCraftOrderDialog, claimShopOrder, cancelShopOrder,
  haggleShopVisit, resetShopHaggle, openExpandedHaggleDialog
} from "../character/shop.mjs";
import { voOpt } from "../config/verbal-overhaul.mjs";
import { factions, factionShopModifiers } from "../campaign/contracts.mjs";
import { currencies, toCrowns, formatRate, moneySetting } from "../config/money.mjs";
import { compareRu, normName, partyActors, postCard, esc, once } from "../util.mjs";
import { asGM } from "../core/sockets.mjs";
import { markLockedActions } from "./view-only.mjs";

const TextEditor = foundry.applications.ux.TextEditor.implementation;

/** Действия, доступные тому, кто хранилище только видит (Наблюдатель): купить, забрать, продать, заказать, посмотреть. */
const VIEW_ACTIONS = new Set([
  "take", "takeAll", "takeMoney", "itemEdit", "itemPost",
  "sellItem", "sellBatch", "orderRepair", "orderCraft", "claimOrder", "haggleVisit", "expandedHaggle"
]);

const SHOP_FILTER_CATS = [
  { key: "all", label: "Все" },
  { key: "weapon", label: "Оружие" },
  { key: "armor", label: "Броня" },
  { key: "alchemical", label: "Алхимия" },
  { key: "gear", label: "Снаряжение" },
  { key: "craft", label: "Ремесло" }
];

const CRAFT_TYPES = new Set(["component", "recipe", "enhancement"]);
const itemFilterCat = type => (CRAFT_TYPES.has(type) ? "craft" : ["weapon", "armor", "alchemical", "gear"].includes(type) ? type : "other");

const runSplitCoinsQueued = serialByStorage(async ({ storageUuid }) => {
  const storage = await fromUuid(storageUuid);
  if (!storage || storage.type !== "loot" || storage.system.kind === "shop") return;
  const party = partyActors().filter(a => a?.type === "character" && a.system?.money);
  if (!party.length) return ui.notifications.warn("В мире не найдены герои отряда.");
  const { list } = moneySetting();
  const money = storage.system.money ?? {};
  const shares = {};
  const storagePatch = {};
  const storageRestore = {};
  const shareParts = [];
  const remParts = [];
  for (const c of currencies()) {
    const val = Math.max(0, Math.floor(Number(money[c.key]) || 0));
    if (!val) continue;
    const each = Math.floor(val / party.length);
    const rem = val % party.length;
    if (each > 0) {
      shares[c.key] = each;
      storagePatch[`system.money.${c.key}`] = rem;
      storageRestore[`system.money.${c.key}`] = val;
      shareParts.push(`${each} ${list[c.key]?.abbr ?? c.abbr}`);
      if (rem > 0) remParts.push(`${rem} ${list[c.key]?.abbr ?? c.abbr}`);
    }
  }
  if (!shareParts.length) {
    return ui.notifications.warn(`Монет слишком мало, чтобы поделить поровну на ${party.length} героев.`);
  }
  // Сначала списываем монеты из хранилища, затем начисляем героям (с откатом при сбое)
  await storage.update(storagePatch);
  const credited = [];
  try {
    for (const hero of party) {
      const patch = {};
      for (const [k, each] of Object.entries(shares)) {
        patch[`system.money.${k}`] = (Number(hero.system.money?.[k]) || 0) + each;
      }
      await hero.update(patch);
      credited.push(hero);
    }
  } catch (err) {
    for (const hero of credited) {
      const rb = {};
      for (const [k, each] of Object.entries(shares)) {
        rb[`system.money.${k}`] = Math.max(0, (Number(hero.system.money?.[k]) || 0) - each);
      }
      await hero.update(rb).catch(() => {});
    }
    await storage.update(storageRestore).catch(() => {});
    throw err;
  }
  await postCard(storage, `Делёж монет: ${storage.name}`,
    `<p>Каждый из ${party.length} героев (${party.map(h => esc(h.name)).join(", ")}) получил по <b>${shareParts.join(", ")}</b>.</p>`
    + (remParts.length ? `<p class="hint">Осталось в «${esc(storage.name)}»: ${remParts.join(", ")}.</p>` : ""),
    { icon: "fa-solid fa-coins", cls: "item" });
  ui.notifications.info(`Монеты разделены между ${party.length} героями: по ${shareParts.join(", ")}.`);
});

const runPostToTableQueued = serialByStorage(async ({ storageUuid }) => {
  const storage = await fromUuid(storageUuid);
  if (!storage || storage.type !== "loot") return;
  const snapshots = [...storage.items].map(i => ({
    id: i.id,
    name: i.name,
    img: i.img,
    qty: qtyOf(i),
    hasQty: hasQty(i),
    itemData: i.toObject()
  }));
  const items = snapshots.map(({ name, img, qty, itemData }) => ({ name, img, qty, itemData }));
  const nonZero = currencies()
    .map(c => ({ key: c.key, val: Math.max(0, Math.floor(Number(storage.system.money?.[c.key]) || 0)) }))
    .filter(x => x.val > 0);
  let coins = 0;
  let currency = "crowns";
  let coinPlan = null;
  const snapMoney = {};
  for (const c of currencies()) {
    snapMoney[c.key] = Math.max(0, Math.floor(Number(storage.system.money?.[c.key]) || 0));
  }
  if (nonZero.length === 1) {
    coins = nonZero[0].val;
    currency = nonZero[0].key;
  } else if (nonZero.length > 1) {
    coins = Math.floor(toCrowns(storage.system.money ?? {}));
    currency = "crowns";
    if (coins > 0) {
      coinPlan = planSpendWithConversion(storage, coins);
      if (!coinPlan.ok) coins = 0;
    }
  }
  if (!coins && !items.length) return ui.notifications.info(`В «${storage.name}» нет монет и предметов.`);
  if (!game.vedmak?.quick?.postLoot) return ui.notifications.warn("Инструмент «Добыча на столе» недоступен.");
  const posted = await game.vedmak.quick.postLoot({ title: storage.name, coins, currency, items });
  if (!posted) return;

  // Списываем ТОЛЬКО фактически выложенные монеты, сохраняя дробный остаток и любые добавленные валюты
  if (coins > 0) {
    const moneyPatch = {};
    if (nonZero.length === 1) {
      const curVal = Math.max(0, Math.floor(Number(storage.system.money?.[currency]) || 0));
      moneyPatch[`system.money.${currency}`] = Math.max(0, curVal - coins);
    } else if (coinPlan?.update) {
      for (const [path, targetVal] of Object.entries(coinPlan.update)) {
        const key = path.slice("system.money.".length);
        const delta = targetVal - (snapMoney[key] ?? 0);
        const curVal = Math.max(0, Math.floor(Number(storage.system.money?.[key]) || 0));
        moneyPatch[path] = Math.max(0, curVal + delta);
      }
    }
    if (Object.keys(moneyPatch).length) await storage.update(moneyPatch);
  }

  // Удаляем/уменьшаем ТОЛЬКО точные ID и количества из снимка — не стираем добавленные за это время вещи
  const toDelete = [];
  const toUpdate = [];
  for (const snap of snapshots) {
    const cur = storage.items.get(snap.id);
    if (!cur) continue;
    if (!snap.hasQty || qtyOf(cur) <= snap.qty) {
      toDelete.push(snap.id);
    } else {
      toUpdate.push({ _id: snap.id, "system.quantity": qtyOf(cur) - snap.qty });
    }
  }
  if (toUpdate.length) await storage.updateEmbeddedDocuments("Item", toUpdate);
  if (toDelete.length) await storage.deleteEmbeddedDocuments("Item", toDelete);
});

const kg = n => `${formatRate(n)} кг`;

export class LootSheetImpl {

  static DEFAULT_OPTIONS = {
    classes: ["vedmak", "sheet", "actor", "storage"],
    position: { width: 690, height: 740 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      take: LootSheetImpl._onTake,
      takeAll: LootSheetImpl._onTakeAll,
      takeMoney: LootSheetImpl._onTakeMoney,
      splitCoins: LootSheetImpl._onSplitCoins,
      postToTable: LootSheetImpl._onPostToTable,
      itemEdit: LootSheetImpl._onItemEdit,
      itemDelete: LootSheetImpl._onItemDelete,
      itemPost: LootSheetImpl._onItemPost,
      stockShop: LootSheetImpl._onStockShop,
      sellItem: LootSheetImpl._onSellItem,
      sellBatch: LootSheetImpl._onSellBatch,
      orderRepair: LootSheetImpl._onOrderRepair,
      orderCraft: LootSheetImpl._onOrderCraft,
      claimOrder: LootSheetImpl._onClaimOrder,
      cancelOrder: LootSheetImpl._onCancelOrder,
      haggleVisit: LootSheetImpl._onHaggleVisit,
      expandedHaggle: LootSheetImpl._onExpandedHaggle,
      resetHaggle: LootSheetImpl._onResetHaggle
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/actor/loot-sheet.hbs", scrollable: [".st-scroll"] }
  };

  /** Право ниже Наблюдателя — видно только, что это за хранилище. */
  get limitedView() {
    return !this.document.testUserPermission(game.user, "OBSERVER");
  }

  async _prepareContext(options, context) {
    const actor = this.actor;
    const system = actor.system;
    const kind = STORAGE_KINDS[system.kind] ?? STORAGE_KINDS.chest;
    const shop = system.kind === "shop";
    const editable = this.isEditable;
    const limited = this.limitedView;
    const canTake = !limited;

    const buyer = shop ? resolveShopBuyer(actor) : null;
    // Вещи по группам: тип из списка — своя группа, прочее — «Прочее»
    const byType = new Map();
    for (const item of actor.items) {
      const key = STORAGE_GROUPS.some(([t]) => t === item.type) ? item.type : "other";
      if (!byType.has(key)) byType.set(key, []);
      byType.get(key).push(item);
    }
    const groups = [...STORAGE_GROUPS, ["other", "Прочее"]].filter(([t]) => byType.has(t)).map(([type, label]) => {
      const items = byType.get(type).sort((a, b) => (a.sort - b.sort) || compareRu(a.name, b.name)).map(item => {
        const s = item.system;
        const qty = Number.isFinite(s.quantity) ? s.quantity : null;
        const weight = (Number(s.weight) || 0) * (qty ?? 1);
        const cost = typeof s.cost === "number" ? s.cost : 0;
        const buyPrice = shop ? (cost ? priceFor(actor, item, 1, 0, buyer) : 0) : cost;
        return {
          id: item.id, img: item.img, name: item.name, qty, stack: STACKABLE.includes(item.type),
          filterCat: itemFilterCat(item.type),
          unitCostNum: buyPrice,
          contraband: ccEnabled("wantedHeat") && isContrabandItem(item),
          weight: weight ? kg(weight) : "",
          price: shop ? (cost ? crownsLabel(unitPrice(actor, item, buyer)) : "") : (cost ? crownsLabel(cost) : ""),
          takeLabel: shop ? (cost ? `Купить · ${crownsLabel(buyPrice)}` : "Взять") : "Взять"
        };
      });
      return { type, label, items, count: items.length };
    });

    const load = system.load ?? { weight: 0, value: 0, over: false };
    const money = currencies().map(c => ({ key: c.key, label: c.label, abbr: c.abbr, value: system.money?.[c.key] ?? 0 }));
    const hasMoney = money.some(m => m.value > 0);

    // Данные умной лавки: профиль, поселение, личная фракция и Дурная слава покупателя, заказы мастеру
    const facMod = shop ? factionShopModifiers(system.factionId, buyer) : null;
    const wantedMod = shop ? wantedShopModifiers(actor, null, buyer) : null;
    const liveMod = shop ? computeLivePriceModifiers(actor) : { enabled: false, markupDelta: 0, buybackDelta: 0, chips: [] };
    const settlementOptions = shop
      ? game.actors.filter(a => a.type === "settlement").sort((a, b) => compareRu(a.name, b.name)).map(s => ({ id: s.id, name: s.name, selected: s.id === (system.settlementId ?? "") }))
      : [];
    const liveRealmOptions = shop
      ? Object.entries(LIVE_PRICE_REALMS).map(([key, label]) => ({ key, label, selected: key === (system.mapRealmId ?? "") }))
      : [];
    const refusalReason = shop ? shopRefusalReason(actor, buyer) : "";
    const shopBlocked = Boolean(refusalReason) && !game.user.isGM;
    const buyerPrefix = buyer ? `${buyer.name} · ` : "";
    const wantedHint = wantedMod?.enabled
      ? (wantedMod.isFence
          ? `Чёрный рынок · выкуп контрабанды ${wantedMod.contrabandBuybackPct}%${wantedMod.havekarBonus ? ` (${buyer?.name ?? ""}: Поборник Гавенкаров!)` : ""}`
          : (wantedMod.level === 1 ? `${buyerPrefix}Дурная слава Ур. 1 (${wantedMod.regionLabel}): цены удвоены (×2)` : ""))
      : "";
    const now = game.time?.worldTime ?? 0;
    const orders = shop ? (system.orders ?? []).filter(o => o.status === "pending").map(o => {
      const leftSec = Math.max(0, (o.readyAt ?? 0) - now);
      const ready = leftSec <= 0;
      const leftHours = Math.ceil(leftSec / 3600);
      const leftLabel = ready
        ? "Готово к выдаче!"
        : leftHours >= 24 ? `осталось ~${Math.ceil(leftHours / 24)} дн.` : `осталось ~${leftHours} ч.`;
      return {
        ...o,
        ready,
        leftLabel,
        canClaim: ready || game.user.isGM,
        kindIcon: o.kind === "repair" ? "fa-solid fa-wrench" : "fa-solid fa-hammer"
      };
    }) : [];

    const buyerCrowns = buyer ? toCrowns(buyer.system?.money ?? {}) : null;
    const buyerInfo = buyer ? {
      name: buyer.name,
      crowns: formatRate(buyerCrowns),
      rawCrowns: Math.max(0, Number(buyerCrowns) || 0)
    } : null;
    const activeCat = this._lootCat || "all";
    const shopFilterCats = shop ? SHOP_FILTER_CATS.map(c => ({ ...c, active: c.key === activeCat })) : [];

    Object.assign(context, {
      actor, system, systemFields: system.schema.fields, editable, limited, canTake, shop, gm: game.user.isGM,
      buyerInfo,
      shopFilterCats,
      affordOnly: !!this._lootAfford,
      hasAnyLoot: groups.length > 0 || hasMoney,
      kind: { ...kind, key: system.kind },
      kinds: Object.entries(STORAGE_KINDS).map(([key, k]) => ({ key, label: k.label, selected: key === system.kind })),
      shopProfiles: Object.entries(SHOP_PROFILES)
        .filter(([key]) => key !== "fence" || ccEnabled("wantedHeat") || system.shopProfile === "fence")
        .map(([key, p]) => ({ key, label: p.label, selected: key === (system.shopProfile ?? "") })),
      settlementSizes: Object.entries(SETTLEMENT_SIZES).map(([key, p]) => ({ key, label: p.label, selected: key === (system.settlementSize ?? "town") })),
      factionOptions: factions().map(f => ({ id: f.id, name: f.name, selected: f.id === (system.factionId ?? "") })),
      settlementOptions,
      liveRealmOptions,
      livePriceChips: liveMod.chips.map(c => ({
        ...c,
        pctLabel: c.pct > 0 ? `+${c.pct}%` : c.pct < 0 ? `${c.pct}%` : "0%"
      })),
      effMarkup: shop ? effectiveMarkup(actor, buyer) : 100,
      effBuyback: shop ? effectiveBuyback(actor, null, buyer) : 50,
      visitHaggle: shop ? activeVisitHaggle(actor) : null,
      expandedHaggle: shop && voOpt("voExpandedHaggling"),
      factionHint: facMod?.faction ? `${buyerPrefix}${facMod.faction.name}: ${facMod.info.label} (${facMod.info.socialHint})` : "",
      wantedHint,
      refusalReason,
      shopBlocked,
      orders,
      groups, empty: !groups.length,
      load: {
        weight: kg(load.weight), capacity: system.capacity ? kg(system.capacity) : "", over: load.over,
        pct: system.capacity > 0 ? Math.min(100, Math.round((load.weight / system.capacity) * 100)) : 0,
        value: load.value ? crownsLabel(load.value) : ""
      },
      // Деньги: владелец правит все валюты, остальные видят только непустые
      money: editable ? money : money.filter(m => m.value > 0),
      hasMoney, canTakeMoney: canTake && hasMoney && (!shop || game.user.isGM),
      canSplitCoins: game.user.isGM && !shop && hasMoney,
      enrichedDescription: await TextEditor.enrichHTML(system.description ?? "", { secrets: actor.isOwner, relativeTo: actor })
    });
    return context;
  }

  async _onRender(context, options) {
    markLockedActions(this, { view: VIEW_ACTIONS, inert: new Set() });
    const root = this.element;
    if (!root) return;
    const input = root.querySelector("input[data-loot-search]");
    const catBtns = [...root.querySelectorAll("button[data-loot-cat]")];
    const affordBtn = root.querySelector("button[data-loot-afford]");
    // Поиск, фильтры и разрешённые действия игрока доступны даже Наблюдателю, несмотря на DocumentSheetV2._toggleDisabled
    for (const ctl of [input, affordBtn, ...catBtns].filter(Boolean)) {
      ctl.disabled = false;
      ctl.removeAttribute("disabled");
    }
    if (!this.isEditable) {
      for (const el of root.querySelectorAll("button[data-action]")) {
        if (!VIEW_ACTIONS.has(el.dataset.action)) continue;
        if (el.dataset.semDisabled === "1" || el.classList.contains("vd-locked") || el.classList.contains("vd-inert")) continue;
        el.disabled = false;
        el.removeAttribute("disabled");
      }
    }
    if (input) {
      const saved = this._lootSearch ?? "";
      if (input.value !== saved) input.value = saved;
    }

    const applyFilters = () => {
      const q = normName(this._lootSearch ?? "");
      const cat = this._lootCat || "all";
      const afford = !!this._lootAfford;
      const buyerCrowns = Number(root.querySelector("[data-buyer-crowns]")?.dataset.buyerCrowns ?? NaN);
      const hasBudget = afford && Number.isFinite(buyerCrowns);
      const activeFilter = !!q || cat !== "all" || hasBudget;
      let total = 0;
      let shown = 0;
      for (const grp of root.querySelectorAll(".st-group[data-st-group]")) {
        const grpLabel = normName(grp.querySelector(".group-head .bronze-tag")?.textContent ?? "");
        const whole = !!q && grpLabel.includes(q);
        let any = false;
        for (const row of grp.querySelectorAll(".st-row")) {
          total++;
          const nm = normName(row.querySelector(".st-item-name")?.textContent ?? "");
          const okText = !q || whole || nm.includes(q);
          const okCat = cat === "all" || row.dataset.stCat === cat;
          const unit = Number(row.dataset.unitPrice ?? 0) || 0;
          const okPrice = !hasBudget || unit <= buyerCrowns + 1e-6;
          const hit = okText && okCat && okPrice;
          row.hidden = !hit;
          if (hit) { any = true; shown++; }
        }
        grp.hidden = activeFilter && !any;
      }
      const cntEl = root.querySelector("[data-loot-search-count]");
      if (cntEl) {
        cntEl.hidden = !activeFilter;
        if (activeFilter) cntEl.textContent = `${shown} / ${total}`;
      }
      const emptyEl = root.querySelector("[data-loot-search-empty]");
      if (emptyEl) emptyEl.hidden = !activeFilter || shown > 0;
    };

    if (input && !input.dataset.vdLootSearchBound) {
      input.dataset.vdLootSearchBound = "1";
      input.addEventListener("input", () => {
        this._lootSearch = input.value;
        applyFilters();
      });
    }
    for (const btn of catBtns) {
      if (btn.dataset.vdLootCatBound) continue;
      btn.dataset.vdLootCatBound = "1";
      btn.addEventListener("click", () => {
        this._lootCat = btn.dataset.lootCat || "all";
        for (const b of catBtns) {
          const on = (b.dataset.lootCat || "all") === this._lootCat;
          b.classList.toggle("vd-st-chip-on", on);
          b.setAttribute("aria-pressed", on ? "true" : "false");
        }
        applyFilters();
      });
    }
    if (affordBtn && !affordBtn.dataset.vdLootAffordBound) {
      affordBtn.dataset.vdLootAffordBound = "1";
      affordBtn.addEventListener("click", () => {
        this._lootAfford = !this._lootAfford;
        affordBtn.classList.toggle("vd-st-chip-on", this._lootAfford);
        affordBtn.setAttribute("aria-pressed", this._lootAfford ? "true" : "false");
        applyFilters();
      });
    }
    if ((this._lootSearch ?? "").trim() || (this._lootCat && this._lootCat !== "all") || this._lootAfford) {
      applyFilters();
    }
  }


  /** Положить / продать свою вещь может и тот, кто хранилище только видит: перенос делает ведущий. */
  _canDragDrop() {
    return !this.limitedView;
  }

  /**
   * Своя вещь с листа персонажа: в обычное хранилище — переносится, в лавку — продаётся (`sellToShop`).
   * Из компендиума или списка предметов — копия, одинаковое складывается.
   */
  async _onDropItem(event, item, superDropItem) {
    const actor = this.actor;
    if (item.parent === actor) return actor.isOwner ? superDropItem(event, item) : null;
    if (item.parent?.documentName === "Actor") {
      return putIntoStorage(actor, item, { asGift: game.user.isGM && event.shiftKey });
    }
    if (!actor.isOwner) return null;
    if (isStackMergeable(item)) {
      const same = actor.items.find(i => i.type === item.type && i.name === item.name && isStackMergeable(i));
      if (same) return same.update({ "system.quantity": (same.system.quantity ?? 1) + (item.system.quantity ?? 1) });
    }
    return superDropItem(event, item);
  }

  static _itemFrom(target) {
    return this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
  }

  static async _onTake(event, target) {
    const item = LootSheetImpl._itemFrom.call(this, target);
    // Shift — всё сразу без окна (в лавке — одну без торга)
    const qty = event.shiftKey ? (this.actor.system.kind === "shop" ? 1 : (item?.system.quantity ?? 1)) : null;
    if (item) await takeFromStorage(this.actor, item, { qty, haggle: false });
  }

  static async _onTakeMoney() {
    await takeStorageMoney(this.actor);
  }

  /** Забрать всё из хранилища (не лавки): все предметы + деньги, с предупреждением о перегрузе (PLAN 4.366). */
  static async _onTakeAll() {
    const storage = this.actor;
    if (!storage || storage.system.kind === "shop") return;
    const items = [...storage.items];
    const hasMoney = Object.values(storage.system.money ?? {}).some(v => (Number(v) || 0) > 0);
    if (!items.length && !hasMoney) return ui.notifications.info(`В «${storage.name}» пусто.`);
    const hero = await chooseHero(storage);
    if (!hero) return;
    if (!hero.isOwner && !game.user.isGM) {
      return ui.notifications.warn(`Забирать добычу в «${hero.name}» может владелец или ведущий.`);
    }
    const lootWeight = items.reduce((s, i) => s + (Number(i.system?.weight) || 0) * qtyOf(i), 0);
    const carried = Number(hero.system?.derived?.carried ?? 0);
    const enc = Number(hero.system?.derived?.enc ?? 0);
    if (enc > 0 && lootWeight > 0 && carried + lootWeight > enc) {
      const ok = await foundry.applications.api.DialogV2.confirm({
        classes: ["vedmak", "vedmak-dialog"],
        window: { title: "Перегруз" },
        content: `<p>После взятия всех вещей из «${esc(storage.name)}» вес у <b>${esc(hero.name)}</b> составит <b>${kg(carried + lootWeight)}</b> при пределе <b>${kg(enc)}</b>.</p><p>Всё равно забрать всё?</p>`
      });
      if (!ok) return;
    }
    let taken = 0;
    for (const item of items) {
      if (!storage.items.has(item.id)) continue;
      const res = await takeFromStorage(storage, item, { hero, qty: qtyOf(item), haggle: false });
      if (res !== false && res !== null) taken++;
    }
    if (hasMoney) {
      await asGM("storageMoney", { storageUuid: storage.uuid, heroUuid: hero.uuid });
    }
    if (taken || hasMoney) {
      ui.notifications.info(`${hero.name} забрал добычу из «${storage.name}».`);
    }
  }

  /** Разделить монеты хранилища поровну между героями отряда (ведущий, PLAN 4.366). */
  static async _onSplitCoins() {
    if (!game.user?.isGM) return ui.notifications.warn("Делить монеты поровну между отрядом может только ведущий.");
    const storage = this.actor;
    return once(storage, "splitCoins", () => runSplitCoinsQueued({ storageUuid: storage.uuid }, game.user.id));
  }

  /** Выложить добычу сундука интерактивной карточкой «Добыча на столе» в чат (ведущий, PLAN 4.366). */
  static async _onPostToTable() {
    if (!game.user?.isGM) return ui.notifications.warn("Выкладывать добычу на стол может только ведущий.");
    const storage = this.actor;
    return once(storage, "postToTable", () => runPostToTableQueued({ storageUuid: storage.uuid }, game.user.id));
  }

  static async _onStockShop(event) {
    await stockShop(this.actor, { replace: !event.shiftKey });
  }

  static async _onSellItem() {
    await openSellDialog(this.actor);
  }

  static async _onSellBatch() {
    await openBatchSellDialog(this.actor);
  }

  static async _onOrderRepair() {
    await openRepairOrderDialog(this.actor);
  }

  static async _onOrderCraft() {
    await openCraftOrderDialog(this.actor);
  }

  static async _onClaimOrder(event, target) {
    const id = target.closest("[data-order-id]")?.dataset.orderId;
    if (id) await claimShopOrder(this.actor, id);
  }

  static async _onCancelOrder(event, target) {
    const id = target.closest("[data-order-id]")?.dataset.orderId;
    if (id) await cancelShopOrder(this.actor, id);
  }

  static async _onHaggleVisit(event) {
    await haggleShopVisit(this.actor, { skipDialog: event.shiftKey });
  }

  static async _onExpandedHaggle(event) {
    await openExpandedHaggleDialog(this.actor, { skipDialog: event.shiftKey });
  }

  static async _onResetHaggle() {
    await resetShopHaggle(this.actor);
  }

  static _onItemEdit(event, target) {
    LootSheetImpl._itemFrom.call(this, target)?.sheet.render(true);
  }

  static async _onItemDelete(event, target) {
    const item = LootSheetImpl._itemFrom.call(this, target);
    if (!item) return;
    const ok = await foundry.applications.api.DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: "Удалить предмет" }, content: `<p>Удалить «${foundry.utils.escapeHTML(item.name)}»?</p>`
    });
    if (ok) await item.delete();
  }

  static async _onItemPost(event, target) {
    await LootSheetImpl._itemFrom.call(this, target)?.toChat();
  }
}
