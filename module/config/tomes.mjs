// Конфигурация ведьмачьих фолиантов, свитков, табличек и полевых дневников (PLAN 4.367 — Heavy Lore в стиле «Ведьмак: НРИ»).
// 4 физических формата × 20 визуальных вариаций/пресетов, адаптивная вставка изображений на обложку и страницы,
// SVG-фурнитура (8 гербов сургучной печати, застёжки) и рунический скрамблер.

export const TOME_FLAG = "tome";
export const TOME_PAGE_FLAG = "tomePage";
export const TOME_ITEM_FLAG = "tomeUuid";
export const TOME_FRAG_FLAG = "tomePageFrag";
export const TOME_SHEET_CLASS = "vedmak.TomeJournalSheet";
export const LORE_VAULT_SETTING = "loreVault";
export const TOME_CUSTOM_PRESETS_SETTING = "tomeCustomPresets";

/** 4 базовых физических формата артефактов. */
export const TOME_FORMATS = {
  tome: {
    key: "tome",
    label: "Древний фолиант / Гримуар",
    shortLabel: "Фолиант",
    icon: "fa-book-open",
    defaultWeight: 1.5,
    itemImg: "icons/sundries/books/book-embossed-bound-brown.webp",
    desc: "Обложка с застёжкой и двустраничный разворот с 3D-перелистыванием"
  },
  scroll: {
    key: "scroll",
    label: "Свиток / Письмо / Указ",
    shortLabel: "Свиток",
    icon: "fa-scroll",
    defaultWeight: 0.2,
    itemImg: "icons/sundries/scrolls/scroll-bound-sealed-red.webp",
    desc: "Сложенный лист, свиток на валиках, указ или объявление с ломающимся сургучом"
  },
  tablet: {
    key: "tablet",
    label: "Каменная / Рунная / Костяная табличка",
    shortLabel: "Табличка",
    icon: "fa-monument",
    defaultWeight: 3.0,
    itemImg: "icons/magic/symbols/runes-carved-stone-yellow.webp",
    desc: "Резная стела, базальтовая плита, обожжённая глина, мрамор или кость Скеллиге"
  },
  diary: {
    key: "diary",
    label: "Полевой дневник / Журнал",
    shortLabel: "Дневник",
    icon: "fa-book-journal-whills",
    defaultWeight: 0.6,
    itemImg: "icons/sundries/books/book-worn-brown.webp",
    desc: "Дорожная книжка, журнал медика или судовой журнал с вырванными страницами"
  }
};

/** Визуальные вариации конструкции внутри каждого из 4 форматов (силуэт, рамка, декор). */
export const TOME_VARIANTS = {
  // Фолианты (6)
  grimoire:     { label: "Классический гримуар (латунные уголки)",        format: "tome",   cls: "var-grimoire" },
  bestiary:     { label: "Бестиарий Каэр Морхена (клёпаное железо)",      format: "tome",   cls: "var-bestiary" },
  royal:        { label: "Хроника Оксенфурта (золотая филигрань)",        format: "tome",   cls: "var-royal" },
  forbidden:    { label: "Запретный Том Хаоса (рунический круг)",         format: "tome",   cls: "var-forbidden" },
  elven:        { label: "Эльфийский фолиант Aen Seidhe (арочная вязь)",  format: "tome",   cls: "var-elven" },
  alchemy:      { label: "Алхимический гербарий (ботаническая рамка)",    format: "tome",   cls: "var-alchemy" },
  // Свитки / письма (5)
  royalLetter:  { label: "Сложенное письмо с сургучом",                   format: "scroll", cls: "var-royal-letter" },
  scrollRoll:   { label: "Древний свиток на резных валиках",              format: "scroll", cls: "var-scroll-roll" },
  decree:       { label: "Имперский указ / Торжественная грамота",        format: "scroll", cls: "var-decree" },
  notice:       { label: "Объявление с доски (на кованом гвозде)",        format: "scroll", cls: "var-notice" },
  missive:      { label: "Тайное послание Ложи (тонкая кайма)",           format: "scroll", cls: "var-missive" },
  // Таблички (5)
  elvenStele:   { label: "Эльфийская арочная стела",                      format: "tablet", cls: "var-elven-stele" },
  mahakamSlab:  { label: "Махакамская рунная плита (восьмигранник)",      format: "tablet", cls: "var-mahakam-slab" },
  ofirClay:     { label: "Обожжённая глиняная табличка Офира",            format: "tablet", cls: "var-ofir-clay" },
  marbleTomb:   { label: "Мраморная эпитафия / Плита гробницы",           format: "tablet", cls: "var-marble-tomb" },
  boneScrimshaw:{ label: "Резная костяная пластина Скеллиге",             format: "tablet", cls: "var-bone-scrimshaw" },
  // Дневники (4)
  witcherField: { label: "Полевой дневник ведьмака (с ремешком)",         format: "diary",  cls: "var-witcher-field" },
  medicsLog:    { label: "Журнал медика / Лечебник",                      format: "diary",  cls: "var-medics-log" },
  shipLog:      { label: "Судовой журнал драккара Скеллиге",              format: "diary",  cls: "var-ship-log" },
  travelerNotes:{ label: "Записки барда / Путевой блокнот",               format: "diary",  cls: "var-traveler-notes" }
};

/** Материалы обложки / плиты. */
export const TOME_MATERIALS = {
  leatherDark:  { label: "Тёмная телячья кожа",            cls: "mat-leather-dark",   forFormats: ["tome", "diary"] },
  leatherOx:    { label: "Бордовая кожа Оксенфурта",       cls: "mat-leather-ox",     forFormats: ["tome", "diary"] },
  leatherRoyal: { label: "Королевская сапфировая кожа",    cls: "mat-leather-royal",  forFormats: ["tome", "diary"] },
  leatherBurn:  { label: "Обожжённая кожа Хаоса",          cls: "mat-leather-burn",   forFormats: ["tome", "diary"] },
  velvetElven:  { label: "Изумрудный бархат Aen Seidhe",   cls: "mat-velvet-elven",   forFormats: ["tome", "diary"] },
  leatherMoss:  { label: "Оливковая кожа лечебника",       cls: "mat-leather-moss",   forFormats: ["tome", "diary"] },
  leatherWorn:  { label: "Потёртая дорожная кожа",         cls: "mat-leather-worn",   forFormats: ["tome", "diary"] },
  leatherSalt:  { label: "Выцветшая морская кожа Скеллиге",cls: "mat-leather-salt",   forFormats: ["tome", "diary"] },
  leatherTerra: { label: "Терракотовая папка (прострочка)",cls: "mat-leather-terra",  forFormats: ["tome", "diary"] },
  woodScratched:{ label: "Потёртое тёмное дерево / кора",  cls: "mat-wood-scratched", forFormats: ["tome", "diary"] },
  parchment:    { label: "Состаренный пергамент",          cls: "mat-parchment",      forFormats: ["scroll"] },
  vellumRoyal:  { label: "Королевский велень",             cls: "mat-vellum-royal",   forFormats: ["scroll"] },
  boardRough:   { label: "Грубая бумага с доски",          cls: "mat-board-rough",    forFormats: ["scroll"] },
  slateDark:    { label: "Тёмный резной сланец",           cls: "mat-slate-dark",     forFormats: ["tablet"] },
  basaltDwarf:  { label: "Махакамский базальт",            cls: "mat-basalt-dwarf",   forFormats: ["tablet"] },
  clayBaked:    { label: "Обожжённая глина Офира",         cls: "mat-clay-baked",     forFormats: ["tablet"] },
  marbleAncient:{ label: "Древний мрамор",                 cls: "mat-marble-ancient", forFormats: ["tablet"] },
  whaleBone:    { label: "Выбеленная кость левиафана",     cls: "mat-whale-bone",     forFormats: ["tablet"] }
};

/** Бумага / поверхность страниц. */
export const TOME_PAPERS = {
  parchment: { label: "Состаренный пергамент", cls: "pap-parchment" },
  vellum:    { label: "Светлый велень",        cls: "pap-vellum" },
  charred:   { label: "Опалённый пергамент",   cls: "pap-charred" },
  ledger:    { label: "Линованный дневник",    cls: "pap-ledger" },
  gridNotes: { label: "Клетчатый лечебник",    cls: "pap-grid" },
  saltPaper: { label: "Сырая судовая бумага",  cls: "pap-salt" },
  slate:     { label: "Резной сланец",         cls: "pap-slate" },
  basalt:    { label: "Тёмный базальт",        cls: "pap-basalt" },
  clay:      { label: "Обожжённая глина",      cls: "pap-clay" },
  marble:    { label: "Древний мрамор",        cls: "pap-marble" },
  bone:      { label: "Резная кость",          cls: "pap-bone" }
};

/** Стили вписывания картинки на обложку. */
export const TOME_COVER_IMG_STYLES = {
  medallion: { label: "Круглый медальон в рамке" },
  portrait:  { label: "Прямоугольная гравюра в рамке" },
  fullbleed: { label: "Арт на всю обложку (с виньеткой)" },
  stamp:     { label: "Тиснение / вплавление в материал" }
};

/** Расположение иллюстрации на странице. */
export const TOME_PAGE_IMG_POS = {
  top:        { label: "Широкая шапка сверху" },
  floatRight: { label: "Справа (обтекание текстом)" },
  floatLeft:  { label: "Слева (обтекание текстом)" },
  bottom:     { label: "Под текстом внизу" },
  full:       { label: "На всю ширину полосы" }
};

/** Стили адаптации иллюстрации к пергаменту / камню. */
export const TOME_PAGE_IMG_STYLES = {
  framed:    { label: "Вклеенный рисунок в старинной рамке" },
  engraving: { label: "Гравюра / вплавление в бумагу или камень" },
  sketch:    { label: "Полевой набросок (мягкие края)" },
  natural:   { label: "В цвете (карта / портрет без фильтров)" }
};

/** Застёжка обложки. */
export const TOME_CLASPS = {
  twine:  { label: "Костяная пуговица и бечёвка" },
  strap:  { label: "Кожаный ремешок" },
  brass:  { label: "Кованая латунь" },
  iron:   { label: "Тёмное железо" },
  silver: { label: "Старое серебро" },
  none:   { label: "Без застёжки" }
};

/** Стиль почерка / набора текста внутри артефакта (6 офлайн-шрифтов SIL OFL). */
export const TOME_FONT_STYLES = {
  book:        { label: "Книжная печать (Garamond)",        cls: "font-book" },
  handwriting: { label: "Каллиграфия пером (Marck Script)", cls: "font-handwriting" },
  scrawl:      { label: "Беглый полевой почерк (Caveat)",   cls: "font-scrawl" },
  chancery:    { label: "Канцелярская антиква (Philosopher)", cls: "font-chancery" },
  uncial:      { label: "Древний полуустав (Triodion)",     cls: "font-uncial" },
  runic:       { label: "Резная эпиграфика (Display)",      cls: "font-runic" }
};

/** 8 аутентичных цветов чернил (впитываются в пергамент через multiply). */
export const TOME_INK_COLORS = {
  sepia:     { label: "Железо-галловые (сепия)", cls: "ink-sepia" },
  charcoal:  { label: "Угольная сажа",           cls: "ink-charcoal" },
  faded:     { label: "Выцветшие от времени",    cls: "ink-faded" },
  vermilion: { label: "Алая киноварь",           cls: "ink-vermilion" },
  blood:     { label: "Запёкшаяся кровь",        cls: "ink-blood" },
  emerald:   { label: "Эльфийский изумруд",      cls: "ink-emerald" },
  gold:      { label: "Потускневшее золото",     cls: "ink-gold" },
  amethyst:  { label: "Аметист Ложи",            cls: "ink-amethyst" }
};

/** Размер текста на страницах. */
export const TOME_TEXT_SIZES = {
  sm: { label: "Мелкий (длинные хроники)", cls: "tsize-sm" },
  md: { label: "Обычный",                  cls: "tsize-md" },
  lg: { label: "Крупный (короткие записки)", cls: "tsize-lg" }
};

/** Выравнивание текста. */
export const TOME_TEXT_ALIGNS = {
  left:    { label: "По левому краю", cls: "talign-left" },
  justify: { label: "По ширине (книжное)", cls: "talign-justify" },
  center:  { label: "По центру (стихи / указы)", cls: "talign-center" }
};

/** Атмосферное освещение стола вокруг артефакта. */
export const TOME_LIGHTING = {
  candle:    { label: "Свеча (тёплый живой блик)", cls: "light-candle" },
  torch:     { label: "Очаг / факел (искры)",      cls: "light-torch" },
  moonlight: { label: "Лунный свет (холодная дымка)", cls: "light-moonlight" },
  none:      { label: "Без световых эффектов",     cls: "light-none" }
};

/** Чернильные штампы поверх текста страницы. */
export const TOME_STAMPS = {
  none:        { label: "Без штампа",           text: "" },
  forbidden:   { label: "ЗАПРЕЩЕНО",            text: "ЗАПРЕЩЕНО" },
  confiscated: { label: "КОНФИСКОВАНО",         text: "КОНФИСКОВАНО" },
  eternalFire: { label: "ВЕЧНЫЙ ОГОНЬ",         text: "ВЕЧНЫЙ ОГОНЬ" },
  approved:    { label: "ОДОБРЕНО КАНЦЕЛЯРИЕЙ", text: "ОДОБРЕНО" },
  kaerMorhen:  { label: "АРХИВ КАЭР МОРХЕНА",   text: "КАЭР МОРХЕН" },
  forgery:     { label: "ПОДДЕЛКА!",            text: "ПОДДЕЛКА" },
  custom:      { label: "Своя надпись штампа…", text: "" }
};

/** Режимы физического замка на обложке книги. */
export const TOME_COVER_LOCK_MODES = {
  skill:      { label: "Проверка навыка (Взлом / Магия)" },
  passphrase: { label: "Кодовое слово / пароль" },
  both:       { label: "Проверка навыка или кодовое слово" }
};

/** Цвета сургучной печати. */
export const TOME_SEAL_COLORS = {
  crimson: { label: "Алый сургуч",       fill: "#8f1d1d", hi: "#c23b32", dark: "#4b0c0c" },
  black:   { label: "Чёрный нильфгаард.", fill: "#262322", hi: "#4a443f", dark: "#100e0d" },
  gold:    { label: "Золочёный воск",    fill: "#9c752c", hi: "#d2ab54", dark: "#563d12" },
  emerald: { label: "Изумрудный воск",   fill: "#1f5a3e", hi: "#3c8763", dark: "#0f2e20" },
  violet:  { label: "Аметист Ложи",      fill: "#552b69", hi: "#874ba3", dark: "#2a1236" }
};

/** Гербы и медальоны для обложек, табличек и сургучных печатей (реальные ассеты системы). */
export const TOME_SEAL_CRESTS = {
  wolf:      { label: "Школа Волка (медальон)",     rune: "ᚹ", img: "systems/vedmak/assets/fan/gear/med-school-wolf.webp",      style: "medallion" },
  cat:       { label: "Школа Кота (медальон)",      rune: "ᚲ", img: "systems/vedmak/assets/fan/gear/med-school-cat.webp",       style: "medallion" },
  bear:      { label: "Школа Медведя (медальон)",   rune: "ᛒ", img: "systems/vedmak/assets/fan/gear/med-school-bear.webp",      style: "medallion" },
  viper:     { label: "Школа Змеи (медальон)",      rune: "ᛊ", img: "systems/vedmak/assets/fan/gear/med-school-viper.webp",     style: "medallion" },
  manticore: { label: "Школа Мантикоры (медальон)", rune: "ᛗ", img: "systems/vedmak/assets/fan/gear/med-school-manticore.webp", style: "medallion" },
  temeria:   { label: "Лилии Темерии",              rune: "⚜", img: "systems/vedmak/assets/heraldry/temeria.webp",              style: "shield" },
  redania:   { label: "Орёл Редании",               rune: "🦅", img: "systems/vedmak/assets/heraldry/redania.webp",              style: "shield" },
  nilfgaard: { label: "Солнце Нильфгаарда",         rune: "☀", img: "systems/vedmak/assets/heraldry/nilfgaard.webp",            style: "shield" },
  scoiatael: { label: "Дол Блатанна / Aen Seidhe",  rune: "✿", img: "systems/vedmak/assets/heraldry/scoiatael.webp",            style: "shield" },
  lodge:     { label: "Ложа чародеек",              rune: "✦", img: "systems/vedmak/assets/heraldry/lodge.svg",                 style: "shield" },
  mahakam:   { label: "Кузня Махакама",             rune: "⚒", img: "systems/vedmak/assets/heraldry/mahakam.webp",              style: "shield" },
  skellige:  { label: "Драккар Скеллиге",           rune: "⚓", img: "systems/vedmak/assets/heraldry/skellige.webp",             style: "shield" },
  novigrad:  { label: "Вечный Огонь / Новиград",    rune: "🔥", img: "systems/vedmak/assets/heraldry/novigrad.webp",             style: "shield" },
  toussaint: { label: "Герцогство Туссент",         rune: "♔", img: "systems/vedmak/assets/heraldry/toussaint.webp",            style: "shield" },
  eye:       { label: "Чернильный штамп (Око)",     rune: "◉", img: "",                                                       style: "cornerStamp" },
  generic:   { label: "Без герба (чистая обложка)", rune: "❖", img: "",                                                       style: "none" }
};

/** Цвет шёлковой закладки. */
export const TOME_BOOKMARK_COLORS = {
  crimson: { label: "Багровый",    hex: "#8b2420" },
  gold:    { label: "Охра",        hex: "#a88136" },
  emerald: { label: "Изумрудный",  hex: "#286144" },
  indigo:  { label: "Ночной синий",hex: "#2c3f6b" },
  plum:    { label: "Сливовый",    hex: "#5f2e58" }
};

/** Слои износа. */
export const TOME_WEAR_LAYERS = {
  stains: { label: "Пятна времени и влаги" },
  ink:    { label: "Чернильные кляксы" },
  blood:  { label: "Брызги крови" },
  burn:   { label: "Обгорелые края" },
  fray:   { label: "Потёртая кромка" },
  cracks: { label: "Трещины камня" },
  moss:   { label: "Мох и плесень" }
};

/** Типы замка/барьера страницы. */
export const TOME_GATE_KINDS = {
  language:  { label: "Иностранный язык",   icon: "fa-language",      defaultSkill: "langElder",    defaultAuto: 6, hint: "Текст написан на незнакомом языке" },
  cipher:    { label: "Тайнопись / Шифр",   icon: "fa-key",           defaultSkill: "deduction",    defaultAuto: 0, hint: "Строки скрыты сложным шифром" },
  runes:     { label: "Магические руны",    icon: "fa-wand-sparkles", defaultSkill: "spellCasting", defaultAuto: 0, hint: "Древние руны мерцают тусклым светом" },
  hiddenInk: { label: "Скрытые чернила",    icon: "fa-eye-slash",     defaultSkill: "awareness",    defaultAuto: 0, hint: "Между строк проступает едва заметный след" }
};

/** 20 готовых ведьмачьих пресетов по всем 4 форматам (1 клик при создании). */
export const TOME_PRESETS = {
  // === ФОЛИАНТЫ (6) ===
  kaerMorhen: {
    label: "Бестиарий Каэр Морхена",
    format: "tome", variant: "bestiary", material: "leatherDark", paper: "parchment", clasp: "iron",
    sealCrest: "wolf", sealColor: "crimson", bookmarkColor: "crimson", startClosed: true,
    wear: { stains: true, ink: false, blood: false, burn: false, fray: true, cracks: false, moss: false },
    subtitle: "Архив Школы Волка"
  },
  tomeOfChaos: {
    label: "Том Хаоса / Запретный гримуар",
    format: "tome", variant: "forbidden", material: "leatherBurn", paper: "charred", clasp: "iron",
    sealCrest: "lodge", sealColor: "black", bookmarkColor: "plum", startClosed: true,
    wear: { stains: true, ink: true, blood: true, burn: true, fray: true, cracks: false, moss: false },
    subtitle: "Запретные письмена"
  },
  oxenfurt: {
    label: "Трактат Оксенфуртской академии",
    format: "tome", variant: "royal", material: "leatherOx", paper: "vellum", clasp: "brass",
    sealCrest: "redania", sealColor: "crimson", bookmarkColor: "gold", startClosed: true,
    wear: { stains: false, ink: true, blood: false, burn: false, fray: false, cracks: false, moss: false },
    subtitle: "Библиотека Оксенфурта"
  },
  royalChronicle: {
    label: "Королевская хроника Севера",
    format: "tome", variant: "grimoire", material: "leatherRoyal", paper: "vellum", clasp: "brass",
    sealCrest: "temeria", sealColor: "gold", bookmarkColor: "indigo", startClosed: true,
    wear: { stains: false, ink: false, blood: false, burn: false, fray: false, cracks: false, moss: false },
    subtitle: "Вызимский архив"
  },
  elvenChronicle: {
    label: "Эльфийская хроника Aen Seidhe",
    format: "tome", variant: "elven", material: "velvetElven", paper: "vellum", clasp: "silver",
    sealCrest: "scoiatael", sealColor: "emerald", bookmarkColor: "emerald", startClosed: true,
    wear: { stains: true, ink: false, blood: false, burn: false, fray: true, cracks: false, moss: false },
    subtitle: "Дол Блатанна"
  },
  alchemyHerbal: {
    label: "Алхимический трактат / Гербарий",
    format: "tome", variant: "alchemy", material: "leatherMoss", paper: "parchment", clasp: "brass",
    sealCrest: "generic", sealColor: "emerald", bookmarkColor: "emerald", startClosed: true,
    wear: { stains: true, ink: true, blood: false, burn: false, fray: true, cracks: false, moss: false },
    subtitle: "Справочник трав и субстанций"
  },
  // === СВИТКИ И ПИСЬМА (5) ===
  ancientScroll: {
    label: "Древний свиток на валиках",
    format: "scroll", variant: "scrollRoll", material: "parchment", paper: "parchment", clasp: "none",
    sealCrest: "lodge", sealColor: "gold", bookmarkColor: "gold", startClosed: true,
    wear: { stains: true, ink: false, blood: false, burn: false, fray: true, cracks: false, moss: false },
    subtitle: "Из древних руин"
  },
  nilfgaardDecree: {
    label: "Имперский декрет Нильфгаарда",
    format: "scroll", variant: "decree", material: "vellumRoyal", paper: "vellum", clasp: "none",
    sealCrest: "nilfgaard", sealColor: "black", bookmarkColor: "gold", startClosed: true,
    wear: { stains: false, ink: false, blood: false, burn: false, fray: false, cracks: false, moss: false },
    subtitle: "Канцелярия Империи"
  },
  royalLetter: {
    label: "Королевское письмо Темерии",
    format: "scroll", variant: "royalLetter", material: "parchment", paper: "parchment", clasp: "none",
    sealCrest: "temeria", sealColor: "crimson", bookmarkColor: "indigo", startClosed: true,
    wear: { stains: true, ink: false, blood: false, burn: false, fray: true, cracks: false, moss: false },
    subtitle: "Вызима"
  },
  lodgeMissive: {
    label: "Тайное послание Ложи Чародеек",
    format: "scroll", variant: "missive", material: "vellumRoyal", paper: "vellum", clasp: "none",
    sealCrest: "lodge", sealColor: "violet", bookmarkColor: "plum", startClosed: true,
    wear: { stains: false, ink: false, blood: false, burn: false, fray: false, cracks: false, moss: false },
    subtitle: "Лично в руки"
  },
  noticeBoard: {
    label: "Ведьмачий заказ с доски",
    format: "scroll", variant: "notice", material: "boardRough", paper: "parchment", clasp: "none",
    sealCrest: "generic", sealColor: "gold", bookmarkColor: "crimson", startClosed: false,
    wear: { stains: true, ink: true, blood: false, burn: false, fray: true, cracks: false, moss: false },
    subtitle: "Прибито гвоздём"
  },
  // === ТАБЛИЧКИ (5) ===
  elvenStele: {
    label: "Эльфийская сланцевая стела",
    format: "tablet", variant: "elvenStele", material: "slateDark", paper: "slate", clasp: "none",
    sealCrest: "generic", sealColor: "emerald", bookmarkColor: "emerald", startClosed: false,
    wear: { stains: false, ink: false, blood: false, burn: false, fray: false, cracks: true, moss: true },
    subtitle: "Древний камень Aen Seidhe"
  },
  mahakamPlate: {
    label: "Махакамская рунная плита",
    format: "tablet", variant: "mahakamSlab", material: "basaltDwarf", paper: "basalt", clasp: "none",
    sealCrest: "mahakam", sealColor: "gold", bookmarkColor: "gold", startClosed: false,
    wear: { stains: false, ink: false, blood: false, burn: true, fray: false, cracks: true, moss: false },
    subtitle: "Гора Карбон"
  },
  ofirClay: {
    label: "Глиняная табличка Офира",
    format: "tablet", variant: "ofirClay", material: "clayBaked", paper: "clay", clasp: "none",
    sealCrest: "generic", sealColor: "gold", bookmarkColor: "gold", startClosed: false,
    wear: { stains: true, ink: false, blood: false, burn: false, fray: true, cracks: true, moss: false },
    subtitle: "Заморские письмена"
  },
  marbleEpitaph: {
    label: "Мраморная плита гробницы",
    format: "tablet", variant: "marbleTomb", material: "marbleAncient", paper: "marble", clasp: "none",
    sealCrest: "generic", sealColor: "black", bookmarkColor: "indigo", startClosed: false,
    wear: { stains: true, ink: false, blood: false, burn: false, fray: false, cracks: true, moss: true },
    subtitle: "Склеп древних"
  },
  skelligeBone: {
    label: "Резная костяная пластина Скеллиге",
    format: "tablet", variant: "boneScrimshaw", material: "whaleBone", paper: "bone", clasp: "none",
    sealCrest: "skellige", sealColor: "black", bookmarkColor: "indigo", startClosed: false,
    wear: { stains: true, ink: false, blood: false, burn: false, fray: true, cracks: true, moss: false },
    subtitle: "Острова Скеллиге"
  },
  // === ПОЛЕВЫЕ ДНЕВНИКИ (4) ===
  witcherDiary: {
    label: "Полевой дневник ведьмака",
    format: "diary", variant: "witcherField", material: "woodScratched", paper: "parchment", clasp: "none",
    fontStyle: "handwriting",
    sealCrest: "eye", sealColor: "crimson", bookmarkColor: "crimson", startClosed: true,
    wear: { stains: true, ink: false, blood: false, burn: false, fray: true, cracks: false, moss: false },
    subtitle: "На Большаке"
  },
  medicsLedger: {
    label: "Журнал медика / Лечебник",
    format: "diary", variant: "medicsLog", material: "leatherMoss", paper: "gridNotes", clasp: "strap",
    fontStyle: "handwriting",
    sealCrest: "generic", sealColor: "emerald", bookmarkColor: "emerald", startClosed: true,
    wear: { stains: true, ink: true, blood: true, burn: false, fray: false, cracks: false, moss: false },
    subtitle: "Госпиталь Лебеды"
  },
  skelligeShipLog: {
    label: "Судовой журнал драккара",
    format: "diary", variant: "shipLog", material: "leatherSalt", paper: "saltPaper", clasp: "strap",
    fontStyle: "handwriting",
    sealCrest: "skellige", sealColor: "black", bookmarkColor: "indigo", startClosed: true,
    wear: { stains: true, ink: true, blood: false, burn: false, fray: true, cracks: false, moss: false },
    subtitle: "Архипелаг Скеллиге"
  },
  bardNotebook: {
    label: "Записки и письма в папке",
    format: "diary", variant: "travelerNotes", material: "leatherTerra", paper: "vellum", clasp: "twine",
    fontStyle: "book",
    sealCrest: "temeria", sealColor: "gold", bookmarkColor: "gold", startClosed: true,
    wear: { stains: false, ink: false, blood: false, burn: false, fray: false, cracks: false, moss: false },
    subtitle: "Личные бумаги"
  }
};

export function safeImgUrl(src) {
  const s = String(src ?? "").trim();
  if (!s || s.length > 500 || /[\u0000-\u001f"<>]/.test(s)) return "";
  if (/^\s*(javascript|data|vbscript|blob):/i.test(s)) return "";
  return s;
}

export function defaultVariantForFormat(format) {
  const entry = Object.entries(TOME_VARIANTS).find(([, v]) => v.format === format);
  return entry ? entry[0] : "grimoire";
}

export function defaultFontStyleForFormat(format) {
  if (format === "tablet") return "runic";
  if (format === "diary") return "handwriting";
  return "book";
}

export function defaultTomeConfig(presetKey = "kaerMorhen", customPresets = null) {
  const src = (customPresets && customPresets[presetKey]) || TOME_PRESETS[presetKey] || TOME_PRESETS.kaerMorhen;
  const p = src;
  return {
    v: 2,
    format: p.format,
    variant: p.variant ?? defaultVariantForFormat(p.format),
    preset: (TOME_PRESETS[presetKey] || (customPresets && customPresets[presetKey])) ? presetKey : "kaerMorhen",
    material: p.material,
    paper: p.paper,
    fontStyle: p.fontStyle ?? defaultFontStyleForFormat(p.format),
    inkColor: p.inkColor ?? "sepia",
    textSize: p.textSize ?? "md",
    textAlign: p.textAlign ?? (p.format === "tablet" ? "center" : "left"),
    lighting: p.lighting ?? (p.format === "tablet" ? "moonlight" : (p.variant === "forbidden" ? "torch" : "candle")),
    coverTitle: p.coverTitle ?? "",
    subtitle: p.subtitle ?? "",
    coverImg: p.coverImg ?? "",
    coverImgStyle: p.coverImgStyle ?? "medallion",
    clasp: p.clasp ?? "none",
    startClosed: p.startClosed ?? true,
    sealCrest: p.sealCrest ?? "wolf",
    sealColor: p.sealColor ?? "crimson",
    sealBroken: false,
    sealBrokenBy: "",
    bookmarkColor: p.bookmarkColor ?? "crimson",
    bookmarkPageId: "",
    frontispiece: {
      enabled: Boolean(p.frontispiece?.enabled),
      owner: String(p.frontispiece?.owner ?? ""),
      year: String(p.frontispiece?.year ?? ""),
      quote: String(p.frontispiece?.quote ?? "")
    },
    coverLock: {
      enabled: Boolean(p.coverLock?.enabled),
      mode: TOME_COVER_LOCK_MODES[p.coverLock?.mode] ? p.coverLock.mode : "skill",
      skill: String(p.coverLock?.skill || "picklock") === "pickLock" ? "picklock" : String(p.coverLock?.skill || "picklock"),
      dc: Number(p.coverLock?.dc) || 16,
      hint: String(p.coverLock?.hint ?? ""),
      unlockedForAll: false,
      unlockedBy: []
    },
    wear: {
      stains: Boolean(p.wear?.stains),
      ink: Boolean(p.wear?.ink),
      blood: Boolean(p.wear?.blood),
      burn: Boolean(p.wear?.burn),
      fray: Boolean(p.wear?.fray),
      cracks: Boolean(p.wear?.cracks),
      moss: Boolean(p.wear?.moss)
    },
    allowPlayerNotes: p.allowPlayerNotes !== undefined ? Boolean(p.allowPlayerNotes) : true,
    allowPlayerWrite: Boolean(p.allowPlayerWrite),
    linkedItemUuid: ""
  };
}

export function normalizeTomeConfig(raw) {
  const base = defaultTomeConfig(raw?.preset || "kaerMorhen");
  if (!raw || typeof raw !== "object") return base;
  const format = TOME_FORMATS[raw.format] ? raw.format : base.format;
  const rawVar = TOME_VARIANTS[raw.variant];
  const variant = rawVar && rawVar.format === format ? raw.variant : (TOME_VARIANTS[base.variant]?.format === format ? base.variant : defaultVariantForFormat(format));
  const material = TOME_MATERIALS[raw.material] ? raw.material : base.material;
  const paper = TOME_PAPERS[raw.paper] ? raw.paper : base.paper;
  const fontStyle = TOME_FONT_STYLES[raw.fontStyle] ? raw.fontStyle : base.fontStyle;
  const inkColor = TOME_INK_COLORS[raw.inkColor] ? raw.inkColor : base.inkColor;
  const textSize = TOME_TEXT_SIZES[raw.textSize] ? raw.textSize : base.textSize;
  const textAlign = TOME_TEXT_ALIGNS[raw.textAlign] ? raw.textAlign : base.textAlign;
  const lighting = TOME_LIGHTING[raw.lighting] ? raw.lighting : base.lighting;
  const clasp = TOME_CLASPS[raw.clasp] ? raw.clasp : base.clasp;
  const sealCrest = TOME_SEAL_CRESTS[raw.sealCrest] ? raw.sealCrest : base.sealCrest;
  const sealColor = TOME_SEAL_COLORS[raw.sealColor] ? raw.sealColor : base.sealColor;
  const bookmarkColor = TOME_BOOKMARK_COLORS[raw.bookmarkColor] ? raw.bookmarkColor : base.bookmarkColor;
  const coverImgStyle = TOME_COVER_IMG_STYLES[raw.coverImgStyle] ? raw.coverImgStyle : "medallion";
  const fp = raw.frontispiece && typeof raw.frontispiece === "object" ? raw.frontispiece : {};
  const cl = raw.coverLock && typeof raw.coverLock === "object" ? raw.coverLock : {};
  const clDc = Number(cl.dc);
  const wear = {};
  for (const k of Object.keys(TOME_WEAR_LAYERS)) {
    wear[k] = raw.wear && k in raw.wear ? Boolean(raw.wear[k]) : base.wear[k];
  }
  return {
    v: 2,
    format,
    variant,
    preset: String(raw.preset ?? "custom").slice(0, 64) || "custom",
    material,
    paper,
    fontStyle,
    inkColor,
    textSize,
    textAlign,
    lighting,
    coverTitle: String(raw.coverTitle ?? "").slice(0, 120),
    subtitle: String(raw.subtitle ?? "").slice(0, 120),
    coverImg: safeImgUrl(raw.coverImg),
    coverImgStyle,
    clasp,
    startClosed: raw.startClosed !== undefined ? Boolean(raw.startClosed) : base.startClosed,
    sealCrest,
    sealColor,
    sealBroken: Boolean(raw.sealBroken),
    sealBrokenBy: String(raw.sealBrokenBy ?? "").slice(0, 80),
    bookmarkColor,
    bookmarkPageId: String(raw.bookmarkPageId ?? "").slice(0, 40),
    frontispiece: {
      enabled: Boolean(fp.enabled),
      owner: String(fp.owner ?? "").slice(0, 120),
      year: String(fp.year ?? "").slice(0, 60),
      quote: String(fp.quote ?? "").slice(0, 260)
    },
    coverLock: {
      enabled: Boolean(cl.enabled),
      mode: TOME_COVER_LOCK_MODES[cl.mode] ? cl.mode : "skill",
      skill: (String(cl.skill || "picklock") === "pickLock" ? "picklock" : String(cl.skill || "picklock")).slice(0, 40),
      dc: Number.isFinite(clDc) ? Math.max(5, Math.min(35, Math.round(clDc))) : 16,
      hint: String(cl.hint ?? "").slice(0, 200),
      unlockedForAll: Boolean(cl.unlockedForAll),
      unlockedBy: Array.isArray(cl.unlockedBy) ? [...new Set(cl.unlockedBy.map(String).filter(Boolean))] : []
    },
    wear,
    allowPlayerNotes: raw.allowPlayerNotes !== undefined ? Boolean(raw.allowPlayerNotes) : true,
    allowPlayerWrite: Boolean(raw.allowPlayerWrite),
    linkedItemUuid: String(raw.linkedItemUuid ?? "").slice(0, 160)
  };
}

export function defaultPageConfig() {
  return {
    torn: false,
    dropCap: true,
    marginNote: "",
    fontStyle: "",
    inkColor: "",
    textSize: "",
    textAlign: "",
    stamp: {
      key: "none",
      text: "",
      color: "crimson",
      angle: -11
    },
    img: "",
    imgPos: "top",
    imgStyle: "framed",
    imgCaption: "",
    gate: {
      enabled: false,
      kind: "language",
      skill: "langElder",
      dc: 16,
      autoSkillMin: 6,
      vaultKey: "",
      publicHint: "",
      lensHint: "",
      revealLens: false,
      unlockedForAll: false,
      unlockedBy: []
    },
    sharedDecodedHtml: "",
    attachments: [],
    playerNotes: []
  };
}

export function normalizePageConfig(raw) {
  const base = defaultPageConfig();
  if (!raw || typeof raw !== "object") return base;
  const g = raw.gate && typeof raw.gate === "object" ? raw.gate : {};
  const kind = TOME_GATE_KINDS[g.kind] ? g.kind : "language";
  const defAuto = TOME_GATE_KINDS[kind]?.defaultAuto ?? 0;
  const autoNum = Number(g.autoSkillMin);
  const dcNum = Number(g.dc);
  const attachments = Array.isArray(raw.attachments)
    ? raw.attachments.slice(0, 6).map(a => ({
      id: String(a?.id || foundry.utils.randomID(8)),
      kind: ["recipe", "spell", "item", "bestiary", "clue"].includes(a?.kind) ? a.kind : "item",
      uuid: String(a?.uuid ?? "").slice(0, 180),
      mysteryId: String(a?.mysteryId ?? "").slice(0, 60),
      clueId: String(a?.clueId ?? "").slice(0, 60),
      inlineClue: a?.inlineClue && typeof a.inlineClue === "object" ? {
        name: String(a.inlineClue.name ?? "Улика").slice(0, 100),
        type: String(a.inlineClue.type ?? "scene").slice(0, 32),
        dc: Math.max(5, Math.min(30, Number(a.inlineClue.dc) || 14)),
        description: String(a.inlineClue.description ?? "").slice(0, 600),
        reveal: String(a.inlineClue.reveal ?? "").slice(0, 600)
      } : null,
      label: String(a?.label ?? "Вложение").slice(0, 120),
      sub: String(a?.sub ?? "").slice(0, 140),
      bestiaryTier: a?.bestiaryTier === "witcher" ? "witcher" : "common",
      singleClaim: a?.singleClaim !== undefined ? Boolean(a.singleClaim) : (a?.kind === "item"),
      claimedBy: Array.isArray(a?.claimedBy) ? a.claimedBy.map(x => String(x)).filter(Boolean).slice(0, 32) : []
    }))
    : [];
  const playerNotes = Array.isArray(raw.playerNotes)
    ? raw.playerNotes.slice(0, 12).map(n => ({
      id: String(n?.id || foundry.utils.randomID(8)),
      userId: String(n?.userId ?? ""),
      userName: String(n?.userName ?? "Игрок").slice(0, 60),
      actorName: String(n?.actorName ?? "").slice(0, 60),
      text: String(n?.text ?? "").slice(0, 240),
      ts: Number(n?.ts) || 0
    }))
    : [];
  const st = raw.stamp && typeof raw.stamp === "object" ? raw.stamp : {};
  const stampKey = TOME_STAMPS[st.key] ? st.key : "none";
  const stampAng = Number(st.angle);
  return {
    torn: Boolean(raw.torn),
    dropCap: raw.dropCap !== undefined ? Boolean(raw.dropCap) : true,
    marginNote: String(raw.marginNote ?? "").slice(0, 320),
    fontStyle: TOME_FONT_STYLES[raw.fontStyle] ? raw.fontStyle : "",
    inkColor: TOME_INK_COLORS[raw.inkColor] ? raw.inkColor : "",
    textSize: TOME_TEXT_SIZES[raw.textSize] ? raw.textSize : "",
    textAlign: TOME_TEXT_ALIGNS[raw.textAlign] ? raw.textAlign : "",
    stamp: {
      key: stampKey,
      text: String(st.text ?? "").slice(0, 42),
      color: TOME_SEAL_COLORS[st.color] ? st.color : "crimson",
      angle: Number.isFinite(stampAng) ? Math.max(-28, Math.min(28, Math.round(stampAng))) : -11
    },
    img: safeImgUrl(raw.img),
    imgPos: TOME_PAGE_IMG_POS[raw.imgPos] ? raw.imgPos : "top",
    imgStyle: TOME_PAGE_IMG_STYLES[raw.imgStyle] ? raw.imgStyle : "framed",
    imgCaption: String(raw.imgCaption ?? "").slice(0, 160),
    gate: {
      enabled: Boolean(g.enabled),
      kind,
      skill: String(g.skill || TOME_GATE_KINDS[kind].defaultSkill),
      dc: Number.isFinite(dcNum) ? Math.max(5, Math.min(35, Math.round(dcNum))) : 16,
      autoSkillMin: Number.isFinite(autoNum) ? Math.max(0, Math.min(15, Math.round(autoNum))) : defAuto,
      vaultKey: String(g.vaultKey ?? "").slice(0, 120),
      publicHint: String(g.publicHint ?? "").slice(0, 200),
      lensHint: String(g.lensHint ?? "").slice(0, 240),
      revealLens: Boolean(g.revealLens || kind === "hiddenInk"),
      unlockedForAll: Boolean(g.unlockedForAll),
      unlockedBy: Array.isArray(g.unlockedBy) ? [...new Set(g.unlockedBy.map(String).filter(Boolean))] : []
    },
    sharedDecodedHtml: String(raw.sharedDecodedHtml ?? ""),
    attachments,
    playerNotes
  };
}

export function getTomeConfig(journal) {
  return normalizeTomeConfig(journal?.getFlag?.("vedmak", TOME_FLAG));
}

export function getPageConfig(page) {
  return normalizePageConfig(page?.getFlag?.("vedmak", TOME_PAGE_FLAG));
}

/* -------------------------------------------------------------------------- */
/*  Inline SVG: сургучная печать (целая и расколотая) и герб обложки          */
/* -------------------------------------------------------------------------- */

function crestPathSvg(crestKey) {
  switch (crestKey) {
    case "eye":
      return `<path d="M18 56 Q50 28 82 56 Q50 80 18 56 Z" fill="currentColor" opacity=".84"/><circle cx="50" cy="56" r="10" fill="#231c15"/><circle cx="50" cy="56" r="4.2" fill="currentColor"/><path d="M50 22 L50 31 M36 25 L40 34 M64 25 L60 34 M24 34 L31 40 M76 34 L69 40 M17 45 L25 49 M83 45 L75 49" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>`;
    case "nilfgaard":
      return `<circle cx="50" cy="50" r="11" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M50 24 L53 36 L47 36 Z M50 76 L53 64 L47 64 Z M24 50 L36 47 L36 53 Z M76 50 L64 47 L64 53 Z M31 31 L41 38 L38 41 Z M69 69 L59 62 L62 59 Z M69 31 L62 41 L59 38 Z M31 69 L38 59 L41 62 Z" fill="currentColor"/>`;
    case "temeria":
    case "scoiatael":
      return `<path d="M50 25 C55 34 55 44 50 53 C45 44 45 34 50 25 Z M50 51 C58 43 68 42 70 49 C64 54 58 56 50 55 M50 51 C42 43 32 42 30 49 C36 54 42 56 50 55 M38 59 L62 59 M50 55 L50 73" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
    case "lodge":
      return `<path d="M50 24 L56 44 L76 50 L56 56 L50 76 L44 56 L24 50 L44 44 Z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><circle cx="50" cy="50" r="3.5" fill="currentColor"/>`;
    default:
      return `<path d="M50 28 L64 50 L50 72 L36 50 Z M50 39 L56 50 L50 61 L44 50 Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>`;
  }
}

export function sealSvg(crestKey = "wolf", colorKey = "crimson", broken = false) {
  const c = TOME_SEAL_COLORS[colorKey] ?? TOME_SEAL_COLORS.crimson;
  const crest = crestPathSvg(crestKey);
  const uid = `${crestKey}_${colorKey}_${broken ? "b" : "w"}`;
  const blob = "M50 7 C60 6 70 10 78 16 C87 22 93 33 93 47 C94 59 89 71 81 80 C72 89 60 93 48 93 C36 94 24 88 16 79 C8 70 6 57 7 45 C9 33 15 21 25 14 C33 9 41 7 50 7 Z";
  if (!broken) {
    return `<svg class="vd-seal-svg" viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <radialGradient id="vg_${uid}" cx="38%" cy="34%" r="68%">
          <stop offset="0%" stop-color="${c.hi}"/>
          <stop offset="62%" stop-color="${c.fill}"/>
          <stop offset="100%" stop-color="${c.dark}"/>
        </radialGradient>
      </defs>
      <path d="${blob}" fill="url(#vg_${uid})" stroke="${c.dark}" stroke-width="2.2"/>
      <circle cx="50" cy="50" r="32" fill="none" stroke="rgba(0,0,0,.34)" stroke-width="2.2"/>
      <circle cx="50" cy="50" r="30.5" fill="none" stroke="rgba(255,230,190,.16)" stroke-width="1"/>
      <g color="rgba(36,12,8,.55)" transform="translate(0.8, 1.2)">${crest}</g>
      <g color="rgba(232,198,156,.58)">${crest}</g>
    </svg>`;
  }
  return `<svg class="vd-seal-svg is-broken" viewBox="0 0 112 100" aria-hidden="true">
    <defs>
      <radialGradient id="vg_${uid}" cx="38%" cy="34%" r="68%">
        <stop offset="0%" stop-color="${c.hi}"/>
        <stop offset="62%" stop-color="${c.fill}"/>
        <stop offset="100%" stop-color="${c.dark}"/>
      </radialGradient>
      <clipPath id="clL_${uid}"><path d="M0 0 H54 L47 36 L55 58 L46 100 H0 Z"/></clipPath>
      <clipPath id="clR_${uid}"><path d="M54 0 H100 V100 H46 L55 58 L47 36 Z"/></clipPath>
    </defs>
    <g transform="translate(-3, -1) rotate(-5 50 50)" clip-path="url(#clL_${uid})">
      <path d="${blob}" fill="url(#vg_${uid})" stroke="${c.dark}" stroke-width="2.2"/>
      <circle cx="50" cy="50" r="31" fill="none" stroke="rgba(0,0,0,.32)" stroke-width="2"/>
      <g color="rgba(232,198,156,.55)">${crest}</g>
    </g>
    <g transform="translate(11, 2) rotate(6 50 50)" clip-path="url(#clR_${uid})">
      <path d="${blob}" fill="url(#vg_${uid})" stroke="${c.dark}" stroke-width="2.2"/>
      <circle cx="50" cy="50" r="31" fill="none" stroke="rgba(0,0,0,.32)" stroke-width="2"/>
      <g color="rgba(232,198,156,.55)">${crest}</g>
    </g>
  </svg>`;
}

export function coverCrestSvg(crestKey = "wolf") {
  const c = TOME_SEAL_CRESTS[crestKey];
  if (!c || c.style === "none" || c.img) return "";
  return `<svg class="vd-cover-crest-svg" viewBox="0 0 100 100" aria-hidden="true">
    <g color="currentColor">${crestPathSvg(crestKey)}</g>
  </svg>`;
}

export function coverCrestInfo(crestKey = "wolf") {
  const c = TOME_SEAL_CRESTS[crestKey] ?? TOME_SEAL_CRESTS.generic;
  return {
    img: c.img || "",
    style: c.style || "none",
    isMedallion: c.style === "medallion",
    isShield: c.style === "shield",
    isCornerStamp: c.style === "cornerStamp",
    svg: c.style === "cornerStamp" ? coverCrestSvg(crestKey) : ""
  };
}

/* -------------------------------------------------------------------------- */
/*  Детерминированный генератор древних письмен (Старшая Речь / руны / шифр)   */
/* -------------------------------------------------------------------------- */

const ELDER_WORDS = [
  "Va'en", "Aen", "Seidhe", "Gwynbleidd", "Ellander", "Shaerrawedd", "Bloede", "Caed", "Mil",
  "D'hoine", "Ess'tedd", "Feainnewedd", "Hen", "Ichaer", "Lara", "Luned", "Mire", "Que", "Squire",
  "Ted", "Deireadh", "Tor", "Zireael", "Vatt'ghern", "Yn", "Cael", "Aep", "Mael", "Rience", "Ithlinne"
];
const RUNE_ALPHABET = "ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ";
const CIPHER_ALPHABET = "ⰀⰁⰂⰃⰄⰅⰆⰇⰈⰉⰋⰌⰍⰎⰏⰐⰑⰒⰓⰔⰕⰖⰗⰘⰙⰜⰝⰞ";

function fnv1a(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function nextRand(state) {
  state.s = (Math.imul(state.s, 1664525) + 1013904223) >>> 0;
  return state.s / 4294967296;
}

export function buildScrambledLines({ seed = "tome", kind = "language", skill = "langElder", paragraphs = 3 } = {}) {
  const st = { s: fnv1a(`${seed}:${kind}:${skill}`) || 1337 };
  const isDwarven = kind === "runes" || skill === "langDwarven";
  const isCipher = kind === "cipher" || kind === "hiddenInk";
  const count = Math.max(1, Math.min(5, Number(paragraphs) || 3));
  const out = [];
  for (let p = 0; p < count; p++) {
    const words = 10 + Math.floor(nextRand(st) * 9);
    const parts = [];
    for (let w = 0; w < words; w++) {
      if (isDwarven) {
        const len = 3 + Math.floor(nextRand(st) * 5);
        let token = "";
        for (let k = 0; k < len; k++) token += RUNE_ALPHABET[Math.floor(nextRand(st) * RUNE_ALPHABET.length)];
        parts.push(token);
      } else if (isCipher) {
        const len = 3 + Math.floor(nextRand(st) * 6);
        let token = "";
        for (let k = 0; k < len; k++) token += CIPHER_ALPHABET[Math.floor(nextRand(st) * CIPHER_ALPHABET.length)];
        parts.push(token);
      } else {
        const pick = ELDER_WORDS[Math.floor(nextRand(st) * ELDER_WORDS.length)];
        parts.push(w === 0 ? pick : pick.toLowerCase());
      }
    }
    out.push(`${parts.join(" ")}.`);
  }
  return out;
}
