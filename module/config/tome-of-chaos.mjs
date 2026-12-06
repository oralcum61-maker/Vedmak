// «Том Хаоса» (A Tome of Chaos): Лей-линии (стр. 8–9), Магические дары (стр. 74–75),
// Некромантия и «Неупокоенные духи» (стр. 130–131), Гоэтия и Истинные имена (стр. 140–144).

import { normName } from "../util.mjs";

const SYS = "vedmak";

/** Базовая СЛ подключения к Лей-линии (действие, Сотворение заклинаний). */
export const LEY_LINE_DC = 16;

/** Стихии Лей-линий («Том Хаоса», стр. 8–9). */
export const LEY_LINES = {
  earth: {
    key: "earth", label: "Земля", color: "#c09a58",
    glyph: "systems/vedmak/assets/glyphs/ley-earth.svg",
    signs: "Ускоренный рост растений, кривые деревья, странные узоры скал.",
    bonus: "Защита любой цели от ваших заклинаний земли получает −4 (независимо от вида защиты).",
    penalty: "Связь с Лей-линией разрывается, а СЛ повторного подключения возрастает на +2.",
    restrictElement: "earth",
    priestDruid: false
  },
  air: {
    key: "air", label: "Воздух", color: "#9eb4c4",
    glyph: "systems/vedmak/assets/glyphs/ley-air.svg",
    signs: "Частые пыльные вихри, перистые облака, запах озона.",
    bonus: "Можно сотворить любое воздушное заклинание того же уровня, что и уже известное вам (знания оно не даёт).",
    penalty: "Заклинание срабатывает, но ведущий выбирает вместо него другое воздушное заклинание того же уровня (за исходную Вын).",
    restrictElement: "air",
    priestDruid: false
  },
  fire: {
    key: "fire", label: "Огонь", color: "#d65d45",
    glyph: "systems/vedmak/assets/glyphs/ley-fire.svg",
    signs: "Увядшие растения, жара, неестественно яркий солнечный свет.",
    bonus: "Заклинания огня, наносящие урон, получают +2d6 к урону; любой шанс поджога повышается до 100%.",
    penalty: "Нужно потратить доп. Вын и действием снова сотворить то же заклинание за ту же цену в случайную цель.",
    restrictElement: "fire",
    priestDruid: false
  },
  water: {
    key: "water", label: "Вода", color: "#5e97cf",
    glyph: "systems/vedmak/assets/glyphs/ley-water.svg",
    signs: "Влажность, неестественный поток воды, экстремальные приливы.",
    bonus: "Навык Сотворения заклинаний при сотворении магии воды считается на +2 выше.",
    penalty: "Яркие галлюцинации под контролем ведущего до отключения от Лей-линии и ещё 1 минуту после.",
    restrictElement: "water",
    priestDruid: false
  },
  mixed: {
    key: "mixed", label: "Смешанная (жрец / друид)", color: "#a47ed6",
    glyph: "systems/vedmak/assets/glyphs/ley-mixed.svg",
    signs: "Переплетение потоков Хаоса — доступно жрецам и друидам без привязки к одной стихии.",
    bonus: "Порог Энергии увеличивается на +4 при сотворении магии на Лей-линии.",
    penalty: "Порог Энергии снижается на −2 на 6 часов (складывается при повторном провале или перегрузке; при 0 магия недоступна).",
    restrictElement: null,
    priestDruid: true
  }
};

/**
 * 14 Магических даров для персонажей без магической профессии («Том Хаоса», стр. 74–75).
 * Персонаж без природной Энергии получает Энергию 2 (только на дар), но не может учить заклинания и использовать фокус.
 */
export const MAGICAL_GIFTS = {
  // Мелкие дары (6): 1 Вын, действие, без броска Сотворения
  calmAnimal: {
    key: "calmAnimal", name: "Успокоить животное", tier: "minor", sta: 1, dc: null, action: "Действие",
    effect: "Успокаивает Зверя без Среднего или Высокого рейтинга угрозы: зверь считает вас и союзников дружественными и не нападает без провокации.",
    sideEffect: "Звери со Средним или Высоким рейтингом угрозы разъярены вашим присутствием и атакуют вас в первую очередь.",
    autoNote: ""
  },
  fearAura: {
    key: "fearAura", name: "Аура Страха", tier: "minor", sta: 1, dc: null, action: "Действие",
    effect: "Все в пределах 4 м проходят Сопротивление магии СЛ 12, иначе пугаются и получают −2 к любым действиям против вас на 24 часа.",
    sideEffect: "Социальное положение на 1 ступень ниже (минимум «Ненависть»); даже своя раса относится как к «Терпимому».",
    autoNote: "Авто: социальный статус −1 ступень"
  },
  strongLegs: {
    key: "strongLegs", name: "Сильные Ноги", tier: "minor", sta: 1, dc: null, action: "Действие",
    effect: "Удваивает дальность вашего Прыжка на 1 раунд.",
    sideEffect: "Когда вас отбрасывают назад, вы отлетаете ещё на +4 м, усиливая возможный урон от удара о препятствие.",
    autoNote: ""
  },
  greenThumb: {
    key: "greenThumb", name: "Зелёный Палец", tier: "minor", sta: 1, dc: null, action: "Действие",
    effect: "Выращивает маленькое растение (траву или алхимический ингредиент, но не дерево) от семени до зрелости.",
    sideEffect: "Любая алхимическая смесь, созданная вами с растительным ингредиентом, дополнительно накладывает Отравление.",
    autoNote: ""
  },
  tinyIllusion: {
    key: "tinyIllusion", name: "Крошечная Иллюзия", tier: "minor", sta: 1, dc: null, action: "Действие",
    effect: "Создаёт простую визуальную иллюзию объёмом 1×1×1 м в пределах 4 м.",
    sideEffect: "Штраф −3 к проверкам распознавания реальности иллюзий.",
    autoNote: ""
  },
  pigment: {
    key: "pigment", name: "Пигмент", tier: "minor", sta: 1, dc: null, action: "Действие",
    effect: "Ставит рукой цветную (или светящуюся: +1 свет в 4 м) метку; вторым действием в пределах 4 м метка даёт вспышку ослепляющего света на 1 раунд и исчезает.",
    sideEffect: "Когда кто-то в пределах 10 м от вас страдает от магического провала, вы также подвергаетесь его эффекту.",
    autoNote: ""
  },

  // Крупные дары (8): 2 Вын, полный раунд, Сотворение заклинаний СЛ 9
  aerokinesis: {
    key: "aerokinesis", name: "Аэрокинез", tier: "major", sta: 2, dc: 9, action: "Полный раунд",
    effect: "Манипулирует до 5 кг материала на расстоянии до 8 м так, будто вы держите его руками.",
    sideEffect: "Всякий раз, когда вас сбивают с ног или отбрасывают, ваша Выносливость падает до 10 (если была выше 10).",
    autoNote: "Авто: при «Сбит с ног» Вын падает до 10"
  },
  cryokinesis: {
    key: "cryokinesis", name: "Криокинез", tier: "major", sta: 2, dc: 9, action: "Полный раунд",
    effect: "Замораживает до 2 м² жидкости или одну цель в пределах 8 м.",
    sideEffect: "При любом шансе быть замороженным вы замораживаетесь гарантированно (100%); штраф Замораживания становится −6 Скор и −4 Реа.",
    autoNote: "Авто: 100% Замораживание, штраф −6 Скор / −4 Реа"
  },
  detectPoison: {
    key: "detectPoison", name: "Обнаружение Яда", tier: "major", sta: 2, dc: 9, action: "Полный раунд",
    effect: "По запаху вещества определяет, отравлено ли оно.",
    sideEffect: "При получении состояний Отравление или Опьянение вы дополнительно испытываете Тошноту.",
    autoNote: "Авто: Отравление / Опьянение → Тошнота"
  },
  fortify: {
    key: "fortify", name: "Укрепление", tier: "major", sta: 2, dc: 9, action: "Полный раунд",
    effect: "Увеличивает Надёжность или ПБ предмета касанием на +1 (только один раз на предмет).",
    sideEffect: "В 4 м от любого двимерита вы теряете всю Энергию и проходите проверку Стойкости с −3 по таблице двимерита.",
    autoNote: "Авто: −3 к проверке Стойкости против двимерита"
  },
  geokinesis: {
    key: "geokinesis", name: "Геокинезис", tier: "major", sta: 2, dc: 9, action: "Полный раунд",
    effect: "Толчок радиусом 8 м вокруг себя: все в области проходят Атлетику СЛ 14, иначе сбиты с ног и ошеломлены.",
    sideEffect: "Всякий раз, когда вы получаете «Ошеломление», вместо этого вы получаете «Дезориентацию» на 1 раунд.",
    autoNote: "Авто: Ошеломление → Дезориентация (1 р.)"
  },
  pyrokinesis: {
    key: "pyrokinesis", name: "Пирокинез", tier: "major", sta: 2, dc: 9, action: "Полный раунд",
    effect: "Зажигает или тушит огонь; может поджечь объект или цель в пределах 8 м (нельзя поразить себя).",
    sideEffect: "При любом шансе загореться вы загораетесь гарантированно (100%).",
    autoNote: "Авто: 100% шанс Горения по носителю"
  },
  seeAura: {
    key: "seeAura", name: "Увидеть Ауру", tier: "major", sta: 2, dc: 9, action: "Полный раунд",
    effect: "Видит ауры всех целей в пределах 8 м и узнаёт их порог Энергии.",
    sideEffect: "Ощутимое магическое покалывание при касании: окружающие принимают вас за мага (социальное положение как у мага).",
    autoNote: "Авто: социальная группа «Маги»"
  },
  sharpenWeapon: {
    key: "sharpenWeapon", name: "Заточка Оружия", tier: "major", sta: 2, dc: 9, action: "Полный раунд",
    effect: "Добавляет оружию с колющим или рубящим уроном 25% шанс Кровотечения.",
    sideEffect: "При любом шансе Кровотечения вы истекаете кровью гарантированно (100%).",
    autoNote: "Авто: 100% шанс Кровотечения по носителю"
  }
};

/** Профессии и расы, которые по RAW («Том Хаоса», стр. 74) не могут брать Магический дар без особого разрешения ведущего. */
export const GIFT_FORBIDDEN_PROFS = new Set(["mage", "priest", "witcher", "waterMage", "fireMage", "necromancer", "demonologistAlz"]);
export const GIFT_FORBIDDEN_RACES = new Set(["witcher", "dwarf", "gnome", "halfling", "higherVampire"]);

/* -------------------------------------------------------------------------- */
/*  Некромантия: таблица «Неупокоенные духи» (стр. 130–131)                   */
/* -------------------------------------------------------------------------- */

export const UNREST_SPIRITS_EFFECTS = {
  gateway: {
    key: "gateway",
    name: "Врата",
    text: "Вы становитесь вратами для местных духов на 1 день: +2 к проверкам заклинаний и ритуалов некромантии, но таблица «Неупокоенные духи» срабатывает при выпадении 1, 2 или 3 на d10."
  },
  intruder: {
    key: "intruder",
    name: "Незваный гость",
    text: "Неизвестный дух остаётся рядом, имитируя одну порчу по выбору ведущего. Обычные способы снятия порчи не работают — духа нужно вызвать Сеансом (без крови родственника) и убить или изгнать."
  },
  haunted: {
    key: "haunted",
    name: "Охваченный призраками",
    spawn: "Призрак",
    countFormula: "1d6",
    text: "В пределах 5 м от заклинателя немедленно появляются 1d6 Призраков. Они жестоки, договориться нельзя, бьются насмерть с ближайшими целями."
  },
  taintedGround: {
    key: "taintedGround",
    name: "Заражённая земля",
    text: "Место сотворения поражается мощным проклятием «Проклятие призраков» (Основная книга, стр. 230). Условия снятия определяет ведущий."
  },
  penitent: {
    key: "penitent",
    name: "Кающийся",
    spawn: "Покаянник",
    countFormula: "1",
    text: "В радиусе 5 м призывается Кающийся (Покаянник), привязанный к заклинателю. Он возвращается каждую ночь, пока не будет убит, изгнан или пока не убьёт заклинателя."
  }
};

/** Столбцы таблицы «Неупокоенные духи» по уровню заклинания/ритуала (эффекты накапливаются сверху до выпавшего числа!). */
export const UNREST_SPIRITS_TABLE = {
  novice: [
    { min: 1, max: 5, key: "gateway" },
    { min: 6, max: 9, key: "intruder" },
    { min: 10, max: 10, key: "haunted" }
  ],
  journeyman: [
    { min: 1, max: 3, key: "gateway" },
    { min: 4, max: 6, key: "intruder" },
    { min: 7, max: 8, key: "haunted" },
    { min: 9, max: 10, key: "taintedGround" }
  ],
  master: [
    { min: 1, max: 2, key: "gateway" },
    { min: 3, max: 4, key: "intruder" },
    { min: 5, max: 6, key: "haunted" },
    { min: 7, max: 8, key: "taintedGround" },
    { min: 9, max: 10, key: "penitent" }
  ]
};

/** Вернуть все накопленные эффекты «Неупокоенных духов» от 1 до `roll` (включительно). */
export function unrestSpiritsFor(level, roll) {
  const tier = UNREST_SPIRITS_TABLE[level] ?? UNREST_SPIRITS_TABLE.novice;
  const n = Math.max(1, Math.min(10, Math.round(Number(roll) || 1)));
  return tier.filter(row => row.min <= n).map(row => ({ ...row, ...UNREST_SPIRITS_EFFECTS[row.key] }));
}

/* -------------------------------------------------------------------------- */
/*  Гоэтия: Генератор Истинных Имён (стр. 143), Демоны и 4 Ритуала (141–144) */
/* -------------------------------------------------------------------------- */

/** Таблица 10×6 (d10 × d6) слогов Истинного Имени Демона («Том Хаоса», стр. 143). */
export const DEMON_NAME_TABLE = [
  ["ВОД", "ТОС", "РЕС", "НЕУ", "МЕИ", "ИТФ"], // 1
  ["НОК", "ДРЕ", "МОН", "НУС", "НАБ", "СТО"], // 2
  ["ХЕЙ", "ЗАК", "БАК", "ТЧО", "БАР", "ВАС"], // 3
  ["МАЛ", "ФОР", "ФУМ", "КАВ", "КХО", "ГУС"], // 4
  ["РОГ", "ША",  "ОТФ", "САМ", "БАС", "АГО"], // 5
  ["МОР", "ЛАК", "БИА", "МАР", "ОСК", "ИАС"], // 6
  ["БОГ", "СКИ", "ТАР", "ХАК", "ОВЕ", "РОС"], // 7
  ["КАМ", "КАС", "РИС", "ВАК", "ВОИ", "ГАН"], // 8
  ["НОЙ", "ДОМ", "ИЕН", "ЭОС", "ОСЕ", "КРО"], // 9
  ["АЭЛ", "ДАЙ", "ЛАМ", "ТАМ", "СОР", "ИАН"]  // 10
];

/** Все 60 слогов плоским списком для выбора третьего слога «по велению сердца». */
export const DEMON_SYLLABLES = DEMON_NAME_TABLE.flat();

/** Демоны Гоэтии и их дары (стр. 141–142). */
export const GOETIA_DEMONS = {
  horned: {
    key: "horned",
    name: "Рогатый",
    greaterName: "Великий Рогатый",
    wants: "Жестокие садисты — жаждут чужой боли и страданий.",
    offering: "Свежесрезанная плоть каждого участника ритуала (чем больше — тем выше шанс призвать Великого).",
    unbound: "Овладевает вашим телом, чтобы выследить и убить указанную цель; убивает всех на пути.",
    bound: "Пойман внутри вашего тела: повышает Реакцию и Ловкость до 12 и даёт способность «Кипящая кровь», пока связан.",
    greaterUnbound: "Овладевает вашим телом со сверхчеловеческой силой, убивая цель и всех на пути.",
    greaterBound: "Пойман внутри вашего тела: повышает Реакцию и Ловкость до 14 и даёт способность «Кипящая кровь», пока связан.",
    boundFloor: 12,
    greaterBoundFloor: 14
  },
  casglydd: {
    key: "casglydd",
    name: "Касглидд",
    greaterName: "Великий Касглидд",
    wants: "Одержимые собиратели редких вещей и запретных тайн.",
    offering: "Рекомендательное письмо с обещанием выгодного обмена (для Великого — пообещайте слишком много).",
    unbound: "Обменяет любое собранное знание на редкий предмет по своему выбору.",
    bound: "Говорите с ним сквозь тени: найдёт ответ на любой вопрос, который когда-либо знал смертный, за 1 неделю.",
    greaterUnbound: "Обменяет знание из этого или иных миров (вплоть до чужих заклинаний) на редкий предмет.",
    greaterBound: "Ответит на вопрос из этого или иных миров за 1 неделю; позволяет учить магию, недоступную вашей профессии.",
    boundFloor: 0,
    greaterBoundFloor: 0
  },
  mariLwyd: {
    key: "mariLwyd",
    name: "Мари Львид",
    greaterName: "Великая Мари Львид",
    wants: "Жадные существа, обожающие внимание, пиры и богатые дары.",
    offering: "Свежая еда и эль в круге (для Великой — роскошный пир на 100 крон).",
    unbound: "Предложит любой набор предметов стоимостью до 3 000 крон, но позже вернётся за равноценной платой.",
    bound: "По приказу достанет предмет стоимостью до 3 000 крон за 1 неделю и не может требовать платы, пока связана.",
    greaterUnbound: "Предложит любой набор предметов до 30 000 крон, но позже потребует соразмерную цену.",
    greaterBound: "Достанет предмет до 30 000 крон за 1 неделю без права требовать возмещения, пока связана.",
    boundFloor: 0,
    greaterBoundFloor: 0
  }
};

/** 4 Ритуала Гоэтии («Том Хаоса», стр. 142–144). */
export const GOETIA_RITUALS = {
  uncontrolled: {
    key: "uncontrolled", name: "Неконтролируемый призыв", level: "Новичок",
    prep: "10 раундов", dc: 10, greaterDc: 10, sta: 0, duration: "Мгновенно",
    components: "Мелок ×1",
    effect: "Призывает случайного демона (включая Великого) без защиты и контроля; демон может немедленно напасть или нарушить сделку."
  },
  controlled: {
    key: "controlled", name: "Контролируемый призыв", level: "Подмастерье",
    prep: "15 раундов", dc: 16, greaterDc: 16, sta: 0, duration: "Мгновенно",
    components: "Свечи ×5, эссенция призрака ×2, дымная пыль ×3, масло ×2 + подношение демону",
    effect: "Позволяет выбрать вид демона (обычного или Великого), а при знании Истинного имени — призвать конкретного демона."
  },
  naming: {
    key: "naming", name: "Ритуал Именования", level: "Подмастерье",
    prep: "20 раундов", dc: 18, greaterDc: 24, sta: 0, duration: "Мгновенно",
    components: "Уголь ×10, ореховая древесина ×20, кости животных ×10, дымная пыль ×3, собственная кровь",
    effect: "Позволяет узнать Истинное имя конкретного демона. При провале имя выжигается на коже заклинателя — Метка Люцифуга: демон всегда знает, где вы, и может явиться на своих условиях."
  },
  binding: {
    key: "binding", name: "Ритуал Связывания", level: "Мастер",
    prep: "30 раундов", dc: 20, greaterDc: 27, sta: 0, duration: "24 часа (связь бессрочна, пока не разорвана)",
    components: "Свечи ×5, эссенция призрака ×2, дымная пыль ×3, масло ×1, уголь ×10, серебро ×6, кувшин крови, Истинный посох связывания",
    effect: "Запирает названного демона в серебряной клетке для словесного боя и связывания. Раз в 2 недели ведущий тайно бросает Сопротивление магии демона против итога этого ритуала."
  }
};

/* -------------------------------------------------------------------------- */
/*  Чистые функции чтения состояния «Тома Хаоса» (безопасны для data-моделей) */
/* -------------------------------------------------------------------------- */

const NECRO_NAMES = new Set([
  "восстановление трупа", "буря душ", "сеанс", "оживление трупа",
  "воскрешение", "похищение души", "пробуждение мозга", "прикосновение смерти"
]);

/** Активный эффект Лей-линии на акторе. */
export function activeLeyLine(actor) {
  const eff = actor?.effects?.find(e => e.active && e.flags?.[SYS]?.leyLine);
  if (!eff) return null;
  const element = eff.flags[SYS].leyLine.element;
  const cfg = LEY_LINES[element];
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

const GIFT_BY_NORM_NAME = new Map(Object.values(MAGICAL_GIFTS).map(g => [normName(g.name), g]));

/** Найти Магический дар по названию (для предметов компендиума kind === "gift"). */
export function giftByName(name) {
  const n = normName(name);
  return n ? (GIFT_BY_NORM_NAME.get(n) ?? null) : null;
}

/** Активный Магический дар персонажа (из флага или вложенного предмета типа spell/gift). */
export function activeMagicalGift(actor) {
  if (!actor) return null;
  const key = actor.getFlag?.(SYS, "magicalGift");
  if (key && MAGICAL_GIFTS[key]) return MAGICAL_GIFTS[key];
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
      const cfg = GOETIA_DEMONS[p.demon] ?? GOETIA_DEMONS.horned;
      const demonName = p.greater ? cfg.greaterName : cfg.name;
      const giftText = p.bound
        ? (p.greater ? cfg.greaterBound : cfg.bound)
        : (p.greater ? cfg.greaterUnbound : cfg.unbound);
      return { id: e.id, effect: e, ...p, demonName, giftText, cfg };
    });
}

/** Нижний предел Реа и Лвк от Связанного Рогатого демона (12 для обычного, 14 для Великого, стр. 141). */
export function boundHornedFloor(actor) {
  let floor = 0;
  for (const p of activeGoetiaPacts(actor)) {
    if (p.demon === "horned" && p.bound) {
      floor = Math.max(floor, p.greater ? GOETIA_DEMONS.horned.greaterBoundFloor : GOETIA_DEMONS.horned.boundFloor);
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
