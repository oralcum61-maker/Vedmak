// Лёгкое ядро «Тома Хаоса»: компактные метаданные и чистые функции чтения состояния актёра
// для моделей данных, боевого расчёта, каста и листа персонажа без 18 КБ текстов/таблиц каталога.
// Полные описания, таблицы Неупокоенных духов, Истинных Имён и Ритуалов Гоэтии — в tome-of-chaos.mjs.

import { normName } from "../util.mjs";

const SYS = "vedmak";

/** Базовая СЛ подключения к Лей-линии (действие, Сотворение заклинаний). */
export const LEY_LINE_DC = 16;

/** Минимальные метаданные Лей-линий для боевого расчёта, каста и полосы на вкладке «Магия». */
export const LEY_LINES_CORE = {
  earth: {
    key: "earth", label: "Земля", color: "#c09a58",
    glyph: "systems/vedmak/assets/glyphs/ley-earth.svg",
    bonus: "Защита любой цели от ваших заклинаний земли получает −4 (независимо от вида защиты).",
    restrictElement: "earth", priestDruid: false
  },
  air: {
    key: "air", label: "Воздух", color: "#9eb4c4",
    glyph: "systems/vedmak/assets/glyphs/ley-air.svg",
    bonus: "Можно сотворить любое воздушное заклинание того же уровня, что и уже известное вам (знания оно не даёт).",
    restrictElement: "air", priestDruid: false
  },
  fire: {
    key: "fire", label: "Огонь", color: "#d65d45",
    glyph: "systems/vedmak/assets/glyphs/ley-fire.svg",
    bonus: "Заклинания огня, наносящие урон, получают +2d6 к урону; любой шанс поджога повышается до 100%.",
    restrictElement: "fire", priestDruid: false
  },
  water: {
    key: "water", label: "Вода", color: "#5e97cf",
    glyph: "systems/vedmak/assets/glyphs/ley-water.svg",
    bonus: "Навык Сотворения заклинаний при сотворении магии воды считается на +2 выше.",
    restrictElement: "water", priestDruid: false
  },
  mixed: {
    key: "mixed", label: "Смешанная (жрец / друид)", color: "#a47ed6",
    glyph: "systems/vedmak/assets/glyphs/ley-mixed.svg",
    bonus: "Порог Энергии увеличивается на +4 при сотворении магии на Лей-линии.",
    restrictElement: null, priestDruid: true
  }
};

/** Компактный реестр 14 Магических даров (без полных описаний для диалога выбора). */
export const MAGICAL_GIFTS_CORE = {
  calmAnimal:    { key: "calmAnimal",    name: "Успокоить животное", tier: "minor", sta: 1, dc: null, action: "Действие",     autoNote: "" },
  fearAura:      { key: "fearAura",      name: "Аура Страха",        tier: "minor", sta: 1, dc: null, action: "Действие",     autoNote: "Авто: социальный статус −1 ступень" },
  strongLegs:    { key: "strongLegs",    name: "Сильные Ноги",       tier: "minor", sta: 1, dc: null, action: "Действие",     autoNote: "" },
  greenThumb:    { key: "greenThumb",    name: "Зелёный Палец",      tier: "minor", sta: 1, dc: null, action: "Действие",     autoNote: "" },
  tinyIllusion:  { key: "tinyIllusion",  name: "Крошечная Иллюзия",  tier: "minor", sta: 1, dc: null, action: "Действие",     autoNote: "" },
  pigment:       { key: "pigment",       name: "Пигмент",            tier: "minor", sta: 1, dc: null, action: "Действие",     autoNote: "" },
  aerokinesis:   { key: "aerokinesis",   name: "Аэрокинез",          tier: "major", sta: 2, dc: 9,    action: "Полный раунд", autoNote: "Авто: при «Сбит с ног» Вын падает до 10" },
  cryokinesis:   { key: "cryokinesis",   name: "Криокинез",          tier: "major", sta: 2, dc: 9,    action: "Полный раунд", autoNote: "Авто: 100% Замораживание, штраф −6 Скор / −4 Реа" },
  detectPoison:  { key: "detectPoison",  name: "Обнаружение Яда",    tier: "major", sta: 2, dc: 9,    action: "Полный раунд", autoNote: "Авто: Отравление / Опьянение → Тошнота" },
  fortify:       { key: "fortify",       name: "Укрепление",         tier: "major", sta: 2, dc: 9,    action: "Полный раунд", autoNote: "Авто: −3 к проверке Стойкости против двимерита" },
  geokinesis:    { key: "geokinesis",    name: "Геокинезис",         tier: "major", sta: 2, dc: 9,    action: "Полный раунд", autoNote: "Авто: Ошеломление → Дезориентация (1 р.)" },
  pyrokinesis:   { key: "pyrokinesis",   name: "Пирокинез",          tier: "major", sta: 2, dc: 9,    action: "Полный раунд", autoNote: "Авто: 100% шанс Горения по носителю" },
  seeAura:       { key: "seeAura",       name: "Увидеть Ауру",       tier: "major", sta: 2, dc: 9,    action: "Полный раунд", autoNote: "Авто: социальная группа «Маги»" },
  sharpenWeapon: { key: "sharpenWeapon", name: "Заточка Оружия",     tier: "major", sta: 2, dc: 9,    action: "Полный раунд", autoNote: "Авто: 100% шанс Кровотечения по носителю" }
};

/** Компактный реестр Демонов Гоэтии (имена и пороги характеристик Связанного Рогатого). */
export const GOETIA_DEMONS_CORE = {
  horned:   { key: "horned",   name: "Рогатый",    greaterName: "Великий Рогатый",    boundFloor: 12, greaterBoundFloor: 14 },
  casglydd: { key: "casglydd", name: "Касглидд",   greaterName: "Великий Касглидд",   boundFloor: 0,  greaterBoundFloor: 0  },
  mariLwyd: { key: "mariLwyd", name: "Мари Львид", greaterName: "Великая Мари Львид", boundFloor: 0,  greaterBoundFloor: 0  }
};

/** Профессии и расы, которые по RAW («Том Хаоса», стр. 74) не могут брать Магический дар без особого разрешения ведущего. */
export const GIFT_FORBIDDEN_PROFS = new Set(["mage", "priest", "witcher", "waterMage", "fireMage", "necromancer", "demonologistAlz"]);
export const GIFT_FORBIDDEN_RACES = new Set(["witcher", "dwarf", "gnome", "halfling", "higherVampire"]);

const NECRO_NAMES = new Set([
  "восстановление трупа", "буря душ", "сеанс", "оживление трупа",
  "воскрешение", "похищение души", "пробуждение мозга", "прикосновение смерти"
]);

/** Активный эффект Лей-линии на акторе. */
export function activeLeyLine(actor) {
  const eff = actor?.effects?.find(e => e.active && e.flags?.[SYS]?.leyLine);
  if (!eff) return null;
  const element = eff.flags[SYS].leyLine.element;
  const cfg = LEY_LINES_CORE[element];
  return cfg ? { effect: eff, element, cfg } : null;
}

/** Суммарный штраф к Энергии от отката смешанной Лей-линии (жрец/друид: −2 на 6 ч, складывается). */
export function leyDrainPenalty(actor) {
  let stacks = 0;
  for (const eff of actor?.effects ?? []) {
    if (eff.active && eff.flags?.[SYS]?.leyDrain) stacks += Number(eff.flags[SYS].leyDrain.stacks) || 1;
  }
  return stacks * 2;
}

/** Суммарная правка порога Энергии от Лей-линии (+4 для смешанной, −2 за каждый стек отката). */
export function leyLineVigorDelta(actor) {
  const ley = activeLeyLine(actor);
  const bonus = ley?.element === "mixed" ? 4 : 0;
  return bonus - leyDrainPenalty(actor);
}

/** Текущая надбавка к СЛ повторного подключения к Лей-линии земли. */
export function earthLeyDcBump(actor) {
  return Math.max(0, Number(actor?.getFlag?.(SYS, "earthLeyDcBump")) || 0);
}

let giftByNormNameCache = null;

/** Найти Магический дар по названию (для предметов компендиума kind === "gift"). */
export function giftByName(name) {
  const n = normName(name);
  if (!n) return null;
  giftByNormNameCache ??= new Map(Object.values(MAGICAL_GIFTS_CORE).map(g => [normName(g.name), g]));
  return giftByNormNameCache.get(n) ?? null;
}

/** Активный Магический дар персонажа (из флага или вложенного предмета типа spell/gift). */
export function activeMagicalGift(actor) {
  if (!actor) return null;
  const key = actor.getFlag?.(SYS, "magicalGift");
  if (key && MAGICAL_GIFTS_CORE[key]) return MAGICAL_GIFTS_CORE[key];
  for (const item of actor.itemTypes?.spell ?? []) {
    if (item.system?.kind !== "gift") continue;
    const found = giftByName(item.name);
    if (found) return found;
  }
  return null;
}

/** Проверить, владеет ли персонаж конкретным Магическим даром. */
export function hasGiftKey(actor, key) {
  return activeMagicalGift(actor)?.key === key;
}

/** Подходит ли персонаж для Магического дара по RAW (стр. 74). */
export function isGiftEligible(actor) {
  if (!actor || actor.type !== "character") return false;
  const profKey = actor.system.professionKey;
  const raceKey = actor.system.raceKey;
  if (GIFT_FORBIDDEN_PROFS.has(profKey) || GIFT_FORBIDDEN_RACES.has(raceKey)) return false;
  if ((actor.system.profession?.system?.vigor ?? 0) > 0) return false;
  return true;
}

/** Относится ли заклинание или ритуал к некромантии. */
export function isNecromancySpell(item) {
  if (!item) return false;
  if (item.system?.branch === "necromancy") return true;
  const n = normName(item.name);
  return NECRO_NAMES.has(n) || /некромант/.test(n);
}

/** Активен ли на заклинателе эффект «Врата духов» (от таблицы Неупокоенных духов). */
export function hasNecroGateway(actor) {
  return !!(actor?.effects?.some(e => e.active && e.flags?.[SYS]?.necroGateway));
}

/** Активные демонические пакты (связанные и несвязанные) на акторе. */
export function activeGoetiaPacts(actor) {
  return (actor?.effects ?? [])
    .filter(e => e.active && e.flags?.[SYS]?.goetiaPact)
    .map(e => {
      const p = e.flags[SYS].goetiaPact;
      const cfg = GOETIA_DEMONS_CORE[p.demon] ?? GOETIA_DEMONS_CORE.horned;
      const demonName = p.greater ? cfg.greaterName : cfg.name;
      return { id: e.id, effect: e, ...p, demonName, cfg };
    });
}

/** Нижний предел Реа и Лвк от Связанного Рогатого демона (12 для обычного, 14 для Великого, стр. 141). */
export function boundHornedFloor(actor) {
  let floor = 0;
  for (const p of activeGoetiaPacts(actor)) {
    if (p.demon === "horned" && p.bound) {
      floor = Math.max(floor, p.greater ? GOETIA_DEMONS_CORE.horned.greaterBoundFloor : GOETIA_DEMONS_CORE.horned.boundFloor);
    }
  }
  return floor;
}

/** Активная метка Люцифуга (провал Ритуала Именования). */
export function activeLucifuge(actor) {
  const eff = actor?.effects?.find(e => e.active && e.flags?.[SYS]?.lucifuge);
  return eff ? { id: eff.id, effect: eff, ...eff.flags[SYS].lucifuge } : null;
}

/** Данные для полосы «Том Хаоса» на вкладке Магия листа персонажа. */
export function chaosSummary(actor) {
  const ley = activeLeyLine(actor);
  const drain = leyDrainPenalty(actor);
  const gift = activeMagicalGift(actor);
  const pacts = activeGoetiaPacts(actor);
  const luc = activeLucifuge(actor);
  const gate = hasNecroGateway(actor);
  return {
    ley: ley ? { element: ley.element, label: ley.cfg.label, color: ley.cfg.color, glyph: ley.cfg.glyph, bonus: ley.cfg.bonus } : null,
    drain,
    earthBump: earthLeyDcBump(actor),
    gift: gift ? { ...gift, tierLabel: gift.tier === "minor" ? "Мелкий" : "Крупный" } : null,
    giftEligible: isGiftEligible(actor),
    pacts,
    lucifuge: luc,
    necroGateway: gate,
    darkCount: pacts.length + (luc ? 1 : 0) + (gate ? 1 : 0)
  };
}
