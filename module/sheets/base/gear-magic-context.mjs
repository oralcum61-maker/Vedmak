// Контекст вкладок «Снаряжение» и «Магия»: строки оружия и брони, группы вещей, кошелёк, знаки, заклинания и DOM-подсветка знака.

import { SKILLS } from "../../config/skills.mjs";
import { weaponEffectTip, ARMOR_RESIST_HINTS, ENCUMBRANCE_HINT, RESIST_LABELS } from "../../config/items.mjs";
import { ctOpt, WITCHER_ARMOR_SETS } from "../../config/combat-techniques.mjs";
import { prostheticStats } from "../../combat/prosthetics.mjs";
import { levelLabel, ELEMENT_GLYPHS, SIGN_FORMS, MAGIC_LEARNING, DIMERITIUM_TOUCH } from "../../config/magic.mjs";
import { spellAutomation } from "../../config/spell-auto.mjs";
import { vigorUsed, maintainedSpells, costNote, activeHexesOf } from "../../magic/cast.mjs";
import { isLightSource, lightRemainingLabel } from "../../character/light.mjs";
import { chaosSummary } from "../../config/tome-of-chaos-core.mjs";
import { currencies, toCrowns, coinWeightKg, coinWeightEnabled, formatRate, worldCurrency } from "../../config/money.mjs";
import { compareRu, plainText, plural } from "../../util.mjs";
import { ccEnabled, isContrabandItem } from "../../config/campaign-chronicles.mjs";
import { isContainer, containerOf, containerContents, containerFactor, isAway, SIZE_SHORT } from "../../config/containers.mjs";
import { getMountState } from "../../combat/mounted-state.mjs";
import { ALCHEMY_ACTIONS } from "../../config/crafting.mjs";
import { buildTrophyContext } from "../../config/trophies-core.mjs";

/* ----------------------- Вкладка «Снаряжение»: строки ----------------------- */

/** Насечки шкалы: по одной на единицу; длинная шкала (больше 20) — просто доля полосы. */
export function notches(value, max) {
  if (!(max > 0)) return { segs: [], pct: 0, long: false };
  const long = max > 20;
  return {
    long, pct: Math.max(0, Math.min(100, Math.round((value / max) * 100))),
    segs: long ? [] : Array.from({ length: max }, (_, i) => ({ on: i < value }))
  };
}

/** Оружие: символы урона и хвата, насечки надёжности, ленты состояния. */
export function weaponRow(item) {
  const s = item.system;
  const types = new Set(s.damageTypes ?? []);
  const rel = s.reliability ?? { value: 0, max: 0 };
  const carry = s.carryClass;
  return {
    id: item.id, img: item.img, name: item.name, system: s,
    equipped: !!s.equipped, stored: !!s.stored, broken: rel.max > 0 && rel.value <= 0, relic: !!s.relic,
    oil: s.activeOil ? s.oil.name : "", runes: s.runes ?? [], crossbowMods: s.crossbowMods ?? [],
    skillLabel: SKILLS[s.skill]?.label ?? "", silver: s.isSilver ? `серебро ${s.silverDamage}` : "",
    acc: s.accuracy > 0 ? `+${s.accuracy}` : `${s.accuracy}`,
    slashing: types.has("slashing"), piercing: types.has("piercing"), bludgeoning: types.has("bludgeoning"), elemental: types.has("elemental"),
    typesLabel: [...types].map(t => CONFIG.VEDMAK.DAMAGE_TYPES[t]?.label ?? t).join(", ") || "—",
    twoHanded: (s.hands ?? 1) >= 2, noHands: (s.hands ?? 1) === 0,
    rel: { value: rel.value, max: rel.max, ...notches(rel.value, rel.max) },
    range: s.range || "—", weight: s.weight ?? 0, goLabel: s.isRanged ? "Выстрел" : "Атака",
    carryLabel: carry === "sidearm" ? "поясное" : carry === "military" ? "армейское" : "",
    carryTip: carry === "sidearm"
      ? "Поясное оружие: носится на поясе, меньше ограничений в городах"
      : carry === "military" ? "Армейское оружие: изготовка — минимум полный ход, привлекает внимание стражи" : "",
    handfulMax: s.handfulMax || 0,
    // Свойства оружия метками с подсказкой, что каждое делает (PLAN 4.319); руны — своими метками ниже
    props: (s.effects ?? []).filter(e => !e.source && !(e.key === "silver" && s.isSilver)).map(e => ({
      label: `${CONFIG.VEDMAK.WEAPON_EFFECTS?.[e.key]?.label ?? e.key}${e.value ? ` ${e.value}` : ""}`.toLowerCase(),
      tip: weaponEffectTip(e.key, e.value)
    }))
  };
}

/** Части тела по таблице попаданий: символ части, в левой половине тела — зеркально. */
const ARMOR_PARTS = [
  { key: "head", kind: "head" }, { key: "torso", kind: "torso" },
  { key: "rightArm", kind: "arm" }, { key: "leftArm", kind: "arm", flip: true },
  { key: "rightLeg", kind: "leg" }, { key: "leftLeg", kind: "leg", flip: true }
];

/** Броня: символы закрытых частей с прочностью (цела, изношена, разбита, не закрыта), класс щитками. */
export function armorRow(item) {
  const s = item.system;
  const LOC = CONFIG.VEDMAK.ARMOR_LOCATIONS ?? {};
  const parts = ARMOR_PARTS.map(p => {
    const sp = s.sp?.[p.key] ?? { value: 0, max: 0 };
    const covered = sp.max > 0;
    const state = !covered ? "none" : sp.value <= 0 ? "broken" : sp.value <= sp.max / 2 ? "worn" : "ok";
    return {
      ...p, state, covered, value: sp.value, max: sp.max,
      tip: covered ? `${LOC[p.key] ?? p.key}: ${sp.value} / ${sp.max}` : `${LOC[p.key] ?? p.key}: не закрыта`
    };
  });
  const cls = { light: 1, medium: 2, heavy: 3 }[s.weightClass] ?? 1;
  const rel = s.reliability ?? { value: 0, max: 0 };
  const fl = item.flags?.vedmak ?? {};
  const setGearOn = !!ctOpt("witcherSetGear");
  const wSet = setGearOn && fl.witcherSet ? WITCHER_ARMOR_SETS[fl.witcherSet] : null;
  const hasVisor = !!(setGearOn && !s.isShield && (fl.hasVisor || String(item.name ?? "").toLowerCase().replace(/ё/g, "е").trim() === "шлем медведя"));
  return {
    id: item.id, img: item.img, name: item.name, system: s,
    equipped: !!s.equipped, stored: !!s.stored, relic: !!s.relic, enhancements: s.enhancements ?? [],
    isShield: !!s.isShield, parts, pips: [1, 2, 3].map(i => ({ on: i <= cls })),
    classLabel: CONFIG.VEDMAK.ARMOR_WEIGHT_CLASS?.[s.weightClass] ?? "",
    rel: { value: rel.value, max: rel.max, ...notches(rel.value, rel.max) },
    encumbrance: s.effectiveEncumbrance ?? s.encumbrance ?? 0, weight: s.weight ?? 0,
    canStripArms: !!s._canStripArms, strippedArms: !!fl.strippedArms,
    canStripLegs: !!s._canStripLegs, strippedLegs: !!fl.strippedLegs,
    hasVisor, visorDown: !!fl.visorDown,
    witcherSetLabel: wSet?.label ?? "",
    // Сопротивления и скованность метками с подсказкой (PLAN 4.319)
    resists: (s.allResistances ?? Object.entries(s.resistances ?? {}).filter(([, v]) => v).map(([k]) => k))
      .map(k => ({ label: `сопр. ${RESIST_LABELS[k] ?? k}`, tip: ARMOR_RESIST_HINTS[k] ?? "" })),
    encTip: ENCUMBRANCE_HINT,
    witcherSetTip: wSet ? `${wSet.label}: ${wSet.bonusText} (действует, когда надеты обе части)` : ""
  };
}

/** Подготовить в `context` вкладку «Снаряжение»: оружие, броню, категории вещей, нагрузку и кошелёк. */
export function prepareGearContext(actor, context) {
  const system = actor.system;
  const d = system.derived;
  const pct = (v, m) => (m > 0 ? Math.max(0, Math.min(100, Math.round((v / m) * 100))) : 0);
  // Вещи в контейнерах (PLAN 4.313) — не в общих списках, а в панели своего контейнера
  const loose = i => !containerOf(i, actor);
  const byType = type => actor.itemTypes[type]?.filter(loose).sort((a, b) => a.sort - b.sort) ?? [];
  context.items = { weapons: byType("weapon"), armor: byType("armor"), gear: byType("gear"), spells: byType("spell") };
  context.weaponRows = context.items.weapons.map(weaponRow);
  context.armorRows = context.items.armor.map(armorRow);

  const CATS = CONFIG.VEDMAK.GEAR_CATEGORIES ?? {};
  const wantedOn = ccEnabled("wantedHeat");
  const line = item => {
    const out = {
      id: item.id, name: item.name, img: item.img, system: item.system,
      total: Math.round((item.system.weight ?? 0) * (item.system.quantity ?? 1) * 10) / 10
    };
    if (item.system.category === "prosthetic") out.prosRel = prostheticStats(actor, item).reliability;
    if (item.system.category === "prostheticMod") {
      out.mountedOn = actor.items.get(item.flags?.vedmak?.prosthesis)?.name ?? "";
      out.handCannon = item.system.equipped && /^ручная пушка$/i.test(item.name.trim());
      out.mountedWeapon = actor.items.get(item.flags?.vedmak?.weapon)?.name ?? "";
    }
    if (isLightSource(item)) {
      const lit = item.getFlag("vedmak", "lit");
      out.isLight = true;
      out.lit = !!lit;
      out.litLabel = lit ? lightRemainingLabel(lit.until) : "";
    }
    if (wantedOn && isContrabandItem(item)) out.contraband = true;
    if (isContainer(item)) out.isBag = true;
    const chk = item.flags?.vedmak?.bankCheck;
    if (chk && !chk.cashed) out.canCashCheck = true;
    if (item.flags?.vedmak?.tomeUuid || item.flags?.vedmak?.tomePageFrag) {
      out.canReadTome = true;
      out.isTomeFrag = Boolean(item.flags?.vedmak?.tomePageFrag);
    }
    return out;
  };
  const known = new Set(Object.keys(CATS));
  context.tattooPlaces = Object.fromEntries(Object.entries(CONFIG.VEDMAK.TATTOO_LOCATIONS ?? {}).map(([k, l]) => [k, l.label]));
  const byCat = new Map();
  for (const item of context.items.gear) {
    const rawCat = item.system.category || "general";
    const key = known.has(rawCat) ? rawCat : "unknown";
    let bucket = byCat.get(key);
    if (!bucket) byCat.set(key, bucket = []);
    bucket.push(line(item));
  }
  context.gearGroups = [];
  for (const [key, label] of Object.entries(CATS)) {
    const items = byCat.get(key);
    if (items?.length) context.gearGroups.push({ key, label, items });
  }
  const unknownItems = byCat.get("unknown");
  if (unknownItems?.length) context.gearGroups.push({ key: "unknown", label: "Прочее", items: unknownItems });

  // Сумки, рюкзаки, сундуки: что внутри, сколько весит (сыро и с поправкой), вместимость
  const fmt = v => Math.round(v * 10) / 10;
  context.containers = (actor.itemTypes.gear ?? []).filter(i => isContainer(i) && !i.system.inside)
    .sort((a, b) => a.sort - b.sort).map(c => {
      const { items, raw, carried } = containerContents(c, actor);
      const cap = Number(c.system.container?.capacity) || 0;
      const factor = containerFactor(c);
      return {
        id: c.id, name: c.name, img: c.img, stored: !!c.system.stored, count: items.length,
        countLabel: items.length ? `${items.length} ${plural(items.length, "вещь", "вещи", "вещей")}` : "пусто",
        raw: fmt(raw), carried: fmt(c.system.stored ? 0 : carried),
        factorLabel: factor < 1 ? `вес ×${Math.round(factor * 100)}%` : "",
        sizeLabel: SIZE_SHORT[c.system.container?.maxSize] ?? "",
        cap: fmt(cap), capPct: cap ? Math.min(100, Math.round(raw / cap * 100)) : 0, over: cap > 0 && raw > cap,
        items: items.sort((a, b) => compareRu(a.name, b.name)).map(i => {
          const qty = i.system.quantity ?? 1;
          const inStoredBag = Boolean(c.system.stored);
          const alchAct = !inStoredBag && i.type === "alchemical" && !i.system.applied && qty > 0 ? (i.system.use?.action || "") : "";
          const isFoodConsumable = !inStoredBag && i.type === "gear" && qty > 0 && (
            i.system.category === "food"
            || /еда|провиз|паёк|фляг|вино|пиво|эль|мёд|напит|бинт|мазь|зель|отвар/i.test(`${i.name} ${i.system.effect ?? ""}`)
          );
          let useAction = "", useLabel = "", useIcon = "";
          if (!inStoredBag && i.type === "gear" && (i.flags?.vedmak?.tomeUuid || i.flags?.vedmak?.tomePageFrag)) {
            const isFrag = Boolean(i.flags?.vedmak?.tomePageFrag);
            useAction = "readTome";
            useLabel = isFrag ? "Вклеить лист в фолиант" : "Читать фолиант / табличку";
            useIcon = isFrag ? "fa-scissors" : "fa-book-open";
          } else if (alchAct) {
            useAction = "useAlchemical";
            useLabel = ALCHEMY_ACTIONS[alchAct] || "Применить";
            useIcon = alchAct === "oil" ? "fa-droplet" : alchAct === "throw" ? "fa-bomb"
              : alchAct === "trap" ? "fa-burst" : alchAct === "mutagen" ? "fa-dna" : "fa-flask";
          } else if (isFoodConsumable) {
            useAction = "useBagConsumable";
            useLabel = "Использовать";
            useIcon = i.system.category === "food" ? "fa-utensils" : "fa-hand-sparkles";
          }
          return {
            id: i.id, name: i.name, img: i.img, qty,
            many: qty > 1,
            total: fmt((Number(i.system.weight) || 0) * qty),
            canUse: !!useAction, useAction, useLabel, useIcon
          };
        })
      };
    });
  context.hasContainers = context.containers.length > 0;
  context.trophies = actor.type === "character" ? buildTrophyContext(actor) : { active: null, candidates: [], hasAny: false, hasActive: false, count: 0 };

  context.load = {
    carried: d.carried, enc: d.enc, liftMax: d.liftMax, overload: d.overload,
    pct: pct(d.carried, d.enc), over: d.carried > d.enc
  };
  if (system.money) {
    // Слева — валюта мира из настроек «Валюты и обмен» (PLAN 4.324), итог — тоже в ней
    const main = worldCurrency();
    const rows = currencies().map(c => ({ ...c, main: c.key === main.key, value: system.money[c.key] ?? 0, rateText: formatRate(c.rate) }));
    context.purse = {
      rows,
      crowns: formatRate(toCrowns(system.money)),
      total: formatRate(toCrowns(system.money) / (main.rate || 1)),
      mainAbbr: main.abbr, mainLabel: main.label, mainIsCrowns: main.key === "crowns",
      kg: formatRate(coinWeightKg(system.money)),
      weightOn: coinWeightEnabled(),
      bankEnabled: ccEnabled("continentalBank")
    };
  }
}

/* --------------------------------- Магия --------------------------------- */

const LEVEL_ORDER = { novice: 0, journeyman: 1, master: 2, archPriest: 3 };
// Эмаль кнопки по виду магии: заклинание, знак и дар — фиолет, инвокация — золото, ритуал — сталь, порча — багрянец
const CAST_GO = { spell: "arcane", sign: "arcane", gift: "arcane", invocation: "holy", ritual: "ritual", hex: "hex" };

/** Деления Энергии: влито в этом раунде, будет влито сейчас, перегрузка сверх Энергии и свободное. */
export function energySegments(vigor, used, planned) {
  const total = Math.max(vigor, used + planned);
  return Array.from({ length: Math.min(total, 20) }, (_, n) => ({
    cls: n < used ? (n < vigor ? "spent" : "burn") : n < used + planned ? (n < vigor ? "plan" : "burn") : "free"
  }));
}

/** Карточка заклинания, знака, инвокации, ритуала или порчи для вкладки «Магия». */
export function spellCard(item) {
  const s = item.system;
  const kind = s.kind;
  const levels = kind === "sign" || kind === "gift" ? 2 : kind === "invocation" ? 4 : 3;
  const level = (LEVEL_ORDER[s.level] ?? 0) + 1;
  const glyph = ELEMENT_GLYPHS[s.element];
  const max = s.maxCost || 7;
  const keep = s.maintainMode === "half" ? "½ стоимости / раунд" : s.maintainMode ? "стоимость / раунд"
    : s.maintainCost ? `+${s.maintainCost} Вын / раунд` : "";
  return {
    id: item.id, name: item.name, img: item.img, kind, system: s,
    levelLabel: levelLabel(kind, s.level),
    pips: Array.from({ length: levels }, (_, n) => ({ on: n < level })),
    element: glyph && ["spell", "sign"].includes(kind)
      ? { ...glyph, label: CONFIG.VEDMAK.MAGIC_ELEMENTS[s.element] ?? "" } : null,
    cost: s.variableCost ? `1–${max}` : String(s.staCost ?? 0),
    variable: !!s.variableCost, maxCost: max, keep,
    text: plainText(s.effect || s.description),
    range: s.range, duration: s.duration,
    defense: s.defenseText || CONFIG.VEDMAK.MAGIC_DEFENSES?.[s.defense] || "",
    dc: s.dc || s.dcText || "", preparation: s.preparation,
    castLabel: kind === "ritual" ? "Провести" : kind === "hex" ? "Навести" : "Сотворить",
    go: CAST_GO[kind] ?? "arcane"
  };
}

/**
 * Данные вкладки «Магия»: источник (Энергия, Вын, навыки, фокус, щит), поддерживаемое, знаки ведьмака парами
 * «основной / второй» с подробностью выбранного и карточки остальной магии по видам.
 */
export function magicContext(actor, spells) {
  const system = actor.system;
  const d = system.derived;
  const used = vigorUsed(actor).used;
  const skill = key => system.skills[key]?.base ?? 0;
  const sorted = spells.slice().sort((a, b) =>
    (LEVEL_ORDER[a.system.level] - LEVEL_ORDER[b.system.level]) || compareRu(a.name, b.name));

  // Один проход по sorted: раскладываем магию по видам (знаки + остальные виды)
  const byKind = new Map();
  let hasNonSign = false;
  for (const s of sorted) {
    const k = s.system.kind;
    if (k !== "sign") hasNonSign = true;
    let bucket = byKind.get(k);
    if (!bucket) byKind.set(k, bucket = []);
    bucket.push(s);
  }
  const signs = byKind.get("sign") ?? [];
  const byName = new Map(signs.map(s => [s.name, s]));
  const paired = new Set();
  const signForms = [];
  for (const f of SIGN_FORMS) {
    const base = byName.get(f.base);
    if (!base) continue;
    const alt = byName.get(f.alt);
    paired.add(base.id);
    if (alt) paired.add(alt.id);
    signForms.push({ base: spellCard(base), alt: alt ? spellCard(alt) : null, altName: f.alt, altImg: alt?.img ?? f.altImg });
  }
  for (const s of signs) if (!paired.has(s.id)) signForms.push({ base: spellCard(s), alt: null, altName: "", altImg: "" });
  // Подробность выбранного знака: Вын ступенькой, что даёт каждое очко — подсказкой
  const signDetails = signForms.flatMap(f => [f.base, f.alt].filter(Boolean).map(card => {
    const item = actor.items.get(card.id);
    const auto = spellAutomation(item);
    const max = card.variable ? card.maxCost : 0;
    const start = card.variable ? Math.min(max, Math.max(1, d.vigor - used || 1)) : Number(card.system.staCost) || 0;
    return {
      ...card, pairId: f.base.id, isAlt: card.id !== f.base.id, hasAlt: !!f.alt, altId: f.alt?.id ?? "",
      start, notes: JSON.stringify(card.variable ? Array.from({ length: max }, (_, n) => costNote(auto, n + 1)) : [costNote(auto, start)])
    };
  }));

  const spellGroups = Object.entries(CONFIG.VEDMAK.MAGIC_KINDS).filter(([kind]) => kind !== "sign").map(([kind, label]) => ({
    kind, label, go: CAST_GO[kind],
    note: kind === "ritual" ? `Воля + Проведение ритуалов · ${skill("ritualCrafting")}`
      : kind === "hex" ? `Воля + Наведение порчи · ${skill("hexWeaving")}` : `Воля + Сотворение заклинаний · ${skill("spellCasting")}`,
    items: (byKind.get(kind) ?? []).map(spellCard)
  }));
  const has = kind => (byKind.get(kind)?.length ?? 0) > 0;

  // Щит Квена: сколько осталось — по метке щита (timed.key = "shield")
  const shieldFx = actor.effects.find(e => e.flags?.vedmak?.timed?.key === "shield");
  const shieldLeft = shieldFx ? (shieldFx.flags.vedmak.timed.rounds ? `ещё ${shieldFx.flags.vedmak.timed.rounds} р.`
    : Number.isFinite(shieldFx.duration?.secondsRemaining) ? `ещё ${Math.max(0, Math.ceil(shieldFx.duration.secondsRemaining / (CONFIG.time.roundTime || 3)))} р.` : "") : "";
  const sta = system.sta ?? { value: 0, max: 0 };
  const maintained = maintainedSpells(actor).map(e => {
    const cost = e.flags.vedmak.maintain.cost;
    return { id: e.id, name: e.name, img: e.img, cost, segs: Array.from({ length: Math.min(cost || 0, 10) }, () => ({})) };
  });
  return {
    spellGroups, signForms, signDetails,
    hasSigns: !!signForms.length,
    hasMagic: !!sorted.length,
    magic: {
      used, vigor: d.vigor ?? 0,
      energy: energySegments(d.vigor ?? 0, used, 0),
      energyNote: d.dimeritium ? `Касание двимерита: Энергия ${d.vigor ?? 0}`
        : used ? `${used} из ${d.vigor} уже влито в этом раунде` : "Энергия — сколько Вын можно без вреда влить за раунд",
      sta: { value: sta.value, max: sta.max, pct: sta.max ? Math.round(Math.max(0, Math.min(1, sta.value / sta.max)) * 100) : 0 },
      skills: [
        { key: "spellCasting", label: "Сотворение", value: skill("spellCasting"), show: true },
        { key: "ritualCrafting", label: "Ритуалы", value: skill("ritualCrafting"), show: has("ritual") },
        { key: "hexWeaving", label: "Порча", value: skill("hexWeaving"), show: has("hex") }
      ].filter(k => k.show).map(k => ({ ...k, title: `Воля + ${SKILLS[k.key]?.label ?? k.label}` })),
      focus: d.focus ?? 0, focusItem: d.focusItem ?? "", showFocus: !!d.focus || hasNonSign,
      signNote: `Воля + Сотворение заклинаний · ${skill("spellCasting")}`,
      kinds: Object.entries(CONFIG.VEDMAK.MAGIC_KINDS).map(([kind, label]) => ({ kind, label })),
      shield: system.shield?.value ?? 0, shieldLeft, showShield: !!(system.shield?.value || has("sign") || actor.type === "monster"),
      maintained,
      // Двимерит: касание и его последствия (стр. 167); ячейка — у тех, кто владеет магией
      showDimeritium: !!sorted.length || (d.vigor ?? 0) > 0 || !!d.dimeritium,
      dimeritium: (() => {
        const eff = actor?.effects?.find(e => e.flags?.vedmak?.dimeritium);
        if (!eff) return "";
        const dm = eff.flags.vedmak.dimeritium;
        if (dm.resisted) return "Устойчивость к двимериту: кружится голова, дискомфорт, но половина Энергии и сотворение сохраняются.";
        return DIMERITIUM_TOUCH[dm.row]?.text ?? "";
      })(),
      chaos: chaosSummary(actor),
      learning: Object.entries(MAGIC_LEARNING).map(([level, l]) => ({
        label: levelLabel("spell", level), pips: [1, 2, 3, 4].map(n => ({ on: n <= LEVEL_ORDER[level] + 1 })), ...l,
        checksLabel: `${l.checks} ${l.checks < 5 ? "проверки" : "проверок"}`
      }))
    }
  };
}

/** Подготовить в `context` вкладку «Магия» и активные порчи актёра. */
export function prepareMagicContext(actor, context) {
  const spells = actor.itemTypes.spell?.slice().sort((a, b) => a.sort - b.sort) ?? [];
  Object.assign(context, magicContext(actor, spells));
  context.activeHexes = activeHexesOf(actor);
}

/* --------------------------- Магия: выбор знака --------------------------- */

/** Показать выбранный знак во вкладке «Магия» и обновить полосу Энергии. */
export function applySignPick(sheet) {
  const tab = sheet.element?.querySelector(".magic-tab");
  const details = [...(tab?.querySelectorAll(".sign-detail") ?? [])];
  if (!details.length) return;
  const cur = details.find(d => d.dataset.itemId === sheet.signPick) ?? details[0];
  sheet.signPick = cur.dataset.itemId;
  for (const d of details) d.hidden = d !== cur;
  for (const btn of tab.querySelectorAll("button.sign-medal")) {
    const on = btn.dataset.pairId === cur.dataset.pairId;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  }
  applySignCost(sheet, cur);
}

/** Вын выбранного знака: число, что даёт каждое очко, и как это ляжет на Энергию раунда. */
export function applySignCost(sheet, detail) {
  const id = detail.dataset.itemId;
  const variable = detail.dataset.variable === "true";
  const max = Number(detail.dataset.max) || 7;
  const cost = variable ? Math.max(1, Math.min(max, sheet.signCost[id] ?? (Number(detail.dataset.start) || 1)))
    : Number(detail.dataset.start) || 0;
  if (variable) sheet.signCost[id] = cost;
  detail.dataset.cost = String(cost);
  const out = detail.querySelector(".cost-value");
  if (out) out.textContent = String(cost);
  for (const btn of detail.querySelectorAll("button.cost-step")) {
    btn.disabled = Number(btn.dataset.step) < 0 ? cost <= 1 : cost >= max;
  }
  const notes = JSON.parse(detail.dataset.notes || "[]");
  const strip = sheet.element.querySelector(".magic-tab .energy");
  if (!strip) return;
  const vigor = Number(strip.dataset.vigor) || 0;
  const used = Number(strip.dataset.used) || 0;
  const focus = Number(strip.dataset.focus) || 0;
  const paid = focus ? Math.max(1, cost - focus) : cost;
  const over = Math.max(0, used + paid - vigor);
  const segs = strip.querySelector(".segs");
  segs.replaceChildren(...energySegments(vigor, used, paid).map(s => {
    const i = document.createElement("i");
    i.className = s.cls;
    return i;
  }));
  strip.querySelector(".cap b").textContent = `${Math.min(used + paid, vigor)} из ${vigor}`;
  const note = strip.querySelector(".energy-note");
  note.classList.toggle("bad", !!over);
  note.textContent = over ? `«${detail.dataset.name}» за ${cost}: перегрузка на ${over} — −${over * 5} ПЗ и стихийный откат`
    : `«${detail.dataset.name}» за ${cost}: уйдёт ${paid} Вын${focus ? ` (фокус −${focus})` : ""}`;
  const what = detail.querySelector(".cost-note");
  if (what) {
    const gives = notes[variable ? cost - 1 : 0] || "";
    what.textContent = over ? `сверх Энергии на ${over}` : gives || `в пределах Энергии (${vigor})`;
    what.classList.toggle("bad", !!over);
  }
}

/* ---------------- Вкладка «Бой»: боеприпасы и скакун (PLAN 4.366) ---------------- */

const isArrowItem = g => /стрел/i.test(g.name) && !/болт/i.test(g.name);
const isBoltItem = g => /болт/i.test(g.name) && !/стрел/i.test(g.name);
const isNeutralAmmo = g => !/стрел/i.test(g.name) && !/болт/i.test(g.name);

/**
 * Дополнить контекст вкладки «Бой» персонажа остатком переносимых (`!isAway`) боеприпасов у дальнобойного оружия
 * и компактной плашкой активного скакуна (`flags.vedmak.mount`).
 */
export function enrichCombatAmmoAndMount(actor, context) {
  if (!actor || !context) return;
  const carriedAmmo = (actor.itemTypes.gear ?? []).filter(g =>
    g.system.category === "ammo" && (g.system.quantity ?? 0) > 0 && !isAway(g, actor) && !/скорпио/i.test(g.name)
  );
  const arrows = carriedAmmo.filter(isArrowItem);
  const bolts = carriedAmmo.filter(isBoltItem);
  const neutral = carriedAmmo.filter(isNeutralAmmo);
  const sumQty = list => list.reduce((n, g) => n + (Number(g.system.quantity) || 0), 0);
  const fmtStacks = list => list.map(g => `${g.name} ×${g.system.quantity}`).join(", ");

  for (const a of context.attacks ?? []) {
    const item = a.itemId ? actor.items.get(a.itemId) : null;
    const w = item?.system;
    if (!w?.isRanged) continue;
    if (w.isThrown) {
      const count = Math.max(0, Number(w.quantity ?? 0));
      a.hasAmmo = true;
      a.ammoCount = count;
      a.ammoLabel = "шт.";
      a.ammoEmpty = count <= 0;
      a.ammoTip = count > 0 ? `Метательных при себе: ${count} шт.` : "Запас метательного оружия иссяк";
      continue;
    }
    if (w.isBow || w.isCrossbow) {
      const pool = w.isBow ? [...arrows, ...neutral] : [...bolts, ...neutral];
      const count = sumQty(pool);
      a.hasAmmo = true;
      a.ammoCount = count;
      a.ammoLabel = w.isBow ? "стрел" : "болтов";
      a.ammoEmpty = count <= 0;
      a.ammoTip = count > 0
        ? `Боеприпасы при себе (${count}): ${fmtStacks(pool)}`
        : `Нет подходящих боеприпасов при себе (${w.isBow ? "стрелы" : "болты"})`;
    }
  }

  const mount = getMountState(actor);
  if (mount?.active) {
    context.mountStatus = {
      name: mount.name, hp: mount.hp, hpMax: mount.hpMax, armor: mount.armor, calm: mount.calm, panic: !mount.calm,
      tip: `${mount.name}: ПЗ ${mount.hp}/${mount.hpMax}${mount.armor ? `, броня ${mount.armor}` : ""}, ${mount.calm ? "спокоен" : "в панике (−2 к проверкам)"} — нажмите для управления`
    };
  } else {
    context.mountStatus = null;
  }
}
