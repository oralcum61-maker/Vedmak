// Общая часть персонажей и чудовищ: параметры, навыки, производные, броня, ранения.
// Правила расчёта — корник стр. 47–48, 154–162.

import { STATS, bodyTable } from "../../config/stats.mjs";
import { isAway, containerOf, containerFactor, carriedItemWeight } from "../../config/containers.mjs";
import { SKILLS } from "../../config/skills.mjs";
import { LOCATIONS_HUMANOID, LOCATIONS_MONSTER, MAGIC_SKILLS, layerBonus } from "../../config/combat.mjs";
import { int, track } from "../fields.mjs";
import { coinWeightKg, coinWeightEnabled } from "../../config/money.mjs";
import { prostheticPart } from "../../config/items.mjs";
import { fireProstheses } from "../../combat/prosthetics.mjs";
import { ctEnabled, ctOpt, ctNorm, activeWitcherSets } from "../../config/combat-techniques.mjs";
import { glyphFx } from "../../config/crafting.mjs";
import { witcherSchools } from "../../config/character.mjs";
import { hpEnabled, hpNorm, HUNT_CONSTANTS } from "../../config/hunters-path-core.mjs";
import { aggregateDiseaseFlags } from "../../config/diseases-flags.mjs";

const { SchemaField, BooleanField } = foundry.data.fields;

/** Параметр: базовое значение (распределённое) и модификатор (эффекты, раса, мутации). */
function statField(initial) {
  return new SchemaField({ base: int(initial, { min: 0 }), mod: int(0) });
}

export function statsSchema(initial = 5) {
  const fields = {};
  for (const key of Object.keys(STATS)) fields[key] = statField(initial);
  return new SchemaField(fields);
}

/** Навык: вложенные очки, модификатор и отметка «из профессии». */
export function skillsSchema() {
  const fields = {};
  for (const key of Object.keys(SKILLS)) {
    fields[key] = new SchemaField({
      value: int(0, { min: 0 }),
      mod: int(0),
      profession: new BooleanField({ initial: false })
    });
  }
  return new SchemaField(fields);
}

export function resourcesSchema() {
  return {
    hp: track(25, 25),
    sta: track(25, 25),
    // Бонусы к максимумам (мутагены, реликвии, древа) — складываются с формулой.
    bonus: new SchemaField({
      hp: int(0), sta: int(0), vigor: int(0), stun: int(0), rec: int(0), enc: int(0), run: int(0)
    }),
    // Накопленный штраф испытаний против смерти (стр. 162)
    deathSaves: new SchemaField({ penalty: int(0, { min: 0 }) }),
    // Магический щит (Квен, Активный щит): поглощает урон, прошедший через броню (стр. 114–115)
    shield: new SchemaField({ value: int(0, { min: 0 }), max: int(0, { min: 0 }) }),
    // Цели активных эффектов эликсиров и отваров. В формах не редактируются, чтобы сохранение листа
    // не записало временный бонус в данные.
    fx: new SchemaField({
      hp: int(0), sta: int(0), vigor: int(0), stun: int(0), rec: int(0), run: int(0), enc: int(0),
      damage: int(0), meleeDamage: int(0),
      // Точность всех атак («Грач») и бонус к Блоку/Парированию («Тиара») — Расширенная алхимия
      accuracy: int(0), blockParry: int(0),
      // ПБ всех частей тела (отвары главоглаза и грифона): как врождённая броня, не разрушается
      sp: int(0),
      // Больше 0 — штрафов порога ранения нет («Зелье живучести», «Росомаха», «Отвар из феникса»)
      ignoreWound: int(0),
      // Больше 0 — штрафов состояния «При смерти» нет («Росомаха», «Отвар из феникса»)
      ignoreDying: int(0),
      // Больше 0 — «Крепче стали» Воина (PLAN 4.353): ПЗ ниже 0, но вместо «При смерти» — как ниже порога ранения
      steelWill: int(0),
      // +% к шансу поджечь, заморозить, сбить с ног своими атаками и заклинаниями («Буря»)
      statusChance: int(0),
      // + к броску места критического ранения (отвар катакана)
      critLocation: int(0),
      // Обезболивание: штрафы критических ранений и «при смерти» мягче на столько (травы — 2, BS — 4; тип upgrade)
      pain: int(0)
    })
  };
}

/* -------------------------------------------------------------------------- */

/** Смягчить штрафы критических ранений на n (обезболивающее): каждый отрицательный — к нулю, не дальше. */
function easeCritPenalties(crit, n) {
  const ease = v => (v < 0 ? Math.min(0, v + n) : v);
  for (const group of [crit.stats, crit.skills, crit.derived, crit.armBy]) {
    for (const k of Object.keys(group ?? {})) group[k] = ease(group[k]);
  }
  for (const k of ["action", "magic", "duel", "empathicDuel", "sight", "arm", "flight", "wingAction", "tailAction"]) crit[k] = ease(crit[k] ?? 0);
}

/** Сложить модификаторы всех критических ранений актора в их текущем состоянии. */
export function collectCritMods(actor) {
  const out = {
    stats: {}, skills: {}, derived: {}, mult: {},
    action: 0, magic: 0, duel: 0, empathicDuel: 0, sight: 0, arm: 0,
    flight: 0, wingAction: 0, tailAction: 0, flightSpdMod: 0, flightSpdMult: 1,
    headMult: 3, bleedExtra: 0, acid: 0, bleeding: false, poisoned: false, suffocating: false,
    armDisabled: false, wingDisabled: false, noFlight: false, tailDisabled: false, tailBalanceSave: false,
    death: false, wounds: [],
    // Штрафы ран руки по рукам: действуют только на действия той рукой, поэтому две руки не складываются
    armBy: {}
  };
  for (const item of actor?.itemTypes?.critWound ?? []) {
    const m = item.system.mods;
    out.wounds.push(item);
    for (const group of ["stats", "skills", "derived"]) {
      for (const [k, v] of Object.entries(m[group] ?? {})) out[group][k] = (out[group][k] ?? 0) + v;
    }
    // Множители не складываются: берём самый суровый
    for (const [k, v] of Object.entries(m.mult ?? {})) out.mult[k] = Math.min(out.mult[k] ?? 1, v);
    if (m.mult?.flightSpd) out.flightSpdMult = Math.min(out.flightSpdMult, m.mult.flightSpd);
    for (const k of ["action", "magic", "duel", "empathicDuel", "sight", "arm", "bleedExtra", "flight", "wingAction", "tailAction"]) out[k] += m[k] ?? 0;
    if (m.flightSpd) out.flightSpdMod += m.flightSpd;
    // Кислоту «Раны в живот» гасит щелочной порошок (флаг раны vedmak.acidNeutralized)
    if (!item.flags?.vedmak?.acidNeutralized) out.acid += m.acid ?? 0;
    if (m.arm) {
      const loc = item.system.location || "arm";
      out.armBy[loc] = (out.armBy[loc] ?? 0) + m.arm;
    }
    if (m.headMult) out.headMult = Math.max(out.headMult, m.headMult);
    for (const k of ["bleeding", "poisoned", "suffocating", "armDisabled", "wingDisabled", "noFlight", "tailDisabled", "tailBalanceSave", "death"]) out[k] ||= !!m[k];
    // Усложнённые критические ранения хоумрула (стр. 2): доп. кровотечение (+2), штраф Уст (−1), ошеломление до стабилизации
    const cc = ctOpt("complexCrits") ? item.flags?.vedmak?.ctComplexCrit : null;
    if (cc && item.system.state === "fresh") {
      if (cc.bleedExtra) out.bleedExtra += cc.bleedExtra;
      if (cc.bleeding) out.bleeding = true;
      if (cc.stunMod) out.derived.stun = (out.derived.stun ?? 0) + cc.stunMod;
      if (cc.staggerUntilStabilized) out.ctStaggered = true;
    }
  }
  return out;
}

/**
 * Броня по частям тела. Надетые предметы брони складываются по правилу слоёв (стр. 155):
 * не больше трёх слоёв; более лёгкий слой даёт бонус к более тяжёлому по разности ПБ.
 * У чудовищ естественная броня (`natural`) действует на все части тела как ещё один слой.
 * Врождённая прочность (`innate`, «Закалённый» краснолюдов) просто прибавляется и не разрушается (стр. 23).
 */
export function computeArmor(actor, { natural = 0, innate = 0, bodyType = "humanoid", wornOff = false, witcherSets = null, pata: prePata = undefined } = {}) {
  const locations = bodyType === "monster" ? LOCATIONS_MONSTER : LOCATIONS_HUMANOID;
  // wornOff — надетое не учитывается (Истинная форма высшего вампира: только органическая броня)
  const pieces = [];
  const shields = [];
  let encumbrance = 0;
  if (!wornOff) {
    for (const i of actor?.itemTypes?.armor ?? []) {
      if (!i.system.equipped) continue;
      if (i.system.isShield) shields.push(i);
      else pieces.push(i);
      encumbrance += i.system.effectiveEncumbrance ?? i.system.encumbrance ?? 0;
    }
  }
  const slotFor = CONFIG.VEDMAK?.ARMOR_SLOT_FOR ?? {};
  // Пата (хоумрул, стр. 8): 8 ПБ брони для вооружённой руки (правая рука)
  const pata = wornOff ? null
    : prePata !== undefined ? prePata
    : (ctEnabled() ? (actor?.itemTypes?.weapon ?? []).find(w => w.system?.equipped && ctNorm(w.name) === "пата") : null);
  const wSets = wornOff ? new Set() : (witcherSets ?? activeWitcherSets(actor));

  const result = {};
  for (const [loc, cfg] of Object.entries(locations)) {
    const slot = slotFor[loc] ?? loc;
    const layers = [];
    for (const i of pieces) {
      const slotSp = i.system.sp[slot];
      if (slotSp?.max > 0) layers.push({ id: i.id, name: i.name, value: slotSp.value, max: slotSp.max, item: i });
    }
    if (pata && slot === "rightArm") layers.push({ id: pata.id, name: `${pata.name} (перчатка)`, value: 8, max: 8 });
    if (natural > 0) layers.push({ id: null, name: "Естественная броня", value: natural, max: natural });
    const active = layers.filter(l => l.value > 0).sort((a, b) => a.value - b.value).slice(-3);
    let sp = 0;
    for (const layer of active) {
      if (!sp) { sp = layer.value; continue; }
      const hi = Math.max(sp, layer.value), lo = Math.min(sp, layer.value);
      sp = hi + layerBonus(hi - lo);
    }
    // Сопротивление дают только слои, что ещё держат удар: разбитый слой (ПБ 0) не защищает и от типа урона
    const resist = new Set();
    for (const l of active) {
      if (!l.item) continue;
      for (const k of l.item.system.allResistances ?? []) resist.add(k);
    }
    if (wSets.has("manticore") && active.length) { resist.add("bleeding"); resist.add("fire"); }
    if (wSets.has("bear") && active.length) { resist.add("frost"); }
    if (innate > 0) sp += innate;
    result[loc] = {
      key: loc, label: cfg.label, mult: cfg.mult, penalty: cfg.penalty, slot,
      sp, layers, resist: [...resist], innate,
      // Самый тяжёлый целый слой — он первым теряет ПБ при пробивании
      outer: active.at(-1) ?? null
    };
  }
  return { locations: result, encumbrance, shields };
}

/** Сколько килограммов персонаж тащит на себе: всё имущество с весом, с учётом количества (стр. 48). */
export function carriedWeight(actor) {
  let total = 0;
  // Вещь в контейнере — с его поправкой веса; контейнер «не при себе» уносит и её (PLAN 4.313)
  for (const item of actor?.items ?? []) total += carriedItemWeight(item, actor);
  // Монеты (настройка мира «Вес монет»)
  if (actor?.system?.money && coinWeightEnabled()) total += coinWeightKg(actor.system.money);
  return Math.round(total * 10) / 10;
}

/**
 * Посчитать всё производное. Вызывается из prepareDerivedData модели после
 * применения Active Effects, поэтому модификаторы уже лежат в `mod`.
 * @param {object} system — данные актора (this модели)
 * @param {object} [opts]
 * @param {number} [opts.baseVigor] — Энергия от профессии и древа
 * @param {number} [opts.naturalArmor] — естественная броня чудовища
 * @param {number} [opts.innateArmor] — врождённая прочность, прибавляется к любой броне
 * @param {string} [opts.bodyType] — таблица частей тела
 * @param {object} [opts.extra] — бонусы к максимумам от расы, древа и школы (не хранятся в данных)
 * @param {object} [opts.caps] — пределы итоговых параметров (Эмп ведьмака ≤ 6)
 * @param {object} [opts.floors] — нижние пределы параметров (Эмп ведьмака ≥ 1)
 * @param {number} [opts.evMod] — поправка к скованности движений (Школа Медведя −2)
 * @param {number} [opts.meleeBodyMod] — поправка Тел для урона в рукопашной и захвата (гномы −3)
 */
/** Надетая инвалидная коляска («Ведьмачьи протезы и коляски», стр. 3): снимает штрафы крит. ранений к Скор, Уклонению и Атлетике. */
export function equippedWheelchair(actor) {
  for (const g of actor?.itemTypes?.gear ?? []) {
    if (!g.system?.equipped) continue;
    const nm = String(g.name ?? "").toLowerCase().replace(/ё/g, "е").trim();
    if (nm === "качественная инвалидная коляска") return { name: g.name, swimClimbMod: -1 };
    if (nm === "обычная инвалидная коляска" || /инвалидная коляска/.test(nm)) return { name: g.name, swimClimbMod: -3 };
  }
  return null;
}

/** Сбросить модификаторы к исходным (_source) перед пересчётом: делает повторный actor.prepareData() идемпотентным. */
export function resetModFields(system) {
  const src = system._source ?? {};
  for (const [k, stat] of Object.entries(system.stats ?? {})) {
    stat.mod = Number(src.stats?.[k]?.mod) || 0;
  }
  for (const [k, skill] of Object.entries(system.skills ?? {})) {
    skill.mod = Number(src.skills?.[k]?.mod) || 0;
  }
  for (const k of Object.keys(system.fx ?? {})) {
    system.fx[k] = Number(src.fx?.[k]) || 0;
  }
}

/**
 * Собрать модификаторы надетых предметов (броня, глифы, оружие, мутагены, татуировки, протезы, приёмы)
 * и активных комплектов ведьмачьей брони (общий хелпер для CharacterData и гуманоидных MonsterData).
 */
export function collectActorItemMods(actor, { ownSchool = "", schoolsMap = null, ctOn = ctEnabled() } = {}) {
  const itemMods = [];
  let extraSchoolEv = 0;
  let extraSchoolVigor = 0;
  let mutagenCount = 0;
  let implantCount = 0;
  const schools = schoolsMap ?? witcherSchools();

  for (const item of actor?.items ?? []) {
    const s = item.system;
    const type = item.type;
    if (type === "armor" && s.equipped) {
      if (s.mods?.length) itemMods.push(...s.mods);
      // Глифовы слова на надетой броне («Заблуждение», «Защита») — поправки как у самой брони (PLAN 4.179)
      for (const e of s.enhancements ?? []) {
        if (e.kind === "glyph") {
          const gm = glyphFx(e.name)?.mods;
          if (gm?.length) itemMods.push(...gm);
        }
      }
    } else if (type === "weapon" && s.equipped) {
      if (s.mods?.length) itemMods.push(...s.mods);
    } else if (type === "alchemical" && s.isMutagen && s.applied) {
      if (s.mods?.length) itemMods.push(...s.mods);
      // Вживлённые руны и глифы — отдельно: гнёзд мутагенов они не занимают (автор, 07.10)
      const imp = item.flags?.vedmak?.implant;
      if (!imp) mutagenCount++;
      else if (!imp.extra) implantCount++;
    } else if (type === "gear") {
      // Нанесённая татуировка «Офира и Зеррикании» и надетые протезы/модификации
      if (s.mods?.length && (s.tattoo?.applied || (s.equipped && (s.category === "prosthetic" || s.category === "prostheticMod")))) {
        itemMods.push(...s.mods);
      }
    } else if (type === "technique" && ctOn && s.learned) {
      if (s.mods?.length) itemMods.push(...s.mods);
      if (s.isSchool && s.schoolKey && s.schoolKey !== ownSchool) {
        const sc = schools[s.schoolKey];
        if (sc) {
          if (sc.mods?.length) itemMods.push(...sc.mods);
          if (sc.ev) extraSchoolEv += sc.ev;
          if (sc.vigor) extraSchoolVigor += sc.vigor;
        }
      }
    }
  }

  // Хоумрул «Боевые приёмы»: комплекты ведьмачьей брони (стр. 12) и трата Реа на реакции
  const witcherSets = activeWitcherSets(actor);
  if (witcherSets.has("viper")) itemMods.push({ target: "skills.stealth", value: 2 });
  if (witcherSets.has("griffin")) {
    itemMods.push({ target: "skills.spellCasting", value: 2 }, { target: "skills.resistMagic", value: 1 });
  }
  if (witcherSets.has("bear")) {
    itemMods.push({ target: "skills.intimidation", value: 2 }, { target: "skills.endurance", value: 2 });
  }
  if (ctOn) {
    // Временная трата Реа на реакции в активном бою (восстанавливается по окончании боя)
    const refSpent = Math.max(0, Number(actor?.flags?.vedmak?.ctRefSpent ?? 0));
    if (refSpent > 0) itemMods.push({ target: "stats.ref", value: -refSpent });
  }

  return { itemMods, witcherSets, extraSchoolEv, extraSchoolVigor, mutagenCount, implantCount };
}

/** Применить модификаторы `{target, value}` к параметрам, навыкам и производным бонусам актёра. */
export function applyActorMods(system, mods, { extra, caps, floors }) {
  let innateArmor = 0;
  let meleeBodyMod = 0;
  for (const { target, value } of mods ?? []) {
    const [group, key] = String(target ?? "").split(".");
    if (group === "stats" && system.stats?.[key]) system.stats[key].mod += value;
    else if (group === "skills" && system.skills?.[key]) system.skills[key].mod += value;
    else if (group === "bonus" && key in extra) extra[key] += value;
    else if (group === "cap") caps[key] = Math.min(caps[key] ?? Infinity, value);
    else if (group === "floor") floors[key] = Math.max(floors[key] ?? -Infinity, value);
    else if (target === "armor") innateArmor += value;
    else if (target === "melee.body") meleeBodyMod += value;
  }
  return { innateArmor, meleeBodyMod };
}

export function prepareCommonDerived(system, { baseVigor = 0, naturalArmor = 0, innateArmor = 0, bodyType = "humanoid",
  extra = {}, caps = {}, floors = {}, evMod = 0, meleeBodyMod = 0, wornOff = false, hpMult = 1,
  witcherSets = null, dimeritium: preDimeritium = undefined } = {}) {
  const actor = system.parent;
  const crit = collectCritMods(actor);
  // Обезболивающее: каждый штраф критических ранений мягче на N (до нуля)
  const pain = Math.max(0, system.fx?.pain ?? 0);
  if (pain) easeCritPenalties(crit, pain);

  // Один проход по actor.items: вес, «Запах крови», коляска, пата, протезы (двимерит/огонь) и лучший фокус
  const hpOn = hpEnabled();
  const ctOn = ctEnabled();
  let weightTotal = 0;
  let scentOfBlood = false;
  let wheelchair = null;
  let pata = null;
  let dimLimb = null;
  let hasEquippedProsthetic = false;
  let weaponFocus = 0, weaponFocusItem = "", weaponFocusSignsOnly = false;
  let gearFocus = 0, gearFocusItem = "";
  const contCache = new Map();
  const resolveContainer = item => {
    const cid = item?.system?.inside;
    if (!cid || cid === item.id) return null;
    if (contCache.has(cid)) return contCache.get(cid);
    const c = containerOf(item, actor);
    contCache.set(cid, c);
    return c;
  };
  for (const item of actor?.items ?? []) {
    const s = item.system;
    const c = s?.inside ? resolveContainer(item) : null;
    const stored = Boolean(s?.stored || c?.system?.stored);
    if (!stored) {
      const w = Number(s?.weight);
      if (Number.isFinite(w) && w > 0) weightTotal += w * (s.quantity ?? 1) * (c ? containerFactor(c) : 1);
      if (hpOn && !scentOfBlood && (Number(s?.quantity) || 0) > 0 && hpNorm(item.name) === "сырое мясо") {
        scentOfBlood = true;
      }
    }
    if (!s?.equipped) continue;
    if (item.type === "weapon") {
      if (!wornOff && ctOn && !pata && ctNorm(item.name) === "пата") pata = item;
      let n = s.effect("focus") ? Math.max(1, s.effectNumber("focus")) : 0;
      let signsOnly = false;
      const gf = s.effect("greaterFocus");
      if (gf && 3 > n) {
        n = 3;
        signsOnly = /знак/i.test(String(gf.value ?? ""));
      }
      if (n > weaponFocus) { weaponFocus = n; weaponFocusItem = item.name; weaponFocusSignsOnly = signsOnly; }
    } else if (item.type === "gear") {
      if (!wheelchair && /коляск/i.test(item.name ?? "")) {
        const nm = String(item.name ?? "").toLowerCase().replace(/ё/g, "е").trim();
        if (nm === "качественная инвалидная коляска") wheelchair = { name: item.name, swimClimbMod: -1 };
        else if (nm === "обычная инвалидная коляска" || /инвалидная коляска/.test(nm)) wheelchair = { name: item.name, swimClimbMod: -3 };
      }
      const isPros = s.category === "prosthetic";
      let part = null;
      if (isPros) {
        hasEquippedProsthetic = true;
        part = prostheticPart(item.name);
        if (!dimLimb && part?.dimeritium) dimLimb = item;
      }
      const n = Math.max(Number(s.focus) || 0, part?.focus ?? 0);
      if (n > gearFocus) { gearFocus = n; gearFocusItem = item.name; }
    }
  }
  if (actor?.system?.money && coinWeightEnabled()) weightTotal += coinWeightKg(actor.system.money);
  const carried = Math.round(weightTotal * 10) / 10;

  // Инвалидная коляска («Ведьмачьи протезы и коляски», стр. 3): любое снижение Скор, Уклонения и Атлетики от критических ранений сводится на нет
  if (wheelchair) {
    if ((crit.stats.spd ?? 0) < 0) crit.stats.spd = 0;
    if ((crit.mult["stats.spd"] ?? 1) < 1) delete crit.mult["stats.spd"];
    if ((crit.skills.dodge ?? 0) < 0) crit.skills.dodge = 0;
    if ((crit.mult["skills.dodge"] ?? 1) < 1) delete crit.mult["skills.dodge"];
    if ((crit.skills.athletics ?? 0) < 0) crit.skills.athletics = 0;
    if ((crit.mult["skills.athletics"] ?? 1) < 1) delete crit.mult["skills.athletics"];
  }
  const armor = computeArmor(actor, { natural: naturalArmor, innate: innateArmor + (system.fx?.sp ?? 0), bodyType, wornOff, witcherSets, pata });
  const ev = Math.max(0, armor.encumbrance + (armor.encumbrance ? evMod : 0));
  const d = system.derived ??= {};
  const bonus = key => (system.bonus[key] ?? 0) + (extra[key] ?? 0) + (system.fx?.[key] ?? 0);

  // «Сырые» параметры (основа + эффекты) — от них считаются ПЗ, Вын, Уст, Отдых:
  // штрафы ранений к Тел не влияют на ПЗ (стр. 158).
  for (const [key, stat] of Object.entries(system.stats)) {
    let value = stat.base + stat.mod;
    if (caps[key] !== undefined) value = Math.min(value, caps[key]);
    if (floors[key] !== undefined) value = Math.max(value, floors[key]);
    stat.raw = Math.max(0, value);
    stat.abbr = STATS[key].abbr;
    stat.label = STATS[key].label;
  }
  const raw = k => system.stats[k].raw;
  const bw = Math.floor((raw("body") + raw("will")) / 2);

  // Переносимый вес и перегруз: сверх предела −1 к Реа, Лвк и Скор за каждые полные 5 кг (стр. 48)
  // Аудит R3 (MECH-2): производные не уходят ниже нуля (иначе отдых наносит урон, а перегруз — при 0 кг)
  d.enc = Math.max(0, raw("body") * 10 + bonus("enc") + (crit.derived.enc ?? 0));
  d.carried = carried;
  d.overload = Math.max(0, Math.floor((d.carried - d.enc) / 5));

  const df = aggregateDiseaseFlags(actor);
  d.diseaseFlags = df;

  // Итоговые параметры: ранения, скованность движений (Реа и Лвк, не ниже 1 — стр. 79), множители ран
  for (const [key, stat] of Object.entries(system.stats)) {
    let total = stat.raw + (crit.stats[key] ?? 0);
    if (ev && ["ref", "dex"].includes(key)) total = Math.max(Math.min(1, total), total - ev);
    if (d.overload && ["ref", "dex", "spd"].includes(key)) total = Math.max(Math.min(1, total), total - d.overload);
    const mult = crit.mult[`stats.${key}`];
    if (mult) total = Math.floor(total * mult);
    if (key === "spd" && df.halfSpd) total = Math.floor(total / 2);
    stat.total = Math.max(0, total);
    stat.penalty = stat.total - stat.raw;
  }
  const s = k => system.stats[k].total;

  d.stun = Math.min(10, bw) + bonus("stun") + (crit.derived.stun ?? 0);
  d.stunBase = Math.min(10, bw) + bonus("stun");
  const hasStrongLegs = !!actor?.effects?.some(e => e.active && e.flags?.vedmak?.magicalGiftEffect?.key === "strongLegs");
  d.run = Math.max(0, s("spd") * 3 + bonus("run"));
  d.leap = Math.floor(d.run / 5) * (hasStrongLegs ? 2 : 1);
  // Скорость и штраф полёта с учётом критических ранений крыльев (хоумрул Tails & Wings)
  d.flightMod = crit.flight ?? 0;
  d.flightSpd = crit.noFlight
    ? 0
    : Math.max(0, Math.floor((s("spd") + (crit.flightSpdMod ?? 0)) * (crit.flightSpdMult ?? 1)));
  d.flightRun = d.flightSpd * 3;
  d.rec = Math.max(0, Math.floor((bw + bonus("rec") + (crit.derived.rec ?? 0)) * (crit.mult.rec ?? 1)));
  d.liftMax = raw("body") * 50;
  d.resolve = Math.floor((raw("will") + raw("int")) / 2) * 5;
  // Урон в рукопашной и захват — по Тел, у гномов на 3 ниже («Коротышка», «Книга сказаний»)
  d.meleeBody = Math.max(1, raw("body") + meleeBodyMod);
  Object.assign(d, bodyTable(d.meleeBody));
  // Бонусы урона: эликсиры («Гром»), мутагены, реликвии
  d.damageBonus = (extra.damage ?? 0) + (system.fx?.damage ?? 0);
  d.meleeBonus += (extra.meleeDamage ?? 0) + (system.fx?.meleeDamage ?? 0);

  // hpMult — медвежья форма берсерка: ПЗ вдвое (character/bear-form.mjs)
  system.hp.max = Math.max(1, (bw * 5 + bonus("hp")) * hpMult);
  let staMax = Math.floor((bw * 5 + bonus("sta") + (crit.derived.sta ?? 0)) * (crit.mult.sta ?? 1));
  if (df.halfMaxSta) staMax = Math.floor(staMax / 2);
  system.sta.max = Math.max(0, staMax);
  d.woundThreshold = Math.floor(system.hp.max / 5);
  // Касание двимерита (стр. 167): Энергия падает до 0, пока длится контакт (magic/dimeritium.mjs)
  // «Устойчивость к двимериту» мага: устоял — половина Энергии
  const dimeritium = preDimeritium !== undefined
    ? preDimeritium
    : actor?.effects?.find(e => e.active && e.flags?.vedmak?.dimeritium);
  // Двимеритовый протез («Лавка Клауса и Нострадамуса»): носитель под двимеритом и творить не может
  const fullVigor = Math.max(0, baseVigor + bonus("vigor"));
  d.vigor = (dimLimb || df.vigorZero) ? 0 : !dimeritium ? fullVigor : dimeritium.flags.vedmak.dimeritium.resisted ? Math.floor(fullVigor / 2) : 0;
  d.dimeritium = !!dimeritium || !!dimLimb;
  d.dimeritiumLimb = dimLimb?.name ?? "";

  // «Масштабируемый протез» («Лавка Клауса и Нострадамуса»): защита и блокирование огненных атак и заклинаний
  const fireLimb = hasEquippedProsthetic ? (fireProstheses(actor)[0] ?? null) : null;
  d.fireProsthesis = fireLimb?.name ?? "";
  d.prostheticResist = fireLimb ? ["fire", "elemental"] : [];
  d.wheelchair = wheelchair;

  // Фокусирующий предмет в руках (сохраняем приоритет оружия при равенстве с gear, как в оригинале)
  let focus = weaponFocus, focusItem = weaponFocusItem, focusSignsOnly = weaponFocusSignsOnly;
  if (gearFocus > focus) { focus = gearFocus; focusItem = gearFocusItem; focusSignsOnly = false; }
  d.focus = focus;
  d.focusItem = focusItem;
  d.focusSignsOnly = focusSignsOnly;

  // Бой
  d.encumbrance = ev;
  d.armor = armor.locations;
  d.shields = armor.shields;
  d.bodyType = bodyType;
  d.actionMod = crit.action;
  d.duelMod = crit.duel;
  d.empathicDuelMod = crit.empathicDuel;
  d.sightMod = crit.sight;
  // Ранение руки (стр. 158–160): в какой руке оружие, система не знает — берём худшую руку
  const [armLoc, armMod] = Object.entries(crit.armBy).sort((a, b) => a[1] - b[1])[0] ?? ["", 0];
  d.armMod = Math.min(0, armMod);
  d.armLabel = d.armMod ? (LOCATIONS_HUMANOID[armLoc]?.label ?? LOCATIONS_MONSTER[armLoc]?.label ?? "").toLowerCase() : "";
  d.headMult = crit.headMult;
  d.crit = crit;

  // Состояние здоровья: ниже порога ранения Реа/Лвк/Инт/Воля ×½ (стр. 156),
  // при смерти (ПЗ < 0) — все параметры ×⅓ (стр. 162).
  const hp = system.hp.value;
  // «Крепче стали» Воина: при ПЗ ниже 0 он не при смерти, а ниже порога ранения (PLAN 4.353)
  const steelWill = hp < 0 && system.fx?.steelWill > 0;
  d.dying = hp < 0 && !steelWill;
  const skipDyingPenalty = d.dying && (system.fx?.ignoreDying > 0);
  d.wounded = (steelWill || (!d.dying && hp < d.woundThreshold)) && !(system.fx?.ignoreWound > 0);
  for (const [key, stat] of Object.entries(system.stats)) {
    let eff = stat.total;
    // При смерти ⅓; «Росомаха» / «Отвар из феникса» (ignoreDying) снимают штраф «При смерти»; обезболивающее возвращает до N
    if (d.dying && !skipDyingPenalty) eff = Math.min(stat.total, Math.floor(eff / 3) + pain);
    else if (d.wounded && ["ref", "dex", "int", "will"].includes(key)) eff = Math.floor(eff / 2);
    stat.effective = eff;
  }
  // При смерти ⅓ и у дополнительных параметров (стр. 162): Бег и Прыжок посчитаны выше от итоговой Скор.
  // Уст не трогаем — порог испытания против смерти берётся до штрафа
  if (d.dying && !skipDyingPenalty) {
    d.run = Math.floor(d.run / 3);
    d.leap = Math.floor(d.run / 5) * (hasStrongLegs ? 2 : 1);
    d.flightSpd = Math.floor(d.flightSpd / 3);
    d.flightRun = Math.floor(d.flightRun / 3);
  }

  // «Путь охотника» — Запах крови: неся Сырое мясо (!stored), персонаж получает −2 к Скрытности.
  d.scentOfBlood = scentOfBlood;

  // Навыки: основа = параметр + навык (стр. 50) + штрафы ранений; СД вычитается из магических навыков (стр. 79)
  for (const [key, skill] of Object.entries(system.skills)) {
    const def = SKILLS[key];
    skill.stat = def.stat;
    skill.label = def.label;
    skill.difficult = !!def.difficult;
    let bonus = crit.skills[key] ?? 0;
    if (MAGIC_SKILLS.includes(key)) bonus += crit.magic - ev;
    // Врождённый штраф расы (−5 к Силе у гнома, −4 к Вниманию у боболака) действует и без вложенных очков
    skill.total = skill.value + skill.mod;
    skill.scentPenalty = (key === "stealth" && d.scentOfBlood) ? HUNT_CONSTANTS.scentOfBloodPenalty : 0;
    skill.penalty = bonus + crit.action + skill.scentPenalty;
    let base = system.stats[def.stat].effective + skill.total + skill.penalty;
    const mult = crit.mult[`skills.${key}`];
    if (mult) base = Math.floor(base * mult);
    skill.base = Math.max(0, base);
    skill.trained = skill.total > 0;
  }
}
