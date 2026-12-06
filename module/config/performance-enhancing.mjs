// Хоумрул «Расширенная алхимия» (Performance Enhancing Supplement, Spysander Looner) —
// единый справочник флагов, настроек, противоядий, стартовых ведьмачьих составов и разделения отваров тролля.
// Нулевой уровень (зависит только от util.mjs): используется в моделях данных, алхимии, ремесле, браузере и мастере создания без циклов.

import { worldSetting, memoBySource } from "../util.mjs";

/** Ключ флага хоумрульных документов в компендиумах. */
export const PE_HOMEBREW_TAG = "performanceEnhancing";

/** Под-настройки хоумрула «Расширенная алхимия» (редактируются в меню настроек ведущего). */
export const PE_DEFAULTS = {
  altBlizzard: false,         // Альтернативная «Пурга» (+2 к Реа сразу, до +5 за криты/при смерти)
  altMaribor: false,          // Альтернативный «Лес Марибора» (+30 Вын на 30 мин, без правил Адреналина)
  splitTrollDecoction: true,  // Разделить «Отвар из тролля» (Мутаген тролля) и «Отвар из скального тролля»
  alcohestism: false          // «Алкагестизм»: эликсиры требуют 1 Крепкий алкоголь, отвары — 1 Алкагест
};

/** Нормализация названия для устойчивого поиска предметов (без «ё», кавычек и лишних пробелов). */
export const peNorm = s => String(s ?? "")
  .toLowerCase()
  .replace(/ё/g, "е")
  .replace(/[«»"„“”]/g, "")
  .replace(/\s+/g, " ")
  .trim();

/** Включён ли хоумрул «Расширенная алхимия» в текущем мире. */
export function peEnabled() {
  return Boolean(worldSetting("performanceEnhancing", false));
}

/** Соответствие ключей под-настроек и ключей world-настроек Foundry. */
export const PE_SETTING_KEYS = {
  altBlizzard: "peAltBlizzard",
  altMaribor: "peAltMaribor",
  splitTrollDecoction: "peSplitTrollDecoction",
  alcohestism: "peAlcohestism"
};

const buildPeOptions = memoBySource(mask => ({
  altBlizzard: Boolean(mask & 1),
  altMaribor: Boolean(mask & 2),
  splitTrollDecoction: Boolean(mask & 4),
  alcohestism: Boolean(mask & 8)
}));

/** Все под-настройки хоумрула (читает отдельные world-настройки Foundry с откатом к PE_DEFAULTS). */
export function peOptions() {
  const mask =
    (worldSetting("peAltBlizzard", PE_DEFAULTS.altBlizzard) ? 1 : 0) |
    (worldSetting("peAltMaribor", PE_DEFAULTS.altMaribor) ? 2 : 0) |
    (worldSetting("peSplitTrollDecoction", PE_DEFAULTS.splitTrollDecoction) ? 4 : 0) |
    (worldSetting("peAlcohestism", PE_DEFAULTS.alcohestism) ? 8 : 0);
  return buildPeOptions(mask);
}

/** Значение конкретной под-настройки (всегда false, если главный переключатель выключен). */
export function peOpt(key) {
  if (!peEnabled()) return false;
  const settingKey = PE_SETTING_KEYS[key];
  if (settingKey) return Boolean(worldSetting(settingKey, PE_DEFAULTS[key]));
  return !!PE_DEFAULTS[key];
}

/** Доступен ли документ компендиума с учётом статуса хоумрула «Расширенная алхимия» (и общих компонентов других хоумрулов). */
export function peDocAllowed(docOrFlags) {
  const f = docOrFlags?.flags?.vedmak ?? docOrFlags ?? {};
  if (f.homebrew !== PE_HOMEBREW_TAG) return true;
  if (peEnabled()) {
    if (f.peSplitTroll && !peOpt("splitTrollDecoction")) return false;
    return true;
  }
  // Общие компоненты (например, «Кровь» — используется и в «Расширенной алхимии», и в «Пути охотника»)
  if (Array.isArray(f.alsoHomebrew) && f.alsoHomebrew.length) {
    return f.alsoHomebrew.some(tag => Boolean(worldSetting(tag, false)));
  }
  return false;
}

/**
 * Справочник всех 17 противоядий (ключ — peNorm(name)).
 * Общее противоядие подавляет урон любого яда на (запас успеха) раундов;
 * специфические — подавляют все эффекты указанного яда на (запас успеха) минут и дают +5 к Стойкости против него.
 */
export const ANTIVENOMS = {
  "общее противоядие": {
    general: true,
    label: "Общее противоядие",
    target: "любой яд"
  },
  "противоядие: яд главоглаза": {
    general: false,
    label: "Противоядие: яд главоглаза",
    target: "яд главоглаза",
    poisonKey: "яд главоглаза"
  },
  "противоядие: яд археспоры": {
    general: false,
    label: "Противоядие: яд археспоры",
    target: "яд археспоры",
    poisonKey: "яд археспоры"
  },
  "противоядие: черный яд": {
    general: false,
    label: "Противоядие: Чёрный яд",
    target: "Чёрный яд",
    poisonKey: "черный яд"
  },
  "противоядие: яд богун-упаса": {
    general: false,
    label: "Противоядие: Яд богун-упаса",
    target: "Яд богун-упаса",
    poisonKey: "яд богун-упаса"
  },
  "противоядие: бурое масло": {
    general: false,
    label: "Противоядие: Бурое масло",
    target: "Бурое масло",
    poisonKey: "бурое масло"
  },
  "противоядие: трупный яд": {
    general: false,
    label: "Противоядие: Трупный яд",
    target: "Трупный яд",
    poisonKey: "трупный яд"
  },
  "противоядие: яд куролиска": {
    general: false,
    label: "Противоядие: яд куролиска",
    target: "яд куролиска",
    poisonKey: "яд куролиска"
  },
  "противоядие: кринфридское масло": {
    general: false,
    label: "Противоядие: Кринфридское масло",
    target: "Кринфридское масло",
    poisonKey: "кринфридское масло"
  },
  "противоядие: яд эндриаги": {
    general: false,
    label: "Противоядие: яд эндриаги",
    target: "яд эндриаги",
    poisonKey: "яд эндриаги"
  },
  "противоядие: яд сколопендроморфа": {
    general: false,
    label: "Противоядие: яд сколопендроморфа",
    target: "яд сколопендроморфа",
    poisonKey: "яд сколопендроморфа"
  },
  "противоядие: яд гигаскорпиона": {
    general: false,
    label: "Противоядие: яд гигаскорпиона",
    target: "яд гигаскорпиона",
    poisonKey: "яд гигаскорпиона"
  },
  "противоядие: яд кладбищенской бабы": {
    general: false,
    label: "Противоядие: яд кладбищенской бабы",
    target: "яд кладбищенской бабы",
    poisonKey: "яд кладбищенской бабы"
  },
  "противоядие: змеиный яд": {
    general: false,
    label: "Противоядие: змеиный яд",
    target: "змеиный яд",
    poisonKey: "змеиный яд"
  },
  "противоядие: яд ослизга": {
    general: false,
    label: "Противоядие: яд ослизга",
    target: "яд ослизга",
    poisonKey: "яд ослизга"
  },
  "противоядие: яд виверны": {
    general: false,
    label: "Противоядие: яд виверны",
    target: "яд виверны",
    poisonKey: "яд виверны"
  },
  "противоядие: зангвебарский яд": {
    general: false,
    label: "Противоядие: Зангвебарский яд",
    target: "Зангвебарский яд",
    poisonKey: "зангвебарский яд"
  }
};

/**
 * Автоматически открываемые формулы противоядий: зная формулу одного из 5 алхимических ядов,
 * персонаж автоматически знает и формулу противоядия к нему. Ключ — peNorm(названия яда).
 */
export const DERIVED_ANTIVENOM_BY_POISON = {
  "черный яд": "Формула: Противоядие: Чёрный яд",
  "бурое масло": "Формула: Противоядие: Бурое масло",
  "трупный яд": "Формула: Противоядие: Трупный яд",
  "кринфридское масло": "Формула: Противоядие: Кринфридское масло",
  "зангвебарский яд": "Формула: Противоядие: Зангвебарский яд"
};

/** 10 новых и 2 особых ведьмачьих эликсира, доступных ведьмаку при создании персонажа. */
export const PE_STARTING_ELIXIRS = [
  "«Вьюнок»",
  "«Экстракт Де Врие»",
  "«Поцелуй»",
  "«Грач»",
  "«Сорокопут»",
  "«Фильтр Стаммельфорда»",
  "«Тиара»",
  "«Ива»",
  "«Волк»",
  "«Росомаха»",
  "«Белая чайка»",
  "«Чёрная чайка»"
];

/** Новые стартовые масла для меча, доступные ведьмаку при создании персонажа. */
export const PE_STARTING_OILS = ["Аргентия"];

/** 23 новых ведьмачьих отвара (без уже существующего в Корнике «Отвара из тролля»). */
export const PE_STARTING_DECOCTIONS = [
  "Отвар из альпа",
  "Отвар из медведя",
  "Отвар из игоши",
  "Отвар из бруксы",
  "Отвар из утковола",
  "Отвар из куролиска",
  "Отвар из элементаля",
  "Отвар из туманника",
  "Отвар из пугача",
  "Отвар из гаркаина",
  "Отвар из жагницы",
  "Отвар из голема",
  "Отвар из лешего",
  "Отвар из мантикоры",
  "Отвар из кающегося",
  "Отвар из моровой девы",
  "Отвар из феникса",
  "Отвар из скального тролля",
  "Отвар из шаэлмаара",
  "Отвар из сирены",
  "Отвар из суккуба",
  "Отвар из вендиго",
  "Отвар из котолака"
];

/**
 * Перенастройка формулы существующего «Отвара из тролля» при включённой опции splitTrollDecoction:
 * обычный «Отвар из тролля» варится из «Мутагена тролля» (A Witcher's Journal),
 * а «Отвар из скального тролля» — из «Мутагена скального тролля».
 */
export const PE_TROLL_SPLIT_FORMULA = {
  dc: 18,
  components: [
    { name: "Мутаген тролля", quantity: 1 },
    { name: "Крепкий алкоголь", quantity: 1 }
  ],
  substances: {
    vitriol: 1, rebis: 0, aether: 1, quebrith: 1,
    hydragenum: 0, vermilion: 1, sol: 0, caelum: 1, fulgur: 0
  }
};
