// Расследование — необязательное правило «Журнала ведьмака» (A Witcher's Journal, стр. 145–151).
// Тайна: цель, Сложность (работает как ПЗ), улики со Запутанностью (как броня) и помехи. Улика — проверка навыка
// своего типа против СЛ ведущего: успех — урон улики минус Запутанность снимается со Сложности (не меньше 1),
// провал — урон по Фокусу персонажа. Фокус = (Воля + Инт) / 2 × 3; при Фокусе 0 проверять улики нельзя.

/** Сложность тайны (стр. 147). */
export const MYSTERY_DIFFICULTY = {
  easy:       { label: "Лёгкая",            complexity: 25,  hint: "Часть одного приключения" },
  average:    { label: "Средняя",           complexity: 50,  hint: "Основа одного приключения" },
  challenging:{ label: "Непростая",         complexity: 100, hint: "Тянется через несколько приключений" },
  difficult:  { label: "Трудная",           complexity: 150, hint: "Важная линия кампании или героя" },
  impossible: { label: "Почти невозможная", complexity: 200, hint: "Главная линия кампании или героя" }
};

/** Запутанность улики (стр. 147): вычитается из урона улики, как броня. */
export const OBFUSCATION = {
  0: "На виду (0)",
  2: "Слегка скрыта (2)",
  4: "Хорошо скрыта (4)",
  6: "Глубоко скрыта (6)"
};

/**
 * Виды улик (стр. 149): навыки проверки, урон Сложности (формула + параметр), урон Фокусу при провале,
 * что бывает при критическом провале; time — +1 к проверке и урону за каждый лишний отрезок времени (до +3).
 * Навык "defining" — определяющий навык профессии («Магические познания» мага).
 */
export const CLUE_TYPES = {
  deciphering:   { label: "Расшифровка",          skills: ["education", "forgery"],            damage: "1d6", stat: "int", focus: "1d6",  time: true,
    example: "Шифровка или письмо на чужом языке" },
  analysis:      { label: "Анализ улики",         skills: ["crafting", "alchemy"],             damage: "1d6", stat: "cra", focus: "1d6",  time: false,
    example: "Понять, что за яд, по пробе", fumble: "Улика испорчена: дальнейшие проверки по ней −5." },
  body:          { label: "Осмотр тела",          skills: ["firstAid"],                        damage: "1d10", stat: "cra", focus: "1d6", time: true,
    example: "Понять по ране, чем убили", fumble: "Тело испорчено: дальнейшие проверки по нему −5." },
  money:         { label: "По следу денег",       skills: ["business"],                        damage: "1d6", stat: "int", focus: "1d6",  time: true,
    example: "Проверить счётные книги лавки" },
  gossip:        { label: "Слухи",                skills: ["etiquette", "streetwise"],         damage: "1d6", stat: "emp", focus: "1d6",  time: true,
    example: "Расспросить знакомых в верхах и низах", fumble: "Кого-то из собеседников задели." },
  interrogation: { label: "Допрос",               skills: ["perception", "persuasion", "intimidation", "charisma", "deceit", "seduction"],
    damage: "1d10", stat: "emp", focus: "1d10", time: false,
    example: "Расспросить подозреваемого или свидетеля (можно словесной дуэлью)",
    fumble: "Все социальные проверки с этим НИП — −5 на неделю." },
  scene:         { label: "Осмотр места",         skills: ["awareness"],                       damage: "1d6", stat: "int", focus: "1d6",  time: true,
    example: "Обыскать место убийства", fumble: "Место затоптано: проверки по найденному там (следы, улики) −3." },
  mystical:      { label: "Мистический осмотр",   skills: ["defining"],                        damage: "1d10", stat: "int", focus: "1d10", time: false,
    example: "Следы ауры, отголоски заклинаний (Магические познания)",
    fumble: "Бросок по таблице магического провала." },
  research:      { label: "Изыскания",            skills: ["education", "monsterLore"],        damage: "1d10", stat: "int", focus: "1d10", time: true,
    example: "Старые трактаты о чудовищах" },
  shadowing:     { label: "Слежка",               skills: ["stealth"],                         damage: "1d6", stat: "int", focus: "1d6",  time: false,
    example: "Проследить за подозреваемым, засада", fumble: "Возможна стычка с тем, за кем следят." },
  tracking:      { label: "Выслеживание",         skills: ["wilderness", "monsterLore"],       damage: "1d6", stat: "int", focus: "1d6",  time: false,
    example: "Пройти по следам чудовища с места преступления",
    fumble: "Выслеживание затянулось: у всех участников на одну проверку улики меньше сегодня." }
};

/** Виды помех (стр. 150) — подсказки ведущему. */
export const OBSTACLE_TYPES = {
  authority:   "Власти: чиновник не хочет, чтобы расследование продолжалось",
  conspiracy:  "Заговор: кто-то заметает следы",
  distraction: "Отвлечение: другое событие мешает сосредоточиться",
  gossip:      "Сплетни: о героях судачат, с ними не хотят иметь дела",
  exhaustion:  "Усталость: дух бодр, а тело — нет",
  missing:     "Улика недоступна: свидетеля не будет до завтра, ищут не там",
  time:        "Прошло время: следы стёрлись, память подводит",
  environment: "Дурное место: преступление в зоне боёв",
  unfamiliar:  "Незнакомое: с таким герои ещё не сталкивались",
  weather:     "Погода: ливень смыл следы"
};

/** Помехи за день по сложности тайны (стр. 150): подсказка ведущему. */
export const OBSTACLES_PER_DAY = {
  easy: "1 помеха СЛ 14", average: "1 помеха СЛ 14",
  challenging: "2 помехи СЛ 14 или 1 СЛ 18", difficult: "2 помехи СЛ 14 или 1 СЛ 18",
  impossible: "3 помехи СЛ 14, 2 СЛ 18 или 1 СЛ 20"
};

/** Подсказка Дедукцией, когда герои застряли (стр. 148): СЛ 15, в любом случае −1d6 Фокуса. */
export const DEDUCTION_HINT = { dc: 15, focus: "1d6" };

/**
 * Заготовки дел (PLAN 4.357): типовые улики, чтобы ведущий не набирал их с нуля. Названия и СЛ — отправная точка,
 * ведущий правит их под своё дело. Сложность — средняя; описание улики видят игроки, «что открывает» — после разгадки.
 */
export const MYSTERY_PRESETS = {
  murder: {
    label: "Убийство", goal: "Кто убил и зачем?", difficulty: "average",
    clues: [
      { name: "Тело жертвы", type: "body", dc: 14, obf: 0, description: "Раны, следы борьбы, время смерти." },
      { name: "Место преступления", type: "scene", dc: 14, obf: 2, description: "Что сдвинуто, что пропало, чьи следы." },
      { name: "Орудие убийства", type: "analysis", dc: 16, obf: 2, description: "Найденный клинок, склянка или верёвка." },
      { name: "Свидетель", type: "interrogation", dc: 15, obf: 4, description: "Кто-то видел гостя той ночью." },
      { name: "Долги и наследство", type: "money", dc: 16, obf: 4, description: "Кому выгодна смерть." }
    ]
  },
  missing: {
    label: "Пропажа человека", goal: "Куда пропал человек?", difficulty: "average",
    clues: [
      { name: "Последнее место, где его видели", type: "scene", dc: 14, obf: 2, description: "Комната, лавка или дорога." },
      { name: "Слухи в округе", type: "gossip", dc: 14, obf: 2, description: "Что говорят соседи и завсегдатаи корчмы." },
      { name: "Родные и друзья", type: "interrogation", dc: 15, obf: 2, description: "Ссоры, тайны, странные знакомства." },
      { name: "След за городом", type: "tracking", dc: 16, obf: 4, description: "Отпечатки на раскисшей дороге." }
    ]
  },
  monster: {
    label: "Чудовище", goal: "Что за тварь нападает и как её одолеть?", difficulty: "average",
    clues: [
      { name: "Останки жертвы", type: "body", dc: 14, obf: 0, description: "Следы когтей, зубов или яда." },
      { name: "Логово или место нападения", type: "scene", dc: 15, obf: 2, description: "Шерсть, слизь, следы на земле." },
      { name: "Рассказы выживших", type: "interrogation", dc: 14, obf: 2, description: "Кто видел тварь и остался жив." },
      { name: "Старые трактаты", type: "research", dc: 16, obf: 4, description: "Бестиарии и хроники о похожих напастях." },
      { name: "След твари", type: "tracking", dc: 16, obf: 2, description: "Куда она уходит после охоты." }
    ]
  },
  theft: {
    label: "Кража", goal: "Кто украл и где добыча?", difficulty: "easy",
    clues: [
      { name: "Взломанный замок", type: "scene", dc: 14, obf: 2, description: "Как вошли и чем открывали." },
      { name: "Скупщики краденого", type: "money", dc: 15, obf: 2, description: "Кто вдруг разбогател, где всплыла вещь." },
      { name: "Шёпот в трущобах", type: "gossip", dc: 14, obf: 4, description: "Чьё имя называют вполголоса." }
    ]
  },
  conspiracy: {
    label: "Заговор", goal: "Кто стоит за заговором?", difficulty: "challenging",
    clues: [
      { name: "Перехваченное письмо", type: "deciphering", dc: 16, obf: 4, description: "Шифр или чужой язык." },
      { name: "Тайные счета", type: "money", dc: 18, obf: 4, description: "Куда уходят деньги." },
      { name: "Слежка за связным", type: "shadowing", dc: 16, obf: 2, description: "С кем он встречается по ночам." },
      { name: "Пойманный подручный", type: "interrogation", dc: 18, obf: 6, description: "Боится больше хозяев, чем вас." },
      { name: "Магический след", type: "mystical", dc: 18, obf: 4, description: "Отголоски чар на печати или двери." }
    ]
  }
};
