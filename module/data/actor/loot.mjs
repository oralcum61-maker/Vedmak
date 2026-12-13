// Хранилище: сундук, сумка, повозка, склад, лавка (актёр «loot», PLAN 4.115, расширение умной лавки 4.289).
// Параметров и здоровья нет — только вещи (вложенные предметы), кошелёк, заказы мастеру и описание.
// Взять, купить, продать и заказать — character/storage.mjs и character/shop.mjs.

import { int, num, str, html, moneySchema } from "../fields.mjs";

const { ArrayField, SchemaField, ObjectField, BooleanField } = foundry.data.fields;

/**
 * Виды хранилищ: подпись и значок. Лавка продаёт и скупает с учётом наценки, репутации у фракции
 * и встречного торга; может принимать заказы на починку и ковку с таймером календаря.
 */
export const STORAGE_KINDS = {
  chest: { label: "Сундук",  icon: "fa-box-archive" },
  bag:   { label: "Сумка",   icon: "fa-sack" },
  cart:  { label: "Повозка", icon: "fa-horse-head" },
  stash: { label: "Склад",   icon: "fa-warehouse" },
  shop:  { label: "Лавка",   icon: "fa-store" }
};

export const SHOP_PROFILES = {
  "":          { label: "Свободная лавка",     packs: ["weapons", "armor", "gear", "alchemy"] },
  blacksmith:  { label: "Кузнец-оружейник",    packs: ["weapons", "enhancements", "recipes", "components"] },
  armorer:     { label: "Бронник",             packs: ["armor", "enhancements", "recipes", "components"] },
  alchemist:   { label: "Алхимик и травник",   packs: ["alchemy", "components", "recipes"] },
  innkeeper:   { label: "Корчмарь / припасы",  packs: ["gear", "alchemy"] },
  merchant:    { label: "Купец (общая лавка)", packs: ["gear", "weapons", "armor", "components"] },
  arcane:      { label: "Лавка чародея",       packs: ["enhancements", "alchemy", "components", "recipes"] },
  stable:      { label: "Конюх и обозник",     packs: ["gear"] },
  fence:       { label: "Скупщик / Чёрный рынок", packs: ["gear", "alchemy", "components"] }
};

export const SETTLEMENT_SIZES = {
  village: { label: "Деревня",          avail: ["everywhere", "common"],                  lots: 10, crowns: 250 },
  town:    { label: "Городок",          avail: ["everywhere", "common", "poor"],          lots: 16, crowns: 750 },
  city:    { label: "Столица / порт",   avail: ["everywhere", "common", "poor", "rare"],  lots: 24, crowns: 2000 }
};

/** Атмосферные портреты по умолчанию для видов хранилищ и профилей лавок (не затирают пользовательский арт). */
export const STORAGE_KIND_IMGS = {
  chest: "icons/containers/chest/chest-reinforced-steel-oak-tan.webp",
  bag:   "systems/vedmak/assets/fan/gear/t3-sack.webp",
  cart:  "systems/vedmak/assets/fan/gear/g-cart.webp",
  stash: "systems/vedmak/assets/fan/gear/g-coin-pouch.webp",
  shop:  "systems/vedmak/assets/fan/people/art-prof-merchant.webp"
};

export const SHOP_PROFILE_IMGS = {
  "":          "systems/vedmak/assets/fan/people/art-prof-merchant.webp",
  merchant:    "systems/vedmak/assets/fan/people/art-prof-merchant.webp",
  blacksmith:  "systems/vedmak/assets/fan/people/art-prof-craftsman.webp",
  armorer:     "systems/vedmak/assets/fan/people/art-prof-craftsman.webp",
  alchemist:   "systems/vedmak/assets/fan/people/art-prof-alchemist.webp",
  innkeeper:   "systems/vedmak/assets/fan/people/art-prof-bard.webp",
  arcane:      "systems/vedmak/assets/fan/people/art-prof-mage.webp",
  stable:      "systems/vedmak/assets/fan/gear/g-warhorse.webp",
  fence:       "systems/vedmak/assets/fan/people/art-prof-criminal.webp"
};

const ALL_DEFAULT_LOOT_IMGS = new Set([
  "",
  "icons/svg/mystery-man.svg",
  ...Object.values(STORAGE_KIND_IMGS),
  ...Object.values(SHOP_PROFILE_IMGS)
]);

/** Подобрать портрет хранилища или лавки по виду и профилю торговца. */
export function defaultLootImg(kind = "chest", shopProfile = "") {
  if (kind === "shop") return SHOP_PROFILE_IMGS[shopProfile] ?? STORAGE_KIND_IMGS.shop;
  return STORAGE_KIND_IMGS[kind] ?? STORAGE_KIND_IMGS.chest;
}

/** Проверить, является ли текущий портрет хранилища стандартным (чтобы не перезаписывать авторский арт ведущего). */
export function isDefaultLootImg(img) {
  return !img || ALL_DEFAULT_LOOT_IMGS.has(img);
}

export class LootData extends foundry.abstract.TypeDataModel {

  static defineSchema() {
    return {
      kind: str("chest", { choices: Object.keys(STORAGE_KINDS) }),
      // Вместимость в килограммах; 0 — без предела
      capacity: num(0, { min: 0 }),
      // Наценка лавки в процентах от цены по книге (100 — цена по книге)
      markup: int(100, { min: 0 }),
      // Процент выкупа при продаже героями в лавку (50 — полцены по книге)
      buyback: int(50, { min: 0, max: 100 }),
      // Основа «Торговли» лавочника для встречного торга
      merchantSkill: int(12, { min: 0, max: 30 }),
      // Профиль автонаполнения и размер поселения
      shopProfile: str("", { blank: true, choices: Object.keys(SHOP_PROFILES) }),
      settlementSize: str("town", { choices: Object.keys(SETTLEMENT_SIZES) }),
      // Связанная фракция (модифицирует наценку и выкуп по репутации отряда)
      factionId: str(""),
      // «Живые цены Континента» (PLAN 4.362): привязка к поселению (осада/голод/процветание) и региону/фронту карты
      livePrices: new BooleanField({ initial: false }),
      settlementId: str(""),
      mapRealmId: str(""),
      // Заказы мастеру (починка или ковка по чертежу с таймером календаря vedmak)
      orders: new ArrayField(new SchemaField({
        id: str(""),
        kind: str("repair", { choices: ["repair", "craft"] }),
        heroUuid: str(""),
        heroName: str(""),
        itemName: str(""),
        itemImg: str(""),
        itemData: new ObjectField(),
        recipeUuid: str(""),
        paidCrowns: int(0, { min: 0 }),
        createdAt: num(0),
        readyAt: num(0),
        hours: num(1, { min: 0 }),
        note: str(""),
        status: str("pending", { choices: ["pending", "done"] })
      })),
      money: moneySchema(),
      description: html()
    };
  }

  /** Вес и стоимость содержимого: с количеством, монеты не в счёт. */
  prepareDerivedData() {
    let weight = 0, value = 0;
    for (const item of this.parent.items) {
      const s = item.system;
      const qty = Number.isFinite(s.quantity) ? s.quantity : 1;
      weight += (Number(s.weight) || 0) * qty;
      value += (typeof s.cost === "number" ? s.cost : 0) * qty;
    }
    this.load = {
      weight: Math.round(weight * 10) / 10,
      value: Math.round(value * 10) / 10,
      over: this.capacity > 0 && weight > this.capacity
    };
  }
}
