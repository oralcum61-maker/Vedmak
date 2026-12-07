// Генератор компендиумных предметов для «Хроник Континента» (модули #2 «Чёрный рынок» и #4 «Владения»):
//   • 15 канонических предметов контрабанды (gear.json, flags.vedmak.homebrew = "wantedHeat", contraband = true)
//     — включая «Зеркало желаний» (alsoHomebrew: ["propertyHoldings"], cursedMirror: true)
//   • 18 предметов обстановки для владений (gear.json, flags.vedmak.homebrew = "propertyHoldings", furniture = {...})
// Все 33 иконки проверены на существование в Foundry v14 и отсутствие дублей с packs-src/*.json.

const BOOK_WANTED = "Дурная слава и чёрный рынок";
const BOOK_ESTATE = "Система недвижимости и владений";

const p = (...parts) => parts.filter(Boolean).map(s => `<p>${s}</p>`).join("");

function gearDoc({ name, img, folder, cost, weight, availability = "rare", concealment = "small", category = "general", effect = "", desc = "", book = BOOK_WANTED, flags = {} }) {
  return {
    name,
    type: "gear",
    img,
    folder,
    flags: { vedmak: flags },
    system: {
      description: p(desc, effect ? `<b>Эффект:</b> ${effect}` : ""),
      quantity: 1,
      weight,
      cost,
      availability,
      concealment,
      equipped: false,
      stored: false,
      category,
      effect,
      source: { book, page: "" }
    }
  };
}

/* --------------------- 15 предметов контрабанды (#2) --------------------- */
const CONTRABAND_ITEMS = [
  gearDoc({
    name: "Зеркало желаний",
    img: "icons/magic/perception/eye-ringed-glow-angry-large-teal.webp",
    folder: ["Контрабанда", "Артефакты"],
    cost: 880,
    weight: 4,
    availability: "rare",
    concealment: "large",
    category: "general",
    book: `${BOOK_WANTED} / ${BOOK_ESTATE}`,
    desc: "Вызывающее зависимость проклятое зеркало в потемневшей серебряной раме: заманивает смотрящего в транс собственных сокровенных желаний.",
    effect: "Образование СЛ 16 (опознание). Каждый взгляд требует проверки Сопротивления магии СЛ 18 — при провале герой впадает в зависимость от видений.",
    flags: {
      homebrew: "wantedHeat",
      alsoHomebrew: ["propertyHoldings"],
      contraband: true,
      furniture: { key: "mirrorOfDesires", renown: 0, cursedMirror: true, bonus: "Проклято: Сопр. магии СЛ 18 от зависимости" }
    }
  }),
  gearDoc({
    name: "Истинный посох связывания",
    img: "icons/weapons/staves/staff-animal-skull-horned.webp",
    folder: ["Контрабанда", "Артефакты"],
    cost: 1200,
    weight: 2.5,
    availability: "rare",
    concealment: "large",
    category: "tools",
    desc: "Строго запрещённый постановлениями Капитула и Церкви магический фокус, вырезанный для гоэтического связывания демонов.",
    effect: "Контрабанда (+1 к проверке Дурной славы при обыске). Усиливает ритуалы связывания демонов.",
    flags: { homebrew: "wantedHeat", contraband: true }
  }),
  gearDoc({
    name: "Жезл изгнания",
    img: "icons/weapons/wands/wand-carved-stone-shard.webp",
    folder: ["Контрабанда", "Артефакты"],
    cost: 950,
    weight: 1,
    availability: "rare",
    concealment: "small",
    category: "tools",
    desc: "Запретный оккультный инструмент для насильственного изгнания демонов из этого плана бытия; за ним одинаково охотятся культисты и фанатики.",
    effect: "Контрабанда (+1 при обыске). Применяется в обрядах изгнания сущностей.",
    flags: { homebrew: "wantedHeat", contraband: true }
  }),
  gearDoc({
    name: "Компоненты для связывания демонов (набор)",
    img: "icons/magic/unholy/orb-colllecting-energy-green.webp",
    folder: ["Контрабанда", "Артефакты"],
    cost: 420,
    weight: 1.5,
    availability: "rare",
    concealment: "small",
    category: "tools",
    desc: "Опечатанный ларец с Пятой эссенцией, Насыщенной пылью и Эссенцией призрака — готовый комплект для запрещённых гоэтических ритуалов.",
    effect: "Контрабанда (+1 при обыске). Хранение считается уликой тёмной магии.",
    flags: { homebrew: "wantedHeat", contraband: true }
  }),
  gearDoc({
    name: "Проклятая реликвия",
    img: "icons/magic/unholy/orb-glowing-purple.webp",
    folder: ["Контрабанда", "Артефакты"],
    cost: 650,
    weight: 1,
    availability: "rare",
    concealment: "small",
    category: "general",
    desc: "Предмет, самопроизвольно пропитавшийся тёмным магическим умыслом из-за многократного использования злодеями и чернокнижниками.",
    effect: "Контрабанда (+1 при обыске). Высокая цена на чёрном рынке, но привлекает инквизицию.",
    flags: { homebrew: "wantedHeat", contraband: true }
  }),
  gearDoc({
    name: "Фисштех (контрабандная партия)",
    img: "icons/commodities/materials/bowl-powder-pink.webp",
    folder: ["Контрабанда", "Вещества"],
    cost: 400,
    weight: 0.5,
    availability: "rare",
    concealment: "small",
    category: "general",
    desc: "Оптовая партия самого распространённого и опасного наркотика Континента в вощёных свёртках с клеймом Синдиката.",
    effect: "Контрабанда (+1 при обыске). Сбывается скупщикам за 70% цены (100% у Поборника Гавенкаров).",
    flags: { homebrew: "wantedHeat", contraband: true }
  }),
  gearDoc({
    name: "Нелицензированный отвар",
    img: "icons/consumables/potions/bottle-conical-corked-green.webp",
    folder: ["Контрабанда", "Вещества"],
    cost: 350,
    weight: 0.2,
    availability: "rare",
    concealment: "tiny",
    category: "general",
    desc: "Мощный мутагенный состав ведьмачьего образца, сваренный без надзора признанной гильдии или академии.",
    effect: "Контрабанда (+1 при обыске). Опасно для обычных людей; высоко ценится подпольными алхимиками.",
    flags: { homebrew: "wantedHeat", contraband: true }
  }),
  gearDoc({
    name: "Мутаген с «чёрного рынка»",
    img: "icons/commodities/biological/eye-brown-red.webp",
    folder: ["Контрабанда", "Вещества"],
    cost: 480,
    weight: 0.3,
    availability: "rare",
    concealment: "tiny",
    category: "general",
    desc: "Сырой мутагенный орган редкого чудовища, законсервированный в спирту для запрещённых опытов и подпольного усиления.",
    effect: "Контрабанда (+1 при обыске). Незаконный оборот в крупных городах.",
    flags: { homebrew: "wantedHeat", contraband: true }
  }),
  gearDoc({
    name: "Запрещённый яд (контрабанда)",
    img: "icons/consumables/potions/bottle-corked-green.webp",
    folder: ["Контрабанда", "Вещества"],
    cost: 280,
    weight: 0.2,
    availability: "rare",
    concealment: "tiny",
    category: "general",
    desc: "Флакон строго ограниченного яда (Чёрный яд, Хлороформ или Дыхание суккуба), хранение которого в черте города приравнивается к покушению.",
    effect: "Контрабанда (+1 при обыске). Привлекает внимание стражи и гильдии убийц.",
    flags: { homebrew: "wantedHeat", contraband: true }
  }),
  gearDoc({
    name: "Руководство по гоэтическим ритуалам",
    img: "icons/sundries/books/book-backed-silver-red.webp",
    folder: ["Контрабанда", "Тексты"],
    cost: 750,
    weight: 1.5,
    availability: "rare",
    concealment: "small",
    category: "general",
    desc: "Редкая запрещённая рукопись в переплёте из дублёной кожи с подробными чертежами призыва и связывания демонов.",
    effect: "Контрабанда (+1 при обыске). Прямое доказательство ереси для Церкви Вечного Огня.",
    flags: { homebrew: "wantedHeat", contraband: true }
  }),
  gearDoc({
    name: "Некромантический фолиант",
    img: "icons/sundries/books/book-black-grey.webp",
    folder: ["Контрабанда", "Тексты"],
    cost: 820,
    weight: 2,
    availability: "rare",
    concealment: "small",
    category: "general",
    desc: "Запретные записи о пробуждении трупов и принуждении душ умерших — смертный приговор при обнаружении стражей.",
    effect: "Контрабанда (+1 при обыске). Вызывает немедленное преследование Охотников за колдуньями.",
    flags: { homebrew: "wantedHeat", contraband: true }
  }),
  gearDoc({
    name: "Несанкционированная формула заклинания",
    img: "icons/sundries/scrolls/scroll-bound-black-brown.webp",
    folder: ["Контрабанда", "Тексты"],
    cost: 320,
    weight: 0.1,
    availability: "rare",
    concealment: "tiny",
    category: "general",
    desc: "Тайно переписанный свиток с запретными чародейскими расчётами. Не является магическим сам по себе, но карается конфискацией и арестом.",
    effect: "Контрабанда (+1 при обыске). Охотно скупается подпольными магами и скупщиками.",
    flags: { homebrew: "wantedHeat", contraband: true }
  }),
  gearDoc({
    name: "Конфискованная реликвия Церкви",
    img: "icons/commodities/treasure/brooch-crown-gold.webp",
    folder: ["Контрабанда", "Тайны"],
    cost: 1100,
    weight: 1.5,
    availability: "rare",
    concealment: "small",
    category: "general",
    desc: "Священная или магическая реликвия, изъятая инквизицией, но «потерявшаяся» по дороге в храмовое хранилище.",
    effect: "Контрабанда (+1 при обыске). Прямое внимание Церкви и храмовой стражи.",
    flags: { homebrew: "wantedHeat", contraband: true }
  }),
  gearDoc({
    name: "Книга имперской разведки",
    img: "icons/sundries/books/book-backed-blue-gold.webp",
    folder: ["Контрабанда", "Тайны"],
    cost: 900,
    weight: 1,
    availability: "rare",
    concealment: "small",
    category: "general",
    desc: "Похищенный военный реестр с шифрованными донесениями шпионов, маршрутами обозов и дислокацией легионов.",
    effect: "Контрабанда (+1 при обыске). Доказательство государственной измены; бесценно для враждебных фракций.",
    flags: { homebrew: "wantedHeat", contraband: true }
  }),
  gearDoc({
    name: "Государственная алхимическая формула (Зерриканский огонь)",
    img: "icons/sundries/scrolls/scroll-bound-blue-red.webp",
    folder: ["Контрабанда", "Тайны"],
    cost: 850,
    weight: 0.1,
    availability: "rare",
    concealment: "tiny",
    category: "general",
    desc: "Похищенная секретная рецептура военного зажигательного состава, охраняемая как государственная тайна.",
    effect: "Контрабанда (+1 при обыске). Огромная цена на чёрном рынке и немедленный интерес спецслужб.",
    flags: { homebrew: "wantedHeat", contraband: true }
  })
];

/* --------------------- 18 предметов обстановки владений (#4) --------------------- */
const FURNITURE_ITEMS = [
  gearDoc({
    name: "Кресло (обстановка)",
    img: "icons/sundries/misc/bird-house.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 25, weight: 9, availability: "common", concealment: "none", book: BOOK_ESTATE,
    desc: "Удобное деревянное кресло с мягкой обивкой для отдыха у очага.",
    effect: "+1 Вын при коротком отдыхе во владении.",
    flags: { homebrew: "propertyHoldings", furniture: { key: "armchair", renown: 0, restSta: 1, bonus: "+1 Вын при коротком отдыхе" } }
  }),
  gearDoc({
    name: "Верстак (обстановка)",
    img: "icons/tools/smithing/hammer-maul-steel-grey.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 300, weight: 135, availability: "common", concealment: "none", book: BOOK_ESTATE,
    desc: "Массивный ремесленный стол с тисками, стойками и креплениями под инструмент.",
    effect: "+2 к проверкам Изготовления и Алхимии во владении.",
    flags: { homebrew: "propertyHoldings", furniture: { key: "workbench", renown: 0, bonus: "+2 к Изготовлению и Алхимии" } }
  }),
  gearDoc({
    name: "Пиршественный стол",
    img: "icons/tools/cooking/bowl-steaming-brown.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 100, weight: 100, availability: "common", concealment: "none", book: BOOK_ESTATE,
    desc: "Длинный дубовый стол для приёма гостей, переговоров и пиров.",
    effect: "+1 к Этикету и Убеждению во время застолий во владении.",
    flags: { homebrew: "propertyHoldings", furniture: { key: "banquetTable", renown: 0, bonus: "+1 к Этикету и Убеждению на пирах" } }
  }),
  gearDoc({
    name: "Тканый гобелен",
    img: "icons/sundries/flags/banner-blue.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 150, weight: 45, availability: "common", concealment: "none", book: BOOK_ESTATE,
    desc: "Богатый настенный ковёр, сохраняющий тепло и подчёркивающий статус дома.",
    effect: "+1 к Известности владения (ОИ) · +1 к Скрытности (можно спрятаться за полотном).",
    flags: { homebrew: "propertyHoldings", furniture: { key: "tapestry", renown: 1, bonus: "+1 ОИ · +1 к Скрытности" } }
  }),
  gearDoc({
    name: "Статуя (обстановка)",
    img: "icons/commodities/treasure/statue-bust-stone-grey.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 200, weight: 150, availability: "common", concealment: "none", book: BOOK_ESTATE,
    desc: "Резная каменная или бронзовая статуя, внушающая гостям уважение к хозяевам.",
    effect: "+1 к Известности владения (ОИ) · +1 к Смелости защитников.",
    flags: { homebrew: "propertyHoldings", furniture: { key: "statue", renown: 1, bonus: "+1 ОИ · +1 к Смелости" } }
  }),
  gearDoc({
    name: "Письменный стол",
    img: "icons/tools/scribal/ink-quill-red.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 200, weight: 40, availability: "common", concealment: "none", book: BOOK_ESTATE,
    desc: "Кабинетный стол с потайными ящичками, подставками под чернильницы и фолианты.",
    effect: "+2 к Дедукции и Образованию при работе с документами во владении.",
    flags: { homebrew: "propertyHoldings", furniture: { key: "writingDesk", renown: 0, bonus: "+2 к Дедукции и Образованию" } }
  }),
  gearDoc({
    name: "Мягкая кровать",
    img: "icons/consumables/plants/lobed-leaf-green.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 300, weight: 25, availability: "common", concealment: "none", book: BOOK_ESTATE,
    desc: "Широкая кровать с периной и чистым бельём — роскошь после жёстких дорожных плащей.",
    effect: "+2 к восстановлению ПЗ во время сна на привале во владении.",
    flags: { homebrew: "propertyHoldings", furniture: { key: "softBed", renown: 0, restHp: 2, bonus: "+2 ПЗ при сне во владении" } }
  }),
  gearDoc({
    name: "Скамеечка для ног",
    img: "icons/containers/boxes/crate-heavy-brown.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 5, weight: 1, availability: "everywhere", concealment: "large", book: BOOK_ESTATE,
    desc: "Простая деревянная скамейка для комфорта во время многочасовой кропотливой работы.",
    effect: "+1 к проверкам длительных ремесленных работ.",
    flags: { homebrew: "propertyHoldings", furniture: { key: "footstool", renown: 0, bonus: "+1 к долгим ремесленным работам" } }
  }),
  gearDoc({
    name: "Стул (обстановка)",
    img: "icons/containers/boxes/box-gift-white.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 10, weight: 2.5, availability: "everywhere", concealment: "none", book: BOOK_ESTATE,
    desc: "Крепкий деревянный стул для столовой, кабинета или гостиной.",
    effect: "Базовая мебель комнаты (в драке годится как импровизированное оружие).",
    flags: { homebrew: "propertyHoldings", furniture: { key: "chair", renown: 0, bonus: "Базовая обстановка" } }
  }),
  gearDoc({
    name: "Тяжёлая дверь (обстановка)",
    img: "icons/equipment/shield/wardoor-wooden-plank-boss-steel.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 30, weight: 40, availability: "common", concealment: "none", book: BOOK_ESTATE,
    desc: "Обитая железом дубовая дверь с мощным засовом для комнат и складов.",
    effect: "ПБ 10 / ПЗ 20 · +5 к СЛ взлома защищённого помещения.",
    flags: { homebrew: "propertyHoldings", furniture: { key: "heavyDoor", renown: 0, sp: 10, hp: 20, bonus: "ПБ 10 / ПЗ 20 · +5 СЛ взлома" } }
  }),
  gearDoc({
    name: "Резная ширма",
    img: "icons/sundries/flags/banner-flag-blue.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 100, weight: 12, availability: "common", concealment: "none", book: BOOK_ESTATE,
    desc: "Складная декоративная перегородка из резного дерева и расписной ткани.",
    effect: "+2 к Скрытности и Обману в комнате с ширмой.",
    flags: { homebrew: "propertyHoldings", furniture: { key: "carvedScreen", renown: 0, bonus: "+2 к Скрытности и Обману" } }
  }),
  gearDoc({
    name: "Картографический стол",
    img: "icons/tools/navigation/map-chart-tan.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 250, weight: 60, availability: "common", concealment: "none", book: BOOK_ESTATE,
    desc: "Широкий стол с циркулями, линейками и свитками карт Континента.",
    effect: "+2 к Навигации и планированию переходов во владении.",
    flags: { homebrew: "propertyHoldings", furniture: { key: "mapTable", renown: 0, bonus: "+2 к Навигации" } }
  }),
  gearDoc({
    name: "Сушилка алхимика",
    img: "icons/consumables/plants/dried-herb-bundle-brown.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 75, weight: 5, availability: "common", concealment: "large", book: BOOK_ESTATE,
    desc: "Решётчатая стойка для правильной просушки и сортировки алхимических трав.",
    effect: "−25% веса хранимых трав · −2 ч ко времени алхимической подготовки.",
    flags: { homebrew: "propertyHoldings", furniture: { key: "herbDryer", renown: 0, bonus: "−25% веса трав · −2 ч подготовки" } }
  }),
  gearDoc({
    name: "Краснолюдский железный сейф",
    img: "icons/containers/chest/chest-reinforced-steel-brown.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 500, weight: 30, availability: "rare", concealment: "none", book: BOOK_ESTATE,
    desc: "Несгораемый сейф махакамской ковки со сложным многоступенчатым замком.",
    effect: "Открывает отсек «Сейф» на листе владения (ПБ 15 / ПЗ 40 · СЛ 20 взлом).",
    flags: { homebrew: "propertyHoldings", furniture: { key: "dwarvenSafe", renown: 0, unlocksSafe: true, sp: 15, hp: 40, bonus: "Отсек «Сейф» (ПБ 15 / ПЗ 40, СЛ 20 взлом)" } }
  }),
  gearDoc({
    name: "Канделябр на 5 свечей",
    img: "icons/sundries/lights/candle-lit-yellow.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 60, weight: 4, availability: "common", concealment: "large", book: BOOK_ESTATE,
    desc: "Кованый бронзовый канделябр, заливающий комнату ровным тёплым светом.",
    effect: "+2 к Вниманию в освещённой области (радиус 5 м).",
    flags: { homebrew: "propertyHoldings", furniture: { key: "candelabra", renown: 0, bonus: "Свет 5 м (+2 к Вниманию)" } }
  }),
  gearDoc({
    name: "Чучело головы чудовища",
    img: "icons/commodities/bones/skull-bat-grey.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 150, weight: 15, availability: "common", concealment: "none", book: BOOK_ESTATE,
    desc: "Искусно выделанный охотничий трофей, выставленный в зале на дубовом щите.",
    effect: "+1 к Известности владения (ОИ) · +2 к Монстрологии по данному виду чудовища.",
    flags: { homebrew: "propertyHoldings", furniture: { key: "monsterTrophy", renown: 1, bonus: "+1 ОИ · +2 к Монстрологии вида" } }
  }),
  gearDoc({
    name: "Винный стеллаж",
    img: "icons/consumables/drinks/wine-bottle-glass-white.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 120, weight: 15, availability: "common", concealment: "none", book: BOOK_ESTATE,
    desc: "Деревянная стойка для выдержки и хранения до 20 бутылок благородных вин.",
    effect: "Хранит до 20 бутылок; украшает зал для приёма важных гостей.",
    flags: { homebrew: "propertyHoldings", furniture: { key: "wineRack", renown: 0, bonus: "Хранение до 20 бутылок вина" } }
  }),
  gearDoc({
    name: "Жаровня",
    img: "icons/tools/smithing/furnace-fire-metal-orange.webp",
    folder: ["Владения", "Мебель и обстановка"],
    cost: 80, weight: 20, availability: "common", concealment: "none", book: BOOK_ESTATE,
    desc: "Чугунная напольная чаша с раскалёнными углями для обогрева и освещения зала.",
    effect: "Свет и тепло в комнате; при опрокидывании на врагов — 1d6 урона огнём.",
    flags: { homebrew: "propertyHoldings", furniture: { key: "brazier", renown: 0, bonus: "Свет и тепло · 1d6 огня при опрокидывании" } }
  })
];

/**
 * Внедрить 33 документа «Хроник Континента» (15 контрабанды + 18 мебели) в gear.json.
 * @param {Record<string, object[]>} packs
 * @returns {number}
 */
export function injectCampaignChroniclesPacks(packs) {
  const target = packs.gear;
  if (!Array.isArray(target)) return 0;
  let added = 0;
  const byName = new Map(target.map(d => [d.name, d]));
  for (const doc of [...CONTRABAND_ITEMS, ...FURNITURE_ITEMS]) {
    const existing = byName.get(doc.name);
    if (existing) {
      // Канонический RAW-предмет уже существует (например, «Зеркало желаний»): не скрываем его под homebrew,
      // но аккуратно помечаем флагами contraband / furniture для модулей #2 и #4!
      const srcFlags = doc.flags?.vedmak ?? {};
      existing.flags ??= {};
      existing.flags.vedmak ??= {};
      if (srcFlags.contraband) existing.flags.vedmak.contraband = true;
      if (srcFlags.furniture) existing.flags.vedmak.furniture = structuredClone(srcFlags.furniture);
      added++;
      continue;
    }
    const clone = structuredClone(doc);
    target.push(clone);
    byName.set(doc.name, clone);
    added++;
  }
  return added;
}
