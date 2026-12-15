// Экран ведущего (PLAN 4.250): одно окно на всю игру. Герои игроков — ПЗ, Вын, Удача, состояния, крит. ранения,
// кошелёк; тайная проверка навыка для отмеченных героев одной карточкой ведущему. Справочник — Сложности и типовые
// поправки (стр. 58), критические таблицы, памятки по правилам. Генераторы — заказы, монстры, лут, таверны: бросок
// с вложенными таблицами, итог — ведущему. Заметки ведущего — в настройке мира. Открывается кнопкой на панели сцены
// (инструменты токенов) и клавишами Shift+G.

import { SKILLS, DIFFICULTIES, SITUATIONAL_MODS, LIGHT_MODS } from "../config/skills.mjs";
import { STATS } from "../config/stats.mjs";
import { toCrowns, worldCurrency, currencies } from "../config/money.mjs";
import { renderTemplate, once, refuse, compareRu, partyActors, esc, ringHtml, worldSetting } from "../util.mjs";
import { setWorldSetting, asGM } from "../core/sockets.mjs";
import { registerChatAction } from "../core/chat-actions.mjs";
import { postLiveCheckPrompt } from "./gm-quick-actions.mjs";
import { openCompendiumBrowser } from "./compendium-browser.mjs";
import { EncounterBuilder, openEncounterBuilder } from "./encounter-builder.mjs";
import { openPartyCamp } from "../combat/camp.mjs";
import { detectCurrentPartyBiome, CONTINENT_BIOMES } from "../map/continent-geo.mjs";
import { partOfDay, currentWeather, weatherInfo } from "../calendar/calendar.mjs";
import { STATUS_EFFECTS } from "../combat/statuses.mjs";
import { activeHexesOf } from "../magic/cast.mjs";
import { adrenalineState } from "../combat/adrenaline.mjs";
import { hpEnabled } from "../config/hunters-path.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { currentRegionHeat, regionWanted } from "../campaign/wanted.mjs";
import { actorDiseases, MedicsLedgerApp } from "../campaign/diseases.mjs";
import { readStore, relationOp, openRelationMap } from "../relations/relations.mjs";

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
      promptGroupCheck: GmScreen.#onPromptGroupCheck,
      applyRefMod: GmScreen.#onApplyRefMod,
      applyRefDc: GmScreen.#onApplyRefDc,
      rollTable: GmScreen.#onRollTable,
      openRule: GmScreen.#onOpenRule,
      launch: GmScreen.#onLaunch,
      openBrowser: GmScreen.#onOpenBrowser,
      openEncounter: GmScreen.#onOpenEncounter,
      openSceneStudio: GmScreen.#onOpenSceneStudio,
      pickAll: GmScreen.#onPickAll,
      partyCamp: GmScreen.#onPartyCamp,
      grantReward: GmScreen.#onGrantReward,
      biomeEncounter: GmScreen.#onBiomeEncounter,
      toggleStatus: GmScreen.#onToggleStatus,
      pickStatus: GmScreen.#onPickStatus,
      inspectHexes: GmScreen.#onInspectHexes,
      inspectDiseases: GmScreen.#onInspectDiseases,
      inspectWanted: GmScreen.#onInspectWanted,
      relOpen: GmScreen.#onRelOpen,
      relHidden: GmScreen.#onRelHidden,
      relNew: GmScreen.#onRelNew,
      bulkPartyVital: GmScreen.#onBulkPartyVital,
      secretGmRoll: GmScreen.#onSecretGmRoll,
      setNotesTab: GmScreen.#onSetNotesTab,
      toggleSceneNotesPreview: GmScreen.#onToggleSceneNotesPreview,
      pinQuick: GmScreen.#onPinQuick,
      openPin: GmScreen.#onOpenPin,
      removePin: GmScreen.#onRemovePin,
      toggleGenFav: GmScreen.#onToggleGenFav,
      setTableMode: GmScreen.#onSetTableMode,
      openPalette: GmScreen.#onOpenPalette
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
  /** Последний навык/характеристика, Сложность и ситуационная поправка группы. */
  check = { skill: "awareness", dc: "", mod: "", modLabel: "" };
  /** Выбранная в доке карта отношений (id); пусто — первая. */
  relMap = "";
  /** Активный режим стола в доке шапки: "combat" | "travel" | "city" | "prep" | "all" (null = авто). */
  tableMode = null;
  /** Вкладка умных заметок ГМ: "world" | "scene" | "pins". По умолчанию "world" — сразу видны общие заметки кампании. */
  notesTab = "world";
  sceneNotesPreview = false;
  #notesTimer = null;
  #sceneNotesTimer = null;
  #pendingSceneNotes = null;

  #flushSceneNotes() {
    clearTimeout(this.#sceneNotesTimer);
    this.#sceneNotesTimer = null;
    const pending = this.#pendingSceneNotes;
    this.#pendingSceneNotes = null;
    if (!pending?.sceneId) return;
    const sc = game.scenes?.get(pending.sceneId);
    if (sc) sc.setFlag(SYS, "sceneNotes", pending.value).catch(() => {});
  }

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
    const activeMode = this.tableMode ?? (game.combat?.started ? "combat" : "city");
    const showAll = activeMode === "all";
    return {
      heroes, empty: !heroes.length, skills, dc: this.check.dc,
      tableMode: activeMode,
      isModeCombat: activeMode === "combat",
      isModeTravel: activeMode === "travel",
      isModeCity: activeMode === "city",
      isModePrep: activeMode === "prep",
      isModeAll: showAll,
      showCombatTools: showAll || activeMode === "combat",
      showTravelTools: showAll || activeMode === "travel",
      showCityTools: showAll || activeMode === "city",
      showPrepTools: showAll || activeMode === "prep",
      hasContinentMap: Boolean(game.vedmakMap?.open),
      difficulties: DIFFICULTIES.map(d => ({ ...d, short: d.label.replace(/\s*\(\d+\)$/, "").replace("Практически невозможно", "Почти невозм.") })),
      mods: SITUATIONAL_MODS,
      // Освещение (стр. 58): дневной свет без поправки — его не показываем
      light: LIGHT_MODS.filter(m => m.value),
      notes: game.settings.get(SYS, "gmNotes") ?? "",
      isNotesScene: this.notesTab === "scene",
      isNotesPins: this.notesTab === "pins",
      isNotesWorld: this.notesTab === "world",
      sceneNotesPreview: this.sceneNotesPreview,
      sceneName: canvas?.scene?.name ?? "",
      sceneNotes: String(canvas?.scene?.getFlag?.(SYS, "sceneNotes") ?? ""),
      pins: (game.settings.get(SYS, "gmScreenPins")?.list ?? []).map(p => ({
        ...p,
        img: p.img || "icons/svg/book.svg",
        typeLabel: { Actor: "Актёр", Scene: "Сцена", JournalEntry: "Журнал", Item: "Предмет" }[p.type] ?? (p.type || "")
      })),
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
      ...this.#relContext(),
      isGM: game.user.isGM
    };
  }

  /** Карты отношений для дока (PLAN 4.311): выбранная, её скрытость и список (ведущий видит и скрытые). */
  #relContext() {
    const maps = readStore().maps;
    const cur = maps.find(m => m.id === this.relMap) ?? maps[0];
    this.relMap = cur?.id ?? "";
    return {
      relMaps: maps.map(m => ({ id: m.id, name: m.name, hidden: m.hidden, selected: m.id === this.relMap })),
      relCur: cur ? { id: cur.id, name: cur.name, hidden: cur.hidden, nodes: cur.nodes.length } : null
    };
  }

  static #onRelOpen() { return openRelationMap("", this.relMap); }

  /** Скрыть выбранную карту от игроков целиком или раскрыть её. */
  static async #onRelHidden() {
    const cur = readStore().maps.find(m => m.id === this.relMap);
    if (!cur) return;
    await relationOp({ op: "setMap", id: cur.id, hidden: !cur.hidden });
  }

  /** Новая карта отношений: название и «скрыть от игроков» (по умолчанию скрыта — раскрыть можно потом). */
  static async #onRelNew() {
    const data = await foundry.applications.api.DialogV2.prompt({
      window: { title: "Новая карта отношений" },
      classes: ["vedmak", "vedmak-dialog", "gs-rel-dialog"],
      content: `<div class="gs-rel-new">
        <label class="gs-rel-field"><span>Название</span>
          <input type="text" name="name" maxlength="60" placeholder="«Двор Нильфгаарда», «Банда Ворона»…" autofocus></label>
        <label class="gs-rel-check"><input type="checkbox" name="hidden" checked> Скрыть от игроков: раскрыть можно потом здесь же или в «Карты…» на самой карте</label>
      </div>`,
      ok: {
        label: "Завести",
        callback: (_event, button) => ({ name: button.form.elements.name.value.trim(), hidden: button.form.elements.hidden.checked })
      },
      rejectClose: false
    });
    if (!data) return;
    const res = await relationOp({ op: "createMap", name: data.name, hidden: data.hidden });
    if (!res?.id) return;
    this.relMap = res.id;
    await this.render({ parts: ["head"] });
    openRelationMap("", res.id);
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
      if (this.notesTab === "scene" && this.sceneNotesPreview) {
        const raw = String(canvas?.scene?.getFlag?.(SYS, "sceneNotes") ?? "").trim();
        const TE = foundry.applications?.ux?.TextEditor?.implementation ?? TextEditor;
        context.sceneNotesHtml = raw ? await TE.enrichHTML(raw.replace(/\n/g, "<br>"), { async: true }) : "";
      }
    } else if (partId === "gen") {
      const favs = new Set(game.settings.get(SYS, "gmGenFavorites") ?? []);
      const baseGroups = await GmScreen.#cached("gen", () => this.#generators());
      const favList = [];
      context.generators = baseGroups.map(g => ({
        ...g,
        list: g.list.map(t => {
          const fav = favs.has(t.uuid);
          if (fav) favList.push({ ...t, fav: true });
          return { ...t, fav };
        })
      }));
      context.favoriteGenerators = favList;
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

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    // Части перерисовываются по отдельности: слушатель вешается на элемент один раз
    const on = (el, type, fn) => {
      if (!el || el.dataset[`vd${type}`]) return;
      el.dataset[`vd${type}`] = "1";
      el.addEventListener(type, fn);
    };
    // Выбор карты отношений в доке: перерисовать только шапку (кнопка «Скрыть/Раскрыть» — под выбранную)
    on(root.querySelector("select[name=relMap]"), "change", ev => {
      this.relMap = ev.target.value;
      this.render({ parts: ["head"] });
    });
    const notes = root.querySelector("textarea[name=gmNotes]");
    on(notes, "input", () => {
      clearTimeout(this.#notesTimer);
      this.#notesTimer = setTimeout(() => {
        this.#notesTimer = null;
        setWorldSetting("gmNotes", notes.value).catch(err => console.warn("vedmak | gmNotes", err));
      }, 600);
    });
    on(notes, "change", () => {
      clearTimeout(this.#notesTimer);
      this.#notesTimer = null;
      setWorldSetting("gmNotes", notes.value).catch(err => console.warn("vedmak | gmNotes", err));
    });
    const sceneNotesEl = root.querySelector("textarea[name=sceneNotes]");
    if (sceneNotesEl) {
      const currentSceneId = canvas?.scene?.id ?? "";
      if (this.#pendingSceneNotes?.sceneId && this.#pendingSceneNotes.sceneId !== currentSceneId) {
        this.#flushSceneNotes();
      }
      sceneNotesEl.dataset.sceneId = currentSceneId;
    }
    on(sceneNotesEl, "input", () => {
      const sid = sceneNotesEl.dataset.sceneId || canvas?.scene?.id || "";
      if (!sid) return;
      this.#pendingSceneNotes = { sceneId: sid, value: sceneNotesEl.value };
      clearTimeout(this.#sceneNotesTimer);
      this.#sceneNotesTimer = setTimeout(() => this.#flushSceneNotes(), 600);
    });
    on(sceneNotesEl, "change", () => {
      const sid = sceneNotesEl.dataset.sceneId || canvas?.scene?.id || "";
      if (sid) this.#pendingSceneNotes = { sceneId: sid, value: sceneNotesEl.value };
      this.#flushSceneNotes();
    });
    const skillSel = root.querySelector("select[name=skill]");
    if (skillSel && !skillSel.querySelector('optgroup[data-gs-stats]')) {
      const grp = document.createElement("optgroup");
      grp.label = "Характеристики";
      grp.dataset.gsStats = "1";
      for (const [k, def] of Object.entries(STATS)) {
        if (k === "luck") continue;
        const opt = document.createElement("option");
        opt.value = `stat:${k}`;
        opt.textContent = `${def.label} (${def.abbr})`;
        grp.append(opt);
      }
      skillSel.append(grp);
      if (this.check.skill) skillSel.value = this.check.skill;
    }
    const checkBox = root.querySelector(".gs-check");
    if (checkBox && !checkBox.dataset.vdCheckEnhanced) {
      checkBox.dataset.vdCheckEnhanced = "1";
      const row = checkBox.querySelector(".gs-check-row");
      const dcEl = row?.querySelector("input[name=dc]");
      if (row && dcEl && !row.querySelector("input[name=checkMod]")) {
        const modInput = document.createElement("input");
        modInput.type = "number";
        modInput.name = "checkMod";
        modInput.step = "1";
        modInput.placeholder = "±СЛ";
        modInput.value = this.check.mod ?? "";
        modInput.setAttribute("aria-label", "Поправка к Сложности");
        modInput.dataset.tooltip = "Поправка к Сложности (+N усложняет проверку; клик по модификатору в Справочнике подставляет сюда)";
        dcEl.after(modInput);
      }
      if (row && !checkBox.querySelector("[data-action=promptGroupCheck]")) {
        const acts = document.createElement("div");
        acts.className = "gs-check-acts";
        acts.innerHTML = `<button type="button" class="rs-btn gs-prompt-btn" data-action="promptGroupCheck" data-tooltip="Отправить в общий чат интерактивную карточку — игроки сами кликнут и бросят навык или характеристику с Удачей и бонусами"><i class="fa-solid fa-bullhorn" aria-hidden="true"></i> Запросить у партии</button>`;
        row.after(acts);
      }
    }
    on(skillSel, "change", e => { this.check.skill = e.target.value; });
    on(root.querySelector("input[name=dc]"), "input", e => { this.check.dc = e.target.value; });
    on(root.querySelector("input[name=checkMod]"), "input", e => {
      this.check.mod = e.target.value;
      if (!e.target.value) this.check.modLabel = "";
    });
    for (const box of root.querySelectorAll("input[data-pick]")) on(box, "change", () => {
      if (box.checked) this.picked.add(box.dataset.pick); else this.picked.delete(box.dataset.pick);
    });
    // Поиск по генераторам: кэшируем DOM и строки один раз на рендер и мутируем только изменившееся
    const find = root.querySelector("input[name=genFind]");
    // Аудит R3 (PERF-6): индекс генераторов строим только для нового поля поиска, не на каждый частичный рендер
    if (find && !find.dataset.vdinput) {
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

  async close(options = {}) {
    if (this.#notesTimer) {
      clearTimeout(this.#notesTimer);
      this.#notesTimer = null;
      const notes = this.element?.querySelector("textarea[name=gmNotes]");
      if (notes) setWorldSetting("gmNotes", notes.value).catch(err => console.warn("vedmak | gmNotes", err));
    }
    this.#flushSceneNotes();
    return super.close(options);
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

  /** Тайная проверка: отмеченные герои бросают навык или характеристику без окна и карточек, ведущему — одна сводная карточка. */
  static async #onGroupCheck() {
    const root = this.element;
    const skill = root.querySelector("select[name=skill]")?.value || this.check.skill;
    const dcRaw = root.querySelector("input[name=dc]")?.value ?? "";
    const modRaw = root.querySelector("input[name=checkMod]")?.value ?? "";
    const dc = dcRaw === "" ? null : Number(dcRaw);
    const mod = modRaw === "" ? 0 : (Number(modRaw) || 0);
    Object.assign(this.check, { skill, dc: dcRaw, mod: modRaw });
    const heroes = partyActors().filter(a => this.picked.has(a.id));
    if (!heroes.length) return refuse("Отметьте героев для проверки.");
    await once(this, "groupCheck", () => groupCheck(heroes, skill, dc, { mod, modLabel: this.check.modLabel }));
  }

  /** Интерактивный запрос проверки в общий чат с живым обновлением результатов отряда. */
  static async #onPromptGroupCheck() {
    if (!game.user.isGM) return;
    const root = this.element;
    const checkKey = root.querySelector("select[name=skill]")?.value || this.check.skill;
    const dcRaw = root.querySelector("input[name=dc]")?.value ?? "";
    const modRaw = root.querySelector("input[name=checkMod]")?.value ?? "";
    const dc = dcRaw === "" ? null : Number(dcRaw);
    const mod = modRaw === "" ? 0 : (Number(modRaw) || 0);
    Object.assign(this.check, { skill: checkKey, dc: dcRaw, mod: modRaw });
    const heroes = partyActors().filter(a => this.picked.has(a.id));
    await postLiveCheckPrompt({
      checkKey,
      dc,
      mod,
      modLabel: this.check.modLabel || "",
      heroes: heroes.length ? heroes : partyActors()
    });
  }

  /** Подставить ситуационный модификатор из Справочника в поле правки групповой проверки. */
  static #onApplyRefMod(event, target) {
    const val = event?.shiftKey ? "" : String(Number(target.dataset.mod) || 0);
    const label = event?.shiftKey ? "" : String(target.dataset.label || "");
    this.check.mod = val;
    this.check.modLabel = label;
    const input = this.element?.querySelector("input[name=checkMod]");
    if (input) {
      input.value = val;
      input.classList.remove("gs-flash");
      void input.offsetWidth;
      input.classList.add("gs-flash");
    }
  }

  /** Подставить базовую Сложность из Справочника в поле СЛ групповой проверки. */
  static #onApplyRefDc(event, target) {
    const val = event?.shiftKey ? "" : String(Number(target.dataset.dc) || "");
    this.check.dc = val;
    const input = this.element?.querySelector("input[name=dc]");
    if (input) {
      input.value = val;
      input.classList.remove("gs-flash");
      void input.offsetWidth;
      input.classList.add("gs-flash");
    }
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
      battle: () => v.army?.battle?.(),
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
      calendar: () => v.calendar.open(),
      npcForge: () => v.npcForge?.open?.(),
      downtime: () => v.downtime?.open?.(),
      chaseStealth: () => v.chaseStealth?.open?.(),
      travel: () => v.travel?.open?.(),
      enrichers: () => v.enrichers?.cheatsheet?.(),
      bestiary: () => v.bestiary?.open?.(),
      clocks: () => v.clocks?.open?.(),
      soundboard: () => v.soundboard?.open?.(),
      atmosphere: () => v.atmosphere?.open?.(),
      handouts: () => v.handouts?.open?.(),
      campaignHub: () => v.campaignHub?.open?.(),
      gmGenerators: () => v.gmGenerators?.open?.(),
      quickNpc: () => v.quick?.improvNpc?.(),
      shareLoot: () => v.quick?.shareLoot?.(),
      quickCheck: () => v.quick?.promptCheck?.(),
      continentMap: () => game.vedmakMap?.open?.(),
      swarmAttack: () => v.combatTools?.swarmAttack?.(),
      batchTokens: () => v.combatTools?.batchTokens?.(),
      endSession: () => v.campaignHub?.openEndSession?.()
    })[target.dataset.app]?.();
  }

  static #onSetTableMode(_ev, target) {
    const mode = target.dataset.mode;
    if (!["combat", "travel", "city", "prep", "all"].includes(mode)) return;
    this.tableMode = mode;
    this.render({ parts: ["head"] });
  }

  static #onOpenPalette() {
    game.vedmak?.palette?.open?.();
  }

  static #onOpenBrowser() { openCompendiumBrowser(); }

  static #onOpenEncounter() {
    if (!game.user.isGM) return refuse("Конструктор столкновений — только для ведущего.");
    return openEncounterBuilder();
  }

  static #onOpenSceneStudio() {
    if (!game.user.isGM) return refuse("Мастерская сцен — только для ведущего.");
    return game.vedmak?.sceneStudio?.open?.();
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
    const heroRowsHtml = targets.map(a => `
      <div class="gs-rw-hero" data-hero-id="${esc(a.id)}">
        <img src="${esc(a.img)}" alt="" width="24" height="24">
        <span class="gs-rw-hname">${esc(a.name)}</span>
        <label class="gs-rw-hip"><span>+ОУ</span><input type="number" name="heroIp_${esc(a.id)}" data-hero-ip="${esc(a.id)}" value="0" min="0" step="1" aria-label="ОУ для ${esc(a.name)}"></label>
      </div>`).join("");
    const content = `<div class="vedmak-roll-dialog gs-reward-dlg">
      <header class="dlg-head">
        <div class="dlg-ident">
          <span class="dlg-title">Награда отряду</span>
          <span class="dlg-sub">Получат (${targets.length}): ${names}</span>
        </div>
      </header>
      <div class="dlg-body">
        <div class="gs-rw-grid">
          <label class="gs-rw-field"><span class="cap">ОУ всем (база)</span><input type="number" name="ip" value="0" min="0" step="1"></label>
          <label class="gs-rw-field"><span class="cap">Монеты</span><input type="number" name="coins" value="0" min="0" step="1"></label>
          <label class="gs-rw-field"><span class="cap">Валюта</span><select name="currency">${curOpts}</select></label>
        </div>
        <div class="gs-rw-heroes">
          <span class="cap">Индивидуальные ОУ по героям</span>
          <div class="gs-rw-hlist">${heroRowsHtml}</div>
        </div>
        <label class="plate"><input type="checkbox" name="split" checked><span class="plate-text">Разделить монеты поровну между выбранными</span><b class="plate-value">÷ ${targets.length}</b></label>
        <label class="gs-rw-field"><span class="cap">За что (необязательно)</span><input type="text" name="reason" placeholder="Например: Заказ на грифона или итог сессии"></label>
      </div>
    </div>`;

    const cfg = await DialogV2.wait({
      window: { title: "Награда отряду", icon: "fa-solid fa-coins" },
      classes: ["vedmak", "vedmak-dialog", "check-dialog"],
      position: { width: 490 },
      content,
      render: (_ev, dialog) => {
        const root = dialog.element;
        const baseIpEl = root?.querySelector('input[name="ip"]');
        const perInputs = [...(root?.querySelectorAll("input[data-hero-ip]") ?? [])];
        for (const el of perInputs) {
          el.addEventListener("input", () => { el.dataset.custom = "1"; });
        }
        baseIpEl?.addEventListener("input", () => {
          const val = baseIpEl.value;
          for (const el of perInputs) {
            if (!el.dataset.custom) el.value = val;
          }
        });
      },
      buttons: [
        {
          action: "grant",
          label: "Выдать",
          default: true,
          callback: (event, btn) => {
            const form = btn.form;
            const f = form.elements;
            const ipByActor = {};
            let anyIp = false;
            for (const el of form.querySelectorAll("input[data-hero-ip]")) {
              const v = Math.max(0, Math.floor(Number(el.value) || 0));
              ipByActor[el.dataset.heroIp] = v;
              if (v > 0) anyIp = true;
            }
            return {
              ip: Math.max(0, Math.floor(Number(f.ip?.value) || 0)),
              ipByActor,
              anyIp,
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
    if (!cfg || cfg === "cancel" || (!cfg.ip && !cfg.anyIp && !cfg.coins)) return null;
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
        const grid = app.element?.querySelector(".gs-status-grid");
        if (!grid || grid.dataset.vdStatusBound) return;
        grid.dataset.vdStatusBound = "1";
        grid.addEventListener("click", async e => {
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
        if (!app.element || app.element.dataset.vdHexBound) return;
        app.element.dataset.vdHexBound = "1";
        app.element.addEventListener("click", async e => {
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

  static async #onBulkPartyVital() {
    if (!game.user.isGM) return refuse("Только для ведущего.");
    const party = partyActors();
    const picked = party.filter(a => this.picked.has(a.id));
    const targets = picked.length ? picked : party;
    if (!targets.length) return refuse("Нет героев в отряде.");
    const stOpts = STATUS_EFFECTS.filter(s => s.id && s.name).map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("");
    const res = await DialogV2.wait({
      window: { title: `Массовая правка героев (${targets.length})`, icon: "fa-solid fa-heart-pulse" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 440 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint" style="margin:0 0 8px"><b>Кому:</b> ${targets.map(a => esc(a.name)).join(", ")}</p>
        <div class="form-group"><label>ПЗ (±число)</label><input type="number" name="hp" value="0" step="1"></div>
        <div class="form-group"><label>Вын (±число)</label><input type="number" name="sta" value="0" step="1"></div>
        <div class="form-group"><label>Удача (±число)</label><input type="number" name="luck" value="0" step="1"></div>
        <div class="form-group"><label>Состояние</label><select name="status"><option value="">— не менять —</option>${stOpts}</select></div>
        <div class="form-group"><label>Действие со статусом</label><select name="stMode"><option value="add">Наложить</option><option value="remove">Снять</option></select></div>
      </div>`,
      buttons: [
        {
          action: "ok", label: "Применить", default: true,
          callback: (_e, btn) => {
            const f = btn.form.elements;
            return {
              hp: Math.trunc(Number(f.hp?.value) || 0),
              sta: Math.trunc(Number(f.sta?.value) || 0),
              luck: Math.trunc(Number(f.luck?.value) || 0),
              status: String(f.status?.value || ""),
              stMode: String(f.stMode?.value || "add")
            };
          }
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!res || res === "cancel") return;
    for (const a of targets) {
      const upd = {};
      if (res.hp) upd["system.hp.value"] = Math.min(a.system.hp.max, a.system.hp.value + res.hp);
      if (res.sta) upd["system.sta.value"] = Math.max(0, Math.min(a.system.sta.max, a.system.sta.value + res.sta));
      if (res.luck && a.system.luck) upd["system.luck.value"] = Math.max(0, Math.min(a.system.luck.max ?? 99, a.system.luck.value + res.luck));
      if (Object.keys(upd).length) await a.update(upd);
      if (res.status) await a.toggleStatusEffect(res.status, { active: res.stMode === "add" });
    }
    this.render({ parts: ["party"] });
    ui.notifications.info(`Обновлено героев: ${targets.length}.`);
  }

  static async #onSecretGmRoll() {
    if (!game.user.isGM) return;
    const picked = await DialogV2.wait({
      window: { title: "Тайный бросок за ширмой", icon: "fa-solid fa-dice-d20" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 380 },
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group"><label>Формула костей</label><input type="text" name="formula" value="1d10" autofocus></div>
        <div class="form-group"><label>Подпись (только ГМ)</label><input type="text" name="label" placeholder="Например: Случайная встреча / Проверка удачи"></div>
      </div>`,
      buttons: [
        { action: "d10", label: "1d10", callback: () => ({ formula: "1d10", label: "За ширмой (1d10)" }) },
        { action: "d100", label: "1d100", callback: () => ({ formula: "1d100", label: "За ширмой (1d100)" }) },
        {
          action: "roll", label: "Бросить", default: true,
          callback: (_e, btn) => ({
            formula: String(btn.form.elements.formula?.value ?? "1d10").trim() || "1d10",
            label: String(btn.form.elements.label?.value ?? "").trim() || "Тайный бросок ГМ"
          })
        }
      ],
      rejectClose: false
    });
    if (!picked || typeof picked !== "object") return;
    const roll = await new Roll(picked.formula).evaluate();
    await ChatMessage.create({
      speaker: { alias: "Ширма ведущего" },
      whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
      rolls: [roll],
      content: `<div class="vedmak-card turn"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-eye-slash"></i></span><div class="card-ident"><span class="card-name">${esc(picked.label)}</span><span class="card-sub">${esc(picked.formula)} · только ведущий</span></div><div class="card-value">${ringHtml()}<b>${roll.total}</b><span class="cap">итог</span></div></header></div>`
    });
  }

  static #onSetNotesTab(_ev, target) {
    const tab = target.dataset.tab;
    if (!["scene", "pins", "world"].includes(tab) || this.notesTab === tab) return;
    this.notesTab = tab;
    this.render({ parts: ["ref"] });
  }

  static #onToggleSceneNotesPreview() {
    this.sceneNotesPreview = !this.sceneNotesPreview;
    this.render({ parts: ["ref"] });
  }

  static async #onPinQuick() {
    if (!game.user.isGM) return;
    const list = foundry.utils.deepClone(game.settings.get(SYS, "gmScreenPins")?.list ?? []);
    const tok = canvas?.tokens?.controlled?.[0];
    let doc = tok?.actor ?? null;
    if (!doc) {
      const options = [
        ...(canvas?.scene ? [{ uuid: canvas.scene.uuid, name: `Сцена: ${canvas.scene.name}`, img: canvas.scene.thumb || "icons/environment/wilderness/terrain-forest-gray.webp", type: "Scene" }] : []),
        ...game.actors.contents.slice(0, 40).map(a => ({ uuid: a.uuid, name: a.name, img: a.img, type: "Actor" })),
        ...game.journal.contents.slice(0, 30).map(j => ({ uuid: j.uuid, name: `Журнал: ${j.name}`, img: "icons/svg/book.svg", type: "JournalEntry" }))
      ];
      if (!options.length) return ui.notifications.warn("Нет документов для закрепления.");
      const pickedUuid = await DialogV2.prompt({
        window: { title: "Закрепить на Экране ГМ", icon: "fa-solid fa-thumbtack" },
        classes: ["vedmak", "vedmak-dialog"],
        content: `<div class="form-group"><label>Документ</label><select name="uuid">${options.map(o => `<option value="${esc(o.uuid)}">${esc(o.name)}</option>`).join("")}</select></div>`,
        ok: { label: "Закрепить", callback: (_e, btn) => btn.form.elements.uuid?.value },
        rejectClose: false
      });
      if (!pickedUuid) return;
      doc = await fromUuid(pickedUuid);
    }
    if (!doc) return;
    if (!list.some(p => p.uuid === doc.uuid)) {
      list.unshift({ uuid: doc.uuid, name: doc.name, img: doc.img || doc.thumb || "icons/svg/book.svg", type: doc.documentName });
      await setWorldSetting("gmScreenPins", { list: list.slice(0, 30) });
      ui.notifications.info(`Закреплено: «${doc.name}».`);
    }
    this.render({ parts: ["ref"] });
  }

  static async #onOpenPin(_ev, target) {
    const doc = await fromUuid(target.dataset.uuid).catch(() => null);
    if (!doc) return ui.notifications.warn("Закреплённый документ удалён.");
    if (doc.documentName === "Scene") return doc.view();
    doc.sheet?.render(true);
  }

  static async #onRemovePin(_ev, target) {
    const uuid = target.dataset.uuid;
    const list = (game.settings.get(SYS, "gmScreenPins")?.list ?? []).filter(p => p.uuid !== uuid);
    await setWorldSetting("gmScreenPins", { list });
    this.render({ parts: ["ref"] });
  }

  static async #onToggleGenFav(_ev, target) {
    const uuid = target.dataset.uuid;
    if (!uuid) return;
    const favs = new Set(game.settings.get(SYS, "gmGenFavorites") ?? []);
    if (favs.has(uuid)) favs.delete(uuid);
    else favs.add(uuid);
    await game.settings.set(SYS, "gmGenFavorites", [...favs]);
    this.render({ parts: ["gen"] });
  }
}

/**
 * Выдать ОУ и/или монеты группе героев (ведущий) и отправить сводную карточку в чат.
 */
export async function grantPartyReward(heroes, { ip = 0, ipByActor = null, coins = 0, currency = null, split = true, reason = "", toChat = true } = {}) {
  if (!game.user?.isGM) return refuse("Выдавать ОУ и награды может только ведущий.");
  const targets = (Array.isArray(heroes) ? heroes : []).filter(a => a?.type === "character");
  if (!targets.length) return null;
  const ipDefault = Math.max(0, Math.floor(Number(ip) || 0));
  const ipFor = a => {
    if (ipByActor && Object.hasOwn(ipByActor, a.id)) return Math.max(0, Math.floor(Number(ipByActor[a.id]) || 0));
    return ipDefault;
  };
  const totalIp = targets.reduce((sum, a) => sum + ipFor(a), 0);
  const totalCoins = Math.max(0, Math.floor(Number(coins) || 0));
  if (!totalIp && !totalCoins) return null;

  const allCur = currencies();
  const cur = allCur.find(c => c.key === currency) ?? worldCurrency();
  const baseCoins = split ? Math.floor(totalCoins / targets.length) : totalCoins;
  let remainder = split ? (totalCoins - baseCoins * targets.length) : 0;

  const rows = [];
  for (const a of targets) {
    const share = baseCoins + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;
    const heroIp = ipFor(a);
    const patch = {};
    if (heroIp > 0) {
      patch["system.improvementPoints.value"] = (a.system.improvementPoints?.value ?? 0) + heroIp;
      patch["system.improvementPoints.total"] = (a.system.improvementPoints?.total ?? 0) + heroIp;
    }
    if (share > 0) {
      patch[`system.money.${cur.key}`] = (a.system.money?.[cur.key] ?? 0) + share;
    }
    if (Object.keys(patch).length) await a.update(patch);
    rows.push({ name: a.name, ip: heroIp, coins: share, abbr: cur.abbr });
  }

  if (toChat) {
    const uniqueIps = [...new Set(rows.map(r => r.ip))];
    const uniformIp = uniqueIps.length === 1 ? uniqueIps[0] : null;
    const parts = [];
    if (totalIp > 0) {
      parts.push(uniformIp !== null ? `+${uniformIp} ОУ каждому` : `ОУ индивидуально (всего ${totalIp})`);
    }
    if (totalCoins > 0) {
      parts.push(split
        ? `${totalCoins.toLocaleString("ru-RU")} ${cur.abbr} поровну (~${baseCoins} ${cur.abbr})`
        : `+${totalCoins.toLocaleString("ru-RU")} ${cur.abbr} каждому`);
    }
    const listHtml = rows.map(r => {
      const gains = [r.ip ? `+${r.ip} ОУ` : "", r.coins ? `+${r.coins.toLocaleString("ru-RU")} ${esc(r.abbr)}` : ""].filter(Boolean).join(" · ");
      return `<li><b>${esc(r.name)}</b><span>${gains || "—"}</span></li>`;
    }).join("");
    const badgeVal = totalIp
      ? (uniformIp !== null ? `+${uniformIp}` : `${totalIp}`)
      : totalCoins.toLocaleString("ru-RU");
    const badgeCap = totalIp ? (uniformIp !== null ? "ОУ" : "ОУ всего") : esc(cur.abbr);
    await ChatMessage.create({
      speaker: { alias: "Экран ведущего" },
      content: `<div class="vedmak-card turn gs-reward-card"><header class="card-head">`
        + `<span class="card-glyph"><i class="fa-solid fa-coins"></i></span>`
        + `<div class="card-ident"><span class="card-name">Награда отряду</span>`
        + `<span class="card-sub">${esc(reason || parts.join(" · "))}</span></div>`
        + `<div class="card-value is-pill"><b>${badgeVal}</b><span class="cap">${badgeCap}</span></div></header>`
        + `<div class="card-body"><ul class="vd-rw-chat">${listHtml}</ul></div></div>`,
      flags: { [SYS]: { reward: { ip: uniformIp ?? ipDefault, totalIp, coins: totalCoins, currency: cur.key, split } } }
    });
  }
  return rows;
}

/**
 * Подобрать случайное столкновение из бестиария по текущему биому отряда (`vedmak-map` / территория),
 * времени суток и погоде, и (при `openBuilder = true`) сразу открыть его в Конструкторе столкновений.
 */
export async function rollBiomeEncounter({ biomeKey = null, openBuilder = true } = {}) {
  if (!game.user?.isGM) return refuse("Случайные встречи — только для ведущего.");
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

/** Подпись проверки по ключу навыка или характеристики (`stat:will`). */
function checkLabelFor(key) {
  if (String(key).startsWith("stat:")) {
    const sk = String(key).slice(5);
    return STATS[sk]?.label ?? sk;
  }
  return SKILLS[key]?.label ?? key;
}

/**
 * Обработчик интерактивной кнопки чата `gmPromptCheck` — открывает диалог броска навыка или характеристики
 * для персонажа игрока (с Удачей и модификаторами).
 */
export async function handleGmPromptCheck(_message, button) {
  const checkKey = button?.dataset?.checkKey || "";
  if (!checkKey) return null;
  const dcRaw = button?.dataset?.dc ?? "";
  const dc = dcRaw !== "" && Number.isFinite(Number(dcRaw)) ? Number(dcRaw) : null;
  const mod = Number(button?.dataset?.mod) || 0;
  const modLabel = button?.dataset?.modLabel || "Поправка ведущего";

  // Подбираем персонажа игрока: выделенный свой токен → назначенный персонаж → выбор из своих героев
  let actor = canvas?.tokens?.controlled?.find(t => t.actor?.isOwner && t.actor.type === "character")?.actor
    ?? (game.user.character?.type === "character" && game.user.character.isOwner ? game.user.character : null);
  if (!actor) {
    const owned = (game.user.isGM ? partyActors() : game.actors.filter(a => a.type === "character" && a.isOwner));
    if (owned.length === 1) {
      actor = owned[0];
    } else if (owned.length > 1) {
      const id = await DialogV2.prompt({
        window: { title: `Бросок: ${checkLabelFor(checkKey)}`, icon: "fa-solid fa-dice-d10" },
        classes: ["vedmak", "vedmak-dialog"],
        content: `<div class="form-group"><label>Кто проходит проверку</label><select name="actorId">${owned.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")}</select></div>`,
        ok: { label: "Бросить", callback: (_e, b) => b.form.elements.actorId.value },
        rejectClose: false
      });
      if (!id) return null;
      actor = game.actors.get(id);
    }
  }
  if (!actor) return refuse("Назначьте себе персонажа или выделите его токен на сцене.");

  const extraParts = mod ? [{ label: modLabel, value: mod }] : [];
  const opts = { dc, extraParts, subtitle: "Запрос ведущего" };
  const res = checkKey.startsWith("stat:")
    ? await actor.rollStat(checkKey.slice(5), opts)
    : await actor.rollSkill(checkKey, opts);
  if (res && _message?.id) {
    asGM("recordPromptCheck", {
      messageId: _message.id,
      actorId: actor.id,
      actorName: actor.name,
      total: res.total,
      success: res.success ?? null
    }).catch(() => {});
  }
  return res;
}

registerChatAction("gmPromptCheck", handleGmPromptCheck);

/**
 * Тайная групповая проверка навыка или характеристики: броски героев без окна и карточек;
 * одна карточка ведущему — от лучшего к худшему, с Сложностью — успех или провал и на сколько.
 * @returns {Promise<object[]>} строки карточки
 */
export async function groupCheck(heroes, skill, dc = null, { mod = 0, modLabel = "" } = {}) {
  if (!game.user?.isGM) return refuse("Тайная проверка — только для ведущего.");
  const isStat = String(skill).startsWith("stat:");
  const key = isStat ? String(skill).slice(5) : skill;
  const effDc = dc !== null && Number.isFinite(Number(dc)) ? Math.max(1, Number(dc) + (Number(mod) || 0)) : null;
  const extraParts = (effDc === null && Number(mod))
    ? [{ label: modLabel || "Поправка ведущего", value: -(Number(mod) || 0) }]
    : [];
  const rows = [];
  for (const a of heroes) {
    const r = isStat
      ? await a.rollStat(key, { skipDialog: true, toChat: false, dc: effDc, extraParts })
      : await a.rollSkill(key, { skipDialog: true, toChat: false, dc: effDc, extraParts });
    if (!r) continue;
    const margin = r.margin === null || r.margin === undefined ? "" : `${r.margin > 0 ? "+" : ""}${r.margin}`;
    rows.push({ name: a.name, img: a.img, total: r.total, success: r.success,
      state: r.success === true ? "up" : r.success === false ? "down" : "",
      note: [r.crit ? "крит" : r.fumble ? "провал" : "", margin].filter(Boolean).join(" ") });
  }
  rows.sort((x, y) => y.total - x.total);
  const content = await renderTemplate("systems/vedmak/templates/chat/gm-check.hbs",
    { skill: checkLabelFor(skill), dc: effDc, rows, passed: rows.filter(r => r.success).length });
  await ChatMessage.create({ content, whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    speaker: { alias: "Экран ведущего" }, flags: { [SYS]: { gmCheck: { skill, dc: effDc, mod } } } });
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
    // Аудит R3 (SEC-5): описание строки таблицы — чищеным HTML
    const desc = typeof foundry.utils.cleanHTML === "function" ? foundry.utils.cleanHTML(String(l.description)) : esc(l.description);
    return same ? `<li>${desc}</li>` : `<li><b>${esc(name)}</b> — ${desc}</li>`;
  };
  return `<ul class="gmt-lines">${lines.map(li).join("")}</ul>`;
}

/** Бросить таблицу по uuid и показать итог ведущему. */
export async function rollToGm(uuid) {
  if (!game.user?.isGM) return refuse("Броски генераторов — только для ведущего.");
  const table = await fromUuid(uuid);
  if (!table) return refuse("Таблица не найдена.");
  const result = await drawDeep(table);
  const lines = linesHtml(result.lines);
  const content = await renderTemplate("systems/vedmak/templates/chat/gm-table.hbs", { ...result, lines });
  await ChatMessage.create({
    content,
    whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    speaker: { alias: "Экран ведущего" },
    flags: { [SYS]: { gmTable: { name: result.name, total: result.total, lines } } }
  });
  return result;
}

registerChatAction("gmRevealTable", async message => {
  if (!game.user?.isGM) return;
  const t = message.flags?.[SYS]?.gmTable;
  if (!t) return;
  await ChatMessage.create({
    speaker: { alias: "Ведущий" },
    content: `<div class="vedmak-card gm-table"><header class="card-head"><div class="card-ident"><span class="card-name">${esc(t.name)}</span><span class="card-sub">показано ведущим</span></div></header><div class="card-body">${t.lines}</div></div>`
  });
});

registerChatAction("gmCopyToSceneNotes", async message => {
  if (!game.user?.isGM || !canvas?.scene) return ui.notifications.warn("Нет активной сцены.");
  const t = message.flags?.[SYS]?.gmTable;
  if (!t) return;
  const plain = String(t.lines ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const prev = String(canvas.scene.getFlag(SYS, "sceneNotes") ?? "").trim();
  const next = prev ? `${prev}\n• ${t.name}: ${plain}` : `• ${t.name}: ${plain}`;
  await canvas.scene.setFlag(SYS, "sceneNotes", next);
  ui.notifications.info(`Результат «${t.name}» добавлен в заметки сцены «${canvas.scene.name}».`);
  foundry.applications.instances.get("vedmak-gm-screen")?.render({ parts: ["ref"] });
});
