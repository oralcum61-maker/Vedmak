// Хоумрул «Путь охотника» (The Hunter's Path: A Survival Module, Adalwulf of Aedirn) —
// генератор документов компендиумов (инжектируется из tools/pack-overrides.mjs перед сборкой LevelDB).
// Добавляет 4 документа с тегом flags.vedmak.homebrew = "huntersPath" (0 дублей иконок):
//   • alchemy.json:  +2 («Звериный мускус», «Прикормка»)
//   • recipes.json:  +2 («Формула: Звериный мускус», «Чертёж: Прикормка»)
// Компонент «Кровь» (общий с Performance Enhancing Supplement) помечен alsoHomebrew: ["huntersPath"].

const HB_FLAG = { vedmak: { homebrew: "huntersPath" } };
const BOOK = "Путь охотника";

const FORMULA_ICON = "icons/sundries/scrolls/scroll-writing-brown-grey.webp";
const BLUEPRINT_ICON = "icons/sundries/documents/document-sealed-brown-red.webp";

const SUBSTANCES_ZERO = {
  vitriol: 0, rebis: 0, aether: 0, quebrith: 0,
  hydragenum: 0, vermilion: 0, sol: 0, caelum: 0, fulgur: 0
};

const p = (...parts) => parts.filter(Boolean).map(s => `<p>${s}</p>`).join("");

const ALCHEMY_ITEMS = [
  {
    name: "Звериный мускус",
    type: "alchemical",
    img: "icons/consumables/potions/bottle-conical-corked-yellow.webp",
    folder: ["Алхимические составы", "Путь охотника"],
    flags: structuredClone(HB_FLAG),
    system: {
      description: p(
        "Концентрированная охотничья приманка на основе купороса и костной вытяжки. Наносится на ветви или одежду перед выслеживанием.",
        "<b>Эффект:</b> даёт <b>+3 к Выживанию в дикой природе</b> при приманивании выбранного вида животных (расходуется 1 ед. на вылазку)."
      ),
      quantity: 1,
      weight: 0.1,
      cost: 25,
      availability: "common",
      concealment: "tiny",
      equipped: false,
      stored: false,
      source: { book: BOOK, page: "Приманки" },
      kind: "preparation",
      effect: "Даёт +3 к Выживанию в дикой природе при приманивании выбранного вида животных.",
      toxicity: 0,
      poisonDc: 0,
      duration: "1 вылазка",
      durationRounds: 0,
      durationMinutes: 0,
      oilTarget: "",
      use: {
        action: "",
        damage: "",
        damageType: "elemental",
        area: "",
        range: "",
        status: "",
        statusChance: 100,
        statusRounds: "",
        removeStatuses: [],
        regen: 0,
        heal: 0,
        charges: 1,
        clearToxicity: false
      },
      changes: [],
      mods: [],
      applied: false,
      mutagen: { color: "", dc: 0, minor: "" }
    }
  },
  {
    name: "Прикормка",
    type: "alchemical",
    img: "icons/consumables/meat/fish-tail-cut-red-gray.webp",
    folder: ["Алхимические составы", "Путь охотника"],
    flags: structuredClone(HB_FLAG),
    system: {
      description: p(
        "Смесь измельчённого сырого мяса и крови, которую бросают в воду перед рыбалкой, чтобы привлечь косяк рыбы.",
        "<b>Эффект:</b> используется для рыбалки; снижает СЛ проверки <b>Атлетики</b> или <b>Силы</b> на <b>3</b> (расходуется 1 ед. на вылазку)."
      ),
      quantity: 1,
      weight: 0.5,
      cost: 10,
      availability: "everywhere",
      concealment: "small",
      equipped: false,
      stored: false,
      source: { book: BOOK, page: "Приманки" },
      kind: "preparation",
      effect: "Используется для рыбалки; снижает СЛ проверки Атлетики или Силы на 3.",
      toxicity: 0,
      poisonDc: 0,
      duration: "1 вылазка",
      durationRounds: 0,
      durationMinutes: 0,
      oilTarget: "",
      use: {
        action: "",
        damage: "",
        damageType: "elemental",
        area: "",
        range: "",
        status: "",
        statusChance: 100,
        statusRounds: "",
        removeStatuses: [],
        regen: 0,
        heal: 0,
        charges: 1,
        clearToxicity: false
      },
      changes: [],
      mods: [],
      applied: false,
      mutagen: { color: "", dc: 0, minor: "" }
    }
  }
];

const RECIPES = [
  {
    name: "Формула: Звериный мускус",
    type: "recipe",
    img: FORMULA_ICON,
    folder: ["Формулы", "Алхимические составы", "Путь охотника"],
    flags: structuredClone(HB_FLAG),
    system: {
      description: p("Алхимическая формула охотничьей приманки «Звериный мускус» (+3 к Выживанию в дикой природе при приманивании выбранного вида животных)."),
      kind: "formula",
      category: "alchemy",
      level: "novice",
      dc: 12,
      time: "15 минут",
      skill: "alchemy",
      components: [{ name: "Кости животных", quantity: 1 }],
      substances: { ...SUBSTANCES_ZERO, vitriol: 1 },
      result: { name: "Звериный мускус", type: "alchemical", quantity: 1 },
      surcharge: 0,
      cost: 50,
      needsForge: false,
      memorized: false,
      quantity: 1,
      weight: 0,
      source: { book: BOOK, page: "Приманки" }
    }
  },
  {
    name: "Чертёж: Прикормка",
    type: "recipe",
    img: BLUEPRINT_ICON,
    folder: ["Чертежи", "Прочее", "Путь охотника"],
    flags: structuredClone(HB_FLAG),
    system: {
      description: p("Простой рецепт рыболовной прикормки из сырого мяса и крови (снижает СЛ проверки Атлетики или Силы при рыбалке на 3)."),
      kind: "blueprint",
      category: "other",
      level: "novice",
      dc: 10,
      time: "10 минут",
      skill: "crafting",
      components: [
        { name: "Сырое мясо", quantity: 1 },
        { name: "Кровь", quantity: 1 }
      ],
      substances: { ...SUBSTANCES_ZERO },
      result: { name: "Прикормка", type: "alchemical", quantity: 1 },
      surcharge: 0,
      cost: 20,
      needsForge: false,
      memorized: false,
      quantity: 1,
      weight: 0,
      source: { book: BOOK, page: "Приманки" }
    }
  }
];

/**
 * Внедрить документы хоумрула «Путь охотника» в источники компендиумов (повторяемо, без дублей).
 * @param {Record<string, object[]>} packs
 * @returns {number}
 */
export function injectHuntersPathPacks(packs) {
  let added = 0;
  const pushUnique = (packName, list) => {
    const target = packs[packName];
    if (!Array.isArray(target)) return;
    const have = new Set(target.map(d => d.name));
    for (const doc of list) {
      if (have.has(doc.name)) continue;
      target.push(structuredClone(doc));
      have.add(doc.name);
      added++;
    }
  };
  pushUnique("alchemy", ALCHEMY_ITEMS);
  pushUnique("recipes", RECIPES);
  return added;
}
