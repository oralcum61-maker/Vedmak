// Экран ведущего (PLAN 4.250): одно окно на всю игру. Герои игроков — ПЗ, Вын, Удача, состояния, крит. ранения,
// кошелёк; тайная проверка навыка для отмеченных героев одной карточкой ведущему. Справочник — Сложности и типовые
// поправки (стр. 58), критические таблицы, памятки по правилам. Генераторы — заказы, монстры, лут, таверны: бросок
// с вложенными таблицами, итог — ведущему. Заметки ведущего — в настройке мира. Открывается кнопкой на панели сцены
// (инструменты токенов) и клавишами Shift+G.

import { SKILLS, DIFFICULTIES, SITUATIONAL_MODS } from "../config/skills.mjs";
import { STATS } from "../config/stats.mjs";
import { toCrowns, worldCurrency, currencies } from "../config/money.mjs";
import { renderTemplate, once, refuse, compareRu, partyActors, esc, ringHtml, worldSetting } from "../util.mjs";
import { openCompendiumBrowser } from "./compendium-browser.mjs";
import { EncounterBuilder, openEncounterBuilder } from "./encounter-builder.mjs";
import { openPartyCamp } from "../combat/camp.mjs";
import { detectCurrentPartyBiome, CONTINENT_BIOMES } from "../map/continent-bridge.mjs";
import { partOfDay, currentWeather, weatherInfo } from "../calendar/calendar.mjs";
import { STATUS_EFFECTS } from "../combat/statuses.mjs";
import { activeHexesOf } from "../magic/cast.mjs";
import { adrenalineState } from "../combat/adrenaline.mjs";
import { hpEnabled } from "../config/hunters-path.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { currentRegionHeat, regionWanted } from "../campaign/wanted.mjs";
import { actorDiseases, MedicsLedgerApp } from "../campaign/diseases.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const QUICK_STATUS_IDS = ["bleeding", "poisoned", "burning", "frozen", "disoriented", "staggered", "prone", "blind", "grappled", "frightened", "intoxicated", "unconscious", "dying", "dead"];
const SYS = "vedmak";
const SUB = "Подтаблицы";
const pct = (v, m) => (m > 0 ? Math.round(100 * Math.max(0, Math.min(1, v / m))) : 0);

// partyActors переехала в util.mjs; прежний адрес сохранён (game.vedmak.gmScreen.partyActors, макросы)
export { partyActors };

export class GmScreen extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-gm-screen",
    classes: ["vedmak", "vedmak-dialog", "gm-screen"],
    window: { title: "Экран ведущего", icon: "fa-solid fa-book-open-reader", resizable: true },
    position: { width: 1120, height: 760 },
    actions: {
      openActor: GmScreen.#onOpenActor,
      groupCheck: GmScreen.#onGroupCheck,
      rollTable: GmScreen.#onRollTable,
      openRule: GmScreen.#onOpenRule,
      launch: GmScreen.#onLaunch,
      openBrowser: GmScreen.#onOpenBrowser,
      openEncounter: GmScreen.#onOpenEncounter,
      pickAll: GmScreen.#onPickAll,
      partyCamp: GmScreen.#onPartyCamp,
      grantReward: GmScreen.#onGrantReward,
      biomeEncounter: GmScreen.#onBiomeEncounter,
      toggleStatus: GmScreen.#onToggleStatus,
      pickStatus: GmScreen.#onPickStatus,
      inspectHexes: GmScreen.#onInspectHexes,
      inspectDiseases: GmScreen.#onInspectDiseases,
      inspectWanted: GmScreen.#onInspectWanted
    }
  };

  // Части окна: при изменении героев перерисовывается только их столбец — заметки и поиск не сбрасываются
  static PARTS = {
    head: { template: "systems/vedmak/templates/apps/gm-screen/head.hbs" },
    party: { template: "systems/vedmak/templates/apps/gm-screen/party.hbs", scrollable: [".gs-scroll"] },
    ref: { template: "systems/vedmak/templates/apps/gm-screen/ref.hbs", scrollable: [".gs-scroll"] },
    gen: { template: "systems/vedmak/templates/apps/gm-screen/gen.hbs", scrollable: [".gs-scroll"] }
  };

  /** Отмеченные для проверки герои (id); пусто — все. Переживает перерисовку. */
  picked = null;
  /** Последний навык и Сложность группы. */
  check = { skill: "awareness", dc: "" };

  static open() {
    if (!game.user.isGM) return refuse("Экран ведущего — только для ведущего.");
    const app = foundry.applications.instances.get("vedmak-gm-screen") ?? new GmScreen();
    app.render({ force: true });
    return app;
  }

  static toggle() {
    const app = foundry.applications.instances.get("vedmak-gm-screen");
    if (app?.rendered) return app.close();
    return GmScreen.open();
  }

  static #packCache = {};

  async _prepareContext() {
    const cur = worldCurrency();
    const party = partyActors();
    const partyIds = new Set(party.map(a => a.id));
    if (!this.picked) this.picked = new Set(partyIds);
    else for (const id of [...this.picked]) if (!partyIds.has(id)) this.picked.delete(id);
    const heroes = party.map(a => this.#hero(a, cur));
    const skills = Object.entries(SKILLS).map(([key, s]) => ({ key, label: s.label, stat: STATS[s.stat]?.abbr ?? "", selected: key === this.check.skill }))
      .sort((x, y) => compareRu(x.label, y.label));
    const heat = currentRegionHeat();
    const wantedEnabled = ccEnabled("wantedHeat");
    const medicsEnabled = ccEnabled("medicsLedger");
    const bankEnabled = ccEnabled("continentalBank");
    const estatesEnabled = ccEnabled("propertyHoldings");
    const siegeEnabled = ccEnabled("massCombatSiege");
    const diplomatsEnabled = ccEnabled("diplomatsLedger");
    const huntersPath = hpEnabled();
    const hasChroniclesDock = wantedEnabled || medicsEnabled || bankEnabled || estatesEnabled || siegeEnabled || huntersPath;
    return {
      heroes, empty: !heroes.length, skills, dc: this.check.dc,
      difficulties: DIFFICULTIES.map(d => ({ ...d, short: d.label.replace(/\s*\(\d+\)$/, "").replace("Практически невозможно", "Почти невозм.") })),
      mods: SITUATIONAL_MODS,
      notes: game.settings.get(SYS, "gmNotes") ?? "",
      towns: game.actors.some(a => a.type === "settlement"),
      investigationEnabled: !!worldSetting("investigation", true),
      huntersPath,
      wantedEnabled,
      wantedPill: heat.enabled && heat.wantedHeroes?.length ? {
        region: heat.region, label: heat.label, heat: heat.heat, level: heat.level,
        count: heat.wantedHeroes.length,
        tone: heat.info.tone,
        tip: `Личный розыск (${heat.label}): ${heat.wantedHeroes.map(h => `${h.name} — Ур. ${h.level} (${h.heat})`).join(", ")}`
      } : null,
      diplomatsEnabled,
      medicsEnabled,
      bankEnabled,
      estatesEnabled,
      siegeEnabled,
      hasChroniclesDock,
      isGM: game.user.isGM
    };
  }

  static #cached(key, loader) {
    return (GmScreen.#packCache[key] ??= Promise.resolve().then(loader).catch(err => {
      delete GmScreen.#packCache[key];
      throw err;
    }));
  }

  async _preparePartContext(partId, context) {
    context = await super._preparePartContext(partId, context);
    if (partId === "ref") {
      context.crit = await GmScreen.#cached("crit", () => this.#tables("vedmak.tables"));
      context.rules = await GmScreen.#cached("rules", () => this.#rules());
    } else if (partId === "gen") {
      context.generators = await GmScreen.#cached("gen", () => this.#generators());
    }
    return context;
  }

  #hero(a, cur) {
    const s = a.system, d = s.derived ?? {};
    const players = game.users.filter(u => !u.isGM && a.testUserPermission(u, "OWNER")).map(u => u.name);
    const statuses = [...a.statuses].map(id => CONFIG.statusEffects.find(e => e.id === id)).filter(Boolean)
      .map(e => ({ id: e.id, img: e.img ?? e.icon, name: game.i18n.localize(e.name ?? e.label ?? e.id) }));
    const crits = a.itemTypes.critWound ?? [];
    const hexes = activeHexesOf(a);
    const diseases = actorDiseases(a);
    const medicsOn = ccEnabled("medicsLedger");
    const wantedOn = ccEnabled("wantedHeat");
    const heroWanted = wantedOn ? regionWanted(null, a) : null;
    const adren = adrenalineState(a);
    const showAdren = adren.enabled && (adren.value > 0 || adren.tempHp > 0);
    return {
      id: a.id, uuid: a.uuid, name: a.name, img: a.img, players: players.join(", "), picked: this.picked.has(a.id),
      hp: { value: s.hp.value, max: s.hp.max, tempHp: adren.tempHp, pct: pct(s.hp.value, s.hp.max), low: s.hp.value <= (d.woundThreshold ?? 0), dying: s.hp.value <= 0 },
      sta: { value: s.sta.value, max: s.sta.max, pct: pct(s.sta.value, s.sta.max) },
      luck: s.luck ? `${s.luck.value}/${s.luck.max ?? 0}` : "",
      ip: s.improvementPoints?.value ?? 0,
      statuses, crits: crits.map(c => c.name).join(", "), critCount: crits.length,
      hexCount: hexes.length,
      hexTip: hexes.map(h => `${h.name}${h.danger ? ` (${h.danger})` : ""}${h.removal ? ` — ${h.removal}` : ""}`).join(" · "),
      medicsOn,
      diseaseCount: diseases.length,
      diseaseTip: diseases.length
        ? diseases.map(x => `${x.def.name} (${x.progress})`).join(" · ")
        : "Журнал медика: нет активных болезней (нажмите, чтобы открыть справочник или заразить)",
      wantedOn,
      wantedHeat: heroWanted?.heat ?? 0,
      wantedTone: heroWanted?.info?.tone ?? "ok",
      wantedTip: heroWanted?.heat > 0
        ? `Личная Дурная слава (${heroWanted.label}): Ур. ${heroWanted.level} (${heroWanted.heat}/5) — нажмите, чтобы изменить`
        : `Личная Дурная слава (${heroWanted?.label ?? ""}): 0 — нажмите, чтобы выдать`,
      adrenaline: showAdren ? {
        value: adren.value, max: adren.max, tempHp: adren.tempHp, urgent: adren.canSurvive,
        tip: `Адреналин: ${adren.value} из ${adren.max} кост. d6${adren.tempHp ? ` · Врем. ПЗ +${adren.tempHp}` : ""}`
      } : null,
      money: `${Math.floor(toCrowns(s.money) / (cur.rate || 1)).toLocaleString("ru-RU")} ${cur.abbr}`,
      awareness: s.skills?.awareness?.base ?? "", resist: s.skills?.resistMagic?.base ?? ""
    };
  }

  /** Таблицы пакета: [{ uuid, name, folder }]. */
  async #index(packId) {
    const pack = game.packs.get(packId);
    if (!pack) return [];
    const index = await pack.getIndex({ fields: ["folder"] });
    const path = id => {
      const out = [];
      for (let f = pack.folders.get(id); f; f = f.folder) out.unshift(f.name);
      return out;
    };
    return index.map(e => ({ uuid: e.uuid, name: e.name, path: e.folder ? path(e.folder) : [] }));
  }

  async #tables(packId) {
    return (await this.#index(packId)).sort((a, b) => compareRu(a.name, b.name));
  }

  /** Генераторы верхнего уровня по папкам; подтаблицы бросаются изнутри. */
  async #generators() {
    const groups = new Map();
    for (const t of await this.#index("vedmak.generators")) {
      if (t.path.includes(SUB)) continue;
      const name = t.path[0] ?? "Разное";
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(t);
    }
    return [...groups].sort(([a], [b]) => compareRu(a, b))
      .map(([name, list]) => ({ name, list: list.sort((a, b) => compareRu(a.name, b.name)) }));
  }

  async #rules() {
    const pack = game.packs.get("vedmak.rules");
    if (!pack) return [];
    return [...await pack.getIndex()].map(e => ({ uuid: e.uuid, name: e.name })).sort((a, b) => compareRu(a.name, b.name));
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    // Части перерисовываются по отдельности: слушатель вешается на элемент один раз
    const on = (el, type, fn) => {
      if (!el || el.dataset[`vd${type}`]) return;
      el.dataset[`vd${type}`] = "1";
      el.addEventListener(type, fn);
    };
    const notes = root.querySelector("textarea[name=gmNotes]");
    let timer = null;
    on(notes, "input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => game.settings.set(SYS, "gmNotes", notes.value), 600);
    });
    on(notes, "change", () => { clearTimeout(timer); game.settings.set(SYS, "gmNotes", notes.value); });
    on(root.querySelector("select[name=skill]"), "change", e => { this.check.skill = e.target.value; });
    on(root.querySelector("input[name=dc]"), "input", e => { this.check.dc = e.target.value; });
    for (const box of root.querySelectorAll("input[data-pick]")) on(box, "change", () => {
      if (box.checked) this.picked.add(box.dataset.pick); else this.picked.delete(box.dataset.pick);
    });
    // Поиск по генераторам: кэшируем DOM и строки один раз на рендер и мутируем только изменившееся
    const find = root.querySelector("input[name=genFind]");
    if (find) {
      const genIndex = [...root.querySelectorAll(".gs-gen")].map(g => ({
        g, isDetails: g.tagName === "DETAILS",
        buttons: [...g.querySelectorAll("[data-action=rollTable]")].map(el => ({ el, text: (el.textContent || "").toLowerCase() }))
      }));
      on(find, "input", () => {
        const q = find.value.trim().toLowerCase();
        for (const item of genIndex) {
          let any = false;
          for (const b of item.buttons) {
            const hide = !!q && !b.text.includes(q);
            if (b.el.hidden !== hide) b.el.hidden = hide;
            if (!hide) any = true;
          }
          const hideGroup = !any;
          if (item.g.hidden !== hideGroup) item.g.hidden = hideGroup;
          if (q && any && item.isDetails && !item.g.open) item.g.open = true;
        }
      });
    }
  }

  static async #onOpenActor(event, target) { (await fromUuid(target.closest("[data-uuid]").dataset.uuid))?.sheet.render(true); }

  static async #onInspectDiseases(event, target) {
    const actor = await fromUuid(target.closest("[data-uuid]")?.dataset.uuid);
    if (actor) MedicsLedgerApp.open(actor);
  }

  static async #onInspectWanted(event, target) {
    const actor = await fromUuid(target.closest("[data-uuid]")?.dataset.uuid);
    game.vedmak?.contracts?.open?.({ tab: "wanted", actorId: actor?.id });
  }

  static #onPickAll() {
    const party = partyActors();
    const partyIds = new Set(party.map(a => a.id));
    if (this.picked) for (const id of [...this.picked]) if (!partyIds.has(id)) this.picked.delete(id);
    const allPicked = this.picked && party.length > 0 && party.every(a => this.picked.has(a.id));
    this.picked = allPicked ? new Set() : new Set(partyIds);
    this.render({ parts: ["party"] });
  }

  /** Тайная проверка: отмеченные герои бросают навык без окна и без карточек, ведущему — одна сводная карточка. */
  static async #onGroupCheck() {
    const root = this.element;
    const skill = root.querySelector("select[name=skill]")?.value || this.check.skill;
    const dcRaw = root.querySelector("input[name=dc]")?.value ?? "";
    const dc = dcRaw === "" ? null : Number(dcRaw);
    Object.assign(this.check, { skill, dc: dcRaw });
    const heroes = partyActors().filter(a => this.picked.has(a.id));
    if (!heroes.length) return refuse("Отметьте героев для проверки.");
    await once(this, "groupCheck", () => groupCheck(heroes, skill, dc));
  }

  static async #onRollTable(event, target) {
    await once(this, `table:${target.dataset.uuid}`, () => rollToGm(target.dataset.uuid));
  }

  static async #onOpenRule(event, target) { (await fromUuid(target.dataset.uuid))?.sheet.render(true); }

  static #onLaunch(event, target) {
    const v = game.vedmak;
    ({
      council: () => v.council.open(),
      check: () => v.worldCheck.askWorldCheck(),
      tavern: () => v.tavern.open(),
      inn: () => v.inn?.open?.(),
      contracts: () => v.contracts.open(),
      factions: () => v.contracts.open({ tab: "factions" }),
      wanted: () => v.contracts.open({ tab: "wanted", region: target.dataset.region || undefined }),
      diseases: () => v.diseases?.open?.(),
      hunting: () => v.hunting?.open?.(),
      bank: () => v.bank?.open?.(),
      estates: () => v.estate?.openEstateDirectory?.(),
      openEstateDirectory: () => v.estate?.openEstateDirectory?.(),
      siege: () => v.siege?.open?.(),
      investigation: () => v.investigation.open(),
      nexus: () => v.nexus?.open?.(),
      calendar: () => v.calendar.open()
    })[target.dataset.app]?.();
  }

  static #onOpenBrowser() { openCompendiumBrowser(); }

  static #onOpenEncounter() {
    if (!game.user.isGM) return refuse("Конструктор столкновений — только для ведущего.");
    return openEncounterBuilder();
  }

  static #onPartyCamp() {
    const liveIds = new Set(partyActors().map(a => a.id));
    const ids = [...(this.picked ?? [])].filter(id => liveIds.has(id));
    return openPartyCamp({ actorIds: ids.length ? ids : null });
  }

  static async #onGrantReward() {
    if (!game.user.isGM) return refuse("Выдавать ОУ и награды может только ведущий.");
    const party = partyActors();
    const heroes = party.filter(a => this.picked.has(a.id));
    const targets = heroes.length ? heroes : party;
    if (!targets.length) return refuse("Нет героев для награждения.");

    const curList = currencies();
    const worldCur = worldCurrency();
    const curOpts = curList.map(c => `<option value="${esc(c.key)}"${c.key === worldCur.key ? " selected" : ""}>${esc(c.label)} (${esc(c.abbr)})</option>`).join("");
    const names = targets.map(a => esc(a.name)).join(", ");
    const content = `<div class="vedmak-roll-dialog gs-reward-dlg">
      <header class="dlg-head">
        <div class="dlg-ident">
          <span class="dlg-title">Награда отряду</span>
          <span class="dlg-sub">Получат (${targets.length}): ${names}</span>
        </div>
      </header>
      <div class="dlg-body">
        <div class="gs-rw-grid">
          <label class="gs-rw-field"><span class="cap">Очки улучшений (ОУ) каждому</span><input type="number" name="ip" value="0" min="0" step="1"></label>
          <label class="gs-rw-field"><span class="cap">Монеты</span><input type="number" name="coins" value="0" min="0" step="1"></label>
          <label class="gs-rw-field"><span class="cap">Валюта</span><select name="currency">${curOpts}</select></label>
        </div>
        <label class="plate"><input type="checkbox" name="split" checked><span class="plate-text">Разделить монеты поровну между выбранными</span><b class="plate-value">÷ ${targets.length}</b></label>
        <label class="gs-rw-field"><span class="cap">За что (необязательно)</span><input type="text" name="reason" placeholder="Например: Заказ на грифона или итог сессии"></label>
      </div>
    </div>`;

    const cfg = await DialogV2.wait({
      window: { title: "Награда отряду", icon: "fa-solid fa-coins" },
      classes: ["vedmak", "vedmak-dialog", "check-dialog"],
      position: { width: 470 },
      content,
      buttons: [
        {
          action: "grant",
          label: "Выдать",
          default: true,
          callback: (event, btn) => {
            const f = btn.form.elements;
            return {
              ip: Math.max(0, Math.floor(Number(f.ip?.value) || 0)),
              coins: Math.max(0, Math.floor(Number(f.coins?.value) || 0)),
              currency: f.currency?.value || worldCur.key,
              split: !!f.split?.checked,
              reason: String(f.reason?.value ?? "").trim()
            };
          }
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!cfg || cfg === "cancel" || (!cfg.ip && !cfg.coins)) return null;
    await grantPartyReward(targets, cfg);
    this.render({ parts: ["party"] });
  }

  static async #onBiomeEncounter() {
    if (!game.user.isGM) return refuse("Случайные встречи — только для ведущего.");
    await once(this, "biomeEnc", () => rollBiomeEncounter({ openBuilder: true }));
  }

  static async #onToggleStatus(event, target) {
    if (!game.user.isGM) return;
    const uuid = target.closest("[data-uuid]")?.dataset.uuid;
    const statusId = target.dataset.status;
    if (!uuid || !statusId) return;
    const actor = await fromUuid(uuid);
    if (!actor) return;
    await actor.toggleStatusEffect(statusId, { active: !actor.statuses.has(statusId) });
    this.render({ parts: ["party"] });
  }

  static async #onPickStatus(event, target) {
    if (!game.user.isGM) return;
    const uuid = target.closest("[data-uuid]")?.dataset.uuid;
    const actor = uuid ? await fromUuid(uuid) : null;
    if (!actor) return;
    const items = QUICK_STATUS_IDS
      .map(id => STATUS_EFFECTS.find(s => s.id === id))
      .filter(Boolean)
      .map(s => {
        const on = actor.statuses.has(s.id);
        return `<button type="button" class="gs-st-pick${on ? " on" : ""}" data-pick-status="${esc(s.id)}">
          <img src="${esc(s.img)}" alt="" width="20" height="20"><span>${esc(s.name)}</span>
        </button>`;
      }).join("");
    const dlg = new DialogV2({
      window: { title: `Состояния: ${actor.name}`, icon: "fa-solid fa-bolt" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<div class="gs-status-grid">${items}</div>`,
      buttons: [{ action: "close", label: "Готово", default: true }],
      render: (ev, app) => {
        app.element?.querySelector(".gs-status-grid")?.addEventListener("click", async e => {
          const btn = e.target.closest("[data-pick-status]");
          if (!btn) return;
          const sid = btn.dataset.pickStatus;
          const next = !actor.statuses.has(sid);
          await actor.toggleStatusEffect(sid, { active: next });
          btn.classList.toggle("on", next);
          this.render({ parts: ["party"] });
        });
      }
    });
    dlg.render(true);
  }

  static async #onInspectHexes(event, target) {
    if (!game.user.isGM) return;
    const uuid = target.closest("[data-uuid]")?.dataset.uuid;
    const actor = uuid ? await fromUuid(uuid) : null;
    if (!actor) return;
    const renderBody = () => {
      const hexes = activeHexesOf(actor);
      if (!hexes.length) return `<p class="hint">На ${esc(actor.name)} нет действующей порчи.</p>`;
      return `<div class="gs-hex-list">${hexes.map(h => `
        <div class="gs-hex-item" data-hex-id="${esc(h.id)}">
          <div class="gs-hex-row">
            <b>${esc(h.name)}</b>
            ${h.danger ? `<span class="gs-hex-tag">${esc(h.danger)}</span>` : ""}
            ${h.caster ? `<small>наложил: ${esc(h.caster)}</small>` : ""}
            <button type="button" class="rs-btn gs-hex-del" data-remove-hex="${esc(h.id)}"><i class="fa-solid fa-hand-sparkles" aria-hidden="true"></i> Снять</button>
          </div>
          <p class="gs-hex-rem"><b>Условия снятия:</b> ${esc(h.removal || "не указаны")}</p>
        </div>`).join("")}</div>`;
    };
    const dlg = new DialogV2({
      window: { title: `Порча: ${actor.name}`, icon: "fa-solid fa-wand-sparkles" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 500 },
      content: renderBody(),
      buttons: [{ action: "close", label: "Закрыть", default: true }],
      render: (ev, app) => {
        app.element?.addEventListener("click", async e => {
          const btn = e.target.closest("[data-remove-hex]");
          if (!btn) return;
          const eff = actor.effects.get(btn.dataset.removeHex);
          if (!eff) return;
          await eff.delete();
          btn.closest(".gs-hex-item")?.remove();
          if (!app.element.querySelector(".gs-hex-item")) {
            const list = app.element.querySelector(".gs-hex-list");
            if (list) list.innerHTML = `<p class="hint">Вся порча снята.</p>`;
          }
          this.render({ parts: ["party"] });
        });
      }
    });
    dlg.render(true);
  }
}

/**
 * Выдать ОУ и/или монеты группе героев (ведущий) и отправить сводную карточку в чат.
 */
export async function grantPartyReward(heroes, { ip = 0, coins = 0, currency = null, split = true, reason = "", toChat = true } = {}) {
  const targets = (Array.isArray(heroes) ? heroes : []).filter(a => a?.type === "character");
  if (!targets.length) return null;
  const ipEach = Math.max(0, Math.floor(Number(ip) || 0));
  const totalCoins = Math.max(0, Math.floor(Number(coins) || 0));
  if (!ipEach && !totalCoins) return null;

  const allCur = currencies();
  const cur = allCur.find(c => c.key === currency) ?? worldCurrency();
  const baseCoins = split ? Math.floor(totalCoins / targets.length) : totalCoins;
  let remainder = split ? (totalCoins - baseCoins * targets.length) : 0;

  const rows = [];
  for (const a of targets) {
    const share = baseCoins + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;
    const patch = {};
    if (ipEach > 0) {
      patch["system.improvementPoints.value"] = (a.system.improvementPoints?.value ?? 0) + ipEach;
      patch["system.improvementPoints.total"] = (a.system.improvementPoints?.total ?? 0) + ipEach;
    }
    if (share > 0) {
      patch[`system.money.${cur.key}`] = (a.system.money?.[cur.key] ?? 0) + share;
    }
    if (Object.keys(patch).length) await a.update(patch);
    rows.push({ name: a.name, ip: ipEach, coins: share, abbr: cur.abbr });
  }

  if (toChat) {
    const parts = [];
    if (ipEach > 0) parts.push(`+${ipEach} ОУ каждому`);
    if (totalCoins > 0) {
      parts.push(split
        ? `${totalCoins.toLocaleString("ru-RU")} ${cur.abbr} поровну (~${baseCoins} ${cur.abbr})`
        : `+${totalCoins.toLocaleString("ru-RU")} ${cur.abbr} каждому`);
    }
    const listHtml = rows.map(r => {
      const gains = [r.ip ? `+${r.ip} ОУ` : "", r.coins ? `+${r.coins.toLocaleString("ru-RU")} ${esc(r.abbr)}` : ""].filter(Boolean).join(" · ");
      return `<li><b>${esc(r.name)}</b><span>${gains}</span></li>`;
    }).join("");
    await ChatMessage.create({
      speaker: { alias: "Экран ведущего" },
      content: `<div class="vedmak-card turn gs-reward-card"><header class="card-head">`
        + `<span class="card-glyph"><i class="fa-solid fa-coins"></i></span>`
        + `<div class="card-ident"><span class="card-name">Награда отряду</span>`
        + `<span class="card-sub">${esc(reason || parts.join(" · "))}</span></div>`
        + `<div class="card-value">${ringHtml()}<b>${ipEach ? `+${ipEach}` : totalCoins}</b><span class="cap">${ipEach ? "ОУ" : esc(cur.abbr)}</span></div></header>`
        + `<div class="card-body"><ul class="gs-rw-chat">${listHtml}</ul></div></div>`,
      flags: { [SYS]: { reward: { ip: ipEach, coins: totalCoins, currency: cur.key, split } } }
    });
  }
  return rows;
}

/**
 * Подобрать случайное столкновение из бестиария по текущему биому отряда (`vedmak-map` / территория),
 * времени суток и погоде, и (при `openBuilder = true`) сразу открыть его в Конструкторе столкновений.
 */
export async function rollBiomeEncounter({ biomeKey = null, openBuilder = true } = {}) {
  const loc = biomeKey && CONTINENT_BIOMES[biomeKey]
    ? { biomeKey, biome: CONTINENT_BIOMES[biomeKey], realmName: CONTINENT_BIOMES[biomeKey].label, source: "manual" }
    : detectCurrentPartyBiome();
  const biome = loc.biome ?? CONTINENT_BIOMES.forest;
  const bestiary = await EncounterBuilder.loadBestiary();
  if (!bestiary.length) {
    ui.notifications?.warn?.("Бестиарий пуст — не из чего подобрать встречу.");
    return null;
  }

  const part = partOfDay();
  const night = part.key === "night" || part.key === "late" || part.key === "dusk";
  const wx = weatherInfo(currentWeather().key);

  const byHint = bestiary.filter(m => biome.monsterHints?.test(m.name));
  const byClass = bestiary.filter(m => biome.monsterClasses?.includes(m.monsterClass));
  let pool = byHint.length >= 4 ? byHint : [...new Map([...byHint, ...byClass].map(m => [m.uuid, m])).values()];
  if (!pool.length) pool = bestiary;

  // Ночью отдаём предпочтение призракам, вампирам, трупоедам и проклятым, если они есть в пуле биома
  if (night) {
    const nocturnal = pool.filter(m => ["specter", "vampire", "necrophage", "cursed"].includes(m.monsterClass));
    if (nocturnal.length >= 2 && Math.random() < 0.65) pool = nocturnal;
  }

  const partySize = Math.max(1, partyActors().length || 4);
  const pick = pool[Math.floor(Math.random() * pool.length)];
  const count = pick.complexity === "complex"
    ? 1
    : pick.complexity === "medium"
      ? Math.max(1, Math.min(3, Math.round(partySize / 2)))
      : Math.max(2, Math.min(6, partySize + (Math.random() < 0.5 ? 0 : 1)));

  const entries = [{ uuid: pick.uuid, name: pick.name, count, monsterClass: pick.monsterClass }];
  let app = null;
  if (openBuilder && game.user?.isGM) {
    app = openEncounterBuilder();
    if (app) {
      await app.render({ force: true });
      app.roster.clear();
      await app.addByUuid(pick.uuid, count);
      ui.notifications?.info?.(`Встреча (${loc.realmName || biome.label} · ${part.label}, ${wx.label}): ${pick.name} ×${count}.`);
    }
  }
  return { loc, part, weather: wx, entries, app };
}

/**
 * Тайная групповая проверка навыка: броски героев без окна и карточек; одна карточка ведущему — от лучшего к худшему,
 * с Сложностью — успех или провал и на сколько.
 * @returns {Promise<object[]>} строки карточки
 */
export async function groupCheck(heroes, skill, dc = null) {
  const rows = [];
  for (const a of heroes) {
    const r = await a.rollSkill(skill, { skipDialog: true, toChat: false, dc });
    if (!r) continue;
    const margin = r.margin === null || r.margin === undefined ? "" : `${r.margin > 0 ? "+" : ""}${r.margin}`;
    rows.push({ name: a.name, img: a.img, total: r.total, success: r.success,
      state: r.success === true ? "up" : r.success === false ? "down" : "",
      note: [r.crit ? "крит" : r.fumble ? "провал" : "", margin].filter(Boolean).join(" ") });
  }
  rows.sort((x, y) => y.total - x.total);
  const content = await renderTemplate("systems/vedmak/templates/chat/gm-check.hbs",
    { skill: SKILLS[skill]?.label ?? skill, dc, rows, passed: rows.filter(r => r.success).length });
  await ChatMessage.create({ content, whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    speaker: { alias: "Экран ведущего" }, flags: { [SYS]: { gmCheck: { skill, dc } } } });
  return rows;
}

/**
 * Бросок таблицы с вложенными: результат-таблица бросается внутри (до 4 уровней), строки — деревом.
 * @returns {Promise<{name, total, lines}>}
 */
export async function drawDeep(table, depth = 0) {
  const draw = await table.roll({ recursive: false });
  const lines = [];
  for (const r of draw.results) {
    const uuid = r.documentUuid ?? "";
    if (r.type === "document" && uuid.includes("RollTable") && depth < 4) {
      const sub = await fromUuid(uuid);
      if (sub) { lines.push({ sub: await drawDeep(sub, depth + 1) }); continue; }
    }
    lines.push({ name: r.name || r.text || "", description: r.description ?? "", link: r.type === "document" && uuid ? uuid : "" });
  }
  return { name: table.name, total: draw.roll?.total ?? "", lines };
}

/** Строки броска разметкой: вложенная таблица — подзаголовком и отступом; документ — ссылкой @UUID (чат её раскроет). */
function linesHtml(lines) {
  const esc = foundry.utils.escapeHTML ?? (s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`));
  const li = l => {
    if (l.sub) return `<li class="gmt-sub"><b>${esc(l.sub.name)} <small>${esc(l.sub.total)}</small></b>${linesHtml(l.sub.lines)}</li>`;
    const name = String(l.name ?? "").replace(/<[^>]+>/g, "").trim();
    if (l.link) return `<li>@UUID[${l.link}]{${esc(name)}}</li>`;
    // У строк генераторов описание обычно повторяет название (с разметкой и бросками [[…]]) — тогда только описание
    const key = s => String(s).replace(/<[^>]+>/g, " ").replace(/\[\[[^\]]*\]\]/g, " ").replace(/[^а-яёa-z0-9]+/gi, " ").trim().toLowerCase();
    if (!key(l.description)) return `<li>${esc(name)}</li>`;
    const same = !name || key(l.description).startsWith(key(name).slice(0, 16));
    return same ? `<li>${l.description}</li>` : `<li><b>${esc(name)}</b> — ${l.description}</li>`;
  };
  return `<ul class="gmt-lines">${lines.map(li).join("")}</ul>`;
}

/** Бросить таблицу по uuid и показать итог ведущему. */
export async function rollToGm(uuid) {
  const table = await fromUuid(uuid);
  if (!table) return refuse("Таблица не найдена.");
  const result = await drawDeep(table);
  const content = await renderTemplate("systems/vedmak/templates/chat/gm-table.hbs", { ...result, lines: linesHtml(result.lines) });
  await ChatMessage.create({ content, whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id), speaker: { alias: "Экран ведущего" } });
  return result;
}

/** Настройки, кнопка на панели сцены и клавиши. */
export function registerGmScreen() {
  game.settings.register(SYS, "gmNotes", { scope: "world", config: false, type: String, default: "" });
  game.keybindings.register(SYS, "gmScreen", {
    name: "Экран ведущего",
    hint: "Открыть или закрыть экран ведущего: герои, тайные проверки, справочник, генераторы, заметки.",
    editable: [{ key: "KeyG", modifiers: ["Shift"] }],
    restricted: true,
    onDown: () => { GmScreen.toggle(); return true; }
  });
  Hooks.on("getSceneControlButtons", controls => {
    const tokens = controls.tokens ?? controls.token;
    if (!tokens?.tools || !game.user.isGM) return;
    tokens.tools.vedmakGmScreen = { name: "vedmakGmScreen", title: "Экран ведущего (Shift+G)", icon: "fa-solid fa-book-open-reader",
      order: 99, button: true, visible: true, onChange: () => GmScreen.open() };
  });
  // Кнопка на панели актёров рядом с «Советом правителя» — её видно сразу, не надо искать в инструментах токенов
  Hooks.on("renderActorDirectory", (app, html) => {
    if (!game.user.isGM) return;
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector(".directory-header .header-actions") ?? root?.querySelector(".directory-header");
    if (!header || header.querySelector(".vd-gm-screen")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-gm-screen";
    btn.dataset.tooltip = "Экран ведущего (Shift+G): герои, тайные проверки, справочник, генераторы, заметки";
    btn.innerHTML = '<i class="fa-solid fa-book-open-reader"></i> Экран ведущего';
    btn.addEventListener("click", () => GmScreen.toggle());
    header.append(btn);
  });
  // Герои изменились — открытый экран перерисовать (не чаще раза в кадр)
  let queued = false;
  const again = () => {
    const app = foundry.applications.instances.get("vedmak-gm-screen");
    if (!app?.rendered || queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; app.render({ parts: ["party"] }); });
  };
  for (const hook of ["updateActor", "createActor", "deleteActor"]) Hooks.on(hook, doc => { if (doc.type === "character") again(); });
  for (const hook of ["createItem", "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) Hooks.on(hook, doc => { if (doc.parent?.type === "character") again(); });
}
