// Лист хранилища — сундук, сумка, повозка, склад, умная лавка (актёр «loot», PLAN 4.115, 4.289):
// вещи одним списком по группам, вес и вместимость, деньги, автонаполнение лавки, продажа с торгом и заказы мастеру.

import { STORAGE_KINDS, SHOP_PROFILES, SETTLEMENT_SIZES } from "../data/actor/loot.mjs";
import {
  STORAGE_GROUPS, takeFromStorage, takeStorageMoney, putIntoStorage, priceFor, unitPrice, resolveShopBuyer,
  effectiveMarkup, effectiveBuyback, activeVisitHaggle, STACKABLE, crownsLabel, shopRefusalReason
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
import { currencies, formatRate } from "../config/money.mjs";
import { compareRu, normName } from "../util.mjs";
import { markLockedActions } from "./view-only.mjs";

const TextEditor = foundry.applications.ux.TextEditor.implementation;

/** Действия, доступные тому, кто хранилище только видит (Наблюдатель): купить, продать, заказать/забрать, посмотреть. */
const VIEW_ACTIONS = new Set([
  "take", "takeMoney", "itemEdit", "itemPost",
  "sellItem", "sellBatch", "orderRepair", "orderCraft", "claimOrder", "haggleVisit", "expandedHaggle"
]);

const kg = n => `${formatRate(n)} кг`;

export class LootSheetImpl {

  static DEFAULT_OPTIONS = {
    classes: ["vedmak", "sheet", "actor", "storage"],
    position: { width: 690, height: 740 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      take: LootSheetImpl._onTake,
      takeMoney: LootSheetImpl._onTakeMoney,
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
        return {
          id: item.id, img: item.img, name: item.name, qty, stack: STACKABLE.includes(item.type),
          contraband: ccEnabled("wantedHeat") && isContrabandItem(item),
          weight: weight ? kg(weight) : "",
          price: shop ? (cost ? crownsLabel(unitPrice(actor, item, buyer)) : "") : (cost ? crownsLabel(cost) : ""),
          takeLabel: shop ? (cost ? `Купить · ${crownsLabel(priceFor(actor, item, 1, 0, buyer))}` : "Взять") : "Взять"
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

    Object.assign(context, {
      actor, system, systemFields: system.schema.fields, editable, limited, canTake, shop, gm: game.user.isGM,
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
      enrichedDescription: await TextEditor.enrichHTML(system.description ?? "", { secrets: actor.isOwner, relativeTo: actor })
    });
    return context;
  }

  _onRender(context, options) {
    markLockedActions(this, { view: VIEW_ACTIONS, inert: new Set() });
    const root = this.element;
    if (!root) return;
    const input = root.querySelector("input[data-loot-search]");
    if (!input) return;
    // Поиск доступен даже Наблюдателю (игроку в лавке), несмотря на DocumentSheetV2._toggleDisabled
    input.disabled = false;
    input.removeAttribute("disabled");
    const saved = this._lootSearch ?? "";
    if (input.value !== saved) input.value = saved;

    const applySearch = () => {
      const q = normName(this._lootSearch ?? "");
      let total = 0;
      let shown = 0;
      for (const grp of root.querySelectorAll(".st-group[data-st-group]")) {
        const grpLabel = normName(grp.querySelector(".group-head .bronze-tag")?.textContent ?? "");
        const whole = !!q && grpLabel.includes(q);
        let any = false;
        for (const row of grp.querySelectorAll(".st-row")) {
          total++;
          const nm = normName(row.querySelector(".st-item-name")?.textContent ?? "");
          const hit = !q || whole || nm.includes(q);
          row.hidden = !hit;
          if (hit) { any = true; shown++; }
        }
        grp.hidden = !!q && !any;
      }
      const cntEl = root.querySelector("[data-loot-search-count]");
      if (cntEl) {
        cntEl.hidden = !q;
        if (q) cntEl.textContent = `${shown} / ${total}`;
      }
      const emptyEl = root.querySelector("[data-loot-search-empty]");
      if (emptyEl) emptyEl.hidden = !q || shown > 0;
    };

    if (!input.dataset.vdLootSearchBound) {
      input.dataset.vdLootSearchBound = "1";
      input.addEventListener("input", () => {
        this._lootSearch = input.value;
        applySearch();
      });
    }
    if (saved.trim()) applySearch();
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
    if (STACKABLE.includes(item.type)) {
      const same = actor.items.find(i => i.type === item.type && i.name === item.name);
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
      window: { title: "Удалить предмет" }, content: `<p>Удалить «${foundry.utils.escapeHTML(item.name)}»?</p>`
    });
    if (ok) await item.delete();
  }

  static async _onItemPost(event, target) {
    await LootSheetImpl._itemFrom.call(this, target)?.toChat();
  }
}
