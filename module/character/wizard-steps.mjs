// Мастер создания персонажа: константы шагов, расчёты параметров/навыков/магии/лавки и проверка шагов (вынесено из wizard.mjs).

import { variantDefining, START_MAGIC_ELEMENTS } from "../config/profession-variants.mjs";
import { STATS, STAT_POINT_BUY } from "../config/stats.mjs";
import { SKILLS } from "../config/skills.mjs";
import {
  HOMELANDS, NATIVE_LANGUAGE_LEVEL, witcherSchools, CREATION, creationSkillCost, HEX_DANGER_LEVEL
} from "../config/character.mjs";
import { levelLabel } from "../config/magic.mjs";
import { kitAllowsSchoolGear } from "../config/school-gear.mjs";
import { itemsForLabel } from "./item-lookup.mjs";
import { compareRu, plainText } from "../util.mjs";

export const STEPS = [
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

export const STAT_KEYS = Object.keys(STATS);

/** Подписи плашек фильтра магии: путь инвокации и стихия заклинания (PLAN 4.252). */
export const BRANCH_LABELS = { druid: "Друид", preacher: "Проповедник" };
export const ELEMENT_LABELS = { air: "Воздух", earth: "Земля", fire: "Огонь", water: "Вода", mixed: "Смешанная" };

/** Горные народы: родина по умолчанию — Махакам (краснолюды — корник, гномы, враны, боболаки — «Книга сказаний»). */
export const MOUNTAIN_RACES = ["dwarf", "gnome", "vran", "bobolak"];

export const SECRET_AGENT = "secret-agent-leo";

/** Готовые пресеты «Быстрый старт» на шаге 1 (60 очков — уровень «Середнячки», PLAN 4.366). */
export const WIZARD_PRESETS = [
  {
    key: "wolfWitcher",
    label: "Ведьмак Школы Волка",
    hint: "Реа 9 · Лвк 9 · Тел 8 · Скор 7",
    icon: "fa-paw",
    raceKey: "witcher",
    profKey: "witcher",
    age: 80,
    language: "langCommon",
    kitSchool: "wolf",
    stats: { int: 6, ref: 9, dex: 9, body: 8, spd: 7, emp: 5, cra: 5, will: 6, luck: 5 }
  },
  {
    key: "bardDiplomat",
    label: "Бард-дипломат",
    hint: "Эмп 9 · Воля 8 · Удача 8 · Инт 7",
    icon: "fa-feather-pointed",
    raceKey: "human",
    profKey: "bard",
    origin: "north",
    homeland: "redania",
    age: 26,
    stats: { int: 7, ref: 6, dex: 6, body: 5, spd: 6, emp: 9, cra: 5, will: 8, luck: 8 }
  },
  {
    key: "mage",
    label: "Маг",
    hint: "Инт 9 · Воля 9 · Удача 7 · Рем 6",
    icon: "fa-wand-sparkles",
    raceKey: "human",
    profKey: "mage",
    origin: "north",
    homeland: "temeria",
    age: 32,
    stats: { int: 9, ref: 6, dex: 6, body: 5, spd: 6, emp: 6, cra: 6, will: 9, luck: 7 }
  },
  {
    key: "mercenary",
    label: "Воин-наёмник",
    hint: "Реа 9 · Тел 9 · Лвк 8 · Воля 7",
    icon: "fa-shield-halved",
    raceKey: "human",
    profKey: "warrior",
    origin: "north",
    homeland: "kaedwen",
    age: 28,
    stats: { int: 5, ref: 9, dex: 8, body: 9, spd: 7, emp: 5, cra: 5, will: 7, luck: 5 }
  }
];

/** Стартовая магия профессии словами: «5 заклинаний», «все базовые знаки». */
export const QUOTA_WORDS = {
  spell: ["заклинание", "заклинания", "заклинаний"], invocation: ["инвокация", "инвокации", "инвокаций"],
  ritual: ["ритуал", "ритуала", "ритуалов"], hex: ["порча", "порчи", "порч"], sign: ["знак", "знака", "знаков"]
};

export const signedNum = v => `${v > 0 ? "+" : "−"}${Math.abs(v)}`;

/**
 * Годится ли профессия в Легенду тайного агента. По книге — любая, кроме уникальных и редких определяющих навыков
 * («Магические познания», «Подготовка ведьмака»): без самого агента, ведьмака и профессий с Энергией (маги, жрецы,
 * ведьмы, Исток).
 */
export function coverAllowed(p) {
  return p.system.key !== SECRET_AGENT && p.system.key !== "witcher" && !(p.system.vigor > 0);
}

/**
 * Что мастер берёт у профессии: выбор навыков, снаряжение, капитал, определяющий навык. Тайный агент с Легендой
 * (PLAN 4.224) берёт по книге у профессии прикрытия: 4 навыка из её навыков, 4 предмета из её снаряжения, её капитал и
 * её определяющий навык как свой («Легенда»). Без Легенды — как есть у профессии.
 */
export function professionKit(prof, cover, variant = "") {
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

/** Поправка расы словами — биркой у героя: «+1 Реа», «Эмп не выше 6», «броня 4». */
export function raceModLabel({ target, value }) {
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

/** Модификаторы параметров от расы и жизненного пути. */
export function statParts(race, lp) {
  const raceMods = {}, caps = {}, floors = {};
  for (const { target, value } of race?.system.mods ?? []) {
    const [g, k] = target.split(".");
    if (g === "stats") raceMods[k] = (raceMods[k] ?? 0) + value;
    if (g === "cap") caps[k] = value;
    if (g === "floor") floors[k] = value;
  }
  const life = { ...(lp.effects?.statMods ?? {}) };
  if (lp.effects?.luck) life.luck = (life.luck ?? 0) + lp.effects.luck;
  return { race: raceMods, life, caps, floors };
}

/** Базовые значения параметров (очки или распределённые броски). */
export function baseStats(wiz) {
  if (wiz.statMode === "points") return { ...wiz.stats };
  return Object.fromEntries(STAT_KEYS.map(k => [k, wiz.pool[wiz.assign[k]] ?? 0]));
}

/** Итоговые значения параметров с учётом расы, жизненного пути и пределов. */
export function finalStats(wiz, race, lp) {
  const base = baseStats(wiz);
  const { race: rm, life, caps, floors } = statParts(race, lp);
  return Object.fromEntries(STAT_KEYS.map(k => {
    let v = base[k] + (rm[k] ?? 0) + (life[k] ?? 0);
    if (caps[k] !== undefined) v = Math.min(v, caps[k]);
    if (floors[k] !== undefined) v = Math.max(v, floors[k]);
    return [k, Math.max(0, v)];
  }));
}

/** Навыки профессии: перечисленные и выбранные, без родного языка. */
export function professionSkillKeys(prof, kit, wiz) {
  if (!prof) return [];
  const keys = [...prof.system.skills];
  kit.skillChoices.forEach((c, i) => {
    for (const k of wiz.skillChoices[i] ?? []) if (!keys.includes(k)) keys.push(k);
  });
  return keys;
}

/** Бонусы жизненного пути и родины к навыкам (не выше предела при создании). */
export function skillBonuses(wiz, isWitcher, lp) {
  const out = {};
  const add = (k, n) => (out[k] = (out[k] ?? 0) + n);
  const home = HOMELANDS[wiz.homeland];
  if (home && !isWitcher) add(home.skill, 1);
  for (const [k, n] of Object.entries(lp.effects?.skills ?? {})) add(k, n);
  return out;
}

/** Итоговые значения навыков с учётом бонусов и выборов «+1 или новый +2». */
export function finalSkills(wiz, isWitcher, nativeKey, lp) {
  const bonuses = skillBonuses(wiz, isWitcher, lp);
  const values = {};
  for (const k of Object.keys(SKILLS)) values[k] = (wiz.profSkills[k] ?? 0) + (wiz.pickup[k] ?? 0);
  for (const [k, n] of Object.entries(bonuses)) values[k] = Math.min(CREATION.skillCapCreation, Math.max(values[k], values[k] + n));
  for (const choice of lp.effects?.skillChoices ?? []) {
    const key = wiz.rolls[choice.path];
    if (!key || !SKILLS[key]) continue;
    values[key] = values[key] > 0 ? Math.min(CREATION.skillCapCreation, values[key] + 1) : 2;
  }
  if (nativeKey) values[nativeKey] = Math.max(values[nativeKey], NATIVE_LANGUAGE_LEVEL);
  return values;
}

const startGearWeightCache = new Map();

/** Суммарный вес бесплатного стартового снаряжения (раса, профессия/школа, жизненный путь), кг. */
export async function computeStartGearWeight(gearNames = []) {
  let total = 0;
  for (const raw of gearNames ?? []) {
    const label = String(raw ?? "").trim();
    if (!label) continue;
    let w = startGearWeightCache.get(label);
    if (w === undefined) {
      w = 0;
      try {
        const docs = await itemsForLabel(label);
        for (const d of docs ?? []) {
          const uw = Number(d?.system?.weight);
          const qty = Number(d?.system?.quantity ?? 1);
          if (Number.isFinite(uw) && uw > 0) w += uw * (Number.isFinite(qty) && qty > 0 ? qty : 1);
        }
      } catch {
        w = 0;
      }
      startGearWeightCache.set(label, w);
    }
    total += w;
  }
  return Math.round(total * 100) / 100;
}

/** Капитал, покупки и вес: бросок профессии + кроны жизненного пути, потрачено в лавке, осталось, суммарный вес (стартовое + покупки). */
export function shopTotals(wiz, race, lp, startWeight = null) {
  const budget = (wiz.money?.total ?? 0) + (lp.effects?.crowns ?? 0);
  const spent = wiz.shop.reduce((sum, x) => sum + x.cost * x.qty, 0);
  const shopWeight = Math.round(wiz.shop.reduce((sum, x) => sum + (Number(x.weight) || 0) * x.qty, 0) * 100) / 100;
  const freeWeight = Math.round((Number(startWeight ?? wiz._startGearWeight) || 0) * 100) / 100;
  const weight = Math.round((shopWeight + freeWeight) * 100) / 100;
  const encBonus = (race?.system?.mods ?? [])
    .filter(m => m.target === "bonus.enc")
    .reduce((sum, m) => sum + (Number(m.value) || 0), 0);
  const maxWeight = Math.max(0, (finalStats(wiz, race, lp).body || 0) * 10 + encBonus);
  const count = wiz.shop.reduce((sum, x) => sum + x.qty, 0);
  return { budget, spent, left: budget - spent, weight, shopWeight, startWeight: freeWeight, maxWeight, count };
}

/** Группы стартовой магии по квоте профессии и жизненному пути. */
export function buildMagicGroups(prof, allMagic, extra = null) {
  const q = prof.system.magicQuota;
  const levelOf = e => {
    const sys = e.system ?? {};
    if (sys.kind === "hex") return HEX_DANGER_LEVEL[String(sys.danger ?? "").toLowerCase()] ?? sys.level;
    return sys.level;
  };
  // Для фильтра шага (PLAN 4.252): книга, путь инвокации, стихия; описание — подсказкой
  const row = e => ({ uuid: e.uuid, name: e.name, img: e.img, level: levelLabel(e.system.kind, e.system.level), cost: e.system.staCost,
    search: e.name.toLowerCase(), book: e.system.source?.book ?? "", branch: e.system.branch ?? "", element: e.system.element ?? "",
    about: plainText(e.system.description ?? e.system.effect ?? "").slice(0, 320) });
  const pick = (kind, level = "novice") => allMagic.filter(e => e.system?.kind === kind && levelOf(e) === level)
    .map(row).sort((a, b) => compareRu(a.name, b.name));
  const groups = [];
  // «Все базовые знаки» ведьмака — пять знаков корника, а не знаки фанатских книг того же уровня
  if (q.allBasicSigns) groups.push({ kind: "sign", label: "Все базовые знаки", count: 0, auto: true,
    items: pick("sign").filter(i => allMagic.find(e => e.uuid === i.uuid)?.system?.source?.book === "Корник") });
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
    const named = extra.named.map(n => allMagic.find(e => e.name === n && e.system?.kind)).filter(Boolean).map(row);
    if (named.length) groups.push({ kind: "lifepath", label: "Из жизненного пути", count: 0, auto: true, items: named });
    for (const c of extra.choice) {
      const items = c.names.map(n => allMagic.find(e => e.name === n && e.system?.kind)).filter(Boolean).map(row);
      if (items.length) groups.push({ kind: "lifepath", label: c.label, count: Math.min(c.count, items.length), auto: false, items });
    }
  }
  return groups;
}

/** Выбранная магия без повторов: заклинание из пути может стоять и в группе профессии. */
export function chosenMagic(groups, wiz) {
  const list = groups.flatMap(g => g.items.filter(i => g.auto || wiz.magic.includes(i.uuid)));
  return [...new Map(list.map(i => [i.uuid, i])).values()];
}

/** Что не так на каждом шаге (пусто — всё в порядке). */
export function validateWizard({
  wiz: s, race, prof, cover, kit, kitSchool, pathSchool, variants, isWitcher, isSecretAgent, hardAtCreation, lp, magicGroups
}) {
  const out = {};
  if (!race) out.race = "Выберите расу.";
  if (!isWitcher && !s.homeland) out.origin = "Выберите родину.";
  if (!prof) out.profession = "Выберите профессию.";
  else {
    const allowed = prof.system.allowedRaces;
    if (race && allowed.length && !allowed.includes(race.system.key)) out.profession = `${prof.name} недоступен для расы «${race.name}».`;
    else if (race?.system.key === "witcher" && prof.system.key !== "witcher") out.profession = "Ведьмаку доступна только профессия «Ведьмак».";
    if (isSecretAgent && !cover) out.profession ??= "Тайный агент: выберите Легенду — профессию, которой он притворяется.";
    if (variants && !kit.variant) out.profession ??= `${variants.label}: выберите.`;
    kit.skillChoices.forEach((c, i) => {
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
    const keys = professionSkillKeys(prof, kit, s);
    const spent = keys.reduce((sum, k) => sum + creationSkillCost(s.profSkills[k] ?? 0, hardAtCreation(k)), 0) + (s.defining || 0);
    // Профессия без списка навыков (из модуля, где книги нет — «Крестьянин», «Аристократ»): все очки в один навык
    // не вложить, так что проверяется только определяющий; остальное ведущий доберёт по книге
    const listed = prof.system.skills.length || kit.skillChoices.length;
    // Навыков так мало, что бюджет не вместить даже на максимуме («Тайный агент»: остальное даёт его «легенда»
    // по книге) — как без списка: не больше бюджета, остальное ведущий доберёт по книге
    const cap = CREATION.skillCapCreation ?? 6;
    const reachable = keys.reduce((sum, k) => sum + creationSkillCost(cap, hardAtCreation(k)), 0) + cap;
    const exact = listed && reachable >= CREATION.professionSkillPoints;
    if (keys.some(k => (s.profSkills[k] ?? 0) < 1) || s.defining < 1) out.skills = "В каждый навык профессии — хотя бы 1 очко.";
    else if (exact && spent !== CREATION.professionSkillPoints) out.skills = `Навыки профессии: потрачено ${spent} из ${CREATION.professionSkillPoints}.`;
    else if (!exact && spent > CREATION.professionSkillPoints) out.skills = `Навыки профессии: потрачено ${spent} из ${CREATION.professionSkillPoints}.`;
    const final = finalStats(s, race, lp);
    const pickupSpent = Object.entries(s.pickup).reduce((sum, [k, v]) => sum + creationSkillCost(v || 0, hardAtCreation(k)), 0);
    if (!out.skills && pickupSpent > final.int + final.ref) out.skills = `Освоенные навыки: потрачено ${pickupSpent} из ${final.int + final.ref}.`;
    for (const g of magicGroups) {
      if (g.auto) continue;
      const n = g.items.filter(i => s.magic.includes(i.uuid)).length;
      if (n !== g.count) { out.magic = `${g.label}: выбрано ${n} из ${g.count}.`; break; }
    }
    const schoolKitPending = s.schoolKit && !kitSchool
      && kitAllowsSchoolGear(professionKit(prof, cover, s.variant));
    if (schoolKitPending) {
      out.gear = pathSchool ? "У школы из жизненного пути нет комплекта снаряжения — снимите «Снаряжение школы»."
        : "Снаряжение школы: выберите школу.";
    } else if (s.money === null) out.gear = "Бросьте начальный капитал.";
    else {
      const totals = shopTotals(s, race, lp);
      if (totals.left < 0) out.gear = `Покупки дороже капитала на ${-totals.left} крон.`;
      else if (s.gear.length !== kit.gearChoice.count && kit.gearChoice.options.length) {
        out.gear = `Снаряжение: выбрано ${s.gear.length} из ${kit.gearChoice.count}.`;
      }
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

/** Текстовый список последствий жизненного пути. */
export function effectsSummary(fx, race) {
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
  if (fx.vampireRole) lines.push(`роль: ${race?.system.roles?.find(r => r.key === fx.vampireRole)?.name ?? fx.vampireRole}`);
  if (fx.addictions.length) lines.push(`зависимость (${fx.addictions.length})`);
  for (const i of fx.items) lines.push(`предмет: ${i}`);
  for (const n of fx.notes) lines.push(n);
  return lines;
}

/** Производные по итоговым параметрам: ПЗ, Вын, Уст, Отдых, Бег, Вес, Реш. */
export function derivedPreview(final, lp) {
  const bw = Math.floor((final.body + final.will) / 2);
  return [
    { label: "ПЗ", value: bw * 5 + (lp.effects?.hpBonus ?? 0) }, { label: "Вын", value: bw * 5 + (lp.effects?.staBonus ?? 0) },
    { label: "Уст", value: Math.min(10, bw) }, { label: "Отдых", value: bw },
    { label: "Бег", value: final.spd * 3 }, { label: "Вес", value: final.body * 10 },
    { label: "Реш", value: Math.floor((final.will + final.int) / 2) * 5 }
  ];
}

/**
 * Можно ли поднять поле на 1: предел значения и оставшиеся очки (параметры по очкам, навыки профессии
 * с определяющим, освоенные — Инт + Реа). Сложный навык стоит 2 очка за уровень.
 */
export function canRaiseField({ field, wiz: s, prof, kit, race, lp, hardAtCreation }) {
  const [group, key] = field.split(".");
  const cap = CREATION.skillCapCreation;
  const next = (k, v) => creationSkillCost(v + 1, hardAtCreation(k)) - creationSkillCost(v, hardAtCreation(k));
  if (group === "stats") {
    if ((s.stats[key] ?? 0) >= CREATION.statCap) return false;
    if (s.statMode !== "points") return true;
    const spent = STAT_KEYS.reduce((sum, k) => sum + (s.stats[k] || 0), 0);
    return spent < (STAT_POINT_BUY[s.level]?.points ?? 60);
  }
  if (group === "profSkills" || field === "defining") {
    const v = field === "defining" ? s.defining : s.profSkills[key] ?? 0;
    if (v >= cap) return false;
    const spent = professionSkillKeys(prof, kit, s).reduce((sum, k) => sum + creationSkillCost(s.profSkills[k] ?? 0, hardAtCreation(k)), 0)
      + (s.defining || 0);
    return spent + (field === "defining" ? 1 : next(key, v)) <= CREATION.professionSkillPoints;
  }
  if (group === "pickup") {
    const v = s.pickup[key] ?? 0;
    if (v >= cap) return false;
    const final = finalStats(s, race, lp);
    const spent = Object.entries(s.pickup).reduce((sum, [k, x]) => sum + creationSkillCost(x || 0, hardAtCreation(k)), 0);
    return spent + next(key, v) <= final.int + final.ref;
  }
  return true;
}
