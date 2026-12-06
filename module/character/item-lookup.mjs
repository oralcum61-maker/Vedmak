// Стартовое снаряжение по строкам таблиц: «Метательные ножи ×5», «Арбалет и арбалетные болты ×20» → предметы
// компендиумов. Нужно мастеру создания, чертам расы (race.mjs), Истинной и медвежьей формам; вынесено из
// wizard.mjs, чтобы раса не импортировала мастер (цикл race ↔ wizard).

import { normName } from "../util.mjs";
import { isCompendiumDocAllowed } from "../core/homebrews.mjs";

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

/** Найти предметы снаряжения по строке из таблиц («Метательные ножи ×5») в компендиумах; иначе — простой предмет. */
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

/** Карта физических предметов компендиумов по нормированному имени (сохраняет все варианты с флагами для динамической фильтрации хоумрулов). */
async function physicalPackIndex() {
  if (physicalPackCache) return physicalPackCache;
  const map = new Map();
  for (const pack of game.packs.filter(p => p.documentName === "Item")) {
    const index = await pack.getIndex({ fields: ["type", "flags.vedmak"] });
    for (const e of index) {
      if (!PHYSICAL_TYPES.has(e.type)) continue;
      const key = normName(e.name);
      const list = map.get(key) ?? [];
      list.push({ pack, id: e._id, name: e.name, type: e.type, flags: e.flags });
      map.set(key, list);
    }
  }
  physicalPackCache = map;
  return map;
}

/** Предмет по имени из компендиумов или мира; strict — null вместо простого предмета-заглушки. */
async function itemByName(name, qty = 1, { strict = false } = {}) {
  const lower = normName(name);
  const candidates = (await physicalPackIndex()).get(lower) ?? [];
  const hit = candidates.find(c => isCompendiumDocAllowed(c, { filterReplaced: true }));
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
  const world = game.items.find(i => normName(i.name) === lower && PHYSICAL_TYPES.has(i.type) && isCompendiumDocAllowed(i, { filterReplaced: true }));
  if (world) {
    const data = world.toObject();
    delete data._id;
    if (qty > 1) data.system.quantity = qty;
    return data;
  }
  if (strict) return null;
  return { name, type: "gear", system: { quantity: qty, category: "general" } };
}
