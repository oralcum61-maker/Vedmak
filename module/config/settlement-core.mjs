// Лёгкие константы и формулы поселений (без тяжёлого справочника BUILDINGS и buildingTree — они в settlement.mjs).

import { resourceInfo, getResourceLibrary } from "./resources-core.mjs";

/** Нужды семьи в неделю: еда 1, топливо 1 (зимой 2). Ресурсы-нужды называются так. */
export const FOOD = "Еда";
export const FUEL = "Топливо";
export const WEALTH = "Богатство";
export const NEEDS = { [FOOD]: 1, [FUEL]: 1 };
export const WINTER_FUEL = 2;

/** Значки известных ресурсов; прочим — мешок. */
export const RESOURCE_ICONS = {
  "Еда": "icons/consumables/grains/bread-loaf-boule-rustic-brown.webp",
  "Топливо": "icons/commodities/wood/kindling-sticks-brown.webp",
  "Древесина": "icons/commodities/wood/log-cut-ash-brown.webp",
  "Камень": "icons/commodities/stone/masonry-block-cube-grey.webp",
  "Глина": "icons/commodities/stone/clay-grey.webp",
  "Железная руда": "icons/commodities/stone/boulder-grey.webp",
  "Серебряная руда": "icons/commodities/stone/boulder-grey-blue.webp",
  "Шкуры": "icons/commodities/leather/fur-brown.webp",
  "Кости": "icons/commodities/bones/bone-simple-white.webp",
  "Лесные травы": "icons/commodities/flowers/clover.webp",
  "Травы": "icons/commodities/flowers/clover.webp",
  "Зерно": "icons/consumables/grains/wheat-yellow.webp",
  "Мука": "icons/consumables/grains/sack-rice-flour-brown.webp",
  "Пиво": "icons/consumables/drinks/alcohol-beer-stein-wooden-brown.webp",
  "Водка": "icons/consumables/drinks/alcohol-spirits-bottle-green.webp",
  "Мёд": "icons/consumables/food/honey-beehive-brown.webp",
  "Шерсть": "icons/commodities/leather/fur-pelt-off-white.webp",
  "Ткань": "icons/commodities/cloth/cloth-bolt-tan.webp",
  "Кожа": "icons/commodities/leather/leather-bolt-brown.webp",
  "Доски": "icons/commodities/wood/lumber-plank-brown.webp",
  "Железо": "icons/commodities/metal/barstock-heated-steel.webp",
  "Инструменты": "icons/tools/smithing/anvil.webp",
  "Снадобья": "icons/consumables/potions/bottle-bulb-corked-green.webp",
  "Оружие": "icons/weapons/swords/sword-guard-worn-purple.webp",
  "Доспехи": "icons/equipment/chest/breastplate-banded-steel.webp",
  "Луки": "icons/weapons/bows/bow-ornamental-carved-brown.webp",
  "Лошади": "icons/environment/creatures/horse-brown.webp"
};
export const RESOURCE_ICON = "icons/containers/bags/sack-simple-leather-brown.webp";
export const resourceIcon = name => resourceInfo(name)?.img || RESOURCE_ICONS[name] || RESOURCE_ICON;

/** Цена продажи на торговом посту — монет валюты мира за единицу; покупка — ×1,5. Прочее — по умолчанию. */
export const RESOURCE_PRICES = {
  "Еда": 2, "Топливо": 2, "Древесина": 3, "Камень": 4, "Глина": 2, "Железная руда": 8, "Серебряная руда": 30,
  "Шкуры": 6, "Кости": 1, "Лесные травы": 5, "Травы": 5,
  "Зерно": 2, "Мука": 3, "Пиво": 4, "Водка": 12, "Мёд": 6, "Шерсть": 4, "Ткань": 10, "Кожа": 10, "Доски": 5,
  "Железо": 15, "Инструменты": 30, "Снадобья": 20, "Оружие": 25, "Доспехи": 40, "Луки": 15, "Лошади": 80
};
export const DEFAULT_PRICE = 5;
export const BUY_MARKUP = 1.5;
export const priceOf = name => resourceInfo(name)?.price ?? RESOURCE_PRICES[name] ?? DEFAULT_PRICE;

/** Все известные ресурсы по имени: библиотека (PLAN 4.201) и справочник поселения — для подсказок в полях. */
export const resourceNames = () => [...new Set([...getResourceLibrary().map(x => x.name), ...Object.keys(RESOURCE_ICONS)])];

/** Порядок на складе: нужды, затем остальное по алфавиту. */
export const RESOURCE_ORDER = [FOOD, FUEL];

/** Вместимость склада по каждому ресурсу без построек-складов. */
export const BASE_STORAGE = 40;

/** Месяцы и сезоны. */
export const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
export const SEASONS = { winter: "Зима", spring: "Весна", summer: "Лето", autumn: "Осень" };
export const WEEKS_PER_MONTH = 4;
export function seasonOf(month) {
  if (month === 12 || month <= 2) return "winter";
  if (month <= 5) return "spring";
  if (month <= 8) return "summer";
  return "autumn";
}

/** Календарь поселения. */
export function calendar({ year = 1, month = 4, week = 1 } = {}) {
  const season = seasonOf(month);
  return { year, month, week, monthLabel: MONTHS[month - 1], season, seasonLabel: SEASONS[season], winter: season === "winter",
    monthEnd: week >= WEEKS_PER_MONTH };
}

/** Одобрение 0–10. */
export const APPROVAL_MAX = 10;
/** Шанс прихода семей в конце месяца по уровню одобрения: [шанс %, формула числа семей]. */
export const ARRIVALS = { 6: [20, "1"], 7: [30, "1d2"], 8: [40, "1d4"], 9: [50, "1d4+1"], 10: [50, "1d4+2"] };
/** Без свободных домов приходят самое большее столько семей (бездомными). */
export const HOMELESS_CAP = 2;
/** Бунт: с третьего уровня 25 %, +25 % за каждый уровень ниже; Контроль снимает по 5 % за уровень. */
export function revoltChance(approval, control = 0) {
  const base = approval <= 3 ? Math.min(100, (4 - Math.max(0, approval)) * 25) : 0;
  return Math.max(0, base - Math.max(0, control) * 5);
}
/** С этого уровня народ доволен: в конце месяца — награда на усмотрение ведущего. */
export const CONTENT_LEVEL = 7;

/** Казна: единица Богатства — столько монет валюты мира (журнал: 500 оренов). */
export const WEALTH_RATE = 500;

/** Налог с семьи в неделю — монет валюты мира. */
export const TAXES = {
  none:   { label: "Без налога", perFamily: 0,  approval: 1 },
  low:    { label: "Низкий",     perFamily: 5,  approval: 0 },
  normal: { label: "Обычный",    perFamily: 10, approval: 0 },
  high:   { label: "Высокий",    perFamily: 20, approval: -1 }
};

/** Группы построек — порядок на листе. */
export const BUILDING_GROUPS = {
  living:  "Жильё и власть",
  food:    "Еда и промысел",
  raw:     "Добыча",
  craft:   "Ремесло",
  service: "Торговля и службы",
  defense: "Оборона и вера",
  storage: "Хранение"
};

/** Как часто строка выработки или содержания срабатывает. */
export const PERIODS = { week: "в неделю", month: "в месяц", bimonth: "раз в два месяца" };

/** Строка выработки со всеми полями. */
export const fullRow = r => ({ resource: r.resource ?? "", formula: r.formula ?? "1", per: r.per ?? "building", period: r.period ?? "week",
  noWinter: !!r.noWinter, minFamilies: r.minFamilies ?? 0, same: !!r.same });

/** Уровень со всеми полями. */
export const fullLevel = l => ({
  cost: (l.cost ?? []).map(c => ({ ...c })), weeks: l.weeks ?? 1, families: l.families ?? 0, housing: l.housing ?? 0,
  control: l.control ?? 0, controlPerFamily: l.controlPerFamily ?? 0, taxes: l.taxes ?? 0, storage: l.storage ?? 0, drill: l.drill ?? 0,
  defense: l.defense ?? 0,
  consume: (l.consume ?? []).map(fullRow), produce: (l.produce ?? []).map(fullRow), upkeep: (l.upkeep ?? []).map(fullRow)
});

/** Управляющий постройки (PLAN 4.203): какой навык персонажа работает в постройке. */
export const MANAGER_SKILLS = {
  hunters: "wilderness", herbalist: "wilderness", fishery: "wilderness", farm: "wilderness", sheepfold: "wilderness", apiary: "wilderness",
  stables: "wilderness", lumber: "physique", mine: "physique", quarry: "physique", claypit: "physique", charcoal: "physique",
  alchemist: "alchemy", distillery: "alchemy", market: "business", tradepost: "business", tavern: "business", storehouse: "business",
  manor: "leadership", barracks: "leadership", drillground: "tactics", palisade: "tactics", temple: "persuasion"
};
export const MANAGER_GROUP_SKILLS = { food: "crafting", raw: "physique", craft: "crafting", service: "business", defense: "leadership",
  living: "leadership", storage: "business" };
/** Навык управляющего постройки. */
export const managerSkillOf = (key, group, override = "") => override || MANAGER_SKILLS[key] || MANAGER_GROUP_SKILLS[group] || "crafting";
/** Кубиков управляющего: 1d4 за каждые 3 очка навыка. */
export const managerDice = value => Math.max(0, Math.ceil((Number(value) || 0) / 3));

/** Заказы (PLAN 4.203): какие предметы делает мастерская (по коду постройки). */
export const ORDER_SHOPS = {
  smithy: ["weapon", "gear"], armory: ["weapon"], armorer: ["armor"], bowyer: ["weapon"], alchemist: ["alchemical", "component"],
  herbalist: ["alchemical", "component"], weaver: ["gear", "armor"], tannery: ["armor", "gear"], sawmill: ["gear"]
};
export const ORDER_TYPES = { weapon: "оружие", armor: "броня", gear: "снаряжение", alchemical: "алхимия", component: "компоненты" };

/** Что заказ может сделать эта постройка: список типов предметов (пусто — заказов не берёт). */
export function orderTypes(key, group) {
  return ORDER_SHOPS[key] ?? (group === "craft" ? Object.keys(ORDER_TYPES) : []);
}

/** Цена и срок заказа: по роду предмета и его цене в кронах (на штуку). */
export function orderCost(type, price, qty = 1, name = "") {
  const p = Math.max(1, Number(price) || 0) * Math.max(1, qty);
  const n = d => Math.max(1, Math.ceil(p / d));
  const bow = /лук|арбалет/i.test(name);
  const cost = {
    weapon: bow ? [{ resource: "Доски", qty: n(30) }, { resource: "Кожа", qty: 1 }] : [{ resource: "Железо", qty: n(40) }, { resource: "Доски", qty: 1 }],
    armor: [{ resource: "Железо", qty: n(70) }, { resource: "Кожа", qty: n(80) }],
    gear: [{ resource: "Кожа", qty: n(60) }, { resource: "Ткань", qty: n(80) }],
    alchemical: [{ resource: "Лесные травы", qty: n(15) }],
    component: [{ resource: "Лесные травы", qty: n(20) }]
  }[type] ?? [{ resource: "Доски", qty: n(50) }];
  return { cost, weeks: Math.max(1, Math.ceil(p / 150)) };
}
