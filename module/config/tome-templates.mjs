// Библиотека 16 готовых ведьмачьих фолиантов, свитков, каменных табличек и дневников (PLAN 4.368 — Столп 2).
// Каждый шаблон готов к мгновенному созданию и выкладыванию на стол игрокам с антиспойлер-секретами `loreVault`,
// замками обложки, линзой свечи/медальона, вырванными страницами и экслибрисом.

export const TOME_LIBRARY_CATEGORIES = [
  { key: "all",       label: "Все",               icon: "fa-layer-group" },
  { key: "contracts", label: "Заказы и указы",    icon: "fa-scroll" },
  { key: "lore",      label: "Лор и бестиарий",   icon: "fa-book-skull" },
  { key: "mystery",   label: "Тайны и шифры",     icon: "fa-user-secret" },
  { key: "tablets",   label: "Таблички",          icon: "fa-monument" },
  { key: "diaries",   label: "Дневники",          icon: "fa-book-journal-whills" }
];

export const TOME_LIBRARY_TEMPLATES = [
  /* 1 */
  {
    id: "velen-swamp-contract",
    title: "Заказ с доски в Велене: «Чудовище на болоте»",
    category: "contracts",
    format: "scroll",
    variant: "notice",
    preset: "noticeBoard",
    description: "Прибитое ржавым гвоздём веленское объявление от старосты деревни Стежки: пропавший обоз, визг над торфяником и мешочек крон в награду.",
    tags: ["Велен", "заказ", "болото", "гвоздь"],
    config: {
      subtitle: "Деревня Стежки · Награда: 250 крон",
      fontStyle: "scrawl",
      inkColor: "charcoal",
      textSize: "md",
      lighting: "candle",
      startClosed: false,
      wear: { stains: true, ink: true, blood: false, burn: false, fray: true, cracks: false, moss: false }
    },
    pages: [
      {
        name: "ОБЪЯВЛЕНИЕ О НАЙМЕ ВЕДЬМАКА",
        text: `<p><strong>Люди добрые и всякий, кто держит в руках меч!</strong></p>
<p>С последнего новолуния на старой гати за деревней Стежки завелась нечисть. Сперва сгинули два воза с дёгтем, а намедни поутру нашли лишь упряжь да клочья сермяги. Бабы боятся ходить по клюкву, а скотина шарахается от тумана, что стелется от мёртвых ольх.</p>
<p>Кто изведёт тварь и принесёт голову или иной верный знак — тому община соберёт <strong>двести пятьдесят крон</strong> звонкой монетой, мешок муки да бочонок медовухи. Торг уместен, но не сдирайте последнюю шкуру — год выдался голодный.</p>
<p><em>Спрашивать у старосты Мирослава в крайней избе у колодца.</em></p>`,
        pageConfig: {
          dropCap: true,
          marginNote: "Приписано углём сбоку: «Не ходите на гать после заката — в тумане светятся три огонька»."
        }
      }
    ]
  },

  /* 2 */
  {
    id: "kaer-morhen-necrophages",
    title: "Гримуар Каэр Морхена: Трактат о трупоедах",
    category: "lore",
    format: "tome",
    variant: "bestiary",
    preset: "kaerMorhen",
    description: "Полевой бестиарий Школы Волка с экслибрисом, тактикой против гулей и утопцев и вырванным третьим листом для квеста на поиск утраченной страницы.",
    tags: ["Каэр Морхен", "бестиарий", "трупоеды", "вырванный лист"],
    config: {
      subtitle: "Архив Школы Волка · Записи Весемира",
      fontStyle: "book",
      inkColor: "sepia",
      clasp: "iron",
      sealCrest: "wolf",
      sealColor: "crimson",
      bookmarkColor: "crimson",
      startClosed: true,
      frontispiece: {
        enabled: true,
        owner: "Архив крепости Каэр Морхен",
        year: "1234",
        quote: "Серебро режет плоть чудовища, но от дурной смерти спасает лишь знание его повадок."
      },
      wear: { stains: true, ink: true, blood: true, burn: false, fray: true, cracks: false, moss: false }
    },
    pages: [
      {
        name: "Глава I. Гули и альгули",
        text: `<p>После всякой большой битвы на полях пируют трупоеды. Одинокий гуль труслив и бросается на раненых, но в стае они рвут даже латника. Старайся перебивать сухожилия и не давай им обходить со спины.</p>
<p><strong>Подготовка:</strong> обильно смажь серебряный клинок <em>маслом против трупоедов</em>. Альгуль в ярости выпускает костяные шипы вдоль хребта — в этот миг не руби его в лоб, сначала сбей стойку Знаком Аксий.</p>`,
        pageConfig: {
          dropCap: true,
          marginNote: "Проверено под Содденом: кровь альгуля едкая, береги глаза."
        }
      },
      {
        name: "Глава II. Утопцы и водяные бабы",
        text: `<p>Утопцы тянут добычу на глубину и держатся у гнилых заводей. Водяная баба куда хитрее: швыряет в лицо тину, чтобы ослепить ведьмака, а затем ныряет под ил.</p>
<p><strong>Тактика:</strong> держись сухого берега, жги гнёзда Игни и не трать ласточку зря — держи под рукой <em>Пурга</em> или <em>Чёрную кровь</em>.</p>`,
        pageConfig: {
          dropCap: true,
          stamp: { key: "kaerMorhen", color: "crimson", angle: -10 }
        }
      },
      {
        name: "Глава III. Кладбищенская баба и туманники",
        text: `<p>Кладбищенская баба отсекает жертве язык и копит трофеи в склепах. Её удар с разворота сбивает щит, но сразу после выпада она на мгновение открывает шею — руби без промедления или ставь ловушку Ирден.</p>
<p>Туманника выдаёт запах сырой плесени и рябь воздуха за шаг до удара. Бомба <em>Лунная пыль</em> лишает его способности растворяться в мареве.</p>`,
        pageConfig: {
          torn: true,
          dropCap: true,
          marginNote: "Лист вырван наспех — в переплёте осталась лишь полоска пергамента."
        }
      }
    ]
  },

  /* 3 */
  {
    id: "oxenfurt-alchemist-diary",
    title: "Дневник пропавшего алхимика из Оксенфурта",
    category: "mystery",
    format: "diary",
    variant: "medicsLog",
    preset: "medicsLedger",
    description: "Тетрадь магистра Альбрехта с безобидными рецептами и страницей тайных чернил, которые проявляются под линзой свечи или ведьмачьего медальона.",
    tags: ["Оксенфурт", "алхимия", "линза", "тайные чернила"],
    config: {
      subtitle: "Магистр Альбрехт фон Гросс · 1271",
      fontStyle: "handwriting",
      inkColor: "sepia",
      clasp: "strap",
      sealCrest: "redania",
      sealColor: "emerald",
      startClosed: true,
      wear: { stains: true, ink: true, blood: false, burn: true, fray: true, cracks: false, moss: false }
    },
    pages: [
      {
        name: "Опыт VII. Перегонка Ребиса",
        text: `<p><em>14-й день Бирке.</em> Декан вновь потребовал отчёт о расходе ртути и белой чайки. На вид — пустая формальность, однако его писарь слишком долго разглядывал мои реторты и склянку с вишневой настойкой.</p>
<p>Перегнал три унции Ребиса через золу омелы. Раствор вышел чистым, без осадка. Остаток спрятал в стенной нише за шкафом с гербариями.</p>`,
        pageConfig: {
          dropCap: false,
          marginNote: "На полях лёгкий кислый запах лимонного сока и уксуса."
        }
      },
      {
        name: "Пустой на вид лист с рецептом отвара",
        text: `<p><em>Обычный отвар от лихорадки:</em> две щепоти ласточкиной травы, толчёный корень дягиля, ложка мёда на кружку кипятка. Принимать на ночь, укрывшись овчиной.</p>`,
        pageConfig: {
          dropCap: false,
          gate: {
            enabled: true,
            kind: "hiddenInk",
            skill: "awareness",
            dc: 15,
            autoSkillMin: 0,
            revealLens: true,
            publicHint: "Бумага странно пахнет уксусом и жжёным сахаром — поднесите свечу или проверьте Внимание.",
            lensHint: "Тёплое пламя свечи проявляет рыжие строки между рецептом отвара."
          }
        },
        secret: `<p><strong>Если ты читаешь эти строки — меня уже нет в живых.</strong></p>
<p>Ректора отравил не несчастный случай в лаборатории, а сам декан Хенрик, подмешавший в его кубок вытяжку из бледной поганки. Оригинал заказа с печатью реданской разведки и ключ от подвала под башней лежат под третьей плиткой у камина в моей каморке.</p>
<p><em>Не верь страже на мосту — они куплены.</em></p>`
      }
    ]
  },

  /* 4 */
  {
    id: "dol-blathanna-stele",
    title: "Стела Aen Seidhe из руин Дол Блатанна",
    category: "tablets",
    format: "tablet",
    variant: "elvenStele",
    preset: "elvenStele",
    description: "Покрытая мхом сланцевая плита со стихами на Старшей Речи и скрытым переводом в loreVault (авто-перевод при высоком навыке Старшей Речи).",
    tags: ["Aen Seidhe", "Старшая Речь", "стела", "Дол Блатанна"],
    config: {
      subtitle: "Руины Шаэрраведда · Древний сланец",
      fontStyle: "runic",
      inkColor: "emerald",
      textAlign: "center",
      lighting: "moonlight",
      startClosed: false,
      wear: { stains: false, ink: false, blood: false, burn: false, fray: false, cracks: true, moss: true }
    },
    pages: [
      {
        name: "Надпись Белой Розы",
        text: `<p><em>Shaerrawedd… Aen Seidhe caelm evellienn.<br>Bloede arss, va fail, Gwynbleidd, aenye a'baeth.<br>Elen, Lara, Tedd Deireadh — tor zireael.</em></p>`,
        pageConfig: {
          dropCap: false,
          gate: {
            enabled: true,
            kind: "language",
            skill: "langElder",
            dc: 16,
            autoSkillMin: 6,
            publicHint: "Высокое наречие Старшей Речи (Aen Seidhe). Знаток языка прочтёт без броска."
          }
        },
        secret: `<p><strong>Перевод с высокой Старшей Речи:</strong></p>
<p>«Здесь, под корнями белых роз, сокрыт покой последнего круга Знающих. Когда солнце коснётся разбитой арки на рассвете Беллетэйна, поверни каменный лист на запад — и откроется спуск к источнику Силы.</p>
<p>Но берегись: тот, кто ступит вниз с железом в руке и злобой в сердце, разбудит стража корней, не знающего пощады».</p>`
      }
    ]
  },

  /* 5 */
  {
    id: "nilfgaard-black-dispatch",
    title: "Нильфгаардская депеша с чёрным сургучом",
    category: "mystery",
    format: "scroll",
    variant: "decree",
    preset: "nilfgaardDecree",
    description: "Запечатанное чёрным солнцем имперское предписание: на первом листе — скучная накладная на фураж, на втором — военный шифр в loreVault.",
    tags: ["Нильфгаард", "сургуч", "шифр", "разведка"],
    config: {
      subtitle: "Канцелярия Группы армий «Центр» · Вскрыть лично",
      fontStyle: "chancery",
      inkColor: "charcoal",
      sealCrest: "nilfgaard",
      sealColor: "black",
      bookmarkColor: "gold",
      startClosed: true,
      wear: { stains: false, ink: false, blood: false, burn: false, fray: false, cracks: false, moss: false }
    },
    pages: [
      {
        name: "Ведомость № 418-Б о фураже",
        text: `<p><strong>Именем Его Императорского Величества Эмгыра вар Эмрейса</strong></p>
<p>Предписывается интенданту переправы отпустить обозу седьмой кавалерийской хоругви сорок мешков овса, двенадцать бочек солонины и тридцать подков с гвоздями под расписку квартирмейстера.</p>
<p><em>Заверенная копия хранится в походном штабе.</em></p>`,
        pageConfig: {
          dropCap: false,
          marginNote: "На обороте проставлены непонятные столбцы цифр и литер."
        }
      },
      {
        name: "Шифрованное приложение «Чёрное Солнце»",
        text: `<p><code>IV-12 · IX-04 · II-19 · VII-08 · XI-03<br>КЛ-44 · СОЛ-09 · ПЕР-17 · ВРГ-02</code></p>`,
        pageConfig: {
          dropCap: false,
          gate: {
            enabled: true,
            kind: "cipher",
            skill: "deduction",
            dc: 17,
            autoSkillMin: 0,
            publicHint: "Армейский перестановочный шифр Нильфгаарда (проверка Дедукции)."
          }
        },
        secret: `<p><strong>Расшифровка депеши:</strong></p>
<p>«Агент <em>Сорока</em> в совете бургомистра подтвердил готовность открыть южную калитку в ночь на четвёртый день после ярмарки. Оплата — 800 флоренов золотом — оставлена в дупле старого вяза у мельницы.</p>
<p>В случае провала — ликвидировать связного и сжечь списки перебежчиков».</p>`
      }
    ]
  },

  /* 6 */
  {
    id: "lodge-forbidden-ritual",
    title: "Гримуар Ложи чародеек: Запретный ритуал",
    category: "mystery",
    format: "tome",
    variant: "forbidden",
    preset: "tomeOfChaos",
    description: "Запертый на магический замок и кодовое слово гримуар со штампом «ЗАПРЕЩЕНО» и рунической тайной о цене ритуала Зеркального Порога.",
    tags: ["Ложа", "замок", "пароль", "ритуал", "линза"],
    config: {
      subtitle: "Свод Круга · Хранить под печатью",
      fontStyle: "uncial",
      inkColor: "amethyst",
      lighting: "torch",
      clasp: "silver",
      sealCrest: "lodge",
      sealColor: "violet",
      bookmarkColor: "plum",
      startClosed: true,
      coverLock: {
        enabled: true,
        mode: "both",
        skill: "spellCasting",
        dc: 18,
        hint: "Серебряный замок отзывается на слово Старшей Речи, означающее «огонь» (Aenye), либо на Сотворение заклинаний."
      },
      wear: { stains: true, ink: true, blood: true, burn: true, fray: true, cracks: false, moss: false }
    },
    coverPassphrase: "Aenye",
    pages: [
      {
        name: "Ритуал Зеркального Порога",
        text: `<p>Чтобы перешагнуть из одной комнаты в другую сквозь гладь полированного серебра без стационарного портала, начерти двойной круг толчёным жемчугом и сажей папоротника. Зажги четыре восковые свечи по сторонам света и не смотри в собственное отражение дольше трёх ударов сердца.</p>
<p><strong>Компоненты:</strong> унция пятого элемента, зеркало без трещин, капля крови призывателя.</p>`,
        pageConfig: {
          dropCap: true,
          stamp: { key: "forbidden", color: "crimson", angle: -12 },
          marginNote: "Пометка алыми чернилами: «Двое учениц Аретузы не вернулись из-за стекла»."
        }
      },
      {
        name: "Цена Источника",
        text: `<p><em>Между строками мерцают фиолетовые сигилы, ускользающие от обычного взгляда.</em></p>`,
        pageConfig: {
          dropCap: false,
          gate: {
            enabled: true,
            kind: "runes",
            skill: "ritualCrafting",
            dc: 18,
            autoSkillMin: 0,
            revealLens: true,
            publicHint: "Древние руны Хаоса: нужна проверка Проведения ритуалов или взгляд сквозь линзу медальона.",
            lensHint: "Руны вспыхивают холодным светом, складываясь в предостережение."
          }
        },
        secret: `<p><strong>Истинное предупреждение Ложи:</strong></p>
<p>Зеркальный Порог ведёт не напрямую сквозь пространство, а через край межмировой пустоты. Всякий, кто открывает проход дважды за одну луну, оставляет за собой «двойника» — тень, что помнит все его тайны и однажды постучится с той стороны стекла.</p>`
      }
    ]
  },

  /* 7 */
  {
    id: "eternal-fire-decree",
    title: "Указ Вечного Огня о конфискации",
    category: "contracts",
    format: "scroll",
    variant: "decree",
    preset: "royalLetter",
    description: "Торжественное предписание Храмовой стражи с алой сургучной печатью и штампом «ВЕЧНЫЙ ОГОНЬ» об изъятии имущества подозреваемых в ереси.",
    tags: ["Вечный Огонь", "Новиград", "указ", "штамп"],
    config: {
      subtitle: "Храмовый остров · Вольный город Новиград",
      fontStyle: "chancery",
      inkColor: "charcoal",
      sealCrest: "novigrad",
      sealColor: "crimson",
      bookmarkColor: "crimson",
      startClosed: true,
      wear: { stains: true, ink: false, blood: false, burn: true, fray: true, cracks: false, moss: false }
    },
    pages: [
      {
        name: "Предписание об изъятии и опечатывании",
        text: `<p><strong>Во имя Пламени, очищающего скверну и ложь!</strong></p>
<p>На основании дознания Охотников за колдуньями и свидетельств благочестивых горожан повелевается немедленно опечатать лавку, погреба и личные бумаги означенного лица, а всякие подозрительные гримуары, зелья и нелюдские поделки предать суду на Храмовом острове.</p>
<p>Всякий, кто укроет беглеца либо примет на хранение его казну, подлежит равной каре и очистительному костру.</p>
<p><em>Подписано канцелярией иерарха. Исполнить безотлагательно.</em></p>`,
        pageConfig: {
          dropCap: true,
          stamp: { key: "eternalFire", color: "crimson", angle: -9 },
          marginNote: "Заметка судебного пристава: «Обыск назначен на рассвет — если успеете вынести сундук, уходите через канализацию»."
        }
      }
    ]
  },

  /* 8 */
  {
    id: "mahakam-runic-slab",
    title: "Махакамская руническая плита",
    category: "tablets",
    format: "tablet",
    variant: "mahakamSlab",
    preset: "mahakamPlate",
    description: "Восьмигранная базальтовая плита кузнецов Горы Карбон с краснолюдскими рунами и тайным переводом прохода через старые штольни в loreVault.",
    tags: ["Махакам", "краснолюды", "руны", "табличка"],
    config: {
      subtitle: "Глубокие штольни Горы Карбон",
      fontStyle: "runic",
      inkColor: "gold",
      textAlign: "center",
      lighting: "torch",
      sealCrest: "mahakam",
      startClosed: false,
      wear: { stains: false, ink: false, blood: false, burn: true, fray: false, cracks: true, moss: false }
    },
    pages: [
      {
        name: "Клятва Горного Клана",
        text: `<p><em>ᚲᚺᚨᛉᚨᛞ · ᛗᚨᚺᚨᚲᚨᛗ · ᛞᚺᛟᛁᚾᛖ ᛊᚲᛟᚱᛈ<br>Гром кузни не смолкнет, покуда стоит Карбон.</em></p>`,
        pageConfig: {
          dropCap: false,
          gate: {
            enabled: true,
            kind: "language",
            skill: "langDwarven",
            dc: 16,
            autoSkillMin: 6,
            publicHint: "Руническая вязь махакамских горняков (краснолюдский язык)."
          }
        },
        secret: `<p><strong>Перевод с махакамских рун:</strong></p>
<p>«Братья по молоту! Когда нижняя жила обвалилась и выпустила ядовитый газ, мы завалили главный ход. Запасной лаз скрыт за наковальней мастера Барклая: нажми трижды на зубило с клеймом дубового листа.</p>
<p>За дверью осталась сталь гномьей закалки и сундук с метеоритной рудой. Не оставляйте её тварям из темноты!»</p>`
      }
    ]
  },

  /* 9 */
  {
    id: "ofir-merchant-tablet",
    title: "Офирская глиняная табличка купца",
    category: "tablets",
    format: "tablet",
    variant: "ofirClay",
    preset: "ofirClay",
    description: "Обожжённая клинописная табличка заморского каравана: на лицевой стороне — учёт шафрана и шёлка, на обороте — зашифрованный маршрут контрабанды.",
    tags: ["Офир", "торговля", "контрабанда", "глина"],
    config: {
      subtitle: "Заморский караван · Обожжённая глина",
      fontStyle: "uncial",
      inkColor: "sepia",
      lighting: "candle",
      startClosed: false,
      wear: { stains: true, ink: false, blood: false, burn: false, fray: true, cracks: true, moss: false }
    },
    pages: [
      {
        name: "Лицевая сторона: Опись пряностей",
        text: `<p>Отгружено с корабля «Жемчужина юга» в порт Новиграда:</p>
<ul><li>Двенадцать амфор масла миндального и шафрана — 420 крон;</li>
<li>Восемь тюков крашеного шёлка — 640 крон;</li>
<li>Четыре ларца благовонных смол и лазурита — 380 крон.</li></ul>
<p><em>Пошлина уплачена сполна сборщику у Рыбного причала.</em></p>`,
        pageConfig: {
          dropCap: false,
          marginNote: "Углы таблички испещрены странными купеческими насечками."
        }
      },
      {
        name: "Оборотная сторона: Купеческие зарубки",
        text: `<p><em>Шесть рядов клинописных чисел и условных знаков пристани, не совпадающих с таможенной описью.</em></p>`,
        pageConfig: {
          dropCap: false,
          gate: {
            enabled: true,
            kind: "cipher",
            skill: "business",
            dc: 15,
            autoSkillMin: 0,
            publicHint: "Тайная бухгалтерия заморских менял (проверка Торговли)."
          }
        },
        secret: `<p><strong>Тайный маршрут контрабанды:</strong></p>
<p>Под двойным дном бочек с миндальным маслом провезены <em>три флакона зерриканского пороха</em> и <em>семь двимеритовых слитков</em>. Выгрузка в третью ночь убывающей луны в бухте за разбитым маяком; покупатель назовётся именем «Амир из Зангевера» и предъявит половину золотого динара.</p>`
      }
    ]
  },

  /* 10 */
  {
    id: "ancient-crypt-epitaph",
    title: "Мраморная эпитафия из древнего склепа",
    category: "tablets",
    format: "tablet",
    variant: "marbleTomb",
    preset: "marbleEpitaph",
    description: "Треснувшая надгробная плита безымянного кургана с поэтической загадкой трёх стражей, открывающей потайной саркофаг.",
    tags: ["склеп", "загадка", "мрамор", "курган"],
    config: {
      subtitle: "Безымянный курган у старого тракта",
      fontStyle: "runic",
      inkColor: "charcoal",
      textAlign: "center",
      lighting: "moonlight",
      startClosed: false,
      wear: { stains: true, ink: false, blood: false, burn: false, fray: false, cracks: true, moss: true }
    },
    pages: [
      {
        name: "Загадка трёх стражей",
        text: `<p><em>Путник, тревожащий прах рыцарей Чёрного Ручья,<br>склони голову и прочти три клятвы порога:</em></p>
<p>Первый держит <strong>сталь</strong> — но боится не клинка, а тишины.<br>
Второй держит <strong>чашу</strong> — но жаждет не вина, а чистой воды.<br>
Третий держит <strong>факел</strong> — но пропустит лишь того, кто шагнёт во тьму.</p>
<p><em>Погаси пламя у третьего, наполни кубок второго, вложи меч в ножны пред первым — и камень отступит.</em></p>`,
        pageConfig: {
          dropCap: false,
          marginNote: "Внизу выцарапано ножом грабителя: «Не трогайте чашу кровью — оживают статуи!»"
        }
      }
    ]
  },

  /* 11 */
  {
    id: "skellige-whalebone-saga",
    title: "Китовая кость скальда Скеллиге",
    category: "tablets",
    format: "tablet",
    variant: "boneScrimshaw",
    preset: "skelligeBone",
    description: "Резная пластина из выбеленной кости левиафана с песней скальда о проклятом Чёрном Драккаре и затонувшем рифе у Ард Скеллига.",
    tags: ["Скеллиге", "сага", "кость", "море"],
    config: {
      subtitle: "Острова Скеллиге · Резьба по китовому усу",
      fontStyle: "runic",
      inkColor: "sepia",
      textAlign: "center",
      lighting: "moonlight",
      sealCrest: "skellige",
      startClosed: false,
      wear: { stains: true, ink: false, blood: false, burn: false, fray: true, cracks: true, moss: false }
    },
    pages: [
      {
        name: "Песнь о Чёрном Драккаре",
        text: `<p><em>Слушай, воин, пока ветер с севера поёт в снастях!</em></p>
<p>Ярл Хальвдан Кровавый Весло поклялся богине Фрейе вернуться с юга с золотом, но нарушил клятву и сжёг святилище у мыса. Тогда море встало стеной, и Чёрный Драккар ушёл под волну меж Зубов Кракена, в трёх милях к западу от маяка Эльдберга.</p>
<p>В штормовую ночь слышно, как мёртвые гребцы бьют вёслами по пене, а на корме всё ещё лежит топор ярла — <em>Волнорез</em>, кованный из метеоритного железа. Забрать его сможет лишь тот, кто бросит в воду серебряную гривну и выдержит поединок с призраком капитана.</p>`,
        pageConfig: {
          dropCap: false,
          marginNote: "На краю кости вырезана грубая карта пролива и три скалы."
        }
      }
    ]
  },

  /* 12 */
  {
    id: "party-field-journal",
    title: "Полевой дневник отряда",
    category: "diaries",
    format: "diary",
    variant: "witcherField",
    preset: "witcherDiary",
    description: "Общая дорожная книга отряда с включённой записью для игроков (`allowPlayerWrite`): каждый участник может добавлять страницы, вести учёт долгов и улик.",
    tags: ["дневник игроков", "хроника", "отряд", "запись"],
    config: {
      subtitle: "Хроника Большака · Общие записи отряда",
      fontStyle: "scrawl",
      inkColor: "sepia",
      lighting: "candle",
      sealCrest: "eye",
      sealColor: "crimson",
      bookmarkColor: "crimson",
      startClosed: false,
      allowPlayerNotes: true,
      allowPlayerWrite: true,
      frontispiece: {
        enabled: true,
        owner: "Отряд на Большаке",
        year: "1272",
        quote: "Записывай имена тех, кому должен, и дважды — тех, кто должен тебе."
      },
      wear: { stains: true, ink: false, blood: false, burn: false, fray: true, cracks: false, moss: false }
    },
    pages: [
      {
        name: "Памятка путника",
        text: `<p>Этот дневник открыт для всего отряда. Любой игрок может нажать кнопку <strong>«+ Страница»</strong> или <strong>«Править»</strong> на развороте, чтобы вносить путевые заметки, имена встреченных НИП, долги, слухи и зацепки.</p>
<p>Используйте шёлковую закладку, чтобы отмечать текущую главу приключения, и пометки на полях для быстрых замечаний.</p>`,
        pageConfig: { dropCap: false }
      },
      {
        name: "Долги, слухи и зацепки",
        text: `<p><strong>Кто нам должен:</strong></p>
<ul><li>—</li></ul>
<p><strong>Незавершённые дела и слухи из таверн:</strong></p>
<ul><li>—</li></ul>
<p><strong>Спрятанные тайники и припасы:</strong></p>
<ul><li>—</li></ul>`,
        pageConfig: { dropCap: false }
      }
    ]
  },

  /* 13 */
  {
    id: "blue-stripes-scout-notes",
    title: "Записки разведчика Синих Полосок",
    category: "diaries",
    format: "diary",
    variant: "travelerNotes",
    preset: "bardNotebook",
    description: "Перевязанная бечёвкой полевая папка темерского лазутчика со сводкой караулов и зашифрованным донесением о явке партизан.",
    tags: ["Темерия", "Синие Полоски", "разведка", "шифр"],
    config: {
      subtitle: "Особый отряд Темерии · Полевая сводка",
      fontStyle: "scrawl",
      inkColor: "charcoal",
      clasp: "twine",
      sealCrest: "temeria",
      sealColor: "gold",
      bookmarkColor: "indigo",
      startClosed: true,
      wear: { stains: true, ink: true, blood: false, burn: false, fray: true, cracks: false, moss: false }
    },
    pages: [
      {
        name: "Наблюдение за переправой",
        text: `<p><em>Третий день в кустах у брода.</em> Караул у моста меняется дважды: на заре и с первым колоколом после полуночи. Десятник пьёт дешёвую водку с лодочником и редко проверяет посты со стороны мельничной запруды.</p>
<p>Вчера прошли три крытых фургона под охраной чёрных всадников — везли окованные ящики, кони проседали по щиколотку. Направлялись в сторону старой заставы.</p>`,
        pageConfig: {
          dropCap: false,
          marginNote: "Если накроют — рвать второй лист и жечь!"
        }
      },
      {
        name: "Условная записка для Вернона",
        text: `<p><em>«Тётушка просила передать: синие ленты выцвели на дожде, три петуха пропели у дуба, а мельник просит вернуть долг до субботы».</em></p>`,
        pageConfig: {
          dropCap: false,
          gate: {
            enabled: true,
            kind: "cipher",
            skill: "deduction",
            dc: 16,
            autoSkillMin: 0,
            publicHint: "Невинное письмо родне на деле — условный код Синих Полосок (Дедукция)."
          }
        },
        secret: `<p><strong>Расшифровка условного кода:</strong></p>
<p>«Старая явка в городе раскрыта — среди связных завёлся предатель. Сбор уцелевших бойцов — три ночи подряд у поваленного дуба за бродом. Пароль: <em>«За лилии»</em>, отзыв: <em>«Пока живы»</em>. Схрон с арбалетами и взрывчаткой перенесён под помост разрушенной мельницы».</p>`
      }
    ]
  },

  /* 14 */
  {
    id: "herbalist-forgotten-mutagen",
    title: "Рецептурник травника: Забытый мутаген",
    category: "lore",
    format: "diary",
    variant: "medicsLog",
    preset: "medicsLedger",
    description: "Потёртая зелёная тетрадь лесного знахаря с заметками о редких травах Континента и рискованной вытяжке из ядовитых желёз чудовищ.",
    tags: ["травник", "алхимия", "мутаген", "рецепты"],
    config: {
      subtitle: "Тетрадь старого знахаря с тракта",
      fontStyle: "handwriting",
      inkColor: "emerald",
      clasp: "strap",
      sealCrest: "generic",
      sealColor: "emerald",
      bookmarkColor: "emerald",
      startClosed: true,
      wear: { stains: true, ink: true, blood: false, burn: false, fray: true, cracks: false, moss: true }
    },
    pages: [
      {
        name: "Сбор трав на убывающей луне",
        text: `<p><strong>Белая мирта</strong> теряет силу, коли рвать её железным серпом — бери костяной нож и суши в тени под стрехой. <strong>Ласточкину траву</strong> ищи близ старых пепелищ, где земля помнит золу.</p>
<p>Особо ценна <em>синяя плесень с перекрёстка</em>: смешанная с растолчённым волчьим лыком, она снимает судороги от яда виверны и проясняет взгляд в ночном дозоре.</p>`,
        pageConfig: {
          dropCap: true,
          marginNote: "На один флакон — ровно три лепестка, четвертый вызовет кровавую рвоту!"
        }
      },
      {
        name: "Вытяжка из желёз болотницы",
        text: `<p>Если смешать очищенный сок ядовитых желёз с двумя мерами Квебрит, каплей Вермилиона и золой полыни, а затем выдержать трое суток в холодном ключе — выйдет густой янтарный эликсир.</p>
<p>Ведьмаки называют его <strong>«Забытым мутагеном»</strong>: на час он обостряет слух и реакцию сверх меры, но обычного человека способен свести с ума лихорадкой. Хранить строго в тёмном стекле.</p>`,
        pageConfig: {
          dropCap: true,
          marginNote: "ГМ: можно использовать как зацепку для редкого алхимического чертежа."
        }
      }
    ]
  },

  /* 15 */
  {
    id: "royal-safe-conduct",
    title: "Охранная грамота чародея / двора",
    category: "contracts",
    format: "scroll",
    variant: "scrollRoll",
    preset: "ancientScroll",
    description: "Торжественная подорожная на резных валиках с золочёным сургучом и штампом «ОДОБРЕНО», открывающая проезд через заставы и порты.",
    tags: ["грамота", "пропуск", "двор", "печать"],
    config: {
      subtitle: "Повелением Двора и Советников",
      fontStyle: "chancery",
      inkColor: "sepia",
      sealCrest: "temeria",
      sealColor: "gold",
      bookmarkColor: "gold",
      startClosed: true,
      wear: { stains: false, ink: false, blood: false, burn: false, fray: true, cracks: false, moss: false }
    },
    pages: [
      {
        name: "Подорожная и охранная грамота",
        text: `<p><strong>Всем старостам, комендантам застав, мытарям и капитанам стражи!</strong></p>
<p>Сим удостоверяется, что предъявитель сего свитка и спутники его следуют по особому поручению двора и находятся под высокой охраной. Предписывается пропускать их через мосты, заставы и городские ворота беспрепятственно, освобождать от дорожных поборов и оказывать посильную помощь подводами и ночлегом.</p>
<p>Всякий, кто чинит препятствие предъявителю грамоты, ответит перед королевским судом по всей строгости закона.</p>
<p><em>Скреплено большой печатью канцелярии. Действительно до конца текущего сезона.</em></p>`,
        pageConfig: {
          dropCap: true,
          stamp: { key: "approved", color: "gold", angle: -8 }
        }
      }
    ]
  },

  /* 16 */
  {
    id: "vivaldi-forged-note",
    title: "Поддельная расписка банка Вивальди",
    category: "mystery",
    format: "scroll",
    variant: "royalLetter",
    preset: "royalLetter",
    description: "Вексель на 1 200 крон с печатью «ПОДДЕЛКА» и скрытым водяным знаком мастера-фальшивомонетчика, проявляемым под линзой или проверкой Подделывания.",
    tags: ["банк Вивальди", "подделка", "вексель", "линза"],
    config: {
      subtitle: "Вексель № 884 · Вольный город Новиград",
      fontStyle: "chancery",
      inkColor: "sepia",
      sealCrest: "novigrad",
      sealColor: "gold",
      bookmarkColor: "gold",
      startClosed: true,
      wear: { stains: true, ink: true, blood: false, burn: false, fray: true, cracks: false, moss: false }
    },
    pages: [
      {
        name: "Долговой вексель на 1 200 крон",
        text: `<p><strong>Банкирский дом Вивальди — Предъявительская расписка</strong></p>
<p>Настоящим удостоверяется, что контора банка обязуется выплатить предъявителю сего векселя сумму в <strong>одну тысячу двести новиградских крон</strong> полновесной монетой за вычетом обычной комиссии менялы.</p>
<p><em>Заверено подписью старшего клерка и оттиском золотого клейма конторы на площади Иерарха.</em></p>`,
        pageConfig: {
          dropCap: false,
          stamp: { key: "forgery", color: "crimson", angle: -14 },
          gate: {
            enabled: true,
            kind: "hiddenInk",
            skill: "forgery",
            dc: 16,
            autoSkillMin: 0,
            revealLens: true,
            publicHint: "Бумага безупречна, но водяной знак смещён на волосок — присмотритесь под линзой или проверьте Подделывание.",
            lensHint: "При косом свете проступает крошечная игла — личная метка подпольного гравёра."
          }
        },
        secret: `<p><strong>След фальшивомонетчика:</strong></p>
<p>В правом нижнем завитке герба спрятан крошечный знак <em>«Змеиная игла»</em> — личное клеймо бывшего гравёра монетного двора <strong>Каспера Щуки</strong>, что держит мастерскую в подвале под лавкой красильщика в доках Новиграда.</p>
<p>Чернила свежие, им не больше трёх дней: партию таких векселей заказал купец, собирающийся бежать на корабле в Ковир.</p>`
      }
    ]
  }
];
