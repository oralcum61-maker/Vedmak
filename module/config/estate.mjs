// Справочники модуля #4 «Система недвижимости и владений» (Глава IV: 16 типов владений I–VI,
// 18 пристроек, 11 укреплений, 6 ловушек, 5 ролей персонала, 7 регионов, 5 уровней Известности,
// Цикл урожая, Таблица событий 1d10 + РБ и Таблица угроз усадьбы 1d6).
// Нулевой слой — без импортов из campaign/apps.

export const ESTATE_TIERS = {
  shack:      { key: "shack",      label: "Лачуга",                     rank: 1, slots: 1,  cost: 120,     costText: "120 кр.",             upkeep: 10,    rural: false },
  plot:       { key: "plot",       label: "Земельный надел / Хутор",    rank: 1, slots: 2,  cost: 1000,    costText: "1 000 кр.",           upkeep: 50,    rural: true  },
  cottage:    { key: "cottage",    label: "Простой дом",                rank: 1, slots: 2,  cost: 1100,    costText: "1 000–1 200 кр.",     upkeep: 50,    rural: false },
  tradesman:  { key: "tradesman",  label: "Дом ремесленника",           rank: 2, slots: 3,  cost: 2400,    costText: "2 400 кр.",           upkeep: 100,   rural: false },
  spacious:   { key: "spacious",   label: "Просторный дом",             rank: 2, slots: 4,  cost: 5000,    costText: "5 000 кр.",           upkeep: 200,   rural: false },
  merchant:   { key: "merchant",   label: "Купеческий дом",             rank: 2, slots: 4,  cost: 7200,    costText: "7 200 кр.",           upkeep: 300,   rural: false },
  courtyard:  { key: "courtyard",  label: "Дом с внутренним двором",    rank: 3, slots: 5,  cost: 21600,   costText: "21 600 кр.",          upkeep: 500,   rural: false },
  guildhall:  { key: "guildhall",  label: "Дом гильдии",                rank: 3, slots: 6,  cost: 32600,   costText: "32 600 кр.",          upkeep: 750,   rural: false },
  stoneTower: { key: "stoneTower", label: "Каменная башня",             rank: 3, slots: 6,  cost: 49000,   costText: "48 000–50 000 кр.",   upkeep: 800,   rural: false },
  abbey:      { key: "abbey",      label: "Аббатство / Храм",           rank: 4, slots: 8,  cost: 60000,   costText: "50 000–75 000 кр.",   upkeep: 1000,  rural: false },
  keep:       { key: "keep",       label: "Твердыня / Донжон",          rank: 4, slots: 10, cost: 125000,  costText: "100 000–150 000 кр.", upkeep: 2000,  rural: false },
  mansion:    { key: "mansion",    label: "Особняк",                    rank: 4, slots: 10, cost: 100000,  costText: "100 000–150 000 кр.", upkeep: 2000,  rural: false },
  cathedral:  { key: "cathedral",  label: "Собор",                      rank: 5, slots: 15, cost: 500000,  costText: "500 000 кр.",         upkeep: 5000,  rural: false },
  castle:     { key: "castle",     label: "Замок",                      rank: 5, slots: 20, cost: 500000,  costText: "500 000 кр.",         upkeep: 10000, rural: false },
  hugeCastle: { key: "hugeCastle", label: "Огромный замок",             rank: 6, slots: 30, cost: 1000000, costText: "1 000 000 кр.",       upkeep: 25000, rural: false },
  palace:     { key: "palace",     label: "Императорский дворец",       rank: 6, slots: 50, cost: 2500000, costText: "2 500 000 кр.",       upkeep: 50000, rural: false }
};

export const ROMAN_RANK = ["", "I", "II", "III", "IV", "V", "VI"];

export const ESTATE_ADDITIONS = {
  // 7 базовых пристроек
  alchemyLab:          { key: "alchemyLab",          group: "base",       label: "Алхимическая лаборатория",    minRank: 2, cost: 1000, buildDays: 30, slots: 1, bonus: "+2 к Алхимии; хранение до 50 алхимических компонентов." },
  armory:              { key: "armory",              group: "base",       label: "Оружейная и трофейная",       minRank: 1, cost: 1000, buildDays: 30, slots: 1, bonus: "Отсек на 10 единиц оружия/брони в идеальном состоянии; +2 к Этикету/Харизме." },
  library:             { key: "library",             group: "base",       label: "Библиотека / Кабинет",        minRank: 2, cost: 1000, buildDays: 30, slots: 1, bonus: "+2 к Образованию и исследованиям по выбранной теме (Чудовища / История / Магия)." },
  hiddenCache:         { key: "hiddenCache",         group: "base",       label: "Скрытый тайник",              minRank: 1, cost: 1000, buildDays: 30, slots: 1, bonus: "Отсек до 20 кг (Внимание СЛ 18); отменяет штраф +3 при аудите контрабанды (#2)!" },
  stables:             { key: "stables",             group: "base",       label: "Конюшня / Псарня",            minRank: 2, cost: 1000, buildDays: 30, slots: 1, bonus: "До 3 коней или 5 псов; ×2 восстановление Вын скакунов; включает 1 конюха." },
  witcherGarden:       { key: "witcherGarden",       group: "base",       label: "Ведьмачий сад / Место медитации", minRank: 2, cost: 1000, buildDays: 30, slots: 1, bonus: "+2 ПЗ/Вын при медитации на привале; +2 к Энергии магам во владении." },
  servantsQuarters:    { key: "servantsQuarters",    group: "base",       label: "Покои для прислуги",          minRank: 1, cost: 500,  buildDays: 30, slots: 1, bonus: "Размещает 1 управляющего и до 5 работников или стражников." },
  // 2 усадебные пристройки
  alchemistGreenhouse: { key: "alchemistGreenhouse", group: "rural",      label: "Оранжерея алхимика",          minRank: 2, cost: 2000, buildDays: 30, slots: 1, ruralOnly: true, bonus: "Позволяет выращивать и Продовольствие, и Реагенты (+1d4 высших субстанций); защита от заморозков." },
  livestockApiary:     { key: "livestockApiary",     group: "rural",      label: "Загоны и пасеки",             minRank: 1, cost: 800,  buildDays: 30, slots: 1, ruralOnly: true, bonus: "Ежемесячно даёт 1d4 ед. Воска, Мёда, Перьев или Кожи." },
  // 9 профессиональных пристроек
  bardStage:           { key: "bardStage",           group: "profession", label: "Сцена и салон (Бард)",        minRank: 2, cost: 1500, buildDays: 30, slots: 1, bonus: "+2 к Выступлению и Искусству; +2 к Эмп в словесной дуэли во владении." },
  smugglersDen:        { key: "smugglersDen",        group: "profession", label: "Притон контрабандистов (Преступник)", minRank: 2, cost: 1500, buildDays: 30, slots: 1, bonus: "+3 к Подделке, тайный тоннель 100 м (СЛ 20), +2 Знание улиц; открывает «Чистую сделку» (0 Дурной славы в #2)!" },
  infirmary:           { key: "infirmary",           group: "profession", label: "Хирургическая (Медик)",       minRank: 2, cost: 1500, buildDays: 30, slots: 1, bonus: "+2 к Целительным рукам (#1) и Лёгким клинкам; −2 СЛ стабилизации критов; +3 ПЗ/день при отдыхе!" },
  scryingSanctum:      { key: "scryingSanctum",      group: "profession", label: "Святилище прорицания (Маг)",  minRank: 2, cost: 1500, buildDays: 30, slots: 1, bonus: "+2 к Ритуалам и Порчам; ×2 дальность магического наблюдения; +2 Энергии при обороне (#5)." },
  reliquary:           { key: "reliquary",           group: "profession", label: "Реликварий / Молельня (Жрец)", minRank: 2, cost: 1500, buildDays: 30, slots: 1, bonus: "+2 к Смелости и Обучению; ритуал благословения даёт +2 к Сопротивлению убеждению на 24 ч." },
  mutagenLab:          { key: "mutagenLab",          group: "profession", label: "Лаборатория мутагенов (Ведьмак)", minRank: 2, cost: 1500, buildDays: 30, slots: 1, bonus: "+2 к Алхимии отваров и мутагенов; −10% риск мутагенного отравления." },
  tradingFloor:        { key: "tradingFloor",        group: "profession", label: "Торговая палата (Торговец)",  minRank: 2, cost: 1500, buildDays: 30, slots: 1, bonus: "+2 к Торговле и Убеждению; безналоговое хранение товаров до 5 000 крон." },
  duelingPit:          { key: "duelingPit",          group: "profession", label: "Тренировочная арена (Воин)",  minRank: 2, cost: 1500, buildDays: 30, slots: 1, bonus: "2 ч тренировок → +1 к Инициативе на 24 ч; +2 к Точности при обучении спаррингу." },
  blastFurnace:        { key: "blastFurnace",        group: "profession", label: "Доменная кузня (Ремесленник)", minRank: 2, cost: 1500, buildDays: 30, slots: 1, bonus: "+3 к Кузнечному делу; ×2 скорость ковки метеоритной и тёмной стали." }
};

export const ESTATE_FORTIFICATIONS = {
  reinforcedDoors:   { key: "reinforcedDoors",   label: "Укреплённые двери",      cost: 500,   buildDays: 7,  sr: 0, sp: 10, hp: 45, bonus: "СЛ 20 взлом; +25 ПЗ к дверям (итого 45 ПЗ)." },
  ironGrates:        { key: "ironGrates",        label: "Железные решётки окон",  cost: 300,   buildDays: 3,  sr: 0, sp: 10, hp: 20, bonus: "ПБ 10 / ПЗ 20 на окнах и проёмах." },
  mahakamIrrigation: { key: "mahakamIrrigation", label: "Махакамское орошение",   cost: 500,   buildDays: 7,  sr: 0, sp: 0,  hp: 0,  bonus: "+2 к проверке сбора урожая; иммунитет к засухе/неурожаю." },
  murderHoles:       { key: "murderHoles",       label: "Машикули и бойницы",     cost: 800,   buildDays: 14, sr: 0, sp: 0,  hp: 0,  bonus: "Полное укрытие защитников при стрельбе и сбросе смолы в осаде." },
  palisade:          { key: "palisade",          label: "Деревянный частокол",    cost: 1500,  buildDays: 14, sr: 1, sp: 30, hp: 60, bonus: "30 ПБ, +1 РБ защиты периметра." },
  stoneWall:         { key: "stoneWall",         label: "Каменная стена",         cost: 2500,  buildDays: 30, sr: 2, sp: 30, hp: 120, bonus: "30 ПБ, Атлетика СЛ 18 для подъёма без лестниц, +2 РБ." },
  watchtowers:       { key: "watchtowers",       label: "Сторожевые башни",       cost: 1500,  buildDays: 30, sr: 0, sp: 20, hp: 80, bonus: "+2 к попаданию стрелков сверху; гарнизон нельзя застать врасплох." },
  escapeTunnel:      { key: "escapeTunnel",      label: "Тайный ход бегства",     cost: 2000,  buildDays: 30, sr: 0, sp: 0,  hp: 0,  bonus: "Подземный тоннель 500 м за пределы периметра." },
  portcullis:        { key: "portcullis",        label: "Подъёмная решётка (герса)", cost: 3000, buildDays: 30, sr: 2, sp: 25, hp: 80, requires: "stoneWall", bonus: "Требует Каменную стену; Сила СЛ 25 чтобы поднять; +2 РБ." },
  elderWards:        { key: "elderWards",        label: "Древние обереги (антителепорт)", cost: 5000, buildDays: 30, sr: 0, sp: 0, hp: 0, bonus: "5 000 кр. + 1 драконья чешуя; блокирует телепортацию и порталы." },
  moat:              { key: "moat",              label: "Ров с водой",            cost: 50000, buildDays: 90, sr: 0, sp: 0,  hp: 0,  bonus: "15×30 футов; задерживает неводных атакующих на 2 осадных раунда!" }
};

export const ESTATE_TRAPS = {
  alarmWire:      { key: "alarmWire",      label: "Сигнальная проволока",       cost: 200,  dc: 18, damage: "",    bonus: "Внимание СЛ 18; поднимает тревогу по всему владению." },
  pitTrap:        { key: "pitTrap",        label: "Ловчая яма",                 cost: 1000, dc: 20, damage: "2d6", bonus: "Внимание СЛ 20; 2d6 урона падением, задерживает штурм." },
  springSpikes:   { key: "springSpikes",   label: "Пружинные шипы",             cost: 600,  dc: 18, damage: "3d6", bonus: "Взлом СЛ 18; 3d6 колющего урона атакующим." },
  antimagicGlyph: { key: "antimagicGlyph", label: "Антимагический глиф",        cost: 2000, dc: 18, damage: "",    bonus: "2 000 кр. + 1 Насыщенная пыль; +5 к СЛ вражеских заклинаний снаружи." },
  illusionVeil:   { key: "illusionVeil",   label: "Завеса иллюзий",             cost: 3500, dc: 20, damage: "",    bonus: "3 500 кр. + 2 Пятые эссенции; Маг. познания СЛ 20 скрывает владение." },
  elderWardsTrap: { key: "elderWardsTrap", label: "Оберег Древних (ловушка)",   cost: 5000, dc: 22, damage: "",    bonus: "5 000 кр. + 1 драконья чешуя; перехват и сброс телепортации." }
};

export const ESTATE_STAFF = {
  fieldhand: { key: "fieldhand", label: "Батрак / Работник",    wage: 20,  bonus: "+1 к проверке сбора урожая Управляющего (до +5)." },
  servant:   { key: "servant",   label: "Слуга / Повар",        wage: 40,  bonus: "Поддерживает порядок, готовит пиры и приёмы." },
  guard:     { key: "guard",     label: "Гарнизонный стражник", wage: 100, bonus: "Статы Разбойника; формирует защитные отряды в осаде (#5)." },
  steward:   { key: "steward",   label: "Управляющий",          wage: 100, bonus: "Ведёт усадьбу в отсутствие отряда (база Выживания 14 + батраки)." },
  scholar:   { key: "scholar",   label: "Учёный / Лекарь",      wage: 150, bonus: "Ведёт исследования в Библиотеке и помогает в Хирургической." }
};

export const ESTATE_REGIONS = {
  none:         { key: "none",         label: "Без региональных черт",   srBonus: 0, restBonus: 0, note: "Стандартные правила." },
  novigrad:     { key: "novigrad",     label: "Новиград / Горс Велен",   srBonus: 0, restBonus: 0, note: "Лёгкий сбыт товаров (+10% доход торговли), но высокие налоги и внимание Церкви." },
  skellige:     { key: "skellige",     label: "Скеллиге",                srBonus: 0, restBonus: 0, note: "Морские набеги; бесплатный драккар/пристань, +1 к Смелости защитников." },
  toussaint:    { key: "toussaint",    label: "Туссент",                 srBonus: 0, restBonus: 2, note: "Солнечный климат и вина: +2 ПЗ/Вын на отдыхе во владении, богатые урожаи." },
  kaedwen:      { key: "kaedwen",      label: "Каэдвен / Повисс",        srBonus: 0, restBonus: 0, note: "Суровые зимы (+50% расходы отопления зимой), богатая охота и руда." },
  dolBlathanna: { key: "dolBlathanna", label: "Доль Блатанна",           srBonus: 0, restBonus: 0, note: "Плодородные долины (+2 к урожаю трав), бдительные эльфийские дозоры." },
  nilfgaard:    { key: "nilfgaard",    label: "Нильфгаард",              srBonus: 1, restBonus: 0, note: "Имперские патрули и порядок: +1 к Рейтингу безопасности (РБ), строгий надзор." },
  cintra:       { key: "cintra",       label: "Цинтра / Содден",         srBonus: 0, restBonus: 0, note: "Пограничье войны: дешёвые руины (много возможностей восстановления), частые угрозы." }
};

export const ESTATE_RENOWN_LEVELS = [
  { level: 0, min: 0,  max: 4,   label: "Безвестное",   perk: "О владении знают только ближайшие соседи." },
  { level: 1, min: 5,  max: 14,  label: "Примечательное", perk: "Местные жители уважают хозяев; легче нанимать персонал." },
  { level: 2, min: 15, max: 29,  label: "Знаменитое",   perk: "К владению заходят странствующие купцы с Уникальными/Редкими товарами." },
  { level: 3, min: 30, max: 49,  label: "Влиятельное",  perk: "Местная знать ищет союза; приглашения на дворы и приёмы." },
  { level: 4, min: 50, max: 999, label: "Легендарное",  perk: "+2 ко всем навыкам на основе Харизмы/Эмпатии во всей провинции!" }
];

export const ESTATE_COMPARTMENTS = {
  general: { key: "general", label: "Общий склад и комнаты", icon: "fa-solid fa-house" },
  cache:   { key: "cache",   label: "Скрытый тайник (20 кг, СЛ 18)", icon: "fa-solid fa-user-secret" },
  safe:    { key: "safe",    label: "Краснолюдский сейф (ПБ 15/ПЗ 40)", icon: "fa-solid fa-vault" },
  armory:  { key: "armory",  label: "Оружейная (до 10 предм.)", icon: "fa-solid fa-swords" }
};

export const ESTATE_HARVEST_TIERS = [
  { dc: 22, label: "Исключительный урожай (СЛ 22+)", formula: "5d6", rare: "2d4", text: "5d6 стандартных единиц + 2d4 редких реагентов/припасов!" },
  { dc: 18, label: "Богатый урожай (СЛ 18+)",        formula: "3d6", rare: "1d4", text: "3d6 стандартных единиц + 1d4 редких реагентов/припасов." },
  { dc: 14, label: "Добротный урожай (СЛ 14+)",      formula: "2d6", rare: "",    text: "2d6 стандартных единиц урожая." },
  { dc: 10, label: "Скромный урожай (СЛ 10+)",       formula: "1d6", rare: "",    text: "1d6 стандартных единиц урожая." },
  { dc: 0,  label: "Неурожай (< 10)",                formula: "",    rare: "",    text: "Урожай погиб от непогоды или вредителей (если нет Махакамского орошения)." }
];

/** Таблица событий владения (1d10 + РБ). */
export const ESTATE_EVENTS = [
  { max: 1,  tone: "bad",  title: "Налёт / Осада!", ruralThreat: true, text: "Враждебная банда, чудовища или каратели вышли на владение! Рекомендуется запустить «Осаду владения» (#5)." },
  { max: 2,  tone: "bad",  title: "Взлом и кража",  ruralThreat: true, text: "Воры проникли на территорию (проверьте СЛ тайников/сейфа). При сельской усадьбе — бросьте Угрозу усадьбы!" },
  { max: 3,  tone: "warn", title: "Незваный гость / Угроза", ruralThreat: true, text: "Сборщик налогов, шпион, бродячий хищник или пожар в хозяйстве." },
  { max: 5,  tone: "neu",  title: "Спокойный месяц", ruralThreat: false, text: "Жизнь течёт своим чередом, стены держат, припасы в порядке." },
  { max: 7,  tone: "good", title: "Полезные слухи и торговцы", ruralThreat: false, text: "Проезжие купцы предлагают редкий товар со скидкой 10% или свежие вести о контрактах." },
  { max: 9,  tone: "good", title: "Удача хозяйства", ruralThreat: false, text: "Прибыльный месяц: дополнительный доход +1d6×20 крон или +1 к Известности владения!" },
  { max: 99, tone: "gold", title: "Знатный покровитель", ruralThreat: false, text: "Влиятельный гость впечатлён вашим домом: +2 ОИ и щедрый дар в казну (+200 крон)!" }
];

/** Таблица угроз сельской усадьбы (1d6 при 1–3). */
export const RURAL_THREATS = [
  { roll: 1, title: "Волчья стая / Утопцы", text: "Дикие звери или чудовища разоряют скот и поля — нужна зачистка." },
  { roll: 2, title: "Засуха или ранние заморозки", text: "Угроза урожаю (−3 к следующему сбору, если нет Оранжереи или Махакамского орошения)." },
  { roll: 3, title: "Разбойники-мародёры", text: "Шайка дезертиров требует «дань за защиту» с ваших батраков." },
  { roll: 4, title: "Мор скота / вредители", text: "Зараза грозит загонам и пасекам (Выживание или Алхимия СЛ 15)." },
  { roll: 5, title: "Спор о меже с соседом", text: "Соседний феодал оспаривает границы надела — дипломатия или дуэль." },
  { roll: 6, title: "Пробуждение древнего духа", text: "На участке потревожено забытое капище или старое захоронение (ведьмачье дело)." }
];

export function estateRenownLevel(points) {
  const n = Math.max(0, Math.floor(Number(points) || 0));
  return ESTATE_RENOWN_LEVELS.find(lv => n >= lv.min && n <= lv.max) ?? ESTATE_RENOWN_LEVELS[0];
}
