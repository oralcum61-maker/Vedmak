// Модели предметов. Этап 0 — основные поля; бой, магия и ремесло расширяют их на следующих этапах.

import { int, num, str, html, source } from "../fields.mjs";
import { ARMOR_LOCATIONS } from "../../config/items.mjs";
import { alchemyAuto } from "../../config/alchemy-auto.mjs";
import { glyphFx } from "../../config/crafting.mjs";
import { runewordFx } from "../../crafting/glyphs.mjs";
import {
  ctEnabled, ctOptions, ctOpt, ctNorm, SWORD_WEIGHT_OVERRIDES, POLEARM_OVERRIDES, COMPLEX_POLEARMS,
  WITCHER_SWORD_OVERRIDES, TECHNIQUE_TIERS, weaponCarryClass, handfulLimit
} from "../../config/combat-techniques.mjs";
import { peOpt, peNorm, PE_TROLL_SPLIT_FORMULA } from "../../config/performance-enhancing.mjs";

const { SchemaField, BooleanField, ArrayField, StringField } = foundry.data.fields;

/** Модификаторы предмета строками {target, value} — как у расы (действуют, пока предмет надет или применён). */
function modsField() {
  return new ArrayField(new SchemaField({ target: str("stats.ref"), value: int(0) }));
}

/** Поля, общие для всего, что можно носить, покупать и продавать. */
function physical() {
  return {
    description: html(),
    quantity: int(1, { min: 0 }),
    weight: num(0, { min: 0 }),
    cost: num(0, { min: 0 }),
    availability: str("common"),
    concealment: str("none"),
    equipped: new BooleanField({ initial: false }),
    // Не при себе: лежит в повозке, на лошади, дома — в переносимый вес не идёт
    stored: new BooleanField({ initial: false }),
    // Лежит в контейнере (сумке, рюкзаке, сундуке) — id контейнера того же актёра (PLAN 4.313, config/containers.mjs)
    inside: str(""),
    source: source()
  };
}

/** «4d6+2» + 1 кость → «5d6+2». Кость берётся того же размера, что в формуле. */
function addDamageDice(damage, count) {
  return String(damage).replace(/^(\d+)(d\d+)/, (m, n, die) => `${Number(n) + count}${die}`);
}

/** Базовые эффекты DLC-мечей ведьмачьих школ, заменяемые таблицей хоумрула (прочие эффекты на предмете сохраняются). */
const WITCHER_SWORD_DLC_EFFECTS = {
  "стальной меч школы медведя":     new Set(["armorPiercing", "meteorite", "ablating"]),
  "серебряный меч школы медведя":   new Set(["ablating"]),
  "стальной меч школы кота":        new Set(["armorPiercing", "meteorite", "bleeding"]),
  "серебряный меч школы кота":      new Set(["bleeding"]),
  "стальной меч школы грифона":     new Set(["armorPiercing", "meteorite", "focus"]),
  "серебряный меч школы грифона":   new Set(["focus"]),
  "стальной меч школы мантикоры":   new Set(["armorPiercing", "meteorite", "balanced"]),
  "серебряный меч школы мантикоры": new Set(["balanced"]),
  "стальной меч школы змеи":        new Set(["armorPiercing", "meteorite", "poison"]),
  "серебряный меч школы змеи":      new Set(["poison"]),
  "стальной меч школы волка":       new Set(["improvedAP", "meteorite"]),
  "серебряный меч школы волка":     new Set(["armorPiercing"])
};

export class WeaponData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ...physical(),
      category: str("sword"),
      skill: str("swordsmanship"),
      accuracy: int(0),
      damage: str("2d6"),
      damageTypes: new ArrayField(new StringField(), { initial: ["slashing"] }),
      reliability: new SchemaField({ value: int(10), max: int(10) }),
      hands: int(1, { min: 0, max: 2 }),
      range: str(""),
      attackSpeed: int(1, { min: 1 }),
      effects: new ArrayField(new SchemaField({ key: str(""), value: str(""), source: str(""), slots: int(1, { min: 0 }) })),
      enhancementSlots: int(0, { min: 0 }),
      silverDamage: str(""),
      relic: new BooleanField({ initial: false }),
      mods: modsField(),
      // Масло для меча: +5 урона по классу чудовищ до указанного мирового времени (стр. 248)
      oil: new SchemaField({ name: str(""), target: str(""), until: num(0) }),
      // Модификации арбалета: [{name, key}] — ключи из CONFIG.VEDMAK.CROSSBOW_MODS
      crossbowMods: new ArrayField(new SchemaField({ name: str(""), key: str("") }))
    };
  }

  /** Сброс динамических полей к _source перед prepareDerivedData: переключение хоумрулов и модов 100% обратимо без F5. */
  prepareBaseData() {
    this._ctGrappleBonus = 0;
    this._ctLance = false;
    this._ctPiercingCharge = "";
    const src = this._source;
    if (!src) return;
    this.weight = src.weight;
    this.cost = src.cost;
    this.hands = src.hands;
    this.accuracy = src.accuracy;
    this.damage = src.damage;
    this.silverDamage = src.silverDamage;
    this.concealment = src.concealment;
    this.enhancementSlots = src.enhancementSlots;
    this.damageTypes = [...(src.damageTypes ?? [])];
    this.effects = (src.effects ?? []).map(e => ({ ...e }));
    if (src.reliability) {
      this.reliability.value = src.reliability.value;
      this.reliability.max = src.reliability.max;
    }
  }

  /** Модификации арбалета и динамические правки хоумрула «Боевые приёмы» (мечи, копья, древковое, ведьмачьи клинки). */
  prepareDerivedData() {
    this._ctGrappleBonus = 0;
    this._ctLance = false;
    this._ctPiercingCharge = "";
    if (ctEnabled()) {
      const opts = ctOptions();
      const nm = ctNorm(this.parent?.name);
      // 1) Правка веса 17 базовых мечей (стр. 8)
      if (opts.swordWeights && nm in SWORD_WEIGHT_OVERRIDES) {
        this.weight = SWORD_WEIGHT_OVERRIDES[nm];
      }
      // 2) Ребаланс копий, кавалерийских копий и древкового оружия (стр. 9)
      if (opts.polearmRebalance && nm in POLEARM_OVERRIDES) {
        const ov = POLEARM_OVERRIDES[nm];
        if (ov.hands !== undefined) this.hands = ov.hands;
        if (ov.weight !== undefined) this.weight = ov.weight;
        if (ov.cost !== undefined) this.cost = ov.cost;
        if (ov.accuracy !== undefined) this.accuracy = ov.accuracy;
        if (ov.damageTypes) this.damageTypes = [...ov.damageTypes];
        if (ov.removeDamageTypes?.length) {
          this.damageTypes = this.damageTypes.filter(t => !ov.removeDamageTypes.includes(t));
        }
        const addEff = (key, value = "") => {
          const existing = this.effects.find(e => e.key === key && !e.source);
          if (existing) { if (value) existing.value = value; }
          else this.effects.push({ key, value, source: "", slots: 0 });
        };
        if (ov.charge) addEff("charge", ov.charge);
        for (const ef of ov.addEffects ?? []) addEff(ef.key, ef.value);
        if (ov.grappleBonus) this._ctGrappleBonus = ov.grappleBonus;
        if (ov.lance) this._ctLance = true;
        if (ov.piercingCharge) this._ctPiercingCharge = ov.piercingCharge;
      }
      // 3) Динамическая подмена параметров DLC-мечей ведьмачьих школ под таблицу хоумрула (стр. 11)
      if (opts.witcherSetGear && nm in WITCHER_SWORD_OVERRIDES) {
        const sw = WITCHER_SWORD_OVERRIDES[nm];
        const runes = this.effects.filter(e => e.source);
        const rwRel = runes.reduce((s, r) => s + (Number(runewordFx(r.source)?.reliability) || 0), 0);
        const rwAcc = runes.reduce((s, r) => s + (Number(runewordFx(r.source)?.accuracy) || 0), 0);
        const srcAcc = Number(this._source?.accuracy) || 0;
        const srcRel = this._source?.reliability ?? this.reliability;
        const srcMax = Math.max(0, Number(srcRel.max) || 0);
        const srcVal = Math.max(0, Number(srcRel.value) || 0);
        const targetRelMax = Math.max(sw.reliability + rwRel, srcMax);
        const pctOf = v => parseInt(String(v ?? "").replace(/[^\d]/g, ""), 10) || 0;
        const dlcBaseKeys = WITCHER_SWORD_DLC_EFFECTS[nm] ?? new Set();
        const swKeys = new Set(sw.effects.map(e => e.key));
        const customEffects = this.effects.filter(e => !e.source && !dlcBaseKeys.has(e.key) && !swKeys.has(e.key));
        const swEffects = sw.effects.map(e => {
          const baseVal = e.value ?? "";
          if (/%/.test(String(baseVal))) {
            const srcMatch = this.effects.find(se => !se.source && se.key === e.key && /%/.test(String(se.value ?? "")));
            if (srcMatch && pctOf(srcMatch.value) > pctOf(baseVal)) {
              return { key: e.key, value: srcMatch.value, source: "", slots: 0 };
            }
          }
          return { key: e.key, value: baseVal, source: "", slots: 0 };
        });

        this.accuracy = Math.max(sw.accuracy + rwAcc, srcAcc);
        this.damage = sw.damage;
        if (sw.silverDamage !== undefined && !(sw.silverDamage === "0" && this._source?.silverDamage && this._source.silverDamage !== "0")) {
          this.silverDamage = sw.silverDamage;
        }
        this.reliability.max = targetRelMax;
        // Аудит R3 (MECH-4): износ — долей исходной надёжности, сломанный (0) остаётся сломанным
        this.reliability.value = srcMax > 0 ? Math.min(targetRelMax, Math.round(targetRelMax * srcVal / srcMax)) : targetRelMax;
        this.hands = sw.hands;
        this.enhancementSlots = Math.max(sw.enhancementSlots, Number(this._source?.enhancementSlots) || 0);
        this.weight = sw.weight;
        if (sw.concealment) this.concealment = sw.concealment;
        this.effects = [...swEffects, ...customEffects, ...runes];
      }
    }
    for (const mod of this.crossbowMods) {
      const cfg = CONFIG.VEDMAK?.CROSSBOW_MODS?.[mod.key];
      if (!cfg) continue;
      if (cfg.accuracy) this.accuracy += cfg.accuracy;
      if (cfg.reliability) {
        this.reliability.max += cfg.reliability;
        // Аудит R3 (MECH-4): сломанный арбалет «Стремя» не чинит
        if (this.reliability.value > 0) this.reliability.value += cfg.reliability;
      }
      if (cfg.damageDice) this.damage = addDamageDice(this.damage, cfg.damageDice);
      if (cfg.effect && !this.effects.some(e => e.key === cfg.effect)) {
        this.effects.push({ key: cfg.effect, value: "", source: mod.name });
      }
    }
  }

  /** Поясное или армейское оружие (стр. 2, при включённом хоумруле). */
  get carryClass() { return ctOpt("sidearmMilitary") ? weaponCarryClass(this.parent) : ""; }
  /** Сколько единиц можно держать в неведущей руке («Пригоршня клинков», стр. 2). */
  get handfulMax() { return ctOpt("handfulOfBlades") ? handfulLimit(this.parent) : 0; }
  /** Меч Волка хоумрула: можно держать двуручным хватом (+1 Т, +1d6 У). */
  get wolfVersatile() {
    if (!ctOpt("witcherSetGear")) return false;
    const nm = ctNorm(this.parent?.name);
    return nm === "стальной меч волка" || nm === "серебряный меч волка"
      || nm === "стальной меч школы волка" || nm === "серебряный меч школы волка";
  }
  /** Сложное древковое оружие с разными эффектами по типу удара (стр. 9). */
  get complexPolearmEffects() {
    return ctOpt("complexPolearms") ? (COMPLEX_POLEARMS[ctNorm(this.parent?.name)] ?? null) : null;
  }

  /** Руны, нанесённые на оружие (модификации арбалета ячеек не занимают). */
  get runes() {
    const mods = new Set(this.crossbowMods.map(m => m.name));
    return this.effects.filter(e => e.source && !mods.has(e.source));
  }

  /** Занятые ячейки усиления: руна — одна, малое зачарование — две, большое — три. */
  get usedSlots() { return this.runes.reduce((n, e) => n + (e.slots ?? 1), 0); }
  get freeSlots() { return Math.max(0, this.enhancementSlots - this.usedSlots); }

  /** Действующее масло или null. */
  get activeOil() {
    if (!this.oil.target) return null;
    const now = globalThis.game?.time?.worldTime ?? 0;
    return this.oil.until > now ? this.oil : null;
  }

  /** Стрелковое и метательное оружие атакует Лвк (стр. 164). */
  get isRanged() { return ["archery", "crossbow", "athletics"].includes(this.skill); }
  get isThrown() { return this.skill === "athletics"; }
  get isBow() { return this.skill === "archery"; }
  get isCrossbow() { return this.skill === "crossbow"; }
  get isSilver() { return !!this.silverDamage.trim(); }

  /** Есть ли у оружия эффект; возвращает запись {key, value} или undefined. */
  effect(key) { return this.effects.find(e => e.key === key); }

  /** Процент срабатывания эффекта («Кровопускающее (25%)» → 25; несколько рун одного типа складываются до 100%). */
  effectChance(key) {
    const matches = this.effects.filter(e => e.key === key);
    if (!matches.length) return 0;
    let total = 0;
    for (const e of matches) {
      const n = parseInt(String(e.value ?? "").replace(/[^\d-]/g, ""), 10);
      total += Number.isFinite(n) ? n : 100;
    }
    return Math.min(100, Math.max(0, total));
  }

  /** Числовой параметр эффекта («Дезориентирующее (−2)» → −2, «Фокусирующее (3)» → 3). */
  effectNumber(key) {
    const n = parseInt(String(this.effect(key)?.value ?? "").replace(/[−–]/g, "-").replace(/[^\d-]/g, ""), 10);
    return Number.isFinite(n) ? n : 0;
  }

  /**
   * Дистанция в метрах. Понимает «100 м», «Тел×4 м», «Тел x 2».
   * @param {number} body — Тел владельца
   */
  rangeMeters(body = 0) {
    const r = String(this.range ?? "").replace(",", ".");
    const byBody = r.match(/Тел\s*[x×х*]\s*(\d+(?:\.\d+)?)/i);
    if (byBody) return body * Number(byBody[1]);
    const n = r.match(/(\d+(?:\.\d+)?)/);
    return n ? Number(n[1]) : 0;
  }
}

/** Критическое ранение на персонаже (стр. 158–160, 174). */
export class CritWoundData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      description: html(),
      wound: str("crackedRibs"),
      location: str("torso"),
      state: str("fresh", { choices: ["fresh", "stabilized", "treated"] }),
      healingDays: int(0, { min: 0 }),
      nextStunRound: int(0),
      teeth: int(0, { min: 0 }),
      notes: str("")
    };
  }

  get config() { return CONFIG.VEDMAK.CRIT_WOUNDS[this.wound] ?? null; }
  get level() { return this.config?.level ?? "simple"; }
  get levelConfig() { return CONFIG.VEDMAK.CRIT_LEVELS[this.level]; }
  get current() { return this.config?.states[this.state] ?? { text: "", mods: {} }; }
  get mods() { return this.current.mods ?? {}; }
}

export class ArmorData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    const sp = {};
    for (const loc of Object.keys(ARMOR_LOCATIONS)) {
      sp[loc] = new SchemaField({ value: int(0, { min: 0 }), max: int(0, { min: 0 }) });
    }
    return {
      ...physical(),
      weightClass: str("light"),
      isShield: new BooleanField({ initial: false }),
      sp: new SchemaField(sp),
      reliability: new SchemaField({ value: int(0), max: int(0) }),
      encumbrance: int(0, { min: 0 }),
      enhancementSlots: int(0, { min: 0 }),
      resistances: new SchemaField({
        slashing: new BooleanField({ initial: false }),
        piercing: new BooleanField({ initial: false }),
        bludgeoning: new BooleanField({ initial: false }),
        elemental: new BooleanField({ initial: false }),
        bleeding: new BooleanField({ initial: false }),
        poison: new BooleanField({ initial: false })
      }),
      effectsText: str(""),
      relic: new BooleanField({ initial: false }),
      mods: modsField(),
      // Усиления брони и глифы: {name, kind, sp, resist[], effect, element, slots, kitId}
      enhancements: new ArrayField(new SchemaField({
        name: str(""), kind: str("armor"), sp: int(0), resist: new ArrayField(new StringField()),
        effect: str(""), element: str(""), slots: int(1, { min: 0 }), kitId: str("")
      }))
    };
  }

  /** Занятые ячейки усиления: глиф или набор — одна, малое зачарование — две, большое — три. */
  get usedSlots() { return this.enhancements.reduce((n, e) => n + (e.slots ?? 1), 0); }
  get freeSlots() { return Math.max(0, this.enhancementSlots - this.usedSlots); }

  /** Сопротивления с учётом усилений и глифов (глиф сопротивления — из справочника, работает и у старых глифов). */
  get allResistances() {
    const out = new Set(Object.entries(this.resistances).filter(([, v]) => v).map(([k]) => k));
    for (const e of this.enhancements) {
      for (const r of e.resist) out.add(r);
      if (e.kind === "glyph") for (const r of glyphFx(e.name)?.resist ?? []) out.add(r);
    }
    return [...out];
  }

  /** Сброс ПБ к _source перед prepareDerivedData: переключение снятия наручей/поножей и забрала 100% обратимо без F5. */
  prepareBaseData() {
    const src = this._source?.sp;
    if (!src) return;
    for (const loc of Object.keys(ARMOR_LOCATIONS)) {
      if (this.sp[loc] && src[loc]) {
        this.sp[loc].value = src[loc].value;
        this.sp[loc].max = src[loc].max;
      }
    }
  }

  /** Динамические правки брони хоумрула: снятые наручи/поножи (−1 СД) и личина Шлема Медведя (+5 ПБ, +2 СД). */
  prepareDerivedData() {
    this._ctEvMod = 0;
    this._canStripArms = false;
    this._canStripLegs = false;
    if (this.isShield || !ctEnabled()) return;
    const opts = ctOptions();
    const fl = this.parent?.flags?.vedmak ?? {};
    if (opts.armorLimbStrip) {
      const hasTorso = (this.sp.torso?.max ?? 0) > 0;
      const hasArms = (this.sp.rightArm?.max ?? 0) > 0 && (this.sp.leftArm?.max ?? 0) > 0;
      const hasLegs = (this.sp.rightLeg?.max ?? 0) > 0 && (this.sp.leftLeg?.max ?? 0) > 0;
      this._canStripArms = hasTorso && hasArms;
      this._canStripLegs = hasTorso && hasLegs;
      if (this._canStripArms && fl.strippedArms) {
        this.sp.rightArm.max = 0; this.sp.rightArm.value = 0;
        this.sp.leftArm.max = 0; this.sp.leftArm.value = 0;
        this._ctEvMod -= 1;
      }
      if (this._canStripLegs && fl.strippedLegs) {
        this.sp.rightLeg.max = 0; this.sp.rightLeg.value = 0;
        this.sp.leftLeg.max = 0; this.sp.leftLeg.value = 0;
        this._ctEvMod -= 1;
      }
    }
    if (fl.visorDown && opts.witcherSetGear && (fl.hasVisor || ctNorm(this.parent?.name) === "шлем медведя")) {
      this.sp.head.max += 5;
      // Аудит R3 (MECH-4): пробитый до 0 шлем забрало не латает
      if (this.sp.head.value > 0) this.sp.head.value += 5;
      this._ctEvMod += 2;
    }
  }

  /** Скованность движений с глифовыми словами «Баланс» (−1), «Вес» (вдвое) и правками хоумрула. */
  get effectiveEncumbrance() {
    let ev = (this.encumbrance || 0) + (this._ctEvMod || 0);
    for (const e of this.enhancements) {
      const fx = e.kind === "glyph" ? glyphFx(e.name) : null;
      if (!fx) continue;
      if (fx.ev) ev += fx.ev;
      if (fx.evMult) ev *= fx.evMult;
    }
    return Math.max(0, ev);
  }

  /** Какие части тела закрывает (есть ненулевая прочность). */
  get covers() {
    return Object.entries(this.sp).filter(([, v]) => v.max > 0).map(([k]) => k);
  }
}

export class GearData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ...physical(),
      category: str("general"),
      effect: str(""),
      // Фокусирующий предмет (амулет): −N к затратам Вын на магию, минимум 1 (стр. 92, 167)
      focus: int(0, { min: 0 }),
      // Набор инструментов: алхимика, ремесленника, кузница… (стр. 92)
      tool: str(""),
      // Поправки, пока предмет действует (у татуировки — нанесена): как у реликвий
      mods: modsField(),
      // Контейнер (PLAN 4.313): mode "" — по названию (сумка, рюкзак, сундук…), "on" — да, "off" — нет; вес содержимого
      // в процентах (100 — как есть, 0 — невесомо); вместимость, кг (0 — без предела)
      container: new SchemaField({
        mode: str(""), weightPct: int(100, { min: 0, max: 100 }), capacity: num(0, { min: 0 }),
        // Предел размера вещей внутри (PLAN 4.332): "" — любые, tiny/small/large — как «Скрытность» вещи
        maxSize: str("")
      }),
      // Татуировка «Офира и Зеррикании» (стр. 78–81): ступень, подвиг, размер, СЛ нанесения, место на теле
      tattoo: new SchemaField({
        tier: str(""), achievement: str(""), size: new foundry.data.fields.NumberField({ initial: 0, min: 0 }),
        dc: int(0, { min: 0 }), location: str(""), applied: new BooleanField({ initial: false }), tries: int(0, { min: 0 })
      })
    };
  }

  _preUpdate(changed, options, user) {
    if (this.category === "tattoo" && this.tattoo?.applied
      && foundry.utils.getProperty(changed, "system.tattoo.applied") === false) {
      options._vedmakTattooRepRollback = Number(this.parent?.getFlag?.("vedmak", "tattooReputation") ?? 1);
    }
    return super._preUpdate?.(changed, options, user);
  }

  _onUpdate(changed, options, userId) {
    super._onUpdate?.(changed, options, userId);
    if (userId !== game.user?.id || !(options?._vedmakTattooRepRollback > 0)) return;
    const actor = this.parent?.parent;
    if (actor?.documentName === "Actor" && actor.type === "character" && actor.system?.reputation) {
      scheduleTattooRepRollback(actor, options._vedmakTattooRepRollback);
    }
  }

  _onDelete(options, userId) {
    super._onDelete?.(options, userId);
    if (userId !== game.user?.id || options?.vedmakTattooReputationHandled) return;
    if (this.category !== "tattoo" || !this.tattoo?.applied) return;
    const actor = this.parent?.parent;
    if (!actor || actor.documentName !== "Actor" || actor.type !== "character" || !actor.system?.reputation) return;
    if (!actor.token && !game.actors?.has(actor.id)) return;
    const repBonus = Number(this.parent?.getFlag?.("vedmak", "tattooReputation") ?? 1);
    if (!(repBonus > 0)) return;
    scheduleTattooRepRollback(actor, repBonus);
  }
}

/** Пакетный откат бонуса Репутации при удалении/снятии нескольких татуировок за один запрос (без гонки чтений). */
const pendingTattooRepRollback = new Map();
function scheduleTattooRepRollback(actor, delta) {
  if (!actor || !(delta > 0) || !actor.system?.reputation) return;
  const key = actor.uuid;
  const prev = pendingTattooRepRollback.get(key);
  if (prev) {
    prev.delta += delta;
    return;
  }
  const entry = { actor, delta };
  pendingTattooRepRollback.set(key, entry);
  queueMicrotask(() => {
    pendingTattooRepRollback.delete(key);
    const a = entry.actor;
    if (!a || (!a.token && !game.actors?.has(a.id)) || !a.system?.reputation) return;
    const next = Math.max(0, (a.system.reputation.value ?? 0) - entry.delta);
    a.update({ "system.reputation.value": next }).catch(() => {});
  });
}

/** Компонент ремесла или алхимический ингредиент (стр. 128–129, 143–145). */
export class ComponentData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ...physical(),
      group: str("materials"),
      substance: str(""),
      forage: new SchemaField({ where: str(""), quantity: str(""), dc: int(0, { min: 0 }) })
    };
  }
}

/** Чертёж или формула (стр. 127, 130–139, 142, 146–147, 249–250, 255). */
export class RecipeData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    const substances = {};
    for (const k of ["vitriol", "rebis", "aether", "quebrith", "hydragenum", "vermilion", "sol", "caelum", "fulgur"]) {
      substances[k] = int(0, { min: 0 });
    }
    return {
      description: html(),
      kind: str("blueprint"),
      category: str("other"),
      level: str("novice"),
      dc: int(10, { min: 0 }),
      time: str(""),
      skill: str("crafting"),
      components: new ArrayField(new SchemaField({ name: str(""), quantity: int(1, { min: 1 }) })),
      substances: new SchemaField(substances),
      result: new SchemaField({ name: str(""), type: str("gear"), quantity: int(1, { min: 1 }) }),
      surcharge: int(0, { min: 0 }),
      cost: num(0, { min: 0 }),
      needsForge: new BooleanField({ initial: false }),
      memorized: new BooleanField({ initial: false }),
      quantity: int(1, { min: 0 }),
      weight: num(0, { min: 0 }),
      source: source()
    };
  }

  get isFormula() { return this.kind === "formula"; }
  get substanceList() { return Object.entries(this.substances).filter(([, n]) => n > 0); }

  /** Сброс полей рецепта к _source перед prepareDerivedData: переключение peSplitTrollDecoction мгновенно возвращает RAW. */
  prepareBaseData() {
    const src = this._source;
    if (!src) return;
    this.dc = src.dc;
    this.description = src.description;
    this.components = (src.components ?? []).map(c => ({ ...c }));
    for (const [k, v] of Object.entries(src.substances ?? {})) {
      if (k in this.substances) this.substances[k] = v;
    }
  }

  /** Разделение отваров тролля (Расширенная алхимия): обычный «Отвар из тролля» варится из «Мутагена тролля». */
  prepareDerivedData() {
    if (this.isFormula && peOpt("splitTrollDecoction") && peNorm(this.parent?.name) === "формула: отвар из тролля") {
      this.dc = PE_TROLL_SPLIT_FORMULA.dc;
      this.components = PE_TROLL_SPLIT_FORMULA.components.map(c => ({ ...c }));
      for (const [k, v] of Object.entries(PE_TROLL_SPLIT_FORMULA.substances)) {
        if (k in this.substances) this.substances[k] = v;
      }
      if (this.description) {
        this.description = this.description.replace(/Мутаген скального тролля/gi, "Мутаген тролля");
      }
    }
  }
}

/** Алхимический предмет: составы, эликсиры, масла, отвары, мутагены, бомбы, ловушки (стр. 87–89, 247–255). */
export class AlchemicalData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ...physical(),
      kind: str("preparation"),
      effect: str(""),
      toxicity: int(0, { min: 0 }),
      // СЛ Стойкости не-мутанта против ведьмачьего эликсира; 0 — обычная (CRAFTING.toxicitySaveDc), «Адаптация» снижает
      poisonDc: int(0, { min: 0 }),
      duration: str(""),
      durationRounds: int(0, { min: 0 }),
      durationMinutes: int(0, { min: 0 }),
      oilTarget: str(""),
      use: new SchemaField({
        action: str(""),
        damage: str(""),
        damageType: str("elemental"),
        area: str(""),
        range: str(""),
        status: str(""),
        statusChance: int(100, { min: 0, max: 100 }),
        statusRounds: str(""),
        removeStatuses: new ArrayField(new StringField()),
        regen: int(0, { min: 0 }),
        heal: int(0, { min: 0 }),
        charges: int(1, { min: 1 }),
        clearToxicity: new BooleanField({ initial: false })
      }),
      // Изменения активного эффекта при употреблении: [{key, type, value, phase}]
      changes: new ArrayField(new foundry.data.fields.ObjectField()),
      // Мутаген: постоянные модификаторы после приёма
      mods: modsField(),
      applied: new BooleanField({ initial: false }),
      mutagen: new SchemaField({ color: str(""), dc: int(0, { min: 0 }), minor: str("") })
    };
  }

  get isMutagen() { return this.kind === "mutagen"; }

  prepareBaseData() {
    const src = this._source;
    if (!src) return;
    if (this.use && src.use) this.use.action = src.use.action;
    this.toxicity = src.toxicity;
    this.duration = src.duration;
    this.durationRounds = src.durationRounds;
    this.durationMinutes = src.durationMinutes;
  }

  prepareDerivedData() {
    const auto = alchemyAuto(this.parent?.name);
    // Составы без действия в данных (пепельная мазь, яд аконита…): действие — из справочника автоматики
    if (!this.use.action) this.use.action = auto?.action ?? "";
    // Альтернативные «Пурга» и «Лес Марибора» (Расширенная алхимия): актуальные токсичность и длительность
    const altRounds = auto?.roundsOverride ?? auto?.rounds;
    const altMinutes = auto?.minutesOverride ?? auto?.minutes;
    if (auto?.altBlizzard) {
      if (auto.toxicityOverride != null) this.toxicity = auto.toxicityOverride;
      if (altRounds) {
        this.durationRounds = Number(altRounds) || 0;
        this.durationMinutes = 0;
        this.duration = `${altRounds} раунд.`;
      }
    } else if (auto?.staNow && altMinutes && peOpt("altMaribor") && peNorm(this.parent?.name).includes("лес марибора")) {
      if (auto.toxicityOverride != null) this.toxicity = auto.toxicityOverride;
      this.durationMinutes = Number(altMinutes) || 0;
      this.durationRounds = 0;
      this.duration = `${altMinutes} мин.`;
    }
  }
}

/** Усиление брони, руна или глиф (стр. 90, 256). */
export class EnhancementData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ...physical(),
      kind: str("armor"),
      effect: str(""),
      sp: int(0),
      resistances: new ArrayField(new StringField()),
      weaponEffect: new SchemaField({ key: str(""), value: str("") }),
      element: str(""),
      // Зачарование словом: «small» — две ячейки, «large» — три
      size: str("")
    };
  }
}

/** Магия: заклинания, инвокации, знаки, ритуалы, порча (стр. 99–123). */
export class SpellData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    const status = () => new SchemaField({ status: str(""), chance: str("100") });
    return {
      description: html(),
      kind: str("spell"),
      level: str("novice"),
      element: str("mixed"),
      branch: str(""),
      god: str(""),
      staCost: int(1, { min: 0 }),
      // Чем платят: "" — Выносливость (и Энергия), "blood" — Очки Крови (при нехватке — Вын), "sta" — только Вын
      resource: str(""),
      variableCost: new BooleanField({ initial: false }),
      maxCost: int(0, { min: 0 }),
      maintainCost: int(0, { min: 0 }),
      maintainMode: str(""),            // "" — фиксированная, "half" — ½ вложенной, "full" — вся вложенная
      effect: str(""),
      range: str(""),
      duration: str(""),
      defense: str("none"),
      defenseText: str(""),
      // Ритуалы и порча
      preparation: str(""),
      dc: int(0),
      dcText: str(""),
      ingredients: str(""),
      altIngredients: str(""),
      danger: str(""),
      removal: str(""),
      // Автоматизация в бою: @sta — вложенная Вын, @margin — превышение защиты
      automation: new SchemaField({
        damage: str(""),
        damageType: str("elemental"),
        location: str(""),
        ignoreArmor: new BooleanField({ initial: false }),
        canCrit: new BooleanField({ initial: false }),
        staDamage: str(""),
        statuses: new ArrayField(status()),
        statusRounds: str(""),
        statusesByCost: new foundry.data.fields.ObjectField(),
        regen: new SchemaField({ hp: int(0, { min: 0 }), rounds: str("") }),
        shieldPerSta: int(0, { min: 0 }),
        shieldRounds: int(0, { min: 0 })
      }),
      source: source()
    };
  }

  get isRitual() { return this.kind === "ritual"; }
  /** Вампирская магия высшего вампира: проверка — базовый навык роли, оплата — Очки Крови. */
  get isVampire() { return this.kind === "vampire"; }
  get isHex() { return this.kind === "hex"; }
  get skill() { return CONFIG.VEDMAK.MAGIC_SKILL[this.kind] ?? "spellCasting"; }
  get targeting() { return CONFIG.VEDMAK.targetingFor(this.range); }
  get hasEffect() {
    const a = this.automation;
    return !!(a.damage || a.staDamage || a.statuses.length || Object.keys(a.statusesByCost ?? {}).length || a.regen.hp || a.shieldPerSta);
  }

  /**
   * Поддержание по желанию: у заклинания свой срок («2d6 раундов», «на 5 раундов»), а Вын за раунд лишь продлевает
   * его («Вы можете тратить по 5 Вын в раунд на их поддержание», «Офир и Зеррикания»). Само не списывается.
   */
  get maintainOptional() {
    return this.maintainCost > 0 && !this.maintainMode && !!this.duration && !/активн/i.test(this.duration);
  }

  /** Стоимость поддержания за раунд при вложенной Вын (0 — заклинание само не поддерживается). */
  maintainFor(spent) {
    if (this.maintainMode === "full") return spent;
    if (this.maintainMode === "half") return Math.max(1, Math.ceil(spent / 2));
    if (this.maintainOptional) return 0;
    return this.maintainCost;
  }
}

/** Способность древа профессии: название, параметр, описание, механика и вложенные очки. */
function abilityField() {
  return new SchemaField({
    name: str(""),
    stat: str("int"),
    description: str(""),
    mechanic: str(""),
    value: int(0, { min: 0 })
  });
}

/**
 * Профессия (стр. 37–46, 61–70). Предмет живёт на персонаже, поэтому очки определяющего навыка
 * и способностей древа хранятся прямо в нём.
 */
export class ProfessionData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      key: str(""),
      description: html(),
      definingSkill: new SchemaField({
        name: str(""), stat: str("int"), value: int(0, { min: 0 }), effect: str(""),
        // Как и у способностей древа: Энергия по уровню («Том Альзура»: Провидец, Псионик)
        mechanic: str("")
      }),
      vigor: int(0, { min: 0 }),
      magicAbilities: str(""),
      // Стартовая магия: сколько чего выбрать (знаки ведьмака — все базовые)
      magicQuota: new SchemaField({
        spell: int(0, { min: 0 }), invocation: int(0, { min: 0 }), ritual: int(0, { min: 0 }),
        hex: int(0, { min: 0 }), sign: int(0, { min: 0 }), allBasicSigns: new BooleanField({ initial: false })
      }),
      skills: new ArrayField(new StringField()),
      // Выбор навыков: «Язык (выберите 1)», «любые 5 боевых»
      skillChoices: new ArrayField(new SchemaField({
        label: str(""), count: int(1, { min: 1 }), options: new ArrayField(new StringField())
      })),
      startingMoney: int(0),
      gear: str(""),
      gearChoice: new SchemaField({
        count: int(5, { min: 0 }), options: new ArrayField(new StringField())
      }),
      gearFixed: new ArrayField(new StringField()),
      allowedRaces: new ArrayField(new StringField()),
      branches: new ArrayField(new SchemaField({
        name: str(""),
        // Таблицы и пояснения ветви, взятой из дополнительных («Доп. навыки для профессий»), и её книга —
        // чтобы при обратном обмене ветвь вернулась в «Другие ветви» со своим источником
        extra: str(""),
        source: str(""),
        abilities: new ArrayField(abilityField())
      })),
      // Дополнительные ветви из книг: игрок может взять любую вместо одной из трёх (лист, вкладка «Профессия»)
      altBranches: new ArrayField(new SchemaField({
        name: str(""), source: str(""), extra: str(""),
        abilities: new ArrayField(abilityField())
      })),
      source: source()
    };
  }

  /** Способность по адресу «ветвь.номер». */
  ability(branch, index) {
    return this.branches[branch]?.abilities[index] ?? null;
  }

  /**
   * Доступна ли способность для изучения: первая в ветви — после 5 очков в определяющем навыке,
   * следующие — после 5 очков в предыдущей (стр. 61).
   */
  isUnlocked(branch, index) {
    if (index === 0) return this.definingSkill.value >= 5;
    return (this.ability(branch, index - 1)?.value ?? 0) >= 5;
  }
}

/** Раса (стр. 20–24): черты текстом и модификаторы строками {target, value}. */
export class RaceData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      key: str(""),
      description: html(),
      traits: new ArrayField(new SchemaField({ name: str(""), effect: str("") })),
      mods: new ArrayField(new SchemaField({ target: str("stats.ref"), value: int(0) })),
      // Что раса даёт предметом: естественное оружие врана и боболака (названия из компендиума)
      grants: new ArrayField(new StringField()),
      canUseMagic: new BooleanField({ initial: true }),
      // Свой ресурс расы: "blood" — Очки Крови высшего вампира (максимум — максимум ПЗ) и Шкала Зверя
      resource: str(""),
      // Роли — ветки расовых навыков (Монарх, Заклинатель крови, Повелитель Теней); основная и вторая — после
      // полной прокачки древа основной (стр. 11)
      roles: new ArrayField(new SchemaField({ key: str(""), name: str(""), base: str(""), description: str("") })),
      role: str(""),
      role2: str(""),
      // Расовые навыки: база роли, ступени древа (открываются за ОК), навыки за опыт, уровни, стадии
      powers: new ArrayField(new SchemaField({
        key: str(""), name: str(""), group: str("core"), kind: str("tree"), stat: str(""),
        roll: new BooleanField({ initial: false }), dc: int(0), max: int(10, { min: 1 }),
        unlockCost: int(0, { min: 0 }), levelCost: int(0, { min: 0 }),
        stageCosts: new ArrayField(int(0)),
        requires: str(""), cost: str(""), range: str(""), duration: str(""), defense: str(""), page: str(""),
        description: str(""), value: int(0, { min: 0 }),
        // Порог открытия (homebrew v3): ступень древа — навык роли не ниже needs; стадии — навык needsKey
        // не ниже stageNeeds[i] (Регенерация критических ранений — Превращение 3/5/7)
        needs: int(0, { min: 0 }), needsKey: str(""), stageNeeds: new ArrayField(int(0))
      })),
      source: source()
    };
  }

  power(key) { return this.powers.find(p => p.key === key) ?? null; }

  /** Роли персонажа: основная и (после полной прокачки основной) вторая. */
  get activeRoles() { return [this.role, this.role2].filter(Boolean); }

  /** Базовый навык роли — проверка её заклинаний. */
  roleBase(role) { return this.power(this.roles.find(r => r.key === role)?.base ?? ""); }

  /** Уровень навыка, от которого зависит порог ступени: needsKey или базовый навык роли ступени. */
  needsValue(power) {
    const key = power.needsKey || this.roles.find(r => r.key === power.group)?.base || "";
    return this.power(key)?.value ?? 0;
  }

  /** Открыта ли ступень: предыдущая (`requires`) изучена и навык роли дорос до порога (`needs`). */
  isUnlockable(power) {
    if (power.requires && (this.power(power.requires)?.value ?? 0) <= 0) return false;
    return !power.needs || this.needsValue(power) >= power.needs;
  }

  /** Можно ли открыть стадию i: её порог `stageNeeds[i]` по навыку needsKey. */
  stageUnlockable(power, i) {
    const need = power.stageNeeds?.[i] ?? 0;
    return !need || this.needsValue(power) >= need;
  }

  /** Порог крови (homebrew v3): 5 + 2 × наибольший навык активных ролей. */
  get bloodThreshold() {
    const best = Math.max(0, ...this.activeRoles.map(r => this.roleBase(r)?.value ?? 0));
    return 5 + 2 * best;
  }
}

/** Боевой приём хоумрула «Боевые приёмы для НРИ „Ведьмак“» (стр. 3–6). */
export class TechniqueData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      description: html(),
      key: str(""),
      tier: str("novice", { choices: ["novice", "adept", "expert"] }),
      isReaction: new BooleanField({ initial: false }),
      isMovement: new BooleanField({ initial: false }),
      isSchool: new BooleanField({ initial: false }),
      schoolKey: str(""),
      alt: new BooleanField({ initial: false }),
      staCost: int(0, { min: 0 }),
      trigger: str(""),
      learned: new BooleanField({ initial: true }),
      training: new SchemaField({
        days: str("4 дня"),
        ip: int(10, { min: 0 }),
        dc: int(14, { min: 0 }),
        checksNeeded: int(2, { min: 1 }),
        checksPassed: int(0, { min: 0 }),
        checksText: str(""),
        skills: new ArrayField(new StringField())
      }),
      mods: modsField(),
      source: source()
    };
  }

  get tierConfig() { return TECHNIQUE_TIERS[this.tier] ?? TECHNIQUE_TIERS.novice; }
  get tierLabel() { return this.tierConfig.label; }
}
