// Совет правителя (PLAN 4.203): поселения королевства — одно окно. В совет поселения добавляет ведущий (PLAN 4.272):
// кнопкой «Добавить поселение» или перетаскиванием актёра; список — настройка мира councilTowns. Окно: семьи, одобрение, казна, укрепления,
// осада; нужды и главные запасы с прогнозом; стройки, обустройство и заказы; войско и караваны; шансы конца месяца.
// Ведущий двигает неделю каждого или всех сразу.

import { WEALTH_RATE, resourceIcon, RESOURCE_ORDER } from "../config/settlement.mjs";
import { worldCurrency } from "../config/money.mjs";
import { upgradeNodes } from "../settlement/rules.mjs";
import { settlementUnits } from "../army/army.mjs";
import { SETTLEMENT_EVENTS } from "../config/settlement-events.mjs";
import { once, compareRu, esc, signed, fmtNum as fmt } from "../util.mjs";
import { animateRealm } from "../fx/realm-fx.mjs";
import { realmPrompt } from "./realm-dialog.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { ROMAN_RANK } from "../config/estate.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const SYS = "vedmak";

/** UUID поселений совета (настройка мира). */
function councilIds() {
  try { return game.settings.get(SYS, "councilTowns") ?? []; } catch { return []; }
}

/** Поселения совета, которые видит пользователь, — в порядке добавления. */
export function councilTowns() {
  return councilIds().map(id => fromUuidSync(id)).filter(a => a?.type === "settlement" && a.visible);
}

async function setCouncil(ids) {
  await game.settings.set(SYS, "councilTowns", [...new Set(ids)]);
}

/** Добавить поселения в совет (только ведущий). */
export async function addToCouncil(...actors) {
  if (!game.user.isGM) return;
  const add = actors.filter(a => a?.type === "settlement").map(a => a.uuid);
  if (add.length) await setCouncil([...councilIds(), ...add]);
}

export class RulerCouncil extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-council",
    classes: ["vedmak", "vedmak-dialog", "ruler-council"],
    window: { title: "Совет правителя", icon: "fa-solid fa-crown", resizable: true },
    position: { width: 980, height: 720 },
    actions: {
      openActor: RulerCouncil.#onOpen,
      week: RulerCouncil.#onWeek,
      weekAll: RulerCouncil.#onWeekAll,
      newTown: RulerCouncil.#onNewTown,
      addTown: RulerCouncil.#onAddTown,
      removeTown: RulerCouncil.#onRemoveTown,
      worldCheck: RulerCouncil.#onWorldCheck
    }
  };

  static PARTS = { body: { template: "systems/vedmak/templates/apps/ruler-council.hbs", scrollable: [".rc-list"] } };

  _onRender(context, options) {
    super._onRender?.(context, options);
    // Числа поселений после «Прошла неделя» — вспыхивают, полосы перетекают (PLAN 4.240)
    animateRealm(this, this.element, "council");
    // Перетащить актёра «Поселение» из боковой панели — добавить в совет
    if (game.user.isGM && !this.element.dataset.dropBound) {
      this.element.dataset.dropBound = "1";
      this.element.addEventListener("dragover", e => e.preventDefault());
      this.element.addEventListener("drop", async e => {
        const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(e);
        if (data?.type !== "Actor") return;
        const actor = await fromUuid(data.uuid);
        if (actor?.type !== "settlement") return ui.notifications.warn("В совет добавляются только поселения.");
        await addToCouncil(actor);
      });
    }
  }

  static open() {
    const app = foundry.applications.instances.get("vedmak-council") ?? new RulerCouncil();
    app.render({ force: true });
    return app;
  }

  async _prepareContext() {
    const cur = worldCurrency();
    const towns = councilTowns().map(a => this.#town(a, cur));
    const ids = new Set(councilIds());
    const outside = game.actors.filter(a => a.type === "settlement" && !ids.has(a.uuid)).length;
    const estates = ccEnabled("propertyHoldings")
      ? game.actors.filter(a => a.type === "estate" && a.visible).map(e => {
          const d = e.system?.derived ?? {};
          return {
            uuid: e.uuid, name: e.name, img: e.img,
            tierLabel: d.tierCfg?.label ?? "",
            rank: ROMAN_RANK[d.rank ?? 1],
            sr: d.sr ?? 0,
            renown: d.renownTotal ?? 0,
            upkeep: d.monthlyUpkeep ?? 0,
            inDecay: !!d.inDecay
          };
        })
      : [];
    return { towns, estates, gm: game.user.isGM, empty: !towns.length, outside };
  }

  #town(a, cur) {
    const sys = a.system;
    const sum = sys.summary;
    const fc = sys.forecast;
    const stock = sys.stockMap;
    const needs = RESOURCE_ORDER.map(k => ({ name: k, img: resourceIcon(k), value: fmt(stock[k] ?? 0), net: fc.net[k] ?? 0 }))
      .map(x => ({ ...x, netLabel: x.net ? signed(x.net, fmt) : "", down: x.net < 0, low: (stock[x.name] ?? 0) + x.net < 0 }));
    const top = Object.entries(stock).filter(([k, v]) => !RESOURCE_ORDER.includes(k) && v > 0).sort((x, y) => y[1] - x[1]).slice(0, 6)
      .map(([k, v]) => ({ name: k, img: resourceIcon(k), value: fmt(v), net: fc.net[k] ? signed(fc.net[k], fmt) : "" }));
    const works = [];
    for (const b of sys.buildingActors) {
      const s = b.system;
      if (s.constructing) works.push(`${b.name}: ${s.level ? "улучшается" : "строится"}, ${s.progress} нед.`);
      if (s.research.node) {
        const nd = upgradeNodes(s).find(x => x.id === s.research.node);
        works.push(`${b.name}: «${nd?.name ?? "?"}» ${s.research.progress} из ${nd?.weeks ?? "?"} нед.`);
      }
      if (s.orders.length) works.push(`${b.name}: заказов ${s.orders.length} («${s.orders[0].name}» ${s.orders[0].progress}/${s.orders[0].weeks})`);
    }
    const units = settlementUnits(a);
    return {
      uuid: a.uuid, name: a.name, img: a.img, owner: a.isOwner,
      when: `${sys.calendar.monthLabel}, ${sys.calendar.week}-я неделя, год ${sys.calendar.year}`,
      families: sys.families, houses: sum.houses, homeless: sum.homeless, idle: sum.idle, approval: sys.approval,
      wealth: fmt(sys.wealth), coins: `${Math.round(sys.wealth * WEALTH_RATE).toLocaleString("ru-RU")} ${cur.abbr}`,
      wealthNet: fc.wealthGain ? signed(fc.wealthGain, fmt) : "", defense: sum.defense, control: sum.control,
      siege: sys.siege.units.length ? `${sys.siege.weeks} нед.` : "",
      needs, top, works,
      army: units.length ? { units: units.length, soldiers: units.reduce((n, u) => n + u.system.soldiers, 0),
        away: units.filter(u => u.system.campaign).length } : null,
      routes: sys.routes.map(r => `${r.resource.toLowerCase()} ${r.qty} → ${fromUuidSync(r.to)?.name ?? "?"}`),
      revolt: sum.revolt, arrival: sum.arrival?.chance ?? 0,
      warn: [...sys.decisions.map(d => `ждёт решения: «${SETTLEMENT_EVENTS[d.key]?.label ?? d.key}»`),
        ...(sys.modifiers ?? []).map(m => `«${m.label}» ещё ${m.weeks} нед.`), sum.homeless ? `бездомных ${sum.homeless}` : "", needs.some(x => x.low) ? "нужд не хватит" : "", sum.revolt ? `бунт ${sum.revolt}%` : ""].filter(Boolean)
    };
  }

  static async #onOpen(event, target) { (await fromUuid(target.closest("[data-uuid]").dataset.uuid))?.sheet.render(true); }

  static async #onWeek(event, target) {
    if (!game.user.isGM) return;
    const town = await fromUuid(target.closest("[data-uuid]").dataset.uuid);
    if (town) await game.vedmak.settlement.askWeek(town);
    this.render();
  }

  /** Новое поселение из шаблона или с нуля (PLAN 4.246) — основанное из совета сразу в нём. */
  static async #onNewTown() {
    if (!game.user.isGM) return;
    const town = await once(this, "newTown", () => game.vedmak.settlement.templates.askNewSettlement());
    if (town) await addToCouncil(town);
    this.render();
  }

  /** Добавить в совет поселения, которых в нём ещё нет: список с отметками. */
  static async #onAddTown() {
    if (!game.user.isGM) return;
    const ids = new Set(councilIds());
    const free = game.actors.filter(a => a.type === "settlement" && !ids.has(a.uuid)).sort((x, y) => compareRu(x.name, y.name));
    if (!free.length) return ui.notifications.info("Все поселения мира уже в совете. Новое — кнопкой «Новое поселение…».");
    const picked = await realmPrompt("council-add", {
      title: "Добавить поселения в совет", okLabel: "Добавить",
      head: { icon: "fa-solid fa-crown", name: "Добавить в совет", sub: [`вне совета: ${free.length}`] },
      data: { towns: free.map(a => ({ uuid: a.uuid, name: a.name, img: a.img, sub: `семей ${a.system.families ?? 0} · одобрение ${a.system.approval ?? 0}` })) },
      read: form => [...form.querySelectorAll("input[name=town]:checked")].map(i => i.value)
    });
    if (picked?.length) await setCouncil([...councilIds(), ...picked]);
  }

  /** Убрать поселение из совета (сам актёр остаётся в мире). */
  static async #onRemoveTown(event, target) {
    if (!game.user.isGM) return;
    const uuid = target.closest("[data-uuid]").dataset.uuid;
    await setCouncil(councilIds().filter(x => x !== uuid));
  }

  /** Проверка мира (PLAN 4.248): порванные связи королевства — список и «Починить». */
  static async #onWorldCheck() {
    if (!game.user.isGM) return;
    if (await once(this, "worldCheck", () => game.vedmak.worldCheck.askWorldCheck())) this.render();
  }

  /** Неделя для всех поселений по очереди (караваны везут в уже прошедшие — как и вручную). */
  static async #onWeekAll() {
    if (!game.user.isGM) return;
    await once(this, "weekAll", async () => {
      await game.vedmak.settlement.advanceAll(councilTowns());
    });
    this.render();
  }
}

/** Кнопка «Совет правителя» в боковой панели актёров. */
export function registerCouncilUi() {
  game.settings.register(SYS, "councilTowns", {
    name: "Поселения совета правителя", scope: "world", config: false, type: Array, default: [],
    onChange: () => {
      const app = foundry.applications.instances.get("vedmak-council"); if (app?.rendered) app.render();
      for (const btn of document.querySelectorAll(".vd-council")) paintAlerts(btn);
    }
  });
  Hooks.on("renderActorDirectory", (app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector(".directory-header .header-actions") ?? root?.querySelector(".directory-header");
    if (!header || header.querySelector(".vd-council")) return;
    if (!councilTowns().length && !game.user.isGM) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-council";
    btn.innerHTML = '<i class="fa-solid fa-crown"></i> Совет правителя';
    btn.addEventListener("click", () => RulerCouncil.open());
    header.append(btn);
    paintAlerts(btn);
  });
  // Окно открыто — поселения и постройки меняются: перерисовать; тревоги на кнопке — пересчитать
  const again = foundry.utils.debounce(() => {
    const app = foundry.applications.instances.get("vedmak-council"); if (app?.rendered) app.render();
    for (const btn of document.querySelectorAll(".vd-council")) paintAlerts(btn);
  }, 200);
  Hooks.on("deleteActor", doc => {
    if (doc.type === "settlement" && game.user.isGM && game.users.activeGM?.isSelf && councilIds().includes(doc.uuid)) setCouncil(councilIds().filter(x => x !== doc.uuid));
  });
  for (const hook of ["updateActor", "createActor", "deleteActor"]) Hooks.on(hook, doc => { if (["settlement", "building", "unit", "estate"].includes(doc.type)) again(); });
}

/**
 * Тревоги королевства (PLAN 4.242): по видимым поселениям — ждёт решения, нехватка по прогнозу, шанс бунта, осада,
 * бездомные. Строки «Поселение: что».
 */
export function realmAlerts() {
  return councilTowns().flatMap(a => townAlerts(a).map(t => `${a.name}: ${t}`));
}

/** Тревоги одного поселения (Совет и карта, PLAN 4.249): решение, осада, нехватка, бунт, бездомные. */
export function townAlerts(a) {
  const sys = a.system, sum = sys.summary, fc = sys.forecast;
  const out = [];
  if (sys.decisions.length) out.push("ждёт решения правителя");
  if (sys.siege.units.length) out.push(`в осаде ${sys.siege.weeks} нед.`);
  const short = [...new Set((fc.shortages ?? []).map(s => String(s.resource).toLowerCase()))];
  if (short.length) out.push(`не хватит — ${short.join(", ")}`);
  if (sum.revolt) out.push(`шанс бунта ${sum.revolt}%`);
  if (sum.homeless) out.push(`бездомных ${sum.homeless}`);
  return out;
}

/** Значок тревог на кнопке Совета: число и подсказка со списком; тревог нет — значка нет. */
function paintAlerts(btn) {
  const list = realmAlerts();
  let badge = btn.querySelector(".vd-council-badge");
  if (!list.length) { badge?.remove(); btn.removeAttribute("data-tooltip"); return; }
  if (!badge) { badge = document.createElement("b"); badge.className = "vd-council-badge"; btn.append(badge); }
  badge.textContent = String(list.length);
  btn.dataset.tooltip = list.map(esc).join("<br>");
}
