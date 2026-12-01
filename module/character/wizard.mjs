// Мастер создания персонажа (корник стр. 20–71, 237–245):
// раса → происхождение → жизненный путь → профессия → параметры → навыки → магия → снаряжение → итог.

import { variantsOf, variantDefining, EASY_SKILL_RACES, EASY_SKILL_PROFESSIONS, START_MAGIC_ELEMENTS } from "../config/profession-variants.mjs";
import { STATS, STAT_POINT_BUY } from "../config/stats.mjs";
import { SKILLS } from "../config/skills.mjs";
import {
  HOMELANDS, ORIGIN_REGIONS, NATIVE_LANGUAGE_LEVEL, witcherSchools, CREATION, nativeLanguage,
  creationSkillCost, HEX_DANGER_LEVEL
} from "../config/character.mjs";
import { WEAPON_CATEGORIES, ARMOR_LOCATIONS, ARMOR_WEIGHT_CLASS, GEAR_CATEGORIES, AVAILABILITY } from "../config/items.mjs";
import { ALCHEMY_KINDS, COMPONENT_GROUPS, ENHANCEMENT_KINDS } from "../config/crafting.mjs";
import { levelLabel } from "../config/magic.mjs";
import {
  buildLifepath, clearRoll, dependents, choiceSkillOptions, rollDie, lifepathCards, setDecadeRisk, writeLifepath,
  rollLifepathStep, rollLifepathSection, rollLifepathRest, postLifepathRolls, editLifepathNote, findEntry, VAMPIRE_RACE, LIFEPATH_KINDS
} from "./lifepath.mjs";
import { chooseDetailSkills, removeRaceExtras } from "./race.mjs";
import { compareRu, plainText, normName, plural } from "../util.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

const STEPS = [
  { id: "race",       label: "Раса",           eyebrow: "кем родился" },
  { id: "origin",     label: "Происхождение",  eyebrow: "откуда родом" },
  { id: "lifepath",   label: "Жизненный путь", eyebrow: "что было до" },
  { id: "profession", label: "Профессия",      eyebrow: "ремесло жизни" },
  { id: "stats",      label: "Параметры",      eyebrow: "чем силён" },
  { id: "skills",     label: "Навыки",         eyebrow: "чему обучен" },
  { id: "magic",      label: "Магия",          eyebrow: "что подвластно" },
  { id: "gear",       label: "Снаряжение",     eyebrow: "что с собой" },
  { id: "summary",    label: "Итог",           eyebrow: "перед дорогой" }
];

const STAT_KEYS = Object.keys(STATS);

/** Подписи плашек фильтра магии: путь инвокации и стихия заклинания (PLAN 4.252). */
const BRANCH_LABELS = { druid: "Друид", preacher: "Проповедник" };
const ELEMENT_LABELS = { air: "Воздух", earth: "Земля", fire: "Огонь", water: "Вода", mixed: "Смешанная" };

/** Горные народы: родина по умолчанию — Махакам (краснолюды — корник, гномы, враны, боболаки — «Книга сказаний»). */
const MOUNTAIN_RACES = ["dwarf", "gnome", "vran", "bobolak"];

const signedNum = v => `${v > 0 ? "+" : "−"}${Math.abs(v)}`;

/** Поправка расы словами — биркой у героя: «+1 Реа», «Эмп не выше 6», «броня 4». */
const SECRET_AGENT = "secret-agent-leo";

/**
 * Годится ли профессия в Легенду тайного агента. По книге — любая, кроме уникальных и редких определяющих навыков
 * («Магические познания», «Подготовка ведьмака»): без самого агента, ведьмака и профессий с Энергией (маги, жрецы,
 * ведьмы, Исток).
 */
function coverAllowed(p) {
  return p.system.key !== SECRET_AGENT && p.system.key !== "witcher" && !(p.system.vigor > 0);
}

/**
 * Что мастер берёт у профессии: выбор навыков, снаряжение, капитал, определяющий навык. Тайный агент с Легендой
 * (PLAN 4.224) берёт по книге у профессии прикрытия: 4 навыка из её навыков, 4 предмета из её снаряжения, её капитал и
 * её определяющий навык как свой («Легенда»). Без Легенды — как есть у профессии.
 */
function professionKit(prof, cover, variant = "") {
  if (!prof) return null;
  const sys = prof.system;
  // Выбор профессии по книге (традиция ведьмы, предмет учёного, PLAN 4.251) — у агента с Легендой это выбор Легенды
  const chosen = variantDefining(cover ?? prof, variant);
  if (sys.key !== SECRET_AGENT || !cover) {
    return { skillChoices: sys.skillChoices, gearChoice: sys.gearChoice, gearFixed: sys.gearFixed,
      startingMoney: sys.startingMoney, definingSkill: chosen ?? sys.definingSkill, cover: null, variant: chosen ? variant : "" };
  }
  const c = cover.system;
  const own = new Set(sys.skills);
  const options = [...new Set([...c.skills, ...c.skillChoices.flatMap(x => x.options)])].filter(k => !own.has(k));
  const gear = [...new Set([...c.gearFixed, ...c.gearChoice.options])];
  return {
    skillChoices: [{ label: `Навыки Легенды — «${cover.name}» (выберите ${Math.min(4, options.length)})`, count: Math.min(4, options.length), options }],
    gearChoice: { count: Math.min(4, gear.length), options: gear },
    gearFixed: [],
    startingMoney: c.startingMoney,
    definingSkill: { ...(chosen ?? c.definingSkill), effect: `Легенда «${cover.name}» — определяющий навык прикрытия как свой. ${(chosen ?? c.definingSkill).effect ?? ""}`.trim() },
    cover, variant: chosen ? variant : ""
  };
}

function raceModLabel({ target, value }) {
  const [g, k] = String(target).split(".");
  if (g === "stats") return `${signedNum(value)} ${STATS[k]?.abbr ?? k}`;
  if (g === "skills") return `${signedNum(value)} ${SKILLS[k]?.label ?? k}`;
  if (g === "cap") return `${STATS[k]?.abbr ?? k} не выше ${value}`;
  if (g === "floor") return `${STATS[k]?.abbr ?? k} не ниже ${value}`;
  if (g === "armor") return `броня ${value}`;
  if (target === "bonus.enc") return `${signedNum(value)} к весу`;
  if (target === "melee.body") return `рукопашная: Тел ${signedNum(value)}`;
  return "";
}

/** Стартовая магия профессии словами: «5 заклинаний», «все базовые знаки». */
const QUOTA_WORDS = {
  spell: ["заклинание", "заклинания", "заклинаний"], invocation: ["инвокация", "инвокации", "инвокаций"],
  ritual: ["ритуал", "ритуала", "ритуалов"], hex: ["порча", "порчи", "порч"], sign: ["знак", "знака", "знаков"]
};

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
      lifepath: true, rolls: {}, notes: {}, lifepathKind: "", lifepathRegion: "",
      // Возраст 80 выставила раса «ведьмак», а не игрок: при смене расы вернём прежний (ageAuto — признак, ageBefore — прежний)
      ageAuto: false, ageBefore: null,
      professionUuid: "", coverUuid: "", variant: "", skillChoices: {},
      statMode: "points", level: "average",
      stats: Object.fromEntries(STAT_KEYS.map(k => [k, 5])),
      pool: [], assign: {},
      profSkills: {}, defining: 1, pickup: {},
      magic: [],
      money: null, gear: [],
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
    return { v: 1, savedAt: Date.now(), wiz: foundry.utils.deepClone(this.wiz) };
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
      rollOrigin: CharacterWizard.#onRollOrigin,
      reroll: CharacterWizard.#onReroll,
      rerollAll: CharacterWizard.#onRerollAll,
      lpStep: CharacterWizard.#onLifepathStep,
      lpSection: CharacterWizard.#onLifepathSection,
      lpRest: CharacterWizard.#onLifepathRest,
      lpNote: CharacterWizard.#onLifepathNote,
      rollStats: CharacterWizard.#onRollStats,
      resetStats: CharacterWizard.#onResetStats,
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
    if (this.data) return this.data;
    const docsOf = async type => {
      const out = [];
      for (const pack of game.packs.filter(p => p.documentName === "Item")) {
        const index = await pack.getIndex({ fields: ["type"] });
        if (!index.some(i => i.type === type)) continue;
        const docs = await pack.getDocuments({ type });
        out.push(...docs);
      }
      out.push(...game.items.filter(i => i.type === type));
      return out;
    };
    const magic = [];
    for (const pack of game.packs.filter(p => p.documentName === "Item")) {
      const index = await pack.getIndex({ fields: ["type", "system.kind", "system.level", "system.danger", "system.branch", "system.staCost", "system.source.book",
        "system.element", "system.description"] });
      for (const e of index) if (e.type === "spell") magic.push({ ...e, uuid: e.uuid ?? `Compendium.${pack.collection}.Item.${e._id}` });
    }
    for (const i of game.items.filter(i => i.type === "spell")) {
      magic.push({ _id: i.id, uuid: i.uuid, name: i.name, img: i.img, type: "spell", system: i.system });
    }
    const byName = (x, y) => compareRu(x.name, y.name);
    this.data = { races: (await docsOf("race")).sort(byName), professions: (await docsOf("profession")).sort(byName), magic };
    return this.data;
  }

  /** Товары лавки: всё с ценой из компендиумов снаряжения (кроме уникального и мутагенов), с характеристиками и подкатегориями. */
  #shopCache = null;
  async #shopIndex() {
    if (this.#shopCache) return this.#shopCache;
    const fields = [
      "type", "system.cost", "system.weight", "system.availability", "system.category", "system.kind",
      "system.group", "system.damage", "system.silverDamage", "system.accuracy", "system.hands",
      "system.range", "system.reliability.max", "system.isShield", "system.weightClass", "system.sp",
      "system.encumbrance", "system.toxicity", "system.effect", "system.focus", "system.description"
    ];
    const out = [];
    for (const pack of game.packs.filter(p => p.documentName === "Item")) {
      const index = await pack.getIndex({ fields });
      for (const e of index) {
        if (!SHOP_TYPES[e.type] || !(Number(e.system?.cost) > 0) || e.system?.availability === "unique") continue;
        if (e.type === "alchemical" && e.system?.kind === "mutagen") continue;
        const sys = e.system ?? {};
        const weight = Math.round((Number(sys.weight) || 0) * 100) / 100;
        const { sub, subLabel, meta } = describeShopItem(e.type, sys, weight);
        const avail = AVAILABILITY[sys.availability]?.label ?? "";
        const desc = plainText(sys.effect || sys.description || "").slice(0, 260);
        const search = `${e.name} ${subLabel} ${meta} ${desc}`.toLowerCase().replace(/ё/g, "е");
        out.push({
          uuid: e.uuid ?? `Compendium.${pack.collection}.Item.${e._id}`,
          name: e.name, img: e.img, type: e.type, cost: Number(sys.cost), weight,
          cat: SHOP_TYPES[e.type], sub, subLabel, meta, avail, desc, search,
          stackable: STACKABLE_TYPES.includes(e.type)
        });
      }
    }
    out.sort((a, b) => compareRu(a.name, b.name));
    this.#shopCache = out;
    return out;
  }

  /** Капитал, покупки и вес: бросок профессии + кроны жизненного пути, потрачено в лавке, осталось, вес покупок. */
  #shopTotals(lp) {
    const s = this.wiz;
    const budget = (s.money?.total ?? 0) + (lp.effects?.crowns ?? 0);
    const spent = s.shop.reduce((sum, x) => sum + x.cost * x.qty, 0);
    const weight = Math.round(s.shop.reduce((sum, x) => sum + (Number(x.weight) || 0) * x.qty, 0) * 100) / 100;
    const maxWeight = (this.#finalStats(lp).body || 0) * 10;
    const count = s.shop.reduce((sum, x) => sum + x.qty, 0);
    return { budget, spent, left: budget - spent, weight, maxWeight, count };
  }

  get race() { return this.data?.races.find(r => r.uuid === this.wiz.raceUuid) ?? null; }
  get profession() { return this.data?.professions.find(p => p.uuid === this.wiz.professionUuid) ?? null; }
  get isSecretAgent() { return this.profession?.system.key === SECRET_AGENT; }
  /** Легенда тайного агента — профессия прикрытия. */
  get cover() { return this.isSecretAgent ? this.data?.professions.find(p => p.uuid === this.wiz.coverUuid) ?? null : null; }
  /** Выбор навыков, снаряжение, капитал и определяющий навык — с Легендой у тайного агента. */
  get kit() { return professionKit(this.profession, this.cover, this.wiz.variant); }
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

  /** От чего зависит жизненный путь: ведьмак ли, возраст, регион, раса и выбранный путь из книг. */
  get #lifepathOpts() {
    const s = this.wiz;
    return { witcher: this.isWitcher, age: s.age, region: this.#lifepathRegion, race: this.raceKey, kind: s.lifepathKind || "", gender: s.gender,
      notes: s.notes };
  }

  /** Столбец таблиц обычного пути: выбранный на шаге жизненного пути или по региону происхождения. */
  get #lifepathRegion() {
    return this.wiz.lifepathRegion || this.wiz.origin || "north";
  }

  /** Варианты выбора «Таблицы» на шаге жизненного пути. */
  #lifepathTables() {
    const s = this.wiz, origin = s.origin || "north";
    const regular = [
      { key: "north", label: "Северянин", hint: "Королевства Севера" },
      { key: "nilfgaard", label: "Нильфгаардец", hint: "Империя" },
      { key: "elder", label: "Нелюдь", hint: "Земли Старших Народов" }
    ].map(r => ({ value: `regular:${r.key}`, label: `${r.label} — ${r.hint}${r.key === origin ? " · по происхождению" : ""}`,
      selected: !s.lifepathKind && r.key === this.#lifepathRegion }));
    const books = Object.entries(LIFEPATH_KINDS).map(([key, k]) => ({ value: key, label: k.label, selected: s.lifepathKind === key }));
    return [{ group: "Основная книга", options: regular }, { group: "Другие книги", options: books }];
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

  /** Следующий бросок пути — в чат. */
  async #lifepathStep() {
    if (this.#lifepathBusy) return;
    this.#lifepathBusy = true;
    try {
      const res = await rollLifepathStep(this.wiz.rolls, this.#lifepathOpts);
      if (res) await postLifepathRolls(this.actor, res.rows, { roll: res.roll, name: this.wiz.name });
    } finally {
      this.#lifepathBusy = false;
    }
  }

  /** Модификаторы параметров от расы и жизненного пути. */
  #statParts(lp) {
    const race = {}, caps = {}, floors = {};
    for (const { target, value } of this.race?.system.mods ?? []) {
      const [g, k] = target.split(".");
      if (g === "stats") race[k] = (race[k] ?? 0) + value;
      if (g === "cap") caps[k] = value;
      if (g === "floor") floors[k] = value;
    }
    const life = { ...(lp.effects?.statMods ?? {}) };
    if (lp.effects?.luck) life.luck = (life.luck ?? 0) + lp.effects.luck;
    return { race, life, caps, floors };
  }

  /** Базовые значения параметров (очки или распределённые броски). */
  #baseStats() {
    const s = this.wiz;
    if (s.statMode === "points") return { ...s.stats };
    return Object.fromEntries(STAT_KEYS.map(k => [k, s.pool[s.assign[k]] ?? 0]));
  }

  #finalStats(lp) {
    const base = this.#baseStats();
    const { race, life, caps, floors } = this.#statParts(lp);
    return Object.fromEntries(STAT_KEYS.map(k => {
      let v = base[k] + (race[k] ?? 0) + (life[k] ?? 0);
      if (caps[k] !== undefined) v = Math.min(v, caps[k]);
      if (floors[k] !== undefined) v = Math.max(v, floors[k]);
      return [k, Math.max(0, v)];
    }));
  }

  /** Навыки профессии: перечисленные и выбранные, без родного языка. */
  #professionSkillKeys() {
    const prof = this.profession;
    if (!prof) return [];
    const keys = [...prof.system.skills];
    this.kit.skillChoices.forEach((c, i) => {
      for (const k of this.wiz.skillChoices[i] ?? []) if (!keys.includes(k)) keys.push(k);
    });
    return keys;
  }

  get nativeLanguageKey() {
    if (this.isWitcher) return this.wiz.language || "langCommon";
    return this.wiz.language || nativeLanguage(this.wiz.homeland);
  }

  /** Бонусы жизненного пути и родины к навыкам (не выше предела при создании). */
  #skillBonuses(lp) {
    const out = {};
    const add = (k, n) => (out[k] = (out[k] ?? 0) + n);
    const home = HOMELANDS[this.wiz.homeland];
    if (home && !this.isWitcher) add(home.skill, 1);
    for (const [k, n] of Object.entries(lp.effects?.skills ?? {})) add(k, n);
    return out;
  }

  /** Итоговые значения навыков с учётом бонусов и выборов «+1 или новый +2». */
  #finalSkills(lp) {
    const s = this.wiz;
    const bonuses = this.#skillBonuses(lp);
    const values = {};
    for (const k of Object.keys(SKILLS)) values[k] = (s.profSkills[k] ?? 0) + (s.pickup[k] ?? 0);
    for (const [k, n] of Object.entries(bonuses)) values[k] = Math.min(CREATION.skillCapCreation, Math.max(values[k], values[k] + n));
    for (const choice of lp.effects?.skillChoices ?? []) {
      const key = s.rolls[choice.path];
      if (!key || !SKILLS[key]) continue;
      values[key] = values[key] > 0 ? Math.min(CREATION.skillCapCreation, values[key] + 1) : 2;
    }
    const native = this.nativeLanguageKey;
    if (native) values[native] = Math.max(values[native], NATIVE_LANGUAGE_LEVEL);
    return values;
  }

  /* ------------------------------ Контекст ------------------------------ */

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    await this.#loadData();
    const s = this.wiz;
    const lp = this.#lifepath();
    const race = this.race, prof = this.profession;
    const stepIndex = STEPS.findIndex(x => x.id === s.step);
    const validation = this.#validate(lp);

    // Тракт: под каждым шагом — что выбрано или что не так
    const noteFor = id => {
      if (id === "race" && race) return race.name;
      if (id === "origin" && this.isWitcher) return "ведьмачья школа";
      if (id === "origin" && HOMELANDS[s.homeland]) return HOMELANDS[s.homeland].label;
      if (id === "lifepath") return !s.lifepath ? "без жизненного пути" : !race ? "сначала раса" : lp.next ? "брошен не до конца" : "брошен";
      if (id === "profession" && prof) return prof.name;
      if (id === "magic" && prof && !this.#magicGroups().length) return "у профессии нет";
      return validation[id] ?? "готово";
    };
    // Путь без расы ещё не брошен — вешка не светлеет, хотя шаг и не помечен ошибкой
    const steps = STEPS.map((x, i) => ({ ...x, n: i + 1, active: x.id === s.step, problem: validation[x.id], note: noteFor(x.id),
      done: !validation[x.id] && !(x.id === "lifepath" && s.lifepath && !race) }));
    // Следующий шаг — подписью на кнопке «Далее» (магию без стартовой магии пропускаем)
    let nextStep = STEPS[stepIndex + 1];
    if (nextStep?.id === "magic" && !this.#magicGroups().length) nextStep = STEPS[stepIndex + 2];

    Object.assign(context, {
      state: s, stepIndex, isFirst: stepIndex === 0, isLast: stepIndex === STEPS.length - 1,
      steps, doneCount: steps.filter(x => x.done).length, step: { ...STEPS[stepIndex], n: stepIndex + 1 }, nextLabel: nextStep?.label ?? "",
      stepId: s.step, problem: validation[s.step], [`is_${s.step}`]: true,
      hideHero: s.step === "gear" || s.step === "summary",
      hasDraft: this.#hasDraft,
      race, profession: prof, isWitcher: this.isWitcher, isVampire: this.isVampire,
      // Дополнительные пути из книг — выбором на шаге жизненного пути (ведьмак и вампир пути не выбирают)
      // Таблицы жизненного пути — одним выбором: обычный путь корника по столбцу региона или путь из другой книги
      lifepathTables: this.#lifepathTables(),
      hero: this.#hero(lp, stepIndex)
    });

    if (s.step === "race") {
      // Чем раса ограничивает выбор профессии — строкой под карточкой
      const others = this.data.professions.filter(p => p.system.key !== "witcher");
      context.raceQuery = this.#raceQuery;
      context.races = this.data.races.map(r => {
        const key = r.system.key;
        const barred = others.filter(p => p.system.allowedRaces.length && !p.system.allowedRaces.includes(key)).map(p => p.name.toLowerCase());
        const limits = key === "witcher" ? "только профессия «Ведьмак»" : barred.length ? `не может быть: ${barred.join(", ")}` : "любая профессия";
        const blurb = plainText(r.system.description);
        return {
          uuid: r.uuid, name: r.name, img: r.img, selected: r.uuid === s.raceUuid,
          blurb, traits: r.system.traits, limits, limitBad: key === "witcher" || !!barred.length,
          search: `${r.name} ${blurb} ${r.system.traits.map(t => t.name).join(" ")}`.toLowerCase().replace(/ё/g, "е")
        };
      });
    }

    if (s.step === "origin") {
      context.origins = Object.entries(ORIGIN_REGIONS).map(([k, v]) => ({ key: k, label: v.label, selected: k === s.origin }));
      context.homelands = Object.entries(HOMELANDS)
        .filter(([, h]) => !s.origin || h.region === s.origin)
        .map(([k, h]) => ({ key: k, name: h.label, skill: SKILLS[h.skill].label, region: ORIGIN_REGIONS[h.region]?.label ?? "",
          label: `${h.label} (+1 ${SKILLS[h.skill].label})`, selected: k === s.homeland }));
      context.languages = ["langCommon", "langElder", "langDwarven"].map(k => ({
        key: k, label: SKILLS[k].label, short: SKILLS[k].label.replace(/^Язык:\s*/i, ""), selected: k === this.nativeLanguageKey
      }));
      context.homelandInfo = HOMELANDS[s.homeland];
      context.homelandSkill = context.homelandInfo ? SKILLS[context.homelandInfo.skill].label : "";
      context.originHint = this.raceKey === "elf" ? "Эльфы родом из земель Старших Народов (Доль Блатанна)."
        : this.raceKey === "dwarf" ? "Краснолюды родом из земель Старших Народов (Махакам)."
        : this.raceKey === "gnome" ? "Гномы живут общинами в Махакаме и горах Тир Тохаир."
        : ["vran", "bobolak"].includes(this.raceKey) ? "Враны и боболаки держатся горных общин Старших Народов; по умолчанию — Махакам."
        : this.raceKey === "halfling" ? "Низушки живут общинами в землях Севера, Империи, Доль Блатанны и Махакама."
        : "Люди: нечётный результат d10 — Королевства Севера, чётный — Империя Нильфгаард.";
    }

    if (s.step === "lifepath") {
      context.lifepathCards = lifepathCards(lp.sections, { editable: true, action: "reroll", nextAction: "lpStep", sectionAction: "lpSection", noteAction: "lpNote" });
      context.lifepathNext = lp.next;
      context.lifeChoices = (lp.effects?.skillChoices ?? []).map(c => ({
        ...c, options: choiceSkillOptions(c).map(o => ({ ...o, selected: s.rolls[c.path] === o.value }))
      }));
      context.effectsSummary = this.#effectsSummary(lp.effects);
    }

    if (s.step === "profession") {
      context.profQuery = this.#profQuery;
      context.profFilter = this.#profFilter;
      context.professions = this.data.professions.map(p => {
        // Ведьмаку — только профессия «Ведьмак» (PLAN 4.79): запрет в обе стороны, как при переносе на лист
        const allowed = (!p.system.allowedRaces.length || !this.raceKey || p.system.allowedRaces.includes(this.raceKey))
          && (this.raceKey !== "witcher" || p.system.key === "witcher");
        const branches = (p.system.branches ?? []).map(b => b.name).filter(Boolean).slice(0, 3);
        const book = p.system.source?.book ?? "";
        return {
          uuid: p.uuid, name: p.name, img: p.img, selected: p.uuid === s.professionUuid, allowed,
          vigor: p.system.vigor, hasMagic: p.system.vigor > 0,
          defining: p.system.definingSkill.name, definingStat: STATS[p.system.definingSkill.stat]?.abbr ?? "",
          branches, book, money: `${p.system.startingMoney} × 2d6`,
          search: `${p.name} ${p.system.definingSkill.name} ${branches.join(" ")} ${book}`.toLowerCase().replace(/ё/g, "е"),
          lock: allowed ? "" : this.raceKey === "witcher" && p.system.key !== "witcher" ? "ведьмаку — только «Ведьмак»"
            : p.system.allowedRaces.length === 1 ? "только ведьмаку" : "недоступно расе"
        };
      });
      if (prof) {
        const q = prof.system.magicQuota ?? {};
        const kit = this.kit;
        context.profInfo = {
          description: prof.system.description,
          defining: kit.definingSkill,
          definingStat: STATS[kit.definingSkill.stat]?.label,
          definingAbbr: STATS[kit.definingSkill.stat]?.abbr,
          // Тайный агент: Легенда — профессия прикрытия (её навыки, снаряжение, капитал, определяющий навык)
          covers: this.isSecretAgent ? this.data.professions.filter(coverAllowed).map(p => ({ uuid: p.uuid, name: p.name,
            selected: p.uuid === s.coverUuid })) : null,
          cover: kit.cover ? { name: kit.cover.name, img: kit.cover.img, money: kit.startingMoney, gearCount: kit.gearChoice.count } : null,
          variant: this.variants ? { label: this.variants.label, prompt: this.variants.prompt, hint: this.variants.hint,
            about: this.variants.options.find(o => o.key === s.variant)?.about ?? "",
            options: this.variants.options.map(o => ({ key: o.key, label: o.stat ? `${o.label} (${STATS[o.stat]?.abbr})` : o.label, selected: o.key === s.variant })) } : null,
          skills: prof.system.skills.map(k => SKILLS[k]?.label ?? k).join(", "),
          skillList: prof.system.skills.map(k => SKILLS[k]?.label ?? k),
          money: kit.startingMoney,
          magic: prof.system.magicAbilities,
          quota: [
            ...(q.allBasicSigns ? [{ n: "все", label: "базовые знаки" }] : []),
            ...Object.entries(QUOTA_WORDS).filter(([k]) => q[k] > 0).map(([k, w]) => ({ n: q[k], label: plural(q[k], ...w) }))
          ],
          branches: prof.system.branches.map(b => ({ name: b.name, abilities: b.abilities.map(a => a.name).join(" → "),
            list: b.abilities.map(a => a.name) })),
          choices: kit.skillChoices.map((c, i) => ({
            label: c.label, count: c.count, index: i,
            options: c.options.filter(k => k !== this.nativeLanguageKey).map(k => ({
              key: k, label: SKILLS[k]?.label ?? k, checked: (s.skillChoices[i] ?? []).includes(k),
              taken: prof.system.skills.includes(k)
            }))
          }))
        };
      }
    }

    if (s.step === "stats") {
      const { race: rm, life } = this.#statParts(lp);
      const base = this.#baseStats();
      const final = this.#finalStats(lp);
      const budget = STAT_POINT_BUY[s.level]?.points ?? 60;
      const spent = STAT_KEYS.reduce((sum, k) => sum + (s.stats[k] || 0), 0);
      context.levels = Object.entries(STAT_POINT_BUY).map(([k, v]) => ({ key: k, label: `${v.label} (${v.points})`, short: v.label,
        points: v.points, selected: k === s.level }));
      context.isPoints = s.statMode === "points";
      context.statRows = STAT_KEYS.map(k => {
        const mods = [rm[k] ? `раса ${signedNum(rm[k])}` : "", life[k] ? `путь ${signedNum(life[k])}` : ""].filter(Boolean).join(" · ");
        return {
          key: k, label: STATS[k].label, abbr: STATS[k].abbr, about: STATS[k].about, base: base[k], race: rm[k] ?? 0, life: life[k] ?? 0,
          final: s.statMode === "random" && s.assign[k] === undefined ? "·" : final[k], mods,
          minOff: base[k] <= CREATION.statMin, maxOff: !this.#canRaise(`stats.${k}`),
          poolOptions: s.pool.map((v, i) => ({ index: i, value: v, selected: s.assign[k] === i,
            used: Object.entries(s.assign).some(([sk, idx]) => idx === i && sk !== k) }))
        };
      });
      context.budget = budget; context.spent = spent; context.remaining = budget - spent;
      context.preview = this.#derivedPreview(final, lp);
      context.witcherNote = this.isWitcher ? "Ведьмак: −4 к Эмп (не ниже 1, не выше 6), +1 к Реа и Лвк (могут быть больше 10)." : "";
    }

    if (s.step === "skills") {
      const final = this.#finalStats(lp);
      const profKeys = this.#professionSkillKeys();
      const bonuses = this.#skillBonuses(lp);
      const native = this.nativeLanguageKey;
      const profSpent = profKeys.reduce((sum, k) => sum + creationSkillCost(s.profSkills[k] ?? 0, this.hardAtCreation(k)), 0) + (s.defining || 0);
      const pickupBudget = final.int + final.ref;
      const pickupSpent = Object.entries(s.pickup).reduce((sum, [k, v]) => sum + creationSkillCost(v || 0, this.hardAtCreation(k)), 0);
      const finalSkills = this.#finalSkills(lp);
      const cap = CREATION.skillCapCreation;
      const stepCost = (k, v) => creationSkillCost(v + 1, this.hardAtCreation(k)) - creationSkillCost(v, this.hardAtCreation(k));
      const profLeft = CREATION.professionSkillPoints - profSpent;
      const pickupLeft = pickupBudget - pickupSpent;
      context.definingSkill = prof ? { name: this.kit.definingSkill.name, stat: STATS[this.kit.definingSkill.stat]?.abbr, value: s.defining,
        minOff: s.defining <= 1, maxOff: s.defining >= cap || profLeft < 1 } : null;
      context.profSkillRows = profKeys.map(k => {
        const v = s.profSkills[k] ?? 0;
        return {
          key: k, label: SKILLS[k].label, stat: STATS[SKILLS[k].stat].abbr, difficult: this.hardAtCreation(k),
          value: v, bonus: bonuses[k] ?? 0, final: finalSkills[k], native: k === native,
          minOff: v <= 1, maxOff: v >= cap || stepCost(k, v) > profLeft
        };
      });
      context.pickupRows = Object.entries(SKILLS).filter(([k]) => !profKeys.includes(k)).map(([k, def]) => {
        const v = s.pickup[k] ?? 0;
        return {
          key: k, label: def.label, statKey: def.stat, stat: STATS[def.stat].abbr, difficult: this.hardAtCreation(k),
          value: v, bonus: bonuses[k] ?? 0, final: finalSkills[k], native: k === native,
          search: `${def.label} ${STATS[def.stat].abbr} ${STATS[def.stat].label}`.toLowerCase().replace(/ё/g, "е"),
          minOff: !(v > 0), maxOff: v >= cap || stepCost(k, v) > pickupLeft
        };
      });
      const statSet = new Set(context.pickupRows.map(r => r.statKey));
      context.skillStatFilters = [
        { key: "", label: "Все", on: !this.#skillStat },
        ...STAT_KEYS.filter(k => statSet.has(k)).map(k => ({ key: k, label: STATS[k].abbr, on: this.#skillStat === k })),
        { key: "__used", label: "Вложенные", on: this.#skillStat === "__used" }
      ];
      context.skillQuery = this.#skillQuery;
      Object.assign(context, {
        profSpent, profBudget: CREATION.professionSkillPoints, profRemaining: CREATION.professionSkillPoints - profSpent,
        pickupBudget, pickupSpent, pickupRemaining: pickupBudget - pickupSpent, cap: CREATION.skillCapCreation,
        nativeLabel: SKILLS[native]?.label,
        easySkills: this.easySkills ? `${this.race && EASY_SKILL_RACES.includes(this.raceKey) ? this.race.name : this.profession?.name}: при создании сложные навыки стоят как простые.` : ""
      });
    }

    if (s.step === "magic") {
      context.magicGroups = this.#magicGroups().map((g, gi) => {
        const f = this.#magicFilter[gi] ?? {};
        const facet = (key, labels) => {
          const keys = [...new Set(g.items.map(i => i[key]).filter(Boolean))];
          return keys.length > 1 ? [{ key: "", label: "все", on: !f[key] }, ...keys.sort(compareRu).map(k => ({ key: k, label: labels?.[k] ?? k, on: f[key] === k }))] : null;
        };
        const chosenItems = g.items.filter(i => s.magic.includes(i.uuid));
        return {
          ...g, gi, chosen: chosenItems.length, chosenItems, full: !g.auto && chosenItems.length >= g.count,
          onlyPicked: !!f.onlyPicked,
          items: g.items.map(i => ({ ...i, checked: g.auto || s.magic.includes(i.uuid) })),
          // Фильтр — когда выбирать есть из чего
          filter: !g.auto && g.items.length > 8 ? { q: f.q ?? "", books: facet("book"), branches: g.kind === "invocation" ? facet("branch", BRANCH_LABELS) : null,
            elements: g.kind === "spell" ? facet("element", ELEMENT_LABELS) : null } : null
        };
      });
    }

    if (s.step === "gear" && prof) {
      const kit = this.kit;
      context.gearOptions = kit.gearChoice.options.map(name => ({ name, checked: s.gear.includes(name) }));
      context.gearCount = kit.gearChoice.count;
      context.gearDone = s.gear.length === kit.gearChoice.count;
      context.gearFixed = kit.gearFixed;
      context.gearCover = kit.cover?.name ?? "";
      context.lifeItems = lp.effects?.items ?? [];
      context.moneyBase = kit.startingMoney;
      context.lifeCrowns = lp.effects?.crowns ?? 0;
      // Лавка: индекс кэшируется, каталог и корзина обновляются на месте без перерисовки окна
      this.#shopItems = await this.#shopIndex();
      // Дозаполним вес в старых черновиках корзины
      for (const b of s.shop) {
        if (b.weight === undefined) b.weight = this.#shopItems.find(x => x.uuid === b.uuid)?.weight ?? 0;
      }
      const t = this.#shopTotals(lp);
      const counts = { "": this.#shopItems.length };
      for (const x of this.#shopItems) counts[x.cat] = (counts[x.cat] ?? 0) + 1;
      const pct = t.budget > 0 ? Math.min(100, Math.round((t.spent / t.budget) * 100)) : 0;
      context.shop = {
        ...t, over: t.left < 0, pct,
        cats: [
          { key: "", label: "Все", count: counts[""] ?? 0 },
          ...Object.entries(SHOP_CATS).map(([key, label]) => ({ key, label, count: counts[key] ?? 0 }))
        ],
        basket: s.shop.map(x => ({ ...x, sum: x.cost * x.qty })),
        query: this.#shopQuery, cat: this.#shopCat, sub: this.#shopSub,
        afford: this.#shopAfford, sort: this.#shopSort
      };
    }

    if (s.step === "summary") {
      context.summary = this.#summary(lp, validation);
    }
    return context;
  }

  /** Группы стартовой магии по квоте профессии. */
  /** Стартовая магия профессии — считается один раз на профессию: список сотен заклинаний не меняется. */
  #magicCache = null;

  #magicGroups() {
    const prof = this.profession;
    if (!prof) return [];
    const extra = this.wiz.lifepath ? this.#lifepath().effects?.spells : null;
    const key = JSON.stringify(extra ?? null);
    if (this.#magicCache?.prof === prof && this.#magicCache.key === key) return this.#magicCache.groups;
    const groups = this.#buildMagicGroups(prof, extra);
    this.#magicCache = { prof, key, groups };
    return groups;
  }

  #buildMagicGroups(prof, extra = null) {
    const q = prof.system.magicQuota;
    const all = this.data.magic;
    const levelOf = e => {
      const sys = e.system ?? {};
      if (sys.kind === "hex") return HEX_DANGER_LEVEL[String(sys.danger ?? "").toLowerCase()] ?? sys.level;
      return sys.level;
    };
    // Для фильтра шага (PLAN 4.252): книга, путь инвокации, стихия; описание — подсказкой
    const row = e => ({ uuid: e.uuid, name: e.name, img: e.img, level: levelLabel(e.system.kind, e.system.level), cost: e.system.staCost,
      search: e.name.toLowerCase(), book: e.system.source?.book ?? "", branch: e.system.branch ?? "", element: e.system.element ?? "",
      about: plainText(e.system.description ?? e.system.effect ?? "").slice(0, 320) });
    const pick = (kind, level = "novice") => all.filter(e => e.system?.kind === kind && levelOf(e) === level)
      .map(row).sort((a, b) => compareRu(a.name, b.name));
    const groups = [];
    // «Все базовые знаки» ведьмака — пять знаков корника, а не знаки фанатских книг того же уровня
    if (q.allBasicSigns) groups.push({ kind: "sign", label: "Все базовые знаки", count: 0, auto: true,
      items: pick("sign").filter(i => all.find(e => e.uuid === i.uuid)?.system?.source?.book === "Корник") });
    const labels = { spell: "Заклинания новичка", invocation: "Инвокации новичка", ritual: "Ритуалы новичка", hex: "Порча низкой опасности", sign: "Знаки" };
    const only = START_MAGIC_ELEMENTS[prof.system.key] ?? {};
    for (const kind of ["spell", "invocation", "ritual", "hex", "sign"]) {
      if (!(q[kind] > 0)) continue;
      // Стихия по книге (золотой дракон — огонь): только она, стихия — в подписи группы
      const items = only[kind] ? pick(kind).filter(i => only[kind].includes(i.element)) : pick(kind);
      const label = only[kind] ? `${labels[kind]}: ${only[kind].map(e => ELEMENT_LABELS[e]?.toLowerCase() ?? e).join(", ")}` : labels[kind];
      groups.push({ kind, label, count: q[kind], auto: false, items });
    }
    // Путь мага «Тома Хаоса»: заклинания сверх квоты (lifepath.mjs, effects.spells)
    if (extra) {
      if (extra.novice) {
        const g = groups.find(x => x.kind === "spell");
        if (g) { g.count += extra.novice; g.label = `${g.label} (+${extra.novice} из жизненного пути)`; }
        else groups.push({ kind: "spell", label: "Заклинания новичка (жизненный путь)", count: extra.novice, auto: false, items: pick("spell") });
      }
      if (extra.journeyman) groups.push({ kind: "spell", key: "lpJourneyman", label: "Заклинание подмастерья (жизненный путь)",
        count: extra.journeyman, auto: false, items: pick("spell", "journeyman") });
      const named = extra.named.map(n => all.find(e => e.name === n && e.system?.kind)).filter(Boolean).map(row);
      if (named.length) groups.push({ kind: "lifepath", label: "Из жизненного пути", count: 0, auto: true, items: named });
      for (const c of extra.choice) {
        const items = c.names.map(n => all.find(e => e.name === n && e.system?.kind)).filter(Boolean).map(row);
        if (items.length) groups.push({ kind: "lifepath", label: c.label, count: Math.min(c.count, items.length), auto: false, items });
      }
    }
    return groups;
  }

  /** Выбранная магия без повторов: заклинание из пути может стоять и в группе профессии. */
  #chosenMagic() {
    const list = this.#magicGroups().flatMap(g => g.items.filter(i => g.auto || this.wiz.magic.includes(i.uuid)));
    return [...new Map(list.map(i => [i.uuid, i])).values()];
  }

  /** Что не так на каждом шаге (пусто — всё в порядке). */
  #validate(lp) {
    const s = this.wiz;
    const out = {};
    const race = this.race, prof = this.profession;
    if (!race) out.race = "Выберите расу.";
    if (!this.isWitcher && !s.homeland) out.origin = "Выберите родину.";
    if (!prof) out.profession = "Выберите профессию.";
    else {
      const allowed = prof.system.allowedRaces;
      if (race && allowed.length && !allowed.includes(race.system.key)) out.profession = `${prof.name} недоступен для расы «${race.name}».`;
      else if (race?.system.key === "witcher" && prof.system.key !== "witcher") out.profession = "Ведьмаку доступна только профессия «Ведьмак».";
      if (this.isSecretAgent && !this.cover) out.profession ??= "Тайный агент: выберите Легенду — профессию, которой он притворяется.";
      if (this.variants && !this.kit.variant) out.profession ??= `${this.variants.label}: выберите.`;
      this.kit.skillChoices.forEach((c, i) => {
        if ((s.skillChoices[i] ?? []).length !== c.count) out.profession ??= `${c.label}: выбрано ${(s.skillChoices[i] ?? []).length} из ${c.count}.`;
      });
    }
    if (s.statMode === "points") {
      const spent = STAT_KEYS.reduce((sum, k) => sum + (s.stats[k] || 0), 0);
      const budget = STAT_POINT_BUY[s.level]?.points ?? 60;
      if (spent !== budget) out.stats = `Распределено ${spent} очков из ${budget}.`;
      if (STAT_KEYS.some(k => s.stats[k] < CREATION.statMin || s.stats[k] > CREATION.statCap)) out.stats = "Параметр — от 1 до 10.";
    } else if (s.pool.length !== 9) out.stats = "Бросьте кости параметров.";
    else if (STAT_KEYS.some(k => s.assign[k] === undefined)) out.stats = "Распределите все результаты бросков.";
    else if (new Set(Object.values(s.assign)).size !== 9) out.stats = "Каждый результат можно использовать один раз.";
    if (prof) {
      const keys = this.#professionSkillKeys();
      const spent = keys.reduce((sum, k) => sum + creationSkillCost(s.profSkills[k] ?? 0, this.hardAtCreation(k)), 0) + (s.defining || 0);
      // Профессия без списка навыков (из модуля, где книги нет — «Крестьянин», «Аристократ»): все очки в один навык
      // не вложить, так что проверяется только определяющий; остальное ведущий доберёт по книге
      const listed = prof.system.skills.length || this.kit.skillChoices.length;
      // Навыков так мало, что бюджет не вместить даже на максимуме («Тайный агент»: остальное даёт его «легенда»
      // по книге) — как без списка: не больше бюджета, остальное ведущий доберёт по книге
      const cap = CREATION.skillCapCreation ?? 6;
      const reachable = keys.reduce((sum, k) => sum + creationSkillCost(cap, this.hardAtCreation(k)), 0) + cap;
      const exact = listed && reachable >= CREATION.professionSkillPoints;
      if (keys.some(k => (s.profSkills[k] ?? 0) < 1) || s.defining < 1) out.skills = "В каждый навык профессии — хотя бы 1 очко.";
      else if (exact && spent !== CREATION.professionSkillPoints) out.skills = `Навыки профессии: потрачено ${spent} из ${CREATION.professionSkillPoints}.`;
      else if (!exact && spent > CREATION.professionSkillPoints) out.skills = `Навыки профессии: потрачено ${spent} из ${CREATION.professionSkillPoints}.`;
      const final = this.#finalStats(lp);
      const pickupSpent = Object.entries(s.pickup).reduce((sum, [k, v]) => sum + creationSkillCost(v || 0, this.hardAtCreation(k)), 0);
      if (!out.skills && pickupSpent > final.int + final.ref) out.skills = `Освоенные навыки: потрачено ${pickupSpent} из ${final.int + final.ref}.`;
      for (const g of this.#magicGroups()) {
        if (g.auto) continue;
        const n = g.items.filter(i => s.magic.includes(i.uuid)).length;
        if (n !== g.count) { out.magic = `${g.label}: выбрано ${n} из ${g.count}.`; break; }
      }
      if (s.money === null) out.gear = "Бросьте начальный капитал.";
      else if (this.#shopTotals(lp).left < 0) out.gear = `Покупки дороже капитала на ${-this.#shopTotals(lp).left} крон.`;
      else if (s.gear.length !== this.kit.gearChoice.count && this.kit.gearChoice.options.length) {
        out.gear = `Снаряжение: выбрано ${s.gear.length} из ${this.kit.gearChoice.count}.`;
      }
    } else {
      out.skills = out.magic = out.gear = "Сначала выберите профессию.";
    }
    if (s.lifepath && race && lp.next) out.lifepath = "Жизненный путь брошен не до конца.";
    for (const k of Object.keys(out)) if (!out[k]) delete out[k];
    const blocking = ["race", "origin", "lifepath", "profession", "stats", "skills", "magic", "gear"].find(k => out[k]);
    if (blocking) out.summary = `Не завершён шаг «${STEPS.find(x => x.id === blocking).label}».`;
    return out;
  }

  #effectsSummary(fx) {
    if (!fx) return [];
    const lines = [];
    if (fx.crowns) lines.push(`+${fx.crowns} крон`);
    if (fx.reputation) lines.push(`+${fx.reputation} к репутации`);
    if (fx.luck) lines.push(`+${fx.luck} к Удаче`);
    if (fx.hpBonus) lines.push(`${fx.hpBonus} ПЗ навсегда`);
    if (fx.staBonus) lines.push(`${fx.staBonus} Вын навсегда`);
    if (fx.vigorBonus) lines.push(`${fx.vigorBonus} к Энергии`);
    if (fx.feared) lines.push("социальный статус: опасение");
    if (fx.definingBonus) lines.push(`+${fx.definingBonus} к определяющему навыку`);
    for (const [k, v] of Object.entries(fx.statMods)) if (v) lines.push(`${v > 0 ? "+" : ""}${v} к ${STATS[k].abbr}`);
    for (const [k, v] of Object.entries(fx.skills)) lines.push(`+${v} к навыку «${SKILLS[k].label}»`);
    for (const [k, v] of Object.entries(fx.skillMods)) lines.push(`${v} к навыку «${SKILLS[k].label}»`);
    if (fx.school) lines.push(witcherSchools()[fx.school]?.label ?? fx.school);
    if (fx.beast) lines.push(`Шкала Зверя на старте: ${fx.beast}`);
    if (fx.vampireRole) lines.push(`роль: ${this.race?.system.roles?.find(r => r.key === fx.vampireRole)?.name ?? fx.vampireRole}`);
    if (fx.addictions.length) lines.push(`зависимость (${fx.addictions.length})`);
    for (const i of fx.items) lines.push(`предмет: ${i}`);
    for (const n of fx.notes) lines.push(n);
    return lines;
  }

  /** Производные по итоговым параметрам: ПЗ, Вын, Уст, Отдых, Бег, Вес, Реш. */
  #derivedPreview(final, lp) {
    const bw = Math.floor((final.body + final.will) / 2);
    return [
      { label: "ПЗ", value: bw * 5 + (lp.effects?.hpBonus ?? 0) }, { label: "Вын", value: bw * 5 + (lp.effects?.staBonus ?? 0) },
      { label: "Уст", value: Math.min(10, bw) }, { label: "Отдых", value: bw },
      { label: "Бег", value: final.spd * 3 }, { label: "Вес", value: final.body * 10 },
      { label: "Реш", value: Math.floor((final.will + final.int) / 2) * 5 }
    ];
  }

  /** Герой справа от шагов: арт профессии или расы, имя, кто он, девять параметров клеймами, поправки расы. */
  #hero(lp, stepIndex) {
    const s = this.wiz;
    const race = this.race, prof = this.profession;
    const final = this.#finalStats(lp);
    const unset = k => s.statMode === "random" && s.assign[k] === undefined;
    const statsStep = STEPS.findIndex(x => x.id === "stats");
    return {
      art: prof?.img || race?.img || (this.actor?.img && !this.actor.img.includes("mystery-man") ? this.actor.img : ""),
      name: s.name || "Без имени",
      line: race ? `${race.name} · ${prof?.name ?? "профессия не выбрана"}` : "раса не выбрана",
      sub: [s.gender, s.age ? `${s.age} ${plural(s.age, "год", "года", "лет")}` : ""].filter(Boolean).join(" · "),
      stats: STAT_KEYS.map(k => ({ k: STATS[k].abbr, title: STATS[k].label, v: unset(k) ? "·" : final[k], dim: unset(k) || stepIndex < statsStep })),
      note: stepIndex < statsStep ? "Параметры — на пятом шаге; поправки расы уже учтены." : "",
      mods: (race?.system.mods ?? []).map(raceModLabel).filter(Boolean)
    };
  }

  #summary(lp, validation = {}) {
    const s = this.wiz;
    const prof = this.profession;
    const final = this.#finalStats(lp);
    const skills = this.#finalSkills(lp);
    const totals = this.#shopTotals(lp);
    const money = totals.left;
    const magicChosen = this.#chosenMagic();
    const moneyDetail = [
      s.money ? `старт ${s.money.total}` : "",
      lp.effects?.crowns ? `+ путь ${lp.effects.crowns}` : "",
      totals.spent ? `− лавка ${totals.spent}` : ""
    ].filter(Boolean).join(" ");
    const pendingSteps = STEPS.filter(x => x.id !== "summary" && validation[x.id])
      .map(x => ({ id: x.id, label: x.label, problem: validation[x.id] }));
    const shopList = s.shop.map(x => ({ label: x.qty > 1 ? `${x.name} ×${x.qty}` : x.name, img: x.img, cost: x.cost * x.qty }));
    const startGear = [...(this.kit?.gearFixed ?? []), ...s.gear, ...(lp.effects?.items ?? [])];
    return {
      art: prof?.img || this.race?.img || (this.actor?.img && !this.actor.img.includes("mystery-man") ? this.actor.img : ""),
      line: [this.race?.name, prof?.name, s.gender, s.age ? `${s.age} ${plural(s.age, "год", "года", "лет")}` : "",
        HOMELANDS[s.homeland]?.label].filter(Boolean).join(" · "),
      derived: this.#derivedPreview(final, lp),
      skillList: Object.entries(skills).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || compareRu(SKILLS[a[0]].label, SKILLS[b[0]].label))
        .map(([k, v]) => ({ n: SKILLS[k].label, v })),
      magicList: magicChosen.map(i => ({ n: i.name, img: i.img })),
      gearList: startGear,
      shopList,
      definingName: this.kit?.definingSkill.name ?? "", definingValue: prof ? s.defining + (lp.effects?.definingBonus ?? 0) : 0,
      moneyDetail,
      pendingSteps,
      name: s.name, race: this.race?.name, profession: this.cover ? `${prof.name} (Легенда: ${this.cover.name})`
        : this.kit?.variant ? `${prof.name} (${this.variants?.options.find(o => o.key === s.variant)?.label})` : prof?.name, age: s.age, gender: s.gender,
      homeland: HOMELANDS[s.homeland]?.label ?? "—",
      stats: STAT_KEYS.map(k => ({ abbr: STATS[k].abbr, value: final[k] })),
      skills: Object.entries(skills).filter(([, v]) => v > 0).map(([k, v]) => `${SKILLS[k].label} ${v}`).join(", "),
      defining: prof ? `${this.kit.definingSkill.name} ${s.defining + (lp.effects?.definingBonus ?? 0)}` : "",
      money,
      gear: startGear.join(", "),
      magic: this.#chosenMagic().map(i => i.name).join(", "),
      // Предметы жизненного пути уже показаны в startGear — не дублируем их здесь
      effects: this.#effectsSummary(lp.effects).filter(line => !line.startsWith("предмет: "))
    };
  }

  /* ------------------------------ Ввод и клиентские фильтры ------------------------------ */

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

  _onRender(context, options) {
    super._onRender(context, options);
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
        this.#shopQuery = shopSearch.value;
        this.#shopLimit = SHOP_PAGE;
        this.#renderShopResults();
      });
      const clearBtn = this.element.querySelector("[data-shop-clear-q]");
      clearBtn?.addEventListener("click", () => {
        this.#shopQuery = "";
        shopSearch.value = "";
        this.#shopLimit = SHOP_PAGE;
        this.#renderShopResults();
        shopSearch.focus();
      });
      for (const el of this.element.querySelectorAll("[data-shop-cat]")) {
        el.addEventListener("click", () => {
          const next = el.dataset.shopCat ?? "";
          this.#shopCat = this.#shopCat === next && next !== "" ? "" : next;
          this.#shopSub = "";
          this.#shopLimit = SHOP_PAGE;
          for (const c of this.element.querySelectorAll("[data-shop-cat]")) c.classList.toggle("on", c.dataset.shopCat === this.#shopCat);
          this.#renderShopSubcats();
          this.#renderShopResults();
        });
      }
      const affordBtn = this.element.querySelector("[data-shop-afford]");
      affordBtn?.addEventListener("click", () => {
        this.#shopAfford = !this.#shopAfford;
        affordBtn.classList.toggle("on", this.#shopAfford);
        this.#shopLimit = SHOP_PAGE;
        this.#renderShopResults();
      });
      const sortSel = this.element.querySelector("[data-shop-sort]");
      sortSel?.addEventListener("change", () => {
        this.#shopSort = sortSel.value;
        this.#renderShopResults();
      });
      this.#renderShopSubcats();
      this.#renderShopResults();
    }

    for (const el of this.element.querySelectorAll("[data-field]")) {
      el.addEventListener("change", event => {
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
   * (снят с выбора, сменилась профессия), пропадают: проверка шага считает только навыки профессии, а итог
   * сложил бы их как бесплатные. Освоенные очки у навыка, ставшего навыком профессии, тоже пропадают:
   * в списке освоенных его уже нет, а бюджет Инт + Реа они ели бы дальше.
   */
  #pruneSkills() {
    const s = this.wiz;
    const keys = new Set(this.#professionSkillKeys());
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
    this.#pruneChoices();
    this.#saveAndRender();
  }

  static #onPickProfession(event, target) {
    if (target.classList.contains("disabled")) return;
    this.#setProfession(target.dataset.uuid);
    this.#saveAndRender();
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
    const ok = await DialogV2.confirm({ window: { title: "Жизненный путь" }, content: "<p>Перебросить весь жизненный путь?</p>" });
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

  /** Бросить раздел: броски карточки по одному — каждый в чат и сразу на экран. */
  static async #onLifepathSection() {
    if (this.#lifepathBusy) return;
    this.#lifepathBusy = true;
    try {
      await rollLifepathSection(this.wiz.rolls, this.#lifepathOpts, async res => {
        await postLifepathRolls(this.actor, res.rows, { roll: res.roll, name: this.wiz.name });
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

  /** Добросить остаток пути разом — все броски одной карточкой в чат. */
  static async #onLifepathRest() {
    if (this.#lifepathBusy) return;
    this.#lifepathBusy = true;
    try {
      const res = rollLifepathRest(this.wiz.rolls, this.#lifepathOpts);
      await postLifepathRolls(this.actor, res.rows, { name: this.wiz.name });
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

  /** Переключатель кнопками (способ параметров, уровень игры, регион, родина, язык): поле и значение — в data-field / data-value. */
  static #onSetField(event, target) {
    this.#setField(target.dataset.field, target.dataset.value, target);
    this.#saveAndRender();
  }

  /** Ступенька «− / +» у числа: параметр, навык профессии, освоенный или определяющий навык. */
  /**
   * Можно ли поднять поле на 1: предел значения и оставшиеся очки (параметры по очкам, навыки профессии
   * с определяющим, освоенные — Инт + Реа). Сложный навык стоит 2 очка за уровень.
   */
  #canRaise(field) {
    const s = this.wiz;
    const [group, key] = field.split(".");
    const cap = CREATION.skillCapCreation;
    const next = (k, v) => creationSkillCost(v + 1, this.hardAtCreation(k)) - creationSkillCost(v, this.hardAtCreation(k));
    if (group === "stats") {
      if ((s.stats[key] ?? 0) >= CREATION.statCap) return false;
      if (s.statMode !== "points") return true;
      const spent = STAT_KEYS.reduce((sum, k) => sum + (s.stats[k] || 0), 0);
      return spent < (STAT_POINT_BUY[s.level]?.points ?? 60);
    }
    if (group === "profSkills" || field === "defining") {
      const v = field === "defining" ? s.defining : s.profSkills[key] ?? 0;
      if (v >= cap) return false;
      const spent = this.#professionSkillKeys().reduce((sum, k) => sum + creationSkillCost(s.profSkills[k] ?? 0, this.hardAtCreation(k)), 0)
        + (s.defining || 0);
      return spent + (field === "defining" ? 1 : next(key, v)) <= CREATION.professionSkillPoints;
    }
    if (group === "pickup") {
      const v = s.pickup[key] ?? 0;
      if (v >= cap) return false;
      const final = this.#finalStats(this.#lifepath());
      const spent = Object.entries(s.pickup).reduce((sum, [k, x]) => sum + creationSkillCost(x || 0, this.hardAtCreation(k)), 0);
      return spent + next(key, v) <= final.int + final.ref;
    }
    return true;
  }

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

  /** Лавка: поиск, раздел, подраздел, «По карману», сортировка — всё на месте без перерисовки окна. */
  #shopItems = [];
  #shopQuery = "";
  #shopCat = "";
  #shopSub = "";
  #shopAfford = false;
  #shopSort = "name";
  #shopLimit = SHOP_PAGE;

  #renderShopSubcats() {
    const box = this.element?.querySelector("[data-shop-subcats]");
    if (!box) return;
    if (!this.#shopCat) { box.innerHTML = ""; box.hidden = true; return; }
    const map = new Map();
    for (const x of this.#shopItems) {
      if (x.cat !== this.#shopCat || !x.sub) continue;
      const rec = map.get(x.sub) ?? { sub: x.sub, label: x.subLabel, count: 0 };
      rec.count += 1;
      map.set(x.sub, rec);
    }
    const list = [...map.values()].sort((a, b) => compareRu(a.label, b.label));
    if (list.length <= 1) { box.innerHTML = ""; box.hidden = true; return; }
    const esc = v => foundry.utils.escapeHTML(String(v ?? ""));
    box.hidden = false;
    box.innerHTML = `<button type="button" class="shop-sub${!this.#shopSub ? " on" : ""}" data-shop-sub="">Все</button>`
      + list.map(s => `<button type="button" class="shop-sub${this.#shopSub === s.sub ? " on" : ""}" data-shop-sub="${esc(s.sub)}">${esc(s.label)} <em>${s.count}</em></button>`).join("");
    for (const btn of box.querySelectorAll("[data-shop-sub]")) {
      btn.addEventListener("click", () => {
        this.#shopSub = btn.dataset.shopSub ?? "";
        this.#shopLimit = SHOP_PAGE;
        for (const b of box.querySelectorAll("[data-shop-sub]")) b.classList.toggle("on", b === btn);
        this.#renderShopResults();
      });
    }
  }

  #filteredShopItems(left) {
    const q = this.#shopQuery.trim().toLowerCase().replace(/ё/g, "е");
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const list = this.#shopItems.filter(x => {
      if (this.#shopCat && x.cat !== this.#shopCat) return false;
      if (this.#shopSub && x.sub !== this.#shopSub) return false;
      if (this.#shopAfford && x.cost > left) return false;
      if (terms.length && !terms.every(t => x.search.includes(t))) return false;
      return true;
    });
    if (this.#shopSort === "cheap") list.sort((a, b) => a.cost - b.cost || compareRu(a.name, b.name));
    else if (this.#shopSort === "dear") list.sort((a, b) => b.cost - a.cost || compareRu(a.name, b.name));
    else list.sort((a, b) => compareRu(a.name, b.name));
    return list;
  }

  #renderShopResults({ keepScroll = false } = {}) {
    const box = this.element?.querySelector("[data-shop-results]");
    if (!box) return;
    const prevScroll = keepScroll ? box.scrollTop : 0;
    const left = this.#shopTotals(this.#lifepath()).left;
    const all = this.#filteredShopItems(left);
    const hits = all.slice(0, this.#shopLimit);
    const more = all.length - hits.length;
    const inCart = new Map(this.wiz.shop.map(x => [x.uuid, x.qty]));
    const esc = v => foundry.utils.escapeHTML(String(v ?? ""));

    const countEl = this.element?.querySelector("[data-shop-found]");
    if (countEl) countEl.textContent = `Найдено: ${all.length}`;
    const clearQ = this.element?.querySelector("[data-shop-clear-q]");
    if (clearQ) clearQ.hidden = !this.#shopQuery;

    if (!hits.length) {
      box.innerHTML = `<p class="hint shop-empty">${this.#shopAfford && left <= 0
        ? "Кроны закончились — снимите фильтр «По карману» или уберите лишнее из корзины."
        : "Ничего не нашлось — измените запрос или фильтр."}</p>`;
      return;
    }

    box.innerHTML = hits.map(x => {
      const qty = inCart.get(x.uuid) ?? 0;
      const dear = x.cost > left;
      const tip = [
        `${x.name} — ${x.cost} крон${dear ? " (не хватает крон)" : ""}`,
        x.meta,
        x.avail ? `Доступность: ${x.avail}` : "",
        x.desc
      ].filter(Boolean).join("\n");
      return `<div class="shop-row${dear ? " dear" : ""}${qty ? " in-cart" : ""}">
        <button type="button" class="shop-item" data-action="shopAdd" data-uuid="${esc(x.uuid)}" data-tooltip="${esc(tip)}">
          <img src="${esc(x.img)}" alt="" loading="lazy">
          <span class="shop-info">
            <span class="nm">${esc(x.name)}</span>
            ${x.meta ? `<span class="shop-meta">${esc(x.meta)}</span>` : ""}
          </span>
          ${qty ? `<span class="shop-badge" title="Уже в корзине">×${qty}</span>` : ""}
          <b class="shop-price">${x.cost}</b>
        </button>
        ${x.stackable ? `<button type="button" class="shop-act x5" data-action="shopAdd" data-uuid="${esc(x.uuid)}" data-step="5" data-tooltip="Добавить сразу 5 шт. (${x.cost * 5} кр.)">+5</button>` : ""}
        <button type="button" class="shop-act eye" data-action="inspectItem" data-uuid="${esc(x.uuid)}" data-tooltip="Открыть карточку предмета"><i class="fa-solid fa-eye"></i></button>
      </div>`;
    }).join("") + (more > 0 ? `<button type="button" class="shop-more" data-action="shopMore">Показать ещё (осталось ${more})</button>` : "");

    if (keepScroll) box.scrollTop = prevScroll;
  }

  /** Обновить корзину, бюджет, вес, подвал и каталог на месте — без полной перерисовки и без сброса прокрутки. */
  #updateShopUi() {
    this.#scheduleDraftSave();
    const lp = this.#lifepath();
    const t = this.#shopTotals(lp);
    const over = t.left < 0;
    const pct = t.budget > 0 ? Math.min(100, Math.round((t.spent / t.budget) * 100)) : 0;
    const esc = v => foundry.utils.escapeHTML(String(v ?? ""));

    const bud = this.element?.querySelector("[data-shop-budget]");
    if (bud) {
      bud.classList.toggle("off", over);
      bud.innerHTML = `осталось <b>${t.left}</b> из ${t.budget} крон`;
    }
    const bar = this.element?.querySelector("[data-shop-bar]");
    if (bar) {
      bar.style.width = `${pct}%`;
      bar.classList.toggle("over", over);
    }
    const wt = this.element?.querySelector("[data-shop-weight]");
    if (wt) {
      wt.classList.toggle("off", t.maxWeight > 0 && t.weight > t.maxWeight);
      wt.innerHTML = `Вес покупок: <b>${t.weight}</b> / ${t.maxWeight} кг`;
    }
    const bHead = this.element?.querySelector("[data-shop-basket-head]");
    if (bHead) {
      bHead.innerHTML = `<span class="cap">Корзина${t.count ? ` · ${t.count} шт. · ${t.spent} кр.` : ""}</span>`
        + (this.wiz.shop.length ? `<button type="button" class="shop-clear" data-action="shopClear" data-tooltip="Убрать всё из корзины">Очистить</button>` : "");
    }
    const bList = this.element?.querySelector("[data-shop-basket]");
    if (bList) {
      bList.innerHTML = this.wiz.shop.length ? this.wiz.shop.map(x => `<div class="shop-line">
        <img src="${esc(x.img)}" alt="">
        <a class="nm" data-action="inspectItem" data-uuid="${esc(x.uuid)}" data-tooltip="Открыть карточку">${esc(x.name)}</a>
        <span class="qty">
          <a class="mini" data-action="shopQty" data-uuid="${esc(x.uuid)}" data-step="-1" aria-label="Меньше"><i class="fa-solid fa-minus"></i></a>
          <b>${x.qty}</b>
          <a class="mini" data-action="shopQty" data-uuid="${esc(x.uuid)}" data-step="1" aria-label="Больше"><i class="fa-solid fa-plus"></i></a>
        </span>
        <span class="sum">${x.cost * x.qty}</span>
        <a class="mini del" data-action="shopRemove" data-uuid="${esc(x.uuid)}" data-tooltip="Убрать из корзины"><i class="fa-solid fa-trash"></i></a>
      </div>`).join("") : `<div class="shop-basket-empty"><i class="fa-solid fa-bag-shopping"></i><p>Корзина пуста.<br>Нажмите на товар слева, чтобы добавить его, или на <i class="fa-solid fa-eye"></i> для просмотра карточки.</p></div>`;
    }

    // Обновить подвал и вешку шага «Снаряжение» без полной перерисовки
    const validation = this.#validate(lp);
    const problem = validation.gear;
    const footer = this.element?.querySelector(".wizard-footer");
    const statusEl = footer?.firstElementChild;
    if (statusEl) {
      if (problem) {
        statusEl.className = "problem";
        statusEl.textContent = problem;
      } else {
        statusEl.className = "ok";
        statusEl.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10.5l4 4 8-9"/></svg>Шаг заполнен`;
      }
    }
    const wp = this.element?.querySelector('.wp[data-step="gear"]');
    if (wp) {
      wp.classList.toggle("problem", !!problem);
      wp.classList.toggle("done", !problem);
      const note = wp.querySelector(".wp-note");
      if (note) note.textContent = problem ?? "готово";
    }

    this.#renderShopResults({ keepScroll: true });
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
    this.#shopLimit += SHOP_PAGE;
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
      window: { title: "Сбросить черновик" },
      content: "<p>Очистить сохранённый прогресс мастера и начать создание персонажа заново?</p>"
    });
    if (!ok) return;
    await this.#clearDraft();
    this.wiz = this.#defaultWiz();
    this.#raceQuery = ""; this.#profQuery = ""; this.#profFilter = "";
    this.#skillQuery = ""; this.#skillStat = ""; this.#magicFilter = {};
    this.#shopQuery = ""; this.#shopCat = ""; this.#shopSub = ""; this.#shopAfford = false;
    this.render();
  }

  static async #onRollMoney() {
    const prof = this.profession;
    if (!prof) return;
    const roll = await new Roll("2d6").evaluate();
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
    const hasData = actor.items.size > 0 || Object.values(actor.system.skills).some(sk => sk.value > 0);
    if (hasData || actor.system.lifepath) {
      const ok = await DialogV2.confirm({
        window: { title: "Создать персонажа" },
        content: replaceWarning(actor)
      });
      if (!ok) return;
    }
    // Прежний мастер писал путь в биографию. Теперь путь — в «Дневнике», но под ним мог остаться текст игрока:
    // биографию очищаем только с согласия
    let clearBio = false;
    if (GENERATED_BIO.test((actor.system.biography ?? "").trim())) {
      clearBio = await DialogV2.confirm({
        window: { title: "Биография" },
        content: "<p>В биографии записан жизненный путь прежнего мастера создания. Теперь путь хранится в «Дневнике»"
          + " карточками, и в биографии он задвоится.</p><p>Очистить биографию? Если вы дописывали туда своё, нажмите"
          + " «Нет» — текст останется, лишнее уберёте сами.</p>"
      });
    }
    await applyCharacter(this, lp, { clearBio });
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
      stats: this.#baseStats(), statParts: this.#statParts(lp), skills: this.#finalSkills(lp),
      profKeys: this.#professionSkillKeys(), magic: this.#chosenMagic(),
      native: this.nativeLanguageKey
    };
  }
}

/* ----------------------------- Применение ----------------------------- */

/** Найти предмет снаряжения по названию в компендиумах; иначе — простой предмет. */
/**
 * Стартовое снаряжение профессий названо не так, как в таблицах снаряжения: «Метательные ножи ×5» — это пять
 * метательных ножей, «Арбалет и арбалетные болты ×20» — арбалет и двадцать болтов.
 */
const GEAR_ALIASES = {
  "метательные ножи": [["Метательный нож", null]],
  "дневник с замком": [["Дневник/гроссбух", 1]],
  "дневник": [["Дневник/гроссбух", 1]],
  "свечи": [["Свечи (х5)", q => Math.ceil(q / 5)]],
  "небольшой сундук": [["Деревянный сундук", 1]],
  "фляга с выпивкой": [["Бурдюк", 1]],
  "одеяло": [["Походная постель", 1]],
  "арбалет и арбалетные болты": [["Арбалет", 1], ["Стандартные боеприпасы", null]],
  "мул и повозка с товарами на 1000 крон": [["Мул", 1], ["Повозка", 1]],
  "формула эликсира": [["Формула эликсира (на выбор)", null]],
  "формула масла": [["Формула масла (на выбор)", null]],
  "формула отвара": [["Формула отвара (на выбор)", null]],
  // Профессии дополнений и фанатских книг: другое написание того же предмета или два предмета в одной строке
  "короткий лук и стрелы": [["Короткий лук", 1], ["Стандартные боеприпасы", 10]],
  "длинный лук и стрелы": [["Длинный лук", 1], ["Стандартные боеприпасы", 10]],
  "арбалет и 20 болтов": [["Арбалет", 1], ["Стандартные боеприпасы", 20]],
  "арбалет и 10 болтов": [["Арбалет", 1], ["Стандартные боеприпасы", 10]],
  "лошадь и седло": [["Лошадь", 1], ["Седло", 1]],
  "лошадь с седлом": [["Лошадь", 1], ["Седло", 1]],
  "10 серебряных боеприпасов": [["Серебряный боеприпас", 10]],
  "капюшон верденского лучника": [["Лёгкий подшлемник", 1]],
  "капюшон вердэнского лучника": [["Лёгкий подшлемник", 1]],
  "тонфхельм": [["Салад с бувигером", 1]],
  "топфхельм": [["Салад с бувигером", 1]],
  "усиленный гамбезон": [["Укреплённый гамбезон", 1]],
  "эльфийский мессер": [["Эльфский мессер", 1]],
  "перемётная сумка": [["Перемётная сума", null]],
  "заплечная сумка": [["Наплечная сумка", null]],
  "песочные часы": [["Песочные часы (час)", null]],
  "колода гвинта": [["Колода для гвинта", null]],
  "святой символ": [["Священный символ", null]],
  "бурдюк с водой": [["Бурдюк", null]],
  "факелы": [["Факел", null]],
  "кровесвёртывающий порошок": [["Кровосвёртывающий порошок", null]],
  // Табака отдельным предметом в таблицах нет; «Ещё одно пиво» — шутка «Крестьянина», второе пиво
  "трубка и табак": [["Трубка", 1]],
  "ещё одно пиво": [["Пиво", 1]],
  "спальник": [["Походная постель", 1]],
  "журнал": [["Дневник/гроссбух", 1]],
  "набор алхимика": [["Инструменты алхимика", 1]],
  "маленький сундук": [["Деревянный сундук", 1]],
  "фляжка со спиртным": [["Бурдюк", 1]],
  "лампа": [["Фонарь", 1]],
  // Формула «Эликсир живучести» и в компендиуме даёт «Зелье живучести» («Фургончик Родольфа»)
  "эликсир живучести": [["Зелье живучести", null]]
};

/** Имя для сравнения: без регистра, «ё» как «е». */
const ALIASES_NORM = Object.fromEntries(Object.entries(GEAR_ALIASES).map(([k, v]) => [normName(k), v]));

export async function itemsForLabel(label) {
  const qty = Number(label.match(/[×x]\s*(\d+)\s*$/)?.[1] ?? 1);
  const name = label.replace(/\s*[×x]\s*\d+\s*$/, "").trim();
  const alias = ALIASES_NORM[normName(name)];
  if (!alias) {
    const found = await itemByName(name, qty, { strict: true });
    if (found) return [found];
    // «Эсбода (меч)» — пояснение в скобках; «Нож и точильный камень» — два предмета в одной строке
    const bare = name.replace(/\s*\([^)]*\)\s*$/, "");
    if (bare !== name) { const b = await itemByName(bare, qty, { strict: true }); if (b) return [b]; }
    const pair = name.split(/\s+и\s+/);
    if (pair.length === 2) {
      const both = await Promise.all(pair.map(n => itemByName(n.charAt(0).toUpperCase() + n.slice(1), 1, { strict: true })));
      if (both.every(Boolean)) return both;
    }
    return [await itemByName(name, qty)];
  }
  const out = [];
  for (const [n, q] of alias) out.push(await itemByName(n, typeof q === "function" ? q(qty) : q ?? qty));
  return out;
}

const PHYSICAL_TYPES = new Set(["weapon", "armor", "gear", "alchemical", "component", "enhancement"]);
let physicalPackCache = null;

/** Карта физических предметов компендиумов по нормированному имени (строится один раз за сессию). */
async function physicalPackIndex() {
  if (physicalPackCache) return physicalPackCache;
  const map = new Map();
  for (const pack of game.packs.filter(p => p.documentName === "Item")) {
    const index = await pack.getIndex({ fields: ["type"] });
    for (const e of index) {
      if (!PHYSICAL_TYPES.has(e.type)) continue;
      const key = normName(e.name);
      if (!map.has(key)) map.set(key, { pack, id: e._id });
    }
  }
  physicalPackCache = map;
  return map;
}

/** Предмет по имени из компендиумов или мира; strict — null вместо простого предмета-заглушки. */
async function itemByName(name, qty = 1, { strict = false } = {}) {
  const lower = normName(name);
  const hit = (await physicalPackIndex()).get(lower);
  if (hit) {
    const doc = await hit.pack.getDocument(hit.id);
    if (doc) {
      const data = doc.toObject();
      delete data._id;
      // У боеприпасов в компендиуме пачка по 10 — берём ровно нужное число штук
      if (qty > 1 || data.system.category === "ammo") data.system.quantity = qty;
      return data;
    }
  }
  const world = game.items.find(i => normName(i.name) === lower && PHYSICAL_TYPES.has(i.type));
  if (world) {
    const data = world.toObject();
    delete data._id;
    if (qty > 1) data.system.quantity = qty;
    return data;
  }
  if (strict) return null;
  return { name, type: "gear", system: { quantity: qty, category: "general" } };
}

/**
 * Что мастер заменит у уже заполненного персонажа — словами и с нынешними значениями, чтобы повторный
 * мастер не обнулял кроны и О.У молча.
 */
function replaceWarning(actor) {
  const sys = actor.system;
  const esc = foundry.utils.escapeHTML;
  const lines = [`параметры, навыки, раса и профессия${sys.lifepath ? ", жизненный путь в «Дневнике»" : ""}`];
  lines.push(`кроны (сейчас ${sys.money?.crowns ?? 0}) — на стартовый капитал и кроны жизненного пути`);
  const ip = sys.improvementPoints ?? {};
  lines.push(`О.У обнулятся: сейчас ${ip.value ?? 0}, всего получено ${ip.total ?? 0}`);
  lines.push(`репутация (сейчас ${sys.reputation?.value ?? 0}) — на итог жизненного пути`);
  lines.push(`токсичность (сейчас ${sys.toxicity?.value ?? 0}) и адреналин обнулятся, зависимости — по жизненному пути`);
  lines.push("постоянные бонусы ПЗ, Вын и Энергии, поправки эффекта «Жизненный путь»");
  const oldMagic = actor.itemTypes.spell?.filter(i => i.getFlag("vedmak", "wizardMagic")) ?? [];
  if (oldMagic.length) lines.push(`стартовая магия прежней профессии: ${oldMagic.map(i => esc(i.name)).join(", ")}`);
  // Магия без метки мастера (стартовая, добавленная до метки, или изученная позже) не удаляется: если среди неё есть
  // стартовая магия прежней профессии, её придётся убрать самим. Одноимённая магия новой профессии получит метку.
  if (actor.itemTypes.profession?.length) {
    const kept = actor.itemTypes.spell?.filter(i => !i.getFlag("vedmak", "wizardMagic")) ?? [];
    if (kept.length) {
      const names = kept.slice(0, 12).map(i => esc(i.name)).join(", ") + (kept.length > 12 ? ` и ещё ${kept.length - 12}` : "");
      lines.push(`магия без метки мастера останутся: ${names} (если это стартовая магия прежней профессии, уберите её сами; одноимённая магия новой профессии получит метку и уйдёт при следующем запуске мастера)`);
    }
  }
  return `<p>У персонажа «${esc(actor.name)}» мастер заменит:</p><ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul>`
    + "<p>Остальные предметы останутся. Стартовое снаряжение, которое у персонажа уже есть (то же название и тип),"
    + " второй раз не добавится. Продолжить?</p>";
}

/** Биография, которую прежний мастер создания собирал из жизненного пути. */
const GENERATED_BIO = /^<h3>(Семья|Школа и испытания)(<\/h3>| — )/;

/** Лавка мастера: какие типы предметов продаются и под каким разделом. */
const SHOP_PAGE = 120;
const SHOP_CATS = { weapon: "Оружие", armor: "Броня", gear: "Снаряжение", alchemical: "Алхимия", component: "Компоненты", enhancement: "Усиления" };
const SHOP_TYPES = { weapon: "weapon", armor: "armor", gear: "gear", alchemical: "alchemical", component: "component", enhancement: "enhancement" };

const ARMOR_SUBS = { head: "Голова", torso: "Туловище", legs: "Ноги", shield: "Щиты", other: "Прочее" };

/** Подкатегория и краткая строка характеристик товара для лавки мастера. */
function describeShopItem(type, sys, weight) {
  const parts = [];
  let sub = "";
  let subLabel = "";
  if (type === "weapon") {
    sub = sys.category || "other";
    subLabel = WEAPON_CATEGORIES[sub] ?? "Оружие";
    parts.push(subLabel);
    if (sys.damage) parts.push(`Урон ${sys.damage}${sys.silverDamage ? ` / сер. ${sys.silverDamage}` : ""}`);
    if (sys.accuracy) parts.push(`Точн ${sys.accuracy > 0 ? "+" : ""}${sys.accuracy}`);
    if (sys.hands) parts.push(`${sys.hands}р`);
    if (sys.range) parts.push(sys.range);
  } else if (type === "armor") {
    const sp = sys.sp ?? {};
    const vals = Object.entries(sp).filter(([, v]) => Number(v?.max) > 0);
    if (sys.isShield) {
      sub = "shield";
      subLabel = ARMOR_SUBS.shield;
      parts.push(subLabel);
      const rel = Number(sys.reliability?.max) || 0;
      if (rel) parts.push(`Над ${rel}`);
    } else {
      const locs = vals.map(([k]) => k);
      sub = locs.includes("torso") ? "torso" : locs.includes("head") ? "head" : (locs.includes("rightLeg") || locs.includes("leftLeg")) ? "legs" : "other";
      subLabel = ARMOR_SUBS[sub];
      const maxSp = vals.length ? Math.max(...vals.map(([, v]) => Number(v.max) || 0)) : 0;
      const wc = ARMOR_WEIGHT_CLASS[sys.weightClass] ?? "";
      if (wc) parts.push(`${wc} · ${subLabel.toLowerCase()}`);
      else parts.push(subLabel);
      if (maxSp) parts.push(`ПБ ${maxSp}`);
    }
    if (Number(sys.encumbrance) > 0) parts.push(`Сков ${sys.encumbrance}`);
  } else if (type === "alchemical") {
    sub = sys.kind || "preparation";
    subLabel = ALCHEMY_KINDS[sub] ?? "Алхимия";
    parts.push(subLabel);
    if (Number(sys.toxicity) > 0) parts.push(`Токс ${sys.toxicity}%`);
    if (sys.effect) parts.push(plainText(sys.effect).slice(0, 56));
  } else if (type === "gear") {
    sub = sys.category || "general";
    subLabel = GEAR_CATEGORIES[sub] ?? "Снаряжение";
    parts.push(subLabel);
    if (Number(sys.focus) > 0) parts.push(`Фокус ${sys.focus}`);
    else if (sys.effect) parts.push(plainText(sys.effect).slice(0, 56));
  } else if (type === "component") {
    sub = sys.group || "materials";
    subLabel = COMPONENT_GROUPS[sub] ?? "Компоненты";
    parts.push(subLabel);
  } else if (type === "enhancement") {
    sub = sys.kind || "armor";
    subLabel = ENHANCEMENT_KINDS[sub] ?? "Усиление";
    parts.push(subLabel);
    if (Number(sys.sp) > 0) parts.push(`+${sys.sp} ПБ`);
    else if (sys.effect) parts.push(plainText(sys.effect).slice(0, 56));
  }
  if (weight > 0) parts.push(`${weight} кг`);
  return { sub, subLabel, meta: parts.join(" · ") };
}

/** Предметы, у которых есть число штук: докладываются до нужного (остальные при повторе пропускаются). */
const STACKABLE_TYPES = ["gear", "component", "alchemical"];

async function applyCharacter(wizard, lp, { clearBio = false } = {}) {
  const { state: s, race, profession, kit, stats, skills, profKeys, magic, native } = wizard.applyData;
  const actor = wizard.actor;
  const fx = lp.effects ?? { crowns: 0, reputation: 0, luck: 0, hpBonus: 0, staBonus: 0, vigorBonus: 0, feared: false,
    skills: {}, skillChoices: [], statMods: {}, skillMods: {}, definingBonus: 0, items: [], addictions: [], notes: [], school: "" };

  // Старые раса и профессия; клыки и эффекты черт прежней расы — вместе с ней
  const oldRace = actor.itemTypes.race[0];
  if (oldRace) await removeRaceExtras(actor, oldRace);
  // Стартовая магия прежнего мастера (помечена флагом) уходит вместе с профессией; изученное позже — остаётся
  const old = actor.items.filter(i => ["race", "profession"].includes(i.type)
    || (i.type === "spell" && i.getFlag("vedmak", "wizardMagic"))).map(i => i.id);
  if (old.length) await actor.deleteEmbeddedDocuments("Item", old);
  const oldEffects = actor.effects.filter(e => e.getFlag("vedmak", "lifepath")).map(e => e.id);
  if (oldEffects.length) await actor.deleteEmbeddedDocuments("ActiveEffect", oldEffects);

  // Жизненный путь в биографию
  // У высшего вампира вместо стиля и ценностей — «Характер»: черта характера и что он ценит, ненавидит, как пьёт кровь
  const vampChar = lp.sections.find(x => x.title === "Характер")?.entries ?? [];
  const style = lp.sections.find(x => x.title === "Личный стиль")?.entries
    ?? (vampChar.length ? [{ text: "" }, vampChar[0]] : []);
  const values = lp.sections.find(x => x.title === "Ценности")?.entries
    ?? vampChar.slice(1).map(e => ({ text: `${e.label.toLowerCase()}: ${e.text}` }));
  const styleText = i => style[i]?.text ?? "";
  // Жизненный путь хранится бросками и показывается карточками в «Дневнике»; биография остаётся свободным текстом.
  const lifepath = s.lifepath && lp.sections.length
    ? writeLifepath({ rolls: s.rolls, witcher: race?.system.key === "witcher", age: s.age, region: s.lifepathRegion || s.origin || "north", race: race?.system.key ?? "",
      kind: s.lifepathKind || "", gender: s.gender, notes: s.notes })
    : "";

  const update = {
    name: s.name || actor.name,
    "system.details.age": String(s.age),
    "system.details.gender": s.gender,
    "system.details.homeland": HOMELANDS[s.homeland]?.label ?? "",
    "system.details.homelandKey": s.homeland,
    "system.details.origin": s.origin,
    "system.details.languageNative": SKILLS[native]?.label.replace("Язык: ", "") ?? "",
    "system.details.personality": styleText(1),
    "system.details.appearance": [styleText(0), styleText(2), styleText(3)].filter(Boolean).join("; "),
    "system.details.values": values.map(v => v.text).filter(Boolean).join("; "),
    "system.details.school": fx.school || (race?.system.key === "witcher" ? actor.system.details.school : ""),
    "system.social.feared": !!fx.feared,
    "system.social.region": "",
    "system.money.crowns": (s.money?.total ?? 0) + fx.crowns - s.shop.reduce((sum, x) => sum + x.cost * x.qty, 0),
    "system.reputation.value": fx.reputation,
    "system.bonus.hp": fx.hpBonus,
    "system.bonus.sta": fx.staBonus,
    "system.bonus.vigor": fx.vigorBonus,
    "system.addictions": fx.addictions.map(name => ({ name, days: 0 })),
    "system.improvementPoints.value": 0,
    "system.improvementPoints.total": 0,
    "system.toxicity.value": 0,
    "system.adrenaline.value": 0
  };
  update["system.lifepath"] = lifepath;
  if (clearBio) update["system.biography"] = "";
  for (const k of STAT_KEYS) {
    update[`system.stats.${k}.base`] = stats[k] + (k === "luck" ? fx.luck : 0);
  }
  for (const k of Object.keys(SKILLS)) {
    update[`system.skills.${k}.value`] = skills[k] ?? 0;
    update[`system.skills.${k}.profession`] = profKeys.includes(k);
  }
  await actor.update(update);

  // Раса, профессия, магия, снаряжение
  const items = [];
  if (race) {
    const r = race.toObject();
    // Роль высшего вампира выпала в жизненном пути — сразу на расу (на листе её потом не сменить)
    if (fx.vampireRole && r.system.roles?.some(x => x.key === fx.vampireRole)) r.system.role = fx.vampireRole;
    items.push(r);
  }
  if (profession) {
    const p = profession.toObject();
    // Тайный агент: определяющий навык — навык Легенды как свой (тот же параметр и действие), Легенда — во флаге
    if (kit?.cover || kit?.variant) p.system.definingSkill = foundry.utils.deepClone(kit.definingSkill);
    if (kit?.cover) foundry.utils.setProperty(p, "flags.vedmak.cover", { name: kit.cover.name, key: kit.cover.system.key });
    // Выбор профессии по книге (PLAN 4.251): традиция ведьмы, предмет учёного
    if (kit?.variant) foundry.utils.setProperty(p, "flags.vedmak.variant", { key: kit.variant, name: kit.definingSkill.name });
    p.system.definingSkill.value = s.defining + fx.definingBonus;
    items.push(p);
  }
  const flagUpdates = [];
  for (const m of magic) {
    const doc = await fromUuid(m.uuid);
    if (!doc) continue;
    // Заклинание с таким именем уже есть (старая стартовая магия без флага мастера): не задваиваем, но метим, чтобы
    // следующий запуск мастера смог убрать его вместе со стартовой магией профессии
    const same = actor.items.find(i => i.type === "spell" && i.name === doc.name);
    if (same) {
      if (!same.getFlag("vedmak", "wizardMagic")) flagUpdates.push({ _id: same.id, "flags.vedmak.wizardMagic": true });
      continue;
    }
    // Флаг — чтобы повторный мастер мог убрать стартовую магию этой профессии
    const data = doc.toObject();
    foundry.utils.setProperty(data, "flags.vedmak.wizardMagic", true);
    items.push(data);
  }
  // Снаряжение, которое у персонажа уже есть (то же название и тип), повторный мастер не задваивает.
  // Исчисляемое (снаряжение, компоненты, алхимия, боеприпасы) докладывается до нужного числа: «болты ×20» при одном
  // болте в колчане — ещё 19; оружие, броня и усиления (по одной штуке) пропускаются.
  const key = i => `${i.type}\u0000${i.name}`;
  const owned = new Map();
  for (const i of actor.items) owned.set(key(i), [...(owned.get(key(i)) ?? []), i]);
  const topUps = new Map();
  const gearNames = [...(race?.system.grants ?? []), ...(kit?.gearFixed ?? []), ...s.gear, ...fx.items];
  for (const name of gearNames) {
    for (const data of await itemsForLabel(name)) {
      const have = owned.get(key(data));
      if (!have) { items.push(data); continue; }
      if (!STACKABLE_TYPES.includes(data.type)) continue;
      const want = Number(data.system.quantity) || 1;
      const had = have.reduce((sum, i) => sum + (Number(i.system.quantity) || 0), 0);
      // Новое число в первой из одноимённых стопок; повтор того же названия в списке не складывается, берётся большее
      const total = Math.max(topUps.get(have[0].id) ?? 0, want - had + (Number(have[0].system.quantity) || 0));
      if (want > had) topUps.set(have[0].id, total);
    }
  }
  // Покупки в лавке мастера: исчисляемое — стопкой, оружие и броня — по штуке
  for (const buy of s.shop ?? []) {
    const doc = await fromUuid(buy.uuid);
    if (!doc) continue;
    const data = doc.toObject();
    if (STACKABLE_TYPES.includes(data.type)) {
      data.system.quantity = (Number(data.system.quantity) || 1) * buy.qty;
      items.push(data);
    } else {
      for (let n = 0; n < buy.qty; n++) items.push(foundry.utils.deepClone(data));
    }
  }
  for (const data of items) delete data._id;
  await actor.createEmbeddedDocuments("Item", items);
  const updates = [...flagUpdates, ...[...topUps].map(([_id, quantity]) => ({ _id, "system.quantity": quantity }))];
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);

  // Постоянные поправки жизненного пути — эффектом, чтобы их было видно
  const changes = [];
  for (const [k, v] of Object.entries(fx.statMods)) if (v) changes.push({ key: `system.stats.${k}.mod`, type: "add", value: v, phase: "initial" });
  for (const [k, v] of Object.entries(fx.skillMods)) if (v) changes.push({ key: `system.skills.${k}.mod`, type: "add", value: v, phase: "initial" });
  if (changes.length) {
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: "Жизненный путь", img: "icons/sundries/scrolls/scroll-worn-tan.webp",
      system: { changes }, flags: { vedmak: { lifepath: true } }
    }]);
  }

  // Ресурсы — на максимум
  await actor.update({
    "system.hp.value": actor.system.hp.max,
    "system.sta.value": actor.system.sta.max,
    "system.luck.value": actor.system.luck.max,
    // Высший вампир (homebrew v3): на старте 10 ОК (не больше максимума) и стартовая Шкала Зверя жизненного пути
    ...(actor.system.blood?.enabled ? { "system.blood.value": Math.min(10, actor.system.blood.max), "system.beast.value": Math.min(10, fx.beast ?? 0) } : {})
  });

  // «Внимание к деталям» гнома: три навыка Ремесла на выбор
  if (race?.system.key === "gnome") await chooseDetailSkills(actor, race);
}
