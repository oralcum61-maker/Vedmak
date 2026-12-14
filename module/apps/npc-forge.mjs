// «Кузница НИП» — генератор живых гуманоидных НИП для «Ведьмака: НРИ» (PLAN 4.362).
// Создаёт полноценного гуманоидного актёра (MonsterData.isHumanoid = true: инвентарь, кошелёк,
// нагрузка, боевые приёмы, ремесло/тату), подбирает реальное снаряжение из компендиумов,
// умеет сразу выставить токен на текущий этаж активной сцены и добавить узел на Карту отношений.

import { SYSTEM_ID, esc, normName, refuse, compareRu } from "../util.mjs";
import { STATS } from "../config/stats.mjs";
import { SKILLS } from "../config/skills.mjs";
import { ctEnabled } from "../config/combat-techniques.mjs";
import { spawnPlacementFor } from "../core/levels.mjs";
import { relationOp, visibleMaps } from "../relations/relations.mjs";
import { isCompendiumDocAllowed } from "../core/homebrews.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/* -------------------------------------------------------------------------- */
/*  Справочники генератора: расы, регионы имён, архетипы, уровни угрозы        */
/* -------------------------------------------------------------------------- */

export const FORGE_RACES = {
  human:   { label: "Человек",     mods: {},                                  height: "1,75 м", weight: "74 кг",  senses: "Обычные" },
  elf:     { label: "Эльф",        mods: { dex: 1, emp: 1, body: -1 },        height: "1,82 м", weight: "68 кг",  senses: "Обострённый слух" },
  dwarf:   { label: "Краснолюд",   mods: { body: 2, cra: 1, spd: -1 },        height: "1,42 м", weight: "82 кг",  senses: "Ночное зрение" },
  halfling:{ label: "Низушек",     mods: { dex: 1, luck: 1, body: -2 },       height: "1,15 м", weight: "44 кг",  senses: "Острый нюх" },
  halfElf: { label: "Полуэльф",    mods: { emp: 1, dex: 1 },                  height: "1,78 м", weight: "70 кг",  senses: "Чутьё полукровки" },
  gnome:   { label: "Гном",        mods: { cra: 2, int: 1, body: -2 },        height: "1,25 м", weight: "48 кг",  senses: "Острое зрение вблизи" },
  witcher: { label: "Ведьмак",     mods: { ref: 2, dex: 1, body: 1, emp: -2 },height: "1,85 м", weight: "86 кг",  senses: "Кошачьи глаза (сумерки), острый слух" },
  vran:    { label: "Вран",        mods: { ref: 1, body: 1, emp: -1 },        height: "1,88 м", weight: "90 кг",  senses: "Тепловое чутьё" }
};

export const FORGE_REGIONS = {
  north: {
    label: "Северные королевства",
    male:   ["Богуслав", "Вацлав", "Генрих", "Дамир", "Ежи", "Збышек", "Иван", "Казимир", "Любомир", "Марек", "Ольгерд", "Пшемысл", "Радовид", "Станислав", "Тадеуш", "Яромир", "Милош", "Войтек"],
    female: ["Агнешка", "Божена", "Ванда", "Данута", "Зофья", "Крыстына", "Магда", "Милена", "Надежда", "Олена", "Розалия", "Светлана", "Халина", "Ядвига", "Веслава", "Ирена"],
    surnames: ["из Вызимы", "из Новиграда", "из Оксенфурта", "из Третогора", "из Марибора", "из Венгерберга", "Коваль", "Мельник", "Кривой", "Рыжий", "Седой", "Ворон", "Хромой", "Бесстрашный", "из Каррераса", "Бондарь"]
  },
  nilfgaard: {
    label: "Нильфгаард",
    male:   ["Адальберт", "Арториус", "Ваттье", "Ворхис", "Геэльс", "Йоахим", "Кагыр", "Людвиг", "Менно", "Рейнард", "Стефан", "Тибор", "Фергус", "Эмгыр", "Лео", "Шиллард"],
    female: ["Ассирэ", "Валерия", "Гвендолин", "Изабелла", "Кларисса", "Лукреция", "Мирелла", "Октавия", "Регина", "Селена", "Фрингилья", "Элеонора", "Аврелия", "Корнелия"],
    surnames: ["аэп Кеаллах", "де Ветт", "ван Аттре", "ван Мурлегем", "аэп Даги", "де Ридо", "вар Эмрейс", "ван Лоо", "аэп Глиннис", "де Фрей", "из Виковаро", "из Назаира"]
  },
  skellige: {
    label: "Скеллиге",
    male:   ["Арнбьорн", "Бьорн", "Гальмар", "Донар", "Ингвар", "Крах", "Луггос", "Мадос", "Олаф", "Сигурд", "Тордар", "Ульф", "Финн", "Хальвор", "Эйрик", "Сванриге"],
    female: ["Астрид", "Бирна", "Гудмунда", "Ингеборг", "Керис", "Ранвейг", "Сигрид", "Тора", "Фрейдис", "Хельга", "Эйр", "Ульва"],
    surnames: ["ан Крайт", "ан Друммонд", "ан Хеймэй", "ан Тиршах", "ан Броквар", "ан Димун", "Сын Бури", "Железнобокий", "Костолом", "Солёный Ветер", "Волчий Клык"]
  },
  elder: {
    label: "Старшие народы",
    male:   ["Аэлиренн", "Верноссиэль", "Иорвет", "Кедвен", "Торувиэль", "Филавандрель", "Яевинн", "Барклай", "Деннис", "Золтан", "Ярпен", "Шелдон", "Ростислав", "Персиваль", "Фиггис"],
    female: ["Аэлиренн", "Ида", "Исенгрима", "Моренн", "Торувиэль", "Францеска", "Энид", "Хельга", "Брунхильда", "Грета", "Инга", "Агнес"],
    surnames: ["аэп Гвинедд", "аэп Фиона", "из Дол Блатанна", "из Махакама", "Зигрин", "Хивай", "Кранмер", "Элс", "Шуттенбах", "Берг", "Камнегрыз"]
  },
  toussaint: {
    label: "Туссент",
    male:   ["Анри", "Бертран", "Гаспар", "Гийом", "Дамьен", "Жан-Люк", "Луи", "Мишель", "Палмерин", "Рено", "Родерик", "Тибо", "Фабьен", "Этьен"],
    female: ["Амели", "Анна", "Беатрис", "Вивьен", "Дельфина", "Жозефина", "Камилла", "Клер", "Марго", "Одетта", "Сесиль", "Шарлотта"],
    surnames: ["де ла Тур", "де Монфокон", "де Боклер", "де Сен-Клер", "де Верже", "дю Лак", "де Рошфор", "де Шатонеф", "де ла Круа"]
  },
  east: {
    label: "Офир и Зеррикания",
    male:   ["Азиз", "Дариус", "Зайд", "Ибрагим", "Карим", "Малик", "Надир", "Омар", "Рашид", "Салим", "Тарик", "Фарид", "Халид"],
    female: ["Амира", "Веа", "Зара", "Йасмин", "Лейла", "Надия", "Самира", "Теа", "Фатима", "Шехерезада", "Айша"],
    surnames: ["аль-Офири", "из Зеррикании", "Песчаный Клинок", "Сын Дюн", "из Хаакланда", "Золотой Сокол", "Страж Пламени"]
  }
};

export const FORGE_THREATS = {
  civilian: {
    label: "Обыватель (простой)",
    complexity: "simple", difficulty: "easy",
    statBase: 4, statSpread: 2, skillMain: 3, skillSec: 2,
    armorBudget: 4, weaponTier: 1, crowns: [5, 25], techCount: 0, spellCount: 0, vigor: 0
  },
  grunt: {
    label: "Рядовой боец",
    complexity: "simple", difficulty: "uncommon",
    statBase: 6, statSpread: 2, skillMain: 5, skillSec: 3,
    armorBudget: 10, weaponTier: 2, crowns: [15, 60], techCount: 1, spellCount: 2, vigor: 2
  },
  veteran: {
    label: "Ветеран",
    complexity: "medium", difficulty: "uncommon",
    statBase: 7, statSpread: 3, skillMain: 7, skillSec: 4,
    armorBudget: 16, weaponTier: 3, crowns: [50, 180], techCount: 2, spellCount: 4, vigor: 5
  },
  elite: {
    label: "Элита",
    complexity: "medium", difficulty: "hard",
    statBase: 8, statSpread: 3, skillMain: 8, skillSec: 5,
    armorBudget: 20, weaponTier: 4, crowns: [120, 420], techCount: 3, spellCount: 6, vigor: 7
  },
  boss: {
    label: "Главарь / Мастер",
    complexity: "complex", difficulty: "hard",
    statBase: 9, statSpread: 3, skillMain: 10, skillSec: 6,
    armorBudget: 24, weaponTier: 5, crowns: [300, 950], techCount: 4, spellCount: 8, vigor: 10
  }
};

export const FORGE_ARCHETYPES = {
  guard: {
    label: "Стражник / Солдат",
    img: "systems/vedmak/assets/fan/people/art-prof-warrior.webp",
    primaryStats: ["ref", "body", "will"],
    mainSkills: ["swordsmanship", "staffSpear", "awareness", "dodge", "courage"],
    secSkills: ["brawling", "intimidation", "athletics", "crossbow", "physique"],
    weapons: ["Длинный меч", "Алебарда", "Копьё", "Клёвец", "Арбалет"],
    armors: ["Бригандина", "Кольчуга", "Гамбезон", "Железный шлем", "Башенный щит"],
    gear: ["Факел", "Наручники", "Свисток"],
    org: "Гарнизон / патруль"
  },
  bandit: {
    label: "Разбойник / Дезертир",
    img: "systems/vedmak/assets/fan/people/art-prof-criminal.webp",
    primaryStats: ["ref", "dex", "body"],
    mainSkills: ["smallBlades", "swordsmanship", "crossbow", "stealth", "dodge"],
    secSkills: ["intimidation", "streetwise", "awareness", "picklock", "brawling"],
    weapons: ["Кинжал", "Фальшион", "Корд", "Ручной арбалет", "Дубина"],
    armors: ["Кожаная куртка", "Стёганая броня", "Бригандина", "Стальной баклер"],
    gear: ["Отмычки", "Верёвка", "Кремень и огниво"],
    org: "Шайка на тракте"
  },
  merchant: {
    label: "Купец / Контрабандист",
    img: "systems/vedmak/assets/fan/people/art-prof-merchant.webp",
    primaryStats: ["int", "emp", "luck"],
    mainSkills: ["business", "persuasion", "perception", "streetwise", "awareness"],
    secSkills: ["deceit", "etiquette", "education", "smallBlades", "dodge"],
    weapons: ["Кинжал", "Стилет", "Дубинка"],
    armors: ["Двойная стёганка", "Кожаная куртка"],
    gear: ["Весы", "Сургуч", "Счётная книга"],
    org: "Купеческая гильдия"
  },
  noble: {
    label: "Вельможа / Дипломат",
    img: "systems/vedmak/assets/fan/people/art-prof-noble.webp",
    primaryStats: ["emp", "int", "will"],
    mainSkills: ["etiquette", "charisma", "persuasion", "leadership", "perception"],
    secSkills: ["swordsmanship", "riding", "education", "deceit", "seduction"],
    weapons: ["Рапира", "Корд", "Кинжал"],
    armors: ["Гамбезон", "Двойная стёганка"],
    gear: ["Перстень с печаткой", "Кошель", "Парфюм"],
    org: "Двор / знатный дом"
  },
  mage: {
    label: "Чародей / Ренегат",
    img: "systems/vedmak/assets/fan/people/art-prof-mage.webp",
    primaryStats: ["will", "int", "emp"],
    mainSkills: ["spellCasting", "ritualCrafting", "hexWeaving", "resistMagic", "education"],
    secSkills: ["etiquette", "awareness", "staffSpear", "alchemy", "deduction"],
    weapons: ["Посох", "Кинжал", "Железный посох"],
    armors: ["Двойная стёганка", "Кожаная куртка"],
    gear: ["Сумка компонентов", "Кристалл фокусировки"],
    caster: "mage",
    org: "Братство / вольный маг"
  },
  priest: {
    label: "Жрец / Друид",
    img: "systems/vedmak/assets/fan/people/art-prof-priest.webp",
    primaryStats: ["will", "emp", "int"],
    mainSkills: ["spellCasting", "ritualCrafting", "charisma", "firstAid", "resistMagic"],
    secSkills: ["wilderness", "education", "persuasion", "staffSpear", "courage"],
    weapons: ["Посох", "Булава", "Серп"],
    armors: ["Гамбезон", "Кожаная куртка"],
    gear: ["Священный символ", "Травы", "Бинты"],
    caster: "priest",
    org: "Храм / священный круг"
  },
  hunter: {
    label: "Охотник за головами / Ведьмоборец",
    img: "systems/vedmak/assets/fan/people/art-prof-witch-hunter.webp",
    primaryStats: ["ref", "will", "body"],
    mainSkills: ["swordsmanship", "crossbow", "wilderness", "intimidation", "resistMagic"],
    secSkills: ["awareness", "dodge", "streetwise", "courage", "deduction"],
    weapons: ["Длинный меч", "Тяжёлый арбалет", "Кинжал", "Цеп"],
    armors: ["Бригандина", "Кольчуга", "Латный нагрудник", "Стальной шлем"],
    gear: ["Двимеритовые кандалы", "Ордер", "Факел"],
    org: "Охотники / гильдия наёмников"
  },
  mercenary: {
    label: "Наёмник / Рыцарь",
    img: "systems/vedmak/assets/fan/people/art-prof-knight-errant.webp",
    primaryStats: ["ref", "body", "dex"],
    mainSkills: ["swordsmanship", "melee", "dodge", "athletics", "courage"],
    secSkills: ["riding", "awareness", "intimidation", "tactics", "physique"],
    weapons: ["Длинный меч", "Полуторный меч", "Боевой топор", "Моргенштерн"],
    armors: ["Латный доспех", "Бригандина", "Стальной шлем", "Стальной щит"],
    gear: ["Точильный камень", "Фляга", "Спальник"],
    org: "Вольная рота"
  },
  spy: {
    label: "Шпион / Бард-осведомитель",
    img: "systems/vedmak/assets/fan/people/art-prof-secret-agent.webp",
    primaryStats: ["emp", "dex", "int"],
    mainSkills: ["deceit", "stealth", "perception", "streetwise", "disguise"],
    secSkills: ["smallBlades", "picklock", "sleight", "charisma", "awareness"],
    weapons: ["Стилет", "Кинжал", "Метательный нож"],
    armors: ["Кожаная куртка", "Двойная стёганка"],
    gear: ["Набор грима", "Отмычки", "Фальшивые грамоты"],
    org: "Тайная служба"
  },
  craftsman: {
    label: "Ремесленник / Кузнец",
    img: "systems/vedmak/assets/fan/people/art-prof-craftsman.webp",
    primaryStats: ["cra", "body", "int"],
    mainSkills: ["crafting", "alchemy", "business", "physique", "melee"],
    secSkills: ["education", "awareness", "persuasion", "endurance", "deduction"],
    weapons: ["Боевой молот", "Топор", "Кинжал"],
    armors: ["Кожаная куртка", "Гамбезон"],
    gear: ["Инструменты ремесленника", "Точильный камень"],
    org: "Цех мастеров"
  },
  medic: {
    label: "Медик / Учёный",
    img: "systems/vedmak/assets/fan/people/art-prof-medic.webp",
    primaryStats: ["int", "cra", "emp"],
    mainSkills: ["firstAid", "alchemy", "education", "deduction", "perception"],
    secSkills: ["persuasion", "awareness", "smallBlades", "etiquette", "monsterLore"],
    weapons: ["Кинжал", "Посох"],
    armors: ["Двойная стёганка"],
    gear: ["Хирургический набор", "Инструменты алхимика", "Бинты"],
    org: "Академия / лазарет"
  },
  assassin: {
    label: "Ассасин / Скоя'таэль",
    img: "systems/vedmak/assets/fan/people/art-prof-ranger.webp",
    primaryStats: ["dex", "ref", "spd"],
    mainSkills: ["archery", "smallBlades", "stealth", "athletics", "dodge"],
    secSkills: ["wilderness", "awareness", "trapcraft", "sleight", "courage"],
    weapons: ["Длинный лук", "Эльфский лук", "Кинжал", "Корд"],
    armors: ["Кожаная куртка", "Стёганая броня"],
    gear: ["Колчан стрел", "Кошка с верёвкой", "Пузырёк яда"],
    org: "Отряд в лесах / гильдия теней"
  }
};

const APPEARANCES = [
  "Косой шрам через левую бровь и вечно прищуренный взгляд",
  "Проседь в волосах, обветренные руки и потрёпанный плащ с латунной фибулой",
  "Запах дешёвого табака и дёгтя, золотой зуб и привычка крутить монету в пальцах",
  "Безупречно вычищенные сапоги, резкий профиль и перчатка только на правой руке",
  "Татуировка вольной роты на шее, сломанный нос и тяжёлая походка",
  "Холодные серые глаза, аккуратная бородка и тёмный капюшон с серебряной булавкой",
  "Ожог на кисти, выцветшая перевязь и тихий хриплый голос",
  "Яркий шарф, живая мимика и пара скрытых карманов на подкладке",
  "Высокий лоб, чернильные пятна на пальцах и очки в медной оправе",
  "Серьга из клыка зверя, тяжёлый ремень с бляхами и сутулые плечи"
];

const TRAITS = [
  "Циничный прагматик — верит только звонкой монете и письменным клятвам",
  "Суеверный: плюёт через плечо при упоминании магии и носит оберег из соли",
  "Болезненно гордый — скорее ввяжется в драку, чем стерпит насмешку",
  "Вежливый и обходительный, но никогда не садится спиной к двери",
  "Вспыльчивый и прямолинейный; уважает силу и держит данное слово",
  "Осторожный перестраховщик — всегда держит запасной выход и пару союзников в тени",
  "Обожает торговаться и спорить, даже если вопрос не стоит и медного гроша",
  "Мрачный фаталист с чёрным чувством юмора",
  "Любопытный собиратель слухов — помнит имена и долги половины города",
  "Хладнокровный профессионал: говорит коротко, действует без предупреждения"
];

const MOTIVATIONS = [
  "Скопить достаточно крон, чтобы выкупить старую усадьбу и уйти от дел",
  "Найти пропавшего брата/сестру, исчезнувшего после стычки на тракте",
  "Закрыть крупный долг перед влиятельным синдикатом до конца месяца",
  "Выслужиться перед покровителем и получить грамоту или дворянский титул",
  "Отомстить конкретному офицеру/магу за разорение родной деревни",
  "Переправить редкий груз мимо городских застав без лишнего шума",
  "Выведать компромат на местного наместника и продать его подороже",
  "Просто пережить эту зиму с целой головой и полным кошельком"
];

const SECRETS = [
  "Тайно работает осведомителем нильфгаардской разведки (или реданской стражи)",
  "Хранит в тайнике краденую реликвию, за которой уже идут охотники",
  "Под чужим именем скрывается от смертного приговора в соседнем королевстве",
  "Заключил опасную сделку с местным чародеем или бандой и ищет способ сорваться",
  "Знает тайный подземный ход под городской стеной или замком",
  "Скрывает магический дар (или старое проклятие), боясь охотников за колдуньями",
  "Подменил важный документ в городском архиве и шантажирует советника",
  "Имеет долг крови перед кем-то из местных чудовищ или скоя'таэлей"
];

const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const randInt = (a, b) => a + Math.floor(Math.random() * Math.max(1, b - a + 1));

/* -------------------------------------------------------------------------- */
/*  Чистая генерация чертежа НИП + создание актёра                            */
/* -------------------------------------------------------------------------- */

export function generateNpcBlueprint({
  race = "human",
  region = "north",
  gender = "any",
  archetype = "guard",
  threat = "grunt",
  location = ""
} = {}) {
  const rCfg = FORGE_RACES[race] ?? FORGE_RACES.human;
  const regCfg = FORGE_REGIONS[region] ?? FORGE_REGIONS.north;
  const aCfg = FORGE_ARCHETYPES[archetype] ?? FORGE_ARCHETYPES.guard;
  const tCfg = FORGE_THREATS[threat] ?? FORGE_THREATS.grunt;

  const sex = gender === "male" || gender === "female" ? gender : (Math.random() < 0.5 ? "male" : "female");
  const firstName = pick(sex === "female" ? regCfg.female : regCfg.male);
  const surname = pick(regCfg.surnames);
  const name = `${firstName} ${surname}`;

  // Характеристики
  const stats = {};
  for (const key of Object.keys(STATS)) {
    const isPrim = aCfg.primaryStats.includes(key);
    const base = tCfg.statBase + (isPrim ? 1 : -1) + randInt(0, tCfg.statSpread - 1) + (rCfg.mods[key] ?? 0);
    stats[key] = Math.max(2, Math.min(12, base));
  }

  // Навыки
  const skills = {};
  for (const sk of aCfg.mainSkills) {
    if (SKILLS[sk]) skills[sk] = Math.max(1, Math.min(10, tCfg.skillMain + randInt(-1, 1)));
  }
  for (const sk of aCfg.secSkills) {
    if (SKILLS[sk] && !skills[sk]) skills[sk] = Math.max(1, Math.min(10, tCfg.skillSec + randInt(-1, 1)));
  }

  const crowns = randInt(tCfg.crowns[0], tCfg.crowns[1]);
  const hpEst = Math.max(10, Math.floor((stats.body + stats.will) / 2) * 5);
  const staEst = hpEst;

  return {
    name,
    sex,
    race,
    raceLabel: rCfg.label,
    region,
    regionLabel: regCfg.label,
    archetype,
    archetypeLabel: aCfg.label,
    threat,
    threatLabel: tCfg.label,
    img: aCfg.img,
    stats,
    skills,
    hpEst,
    staEst,
    crowns,
    vigor: aCfg.caster ? Math.max(2, tCfg.vigor) : 0,
    appearance: pick(APPEARANCES),
    trait: pick(TRAITS),
    motivation: pick(MOTIVATIONS),
    secret: pick(SECRETS),
    organization: aCfg.org,
    height: rCfg.height,
    weight: rCfg.weight,
    senses: rCfg.senses,
    weaponNames: [...aCfg.weapons],
    armorNames: [...aCfg.armors],
    gearNames: [...aCfg.gear],
    techCount: tCfg.techCount,
    spellCount: aCfg.caster ? tCfg.spellCount : 0,
    casterKind: aCfg.caster ?? "",
    location: String(location ?? "").trim()
  };
}

/** Подобрать реальные предметы из компендиумов по списку предпочтительных названий. */
async function pickPackItems(packId, preferredNames, maxCount, filterFn = null) {
  const pack = game.packs.get(packId);
  if (!pack || maxCount <= 0) return [];
  const docs = await pack.getDocuments();
  const allowed = docs.filter(d => isCompendiumDocAllowed(d, { filterReplaced: true }) && (!filterFn || filterFn(d)));
  const picked = [];
  const used = new Set();

  for (const pref of preferredNames) {
    if (picked.length >= maxCount) break;
    const p = normName(pref);
    const exact = allowed.find(d => !used.has(d.id) && normName(d.name) === p)
      ?? allowed.find(d => !used.has(d.id) && normName(d.name).includes(p));
    if (exact) {
      used.add(exact.id);
      picked.push(exact.toObject());
    }
  }
  return picked;
}

/**
 * Создать реального гуманоидного НИП в мире по чертежу Кузницы.
 * Опционально выставляет токен на текущий этаж активной сцены и добавляет узел на Карту отношений.
 */
export async function createForgedNpc(bp, {
  folderName = "НИП (Кузница)",
  includeTechniques = true,
  includeSpells = true,
  spawnOnScene = false,
  addToRelMap = false,
  relMapId = "",
  openSheet = true
} = {}) {
  if (!game.user?.isGM) return refuse("Создавать НИП через Кузницу может только ведущий.");
  const tCfg = FORGE_THREATS[bp.threat] ?? FORGE_THREATS.grunt;
  const aCfg = FORGE_ARCHETYPES[bp.archetype] ?? FORGE_ARCHETYPES.guard;

  // Папка в каталоге актёров
  let folderId = null;
  if (folderName) {
    let folder = game.folders.find(f => f.type === "Actor" && f.name === folderName);
    if (!folder) {
      folder = await Folder.create({ name: folderName, type: "Actor", color: "#5c4328" }).catch(() => null);
    }
    folderId = folder?.id ?? null;
  }

  // Статы и навыки в формате MonsterData
  const statsData = {};
  for (const [k, v] of Object.entries(bp.stats ?? {})) {
    if (STATS[k]) statsData[k] = { base: Number(v) || 5 };
  }
  const skillsData = {};
  for (const [k, v] of Object.entries(bp.skills ?? {})) {
    if (SKILLS[k]) skillsData[k] = { value: Number(v) || 0 };
  }

  const bioHtml = `<p><b>${esc(bp.raceLabel)} · ${esc(bp.archetypeLabel)}</b> (${esc(bp.regionLabel)}).</p>
    <p><b>Внешность:</b> ${esc(bp.appearance)}.</p>
    <p><b>Характер:</b> ${esc(bp.trait)}.</p>`;
  const notesHtml = `<p><b>Мотивация:</b> ${esc(bp.motivation)}.</p>
    <p><b>Секрет:</b> ${esc(bp.secret)}.</p>`;

  const actorData = {
    name: String(bp.name || "Безымянный путник").trim(),
    type: "monster",
    img: bp.img || aCfg.img,
    folder: folderId,
    prototypeToken: {
      name: String(bp.name || "Путник").trim(),
      texture: { src: bp.img || aCfg.img },
      disposition: ["bandit", "assassin"].includes(bp.archetype) ? CONST.TOKEN_DISPOSITIONS.HOSTILE : CONST.TOKEN_DISPOSITIONS.NEUTRAL,
      actorLink: true
    },
    system: {
      monsterClass: "humanoid",
      bodyType: "humanoid",
      threat: { complexity: tCfg.complexity, difficulty: tCfg.difficulty },
      vigor: Number(bp.vigor) || 0,
      stats: statsData,
      skills: skillsData,
      money: { crowns: Math.max(0, Math.round(Number(bp.crowns) || 0)) },
      info: {
        height: bp.height || "1,75 м",
        weight: bp.weight || "74 кг",
        habitat: bp.regionLabel || "",
        intelligence: "Разумный",
        organization: bp.organization || "",
        senses: bp.senses || "Обычные"
      },
      description: bioHtml,
      notes: notesHtml
    },
    flags: {
      [SYSTEM_ID]: {
        forgedNpc: { archetype: bp.archetype, race: bp.race, threat: bp.threat, region: bp.region },
        ...(bp.location ? { npcMeta: { location: String(bp.location).trim(), role: bp.archetypeLabel || "", status: "alive", attitude: "0", notes: "" } } : {})
      }
    }
  };

  // Подбор реального снаряжения из компендиумов
  const items = [];
  const weapons = await pickPackItems("vedmak.weapons", bp.weaponNames ?? aCfg.weapons, tCfg.weaponTier >= 3 ? 2 : 1);
  for (let i = 0; i < weapons.length; i++) {
    delete weapons[i]._id;
    weapons[i].system ??= {};
    weapons[i].system.equipped = i === 0;
    items.push(weapons[i]);
  }
  const armors = await pickPackItems("vedmak.armor", bp.armorNames ?? aCfg.armors, tCfg.armorBudget >= 14 ? 2 : 1);
  for (const ar of armors) {
    delete ar._id;
    ar.system ??= {};
    ar.system.equipped = true;
    items.push(ar);
  }
  const gear = await pickPackItems("vedmak.gear", bp.gearNames ?? aCfg.gear, 2);
  for (const g of gear) { delete g._id; items.push(g); }

  // Боевые приёмы (если хоумрул включён и запрошено)
  if (includeTechniques && ctEnabled() && (bp.techCount ?? 0) > 0) {
    const techPack = game.packs.get("vedmak.techniques");
    if (techPack) {
      const docs = (await techPack.getDocuments()).filter(d => isCompendiumDocAllowed(d, { filterReplaced: true }));
      const shuffled = [...docs].sort(() => Math.random() - 0.5).slice(0, bp.techCount);
      for (const td of shuffled) {
        const obj = td.toObject();
        delete obj._id;
        items.push(obj);
      }
    }
  }

  // Заклинания/инвокации для кастеров
  if (includeSpells && (bp.spellCount ?? 0) > 0 && bp.casterKind) {
    const magicPack = game.packs.get("vedmak.magic");
    if (magicPack) {
      const wantKind = bp.casterKind === "priest" ? ["invocation", "ritual"] : ["spell", "ritual"];
      const docs = (await magicPack.getDocuments()).filter(d =>
        isCompendiumDocAllowed(d, { filterReplaced: true })
        && wantKind.includes(d.system?.kind)
        && ["novice", "journeyman"].includes(d.system?.level || "novice")
      );
      const shuffled = [...docs].sort(() => Math.random() - 0.5).slice(0, bp.spellCount);
      for (const sp of shuffled) {
        const obj = sp.toObject();
        delete obj._id;
        items.push(obj);
      }
    }
  }

  const actor = await Actor.create(actorData);
  if (actor && items.length) {
    await actor.createEmbeddedDocuments("Item", items);
  }
  // Заполняем ПЗ/Вын по вычисленным максимумам
  if (actor) {
    const hpMax = actor.system.hp?.max ?? bp.hpEst;
    const staMax = actor.system.sta?.max ?? bp.staEst;
    await actor.update({
      "system.hp.value": hpMax,
      "system.sta.value": staMax
    });
  }

  // Выставить токен на текущий этаж активной сцены
  if (actor && spawnOnScene && canvas?.scene) {
    const scene = canvas.scene;
    const place = spawnPlacementFor(null, scene);
    const center = {
      x: Math.round((canvas.stage?.pivot?.x ?? scene.width / 2) / (scene.grid?.size || 100)) * (scene.grid?.size || 100),
      y: Math.round((canvas.stage?.pivot?.y ?? scene.height / 2) / (scene.grid?.size || 100)) * (scene.grid?.size || 100)
    };
    const tokData = await actor.getTokenDocument({ x: center.x, y: center.y, ...place });
    await scene.createEmbeddedDocuments("Token", [tokData.toObject()]);
  }

  // Добавить узел на Карту отношений
  if (actor && addToRelMap) {
    const angle = Math.random() * Math.PI * 2;
    const r = 120 + Math.random() * 140;
    await relationOp({
      op: "addNode",
      map: relMapId || undefined,
      uuid: actor.uuid,
      x: Math.round(Math.cos(angle) * r),
      y: Math.round(Math.sin(angle) * r)
    });
  }

  if (actor && openSheet) actor.sheet?.render(true);
  ui.notifications.info(`НИП «${actor?.name ?? bp.name}» создан${spawnOnScene && canvas?.scene ? " и выставлен на сцену" : ""}${addToRelMap ? " + добавлен на Карту отношений" : ""}.`);
  return actor;
}

/* -------------------------------------------------------------------------- */
/*  Окно «Кузница НИП» (ApplicationV2)                                        */
/* -------------------------------------------------------------------------- */

export class NpcForgeApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-npc-forge",
    classes: ["vedmak", "vd-tool-win", "vd-npc-forge"],
    window: { title: "Кузница НИП — генератор гуманоидов", icon: "fa-solid fa-user-plus", resizable: true },
    position: { width: 780, height: 680 },
    actions: {
      rerollAll: NpcForgeApp.#onRerollAll,
      rerollName: NpcForgeApp.#onRerollName,
      rerollFlavor: NpcForgeApp.#onRerollFlavor,
      createOnly: NpcForgeApp.#onCreateOnly,
      createAndSpawn: NpcForgeApp.#onCreateAndSpawn,
      createAndRel: NpcForgeApp.#onCreateAndRel
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/npc-forge.hbs", scrollable: [".vd-nf-scroll"] }
  };

  constructor(options = {}) {
    super(options);
    this.opts = {
      race: options.race ?? "human",
      region: options.region ?? "north",
      gender: options.gender ?? "any",
      archetype: options.archetype ?? "guard",
      threat: options.threat ?? "grunt",
      folderName: "НИП (Кузница)",
      includeTechniques: ctEnabled(),
      includeSpells: true,
      relMapId: "",
      location: String(options.location ?? "").trim()
    };
    this.bp = generateNpcBlueprint(this.opts);
    if (this.opts.location) this.bp.location = this.opts.location;
  }

  static open(options = {}) {
    if (!game.user?.isGM) {
      ui.notifications.warn("Кузница НИП доступна только ведущему.");
      return null;
    }
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (existing) {
      if (options?.location !== undefined) {
        existing.opts.location = String(options.location ?? "").trim();
        if (existing.bp) existing.bp.location = existing.opts.location;
      }
      Promise.resolve(existing.render({ force: true }))
        .then(() => { if (existing.rendered) existing.bringToFront?.(); })
        .catch(() => {});
      return existing;
    }
    const app = new this(options);
    app.render({ force: true });
    return app;
  }

  #readFormIntoState() {
    const el = this.element;
    if (!el) return;
    const val = sel => el.querySelector(sel)?.value;
    const chk = sel => !!el.querySelector(sel)?.checked;
    const nextName = val('input[name="npcName"]');
    if (nextName !== undefined) this.bp.name = nextName;
    const nextCrowns = Number(val('input[name="npcCrowns"]'));
    if (Number.isFinite(nextCrowns)) this.bp.crowns = Math.max(0, Math.round(nextCrowns));
    const appTxt = val('input[name="npcAppearance"]');
    if (appTxt !== undefined) this.bp.appearance = appTxt;
    const trTxt = val('input[name="npcTrait"]');
    if (trTxt !== undefined) this.bp.trait = trTxt;
    const motTxt = val('input[name="npcMotivation"]');
    if (motTxt !== undefined) this.bp.motivation = motTxt;
    const secTxt = val('input[name="npcSecret"]');
    if (secTxt !== undefined) this.bp.secret = secTxt;
    const fld = val('input[name="folderName"]');
    if (fld !== undefined) this.opts.folderName = fld.trim();
    const rm = val('select[name="relMapId"]');
    if (rm !== undefined) this.opts.relMapId = rm;
    this.opts.includeTechniques = chk('input[name="includeTechniques"]');
    this.opts.includeSpells = chk('input[name="includeSpells"]');
  }

  async _prepareContext() {
    const relMaps = visibleMaps().map(m => ({ id: m.id, name: m.name, selected: m.id === this.opts.relMapId }));
    if (!this.opts.relMapId && relMaps.length) {
      this.opts.relMapId = relMaps[0].id;
      relMaps[0].selected = true;
    }
    const statList = Object.entries(STATS).map(([k, cfg]) => ({
      key: k, abbr: cfg.abbr || cfg.label.slice(0, 3), label: cfg.label, value: this.bp.stats[k] ?? 5
    }));
    const skillList = Object.entries(this.bp.skills)
      .map(([k, v]) => ({ key: k, label: SKILLS[k]?.label ?? k, value: v, stat: SKILLS[k]?.stat ?? "int" }))
      .sort((a, b) => b.value - a.value || compareRu(a.label, b.label));

    return {
      bp: this.bp,
      opts: this.opts,
      races: Object.entries(FORGE_RACES).map(([k, v]) => ({ key: k, label: v.label, selected: k === this.opts.race })),
      regions: Object.entries(FORGE_REGIONS).map(([k, v]) => ({ key: k, label: v.label, selected: k === this.opts.region })),
      genders: [
        { key: "any", label: "Любой", selected: this.opts.gender === "any" },
        { key: "male", label: "Мужчина", selected: this.opts.gender === "male" },
        { key: "female", label: "Женщина", selected: this.opts.gender === "female" }
      ],
      archetypes: Object.entries(FORGE_ARCHETYPES).map(([k, v]) => ({ key: k, label: v.label, selected: k === this.opts.archetype })),
      threats: Object.entries(FORGE_THREATS).map(([k, v]) => ({ key: k, label: v.label, selected: k === this.opts.threat })),
      statList,
      skillList,
      ctEnabled: ctEnabled(),
      hasScene: Boolean(canvas?.scene),
      sceneName: canvas?.scene?.name ?? "",
      relMaps
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    if (!root) return;
    for (const selName of ["race", "region", "gender", "archetype", "threat"]) {
      const sel = root.querySelector(`select[name="${selName}"]`);
      if (sel) {
        sel.addEventListener("change", () => {
          this.opts[selName] = sel.value;
          this.bp = generateNpcBlueprint(this.opts);
          this.render();
        });
      }
    }
  }

  static #onRerollAll() {
    this.#readFormIntoState();
    this.bp = generateNpcBlueprint(this.opts);
    this.render();
  }

  static #onRerollName() {
    this.#readFormIntoState();
    const fresh = generateNpcBlueprint(this.opts);
    this.bp.name = fresh.name;
    this.render();
  }

  static #onRerollFlavor() {
    this.#readFormIntoState();
    const fresh = generateNpcBlueprint(this.opts);
    this.bp.appearance = fresh.appearance;
    this.bp.trait = fresh.trait;
    this.bp.motivation = fresh.motivation;
    this.bp.secret = fresh.secret;
    this.render();
  }

  static async #onCreateOnly() {
    this.#readFormIntoState();
    await createForgedNpc(this.bp, {
      folderName: this.opts.folderName,
      includeTechniques: this.opts.includeTechniques,
      includeSpells: this.opts.includeSpells
    });
  }

  static async #onCreateAndSpawn() {
    this.#readFormIntoState();
    await createForgedNpc(this.bp, {
      folderName: this.opts.folderName,
      includeTechniques: this.opts.includeTechniques,
      includeSpells: this.opts.includeSpells,
      spawnOnScene: true
    });
  }

  static async #onCreateAndRel() {
    this.#readFormIntoState();
    await createForgedNpc(this.bp, {
      folderName: this.opts.folderName,
      includeTechniques: this.opts.includeTechniques,
      includeSpells: this.opts.includeSpells,
      addToRelMap: true,
      relMapId: this.opts.relMapId
    });
  }
}
