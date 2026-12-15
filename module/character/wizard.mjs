// Мастер создания персонажа (корник стр. 20–71, 237–245):
// раса → происхождение → жизненный путь → профессия → параметры → навыки → магия → снаряжение → итог.
// Расчёты/проверка вынесены в wizard-steps.mjs, подготовка контекстов шагов — в wizard-context.mjs,
// индексы и живой интерфейс лавки — в wizard-shop-ui.mjs, лавка — в wizard-shop.mjs,
// перенос итога на персонажа — в wizard-apply.mjs.

import { variantsOf, EASY_SKILL_RACES, EASY_SKILL_PROFESSIONS } from "../config/profession-variants.mjs";
import { STAT_POINT_BUY } from "../config/stats.mjs";
import { SKILLS } from "../config/skills.mjs";
import { HOMELANDS, ORIGIN_REGIONS, CREATION, creationSkillCost, nativeLanguage } from "../config/character.mjs";
import {
  buildLifepath, clearRoll, dependents, rollDie, setDecadeRisk, choiceSkillOptions,
  rollLifepathStep, rollLifepathSection, rollLifepathRest, postLifepathRolls, editLifepathNote, findEntry, VAMPIRE_RACE
} from "./lifepath.mjs";
import { SCHOOL_KITS, schoolKitFor } from "../config/school-gear.mjs";
import { SHOP_PAGE } from "./wizard-shop.mjs";
import { replaceWarning, GENERATED_BIO, applyCharacter, hasExistingProgress, existingProgressSummary } from "./wizard-apply.mjs";
import {
  STEPS, STAT_KEYS, MOUNTAIN_RACES, SECRET_AGENT, WIZARD_PRESETS, professionKit,
  statParts, baseStats, professionSkillKeys, finalSkills, allocateWizardSkills,
  buildMagicGroups, chosenMagic, validateWizard, canRaiseField,
  shopTotals, computeStartGearWeight
} from "./wizard-steps.mjs";
import {
  buildLifepathTables, buildHeroContext, prepareRaceContext, prepareOriginContext,
  prepareLifepathContext, prepareProfessionContext, prepareStatsContext,
  prepareSkillsContext, prepareMagicContext, prepareGearContext, buildSummaryContext
} from "./wizard-context.mjs";
import { loadWizardData, loadShopIndex, renderShopSubcats, renderShopResults, updateShopUi } from "./wizard-shop-ui.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export class CharacterWizard extends HandlebarsApplicationMixin(ApplicationV2) {

  constructor({ actor, ...options } = {}) {
    super(options);
    this.actor = actor;
    this.wiz = this.#defaultWiz();
    this.#hasDraft = this.#restoreDraft();
    this.data = null;
  }

  #defaultWiz() {
    const d = this.actor.system.details;
    return {
      step: "race",
      name: this.actor.name, gender: d.gender ?? "", age: Number.parseInt(d.age) || 25,
      raceUuid: "", origin: "", homeland: "", homelandRoll: null, vassalRoll: null, language: "",
      // notes — свои описания событий жизненного пути (путь броска → {was, text})
      // lifepathRegion — по каким таблицам корника бросать (северянин, нильфгаардец, нелюдь); "" — по региону происхождения
      lifepath: true, quietLifepath: true, rolls: {}, notes: {}, lifepathKind: "", lifepathRegion: "",
      // При повторном запуске на существующем персонаже — сохранять ОУ, деньги, репутацию, розыск и фракции
      preserveProgress: hasExistingProgress(this.actor),
      // Возраст 80 выставила раса «ведьмак», а не игрок: при смене расы вернём прежний (ageAuto — признак, ageBefore — прежний)
      ageAuto: false, ageBefore: null,
      professionUuid: "", coverUuid: "", variant: "", skillChoices: {},
      statMode: "points", level: "average",
      stats: Object.fromEntries(STAT_KEYS.map(k => [k, 5])),
      pool: [], assign: {},
      profSkills: {}, defining: 1, pickup: {},
      magic: [],
      money: null, gear: [],
      // Снаряжение школы вместо стандартного («Снаряжение ведьмака», стр. 2; PLAN 4.292); kitSchool — школа, если её не
      // дал жизненный путь
      schoolKit: false, kitSchool: "",
      // Покупки в лавке шага «Снаряжение» (PLAN 4.100): [{uuid, name, img, type, cost, weight, qty}]
      shop: []
    };
  }

  /* ------------------------------ Автосохранение черновика ------------------------------ */

  #hasDraft = false;
  #draftTimer = null;
  #draftApplied = false;
  #beforeUnload = null;

  get #draftKey() {
    return `vedmak.wizardDraft.${game.world?.id ?? "world"}.${this.actor?.id ?? "none"}`;
  }

  #draftPayload() {
    const wiz = foundry.utils.deepClone(this.wiz);
    delete wiz._startGearWeight;
    return { v: 1, savedAt: Date.now(), wiz };
  }

  #restoreDraft() {
    if (!this.actor) return false;
    const fromFlag = this.actor.getFlag("vedmak", "wizardDraft");
    let fromLocal = null;
    try {
      const raw = globalThis.localStorage?.getItem(this.#draftKey);
      if (raw) fromLocal = JSON.parse(raw);
    } catch { /* хранилище недоступно */ }
    const pick = [fromFlag, fromLocal]
      .filter(d => d && typeof d === "object" && d.wiz && typeof d.wiz === "object")
      .sort((a, b) => (Number(b.savedAt) || 0) - (Number(a.savedAt) || 0))[0];
    if (!pick) return false;
    const base = this.#defaultWiz();
    const src = pick.wiz;
    const merged = { ...base };
    for (const k of Object.keys(base)) {
      if (src[k] === undefined) continue;
      if (k === "stats" && src.stats && typeof src.stats === "object") {
        merged.stats = Object.fromEntries(STAT_KEYS.map(sk => [sk, Number(src.stats[sk]) || 5]));
      } else if (Array.isArray(base[k])) {
        merged[k] = Array.isArray(src[k]) ? foundry.utils.deepClone(src[k]) : base[k];
      } else if (base[k] && typeof base[k] === "object") {
        merged[k] = src[k] && typeof src[k] === "object" ? foundry.utils.deepClone(src[k]) : base[k];
      } else {
        merged[k] = src[k];
      }
    }
    if (!STEPS.some(x => x.id === merged.step)) merged.step = "race";
    this.wiz = merged;
    return true;
  }

  #saveDraftLocal() {
    if (this.#draftApplied || !this.actor) return;
    try {
      globalThis.localStorage?.setItem(this.#draftKey, JSON.stringify(this.#draftPayload()));
    } catch { /* квота или приватный режим */ }
  }

  #saveDraftFlag() {
    if (this.#draftApplied || !this.actor?.isOwner || !game.actors?.get(this.actor.id)) return;
    this.actor.setFlag("vedmak", "wizardDraft", this.#draftPayload()).catch(() => {});
  }

  #scheduleDraftSave() {
    if (this.#draftApplied) return;
    this.#hasDraft = true;
    this.#saveDraftLocal();
    clearTimeout(this.#draftTimer);
    this.#draftTimer = setTimeout(() => {
      this.#draftTimer = null;
      this.#saveDraftFlag();
    }, 450);
  }

  async #clearDraft() {
    clearTimeout(this.#draftTimer);
    this.#draftTimer = null;
    this.#hasDraft = false;
    try { globalThis.localStorage?.removeItem(this.#draftKey); } catch { /* ignore */ }
    if (this.actor?.isOwner && game.actors?.get(this.actor.id) && this.actor.getFlag("vedmak", "wizardDraft")) {
      await this.actor.unsetFlag("vedmak", "wizardDraft").catch(() => {});
    }
  }

  async close(options = {}) {
    if (this.#beforeUnload) {
      globalThis.removeEventListener?.("beforeunload", this.#beforeUnload);
      this.#beforeUnload = null;
    }
    clearTimeout(this.#draftTimer);
    this.#draftTimer = null;
    if (!this.#draftApplied && this.#hasDraft) {
      this.#saveDraftLocal();
      this.#saveDraftFlag();
    }
    return super.close(options);
  }

  static DEFAULT_OPTIONS = {
    id: "vedmak-character-wizard-{id}",
    classes: ["vedmak", "sheet", "vedmak-wizard"],
    tag: "div",
    window: { title: "Мастер создания персонажа", resizable: true },
    position: { width: 1220, height: 840 },
    actions: {
      step: CharacterWizard.#onStep,
      next: CharacterWizard.#onNext,
      prev: CharacterWizard.#onPrev,
      pickRace: CharacterWizard.#onPickRace,
      pickProfession: CharacterWizard.#onPickProfession,
      hydrateFromActor: CharacterWizard.#onHydrateFromActor,
      applyPreset: CharacterWizard.#onApplyPreset,
      filterArchetypes: CharacterWizard.#onFilterArchetypes,
      toggleArchetypeLp: CharacterWizard.#onToggleArchetypeLp,
      rollOrigin: CharacterWizard.#onRollOrigin,
      reroll: CharacterWizard.#onReroll,
      rerollAll: CharacterWizard.#onRerollAll,
      lpStep: CharacterWizard.#onLifepathStep,
      lpSection: CharacterWizard.#onLifepathSection,
      lpRest: CharacterWizard.#onLifepathRest,
      lpNote: CharacterWizard.#onLifepathNote,
      rollStats: CharacterWizard.#onRollStats,
      resetStats: CharacterWizard.#onResetStats,
      distributeProfSkills: CharacterWizard.#onDistributeProfSkills,
      rollMoney: CharacterWizard.#onRollMoney,
      setField: CharacterWizard.#onSetField,
      shopAdd: CharacterWizard.#onShopAdd,
      shopQty: CharacterWizard.#onShopQty,
      shopRemove: CharacterWizard.#onShopRemove,
      shopClear: CharacterWizard.#onShopClear,
      shopMore: CharacterWizard.#onShopMore,
      inspectItem: CharacterWizard.#onInspectItem,
      unpickMagic: CharacterWizard.#onUnpickMagic,
      resetDraft: CharacterWizard.#onResetDraft,
      fieldStep: CharacterWizard.#onFieldStep,
      apply: CharacterWizard.#onApply
    }
  };

  static PARTS = {
    main: { template: "systems/vedmak/templates/apps/wizard.hbs", scrollable: [".wizard-body"] }
  };

  get title() {
    return `Мастер создания персонажа: ${this.actor.name}`;
  }

  /* ------------------------------ Данные ------------------------------ */

  /** Расы, профессии и магия из компендиумов системы и мира. */
  async #loadData() {
    this.data ??= await loadWizardData();
    return this.data;
  }

  /** Товары лавки: всё с ценой из компендиумов снаряжения (кроме уникального и мутагенов), с характеристиками и подкатегориями. */
  #shopCache = null;
  async #shopIndex() {
    this.#shopCache ??= await loadShopIndex();
    return this.#shopCache;
  }

  get race() { return this.data?.races.find(r => r.uuid === this.wiz.raceUuid) ?? null; }
  get profession() { return this.data?.professions.find(p => p.uuid === this.wiz.professionUuid) ?? null; }
  get isSecretAgent() { return this.profession?.system.key === SECRET_AGENT; }
  /** Легенда тайного агента — профессия прикрытия. */
  get cover() { return this.isSecretAgent ? this.data?.professions.find(p => p.uuid === this.wiz.coverUuid) ?? null : null; }
  /** Выбор навыков, снаряжение, капитал и определяющий навык — с Легендой у тайного агента. */
  get kit() {
    const kit = professionKit(this.profession, this.cover, this.wiz.variant);
    // Ведьмак со снаряжением школы: её мечи, броня, оружие и медальон, капитал 1d6 × 10
    return this.wiz.schoolKit ? schoolKitFor(kit, this.kitSchool) ?? kit : kit;
  }
  /** Школа ведьмака из жизненного пути ("" — путь её не дал). */
  get #pathSchool() { return this.#lifepath().effects?.school ?? ""; }
  /** Школа для комплекта: из жизненного пути, иначе выбранная на шаге снаряжения; "" — комплекта у школы нет. */
  get kitSchool() {
    const fromPath = this.#pathSchool;
    if (fromPath) return SCHOOL_KITS[fromPath] ? fromPath : "";
    return SCHOOL_KITS[this.wiz.kitSchool] ? this.wiz.kitSchool : "";
  }
  /** Выбор профессии по книге (у агента — выбор его Легенды). */
  get variants() { return variantsOf(this.cover ?? this.profession); }
  /** «Простые навыки» (марид, золотой дракон): при создании сложный навык стоит как простой. */
  get easySkills() { return EASY_SKILL_RACES.includes(this.raceKey) || EASY_SKILL_PROFESSIONS.includes(this.profession?.system.key); }
  /** Сложный ли навык при создании — с учётом «Простых навыков». */
  hardAtCreation(k) { return !!SKILLS[k]?.difficult && !this.easySkills; }
  get raceKey() { return this.race?.system.key ?? ""; }
  get isWitcher() { return this.raceKey === "witcher"; }
  /** Высший вампир: свой жизненный путь («Высший вампир. Вторая редакция»). */
  get isVampire() { return this.raceKey === VAMPIRE_RACE; }

  get nativeLanguageKey() {
    if (this.isWitcher) return this.wiz.language || "langCommon";
    return this.wiz.language || nativeLanguage(this.wiz.homeland);
  }

  /** Столбец таблиц обычного пути: выбранный на шаге жизненного пути или по региону происхождения. */
  get #lifepathRegion() {
    return this.wiz.lifepathRegion || this.wiz.origin || "north";
  }

  /** От чего зависит жизненный путь: ведьмак ли, возраст, регион, раса и выбранный путь из книг. */
  get #lifepathOpts() {
    const s = this.wiz;
    return { witcher: this.isWitcher, age: s.age, region: this.#lifepathRegion, race: this.raceKey, kind: s.lifepathKind || "", gender: s.gender,
      notes: s.notes };
  }

  /**
   * Жизненный путь по текущим броскам (пересобирается при каждом рендере). Пошагово: недостающие
   * броски не делаются, `next` — какой бросок следующий.
   */
  #lifepath() {
    const s = this.wiz;
    if (!s.lifepath || !this.race) return { sections: [], effects: null, next: null };
    return buildLifepath(s.rolls, { ...this.#lifepathOpts, step: true });
  }

  /** Идёт бросок пути: второй щелчок не бросает ту же строку дважды. */
  #lifepathBusy = false;

  /** Следующий бросок пути (в чат, если не включён тихий режим). */
  async #lifepathStep() {
    if (this.#lifepathBusy) return;
    this.#lifepathBusy = true;
    try {
      const res = await rollLifepathStep(this.wiz.rolls, this.#lifepathOpts);
      if (res && !this.wiz.quietLifepath) await postLifepathRolls(this.actor, res.rows, { roll: res.roll, name: this.wiz.name });
    } finally {
      this.#lifepathBusy = false;
    }
  }

  /** Стартовая магия профессии — считается один раз на профессию: список сотен заклинаний не меняется. */
  #magicCache = null;

  #magicGroups() {
    const prof = this.profession;
    if (!prof) return [];
    const extra = this.wiz.lifepath ? this.#lifepath().effects?.spells : null;
    const key = JSON.stringify(extra ?? null);
    if (this.#magicCache?.prof === prof && this.#magicCache.key === key) return this.#magicCache.groups;
    const groups = buildMagicGroups(prof, this.data.magic, extra);
    this.#magicCache = { prof, key, groups };
    return groups;
  }

  #validate(lp) {
    return validateWizard({
      wiz: this.wiz, race: this.race, prof: this.profession, cover: this.cover, kit: this.kit,
      kitSchool: this.kitSchool, pathSchool: this.#pathSchool, variants: this.variants,
      isWitcher: this.isWitcher, isSecretAgent: this.isSecretAgent,
      hardAtCreation: k => this.hardAtCreation(k), lp, magicGroups: this.#magicGroups()
    });
  }

  #canRaise(field) {
    return canRaiseField({
      field, wiz: this.wiz, prof: this.profession, kit: this.kit, race: this.race,
      lp: this.#lifepath(), hardAtCreation: k => this.hardAtCreation(k)
    });
  }

  /* ------------------------------ Контекст ------------------------------ */

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    await this.#loadData();
    const s = this.wiz;
    const lp = this.#lifepath();
    const race = this.race, prof = this.profession;
    const stepIndex = STEPS.findIndex(x => x.id === s.step);
    const magicGroups = this.#magicGroups();
    const validation = this.#validate(lp);

    // Тракт: под каждым шагом — что выбрано или что не так
    const noteFor = id => {
      if (id === "race" && race) return race.name;
      if (id === "origin" && this.isWitcher) return "ведьмачья школа";
      if (id === "origin" && HOMELANDS[s.homeland]) return HOMELANDS[s.homeland].label;
      if (id === "lifepath") return !s.lifepath ? "без жизненного пути" : !race ? "сначала раса" : lp.next ? "брошен не до конца" : "брошен";
      if (id === "profession" && prof) return prof.name;
      if (id === "magic" && prof && !magicGroups.length) return "у профессии нет";
      return validation[id] ?? "готово";
    };
    // Путь без расы ещё не брошен — вешка не светлеет, хотя шаг и не помечен ошибкой
    const steps = STEPS.map((x, i) => ({ ...x, n: i + 1, active: x.id === s.step, problem: validation[x.id], note: noteFor(x.id),
      done: !validation[x.id] && !(x.id === "lifepath" && s.lifepath && !race) }));
    // Следующий шаг — подписью на кнопке «Далее» (магию без стартовой магии пропускаем)
    let nextStep = STEPS[stepIndex + 1];
    if (nextStep?.id === "magic" && !magicGroups.length) nextStep = STEPS[stepIndex + 2];

    Object.assign(context, {
      state: s, stepIndex, isFirst: stepIndex === 0, isLast: stepIndex === STEPS.length - 1,
      steps, doneCount: steps.filter(x => x.done).length, step: { ...STEPS[stepIndex], n: stepIndex + 1 }, nextLabel: nextStep?.label ?? "",
      stepId: s.step, problem: validation[s.step], [`is_${s.step}`]: true,
      hideHero: s.step === "gear" || s.step === "summary",
      hasDraft: this.#hasDraft,
      hasExistingProgress: hasExistingProgress(this.actor),
      existingProgressSummary: existingProgressSummary(this.actor),
      race, profession: prof, isWitcher: this.isWitcher, isVampire: this.isVampire,
      // Таблицы жизненного пути — одним выбором: обычный путь корника по столбцу региона или путь из другой книги
      lifepathTables: buildLifepathTables(s, this.#lifepathRegion),
      hero: buildHeroContext({ wiz: s, actor: this.actor, race, prof, lp, stepIndex })
    });

    if (s.step === "race") {
      Object.assign(context, prepareRaceContext({
        wiz: s, actor: this.actor, data: this.data, raceQuery: this.#raceQuery,
        archetypeCat: this.archetypeCat, archetypeQuickLp: this.archetypeQuickLp, appliedPreset: this.appliedPreset
      }));
    }
    if (s.step === "origin") Object.assign(context, prepareOriginContext({ wiz: s, raceKey: this.raceKey, nativeLanguageKey: this.nativeLanguageKey }));
    if (s.step === "lifepath") Object.assign(context, prepareLifepathContext({ wiz: s, race, lp }));
    if (s.step === "profession") {
      Object.assign(context, prepareProfessionContext({
        wiz: s, data: this.data, prof, kit: this.kit, variants: this.variants,
        isSecretAgent: this.isSecretAgent, raceKey: this.raceKey, nativeLanguageKey: this.nativeLanguageKey,
        profQuery: this.#profQuery, profFilter: this.#profFilter
      }));
    }
    if (s.step === "stats") {
      Object.assign(context, prepareStatsContext({ wiz: s, race, lp, isWitcher: this.isWitcher, canRaise: f => this.#canRaise(f) }));
    }
    if (s.step === "skills") {
      Object.assign(context, prepareSkillsContext({
        wiz: s, race, raceKey: this.raceKey, prof, kit: this.kit, lp, isWitcher: this.isWitcher,
        nativeLanguageKey: this.nativeLanguageKey, easySkills: this.easySkills,
        hardAtCreation: k => this.hardAtCreation(k), skillStat: this.#skillStat, skillQuery: this.#skillQuery
      }));
    }
    if (s.step === "magic") Object.assign(context, prepareMagicContext({ wiz: s, magicGroups, magicFilter: this.#magicFilter }));
    if (s.step === "gear" && prof) {
      // Лавка: индекс кэшируется, каталог и корзина обновляются на месте без перерисовки окна;
      // учитываем вес бесплатного стартового снаряжения (раса, профессия/школа, жизненный путь)
      const gearNames = [...(race?.system.grants ?? []), ...(this.kit?.gearFixed ?? []), ...s.gear, ...(lp.effects?.items ?? [])];
      const [shopItems, startW] = await Promise.all([this.#shopIndex(), computeStartGearWeight(gearNames)]);
      this.#shopItems = shopItems;
      s._startGearWeight = startW;
      Object.assign(context, prepareGearContext({
        wiz: s, race, prof, cover: this.cover, kit: this.kit, pathSchool: this.#pathSchool, lp,
        shopItems: this.#shopItems,
        shopState: { query: this.#shopUi.query, cat: this.#shopUi.cat, sub: this.#shopUi.sub, afford: this.#shopUi.afford, sort: this.#shopUi.sort }
      }));
    }
    if (s.step === "summary") {
      const gearNames = [...(race?.system.grants ?? []), ...(this.kit?.gearFixed ?? []), ...s.gear, ...(lp.effects?.items ?? [])];
      s._startGearWeight = await computeStartGearWeight(gearNames);
      context.summary = buildSummaryContext({
        wiz: s, actor: this.actor, race, prof, cover: this.cover, kit: this.kit, variants: this.variants,
        lp, isWitcher: this.isWitcher, nativeLanguageKey: this.nativeLanguageKey, magicGroups, validation
      });
    }
    return context;
  }

  /* ------------------------------ Ввод и клиентские фильтры ------------------------------ */

  archetypeCat = "all";
  archetypeQuickLp = false;
  appliedPreset = "";
  #presetBusy = false;

  #raceQuery = "";
  #profQuery = "";
  #profFilter = "";
  #skillQuery = "";
  #skillStat = "";

  /** Фильтр шага «Магия» по группам: { q, book, branch, element, onlyPicked } — переживает перерисовку. */
  #magicFilter = {};

  #applyRaceFilter() {
    const q = this.#raceQuery.trim().toLowerCase().replace(/ё/g, "е");
    let shown = 0;
    for (const el of this.element.querySelectorAll(".card-grid.races .pick-card")) {
      const on = !q || (el.dataset.search ?? "").includes(q);
      el.hidden = !on;
      if (on) shown++;
    }
    const none = this.element.querySelector("[data-race-none]");
    if (none) none.hidden = shown > 0;
  }

  #applyProfFilter() {
    const q = this.#profQuery.trim().toLowerCase().replace(/ё/g, "е");
    const mode = this.#profFilter;
    let shown = 0;
    for (const el of this.element.querySelectorAll(".card-grid.profs .pick-card")) {
      const okQ = !q || (el.dataset.search ?? "").includes(q);
      const okM = !mode
        || (mode === "allowed" && el.dataset.allowed === "1")
        || (mode === "magic" && el.dataset.magic === "1")
        || (mode === "nomagic" && el.dataset.magic !== "1");
      const on = okQ && okM;
      el.hidden = !on;
      if (on) shown++;
    }
    const none = this.element.querySelector("[data-prof-none]");
    if (none) none.hidden = shown > 0;
  }

  #applySkillFilter() {
    const q = this.#skillQuery.trim().toLowerCase().replace(/ё/g, "е");
    const st = this.#skillStat;
    let shown = 0;
    for (const el of this.element.querySelectorAll("[data-pickup-row]")) {
      const okQ = !q || (el.dataset.search ?? "").includes(q);
      const okS = !st || (st === "__used" ? el.dataset.used === "1" : el.dataset.stat === st);
      const on = okQ && okS;
      el.hidden = !on;
      if (on) shown++;
    }
    const none = this.element.querySelector("[data-skill-none]");
    if (none) none.hidden = shown > 0;
  }

  /** Показать в группе только подходящее под фильтр; отмеченное видно всегда (или только отмеченное). */
  #applyMagicFilter(panel) {
    const gi = panel.dataset.magicGroup;
    const f = this.#magicFilter[gi] ?? {};
    const q = (f.q ?? "").trim().toLowerCase();
    let shown = 0;
    for (const el of panel.querySelectorAll(".magic-pick")) {
      const d = el.dataset;
      const checked = !!el.querySelector("input")?.checked;
      const fit = (!q || d.name.includes(q)) && (!f.book || d.book === f.book) && (!f.branch || d.branch === f.branch) && (!f.element || d.element === f.element);
      const on = f.onlyPicked ? (checked && fit) : (fit || checked);
      el.hidden = !on;
      if (on) shown++;
    }
    const none = panel.querySelector("[data-magic-none]");
    if (none) none.hidden = shown > 0;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const s = this.wiz;
    if (!this.#beforeUnload) {
      this.#beforeUnload = () => { if (!this.#draftApplied && this.#hasDraft) this.#saveDraftLocal(); };
      globalThis.addEventListener?.("beforeunload", this.#beforeUnload);
    }

    // Шаг «Раса»: живой поиск
    const raceFind = this.element.querySelector("[data-race-find]");
    if (raceFind) {
      raceFind.addEventListener("input", () => { this.#raceQuery = raceFind.value; this.#applyRaceFilter(); });
      this.#applyRaceFilter();
    }

    // Шаг «Профессия»: живой поиск и фильтры
    const profFind = this.element.querySelector("[data-prof-find]");
    if (profFind) {
      profFind.addEventListener("input", () => { this.#profQuery = profFind.value; this.#applyProfFilter(); });
      for (const chip of this.element.querySelectorAll("[data-pf]")) chip.addEventListener("click", () => {
        this.#profFilter = chip.dataset.pf;
        for (const c of this.element.querySelectorAll("[data-pf]")) c.classList.toggle("on", c === chip);
        this.#applyProfFilter();
      });
      this.#applyProfFilter();
    }

    // Шаг «Навыки»: поиск и фильтр по параметрам для освоенных навыков
    const skillFind = this.element.querySelector("[data-skill-find]");
    if (skillFind) {
      skillFind.addEventListener("input", () => { this.#skillQuery = skillFind.value; this.#applySkillFilter(); });
      for (const chip of this.element.querySelectorAll("[data-sf]")) chip.addEventListener("click", () => {
        this.#skillStat = chip.dataset.sf;
        for (const c of this.element.querySelectorAll("[data-sf]")) c.classList.toggle("on", c === chip);
        this.#applySkillFilter();
      });
      this.#applySkillFilter();
    }

    // Шаг «Магия»: поиск и плашки фильтра — без перерисовки окна (фокус остаётся в поле)
    for (const panel of this.element.querySelectorAll("[data-magic-group]")) {
      const gi = panel.dataset.magicGroup;
      const find = panel.querySelector("[data-magic-find]");
      find?.addEventListener("input", () => { (this.#magicFilter[gi] ??= {}).q = find.value; this.#applyMagicFilter(panel); });
      for (const chip of panel.querySelectorAll("[data-mf]")) chip.addEventListener("click", () => {
        const f = (this.#magicFilter[gi] ??= {});
        f[chip.dataset.mf] = chip.dataset.value;
        for (const c of panel.querySelectorAll(`[data-mf="${chip.dataset.mf}"]`)) c.classList.toggle("on", c === chip);
        this.#applyMagicFilter(panel);
      });
      const onlyBtn = panel.querySelector("[data-mf-picked]");
      onlyBtn?.addEventListener("click", () => {
        const f = (this.#magicFilter[gi] ??= {});
        f.onlyPicked = !f.onlyPicked;
        onlyBtn.classList.toggle("on", f.onlyPicked);
        this.#applyMagicFilter(panel);
      });
      this.#applyMagicFilter(panel);
    }

    // Лавка: поиск, категории, подкатегории, «По карману», сортировка — всё на месте без перерисовки окна
    const shopSearch = this.element.querySelector("[data-shop-search]");
    if (shopSearch) {
      shopSearch.addEventListener("input", () => {
        this.#shopUi.query = shopSearch.value;
        this.#shopUi.limit = SHOP_PAGE;
        this.#renderShopResults();
      });
      const clearBtn = this.element.querySelector("[data-shop-clear-q]");
      clearBtn?.addEventListener("click", () => {
        this.#shopUi.query = "";
        shopSearch.value = "";
        this.#shopUi.limit = SHOP_PAGE;
        this.#renderShopResults();
        shopSearch.focus();
      });
      for (const el of this.element.querySelectorAll("[data-shop-cat]")) {
        el.addEventListener("click", () => {
          const next = el.dataset.shopCat ?? "";
          this.#shopUi.cat = this.#shopUi.cat === next && next !== "" ? "" : next;
          this.#shopUi.sub = "";
          this.#shopUi.limit = SHOP_PAGE;
          for (const c of this.element.querySelectorAll("[data-shop-cat]")) c.classList.toggle("on", c.dataset.shopCat === this.#shopUi.cat);
          this.#renderShopSubcats();
          this.#renderShopResults();
        });
      }
      const affordBtn = this.element.querySelector("[data-shop-afford]");
      affordBtn?.addEventListener("click", () => {
        this.#shopUi.afford = !this.#shopUi.afford;
        affordBtn.classList.toggle("on", this.#shopUi.afford);
        this.#shopUi.limit = SHOP_PAGE;
        this.#renderShopResults();
      });
      const sortSel = this.element.querySelector("[data-shop-sort]");
      sortSel?.addEventListener("change", () => {
        this.#shopUi.sort = sortSel.value;
        this.#renderShopResults();
      });
      this.#renderShopSubcats();
      this.#renderShopResults();
    }

    for (const el of this.element.querySelectorAll("[data-field]")) {
      el.addEventListener("change", () => {
        const field = el.dataset.field;
        const value = el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) : el.value;
        this.#setField(field, value, el);
        this.#saveAndRender();
      });
    }
    // Поведение ведьмака в десятилетии
    for (const el of this.element.querySelectorAll("select[data-lp-risk]")) {
      el.addEventListener("change", () => {
        setDecadeRisk(s.rolls, el.dataset.lpRisk, el.value);
        this.#saveAndRender();
      });
    }
    // Своё значение броска из списка — и следующего, не бросая
    for (const el of this.element.querySelectorAll("select[data-roll-path]")) {
      el.addEventListener("change", () => {
        if (el.value === "") return;
        const path = el.dataset.rollPath;
        const mod = Number(el.dataset.mod) || 0;
        this.#clearDependents(path);
        s.rolls[path] = Number(el.value) - mod;
        this.#saveAndRender();
      });
    }
  }

  #saveAndRender() {
    this.#scheduleDraftSave();
    this.render();
  }

  #setField(field, value, el) {
    const s = this.wiz;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || 0));
    if (field.startsWith("stats.")) s.stats[field.slice(6)] = clamp(value, 1, 10);
    else if (field.startsWith("assign.")) {
      const k = field.slice(7);
      if (value === "") delete s.assign[k]; else s.assign[k] = Number(value);
    } else if (field.startsWith("profSkills.")) s.profSkills[field.slice(11)] = clamp(value, 0, CREATION.skillCapCreation);
    else if (field.startsWith("pickup.")) s.pickup[field.slice(7)] = clamp(value, 0, CREATION.skillCapCreation);
    else if (field === "defining") s.defining = clamp(value, 0, CREATION.skillCapCreation);
    else if (field === "cover") this.#setCover(value);
    else if (field === "variant") s.variant = this.variants?.options.some(o => o.key === value) ? value : "";
    else if (field === "schoolKit") {
      // Другой капитал (1d6 × 10) и нет выбора из таблицы снаряжения: прежний бросок и выбор не годятся
      s.schoolKit = !!value;
      s.money = null;
      s.gear = [];
    } else if (field === "kitSchool") s.kitSchool = SCHOOL_KITS[value] ? value : "";
    else if (field.startsWith("skillChoice.")) {
      const [, idx, key] = field.split(".");
      const list = new Set(s.skillChoices[idx] ?? []);
      if (value) list.add(key); else list.delete(key);
      s.skillChoices[idx] = [...list];
      // Снятый навык уносит свои очки профессии, взятый — освоенные очки (иначе они считались бы дважды)
      this.#pruneSkills();
    } else if (field === "magic") {
      const uuid = el.dataset.uuid;
      s.magic = value ? [...new Set([...s.magic, uuid])] : s.magic.filter(u => u !== uuid);
    } else if (field === "gear") {
      const name = el.dataset.name;
      s.gear = value ? [...new Set([...s.gear, name])] : s.gear.filter(n => n !== name);
    } else if (field.startsWith("risk.")) {
      const i = field.slice(5);
      for (const key of Object.keys(s.rolls)) if (key.startsWith(`decade.${i}.`)) delete s.rolls[key];
      s.rolls[`decade.${i}.risk`] = value;
    } else if (field.startsWith("choice.")) {
      s.rolls[el.dataset.path] = value;
    } else if (field === "origin") {
      s.origin = value;
      if (HOMELANDS[s.homeland]?.region !== value) { s.homeland = ""; s.language = ""; }
      this.#pruneChoices();
    } else if (field === "homeland") {
      s.homeland = value;
      s.language = "";
      this.#pruneChoices();
    } else if (field === "age") {
      s.age = clamp(value, 0, 1000);
      // Возраст вписал игрок — расе «ведьмак» его уже не менять
      s.ageAuto = false; s.ageBefore = null;
    } else if (field === "lifepath" || field === "statMode" || field === "level" || field === "name" || field === "gender" || field === "language") {
      s[field] = value;
      if (field === "language") this.#pruneChoices();
    } else if (field === "quietLifepath" || field === "preserveProgress") {
      s[field] = !!value;
    } else if (field === "lifepathTable") {
      // «regular:north» — обычный путь по столбцу региона, иначе — путь из книги. Броски прежних таблиц не подходят — начинаем заново
      const [kind, region = ""] = String(value).startsWith("regular:") ? ["", value.slice(8)] : [value, ""];
      const before = `${s.lifepathKind}|${s.lifepathKind ? "" : this.#lifepathRegion}`;
      s.lifepathKind = kind;
      if (!kind) s.lifepathRegion = region === (s.origin || "north") ? "" : region;
      if (before !== `${s.lifepathKind}|${s.lifepathKind ? "" : this.#lifepathRegion}`) { s.rolls = {}; s.notes = {}; }
    }
  }

  /**
   * Выбор навыков профессии, которых уже нет среди предлагаемых: родной язык (его в списке нет, он и так на 8) после
   * смены расы, родины или языка. Лишний выбор уносит свои очки через `#pruneSkills`.
   */
  #pruneChoices() {
    const s = this.wiz;
    const native = this.nativeLanguageKey;
    for (const [idx, list] of Object.entries(s.skillChoices)) {
      const offered = this.kit?.skillChoices[idx]?.options;
      s.skillChoices[idx] = list.filter(k => k !== native && (!offered || offered.includes(k)));
    }
    this.#pruneSkills();
  }

  /**
   * Очки навыков — по нынешней профессии. Очки профессии у навыка, который больше не навык профессии
   * (снят с выбора, сменилась профессия), пропадают; освоенные очки у навыка, ставшего навыком профессии, тоже.
   */
  #pruneSkills() {
    const s = this.wiz;
    const keys = new Set(professionSkillKeys(this.profession, this.kit, s));
    for (const k of Object.keys(s.profSkills)) if (!keys.has(k)) delete s.profSkills[k];
    for (const k of Object.keys(s.pickup)) if (keys.has(k)) delete s.pickup[k];
  }

  /** Сменить профессию: выборы, очки, магия, снаряжение и капитал прежней — заново. */
  #setProfession(uuid) {
    const s = this.wiz;
    if (s.professionUuid === uuid) return;
    s.professionUuid = uuid;
    s.coverUuid = "";
    s.variant = "";
    s.skillChoices = {};
    s.profSkills = {};
    s.defining = 1;
    s.magic = [];
    s.gear = [];
    s.money = null;
    this.#pruneSkills();
  }

  /** Сменить Легенду тайного агента: её навыки, снаряжение и капитал — заново. */
  #setCover(uuid) {
    const s = this.wiz;
    if (s.coverUuid === uuid) return;
    s.coverUuid = uuid;
    s.variant = "";
    s.skillChoices = {};
    s.gear = [];
    s.money = null;
    this.#pruneSkills();
  }

  #clearDependents(path) {
    const rolls = this.wiz.rolls;
    delete rolls[path];
    for (const d of dependents(path)) clearRoll(rolls, d);
  }

  /* ------------------------------ Действия ------------------------------ */

  static #onStep(event, target) {
    this.wiz.step = target.dataset.step;
    this.#saveAndRender();
  }

  static #onNext() {
    const i = STEPS.findIndex(x => x.id === this.wiz.step);
    let next = STEPS[Math.min(STEPS.length - 1, i + 1)].id;
    if (next === "magic" && !this.#magicGroups().length) next = "gear";
    this.wiz.step = next;
    this.#saveAndRender();
  }

  static #onPrev() {
    const i = STEPS.findIndex(x => x.id === this.wiz.step);
    let prev = STEPS[Math.max(0, i - 1)].id;
    if (prev === "magic" && !this.#magicGroups().length) prev = "skills";
    this.wiz.step = prev;
    this.#saveAndRender();
  }

  static #onPickRace(event, target) {
    const s = this.wiz;
    if (s.raceUuid === target.dataset.uuid) return;
    s.raceUuid = target.dataset.uuid;
    s.rolls = {};
    s.notes = {};
    const key = this.race?.system.key;
    if (key === "witcher") {
      s.origin = ""; s.homeland = ""; s.language = "langCommon";
      if (s.age < 50) { s.ageBefore = s.age; s.age = 80; s.ageAuto = true; }
      // Профессия ведьмака — так же, как выбором на шаге «Профессия»: капитал, очки и снаряжение прежней не остаются
      const witcher = this.data.professions.find(p => p.system.key === "witcher");
      if (witcher) this.#setProfession(witcher.uuid);
    } else {
      if (key === "elf") { s.origin = "elder"; s.homeland = "dolBlathanna"; }
      else if (MOUNTAIN_RACES.includes(key)) { s.origin = "elder"; s.homeland = "mahakam"; }
      else if (s.origin === "elder") { s.origin = ""; s.homeland = ""; }
      s.language = "";
      if (this.profession?.system.key === "witcher") this.#setProfession("");
      // Возраст 80 поставила раса «ведьмак»: при уходе от неё возвращаем прежний, если игрок не вписал свой
      if (s.ageAuto && s.ageBefore !== null) s.age = s.ageBefore;
      s.ageAuto = false; s.ageBefore = null;
    }
    // Родной язык и родина сменились: выбор навыка, которого теперь нет в списке, не должен остаться и считаться
    this.appliedPreset = "";
    this.#pruneChoices();
    this.#saveAndRender();
  }

  static #onPickProfession(event, target) {
    if (target.classList.contains("disabled")) return;
    this.appliedPreset = "";
    this.#setProfession(target.dataset.uuid);
    this.#saveAndRender();
  }

  /** Загрузить в Мастер текущего персонажа для пересборки (respec, PLAN 4.366). */
  static #onHydrateFromActor() {
    const actor = this.actor;
    if (!actor || !this.data) return;
    const sys = actor.system;
    const d = sys.details ?? {};
    const s = this.#defaultWiz();
    s.name = actor.name || s.name;
    s.gender = d.gender ?? "";
    s.age = Number.parseInt(d.age) || s.age;
    s.lifepath = false;
    s.preserveProgress = true;

    const actorRace = sys.race;
    if (actorRace) {
      const rKey = actorRace.system?.key;
      const rName = String(actorRace.name ?? "").toLowerCase();
      const match = this.data.races.find(r => (rKey && r.system.key === rKey) || r.name.toLowerCase() === rName);
      if (match) s.raceUuid = match.uuid;
    }

    const hlRaw = String(d.homelandKey || d.homeland || "").trim();
    if (hlRaw) {
      const hlHit = Object.entries(HOMELANDS).find(([k, h]) => k === hlRaw || h.label.toLowerCase() === hlRaw.toLowerCase());
      if (hlHit) {
        s.homeland = hlHit[0];
        s.origin = hlHit[1].region;
      }
    }
    const langRaw = String(d.languageNative ?? "").toLowerCase();
    if (langRaw.includes("старш")) s.language = "langElder";
    else if (langRaw.includes("краснолюд")) s.language = "langDwarven";
    else if (langRaw.includes("всеобщ")) s.language = "langCommon";

    const actorProf = sys.profession;
    if (actorProf) {
      const pKey = actorProf.system?.key;
      const pName = String(actorProf.name ?? "").toLowerCase();
      const match = this.data.professions.find(p => (pKey && p.system.key === pKey) || p.name.toLowerCase() === pName);
      if (match) s.professionUuid = match.uuid;
      const covFlag = actorProf.flags?.vedmak?.cover;
      if (covFlag) {
        const covKey = covFlag.key;
        const covName = String(covFlag.name ?? "").toLowerCase();
        const covMatch = this.data.professions.find(p => (covKey && p.system.key === covKey) || (covName && p.name.toLowerCase() === covName));
        if (covMatch) s.coverUuid = covMatch.uuid;
      }
      const varFlag = actorProf.flags?.vedmak?.variant;
      if (varFlag?.key) s.variant = String(varFlag.key);
      s.defining = Math.max(1, Math.min(CREATION.skillCapCreation, Number(actorProf.system?.definingSkill?.value ?? 1) || 1));
    }

    if (d.school && SCHOOL_KITS[d.school]) s.kitSchool = d.school;

    s.statMode = "points";
    let statSum = 0;
    for (const k of STAT_KEYS) {
      const v = Math.max(1, Math.min(CREATION.statCap, Number(sys.stats?.[k]?.base ?? 5) || 5));
      s.stats[k] = v;
      statSum += v;
    }
    const lvl = Object.entries(STAT_POINT_BUY).find(([, cfg]) => cfg.points >= statSum)?.[0] ?? "legendary";
    s.level = lvl;

    this.wiz = s;
    const native = this.nativeLanguageKey;
    const fixedProf = new Set(this.profession?.system?.skills ?? []);
    const actorProfMarked = Object.entries(sys.skills ?? {})
      .filter(([k, sk]) => sk?.profession === true && k !== native && !fixedProf.has(k))
      .map(([k]) => k);
    const usedChosen = new Set();
    (this.kit?.skillChoices ?? []).forEach((choice, idx) => {
      const opts = new Set(choice.options ?? []);
      const cap = Number(choice.count) || 0;
      const picked = [];
      for (const k of actorProfMarked) {
        if (picked.length >= cap) break;
        if (opts.has(k) && !usedChosen.has(k)) {
          picked.push(k);
          usedChosen.add(k);
        }
      }
      if (picked.length) this.wiz.skillChoices[idx] = picked;
    });
    const profKeys = new Set(professionSkillKeys(this.profession, this.kit, this.wiz));
    for (const [k, sk] of Object.entries(sys.skills ?? {})) {
      const raw = Math.max(0, Number(sk?.value) || 0);
      if (!raw || k === native) continue;
      const val = Math.min(CREATION.skillCapCreation, raw);
      if (profKeys.has(k)) this.wiz.profSkills[k] = val;
      else this.wiz.pickup[k] = val;
    }

    // Гидратация магии, стартового снаряжения и капитала существующего персонажа
    this.#magicCache = null;
    const actorSpells = actor.itemTypes.spell ?? [];
    if (actorSpells.length) {
      const wizMagicNames = new Set(
        actorSpells.filter(sp => sp.getFlag("vedmak", "wizardMagic")).map(sp => String(sp.name ?? "").trim().toLowerCase())
      );
      const allSpellNames = new Set(actorSpells.map(sp => String(sp.name ?? "").trim().toLowerCase()));
      const pickedMagic = [];
      const pickedSet = new Set();
      for (const g of this.#magicGroups()) {
        if (g.auto || !(g.count > 0)) continue;
        let got = 0;
        for (const nameSet of [wizMagicNames, allSpellNames]) {
          for (const item of g.items) {
            if (got >= g.count) break;
            if (pickedSet.has(item.uuid)) continue;
            if (nameSet.has(String(item.name ?? "").trim().toLowerCase())) {
              pickedMagic.push(item.uuid);
              pickedSet.add(item.uuid);
              got++;
            }
          }
        }
      }
      this.wiz.magic = pickedMagic;
    }

    const gearOpts = this.kit?.gearChoice?.options ?? [];
    const gearNeed = Math.min(this.kit?.gearChoice?.count ?? 0, gearOpts.length);
    if (gearNeed > 0) {
      const ownedNames = [...actor.items].map(i => String(i.name ?? "").trim().toLowerCase());
      const pickedGear = [];
      for (const opt of gearOpts) {
        if (pickedGear.length >= gearNeed) break;
        const baseOpt = String(opt).split(" ×")[0].trim().toLowerCase();
        if (ownedNames.some(n => n === baseOpt || n.includes(baseOpt) || baseOpt.includes(n))) {
          pickedGear.push(opt);
        }
      }
      this.wiz.gear = pickedGear;
    }

    const curCrowns = Math.max(0, Math.floor(Number(sys.money?.crowns) || 0));
    this.wiz.money = { dice: [], sum: 0, total: curCrowns, hydrated: true };

    this.appliedPreset = "";
    this.#pruneChoices();
    this.#saveAndRender();
    ui.notifications.info(`Загружены данные персонажа «${actor.name}» для пересборки (О.У и прогресс сохранятся).`);
  }

  static #onFilterArchetypes(_event, target) {
    const cat = target.dataset.cat;
    if (!["all", "witcher", "core"].includes(cat) || this.archetypeCat === cat) return;
    this.archetypeCat = cat;
    this.render();
  }

  static #onToggleArchetypeLp(_event, target) {
    this.archetypeQuickLp = target instanceof HTMLInputElement ? target.checked : !this.archetypeQuickLp;
    this.render();
  }

  /** Быстрый старт 2.0: заполнить весь черновик персонажа по архетипу в 1 клик (раса, профессия, 60 параметров, 44 навыка, освоенные, магия, снаряжение, капитал и опционально тихий жизненный путь). */
  static async #onApplyPreset(_event, target) {
    if (this.#presetBusy) return;
    const preset = WIZARD_PRESETS.find(p => p.key === target.dataset.preset);
    if (!preset || !this.data) return;
    const race = this.data.races.find(r => r.system.key === preset.raceKey);
    const prof = this.data.professions.find(p => p.system.key === preset.profKey);
    if (!race || !prof) return ui.notifications.warn("Не найдены раса или профессия архетипа в компендиуме.");

    this.#presetBusy = true;
    try {
      const s = this.wiz;
      const prevProfUuid = s.professionUuid;
      const prevSchoolKit = !!s.schoolKit;
      const prevKitSchool = s.kitSchool;

      // 1. Раса, происхождение, возраст и профессия
      s.raceUuid = race.uuid;
      s.rolls = {};
      s.notes = {};
      s.lifepathKind = "";
      s.lifepathRegion = "";
      s.origin = preset.raceKey === "witcher" ? "" : (preset.origin ?? "");
      s.homeland = preset.raceKey === "witcher" ? "" : (preset.homeland ?? "");
      s.language = preset.language ?? "";
      if (preset.age) { s.age = preset.age; s.ageAuto = false; s.ageBefore = null; }

      this.#setProfession(prof.uuid);
      // При переключении между двумя архетипами одной профессии (напр. две школы ведьмаков) очищаем старые выборы
      if (prevProfUuid === prof.uuid) {
        s.coverUuid = "";
        s.variant = "";
        s.skillChoices = {};
        s.profSkills = {};
        s.defining = 1;
        s.magic = [];
        s.gear = [];
      }
      s.pickup = {};
      s.shop = [];

      // 2. Школа ведьмака и комплект школы
      s.kitSchool = preset.kitSchool ?? "";
      const wantSchoolKit = Boolean(preset.schoolKit && SCHOOL_KITS[preset.kitSchool]);
      if (prevProfUuid !== prof.uuid || prevSchoolKit !== wantSchoolKit || (wantSchoolKit && prevKitSchool !== s.kitSchool)) {
        s.money = null;
      }
      s.schoolKit = wantSchoolKit;

      // 3. Параметры (60 очков, уровень «Середнячки»)
      s.statMode = "points";
      s.level = "average";
      s.stats = Object.fromEntries(STAT_KEYS.map(k => [k, Number(preset.stats[k]) || 5]));

      // 4. Тихий жизненный путь (если включён чекбокс и школа поддерживается корником)
      if (this.archetypeQuickLp && (preset.raceKey !== "witcher" || preset.wSchoolRoll)) {
        s.lifepath = true;
        s.quietLifepath = true;
        s.rolls = preset.wSchoolRoll ? { wSchool: preset.wSchoolRoll } : {};
        rollLifepathRest(s.rolls, this.#lifepathOpts);
        // Подбираем свободные выборы навыков пути (если выпали), чтобы не терять бонусы
        const lpAfter = this.#lifepath();
        const prioSet = [...(preset.skillPriority ?? []), ...(preset.pickupPriority ?? [])];
        for (const ch of lpAfter.effects?.skillChoices ?? []) {
          if (s.rolls[ch.path]) continue;
          const opts = choiceSkillOptions(ch);
          const pick = opts.find(o => prioSet.includes(o.value)) ?? opts[0];
          if (pick) s.rolls[ch.path] = pick.value;
        }
      } else {
        s.lifepath = false;
        s.rolls = {};
        s.notes = {};
      }

      // 5. Навыки профессии на выбор (например, 5 боевых Воина или языки Барда/Купца)
      const native = this.nativeLanguageKey;
      const fixedSkills = new Set(prof.system.skills ?? []);
      const prefChoices = preset.preferredChoiceSkills ?? [];
      const takenChoices = new Set();
      s.skillChoices = {};
      (this.kit?.skillChoices ?? []).forEach((choice, idx) => {
        const validOpts = (choice.options ?? []).filter(k => k !== native && !fixedSkills.has(k) && SKILLS[k]);
        const picked = [];
        for (const k of [...prefChoices, ...validOpts]) {
          if (picked.length >= choice.count) break;
          if (!validOpts.includes(k) || takenChoices.has(k)) continue;
          picked.push(k);
          takenChoices.add(k);
        }
        s.skillChoices[idx] = picked;
      });
      this.#pruneChoices();

      // 6–7. Автораспределение ровно 44 очков профессии и (Инт + Реа) освоенных навыков
      const lpNow = this.#lifepath();
      allocateWizardSkills({
        wiz: s,
        prof,
        kit: this.kit,
        race,
        lp: lpNow,
        nativeKey: native,
        skillPriority: preset.skillPriority ?? [],
        pickupPriority: preset.pickupPriority ?? [],
        hardAtCreation: k => this.hardAtCreation(k)
      });

      // 8. Стартовое снаряжение, начальный капитал и стартовая магия
      const kit = this.kit;
      const gearOpts = kit?.gearChoice?.options ?? [];
      const gearNeed = Math.min(kit?.gearChoice?.count ?? 0, gearOpts.length);
      const pickedGear = [];
      for (const name of [...(preset.preferredGear ?? []), ...gearOpts]) {
        if (pickedGear.length >= gearNeed) break;
        if (!gearOpts.includes(name) || pickedGear.includes(name)) continue;
        pickedGear.push(name);
      }
      s.gear = pickedGear;

      if (!s.money && kit) {
        const roll = await new Roll(kit.moneyDice ?? "2d6").evaluate();
        s.money = { dice: roll.dice[0].results.map(r => r.result), sum: roll.total, total: roll.total * kit.startingMoney };
      }

      this.#magicCache = null;
      const magicGroups = this.#magicGroups();
      const prefMagic = preset.preferredMagic ?? [];
      const pickedMagic = [];
      const pickedMagicSet = new Set();
      for (const g of magicGroups) {
        if (g.auto || !(g.count > 0)) continue;
        let got = 0;
        // Сначала предпочитаемые заклинания/инвокации/ритуалы архетипа
        for (const name of prefMagic) {
          if (got >= g.count) break;
          const hit = g.items.find(i => i.name === name && !pickedMagicSet.has(i.uuid));
          if (hit) { pickedMagic.push(hit.uuid); pickedMagicSet.add(hit.uuid); got++; }
        }
        // Добиваем оставшуюся квоту из доступных
        for (const item of g.items) {
          if (got >= g.count) break;
          if (pickedMagicSet.has(item.uuid)) continue;
          pickedMagic.push(item.uuid);
          pickedMagicSet.add(item.uuid);
          got++;
        }
      }
      s.magic = pickedMagic;

      this.appliedPreset = preset.key;
      this.#saveAndRender();
      ui.notifications.info(`Применён архетип «${preset.title || preset.label}»: все шаги заполнены — перейдите к «Итогу» или поправьте детали.`);
    } finally {
      this.#presetBusy = false;
    }
  }

  /** Бросок родины (стр. 25): регион людей — чёт/нечет, затем d10 по королевствам. */
  static #onRollOrigin() {
    const s = this.wiz;
    const key = this.raceKey;
    if (key === "elf") { s.origin = "elder"; s.homeland = "dolBlathanna"; }
    else if (MOUNTAIN_RACES.includes(key)) { s.origin = "elder"; s.homeland = "mahakam"; }
    else {
      const regionRoll = rollDie(10);
      s.origin = regionRoll % 2 === 1 ? "north" : "nilfgaard";
      const d = rollDie(10);
      if (s.origin === "north") s.homeland = Object.entries(HOMELANDS).find(([, h]) => h.region === "north" && h.roll === d)[0];
      else if (d <= 3) s.homeland = "nilfgaard";
      else {
        const v = rollDie(10);
        s.homeland = Object.entries(HOMELANDS).find(([, h]) => h.vassal === v)[0];
      }
      ui.notifications.info(`Регион: d10 = ${regionRoll} → ${ORIGIN_REGIONS[s.origin].label}; родина: ${HOMELANDS[s.homeland].label}.`);
    }
    s.language = "";
    this.#pruneChoices();
    this.#saveAndRender();
  }

  /** Переброс строки: она бросается заново (в чат), зависящие от неё — следующими шагами. */
  static async #onReroll(event, target) {
    if (this.#lifepathBusy) return;
    this.#clearDependents(target.dataset.path);
    await this.#lifepathStep();
    this.#saveAndRender();
  }

  /** Весь путь заново: первый бросок сразу, остальные — по шагу. Поведение ведьмака сохраняется. */
  static async #onRerollAll() {
    const ok = await DialogV2.confirm({ classes: ["vedmak", "vedmak-dialog"], window: { title: "Жизненный путь" }, content: "<p>Перебросить весь жизненный путь?</p>" });
    if (!ok) return;
    const risks = Object.fromEntries(Object.entries(this.wiz.rolls).filter(([k]) => k.endsWith(".risk")));
    this.wiz.rolls = risks;
    await this.#lifepathStep();
    this.#saveAndRender();
  }

  static async #onLifepathStep() {
    await this.#lifepathStep();
    this.#saveAndRender();
  }

  /** Бросить раздел: броски карточки по одному (в чат, если не включён тихий режим). */
  static async #onLifepathSection() {
    if (this.#lifepathBusy) return;
    this.#lifepathBusy = true;
    try {
      await rollLifepathSection(this.wiz.rolls, this.#lifepathOpts, async res => {
        if (!this.wiz.quietLifepath) await postLifepathRolls(this.actor, res.rows, { roll: res.roll, name: this.wiz.name });
        this.#saveAndRender();
      });
    } finally {
      this.#lifepathBusy = false;
    }
    this.#saveAndRender();
  }

  /** Своё описание события: окно с текстом книги и полем для своего. */
  static async #onLifepathNote(event, target) {
    const entry = findEntry(this.#lifepath(), target.dataset.path);
    if (entry && await editLifepathNote(entry, this.wiz.notes)) this.#saveAndRender();
  }

  /** Добросить остаток пути разом (в чат одной карточкой, если не включён тихий режим). */
  static async #onLifepathRest() {
    if (this.#lifepathBusy) return;
    this.#lifepathBusy = true;
    try {
      const res = rollLifepathRest(this.wiz.rolls, this.#lifepathOpts);
      if (!this.wiz.quietLifepath) await postLifepathRolls(this.actor, res.rows, { name: this.wiz.name });
    } finally {
      this.#lifepathBusy = false;
    }
    this.#saveAndRender();
  }

  /** Девять бросков d10, 1 и 2 перебрасываются (стр. 47). */
  static #onRollStats() {
    const pool = [];
    while (pool.length < 9) {
      let v = rollDie(10);
      while (v < CREATION.rollRerollBelow) v = rollDie(10);
      pool.push(v);
    }
    pool.sort((a, b) => b - a);
    this.wiz.pool = pool;
    this.wiz.assign = {};
    this.#saveAndRender();
  }

  static #onResetStats() {
    for (const k of STAT_KEYS) this.wiz.stats[k] = 5;
    this.#saveAndRender();
  }

  /** Равномерно распределить оставшиеся очки профессии (44) по профессиональным навыкам до предела 6. */
  static #onDistributeProfSkills() {
    const prof = this.profession;
    if (!prof) return;
    const s = this.wiz;
    const keys = professionSkillKeys(prof, this.kit, s);
    const cap = CREATION.skillCapCreation ?? 6;
    const budget = CREATION.professionSkillPoints ?? 44;
    const hard = k => this.hardAtCreation(k);
    const stepCost = (k, v) => creationSkillCost(v + 1, hard(k)) - creationSkillCost(v, hard(k));
    const spent = () => keys.reduce((sum, k) => sum + creationSkillCost(s.profSkills[k] ?? 0, hard(k)), 0) + (s.defining || 0);

    // Гарантируем минимум 1 в определяющем и каждом профессиональном навыке, пока хватает бюджета
    if ((s.defining || 0) < 1 && spent() + 1 <= budget) s.defining = 1;
    for (const k of keys) {
      const cur = s.profSkills[k] ?? 0;
      if (cur < 1) {
        const c = stepCost(k, cur);
        if (spent() + c <= budget) s.profSkills[k] = 1;
      }
    }

    // Распределяем остаток равномерно, поднимая сначала навыки с наименьшим текущим уровнем
    const slots = [{ defining: true, key: null }, ...keys.map(key => ({ defining: false, key }))];
    const getVal = slot => (slot.defining ? (s.defining || 0) : (s.profSkills[slot.key] ?? 0));
    const getCost = slot => (slot.defining ? 1 : stepCost(slot.key, getVal(slot)));

    for (let guard = 0; guard < 200; guard++) {
      const left = budget - spent();
      if (left <= 0) break;
      const eligible = slots.filter(sl => getVal(sl) < cap && getCost(sl) <= left);
      if (!eligible.length) break;
      eligible.sort((a, b) => getVal(a) - getVal(b));
      const pick = eligible[0];
      if (pick.defining) s.defining = getVal(pick) + 1;
      else s.profSkills[pick.key] = getVal(pick) + 1;
    }
    this.#saveAndRender();
  }

  /** Переключатель кнопками (способ параметров, уровень игры, регион, родина, язык): поле и значение — в data-field / data-value. */
  static #onSetField(event, target) {
    this.#setField(target.dataset.field, target.dataset.value, target);
    this.#saveAndRender();
  }

  /** Ступенька «− / +» у числа: параметр, навык профессии, освоенный или определяющий навык. */
  static #onFieldStep(event, target) {
    const s = this.wiz;
    const field = target.dataset.field;
    // Очки кончились — «+» не срабатывает (кнопка уже погашена, но двойной клик успевает до перерисовки)
    if (Number(target.dataset.step) > 0 && !this.#canRaise(field)) return;
    const [group, key] = field.split(".");
    const current = field === "defining" ? s.defining
      : group === "stats" ? s.stats[key] : group === "profSkills" ? s.profSkills[key] ?? 0 : group === "pickup" ? s.pickup[key] ?? 0 : 0;
    this.#setField(field, current + Number(target.dataset.step), target);
    this.#saveAndRender();
  }

  /* ------------------------------ Лавка шага «Снаряжение» ------------------------------ */

  #shopItems = [];
  #shopUi = { query: "", cat: "", sub: "", afford: false, sort: "name", limit: SHOP_PAGE };

  #renderShopSubcats() {
    renderShopSubcats(this.element, this.#shopItems, this.#shopUi, () => this.#renderShopResults());
  }

  #renderShopResults({ keepScroll = false } = {}) {
    renderShopResults(this.element, {
      items: this.#shopItems, ui: this.#shopUi, wiz: this.wiz, race: this.race, lp: this.#lifepath(), keepScroll
    });
  }

  #updateShopUi() {
    this.#scheduleDraftSave();
    const lp = this.#lifepath();
    updateShopUi(this.element, {
      items: this.#shopItems, ui: this.#shopUi, wiz: this.wiz, race: this.race, lp, validation: this.#validate(lp)
    });
    const wt = this.element?.querySelector("[data-shop-weight]");
    if (wt) {
      const t = shopTotals(this.wiz, this.race, lp);
      wt.classList.toggle("off", t.maxWeight > 0 && t.weight > t.maxWeight);
      wt.innerHTML = `Нагрузка: <b>${t.weight}</b> / ${t.maxWeight} кг`;
      wt.dataset.tooltip = t.startWeight > 0
        ? `Стартовое снаряжение: ${t.startWeight} кг + покупки: ${t.shopWeight} кг`
        : "Вес снаряжения относительно предела (Тел × 10)";
    }
  }

  static #onShopAdd(event, target) {
    const item = this.#shopItems.find(x => x.uuid === target.dataset.uuid);
    if (!item) return;
    const add = Math.max(1, Number(target.dataset.step) || 1);
    const s = this.wiz;
    const have = s.shop.find(x => x.uuid === item.uuid);
    if (have) have.qty += add;
    else s.shop.push({ uuid: item.uuid, name: item.name, img: item.img, type: item.type, cost: item.cost, weight: item.weight, qty: add });
    this.#updateShopUi();
  }

  static #onShopQty(event, target) {
    const s = this.wiz;
    const have = s.shop.find(x => x.uuid === target.dataset.uuid);
    if (!have) return;
    have.qty += Number(target.dataset.step) || 0;
    if (have.qty <= 0) s.shop = s.shop.filter(x => x !== have);
    this.#updateShopUi();
  }

  static #onShopRemove(event, target) {
    const uuid = target.dataset.uuid;
    this.wiz.shop = this.wiz.shop.filter(x => x.uuid !== uuid);
    this.#updateShopUi();
  }

  static #onShopClear() {
    if (!this.wiz.shop.length) return;
    this.wiz.shop = [];
    this.#updateShopUi();
  }

  static #onShopMore() {
    this.#shopUi.limit += SHOP_PAGE;
    this.#renderShopResults({ keepScroll: true });
  }

  static async #onInspectItem(event, target) {
    event?.stopPropagation?.();
    const doc = await fromUuid(target.dataset.uuid);
    doc?.sheet?.render(true);
  }

  static #onUnpickMagic(event, target) {
    const uuid = target.dataset.uuid;
    this.wiz.magic = this.wiz.magic.filter(u => u !== uuid);
    this.#saveAndRender();
  }

  static async #onResetDraft() {
    const ok = await DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: "Сбросить черновик" },
      content: "<p>Очистить сохранённый прогресс мастера и начать создание персонажа заново?</p>"
    });
    if (!ok) return;
    await this.#clearDraft();
    this.wiz = this.#defaultWiz();
    this.appliedPreset = "";
    this.archetypeCat = "all";
    this.#raceQuery = ""; this.#profQuery = ""; this.#profFilter = "";
    this.#skillQuery = ""; this.#skillStat = ""; this.#magicFilter = {};
    this.#shopUi = { query: "", cat: "", sub: "", afford: false, sort: "name", limit: SHOP_PAGE };
    this.render();
  }

  static async #onRollMoney() {
    const prof = this.profession;
    if (!prof) return;
    // Обычно капитал × 2d6; со снаряжением школы — 1d6 × 10 (kit.moneyDice)
    const roll = await new Roll(this.kit.moneyDice ?? "2d6").evaluate();
    this.wiz.money = { dice: roll.dice[0].results.map(r => r.result), sum: roll.total, total: roll.total * this.kit.startingMoney };
    this.#saveAndRender();
  }

  /** Персонаж создаётся: второй щелчок по «Создать» не создаёт его дважды (две расы, двойное снаряжение). */
  #applyBusy = false;

  static async #onApply(event, target) {
    if (this.#applyBusy) return;
    this.#applyBusy = true;
    const button = target instanceof HTMLButtonElement ? target : null;
    if (button) button.disabled = true;
    try {
      await this.#apply();
    } finally {
      this.#applyBusy = false;
      if (button?.isConnected) button.disabled = false;
    }
  }

  async #apply() {
    const lp = this.#lifepath();
    const problems = this.#validate(lp);
    if (problems.summary) return ui.notifications.warn(problems.summary);
    const actor = this.actor;
    const preserveProgress = !!this.wiz.preserveProgress;
    const hasData = actor.items.size > 0 || Object.values(actor.system.skills).some(sk => sk.value > 0);
    if (hasData || actor.system.lifepath) {
      const ok = await DialogV2.confirm({
        classes: ["vedmak", "vedmak-dialog"],
        window: { title: "Создать персонажа" },
        content: replaceWarning(actor, { preserveProgress })
      });
      if (!ok) return;
    }
    // Прежний мастер писал путь в биографию. Теперь путь — в «Дневнике», но под ним мог остаться текст игрока:
    // биографию очищаем только с согласия
    let clearBio = false;
    if (GENERATED_BIO.test((actor.system.biography ?? "").trim())) {
      clearBio = await DialogV2.confirm({
        classes: ["vedmak", "vedmak-dialog"],
        window: { title: "Биография" },
        content: "<p>В биографии записан жизненный путь прежнего мастера создания. Теперь путь хранится в «Дневнике»"
          + " карточками, и в биографии он задвоится.</p><p>Очистить биографию? Если вы дописывали туда своё, нажмите"
          + " «Нет» — текст останется, лишнее уберёте сами.</p>"
      });
    }
    await applyCharacter(this, lp, { clearBio, preserveProgress });
    this.#draftApplied = true;
    await this.#clearDraft();
    ui.notifications.info(`Персонаж «${this.wiz.name}» создан.`);
    this.close();
    actor.sheet.render(true);
  }

  /* ------ доступ для функции применения ------ */
  get applyData() {
    const lp = this.#lifepath();
    return {
      state: this.wiz, race: this.race, profession: this.profession, kit: this.kit, lifepath: lp,
      stats: baseStats(this.wiz), statParts: statParts(this.race, lp),
      skills: finalSkills(this.wiz, this.isWitcher, this.nativeLanguageKey, lp),
      profKeys: professionSkillKeys(this.profession, this.kit, this.wiz),
      magic: chosenMagic(this.#magicGroups(), this.wiz),
      native: this.nativeLanguageKey
    };
  }
}
