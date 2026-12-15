// Лист персонажа.

import { VedmakActorSheet } from "./actor-sheet-base.mjs";
import { STATS, STAT_GROUPS } from "../config/stats.mjs";
import { professionContext, enrichProfessionContext, swapBranch } from "./profession-context.mjs";
import {
  skillOffer, statOffer, definingOffer, abilityOffer, improveSkill, improveStat, improveDefining, improveAbility,
  improveProfessionPlan, powerOffer, improvePower,
  setAbilityValue, grantImprovementPoints, learnSpellDialog, getIpLog, undoLastIpSpend
} from "../character/advancement.mjs";
import { applyRaceExtras, removeRaceExtras } from "../character/race.mjs";
import { racePowersContext, setPowerValue, powerStep } from "../character/race-powers.mjs";
import { hpEnabled } from "../config/hunters-path-core.mjs";
import { signed, normName, once, refuse } from "../util.mjs";
import { isContainer } from "../config/containers.mjs";
import { postCard } from "../core/cards.mjs";
import { applySignPick, enrichCombatAmmoAndMount } from "./base/gear-magic-context.mjs";
import { dragonFormContext, bearFormState, MARDREM } from "../character/forms-state.mjs";
import { activeHexesOf } from "../magic/cast.mjs";
import { ensureRareCss } from "../apps/lazy-ui.mjs";
import {
  prepareSocialContext, prepareBioContext, onEditSocialStatus,
  onAddictionAdd, onAddictionDelete, onAddictionRoll, onAddictionDay, onAddictionDose
} from "./character/bio-context.mjs";
import {
  prepareLifepathContext, saveLifepath,
  onLifepathEdit, onLifepathReroll, onLifepathRerollAll, onLifepathStep,
  onLifepathSection, onLifepathRest, onLifepathRoll, onLifepathChoose,
  onLifepathNote, onLifepathClear, onOpenInvestigation, onOpenWizard
} from "./character/lifepath-helpers.mjs";
import { applyCraftSearch } from "./character/craft-context.mjs";
import {
  prepareReputationPanelContext, onAdjustWantedHeat, onSetWantedHeat, onOpenActorWanted,
  onAdjustFactionStanding, onSetFactionStanding, onOpenActorFactions, onEditWantedRegions, onAddRepFaction
} from "./character/reputation-context.mjs";

export class CharacterSheet extends VedmakActorSheet {

  /** Масштаб листа персонажа — настройка клиента «Масштаб листа персонажа» (PLAN 4.214). */
  get sheetScale() {
    try { return Number(game.settings.get("vedmak", "characterSheetScale")) || 1; } catch { return 1; }
  }

  static DEFAULT_OPTIONS = {
    classes: ["character"],
    position: { width: 1040, height: 860 },
    actions: {
      rollDefining: CharacterSheet.#onRollDefining,
      rollAbility: CharacterSheet.#onRollAbility,
      rollPower: CharacterSheet.#onRollPower,
      unlockPower: CharacterSheet.#onUnlockPower,
      setBeast: CharacterSheet.#onSetBeast,
      swapBranch: CharacterSheet.#onSwapBranch,
      tfTransform: CharacterSheet.#onTfTransform,
      tfExtend: CharacterSheet.#onTfExtend,
      tfEnd: CharacterSheet.#onTfEnd,
      tfRegain: CharacterSheet.#onTfRegain,
      tfReset: CharacterSheet.#onTfReset,
      toggleAdvance: CharacterSheet.#onToggleAdvance,
      improveSkill: CharacterSheet.#onImproveSkill,
      improveStat: CharacterSheet.#onImproveStat,
      improveDefining: CharacterSheet.#onImproveDefining,
      improveAbility: CharacterSheet.#onImproveAbility,
      selectProfNode: CharacterSheet.#onSelectProfNode,
      profPlanStep: CharacterSheet.#onProfPlanStep,
      profPlanClose: CharacterSheet.#onProfPlanClose,
      commitProfPlan: CharacterSheet.#onCommitProfPlan,
      improvePower: CharacterSheet.#onImprovePower,
      grantIp: CharacterSheet.#onGrantIp,
      undoIpSpend: CharacterSheet.#onUndoIpSpend,
      editSocialStatus: onEditSocialStatus,
      restoreLuck: CharacterSheet.#onRestoreLuck,
      setLuck: CharacterSheet.#onSetLuck,
      mountStatus: CharacterSheet.#onMountStatus,
      rollReputation: CharacterSheet.#onRollReputation,
      addictionAdd: onAddictionAdd,
      addictionDelete: onAddictionDelete,
      addictionRoll: onAddictionRoll,
      addictionDay: onAddictionDay,
      addictionDose: onAddictionDose,
      openWizard: onOpenWizard,
      lifepathEdit: onLifepathEdit,
      lifepathReroll: onLifepathReroll,
      lifepathRerollAll: onLifepathRerollAll,
      lifepathRoll: onLifepathRoll,
      lifepathChoose: onLifepathChoose,
      lifepathNote: onLifepathNote,
      investigation: onOpenInvestigation,
      contractBoard: () => game.vedmak?.contracts?.open?.(),
      dragonTransform: async function () { return (await import("../character/dragon-form.mjs")).transformDragon(this.actor); },
      bearTransform: async function () { return (await import("../character/bear-form.mjs")).bearTransform(this.actor); },
      bearRevert: async function () { return (await import("../character/bear-form.mjs")).bearRevert(this.actor); },
      dragonRevert: async function () { return (await import("../character/dragon-form.mjs")).revertDragon(this.actor); },
      lifepathStep: onLifepathStep,
      lifepathSection: onLifepathSection,
      lifepathRest: onLifepathRest,
      lifepathClear: onLifepathClear,
      adjustWantedHeat: onAdjustWantedHeat,
      setWantedHeat: onSetWantedHeat,
      openActorWanted: onOpenActorWanted,
      adjustFactionStanding: onAdjustFactionStanding,
      setFactionStanding: onSetFactionStanding,
      openActorFactions: onOpenActorFactions,
      editWantedRegions: onEditWantedRegions,
      addRepFaction: onAddRepFaction,
      openLinkedEstate: CharacterSheet.#onOpenLinkedEstate,
      equipTrophy: CharacterSheet.#onEquipTrophy,
      unequipTrophy: CharacterSheet.#onUnequipTrophy,
      preserveTrophy: CharacterSheet.#onPreserveTrophy,
      openPlayerTrade: CharacterSheet.#onOpenPlayerTrade
    }
  };

  static PARTS = {
    rail:   { template: "systems/vedmak/templates/actor/character-rail.hbs", scrollable: [""] },
    tabs:   { template: "templates/generic/tab-navigation.hbs" },
    stats:  { template: "systems/vedmak/templates/actor/tab-stats.hbs", scrollable: [""] },
    combat: { template: "systems/vedmak/templates/actor/tab-combat.hbs", scrollable: [""] },
    skills: { template: "systems/vedmak/templates/actor/tab-skills.hbs", scrollable: [""] },
    gear:   { template: "systems/vedmak/templates/actor/tab-gear.hbs", scrollable: [""] },
    craft:  { template: "systems/vedmak/templates/actor/tab-craft.hbs", scrollable: [""] },
    magic:  { template: "systems/vedmak/templates/actor/tab-magic.hbs", scrollable: [""] },
    bio:    { template: "systems/vedmak/templates/actor/tab-bio.hbs", scrollable: [""] },
    ties:   { template: "systems/vedmak/templates/actor/tab-ties.hbs" }
  };

  /**
   * Один ряд вкладок: второй полосы подвкладок больше нет. В левой колонке постоянно видно,
   * кто персонаж, сколько в нём жизни и четыре ходовых значения; характеристики и производные
   * живут на «Параметрах», состояния и эффекты — в «Бое», древо профессии — в «Навыках»,
   * особенности расы — в «Дневнике».
   */
  static TABS = {
    primary: {
      tabs: [
        { id: "stats",  label: "Параметры" },
        { id: "combat", label: "Бой" },
        { id: "skills", label: "Навыки" },
        { id: "gear",   label: "Снаряжение" },
        { id: "craft",  label: "Ремесло" },
        { id: "magic",  label: "Магия" },
        { id: "bio",    label: "Дневник" },
        { id: "ties",   label: "Связи" }
      ],
      initial: "stats"
    },
    // Подвкладки «Боя»: обычный бой, боевые приёмы (хоумрул) и словесная дуэль
    combat: {
      tabs: [
        { id: "fight",      label: "Бой" },
        { id: "techniques", label: "Приёмы" },
        { id: "social",     label: "Социальный бой" }
      ],
      initial: "fight"
    },
    // Подвкладки «Навыков»: переключатель внутри вкладки, а не вторая полоса поперёк листа
    skills: {
      tabs: [
        { id: "list",       label: "Навыки" },
        { id: "profession", label: "Профессия" },
        // Расовые навыки (высший вампир) — подвкладка видна, только если они есть у расы
        { id: "race",       label: "Раса" }
      ],
      initial: "list"
    },
    craft: {
      tabs: [
        { id: "alchemy",      label: "Алхимия" },
        { id: "recipes",      label: "Чертежи и формулы" },
        { id: "components",   label: "Компоненты" },
        { id: "enhancements", label: "Усиления" }
      ],
      initial: "alchemy"
    }
  };

  /** Режим развития: кнопки «+» со стоимостью в О.У (состояние окна). */
  advanceMode = false;

  /** Выбранный узел древа профессии для планировщика О.У ({ kind, branch, index, rank }). */
  profPlan = null;

  /** «Дневник»: жизненный путь в режиме правки (кости и списки у каждой строки). */
  lifepathEdit = false;

  /** «Параметры» → «Репутация и розыск»: выбранный регион и фракция (живёт в окне). */
  selectedWantedRegion = "";
  selectedFactionId = "";
  /** Живой DOM-поиск на вкладках Снаряжение / Магия / Ремесло (переживает перерисовку). */
  _tabSearch = { gear: "", magic: "", craft: "" };

  /* --------------------------- Подготовка контекста --------------------------- */

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    // Право «Ограниченный»: имя, портрет и внешность — то, что видно со стороны
    if (context.limited) {
      context.limitedText = this.actor.system.details.appearance;
      return context;
    }
    context.tabs = this._prepareTabs("primary");
    const actor = this.actor;
    const system = actor.system;

    // Тревожные метки под именем: их видно на любой вкладке, поэтому они в левой колонке
    context.states = [];
    if (system.derived.dying) {
      context.states.push({ kind: "dying", label: "При смерти",
        hint: "Все параметры ⅓, каждый ход — испытание против смерти" });
    } else if (system.derived.wounded) {
      context.states.push({ kind: "wounded", label: "Ниже порога ранения",
        hint: "Реа, Лвк, Инт и Воля вдвое" });
    }
    if (system.derived.overload) {
      context.states.push({
        kind: "overload", label: `Перегруз −${system.derived.overload}`,
        hint: `${system.derived.carried} кг при пределе ${system.derived.enc} кг`
      });
    }
    if (system.derived.scentOfBlood) {
      context.states.push({
        kind: "scent",
        label: "Запах крови (−2 Скр.)",
        hint: "Путь охотника: сырое мясо при себе — −2 к Скрытности и риск привлечь хищников. Отметьте мясо «В обозе», чтобы снять штраф."
      });
    }
    const hexes = activeHexesOf(actor);
    if (hexes.length) {
      context.states.push({
        kind: "hex",
        label: hexes.length === 1 ? `Порча: ${hexes[0].name}` : `Порчи: ${hexes.length}`,
        hint: hexes.map(h => h.removal ? `${h.name}: ${h.removal}` : h.name).join(" · ")
      });
    }

    const d = system.derived;
    // В левой колонке — только то, что спрашивают каждый ход; остальное на вкладке «Параметры»
    context.railDerived = [
      { label: "Энергия", value: d.vigor, hint: "Сколько Вын можно без вреда потратить на магию за раунд" },
      { label: "Уст", value: d.stun, hint: "Устойчивость. Испытание: d10 меньше значения, иначе дезориентация" },
      { label: "Порог", value: d.woundThreshold, hint: "Порог ранения: ниже него Реа, Лвк, Инт и Воля вдвое" },
      { label: "Бег", value: d.run, unit: "м", hint: "Скорость × 3 за ход" }
    ];

    // Удача в колонке — жетонами, теми же, что в окнах бросков
    context.luckDots = Array.from({ length: Math.max(0, system.luck?.max ?? 0) },
      (_, i) => ({ value: i + 1, on: i < (system.luck?.value ?? 0) }));

    context.race = system.race;
    context.profession = system.profession;
    context.advanceMode = this.advanceMode;

    // Социальный статус (виден в левой колонке и на вкладке «Бой»)
    prepareSocialContext(actor, context);
    return context;
  }

  /**
   * То, что нужно одной вкладке, считается только при её отрисовке: «Параметры», «Навыки»,
   * «Дневник» (HTML и жизненный путь), «Ремесло» (проверка рецептов).
   */
  /**
   * Карта отношений от актёра не зависит и обновляется сама по настройке мира: перерисовка листа при правке
   * актёра её не трогает, иначе закрывались бы плашки правки и сбрасывалось перетаскивание.
   */
  _configureRenderOptions(options) {
    super._configureRenderOptions(options);
    if (!this.rendered || options.vedmakResetParts || !Array.isArray(options.parts)) return;
    if (this.element?.querySelector(".ties-tab .vd-rmap-host[data-mounted]")) {
      options.parts = options.parts.filter(p => p !== "ties");
    }
  }

  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if (context.limited) return context;
    const actor = this.actor;
    const system = actor.system;
    const d = system.derived;
    if (partId === "stats") {
      context.derivedGroups = [
        { label: "Движение", items: [
          { label: "Бег", value: d.run, unit: "м", hint: "Скорость × 3 за ход" },
          { label: "Прыжок", value: d.leap, unit: "м", hint: "Бег ÷ 5" },
          { label: "Подъём", value: d.liftMax, unit: "кг", hint: "Телосложение × 50 — сколько можно поднять с места" }
        ] },
        { label: "Стойкость", items: [
          { label: "Устойчивость", value: d.stun, hint: "Испытание: d10 меньше значения, иначе дезориентация" },
          { label: "Отдых", value: d.rec, hint: "Сколько ПЗ возвращает день покоя и сколько Вын — действие отдыха" },
          { label: "Порог ранения", value: d.woundThreshold,
            hint: "Ниже порога Реа, Лвк, Инт и Воля вдвое" }
        ] },
        { label: "Дух", items: [
          { label: "Энергия", value: d.vigor, hint: "Сколько Вын можно без вреда потратить на магию за раунд" },
          { label: "Решительность", value: d.resolve, hint: "(Воля + Интеллект) ÷ 2 × 5" },
          { label: "Фокус", value: d.focus || "—",
            hint: d.focus ? `«${d.focusItem}» — на столько дешевле сотворение` : "Фокусирующий предмет не надет" }
        ] },
        { label: "Рукопашная", items: [
          { label: "Удар рукой", value: d.punch, hint: "Несмертельный урон" },
          { label: "Удар ногой", value: d.kick, hint: "Несмертельный урон" },
          { label: "Бонус урона", value: signed(d.meleeBonus),
            hint: "Прибавляется к урону в ближнем бою" }
        ] }
      ];
      const statNote = (key, stat) => {
        const bits = [];
        if (stat.mod) bits.push(`${stat.base} вложено, ${signed(stat.mod)} от расы и эффектов`);
        if (stat.penalty) bits.push(`ранения и скованность ${signed(stat.penalty)}`);
        if (stat.effective !== stat.total) bits.push(d.dying ? "при смерти: треть" : "ниже порога ранения: вдвое");
        if (bits.length) return bits.join(" · ");
        if (key === "body") return `удар рукой ${d.punch} · вес ${d.enc} кг`;
        if (key === "spd") return `бег ${d.run} м · прыжок ${d.leap} м`;
        return STATS[key].about ?? "";
      };
      const statCard = key => {
        const stat = system.stats[key];
        return {
          key, ...stat, about: statNote(key, stat), rollable: key !== "luck",
          tone: stat.effective < stat.raw ? "down" : stat.mod > 0 ? "up" : ""
        };
      };
      context.statGroups = STAT_GROUPS.map(g => ({ ...g, stats: g.stats.map(statCard) }));
      context.luckStat = statCard("luck");
      context.repPanel = prepareReputationPanelContext(this);
      const ipLog = getIpLog(actor);
      context.ipLog = ipLog;
      context.lastIpSpend = ipLog.length ? ipLog[ipLog.length - 1] : null;
      if (this.advanceMode) {
        for (const s of context.stats) s.offer = statOffer(actor, s.key);
        for (const g of context.statGroups) for (const s of g.stats) s.offer = statOffer(actor, s.key);
        context.luckStat.offer = statOffer(actor, "luck");
      }
    }
    if (partId === "combat") {
      enrichCombatAmmoAndMount(actor, context);
    }
    if (partId === "skills") {
      const vamp = racePowersContext(actor, this.advanceMode ? { powerOffer } : {});
      if (this.tabGroups.skills === "race" && !vamp) this.tabGroups.skills = "list";
      context.vamp = vamp;
      context.skillTabs = this._prepareTabs("skills");
      context.trainedCount = Object.values(system.skills).filter(sk => sk.value > 0).length;
      if (this.advanceMode) {
        for (const g of context.skillGroups) for (const s of g.skills) s.offer = skillOffer(actor, s.key);
      }
      context.prof = await enrichProfessionContext(
        professionContext(actor, this.advanceMode ? { definingOffer, abilityOffer } : {}, {
          planTarget: this.profPlan,
          planRank: this.profPlan?.rank ?? null,
          isCharacter: true
        }),
        actor
      );
      context.dragon = dragonFormContext(actor);
      const bear = bearFormState(actor);
      context.bear = bear.available ? { ...bear, mushroom: MARDREM } : null;
      context.hpEnabled = hpEnabled();
      context.scentOfBlood = !!d.scentOfBlood;
    }
    if (partId === "bio") {
      await Promise.all([ensureRareCss(), prepareBioContext(actor, context, html => this.enrich(html))]);
      context.lifepath = await prepareLifepathContext(this);
    }
    return context;
  }

  /* ------------------------------ Отрисовка DOM ------------------------------ */

  _attachFrameListeners() {
    super._attachFrameListeners();
    if (this.element.dataset.vdCharDelegated) return;
    this.element.dataset.vdCharDelegated = "1";
    // Строки живого поиска на вкладках — не поля формы: Enter не отправляет форму, ввод фильтрует сразу
    this.element.addEventListener("input", event => {
      const input = event.target;
      if (!(input instanceof Element) || !input.matches("input[data-sheet-search]")) return;
      const key = input.dataset.sheetSearch;
      if (!key) return;
      this._tabSearch[key] = input.value;
      this.#applyTabSearch(key);
    });
    this.element.addEventListener("keydown", event => {
      if (event.key === "Enter" && event.target instanceof Element && event.target.matches("input[data-sheet-search]")) {
        event.preventDefault();
      }
    });
    // Жизненный путь, древо профессии и расовые навыки: на погружении до _onChangeForm
    this.element.addEventListener("change", event => {
      const el = event.target;
      if (!(el instanceof Element)) return;
      if (el.matches("input[data-sheet-search]")) {
        event.stopPropagation();
        return;
      }
      if (el.matches("select[data-roll-path]")) {
        event.stopPropagation();
        if (el.value === "") return;
        saveLifepath(this.actor, (data, lpMod) => lpMod.choosePath(data.rolls, el.dataset.rollPath, el.value, el.dataset.mod));
        return;
      }
      if (el.matches("select[data-lp-risk]")) {
        event.stopPropagation();
        if (el.value === "") return;
        saveLifepath(this.actor, (data, lpMod) => lpMod.setDecadeRisk(data.rolls, el.dataset.lpRisk, el.value));
        return;
      }
      if (el.matches("input[data-lp-age]")) {
        event.stopPropagation();
        if (el.value === "") return;
        saveLifepath(this.actor, data => { data.age = Math.max(0, Math.min(1000, Number(el.value) || 0)); });
        return;
      }
      if (el.matches("input.ability-value")) {
        // Значения древа хранятся в предмете профессии — меняем их напрямую
        event.stopPropagation();
        const prof = this.actor.system.profession;
        if (prof) setAbilityValue(prof, Number(el.dataset.branch), Number(el.dataset.index), el.value);
        return;
      }
      if (el.matches("input.power-value")) {
        // Расовые навыки: уровни и роль хранятся в предмете расы
        event.stopPropagation();
        setPowerValue(this.actor.system.race, el.dataset.key, Number(el.value) || 0);
        return;
      }
      if (el.matches("select[data-race-role]")) {
        event.stopPropagation();
        this.actor.system.race?.update({ [`system.${el.dataset.raceRole}`]: el.value });
        return;
      }
      if (el.matches("input.defining-value")) {
        event.stopPropagation();
        this.actor.system.profession?.update({ "system.definingSkill.value": Math.max(0, Number(el.value) || 0) });
        return;
      }
      if (el.matches("select[data-rep-region]")) {
        event.stopPropagation();
        this.selectedWantedRegion = el.value || "";
        this.render({ parts: ["stats"] });
        return;
      }
      if (el.matches("select[data-rep-faction]")) {
        event.stopPropagation();
        this.selectedFactionId = el.value || "";
        this.render({ parts: ["stats"] });
        return;
      }
      if (el.matches("input[data-rep-fac-num]")) {
        event.stopPropagation();
        onSetFactionStanding.call(this, event, el);
      }
    }, true);
  }

  /** Применить живой DOM-поиск на вкладках Снаряжение, Магия или Ремесло без перерисовки окна. */
  #applyTabSearch(key) {
    const root = this.element;
    if (!root) return;
    const q = normName(this._tabSearch?.[key] ?? "");

    if (key === "gear") {
      const section = root.querySelector(".gear-tab");
      if (!section) return;
      let total = 0;
      let shown = 0;
      for (const rack of section.querySelectorAll(".gear-rack")) {
        const rackLabel = normName(rack.querySelector(":scope > .group-head .bronze-tag")?.textContent ?? "");
        const wholeRack = !!q && rackLabel.includes(q);
        const items = rack.querySelectorAll(".gear-item");
        const groups = rack.querySelectorAll(".gear-group");
        if (items.length) {
          let any = false;
          for (const row of items) {
            total++;
            const txt = normName(`${row.querySelector(".item-name")?.textContent ?? ""} ${row.querySelector(".item-sub")?.textContent ?? ""}`);
            const hit = !q || wholeRack || txt.includes(q);
            row.hidden = !hit;
            if (hit) { any = true; shown++; }
          }
          rack.hidden = !!q && !any;
        } else if (groups.length) {
          let anyRack = false;
          for (const grp of groups) {
            const catLabel = normName(grp.querySelector(".gear-cat")?.textContent ?? "");
            const wholeGrp = wholeRack || (!!q && catLabel.includes(q));
            let anyGrp = false;
            for (const tile of grp.querySelectorAll(".gear-tile")) {
              total++;
              const txt = normName(`${tile.querySelector(".tile-name")?.textContent ?? ""} ${tile.querySelector(".tile-meta")?.textContent ?? ""}`);
              const hit = !q || wholeGrp || txt.includes(q);
              tile.hidden = !hit;
              if (hit) { anyGrp = true; anyRack = true; shown++; }
            }
            grp.hidden = !!q && !anyGrp;
          }
          rack.hidden = !!q && !anyRack;
        } else {
          rack.hidden = !!q && !wholeRack;
        }
      }
      for (const bagRack of section.querySelectorAll(".bag-rack")) {
        const rackLabel = normName(bagRack.querySelector(":scope > .group-head .bronze-tag")?.textContent ?? "");
        const wholeRack = !!q && rackLabel.includes(q);
        let anyRack = false;
        for (const bag of bagRack.querySelectorAll(".bag")) {
          const bagTitle = normName(`${bag.querySelector(".bag-name")?.textContent ?? ""} ${bag.querySelector(".bag-meta")?.textContent ?? ""}`);
          const wholeBag = wholeRack || (!!q && bagTitle.includes(q));
          const bagItems = bag.querySelectorAll(".bag-item");
          let anyBag = false;
          for (const row of bagItems) {
            total++;
            const txt = normName(row.querySelector(".bag-item-name")?.textContent ?? "");
            const hit = !q || wholeBag || txt.includes(q);
            row.hidden = !hit;
            if (hit) { anyBag = true; anyRack = true; shown++; }
          }
          const emptyNote = bag.querySelector(".bag-empty");
          if (emptyNote) emptyNote.hidden = !!q;
          const keepBag = !q || anyBag || wholeBag;
          bag.hidden = !keepBag;
          if (keepBag) {
            anyRack = true;
            if (q && anyBag) {
              if (bag.tagName === "DETAILS") bag.open = true;
              const det = bag.closest("details") ?? bag.querySelector("details");
              if (det) det.open = true;
              bag.setAttribute("open", "");
            } else if (!q && bag.tagName !== "DETAILS") {
              bag.removeAttribute("open");
            }
          }
        }
        bagRack.hidden = !!q && !anyRack;
      }
      const cnt = section.querySelector('[data-search-count="gear"]');
      if (cnt) {
        cnt.hidden = !q;
        if (q) cnt.textContent = `${shown} / ${total}`;
      }
      const empty = section.querySelector('[data-search-empty="gear"]');
      if (empty) empty.hidden = !q || shown > 0;
      return;
    }

    if (key === "magic") {
      const section = root.querySelector(".magic-tab");
      if (!section) return;
      let total = 0;
      let shown = 0;
      const signsPanel = section.querySelector(".vd-panel.signs");
      if (signsPanel) {
        const signsLabel = normName(signsPanel.querySelector(".group-head .bronze-tag")?.textContent ?? "");
        const wholeSigns = !!q && signsLabel.includes(q);
        const visiblePairs = new Set();
        for (const col of signsPanel.querySelectorAll(".sign-col")) {
          total++;
          const hit = !q || wholeSigns || normName(col.textContent).includes(q);
          col.hidden = !hit;
          if (hit) {
            shown++;
            const pairId = col.querySelector("[data-pair-id]")?.dataset.pairId;
            if (pairId) visiblePairs.add(pairId);
          }
        }
        signsPanel.hidden = !!q && visiblePairs.size === 0;
        const details = [...section.querySelectorAll(".sign-detail")];
        if (q && visiblePairs.size === 0) {
          for (const d of details) d.hidden = true;
        } else if (q) {
          const curVisible = details.find(d => !d.hidden && visiblePairs.has(d.dataset.pairId));
          if (!curVisible) {
            const firstMatch = details.find(d => visiblePairs.has(d.dataset.pairId));
            for (const d of details) d.hidden = d !== firstMatch;
          }
        } else {
          applySignPick(this);
        }
      }
      for (const grp of section.querySelectorAll(".vd-panel.spell-group")) {
        const grpLabel = normName(grp.querySelector(".group-head .bronze-tag")?.textContent ?? "");
        const wholeGrp = !!q && grpLabel.includes(q);
        let any = false;
        for (const card of grp.querySelectorAll(".spell-card")) {
          total++;
          const txt = normName(
            `${card.querySelector(".item-name")?.textContent ?? ""} ${card.querySelector(".spell-text")?.textContent ?? ""} ${card.querySelector(".spell-meta")?.textContent ?? ""}`
          );
          const hit = !q || wholeGrp || txt.includes(q);
          card.hidden = !hit;
          if (hit) { any = true; shown++; }
        }
        grp.hidden = !!q && !any;
      }
      const cnt = section.querySelector('[data-search-count="magic"]');
      if (cnt) {
        cnt.hidden = !q;
        if (q) cnt.textContent = `${shown} / ${total}`;
      }
      const empty = section.querySelector('[data-search-empty="magic"]');
      if (empty) empty.hidden = !q || shown > 0;
      return;
    }

    if (key === "craft") {
      applyCraftSearch(this);
    }
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const parts = Array.isArray(options?.parts) ? options.parts : null;
    const hasPart = id => !parts || parts.includes(id);
    // «Связи»: общая карта отношений (PLAN 4.307) — монтируется в пустой контейнер вкладки
    const rmapHost = hasPart("ties") ? this.element.querySelector(".ties-tab .vd-rmap-host") : null;
    if (rmapHost && !rmapHost.dataset.mounted) {
      rmapHost.dataset.mounted = "1";
      const focusUuid = this.actor.uuid;
      Promise.all([import("../apps/lazy-ui.mjs").then(m => m.ensureRareCss()), import("../relations/relation-map-ui.mjs")])
        .then(([, m]) => { if (rmapHost.isConnected) m.mountRelationMap(rmapHost, { focusUuid, key: `sheet:${focusUuid}` }); })
        .catch(err => console.error("vedmak | карта отношений", err));
    }
    for (const key of ["gear", "magic", "craft"]) {
      if (!hasPart(key)) continue;
      const input = this.element?.querySelector(`input[data-sheet-search="${key}"]`);
      if (!input) continue;
      input.disabled = false;
      input.removeAttribute("disabled");
      const val = this._tabSearch[key] ?? "";
      if (input.value !== val) input.value = val;
      if (val.trim()) this.#applyTabSearch(key);
    }
  }

  /** Строки зависимостей: name="system.addictions.0.name" → массив. */
  _processFormData(event, form, formData) {
    const data = super._processFormData(event, form, formData);
    const v = data.system?.addictions;
    if (v && !Array.isArray(v) && typeof v === "object") {
      data.system.addictions = Object.keys(v).sort((a, b) => a - b).map(k => v[k]);
    }
    return data;
  }

  /**
   * Раса и профессия у персонажа одна: новая заменяет старую.
   * Профессия отмечает свои навыки; магию можно изучить за О.У (стр. 124).
   */
  async _onDropItem(event, item) {
    if (!this.actor.isOwner) return null;
    const actor = this.actor;
    const fromElsewhere = item.parent?.uuid !== actor.uuid;
    // Из хранилища — взять (в лавке — купить): из сундука вещь уходит, а не копируется
    if (fromElsewhere && item.parent?.type === "loot") {
      const { takeFromStorage } = await import("../character/storage.mjs");
      return takeFromStorage(item.parent, item, { hero: actor });
    }
    const stackable = ["gear", "component", "alchemical", "enhancement"];
    const canMergeStack = i => {
      if (!i || !stackable.includes(i.type)) return false;
      if (i.system?.applied || i.system?.inside || i.system?.stored || i.system?.tattoo?.applied) return false;
      if (isContainer(i)) return false;
      const fl = i.flags?.vedmak;
      if (fl?.bankCheck || fl?.tattoo?.applied || fl?.mutagen?.applied || fl?.tomeUuid || fl?.tomePageFrag || fl?.trophy) return false;
      return true;
    };
    // Из владения — перенос (без дюпа): удаляем из владения ДО добавления персонажу
    if (fromElsewhere && item.parent?.type === "estate") {
      const estate = item.parent;
      if (!estate.isOwner && !game.user?.isGM) return refuse(`Забирать вещи из «${estate.name}» может владелец владения или ведущий.`);
      return once(actor, `fromEstate:${item.uuid}`, async () => {
        const live = estate.items.get(item.id);
        if (!live) return null;
        const origData = live.toObject();
        const mergeable = canMergeStack(live);
        const qty = Number.isFinite(live.system?.quantity) ? live.system.quantity : 1;
        await live.delete();
        try {
          if (mergeable) {
            const same = actor.items.find(i => i.type === live.type && i.name === live.name && canMergeStack(i));
            if (same) return await same.update({ "system.quantity": (same.system.quantity ?? 1) + qty });
          }
          const data = foundry.utils.deepClone(origData);
          delete data._id;
          if ("equipped" in (data.system ?? {})) data.system.equipped = false;
          if ("stored" in (data.system ?? {})) data.system.stored = false;
          if ("inside" in (data.system ?? {})) data.system.inside = "";
          if (data.flags?.vedmak && "compartment" in data.flags.vedmak) delete data.flags.vedmak.compartment;
          return await actor.createEmbeddedDocuments("Item", [data]);
        } catch (err) {
          const restore = foundry.utils.deepClone(origData);
          delete restore._id;
          await estate.createEmbeddedDocuments("Item", [restore]).catch(() => {});
          throw err;
        }
      });
    }
    // Вампирская магия не изучается за О.У: её даёт роль высшего вампира
    if (fromElsewhere && item.type === "spell" && item.system.kind === "vampire") {
      const roles = actor.system.race?.system.activeRoles ?? [];
      if (!actor.system.race?.system.roles?.some(r => r.key === item.system.branch)) {
        ui.notifications.warn(`«${item.name}» — вампирская магия; у расы персонажа нет такой роли.`);
      } else if (roles.length && !roles.includes(item.system.branch)) {
        ui.notifications.warn(`«${item.name}» — магия роли, которой у персонажа нет: сотворить её он не сможет.`);
      }
      return super._onDropItem(event, item);
    }
    if (fromElsewhere && item.type === "spell") {
      let created = null;
      const choice = await learnSpellDialog(actor, item, {
        createSpell: async () => {
          created = await super._onDropItem(event, item);
          return created;
        }
      });
      if (!choice) return null;
      if (choice === "add") return super._onDropItem(event, item);
      return created;
    }
    if (fromElsewhere && canMergeStack(item)) {
      const same = actor.items.find(i => i.type === item.type && i.name === item.name && canMergeStack(i));
      if (same) return same.update({ "system.quantity": (same.system.quantity ?? 1) + (item.system.quantity ?? 1) });
    }
    const unique = ["race", "profession"];
    if (unique.includes(item.type) && fromElsewhere) {
      const old = actor.itemTypes[item.type];
      if (old.length) {
        const ok = await foundry.applications.api.DialogV2.confirm({
          classes: ["vedmak", "vedmak-dialog"],
          window: { title: item.type === "race" ? "Сменить расу" : "Сменить профессию" },
          content: `<p>Заменить «${foundry.utils.escapeHTML(old[0].name)}» на «${foundry.utils.escapeHTML(item.name)}»?${item.type === "profession" ? " Очки, вложенные в древо прежней профессии, пропадут." : ""}</p>`
        });
        if (!ok) return null;
        // Клыки и эффекты черт прежней расы уходят вместе с ней
        if (item.type === "race") await removeRaceExtras(actor, old[0]);
        await actor.deleteEmbeddedDocuments("Item", old.map(i => i.id));
      }
    }
    const result = await super._onDropItem(event, item);
    // Естественное оружие расы и выбор навыков гнома — как в мастере создания
    if (item.type === "race" && fromElsewhere && result) await applyRaceExtras(actor, item);
    if (item.type === "profession" && fromElsewhere) {
      this.profPlan = null;
      const listed = new Set(item.system.skills);
      const update = {};
      for (const key of Object.keys(actor.system.skills)) update[`system.skills.${key}.profession`] = listed.has(key);
      await actor.update(update);
      if (item.system.skillChoices.length) {
        ui.notifications.info(`${item.name}: отметьте навыки на выбор (${item.system.skillChoices.map(c => c.label).join("; ")}) галочкой на вкладке «Навыки».`);
      }
    }
    const race = item.type === "race" ? item.system.key : actor.system.raceKey;
    const profKey = item.type === "profession" ? item.system.key : actor.system.professionKey;
    if (race && profKey && (race === "witcher") !== (profKey === "witcher")) {
      ui.notifications.warn("Раса и профессия ведьмака неразделимы: ведьмак может быть только ведьмаком.");
    }
    return result;
  }

  /* ------------------------------ Действия ------------------------------ */

  static #onOpenLinkedEstate(_event, target) {
    const uuid = target.dataset.estateUuid;
    const est = uuid ? fromUuidSync(uuid) : null;
    est?.sheet?.render(true);
  }

  static async #onRollDefining(event) {
    await this.actor.rollDefining({ skipDialog: event.shiftKey });
  }

  static async #onRollPower(event, target) {
    await this.actor.rollRacePower(target.dataset.key, { skipDialog: event.shiftKey });
  }

  /** Открыть ступень древа, стадию или следующий уровень расового навыка за Очки Крови. */
  static async #onUnlockPower(_event, target) {
    const actor = this.actor;
    const key = String(target.dataset.key ?? "");
    return once(actor, `unlockPower:${key}`, async () => {
      const race = actor.system.race;
      const p = race?.system.power(key);
      const step = p && powerStep(race.system, p);
      if (!step) return;
      const blood = actor.system.blood.value;
      // Пробуждение ступеней регенерации ранений можно оплачивать частями, за несколько ритуалов (homebrew v4)
      const partial = p.kind === "stages";
      const paid = partial ? Number(actor.getFlag("vedmak", "awakenPaid")?.[p.key]) || 0 : 0;
      const left = Math.max(0, step.cost - paid);
      const name = foundry.utils.escapeHTML(p.name);
      if (blood >= left) {
        await actor.update({ "system.blood.value": blood - left, ...(partial ? { [`flags.vedmak.awakenPaid.${p.key}`]: 0 } : {}) });
        await setPowerValue(race, p.key, p.value + 1);
        await postCard(actor, step.label, `<p><b>${name}</b>: ${p.value} → ${p.value + 1}.</p><p>Потрачено ${left} ОК${paid ? ` (ещё ${paid} внесено раньше)` : ""}.</p>`,
          { icon: "fa-solid fa-droplet", cls: "advancement" });
        return;
      }
      if (!partial || blood <= 0) return ui.notifications.warn(`Не хватает Очков Крови: нужно ${left}, есть ${blood}.`);
      const ok = await foundry.applications.api.DialogV2.confirm({
        classes: ["vedmak", "vedmak-dialog"],
        window: { title: step.label },
        content: `<p>На «${name}» нужно ещё ${left} ОК, есть ${blood}. Внести ${blood} ОК сейчас, остальное — в следующих ритуалах?</p>`
      });
      if (!ok) return;
      const now = actor.system.blood.value;
      if (now <= 0) return;
      const put = Math.min(now, left);
      await actor.update({ "system.blood.value": now - put, [`flags.vedmak.awakenPaid.${p.key}`]: paid + put });
      await postCard(actor, step.label, `<p><b>${name}</b>: внесено ${put} ОК, всего ${paid + put} из ${step.cost}.</p>`,
        { icon: "fa-solid fa-droplet", cls: "advancement" });
    });
  }

  /** Взять дополнительную ветвь вместо основной: ветви меняются местами вместе с вложенными очками. */
  static async #onSwapBranch(_event, target) {
    this.profPlan = null;
    await swapBranch(this.actor, Number(target.dataset.alt), Number(target.dataset.branch));
  }

  /* Истинная форма высшего вампира */
  static async #onTfTransform(event, target) {
    if (target.classList.contains("disabled")) return;
    const { transform } = await import("../character/true-form.mjs");
    await transform(this.actor, { skipDialog: event.shiftKey });
  }
  static async #onTfExtend(_event, target) {
    if (target.classList.contains("disabled")) return;
    const { extendForm } = await import("../character/true-form.mjs");
    await extendForm(this.actor);
  }
  static async #onTfEnd() {
    const { endForm } = await import("../character/true-form.mjs");
    await endForm(this.actor);
  }
  static async #onTfRegain() {
    const { regainControl } = await import("../character/true-form.mjs");
    await regainControl(this.actor);
  }
  static async #onTfReset() {
    if (game.user.isGM) await this.actor.unsetFlag("vedmak", "trueFormReady");
  }

  /** Шкала Зверя: щелчок по делению ставит значение, по верхнему закрашенному — убирает его. */
  static async #onSetBeast(_event, target) {
    const n = Number(target.dataset.value) || 0;
    const now = this.actor.system.beast.value;
    await this.actor.update({ "system.beast.value": n === now ? n - 1 : n });
  }

  static async #onRollAbility(event, target) {
    await this.actor.rollAbility(Number(target.dataset.branch), Number(target.dataset.index), { skipDialog: event.shiftKey });
  }

  static #onToggleAdvance() {
    this.advanceMode = !this.advanceMode;
    this.render();
  }

  static async #onImproveSkill(event, target) {
    await improveSkill(this.actor, target.dataset.skill, { skipConfirm: event.shiftKey });
  }

  static async #onImproveStat(event, target) {
    await improveStat(this.actor, target.dataset.stat, { skipConfirm: event.shiftKey });
  }

  static async #onImproveDefining(event) {
    await improveDefining(this.actor, { skipConfirm: event.shiftKey });
  }

  static async #onImproveAbility(event, target) {
    await improveAbility(this.actor, Number(target.dataset.branch), Number(target.dataset.index), { skipConfirm: event.shiftKey });
  }

  /** Выбрать узел древа профессии для интерактивного планировщика О.У (повторный клик закрывает). */
  static #onSelectProfNode(_event, target) {
    const prof = this.actor.system.profession;
    if (!prof) return;
    const kind = target.dataset.kind || "ability";
    if (kind === "defining") {
      if (this.profPlan?.kind === "defining") {
        this.profPlan = null;
        this.render({ parts: ["skills"] });
        return;
      }
      const cur = Math.max(0, Math.trunc(Number(prof.system.definingSkill?.value) || 0));
      this.profPlan = { kind: "defining", branch: null, index: null, rank: Math.min(10, cur + 1) };
    } else {
      const branch = Number(target.dataset.branch);
      const index = Number(target.dataset.index);
      if (this.profPlan?.kind === "ability" && this.profPlan.branch === branch && this.profPlan.index === index) {
        this.profPlan = null;
        this.render({ parts: ["skills"] });
        return;
      }
      const ab = prof.system.ability(branch, index);
      if (!ab) return;
      const cur = Math.max(0, Math.trunc(Number(ab.value) || 0));
      this.profPlan = { kind: "ability", branch, index, rank: Math.min(10, cur + 1) };
    }
    this.render({ parts: ["skills"] });
  }

  /** Сдвинуть целевой ранг планировщика на ±1 или прыгнуть к порогу 5 / максимуму 10. */
  static #onProfPlanStep(_event, target) {
    if (!this.profPlan) return;
    const prof = this.actor.system.profession;
    if (!prof) return;
    const cur = this.profPlan.kind === "defining"
      ? Math.max(0, Math.trunc(Number(prof.system.definingSkill?.value) || 0))
      : Math.max(0, Math.trunc(Number(prof.system.ability(this.profPlan.branch, this.profPlan.index)?.value) || 0));
    const minRank = Math.min(10, cur + 1);
    const raw = target.dataset.rank !== undefined
      ? Number(target.dataset.rank)
      : (Number(this.profPlan.rank) || minRank) + (Number(target.dataset.step) || 0);
    const next = Math.max(minRank, Math.min(10, Math.trunc(raw)));
    this.profPlan = { ...this.profPlan, rank: next };
    this.render({ parts: ["skills"] });
  }

  static #onProfPlanClose() {
    if (!this.profPlan) return;
    this.profPlan = null;
    this.render({ parts: ["skills"] });
  }

  /** Выполнить запланированную цепочку прокачки древа за О.У. */
  static async #onCommitProfPlan(event) {
    if (!this.profPlan) return;
    const snap = { ...this.profPlan };
    const skipConfirm = Boolean(event?.shiftKey);
    await once(this, "commitProfPlan", async () => {
      const res = await improveProfessionPlan(this.actor, snap, snap.rank, { skipConfirm });
      if (res) {
        this.profPlan = null;
        this.render({ parts: ["skills"] });
      }
    });
  }

  static async #onImprovePower(event, target) {
    await improvePower(this.actor, target.dataset.key, { skipConfirm: event.shiftKey });
  }

  static async #onGrantIp() {
    if (game.user.isGM) await grantImprovementPoints(this.actor);
  }

  static async #onUndoIpSpend(event) {
    await undoLastIpSpend(this.actor, { skipConfirm: event.shiftKey });
  }

  static async #onRestoreLuck() {
    if (!this.actor.isOwner && !game.user?.isGM) return;
    const luck = this.actor.system.luck;
    await this.actor.update({ "system.luck.value": luck.max });
    ui.notifications.info(`${this.actor.name}: Удача восстановлена (${luck.max}).`);
  }

  /** Интерактивные жетоны Удачи: клик ставит значение i, повторный по верхнему закрашенному — снимает 1. */
  static async #onSetLuck(_event, target) {
    if (!this.actor.isOwner && !game.user?.isGM) return;
    const n = Number(target.dataset.value) || 0;
    const cur = Number(this.actor.system.luck?.value ?? 0);
    const max = Math.max(0, Number(this.actor.system.luck?.max ?? 0));
    const next = Math.max(0, Math.min(max, n === cur ? n - 1 : n));
    await this.actor.update({ "system.luck.value": next });
  }

  /** Окно состояния скакуна прямо с вкладки «Бой». */
  static async #onMountStatus() {
    const { mountStatusDialog } = await import("../combat/mounted.mjs");
    return mountStatusDialog(this.actor);
  }

  static async #onRollReputation() {
    await this.actor.rollReputation();
  }

  static async #onEquipTrophy(_event, target) {
    const id = target?.dataset?.itemId || target?.closest?.("[data-item-id]")?.dataset?.itemId;
    if (!id) return;
    const { equipTrophy } = await import("../campaign/trophies.mjs");
    await equipTrophy(this.actor, id);
  }

  static async #onUnequipTrophy() {
    const { unequipTrophy } = await import("../campaign/trophies.mjs");
    await unequipTrophy(this.actor);
  }

  static async #onPreserveTrophy(_event, target) {
    const id = target?.dataset?.itemId || target?.closest?.("[data-item-id]")?.dataset?.itemId;
    if (!id) return;
    const { preserveTrophy } = await import("../campaign/trophies.mjs");
    await preserveTrophy(this.actor, id);
  }

  static #onOpenPlayerTrade() {
    game.vedmak?.playerTrade?.open?.({ actorA: this.actor });
  }
}
