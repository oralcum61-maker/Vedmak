// Лист поселения (PLAN 4.183, 4.185) по журналу мира manorlords: шапка — герб, месяц и неделя; пластины — семьи,
// одобрение 0–10 (шансы прихода семей и бунта), казна в Богатстве, налог, Ополчение и Контроль; вкладки «Хозяйство»
// (склад с вместимостью и прогнозом недели, торговля, нужды, конец месяца), «Постройки» (карточки с уровнями, семьями
// на работе, стройкой; каталог), «Летопись» и «Описание». Владелец строит, ставит семьи, налог и торгует; ведущий ещё
// двигает неделю и правит числа. Постройки — актёры (PLAN 4.198): карточка открывает лист постройки.

import { BUILDINGS, BUILDING_GROUPS, PERIODS, WEALTH_RATE, APPROVAL_MAX, WEEKS_PER_MONTH, RESOURCE_ORDER, TAXES, BUY_MARKUP, MONTHS,
  resourceIcon, buildingItemData, priceOf } from "../config/settlement.mjs";
import { buildingState, levelDef, activeLevel, upgradeNodes, WEALTH } from "../settlement/rules.mjs";
import * as S from "../settlement/settlement.mjs";
import { saveTemplate } from "../settlement/templates.mjs";
import { worldCurrency } from "../config/money.mjs";
import { compareRu, once, refuse, signed, fmtNum, worldSetting } from "../util.mjs";
import { UNIT_KINDS, TRAINING, WEAPONS, ARMOR, ORIGINS, FAMILY_SOLDIERS, MERCENARY } from "../config/army.mjs";
import { RANKS } from "../config/unit-upgrades.mjs";
import * as ARMY from "../army/army.mjs";
import { ResourceLibrary, RESOURCE_DRAG } from "../apps/resource-library.mjs";
import { addResource } from "../settlement/resources.mjs";
import { bindUnitMenu } from "../army/unit-menu.mjs";
import * as EV from "../settlement/events.mjs";
import { effectLabel } from "../config/settlement-events.mjs";
import { animateRealm, animateNew } from "../fx/realm-fx.mjs";
import { bindRealmKeys, restoreTabFocus } from "./realm-keys.mjs";
import { realmPrompt, realmConfirm, afterNum } from "../apps/realm-dialog.mjs";

const TextEditor = foundry.applications.ux.TextEditor.implementation;

const TABS = { economy: "Хозяйство", buildings: "Постройки", army: "Войско", chronicle: "Летопись", notes: "Описание" };
const SETTLEMENT_VIEW_ACTIONS = new Set(["settlementTab", "openUnit", "openChronicle"]);
const fmt = n => fmtNum(n, 2);
const plain = html => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** Строка выработки подписью: «Древесина 1d6+3», «Древесина 1d6 за семью», «раз в два месяца», «кроме зимы». */
export function rowLabel(r) {
  const bits = [`${r.resource} ${r.same ? "столько же" : r.formula}`];
  if (r.per === "family") bits.push("за семью");
  if (r.period !== "week") bits.push(PERIODS[r.period]);
  if (r.minFamilies) bits.push(`от ${r.minFamilies} сем.`);
  if (r.noWinter) bits.push("кроме зимы");
  return bits.join(" ");
}

export class SettlementSheetImpl {

  static DEFAULT_OPTIONS = {
    classes: ["vedmak", "sheet", "actor", "settlement"],
    position: { width: 900, height: 860 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      // Не «tab»: это имя ядро ApplicationV2 забирает себе (_onClickTab → changeTab с обязательной data-group)
      settlementTab: SettlementSheetImpl._onTab,
      week: SettlementSheetImpl._onWeek,
      build: SettlementSheetImpl._onBuild,
      upgrade: SettlementSheetImpl._onUpgrade,
      demolish: SettlementSheetImpl._onDemolish,
      workers: SettlementSheetImpl._onWorkers,
      wealth: SettlementSheetImpl._onWealth,
      trade: SettlementSheetImpl._onTrade,
      tradeStep: SettlementSheetImpl._onTradeStep,
      catalog: SettlementSheetImpl._onCatalog,
      editBuilding: SettlementSheetImpl._onEditBuilding,
      approval: SettlementSheetImpl._onApproval,
      addResource: SettlementSheetImpl._onAddResource,
      removeResource: SettlementSheetImpl._onRemoveResource,
      recruit: SettlementSheetImpl._onRecruit,
      unitDrill: SettlementSheetImpl._onUnitDrill,
      openUnit: SettlementSheetImpl._onOpenUnit,
      battle: SettlementSheetImpl._onBattle,
      library: SettlementSheetImpl._onLibrary,
      addRoute: SettlementSheetImpl._onAddRoute,
      removeRoute: SettlementSheetImpl._onRemoveRoute,
      liftSiege: SettlementSheetImpl._onLiftSiege,
      decide: SettlementSheetImpl._onDecide,
      addEvent: SettlementSheetImpl._onAddEvent,
      removeModifier: SettlementSheetImpl._onRemoveModifier,
      openChronicle: SettlementSheetImpl._onOpenChronicle,
      moveChronicle: SettlementSheetImpl._onMoveChronicle,
      undoWeek: SettlementSheetImpl._onUndoWeek,
      saveTemplate: SettlementSheetImpl._onSaveTemplate
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/actor/settlement-sheet.hbs", scrollable: [".rs-scroll"] }
  };

  tab = "economy";
  showCatalog = false;
  tradeQty = 5;

  async _prepareContext(options, context) {
    const actor = this.actor;
    const sys = actor.system;
    const sum = sys.summary;
    const fc = sys.forecast;
    const cal = sys.calendar;
    const gm = game.user.isGM;
    const editable = this.isEditable;
    const cur = worldCurrency();
    const coins = w => `${Math.round(w * WEALTH_RATE).toLocaleString("ru-RU")} ${cur.abbr}`;

    const tab = this.tab;
    const stock = sys.stockMap;
    const showCatalog = this.showCatalog || !sys.buildings.length;

    let resources = [];
    let needs = [];
    let month = null;
    let routes = [];
    let routeTargets = [];
    let decisions = [];
    let modifiers = [];
    let siege = null;
    if (tab === "economy") {
      // Склад: нужды первыми, затем по алфавиту; то, что будет произведено, — тоже, даже если пока ноль
      const names = new Set([...RESOURCE_ORDER, ...Object.keys(stock), ...Object.keys(fc.net)]);
      const order = n => { const i = RESOURCE_ORDER.indexOf(n); return i < 0 ? 99 : i; };
      // Кривая запаса за последние недели (PLAN 4.243): от нынешнего назад по изменениям недель из летописи
      const log = sys.log.slice(-8);
      const spark = name => {
        const vals = [stock[name] ?? 0];
        for (let i = log.length - 1; i >= 0; i--) vals.unshift(Math.max(0, vals[0] - (log[i].net?.[name] ?? 0)));
        if (vals.length < 3 || vals.every(v => v === vals[0])) return "";
        const max = Math.max(...vals), min = Math.min(...vals), span = max - min || 1;
        return vals.map((v, i) => `${Math.round((i / (vals.length - 1)) * 60)},${Math.round(14 - ((v - min) / span) * 12)}`).join(" ");
      };
      resources = [...names].sort((a, b) => order(a) - order(b) || compareRu(a, b)).map(name => {
        const net = fc.net[name] ?? 0;
        const value = stock[name] ?? 0;
        // Тающий запас: на сколько недель хватит при нынешней убыли (макет склада, PLAN 4.230)
        const weeks = net < 0 ? Math.floor(value / -net) : Infinity;
        const left = weeks > 6 ? "" : value <= 0 ? "на складе нет" : weeks === 0 ? "кончится на этой неделе"
          : weeks === 1 ? "хватит на неделю" : `хватит на ${weeks} нед.`;
        const price = priceOf(name);
        const buyN = Math.ceil(price * BUY_MARKUP);
        return { name, img: resourceIcon(name), value: fmt(value), raw: value, cap: sum.storage, left, spark: spark(name),
          pct: Math.min(100, Math.round((value / sum.storage) * 100)), full: value >= sum.storage,
          net: net ? `≈ ${signed(net, fmt)}` : "", up: net > 0, down: net < 0, need: RESOURCE_ORDER.includes(name),
          sell: `${price} ${cur.abbr}`, buy: `${buyN} ${cur.abbr}`,
          // Цены числом для плитки торговли (лист по холсту): валюта — подписью рядом
          sellN: price, buyN };
      });
      needs = Object.entries(fc.needs).map(([k, n]) => ({
        label: k, img: resourceIcon(k), need: fmt(n.need), got: fmt(n.got), ok: n.short <= 0, pct: n.need ? Math.round((n.got / n.need) * 100) : 100
      }));

      // Конец месяца
      const weeksLeft = WEEKS_PER_MONTH - cal.week;
      const tax = TAXES[sys.taxes] ?? TAXES.low;
      month = {
        when: weeksLeft ? `через ${weeksLeft} нед.` : "в конце этой недели",
        arrival: sum.arrival ? (sum.homeless ? "Новые семьи не придут, пока есть бездомные."
          : `Приход семей: шанс ${sum.arrival.chance}%, ${sum.arrival.formula} сем.${sum.freeHouses ? "" : " Домов нет — не больше двух, бездомными."}`)
          : "Одобрение ниже 6 — новые семьи не придут.",
        revolt: sum.revolt ? `Шанс бунта ${sum.revolt}%${sum.control ? ` (Контроль ${sum.control} снимает ${sum.control * 5}%)` : ""}.` : "",
        content: sum.content,
        needs: worldSetting("settlementNeedsApproval", false)
          && ((sys.monthShort ?? 0) > 0 || Object.values(fc.needs).some(n => n.short > 0))
          ? `Нужд ${sys.monthShort ? `не хватало недель: ${sys.monthShort}` : "не хватит"} — в конце месяца одобрение −1.` : "",
        taxes: sum.taxMult && tax.approval ? `${tax.label} налог: одобрение ${tax.approval > 0 ? "+" : "−"}${Math.abs(tax.approval)}.` : ""
      };
      routes = sys.routes.map(r => ({ ...r, to: fromUuidSync(r.to)?.name ?? "—", img: resourceIcon(r.resource) }));
      routeTargets = editable
        ? game.actors.filter(a => a.type === "settlement" && a.id !== actor.id && a.visible).map(a => ({ uuid: a.uuid, name: a.name }))
        : [];
      // События месяца (PLAN 4.206)
      decisions = sys.decisions.map(d => EV.decisionView(actor, d)).filter(Boolean);
      modifiers = (sys.modifiers ?? []).map(m => ({ id: m.id, label: m.label, weeks: m.weeks, text: effectLabel({ mod: m }).replace(/^.*?»:?\s*/, "") }));
      siege = sys.siege.units.length ? { weeks: sys.siege.weeks, units: sys.siege.units.map(u => fromUuidSync(u)?.name ?? "?").join(", ") } : null;
    }

    const approval = sys.approval;
    let groups = [];
    let catalog = [];
    if (tab === "buildings") {
      const builderIds = new Set();
      for (const x of sys.buildings) {
        if (builderIds.size >= sum.builders) break;
        if (x.constructing || x.research?.node) builderIds.add(x.id);
      }
      const byGroup = new Map();
      for (const b of sys.buildings) {
        let arr = byGroup.get(b.group);
        if (!arr) byGroup.set(b.group, arr = []);
        arr.push(this._card(b, sum, builderIds));
      }
      groups = Object.entries(BUILDING_GROUPS)
        .map(([g, label]) => ({ label, cards: byGroup.get(g) ?? [] }))
        .filter(g => g.cards.length);

      if (editable && showCatalog) {
        // Каталог: образцы ведущего — актёры-постройки без поселения (сверху) и встроенные; свой заменяет встроенную с тем же кодом
        const own = game.actors.filter(a => a.type === "building" && !a.system.settlement).sort((a, b) => compareRu(a.name, b.name));
        const ownKeys = new Set(own.map(i => buildingState(i).key));
        const builtKeys = new Set(sys.buildings.map(x => x.key));
        const entry = (data, src, mine) => {
          const b = buildingState(data);
          const first = b.levels[0] ?? { cost: [], weeks: 1 };
          const check = S.canBuild(actor, data);
          // Цена плашками: каждого ли ресурса хватает на складе (PLAN 4.239)
          const costs = (first.cost ?? []).map(c => {
            const have = c.resource === WEALTH ? sys.wealth : stock[c.resource] ?? 0;
            return { name: c.resource, qty: fmt(c.qty), short: have < c.qty, have: fmt(have) };
          });
          return { src, mine, label: data.name, img: data.img, hint: plain(data.system.description), cost: S.priceLabel(first.cost), costs,
            weeks: first.weeks, levels: b.levels.length, ok: check.ok, why: check.ok ? "" : check.why,
            taken: b.unique && builtKeys.has(b.key) };
        };
        catalog = [
          ...own.map(i => entry(i.toObject(), i.uuid, true)),
          ...Object.keys(BUILDINGS).filter(k => !ownKeys.has(k)).map(k => entry(buildingItemData(k), k, false))
        ];
      }
    }

    const chronicle = tab === "chronicle" ? [...sys.log].reverse().map(r => ({
      when: `${r.monthLabel ?? ""}, ${r.week}-я неделя`, year: r.year, season: r.season,
      lines: Object.entries(r.net ?? {}).filter(([, v]) => v).map(([k, v]) => `${k} ${signed(v, fmt)}`).join(" · "),
      wealth: r.wealthGain ? `${signed(r.wealthGain, fmt)} Богатства` : "",
      events: (r.events ?? []).map(e => e.text), built: (r.built ?? []).map(b => b.name ?? b).join(", "),
      shortages: (r.shortages ?? []).map(s => `${s.resource.toLowerCase()} ${s.got} из ${s.need}`).join(", ")
    })) : [];

    const army = tab === "army" ? this._army(sum) : null;
    const enrichedDescription = tab === "notes" && sys.description
      ? await TextEditor.enrichHTML(sys.description, { relativeTo: actor, secrets: actor.isOwner })
      : "";

    Object.assign(context, {
      actor, sys, systemFields: sys.schema.fields, gm, editable, tab, tradeQty: this.tradeQty, undo: S.lastWeek(actor)?.when ?? "",
      showCatalog,
      tabs: Object.entries(TABS).map(([id, label]) => ({ id, label, active: id === tab, badge: id === "economy" ? sys.decisions.length : 0 })),
      cal: { ...cal, months: MONTHS.map((label, i) => ({ n: i + 1, label, on: i + 1 === cal.month })) },
      families: { value: sys.families, ...sum },
      approval: {
        value: approval, max: APPROVAL_MAX, arc: Math.round((approval / APPROVAL_MAX) * 360),
        tone: approval >= 7 ? "high" : approval >= 4 ? "ok" : approval >= 1 ? "low" : "bad",
        note: sum.revolt ? `бунт: ${sum.revolt}%` : sum.arrival ? `приход семей: ${sum.arrival.chance}%` : approval >= 4 ? "спокойно" : "",
        canUp: editable && gm && approval < APPROVAL_MAX, canDown: editable && gm && approval > 0
      },
      wealth: { value: fmt(sys.wealth), raw: sys.wealth, coins: `≈ ${coins(sys.wealth)}`, rate: `1 Богатство = ${WEALTH_RATE} ${cur.abbr}`,
        gain: fc.wealthGain ? `${signed(fc.wealthGain, fmt)} в неделю` : "", hero: game.user.character?.name ?? "" },
      taxRate: (TAXES[sys.taxes] ?? TAXES.low).perFamily,
      taxes: Object.entries(TAXES).map(([k, t]) => ({ key: k, label: t.label, selected: k === sys.taxes })),
      taxNote: sum.taxMult ? (sum.taxCoins ? `${sum.taxCoins} ${cur.abbr} в неделю` : "налог не берётся") : "без усадьбы налог не собрать",
      resources, needs, month, groups, catalog, chronicle, trade: sum.trade, storage: sum.storage, abbr: cur.abbr,
      army, routes, routeTargets, decisions, modifiers, siege, enrichedDescription
    });
    return context;
  }

  /** Войско поселения: отряды, откуда набирать, кормёжка и тренировка. */
  _army(sum) {
    const units = ARMY.settlementUnits(this.actor).map(a => ({
      id: a.id, name: a.name, img: a.img, kind: UNIT_KINDS[a.system.kind]?.label, origin: ORIGINS[a.system.origin]?.label,
      soldiers: a.system.soldiers, training: TRAINING[a.system.training].label, rank: RANKS[a.system.rank ?? 0].label,
      equipment: `${WEAPONS[a.system.weapons].label.toLowerCase()}, ${ARMOR[a.system.armor].label.toLowerCase()}`,
      morale: a.system.morale, power: a.system.power.total, drilling: a.system.drilling, food: a.system.food, pay: a.system.pay
    }));
    return {
      units, soldiers: units.reduce((n, u) => n + u.soldiers, 0),
      food: Math.round(units.reduce((n, u) => n + u.food, 0) * 10) / 10,
      pay: Math.round(units.reduce((n, u) => n + u.pay, 0) * 1000) / 1000,
      drill: sum.drill, militia: this.actor.system.militia, idle: sum.idle
    };
  }

  /** Карточка постройки: уровень, что даёт, семьи на работе, стройка, улучшение. */
  _card(b, sum, builderIds) {
    const lv = activeLevel(b);
    const next = levelDef(b, b.level + 1);
    const workers = sum.workers[b.id] ?? 0;
    const item = game.actors.get(b.id);
    const gives = [];
    if (lv) {
      if (lv.housing) gives.push(`дом на ${lv.housing} сем.`);
      for (const r of lv.consume) gives.push(`сырьё: ${rowLabel(r)}`);
      for (const r of lv.produce) gives.push(rowLabel(r));
      for (const r of lv.upkeep) gives.push(`содержание: ${rowLabel(r)}`);
      if (lv.control) gives.push(`Контроль +${lv.control}`);
      if (lv.controlPerFamily) gives.push(`Контроль +${lv.controlPerFamily} за семью`);
      if (lv.storage) gives.push(`склад +${lv.storage}`);
      if (lv.drill) gives.push(`тренировка войск ×${lv.drill}`);
      if (lv.defense) gives.push(`укрепления +${lv.defense}`);
      if (lv.taxes) gives.push(lv.taxes > 1 ? `налог ×${lv.taxes}` : "налоги");
      if (b.trade) gives.push("торговля");
    }
    const hasBuilder = builderIds ? builderIds.has(b.id) : this._hasBuilder(b, sum);
    // Обустройство (PLAN 4.198): взято ступеней и какая строится
    const all = upgradeNodes(b);
    const working = b.research?.node ? all.find(x => x.id === b.research.node) : null;
    const tree = all.length ? { done: b.upgrades.length, total: all.length, stalled: !!working && !hasBuilder,
      working: working ? { name: working.name, done: b.research.progress, weeks: working.weeks } : null } : null;
    const target = b.constructing ? next : null;
    const cost = next?.cost ?? [];
    const canPay = cost.every(c => (c.resource === WEALTH ? this.actor.system.wealth : this.actor.system.stockMap[c.resource] ?? 0) >= c.qty);
    return {
      id: b.id, name: b.name, img: b.img, hint: plain(item?.system.description), level: b.level,
      pips: b.levels.map((_, i) => ({ on: i < b.level, next: b.constructing && i === b.level })),
      constructing: b.constructing, firstBuild: b.constructing && !b.level,
      progress: target ? { done: b.progress, weeks: target.weeks, pct: target.weeks ? Math.round((b.progress / target.weeks) * 100) : 0 } : null,
      stalled: b.constructing && !hasBuilder,
      max: lv?.families ?? 0, workers, canMore: workers < (lv?.families ?? 0) && sum.idle > 0, canLess: workers > 0,
      gives: gives.join(" · "), tree,
      manager: b.manager ? `${b.manager.name} — ${b.manager.label.toLowerCase()} ${b.manager.value}${b.manager.dice ? `, +${b.manager.dice}d4` : ""}` : "",
      idle: !!lv?.families && !workers && lv.produce.some(r => r.per === "family" || r.minFamilies),
      upgrade: !b.constructing && next && b.level >= 1 && b.level < b.levels.length ? { cost: S.priceLabel(next.cost), weeks: next.weeks, ok: canPay } : null
    };
  }

  /** Достанется ли строящейся постройке строитель на этой неделе (по очереди списка). */
  _hasBuilder(b, sum) {
    const queue = this.actor.system.buildings.filter(x => x.constructing || x.research?.node);
    return queue.findIndex(x => x.id === b.id) < sum.builders;
  }

  _onFirstRender(context, options) {
    // Правая кнопка по отряду во «Войске»: лист, картинка, жетон, роспуск, удаление
    bindUnitMenu(this.element, ".rs-units .rs-urow[data-id]");
  }

  async _onRender(context, options) {
    if (!this.isEditable && this.element) {
      for (const el of this.element.querySelectorAll("button[data-action]")) {
        if (!SETTLEMENT_VIEW_ACTIONS.has(el.dataset.action) || el.dataset.semDisabled === "1") continue;
        el.disabled = false;
        el.removeAttribute("disabled");
      }
    }
    bindRealmKeys(this); restoreTabFocus(this);
    // Движение, как у листа персонажа (PLAN 4.212): вкладка проявляется, числа и шкалы — перетекают и вспыхивают
    animateRealm(this, this.element, this.actor.uuid, this.tab);
    animateNew(this, this.element, ".rs-bcard[data-id]");
    animateNew(this, this.element, ".rs-event[data-decision]");
    animateNew(this, this.element, ".rs-urow[data-id]");
  }

  /* ------------------------------ Действия ------------------------------ */

  // Действия с ценой — через once: двойной щелчок не платит и не двигает неделю дважды
  static _onTab(event, target) { this.tab = target.dataset.tab; this.render(); }
  static _onCatalog() { this.showCatalog = !this.showCatalog; this.render(); }
  static async _onWeek() { await S.askWeek(this.actor); }
  static async _onBuild(event, target) {
    if (await once(this.actor, "build", () => S.build(this.actor, target.dataset.src))) { this.showCatalog = false; this.render(); }
  }
  static async _onUpgrade(event, target) { await once(this.actor, "upgrade", () => S.upgrade(this.actor, target.closest("[data-id]").dataset.id)); }
  static async _onDemolish(event, target) { await S.demolish(this.actor, target.closest("[data-id]").dataset.id); }
  static _onEditBuilding(event, target) { game.actors.get(target.closest("[data-id]").dataset.id)?.sheet.render(true); }
  static async _onWorkers(event, target) {
    const id = target.closest("[data-id]").dataset.id;
    await S.setWorkers(this.actor, id, (this.actor.system.summary.workers[id] ?? 0) + Number(target.dataset.delta));
  }
  /** «−/+» у «Торговать по»: сколько единиц за раз (не меньше одной). */
  static _onTradeStep(event, target) {
    this.tradeQty = Math.max(1, this.tradeQty + Number(target.dataset.delta || 0));
    this.render();
  }
  static async _onTrade(event, target) { await once(this.actor, "trade", () => S.trade(this.actor, target.dataset.name, this.tradeQty, target.dataset.mode)); }
  static async _onApproval(event, target) {
    if (!game.user?.isGM) return refuse("Менять одобрение вручную может только ведущий.");
    const v = Math.max(0, Math.min(APPROVAL_MAX, this.actor.system.approval + Number(target.dataset.delta)));
    await this.actor.update({ "system.approval": v });
  }
  static async _onAddResource() {
    if (!game.user?.isGM) return refuse("Добавлять ресурсы вручную может только ведущий.");
    const name = this.element.querySelector(".rs-new-res")?.value.trim();
    const qty = this.element.querySelector(".rs-new-qty")?.valueAsNumber || 0;
    if (name) await S.setStock(this.actor, name, qty);
  }
  static async _onRemoveResource(event, target) {
    if (!game.user?.isGM) return refuse("Убирать ресурсы вручную может только ведущий.");
    await S.setStock(this.actor, target.dataset.name, null);
  }
  static async _onWealth(event, target) {
    const mode = target.dataset.mode;
    const cur = worldCurrency();
    const hero = game.user.character;
    const purse = hero?.system.money?.[cur.key] ?? 0;
    // Сколько можно: внести — сколько есть в кошельке, взять — сколько в казне (десятыми долями)
    const max = Math.floor((mode === "deposit" ? purse / WEALTH_RATE : this.actor.system.wealth) * 10) / 10;
    const units = await realmPrompt("wealth", {
      title: mode === "deposit" ? "Внести в казну" : "Взять из казны", okLabel: mode === "deposit" ? "Внести" : "Взять",
      head: { img: this.actor.img, name: `Казна: ${this.actor.name}`, sub: [`${fmt(this.actor.system.wealth)} Богатства`, `${Math.round(this.actor.system.wealth * WEALTH_RATE).toLocaleString("ru-RU")} ${cur.abbr}`] },
      data: { max, value: Math.min(1, max) || 1, rate: WEALTH_RATE, abbr: cur.abbr, treasury: fmt(this.actor.system.wealth),
        hero: hero?.name ?? "", purse, verb: mode === "deposit" ? "внести" : "взять", maxLabel: fmt(max) },
      read: form => form.elements.units.valueAsNumber,
      live: form => {
        const u = Math.max(0, form.elements.units.valueAsNumber || 0);
        const dep = mode === "deposit";
        const w = this.actor.system.wealth;
        const town = dep ? w + u : w - u;
        const rows = [{ label: "Казна, Богатство", before: afterNum(w), after: afterNum(town), dir: dep ? "up" : "down", bad: town < 0 }];
        if (hero) {
          const left = dep ? purse - u * WEALTH_RATE : purse + u * WEALTH_RATE;
          rows.push({ label: `Кошелёк ${hero.name}`, before: afterNum(purse), after: afterNum(left), unit: cur.abbr, dir: dep ? "down" : "up", bad: left < 0 });
        }
        return rows;
      }
    });
    if (units) await S.moveWealth(this.actor, units, mode);
  }

  static async _onUnitDrill(event, target) {
    const unit = game.actors.get(target.closest("[data-id]").dataset.id);
    if (unit?.isOwner) await unit.update({ "system.drilling": !unit.system.drilling });
  }
  static _onOpenUnit(event, target) { game.actors.get(target.closest("[data-id]").dataset.id)?.sheet.render(true); }
  static _onBattle() { game.vedmak.army.battle(ARMY.settlementUnits(this.actor)); }
  static _onLibrary() { ResourceLibrary.open(this.actor); }
  static async _onAddRoute() {
    const el = this.element;
    await S.addRoute(this.actor, el.querySelector(".rs-route-to")?.value, el.querySelector(".rs-route-res")?.value, el.querySelector(".rs-route-qty")?.valueAsNumber);
  }
  static async _onRemoveRoute(event, target) { await S.removeRoute(this.actor, target.closest("[data-route]").dataset.route); }
  static async _onLiftSiege() { if (game.user.isGM) await ARMY.liftSiege(null, this.actor); }
  static async _onDecide(event, target) {
    // Двойной щелчок по решению платил его цену дважды
    await once(this.actor, "decide", () => EV.decide(this.actor, target.closest("[data-decision]").dataset.decision, Number(target.dataset.choice)));
  }
  static async _onOpenChronicle() { await S.openChronicle(this.actor); }
  static async _onUndoWeek() { if (game.user?.isGM) await S.undoWeek(this.actor); }
  static async _onSaveTemplate() { if (game.user?.isGM) await saveTemplate(this.actor); }
  static async _onMoveChronicle() {
    if (!game.user?.isGM) return;
    const ok = await realmConfirm("chronicle", { title: "Летопись — в журнал", head: { img: this.actor.img, name: "Летопись", sub: [this.actor.name, "в журнал"] },
      text: "Все недели с листа перейдут в журнал «Летопись», а лист очистится. Продолжить?" });
    if (ok) await S.moveChronicle(this.actor);
  }
  static async _onRemoveModifier(event, target) { if (game.user?.isGM) await EV.removeModifier(this.actor, target.closest("[data-modifier]").dataset.modifier); }
  /** Ведущий: событие месяца по выбору или случайное из подходящих. */
  static async _onAddEvent() {
    if (!game.user.isGM) return;
    const s = EV.eventState(this.actor);
    const events = Object.entries(EV.SETTLEMENT_EVENTS).map(([key, e]) => {
      let fits = true; try { fits = e.when(s); } catch { fits = false; }
      return { key, label: e.label, fits };
    });
    const key = await realmPrompt("event", { title: `Событие: ${this.actor.name}`, okLabel: "Случилось", data: { events },
      head: { img: this.actor.img, name: this.actor.name, sub: ["событие месяца", `${this.actor.system.calendar.monthLabel}, ${this.actor.system.calendar.week}-я неделя`] },
      read: form => form.elements.key.value });
    if (key !== null && key !== undefined) await EV.addEvent(this.actor, key);
  }

  /** Ресурс из библиотеки (PLAN 4.201) — склад начинает его учитывать; остальное — как обычно. */
  async _onDrop(event, superDrop) {
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if (data?.type === RESOURCE_DRAG) {
      if (await addResource(this.actor, data.name)) ui.notifications.info(`«${data.name}» — на складе «${this.actor.name}».`);
      return;
    }
    return superDrop(event);
  }

  /** Набор: откуда, род войск, сколько, в новый или существующий отряд. */
  static async _onRecruit() {
    const town = this.actor;
    const sys = town.system;
    const units = ARMY.settlementUnits(town);
    const data = await realmPrompt("recruit", {
      title: `Набор войска: ${town.name}`, okLabel: "Набрать",
      head: { img: town.img, name: "Набор войска", sub: [town.name, `Ополчение ${sys.militia}`, `без дела ${sys.summary.idle}`] },
      data: { town: town.name, militia: sys.militia, idle: sys.summary.idle, familySoldiers: FAMILY_SOLDIERS, hire: MERCENARY.hire, wealth: sys.wealth,
        units: units.map(u => ({ id: u.id, name: u.name, origin: ORIGINS[u.system.origin].label.toLowerCase() })),
        kinds: Object.entries(UNIT_KINDS).map(([key, v]) => ({ key, label: v.label, selected: key === "infantry" })) },
      read: form => Object.fromEntries(new FormData(form)),
      live: form => {
        const origin = form.elements.origin.value;
        const count = Math.max(0, Math.floor(form.elements.count.valueAsNumber || 0));
        const into = units.find(u => u.id === form.elements.unit.value);
        const soldiers = origin === "families" ? count * FAMILY_SOLDIERS : count;
        const rows = [];
        if (origin === "militia") rows.push({ label: "Ополчение", before: sys.militia, after: sys.militia - count, dir: "down", bad: sys.militia - count < 0 });
        if (origin === "families") {
          rows.push({ label: "Семьи", before: sys.families, after: sys.families - count, dir: "down" });
          rows.push({ label: "Без дела", before: sys.summary.idle, after: sys.summary.idle - count, dir: "down", bad: sys.summary.idle - count < 0 });
        }
        if (origin === "mercenary") rows.push({ label: "Казна, Богатство", before: afterNum(sys.wealth), after: afterNum(sys.wealth - count * MERCENARY.hire), dir: "down", bad: sys.wealth - count * MERCENARY.hire < 0 });
        rows.push({ label: into ? `Бойцов: ${into.name}` : "Бойцов в новом отряде", before: into?.system.soldiers ?? 0, after: (into?.system.soldiers ?? 0) + soldiers, dir: "up" });
        return rows;
      }
    });
    if (!data) return;
    const unit = await ARMY.recruit(town, { origin: data.origin, count: data.count, kind: data.kind, name: data.name.trim(),
      unit: data.unit ? game.actors.get(data.unit) : null });
    if (unit) { this.render(); unit.sheet.render(true); }
  }

  /** Перетащенный образец постройки (актёр без поселения или старый предмет) закладывается со списанием цены. */
  async _onDropActor(event, actor) {
    if (!this.actor.isOwner) return null;
    // Персонаж или чудовище на карточку постройки — управляющий этой постройки (PLAN 4.244), как на её собственном листе
    if (["character", "monster"].includes(actor.type)) {
      const card = event.target?.closest?.(".rs-bcard[data-id]");
      const building = card ? game.actors.get(card.dataset.id) : null;
      if (!building) { ui.notifications.warn("Персонажа или чудовище — на карточку постройки во вкладке «Постройки»: он станет её управляющим."); return null; }
      if (!building.isOwner) return refuse("Назначать управляющего может владелец постройки.");
      await building.update({ "system.manager": actor.uuid });
      ui.notifications.info(`«${actor.name}» — управляющий постройки «${building.name}».`);
      return actor;
    }
    if (actor.type !== "building") { ui.notifications.warn("На лист поселения можно перетащить постройку, персонажа или чудовище (на карточку постройки — управляющим)."); return null; }
    if (actor.system.settlement === this.actor.uuid) return null;
    return S.build(this.actor, actor.uuid);
  }

  async _onDropItem(event, item) {
    if (!this.actor.isOwner) return null;
    // Свой ресурс ведущего — склад начинает его учитывать
    if (item.type === "resource") return addResource(this.actor, item.name);
    if (item.type !== "building") { ui.notifications.warn("Поселению из предметов нужны постройки и ресурсы."); return null; }
    return S.build(this.actor, item.uuid);
  }
}
