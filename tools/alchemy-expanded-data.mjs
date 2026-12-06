// Контент компендиумов опционального хоумрула «Расширенная алхимия» (Performance Enhancing Supplement, Spysander Looner).
// Внедряется в память перед сборкой LevelDB (tools/build-packs.mjs) и статической проверкой (tools/check.mjs)
// через tools/pack-overrides.mjs. Все документы помечены флагом flags.vedmak.homebrew = "performanceEnhancing".

const BOOK = "Расширенная алхимия (хоумрул)";
const TAG = "performanceEnhancing";
const FORMULA_IMG = "icons/sundries/scrolls/scroll-writing-brown-grey.webp";

const hbFlags = (extra = {}) => ({ vedmak: { homebrew: TAG, ...extra } });
const p = (...parts) => parts.filter(Boolean).map(t => `<p>${t}</p>`).join("");

const EMPTY_SUBSTANCES = {
  vitriol: 0, rebis: 0, aether: 0, quebrith: 0,
  hydragenum: 0, vermilion: 0, sol: 0, caelum: 0, fulgur: 0
};

const SUBSTANCE_LABELS = {
  vitriol: "Купорос",
  rebis: "Ребис",
  aether: "Эфир",
  quebrith: "Квебрит",
  hydragenum: "Гидраген",
  vermilion: "Киноварь",
  sol: "Солнце",
  caelum: "Аер",
  fulgur: "Фульгор"
};

function makeSubstances(spec = {}) {
  return { ...EMPTY_SUBSTANCES, ...spec };
}

function makeAlchemical(a) {
  return {
    name: a.name,
    type: "alchemical",
    img: a.img,
    folder: a.folder,
    system: {
      description: a.description ?? p(a.effect),
      quantity: 1,
      weight: a.weight ?? 0.5,
      cost: a.cost ?? 0,
      availability: a.availability ?? "unique",
      concealment: a.concealment ?? "tiny",
      equipped: false,
      stored: false,
      source: { book: BOOK, page: a.page ?? "" },
      kind: a.kind,
      effect: a.effect,
      toxicity: a.toxicity ?? 0,
      poisonDc: a.poisonDc ?? 0,
      duration: a.duration ?? "",
      durationRounds: a.durationRounds ?? 0,
      durationMinutes: a.durationMinutes ?? 0,
      oilTarget: a.oilTarget ?? "",
      use: {
        action: a.action ?? "",
        damage: "",
        damageType: "elemental",
        area: "",
        range: "",
        status: a.status ?? "",
        statusChance: 100,
        statusRounds: "",
        removeStatuses: [],
        regen: a.regen ?? 0,
        heal: 0,
        charges: 1,
        clearToxicity: false
      },
      changes: [],
      mods: [],
      applied: false,
      mutagen: { color: "", dc: 0, minor: "" }
    },
    flags: hbFlags(a.flags)
  };
}

function makeFormula(r) {
  const components = (r.components ?? []).map(([name, quantity]) => ({ name, quantity }));
  const substances = makeSubstances(r.substances);
  const subParts = Object.entries(substances)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${SUBSTANCE_LABELS[k]} ×${n}`);
  const descParts = [];
  if (components.length) descParts.push(`Компоненты: ${components.map(c => `${c.name} ×${c.quantity}`).join(", ")}.`);
  if (subParts.length) descParts.push(`Субстанции: ${subParts.join(", ")}.`);
  if (r.note) descParts.push(r.note);

  return {
    name: `Формула: ${r.resultName}`,
    type: "recipe",
    img: FORMULA_IMG,
    folder: r.folder,
    system: {
      description: p(...descParts),
      kind: "formula",
      category: r.category,
      level: r.level,
      dc: r.dc,
      time: r.time,
      skill: "alchemy",
      components,
      substances,
      result: { name: r.resultName, type: "alchemical", quantity: 1 },
      surcharge: 0,
      cost: r.cost ?? 0,
      needsForge: false,
      memorized: false,
      quantity: 1,
      weight: 0,
      source: { book: BOOK, page: r.page ?? "" }
    },
    flags: hbFlags(r.flags)
  };
}

/* ========================================================================== */
/*  1. Новый компонент: Кровь (1)                                             */
/* ========================================================================== */

const COMPONENTS = [
  {
    name: "Кровь",
    type: "component",
    img: "icons/skills/wounds/blood-drip-droplet-red.webp",
    folder: ["Алхимические ингредиенты", "Расширенная алхимия"],
    system: {
      description: p("Свежая кровь живого существа, собранная для приготовления противоядий и охотничьих приманок. Продаётся у медиков и алхимиков или собирается хирургическими инструментами."),
      quantity: 1,
      weight: 0.1,
      cost: 25,
      availability: "rare",
      concealment: "tiny",
      equipped: false,
      stored: false,
      group: "alchemy",
      substance: "",
      forage: {
        where: "У медиков, алхимиков или забор крови (Первая помощь, СЛ 10 + мин. ПБ цели, 5 урона)",
        quantity: "1",
        dc: 10
      },
      source: { book: BOOK, page: "Противоядия" }
    },
    flags: hbFlags({ alsoHomebrew: ["huntersPath"] })
  }
];

/* ========================================================================== */
/*  2. Новые масла и яды (4) + их формулы (4)                                 */
/* ========================================================================== */

const OILS_AND_POISONS = [
  {
    name: "Аргентия",
    kind: "oil",
    img: "icons/consumables/potions/vial-ornet-silver-black.webp",
    folder: ["Масла для мечей", "Расширенная алхимия"],
    weight: 0.5,
    availability: "unique",
    cost: 283,
    duration: "30 минут",
    durationMinutes: 30,
    oilTarget: "",
    action: "oil",
    page: "Масла и яды",
    effect: "Наделяет оружие свойством «Серебряное» или увеличивает имеющийся серебряный урон оружия на +1d6. Действует 30 минут.",
    formula: {
      category: "oils",
      folder: ["Формулы", "Масла", "Расширенная алхимия"],
      level: "journeyman",
      dc: 16,
      time: "15 минут",
      cost: 173,
      components: [["Собачье сало", 1], ["Ртутный раствор", 1]],
      substances: { rebis: 2, quebrith: 1, hydragenum: 1, fulgur: 1 }
    }
  },
  {
    name: "Бурое масло",
    kind: "preparation",
    img: "icons/consumables/potions/potion-jug-corked-skull-poison-brown-green.webp",
    folder: ["Алхимические составы", "Расширенная алхимия"],
    weight: 0.5,
    availability: "common",
    cost: 103,
    duration: "1d10 минут",
    action: "apply",
    status: "poisoned",
    page: "Масла и яды",
    effect: "Яд на режущее или колющее оружие (1d10 мин). Цель получает состояние «Отравление» и становится уязвимой к урону от кровотечения (урон от кровотечения удваивается).",
    formula: {
      category: "alchemy",
      folder: ["Формулы", "Алхимические составы", "Расширенная алхимия"],
      level: "journeyman",
      dc: 16,
      time: "10 минут",
      cost: 73,
      components: [],
      substances: { rebis: 1, hydragenum: 1, vermilion: 1, caelum: 1 }
    }
  },
  {
    name: "Кринфридское масло",
    kind: "preparation",
    img: "icons/skills/toxins/poison-bottle-open-fire-purple.webp",
    folder: ["Алхимические составы", "Расширенная алхимия"],
    weight: 0.5,
    availability: "rare",
    cost: 125,
    duration: "1d10 минут",
    action: "apply",
    status: "poisoned",
    page: "Масла и яды",
    effect: "Яд на режущее или колющее оружие (1d10 мин). Цель получает состояние «Отравление» и штраф −2 ко всем проверкам навыков от мучительной боли.",
    formula: {
      category: "alchemy",
      folder: ["Формулы", "Алхимические составы", "Расширенная алхимия"],
      level: "journeyman",
      dc: 16,
      time: "10 минут",
      cost: 85,
      components: [],
      substances: { caelum: 1, vermilion: 1, quebrith: 1, vitriol: 1 }
    }
  },
  {
    name: "Зангвебарский яд",
    kind: "preparation",
    img: "icons/skills/toxins/poison-bottle-open-blood-red.webp",
    folder: ["Алхимические составы", "Расширенная алхимия"],
    weight: 0.5,
    availability: "unique",
    cost: 188,
    poisonDc: 20,
    duration: "1d10 минут",
    action: "apply",
    status: "poisoned",
    page: "Масла и яды",
    effect: "Яд на режущее или колющее оружие (1d10 мин). Цель получает состояние «Отравление», пока не пройдёт проверку Стойкости со СЛ 20 (вместо 15).",
    formula: {
      category: "alchemy",
      folder: ["Формулы", "Алхимические составы", "Расширенная алхимия"],
      level: "master",
      dc: 20,
      time: "1/2 часа",
      cost: 177,
      components: [["Экстракт яда", 1]],
      substances: { quebrith: 1, fulgur: 1, sol: 1, vermilion: 2, vitriol: 1, rebis: 1, aether: 1 }
    }
  }
];

/* ========================================================================== */
/*  3. Противоядия (17) + их формулы (17)                                     */
/* ========================================================================== */

const GENERAL_ANTIVENOM_EFFECT =
  "Первая помощь СЛ 10: подавляет весь урон от яда на количество раундов, равное запасу успеха. Обычный провал не тратит дозу.";

const SPECIFIC_ANTIVENOM_EFFECT = target =>
  `Первая помощь СЛ 10: подавляет все эффекты токсина (${target}) на количество минут, равное запасу успеха, и даёт +5 к проверкам Стойкости против этого яда. Обычный провал не тратит дозу.`;

const DERIVED_NOTE = poison =>
  `Персонаж, знающий формулу «${poison}», автоматически знает и формулу этого противоядия.`;

const ANTIVENOM_SPECS = [
  {
    name: "Общее противоядие",
    general: true,
    img: "icons/consumables/potions/potion-bottle-labeled-medicine-capped-red-black.webp",
    availability: "unique", cost: 245,
    dc: 19, level: "master", time: "5 часов", formulaCost: 394,
    components: [["Кровь", 3], ["Крепкий алкоголь", 2], ["Экстракт яда", 2]],
    substances: {}
  },
  {
    name: "Противоядие: яд главоглаза", target: "яд главоглаза",
    img: "icons/consumables/potions/bottle-circular-corked-labeled-green.webp",
    availability: "rare", cost: 175,
    dc: 18, level: "master", time: "3 часа", formulaCost: 271,
    components: [["Алкагест", 1], ["Кровь", 3]],
    substances: { vitriol: 1, aether: 1, vermilion: 1, caelum: 1, fulgur: 1 }
  },
  {
    name: "Противоядие: яд археспоры", target: "яд археспоры",
    img: "icons/consumables/potions/round-cork-leaf-green.webp",
    availability: "unique", cost: 191,
    dc: 16, level: "journeyman", time: "2 часа", formulaCost: 306,
    components: [["Кровь", 3], ["Крепкий алкоголь", 1]],
    substances: { quebrith: 1, hydragenum: 1, sol: 1, fulgur: 2 }
  },
  {
    name: "Противоядие: Чёрный яд", target: "Чёрный яд", derivedFrom: "Чёрный яд",
    img: "icons/consumables/potions/potion-labeled-poison-white.webp",
    availability: "rare", cost: 150,
    dc: 16, level: "journeyman", time: "1 час", formulaCost: 0,
    components: [["Чёрный яд", 1], ["Кровь", 2], ["Крепкий алкоголь", 1]],
    substances: {}
  },
  {
    name: "Противоядие: Яд богун-упаса", target: "Яд богун-упаса",
    img: "icons/consumables/potions/bottle-pear-corked-labeled-ornamental-purple.webp",
    availability: "unique", cost: 405,
    dc: 22, level: "master", time: "4 часа", formulaCost: 651,
    components: [["Алкагест", 1], ["Кровь", 3], ["Яд богун-упаса", 1]],
    substances: {}
  },
  {
    name: "Противоядие: Бурое масло", target: "Бурое масло", derivedFrom: "Бурое масло",
    img: "icons/consumables/potions/potion-bottle-corked-labeled-red.webp",
    availability: "rare", cost: 232,
    dc: 17, level: "journeyman", time: "1 час", formulaCost: 0,
    components: [["Кровь", 2], ["Бурое масло", 1], ["Крепкий алкоголь", 1]],
    substances: {}
  },
  {
    name: "Противоядие: Трупный яд", target: "Трупный яд", derivedFrom: "Трупный яд",
    img: "icons/consumables/potions/potion-bottle-skull-label-poison-teal.webp",
    availability: "unique", cost: 228,
    dc: 17, level: "journeyman", time: "1 час", formulaCost: 0,
    components: [["Алкагест", 1], ["Кровь", 2], ["Трупный яд", 1]],
    substances: {}
  },
  {
    name: "Противоядие: яд куролиска", target: "яд куролиска",
    img: "icons/consumables/potions/potion-flask-stopped-labeled-yellow.webp",
    availability: "unique", cost: 212,
    dc: 18, level: "master", time: "3 часа", formulaCost: 341,
    components: [["Алкагест", 1], ["Кровь", 3]],
    substances: { aether: 1, hydragenum: 1, sol: 2, caelum: 2 }
  },
  {
    name: "Противоядие: Кринфридское масло", target: "Кринфридское масло", derivedFrom: "Кринфридское масло",
    img: "icons/consumables/potions/potion-bottle-labeled-stopped-purple.webp",
    availability: "unique", cost: 265,
    dc: 17, level: "journeyman", time: "1 час", formulaCost: 0,
    components: [["Кровь", 2], ["Кринфридское масло", 1], ["Крепкий алкоголь", 1]],
    substances: {}
  },
  {
    name: "Противоядие: яд эндриаги", target: "яд эндриаги",
    img: "icons/consumables/potions/bottle-pear-corked-labeled-green.webp",
    availability: "rare", cost: 171,
    dc: 14, level: "journeyman", time: "2 часа", formulaCost: 264,
    components: [["Кровь", 3], ["Крепкий алкоголь", 1]],
    substances: { vitriol: 1, rebis: 1, vermilion: 1, fulgur: 1 }
  },
  {
    name: "Противоядие: яд сколопендроморфа", target: "яд сколопендроморфа",
    img: "icons/consumables/potions/potion-tube-corked-labeled-cyan.webp",
    availability: "rare", cost: 169,
    dc: 16, level: "journeyman", time: "2 часа", formulaCost: 262,
    components: [["Кровь", 3], ["Крепкий алкоголь", 1]],
    substances: { caelum: 3, fulgur: 1 }
  },
  {
    name: "Противоядие: яд гигаскорпиона", target: "яд гигаскорпиона",
    img: "icons/consumables/potions/bottle-round-label-cork-purple.webp",
    availability: "unique", cost: 221,
    dc: 18, level: "master", time: "3 часа", formulaCost: 355,
    components: [["Алкагест", 1], ["Кровь", 3]],
    substances: { vitriol: 1, vermilion: 1, sol: 2, caelum: 1, fulgur: 1 }
  },
  {
    name: "Противоядие: яд кладбищенской бабы", target: "яд кладбищенской бабы",
    img: "icons/consumables/potions/bottle-round-label-cork-green.webp",
    availability: "unique", cost: 186,
    dc: 16, level: "journeyman", time: "2 часа", formulaCost: 242,
    components: [["Кровь", 3], ["Крепкий алкоголь", 1]],
    substances: { rebis: 1, vermilion: 3, fulgur: 1 }
  },
  {
    name: "Противоядие: змеиный яд", target: "змеиный яд",
    img: "icons/consumables/potions/round-decorated-snake-green.webp",
    availability: "rare", cost: 150,
    dc: 20, level: "master", time: "3 часа", formulaCost: 231,
    components: [["Алкагест", 1], ["Кровь", 2]],
    substances: { vitriol: 1, aether: 2, quebrith: 2 }
  },
  {
    name: "Противоядие: яд ослизга", target: "яд ослизга",
    img: "icons/consumables/potions/potion-flask-corked-labeled-pink.webp",
    availability: "unique", cost: 182,
    dc: 14, level: "journeyman", time: "2 часа", formulaCost: 293,
    components: [["Кровь", 3], ["Крепкий алкоголь", 1]],
    substances: { hydragenum: 2, caelum: 2, fulgur: 1 }
  },
  {
    name: "Противоядие: яд виверны", target: "яд виверны",
    img: "icons/consumables/potions/bottle-round-label-cork-blue.webp",
    availability: "rare", cost: 165,
    dc: 16, level: "journeyman", time: "2 часа", formulaCost: 256,
    components: [["Кровь", 3], ["Крепкий алкоголь", 1]],
    substances: { rebis: 1, aether: 1, hydragenum: 1, fulgur: 1 }
  },
  {
    name: "Противоядие: Зангвебарский яд", target: "Зангвебарский яд", derivedFrom: "Зангвебарский яд",
    img: "icons/consumables/potions/potion-bottle-stopped-labeled-red.webp",
    availability: "unique", cost: 394,
    dc: 21, level: "master", time: "2 часа", formulaCost: 0,
    components: [["Алкагест", 1], ["Кровь", 3], ["Зангвебарский яд", 1]],
    substances: {}
  }
];

/* ========================================================================== */
/*  4. Ведьмачьи эликсиры (10 новых + 2 особых = 12) + их формулы (12)        */
/* ========================================================================== */

const ELIXIR_SPECS = [
  {
    name: "«Вьюнок»",
    img: "icons/consumables/potions/bottle-bulb-corked-green.webp",
    toxicity: 25, duration: "30 минут", durationMinutes: 30,
    effect: "Тело становится невосприимчивым к кислоте и кислотным ядам (снаряжение и броня остаются уязвимыми).",
    level: "journeyman", dc: 16, substances: { vitriol: 1, quebrith: 1, vermilion: 1 }
  },
  {
    name: "«Экстракт Де Врие»",
    img: "icons/consumables/potions/flask-corked-purple-glow.webp",
    toxicity: 75, duration: "20 раундов", durationRounds: 20,
    effect: "−2 к Вниманию, но иммунитет ко всем штрафам освещения. Вы видите невидимых и бесплотных существ и предметы; за 1 действие концентрации видите сквозь сплошные преграды (кроме пеньки/конопли и двимерита).",
    level: "master", dc: 20, substances: { rebis: 1, aether: 1, quebrith: 2, hydragenum: 1 }
  },
  {
    name: "«Поцелуй»",
    img: "icons/consumables/potions/potion-flask-corled-pink-red.webp",
    toxicity: 25, duration: "15 минут", durationMinutes: 15,
    effect: "Иммунитет к урону от кровотечения; собственные некритические кровотечения можно останавливать проверкой Стойкости СЛ 10 вместо Первой помощи СЛ 15.",
    level: "novice", dc: 14, substances: { vitriol: 2, vermilion: 1 }
  },
  {
    name: "«Грач»",
    img: "icons/consumables/potions/bottle-conical-corked-blue.webp",
    toxicity: 50, duration: "15 минут", durationMinutes: 15,
    effect: "+1 к точности атак любым оружием.",
    level: "journeyman", dc: 16, substances: { vitriol: 1, hydragenum: 1, vermilion: 1 }
  },
  {
    name: "«Сорокопут»",
    img: "icons/consumables/potions/potion-flask-corked-orange.webp",
    toxicity: 50, duration: "5 минут", durationMinutes: 5,
    effect: "Любой враг, который попадает по вам или чью атаку вы блокируете в ближнем бою, оказывается ошеломлён от мучительной боли.",
    level: "journeyman", dc: 16, substances: { rebis: 1, quebrith: 1, hydragenum: 1, vermilion: 1 }
  },
  {
    name: "«Фильтр Стаммельфорда»",
    img: "icons/consumables/potions/flask-corked-yellow-glow.webp",
    toxicity: 75, duration: "15 раундов", durationRounds: 15,
    effect: "Порог Энергии увеличен на +2.",
    level: "master", dc: 18, substances: { vitriol: 1, aether: 1, hydragenum: 1, fulgur: 1 }
  },
  {
    name: "«Тиара»",
    img: "icons/consumables/potions/potion-bottle-corked-stopper-ornate-yellow.webp",
    toxicity: 50, duration: "15 раундов", durationRounds: 15,
    effect: "+2 к проверкам защиты Блокированием и Парированием.",
    level: "journeyman", dc: 16, substances: { vitriol: 1, quebrith: 1, caelum: 1 }
  },
  {
    name: "«Ива»",
    img: "icons/consumables/potions/potion-flask-corked-teal.webp",
    toxicity: 25, duration: "15 раундов", durationRounds: 15, durationMinutes: 0,
    effect: "Вы не получаете штрафов к проверкам навыков от состояний «Захват», «Сбит с ног» и «Ошеломление»; Устойчивость (Уст) +2.",
    level: "journeyman", dc: 16, substances: { aether: 2, quebrith: 1 }
  },
  {
    name: "«Волк»",
    img: "icons/consumables/potions/bottle-corked-red.webp",
    toxicity: 50, duration: "15 раундов", durationRounds: 15,
    effect: "При нанесении критического ранения в ближнем бою удваивается дополнительный критический урон, игнорирующий броню (6/10/16/20 вместо 3/5/8/10).",
    level: "master", dc: 18, substances: { vitriol: 1, rebis: 1, aether: 1, hydragenum: 1, vermilion: 1 }
  },
  {
    name: "«Росомаха»",
    img: "icons/consumables/potions/potion-flask-stopped-red.webp",
    toxicity: 50, duration: "15 раундов", durationRounds: 15,
    effect: "Игнорируете штрафы порога ранения и состояния «При смерти»; при ПЗ не выше половины от максимума наносите +1d6 урона всеми атаками ближнего боя.",
    level: "master", dc: 18, substances: { aether: 2, quebrith: 1, hydragenum: 1, vermilion: 1 }
  },
  {
    name: "«Белая чайка»",
    img: "icons/consumables/potions/potion-bottle-corked-white.webp",
    toxicity: 0, duration: "До уровня Медитации (ч)",
    effect: "Позволяет немедленно войти в транс навыком «Медитация», приостанавливая длительность всех активных эликсиров и отваров на количество часов до вашего уровня навыка Медитация. Для не владеющих Медитацией действует как Галлюциноген.",
    level: "novice", dc: 14,
    components: [["Крепкий алкоголь", 3], ["Галлюциноген", 1]],
    substances: { vitriol: 2, rebis: 1 },
    note: "Вместо 3 бутылок крепкого алкоголя можно использовать 1 бутылку Алкагеста."
  },
  {
    name: "«Чёрная чайка»",
    img: "icons/consumables/potions/conical-ornate-purple.webp",
    toxicity: 0, duration: "12 часов", durationMinutes: 720,
    effect: "Вы погружаетесь в 12-часовой сон с яркими галлюцинациями (не считается полноценным отдыхом), но каждый час восстанавливаете ПЗ в размере уровня способности «Крепкий желудок», а весь периодический урон от ядов, кровотечений и болезней приостанавливается до пробуждения. Не владеющий «Крепким желудком» проходит испытание против смерти; при успехе отравляется и теряет сознание на 12 часов.",
    level: "journeyman", dc: 16,
    components: [["«Белая чайка»", 1]],
    substances: { aether: 2, sol: 1, fulgur: 2 }
  }
];

/* ========================================================================== */
/*  5. Новые ведьмачьи отвары (23 — «Отвар из тролля» уже есть в Корнике)     */
/* ========================================================================== */

const DECOCTION_SPECS = [
  {
    name: "Отвар из альпа",
    img: "icons/consumables/potions/potion-tube-corked-bat-gold-red.webp",
    effect: "При нанесении урона соседнему врагу в ближнем бою вы вытягиваете у него 5 Вын и восстанавливаете себе до 5 Вын (не выше параметра Отдых).",
    transmutation: "Иммунитет к громким звукам и звуковым волнам (включая звуковые атаки).",
    dc: 18, mutagen: "Мутаген: Альп",
    substances: { fulgur: 2, rebis: 2, vermilion: 1 }
  },
  {
    name: "Отвар из медведя",
    img: "icons/consumables/potions/bottle-round-corked-red.webp",
    effect: "Выслеживание по запаху удваивается, +3 к Вниманию.",
    transmutation: "+1 к Реа и +2d6 урона к атакам навыком Борьба.",
    dc: 14, mutagen: "Мутаген медведя",
    substances: { quebrith: 1, vermilion: 1, vitriol: 1 }
  },
  {
    name: "Отвар из игоши",
    img: "icons/consumables/potions/bottle-pear-corked-pink.webp",
    effect: "+2 к Воле.",
    transmutation: "+4 к Борьбе; каждый ход наносите 1d6 урона по туловищу врагу, с которым находитесь в захвате, и восстанавливаете ПЗ в размере прошедшего урона.",
    dc: 16, mutagen: "Мутаген игоши",
    substances: { hydragenum: 1, vitriol: 2, rebis: 1 }
  },
  {
    name: "Отвар из бруксы",
    img: "icons/consumables/potions/bottle-ornate-bat-teal.webp",
    effect: "+2 к Реа и Лвк.",
    transmutation: "Телепатическое общение в радиусе 20 м; можно использовать «Сотворение заклинаний» для телепатического запугивания (цель защищается Храбростью или Сопротивлением магии).",
    dc: 20, mutagen: "Мутаген бруксы",
    substances: { fulgur: 1, vermilion: 2, quebrith: 1, caelum: 1, rebis: 1 }
  },
  {
    name: "Отвар из утковола",
    img: "icons/consumables/potions/bottle-round-corked-orange.webp",
    effect: "Атаки с разбега наносят дополнительные +3d6 урона.",
    transmutation: "+4 к проверкам Силы.",
    dc: 16, mutagen: "Мутаген утковола",
    substances: { rebis: 1, fulgur: 2, quebrith: 1 }
  },
  {
    name: "Отвар из куролиска",
    img: "icons/consumables/potions/potion-flask-capped-yellow-green.webp",
    effect: "Если нанести масло для меча, пока действует отвар, эффект масла удваивается до окончания действия отвара.",
    transmutation: "Вы продолжаете получать пользу от эликсиров, даже превысив порог токсичности (но всё равно отравляетесь).",
    dc: 16, mutagen: "Мутаген куролиска",
    substances: { hydragenum: 1, aether: 1, vitriol: 1, vermilion: 1 }
  },
  {
    name: "Отвар из элементаля",
    img: "icons/consumables/potions/bottle-conical-bubbling-blue.webp",
    effect: "+4 к Сопротивлению магии.",
    transmutation: "Сопротивление всему стихийному урону и магическому урону, игнорирующему броню; шанс Замораживания и Горения снижен на 50%.",
    dc: 20, mutagen: "Мутаген элементаля",
    substances: { hydragenum: 1, rebis: 2, fulgur: 2, sol: 1 }
  },
  {
    name: "Отвар из туманника",
    img: "icons/consumables/potions/bottle-conical-corked-cyan.webp",
    effect: "Все Знаки усиливаются, словно на них потрачено на +1 Вын больше (в пасмурную погоду +2, в тумане +3 — может превышать обычный предел силы Знака).",
    transmutation: "В тумане вы становитесь полуневидимы: +5 к Скрытности, +3 к атаке и защите (боевой бонус снимается, если враг заметил вас проверкой Внимания).",
    dc: 18, mutagen: "Мутаген туманника",
    substances: { aether: 3, sol: 1, fulgur: 1 }
  },
  {
    name: "Отвар из пугача",
    img: "icons/consumables/potions/bottle-round-corked-yellow.webp",
    effect: "+5 к Стойкости, иммунитет к экстремальной жаре и пустынным условиям.",
    transmutation: "+3 к Скрытности; проверки Внимания на слух против вас получают дополнительный штраф −2.",
    dc: 16, mutagen: "Мутаген пугача",
    substances: { quebrith: 1, vitriol: 1, fulgur: 2 }
  },
  {
    name: "Отвар из гаркаина",
    img: "icons/consumables/potions/potion-vial-corked-labeled-purple.webp",
    effect: "Иммунитет к магическому очарованию и любым психическим атакам.",
    transmutation: "На прямом солнце −2 ко всем проверкам и испытаниям, но в темноте вы игнорируете штрафы освещения и получаете +2 ко всем проверкам навыков.",
    dc: 18, mutagen: "Мутаген гаркаина",
    substances: { caelum: 1, vermilion: 2, hydragenum: 1, fulgur: 1 }
  },
  {
    name: "Отвар из жагницы",
    img: "icons/consumables/potions/potion-flask-corked-capped-green.webp",
    effect: "Стоя хотя бы по колено в воде, вы безошибочно чувствуете всё в этом водоёме в пределах 10 м.",
    transmutation: "Атаки и защиты под водой выполняются без штрафов, задержка дыхания увеличена на 100% (×2).",
    dc: 16, mutagen: "Мутаген: Жагница",
    substances: { vitriol: 2, hydragenum: 1, fulgur: 1 }
  },
  {
    name: "Отвар из голема",
    img: "icons/consumables/potions/bottle-metal-yellow-gray.webp",
    effect: "Иммунитет к попаданию ядов в организм и к открытию кровотечений (любое критическое ранение с кровотечением или ядом автоматически стабилизируется).",
    transmutation: "Сопротивление дробящему, режущему и колющему урону. Если сопротивление уже есть — оно игнорирует Пробивание брони и снижает Улучшенное пробивание брони до обычного.",
    dc: 18, mutagen: "Мутаген голема",
    substances: { fulgur: 3, vitriol: 1, rebis: 1 }
  },
  {
    name: "Отвар из лешего",
    img: "icons/consumables/potions/potion-tube-corked-tied-green.webp",
    effect: "За каждую кость урона, брошенную врагом против вас, магическая отдача наносит ему 1 урон мимо брони и накладывает −1 ко всем проверкам навыков до начала его следующего хода.",
    transmutation: "Звери становятся дружелюбны к вам; вы чувствуете всех зверей в радиусе 30 м и можете общаться с ними телепатически в пределах 10 м.",
    dc: 16, mutagen: "Мутаген лешего",
    substances: { vermilion: 2, fulgur: 2 }
  },
  {
    name: "Отвар из мантикоры",
    img: "icons/consumables/potions/potion-jar-corked-labeled-poison-skull-green.webp",
    effect: "Иммунитет к яду и +50 к максимуму ПЗ (не суммируется с «Полнолунием»).",
    transmutation: "+2 к Тел и Реа.",
    dc: 18, mutagen: "Мутаген мантикоры",
    substances: { sol: 1, caelum: 1, aether: 1, fulgur: 1, rebis: 1 }
  },
  {
    name: "Отвар из кающегося",
    img: "icons/consumables/potions/potion-bottle-corked-fancy-blue.webp",
    effect: "Попадая по бесплотному врагу серебряным оружием или оружием с маслом против призраков, вы наносите полный урон и делаете его материальным до начала его следующего хода.",
    transmutation: "Радиус действия знаков «Ирден» и «Магическая ловушка» удваивается.",
    dc: 18, mutagen: "Мутаген: Кающийся",
    substances: { vitriol: 1, quebrith: 1, fulgur: 1, aether: 1, caelum: 1 }
  },
  {
    name: "Отвар из моровой девы",
    img: "icons/skills/toxins/poison-bottle-corked-fire-green.webp",
    effect: "Живые существа в пределах 2 м от вас (кроме трупоедов) получают −2 ко всем проверкам навыков.",
    transmutation: "Живые существа в пределах 2 м от вас (кроме трупоедов) имеют 25% шанс заразиться болезнью каждый раз при получении урона.",
    dc: 16, mutagen: "Мутаген моровой девы",
    substances: { fulgur: 1, rebis: 1, hydragenum: 1, vermilion: 1 }
  },
  {
    name: "Отвар из феникса",
    img: "icons/consumables/potions/potion-bottle-corked-fancy-orange.webp",
    effect: "Игнорируете штрафы порога ранения и состояния «При смерти», +10 к испытаниям против смерти; ниже порога ранения получаете половину урона. Если отвар закончится в состоянии «При смерти» — вы мгновенно взрываетесь и погибаете (3d6 огня по всем частям тела в радиусе 2 м + поджог).",
    transmutation: "Иммунитет к огню (вы и снаряжение). Ниже половины ПЗ — аура жара в радиусе 2 м в начале вашего хода: 1d6 в туловище и 25% шанс поджога (ниже порога ранения: 2d6 / 50%; при смерти: 3d6 / 75%).",
    dc: 20, mutagen: "Мутаген феникса",
    substances: { sol: 2, fulgur: 1, aether: 1, caelum: 2 }
  },
  {
    name: "Отвар из скального тролля",
    img: "icons/consumables/potions/potion-round-stopped-yellow-green.webp",
    regen: 5,
    flags: { peSplitTroll: true },
    effect: "Регенерация 5 ПЗ в раунд.",
    transmutation: "+8 ПБ ко всем частям тела (не снижается и не изнашивается).",
    dc: 16, mutagen: "Мутаген скального тролля",
    substances: { caelum: 1, quebrith: 2, vitriol: 1, vermilion: 1 }
  },
  {
    name: "Отвар из шаэлмаара",
    img: "icons/consumables/potions/potion-flask-corked-flat-red.webp",
    effect: "Игнорируете штрафы зрения (включая слепую зону) против целей в пределах 10 м, если те двигались или действовали с прошлого хода.",
    transmutation: "Щит знаков «Квен» и «Активный щит» получает +5 ПЗ за каждое потраченное очко Вын.",
    dc: 16, mutagen: "Мутаген шаэлмаара",
    substances: { vitriol: 1, vermilion: 1, quebrith: 2 }
  },
  {
    name: "Отвар из сирены",
    img: "icons/consumables/potions/potion-flask-corked-cyan.webp",
    effect: "Каждый раз, тратя Вын, вы восстанавливаете столько же ПЗ (не выше параметра Отдых за раз).",
    transmutation: "Можно применять «Аксий» за 1 Вын как замену Внешнему виду, Убеждению и Харизме (незаметно для обычных людей; замечается только медальонами и Магическими познаниями).",
    dc: 16, mutagen: "Мутаген сирены",
    substances: { caelum: 2, hydragenum: 2 }
  },
  {
    name: "Отвар из суккуба",
    img: "icons/consumables/potions/potion-jar-corked-labeled-purple-pink.webp",
    effect: "Каждый раунд боя ваши атаки (включая Знаки) получают накопительный бонус +1 к урону до конца боя.",
    transmutation: "Можно защищаться особой версией «Игни» (проверка Сотворения заклинаний): отменяет атаку и даёт 10% шанс поджечь атакующего за каждое потраченное очко Вын.",
    dc: 16, mutagen: "Мутаген суккуба",
    substances: { sol: 1, vermilion: 1, rebis: 2 }
  },
  {
    name: "Отвар из вендиго",
    img: "icons/consumables/potions/bottle-round-corked-blue.webp",
    effect: "Иммунитет к холоду и игнорирование эффекта «Замораживание» (снаряжение всё равно страдает от дополнительного износа).",
    transmutation: "Знаки «Аард» и «Сметающий Аард» наносят 1d6/2 урона по туловищу за каждое очко Вын и удваивают шанс сбивания с ног.",
    dc: 16, mutagen: "Мутаген вендиго",
    substances: { quebrith: 1, aether: 2, fulgur: 1 }
  },
  {
    name: "Отвар из котолака",
    img: "icons/consumables/potions/potion-flask-corked-yellow.webp",
    effect: "Лазание с полной Скор; прыжок с места на значение Прыжка за перемещение или с разбега на полную Скор.",
    transmutation: "Можно использовать «Подготовку ведьмака» для поиска магии и проклятий в радиусе 20 м (как «Магические познания»); ведьмачий медальон даёт +2.",
    dc: 18, mutagen: "Мутаген: Котолак",
    substances: { vermilion: 2, fulgur: 2, vitriol: 1 }
  }
];

/* ========================================================================== */
/*  Сборка массивов документов                                                */
/* ========================================================================== */

const ALCHEMY_ITEMS = [
  ...OILS_AND_POISONS.map(makeAlchemical),
  ...ANTIVENOM_SPECS.map(a => makeAlchemical({
    name: a.name,
    kind: "preparation",
    img: a.img,
    folder: ["Алхимические составы", "Противоядия"],
    weight: 0.1,
    availability: a.availability,
    cost: a.cost,
    action: "apply",
    page: "Противоядия",
    effect: a.general ? GENERAL_ANTIVENOM_EFFECT : SPECIFIC_ANTIVENOM_EFFECT(a.target)
  })),
  ...ELIXIR_SPECS.map(e => makeAlchemical({
    name: e.name,
    kind: "elixir",
    img: e.img,
    folder: ["Эликсиры", "Расширенная алхимия"],
    weight: 0.5,
    availability: "unique",
    cost: 0,
    toxicity: e.toxicity,
    duration: e.duration,
    durationRounds: e.durationRounds ?? 0,
    durationMinutes: e.durationMinutes ?? 0,
    action: "drink",
    page: "Ведьмачьи эликсиры",
    effect: e.effect
  })),
  ...DECOCTION_SPECS.map(d => makeAlchemical({
    name: d.name,
    kind: "decoction",
    img: d.img,
    folder: ["Ведьмачьи отвары", "Расширенная алхимия"],
    weight: 0.5,
    availability: "unique",
    cost: 0,
    toxicity: 75,
    duration: "30 минут",
    durationMinutes: 30,
    action: "drink",
    regen: d.regen ?? 0,
    flags: d.flags,
    page: "Ведьмачьи отвары",
    effect: d.effect,
    description: p(d.effect, `<b>Трансмутация (СЛ 18):</b> ${d.transmutation}`)
  }))
];

const RECIPES = [
  ...OILS_AND_POISONS.map(a => makeFormula({
    resultName: a.name,
    category: a.formula.category,
    folder: a.formula.folder,
    level: a.formula.level,
    dc: a.formula.dc,
    time: a.formula.time,
    cost: a.formula.cost,
    components: a.formula.components,
    substances: a.formula.substances,
    page: "Масла и яды"
  })),
  ...ANTIVENOM_SPECS.map(a => makeFormula({
    resultName: a.name,
    category: "alchemy",
    folder: ["Формулы", "Алхимические составы", "Противоядия"],
    level: a.level,
    dc: a.dc,
    time: a.time,
    cost: a.formulaCost,
    components: a.components,
    substances: a.substances,
    note: a.derivedFrom ? DERIVED_NOTE(a.derivedFrom) : "",
    page: "Противоядия"
  })),
  ...ELIXIR_SPECS.map(e => makeFormula({
    resultName: e.name,
    category: "elixirs",
    folder: ["Формулы", "Эликсиры", "Расширенная алхимия"],
    level: e.level ?? "master",
    dc: e.dc,
    time: "1/2 часа",
    cost: 0,
    components: e.components ?? [],
    substances: e.substances,
    note: e.note ?? "",
    page: "Ведьмачьи эликсиры"
  })),
  ...DECOCTION_SPECS.map(d => makeFormula({
    resultName: d.name,
    category: "decoctions",
    folder: ["Формулы", "Отвары", "Расширенная алхимия"],
    level: "master",
    dc: d.dc,
    time: "1/2 часа",
    cost: 0,
    components: [[d.mutagen, 1], ["Крепкий алкоголь", 1]],
    substances: d.substances,
    flags: d.flags,
    page: "Ведьмачьи отвары"
  }))
];

/**
 * Внедрить все документы хоумрула «Расширенная алхимия» в загруженные источники компендиумов.
 * Повторяемо: если документ с таким же именем уже есть в пакете, он не дублируется.
 * @param {Record<string, object[]>} packs
 * @returns {number} число добавленных документов
 */
export function injectPerformanceEnhancingPacks(packs) {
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

  pushUnique("components", COMPONENTS);
  pushUnique("alchemy", ALCHEMY_ITEMS);
  pushUnique("recipes", RECIPES);

  return added;
}
