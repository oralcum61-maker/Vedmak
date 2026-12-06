// Хоумрул «Путь охотника» (The Hunter's Path: A Survival Module, Adalwulf of Aedirn) —
// нулевой уровень (без импортов): настройка мира, местности, освещение, таблица добычи 1d10,
// интеграция с бестиарием и детектор «Запаха крови» (Сырое мясо → −2 к Скрытности).

const SYS = "vedmak";

/** Ключ флага хоумрульных документов в компендиумах. */
export const HP_HOMEBREW_TAG = "huntersPath";

/** Нормализация названия для устойчивого поиска предметов. */
export const hpNorm = s => String(s ?? "")
  .toLowerCase()
  .replace(/ё/g, "е")
  .replace(/[«»"„“”]/g, "")
  .replace(/\s+/g, " ")
  .trim();

/** Включён ли хоумрул «Путь охотника» в текущем мире. */
export function hpEnabled() {
  try { return Boolean(globalThis.game?.settings?.get(SYS, "huntersPath")); } catch { return false; }
}

/** Доступен ли документ компендиума с учётом статуса хоумрула «Путь охотника» (и кросс-тегов alsoHomebrew). */
export function hpDocAllowed(docOrFlags) {
  const f = docOrFlags?.flags?.vedmak ?? docOrFlags ?? {};
  if (f.homebrew !== HP_HOMEBREW_TAG) return true;
  if (hpEnabled()) return true;
  if (Array.isArray(f.alsoHomebrew) && f.alsoHomebrew.length) {
    return f.alsoHomebrew.some(tag => {
      try { return Boolean(globalThis.game?.settings?.get(SYS, tag)); } catch { return false; }
    });
  }
  return false;
}

/** Местности (биомы) вылазки: СЛ выслеживания и чудовища для «Чудовищного поворота» (1 на 1d10). */
export const HUNT_TERRAINS = {
  forest: {
    label: "Лес", dc: 10, hint: "Олени, кабаны, лесная дичь",
    monsters: [
      { name: "Волк", uuid: "Compendium.vedmak.bestiary.Actor.BwYPQW6DWPNqoNjd" },
      { name: "Варг", uuid: "Compendium.vedmak.bestiary.Actor.aAE0ySZnprgBZhZu" }
    ]
  },
  plains: {
    label: "Равнины / луга", dc: 10, hint: "Зайцы, олени, полевая дичь",
    monsters: [
      { name: "Волк", uuid: "Compendium.vedmak.bestiary.Actor.BwYPQW6DWPNqoNjd" },
      { name: "Варг", uuid: "Compendium.vedmak.bestiary.Actor.aAE0ySZnprgBZhZu" }
    ]
  },
  water: {
    label: "Река / озеро", dc: 10, hint: "Косяки рыбы, водоплавающая птица",
    monsters: [
      { name: "Утопец", uuid: "Compendium.vedmak.bestiary.Actor.4XpN5yeGlX9UmxRa" },
      { name: "Сирена", uuid: "Compendium.vedmak.bestiary.Actor.ui5KhCcYxAmz8TXe" }
    ]
  },
  swamp: {
    label: "Болота", dc: 12, hint: "Болотная дичь, лягушки, речная рыба",
    monsters: [
      { name: "Утопец", uuid: "Compendium.vedmak.bestiary.Actor.4XpN5yeGlX9UmxRa" },
      { name: "Волк", uuid: "Compendium.vedmak.bestiary.Actor.BwYPQW6DWPNqoNjd" }
    ]
  },
  mountains: {
    label: "Горы / пещеры", dc: 14, hint: "Горные козлы, орлы, медведи",
    monsters: [
      { name: "Скальный тролль", uuid: "Compendium.vedmak.bestiary.Actor.ET8sATTgZDOwPRy1" }
    ]
  },
  wasteland: {
    label: "Пустошь / зима", dc: 16, hint: "Скудная дичь, голодные хищники",
    monsters: [
      { name: "Варг", uuid: "Compendium.vedmak.bestiary.Actor.aAE0ySZnprgBZhZu" },
      { name: "Скальный тролль", uuid: "Compendium.vedmak.bestiary.Actor.ET8sATTgZDOwPRy1" }
    ]
  }
};

/** Штрафы освещения на стартовую проверку Выживания в дикой природе / Внимания. */
export const HUNT_LIGHTING = {
  day:   { label: "День (ясно)", mod: 0 },
  dusk:  { label: "Сумерки (−2)", mod: -2 },
  night: { label: "Темнота / ночь (−4)", mod: -4 }
};

/** Классы дичи для фазы добывания (охота) и базовой СЛ разделки. */
export const HUNT_PREY_TIERS = {
  small:  { label: "Мелкая дичь (заяц, птица)", dc: 12, harvestDc: 10, fat: "Собачье сало", ammoHint: "Достаточно обычных стрел или болтов." },
  medium: { label: "Обычный зверь (олень, кабан)", dc: 14, harvestDc: 10, fat: "Собачье сало", ammoHint: "Рекомендуются широкие (охотничьи) наконечники, чтобы подранок не ушёл." },
  large:  { label: "Крупный зверь / хищник", dc: 16, harvestDc: 14, fat: "Медвежий жир", ammoHint: "Настоятельно рекомендуются широкие (охотничьи) наконечники (Broadhead)." }
};

/** Базовая СЛ рыбалки и бонусы приманок. */
export const HUNT_CONSTANTS = {
  fishingDc: 12,
  chumDcReduction: 3,
  muskTrackingBonus: 3,
  scentOfBloodPenalty: -2,
  twistFailRoll: 1
};

/** Таблица добычи по 1d10 после успешной разделки. */
export const HUNT_LOOT_TABLE = [
  { key: "poor",     min: 1,  max: 3,  label: "Низкое качество",    meat: "1",   hide: 0, fat: 0, trophy: 0, note: "1 ед. Сырого мяса; шкура испорчена." },
  { key: "standard", min: 4,  max: 7,  label: "Обычное качество",   meat: "1d6", hide: 1, fat: 0, trophy: 0, note: "1d6 ед. Сырого мяса и 1 ед. Шкуры." },
  { key: "high",     min: 8,  max: 9,  label: "Высокое качество",   meat: "1d10", hide: 1, fat: 1, trophy: 0, note: "1d10 ед. Сырого мяса, 1 ед. Шкуры и 1 ед. жира." },
  { key: "trophy",   min: 10, max: 10, label: "Трофейное качество", meat: "2d6", hide: 2, fat: 0, trophy: 1, note: "2d6 ед. Сырого мяса, 2 ед. Шкуры и 1 × Охотничий трофей." }
];

/** Подобрать строку таблицы добычи по результату 1d10 (зажимается в 1–10). */
export function huntLootForRoll(roll) {
  const n = Math.max(1, Math.min(10, Math.round(Number(roll) || 1)));
  return HUNT_LOOT_TABLE.find(r => n >= r.min && n <= r.max) ?? HUNT_LOOT_TABLE[0];
}

/** Носит ли актёр при себе «Сырое мясо» (не на повозке/дома) → штраф «Запах крови» (−2 к Скрытности). */
export function hasRawMeat(actor) {
  if (!actor?.items) return false;
  for (const item of actor.items) {
    if (item.system?.stored) continue;
    if ((Number(item.system?.quantity) || 0) <= 0) continue;
    if (hpNorm(item.name) === "сырое мясо") return true;
  }
  return false;
}
