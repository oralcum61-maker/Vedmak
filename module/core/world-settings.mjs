// Слой 1 (ядро инфраструктуры): регистрация системных, клиентских и хоумрул-настроек мира.
// Вынесено из корневого vedmak.mjs, чтобы точка входа оставалась компактным оркестратором.

import { SYSTEM_ID, forgetSetting } from "../util.mjs";
import * as CHARACTER_CFG from "../config/character.mjs";
import { COMBAT_TECH_DEFAULTS } from "../config/combat-techniques.mjs";
import { DEFAULT_MONEY_SETTING } from "../config/money.mjs";
import { BANK_INTEREST_MODES } from "../config/banking.mjs";
import { applyCursor } from "./cursors.mjs";
import { refreshHomebrewActors } from "../features/registry.mjs";

/**
 * Зарегистрировать все настройки и меню системы «Ведьмак: НРИ».
 * Зависимости-классы приложений передаются из vedmak.mjs, чтобы избежать лишних связей ядра с apps/.
 */
export function registerSystemSettings({
  CombatHud,
  SceneNexus,
  CombatTechniquesConfig,
  ContractBoardApp,
  BankApp,
  CurrencyConfig,
  SchoolConfig,
  CleanupApp,
  combatTechniques,
  settlementTemplates
}) {
  const refreshActors = () => game.actors.forEach(a => { a.prepareData(); if (a.sheet?.rendered) a.sheet.render(); });
  const closeApp = id => foundry.applications.instances.get(id)?.close({ animate: false });
  const onChronicleToggle = () => {
    refreshHomebrewActors();
    Hooks.callAll("vedmak.campaignChroniclesChanged");
  };

  game.settings.register(SYSTEM_ID, "booksMonsters", {
    name: "Чудовища из книг",
    hint: "Серебро действует только на проклятых, духов стихий, трупоедов, реликтов, духов и вампиров; метеоритная сталь — на зверей, гибридов, драконидов, инсектоидов и огров.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => game.actors.forEach(a => a.prepareData())
  });
  game.settings.register(SYSTEM_ID, "region", {
    name: "Текущая территория",
    hint: "Где сейчас находятся персонажи — от этого зависит социальный статус рас, ведьмаков и магов. У персонажа можно указать свою территорию.",
    scope: "world", config: true, type: String, default: "north",
    choices: Object.fromEntries(Object.entries(CHARACTER_CFG.REGIONS).map(([k, v]) => [k, v.label])),
    onChange: refreshActors
  });
  game.settings.register(SYSTEM_ID, "mapAutoRegion", {
    name: "Карта Континента: автосмена территории",
    hint: "Когда фишка отряда переходит границу государства в модуле vedmak-map, «Текущая территория» социального статуса обновляется автоматически.",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "monsterExtraAction", {
    name: "НИП: дополнительное действие атаки",
    hint: "Чудовища и НИП могут, как персонажи, атаковать дополнительным действием: 3 Вын и −3 к атаке. По книге у них вместо этого Скорость атаки оружия — включайте по желанию.",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "combatHud", {
    name: "Боевой худ",
    hint: "Пульт внизу экрана: показатели, оружие, защиты, магия, алхимия, действия и состояния того, кем вы играете.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => CombatHud.refresh()
  });
  game.settings.register(SYSTEM_ID, "hudOutOfCombat", {
    name: "Худ вне боя",
    hint: "Показывать худ и вне боя, когда выделен ваш токен: зелья, знаки, навыки и состояния под рукой.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => CombatHud.refresh()
  });
  game.settings.register(SYSTEM_ID, "sceneNexus", {
    name: "Нексус вместо навигации сцен",
    hint: "Слева сверху — бирка «где вы и где игроки» и доска всех мест по папкам с миниатюрами. Выключите, чтобы вернуть полосу сцен Foundry.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => SceneNexus.refresh()
  });
  game.settings.register(SYSTEM_ID, "sceneNexusOpen", { scope: "client", config: false, type: Boolean, default: false, onChange: () => SceneNexus.refresh() });
  game.settings.register(SYSTEM_ID, "sceneNexusFolded", { scope: "client", config: false, type: Array, default: [] });
  game.settings.register(SYSTEM_ID, "combatHudCollapsed", { scope: "client", config: false, type: Boolean, default: false });

  game.settings.register(SYSTEM_ID, "themedCursor", {
    name: "Курсоры системы",
    hint: "Свои курсоры на все случаи: стальной клинок, кромка киновари над тем, что нажимается, латная перчатка для перетаскивания, прицел, песочные часы, курсоры размеров. Выключите, чтобы вернуть обычные.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: value => applyCursor(!!value)
  });
  applyCursor(!!game.settings.get(SYSTEM_ID, "themedCursor"));

  game.settings.register(SYSTEM_ID, "lightGraphics", {
    name: "Облегчённая графика",
    hint: "Убирает фактуры кожи, стали и бумаги из окон, листов и чата: остаются цвета, объём и раскладка. Включите, если интерфейс подтормаживает.",
    scope: "client", config: true, type: Boolean, default: false,
    onChange: value => document.body.classList.toggle("vd-lite", !!value)
  });
  document.body.classList.toggle("vd-lite", !!game.settings.get(SYSTEM_ID, "lightGraphics"));

  const applySheetScale = v => document.body.style.setProperty("--vd-char-scale", String(Number(v) || 1));
  game.settings.register(SYSTEM_ID, "characterSheetScale", {
    name: "Масштаб листа персонажа",
    hint: "Насколько крупно рисуется лист персонажа: 100% — как было, меньше — мельче и окно, и всё внутри. У каждого игрока свой. Открытый лист — переоткройте.",
    scope: "client", config: true, type: Number, default: 1, range: { min: 0.7, max: 1.15, step: 0.05 },
    onChange: v => {
      applySheetScale(v);
      for (const app of foundry.applications.instances.values()) if (app.actor?.type === "character" && app.rendered) app.setPosition(app.scaledPosition?.());
    }
  });
  applySheetScale(game.settings.get(SYSTEM_ID, "characterSheetScale"));

  game.settings.register(SYSTEM_ID, "packFoldersDone", {
    scope: "world", config: false, type: String, default: ""
  });
  game.settings.register(SYSTEM_ID, "adrenaline", {
    name: "Адреналин",
    hint: "Каждый нанесённый крит даёт кость d6 (не больше Тел, «Лес Марибора» ×2). Кость (−10 Вын): +1d6 урона, +1d6 врем. ПЗ на бой или «Второе дыхание» при ПЗ ≤ 0. Сгорает в конце боя.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => {
      game.actors.forEach(a => a.sheet?.rendered && a.sheet.render());
      CombatHud.refresh();
    }
  });

  // --- Хоумрулы и расширения ---
  game.settings.register(SYSTEM_ID, "combatTechniques", {
    name: "Боевые приёмы (хоумрул)",
    hint: "Опциональный свод «Боевые приёмы для НРИ „Ведьмак“»: 56 приёмов (Новичок/Адепт/Эксперт/Школы), реакции, улучшенная борьба, бросок несчастного случая 3d10, правка весов мечей и древкового, обратимая разбивка комплектов ведьмачьей брони.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: value => {
      Promise.resolve(combatTechniques.syncWorldForCombatTechniques(!!value)).finally(refreshHomebrewActors);
    }
  });
  game.settings.register(SYSTEM_ID, "combatTechniquesOpts", {
    scope: "world", config: false, type: Object, default: COMBAT_TECH_DEFAULTS,
    onChange: refreshHomebrewActors
  });
  game.settings.registerMenu(SYSTEM_ID, "combatTechniquesMenu", {
    name: "Боевые приёмы: модули",
    label: "Настроить правила",
    hint: "Тонкая настройка всех 17+ модулей хоумрула «Боевые приёмы», режимов реакций, удушения, изменения позиции и конвертации актёров мира.",
    icon: "fa-solid fa-swords",
    type: CombatTechniquesConfig,
    restricted: true
  });
  game.settings.register(SYSTEM_ID, "critTailsWings", {
    name: "Критические ранения хвоста и крыльев (хоумрул)",
    hint: "Дополнение Spysander Looner: 8 новых критических ранений хвоста и крыльев, 6 таблиц анатомии 2d6 для бестиария, прицельные атаки в крыло/хвост и проверка равновесия Лвк при потере хвоста.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "performanceEnhancing", {
    name: "Расширенная алхимия (хоумрул)",
    hint: "Дополнение Performance Enhancing Supplement: «Кровь» и «Забор крови», 17 противоядий, «Аргентия» и 3 яда для клинка, 12 ведьмачьих эликсиров, 24 отвара с автоматизацией «Трансмутации» СЛ 18 и 56 формул.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: value => {
      refreshHomebrewActors();
      Hooks.callAll("vedmak.performanceEnhancingChanged", !!value);
    }
  });
  game.settings.register(SYSTEM_ID, "peAltBlizzard", {
    name: "Расширенная алхимия: альтернативная «Пурга»",
    hint: "Токсичность 50%: +2 к Реа сразу; +1 за каждый нанесённый крит или «При смерти» цели (до +5) вместо базовых +4 после убийства.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "peAltMaribor", {
    name: "Расширенная алхимия: альтернативный «Лес Марибора»",
    hint: "Токсичность 50%: +30 к Выносливости на 30 мин (не суммируется само с собой; удобно без правил Адреналина).",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "peSplitTrollDecoction", {
    name: "Расширенная алхимия: разделить отвары тролля",
    hint: "«Отвар из тролля» варится из Мутагена тролля (Трансм.: +1d6 ближнего урона), а «Отвар из скального тролля» — из Мутагена скального тролля (Трансм.: +8 ПБ).",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: () => {
      refreshHomebrewActors();
      Hooks.callAll("vedmak.performanceEnhancingChanged");
    }
  });
  game.settings.register(SYSTEM_ID, "peAlcohestism", {
    name: "Расширенная алхимия: «Алкагестизм»",
    hint: "При изготовлении все ведьмачьи эликсиры дополнительно требуют 1 × Крепкий алкоголь (или Алкагест), а все отвары требуют Алкагест вместо Крепкого алкоголя.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "huntersPath", {
    name: "Путь охотника (хоумрул)",
    hint: "Модуль выживания «Путь охотника»: 3-фазный цикл охоты и рыбалки, «Чудовищный поворот» 1d10 со ссылками на бестиарий, приманки («Звериный мускус» +3, «Прикормка» −3 СЛ), таблица разделки 1d10 и «Запах крови» (−2 к Скрытности с сырым мясом).",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: value => {
      if (!value) closeApp("vedmak-hunting");
      refreshHomebrewActors();
      Hooks.callAll("vedmak.huntersPathChanged", !!value);
    }
  });
  game.settings.register(SYSTEM_ID, "verbalOverhaul", {
    name: "Переработка словесного боя (хоумрул)",
    hint: "Хоумрул Spysander Looner: пассивная вторичная защита и пат, 6 приёмов (Подкуп, Пытка, Привести к разуму, Заставить сдать позиции, Помочь союзнику и др.), иммунитеты ведьмаков и Школы Кота, строгий Контраргумент, урон Решительности в физическом бою и Потворства.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "voPhysicalCombat", {
    name: "Словесный бой: словесные действия в физическом бою",
    hint: "Разрешает Дружеские, Враждебные атаки (1 Вын за доп. действие без ответного урона при провале) и Приёмы прямо в бою Foundry.",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "voOneVsOne", {
    name: "Словесный бой: «1 на 1» (ограничение Отпора)",
    hint: "При словесной атаке по нескольким целям суммарный ответный урон от победивших защитников ограничен формулой max + 2 × (победителей − 1) вместо полного урона от каждого.",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "voResolveRecovery", {
    name: "Словесный бой: восстановление Решительности",
    hint: "Определяет, как восстанавливается Решительность после падения до 0 (стойкий штраф −5 к максимуму) и на привале.",
    scope: "world", config: true, type: String, default: "simple5",
    choices: {
      simple5: "Простое (5/день отдыха, −5 при 0 до полного отдыха)",
      off: "Выкл. (восстановление вручную, как в Корнике)",
      fullSleep: "Полный сон (100% за полноценный отдых в безопасности)",
      indulgence: "Только Потворства (кроны/время для снятия усталости духа)"
    },
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "voExpandedHaggling", {
    name: "Словесный бой: расширенный торг в лавках",
    hint: "Добавляет в умные лавки кнопку «Расширенный торг»: СЛ зависит от размера поселения и репутации, а успех меняет процент выкупа/скидки по шаговой таблице.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshHomebrewActors
  });

  // --- Хроники и своды Континента (#1–#6) ---
  game.settings.register(SYSTEM_ID, "diplomatsLedger", {
    name: "Книга дипломата: фракции −100..+100 (хоумрул)",
    hint: "Расширяет вкладку «Фракции» Доски заказов: 32 фракции в 7 группах, шкала −100..+100 (обратимая), преимущества Союзника/Поборника, очередь слухов через Календарь, цепная реакция и проверка узнаваемости 1d10 ≤ Реп.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: onChronicleToggle
  });
  game.settings.register(SYSTEM_ID, "diplomatRumors", {
    scope: "world", config: false, type: Object, default: { list: [] },
    onChange: () => ContractBoardApp.refresh()
  });
  game.settings.register(SYSTEM_ID, "wantedHeat", {
    name: "Дурная слава, розыск и чёрный рынок (хоумрул)",
    hint: "Добавляет вкладку «Розыск» в Доску заказов и индикатор в Экран ведущего: шкала 0..5 (шаг 0,5), реестр улик, аудит безопасности, спавн карателей, 4 действия снижения славы, профиль лавки «Скупщик / Чёрный рынок» (70% / 100% Гавенкары) и 15 предметов контрабанды.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: onChronicleToggle
  });
  game.settings.register(SYSTEM_ID, "wantedState", {
    scope: "world", config: false, type: Object, default: { regions: {} },
    onChange: () => {
      ContractBoardApp.refresh();
      foundry.applications.instances.get("vedmak-gm-screen")?.render({ parts: ["head"] });
      game.actors.forEach(a => a.type === "loot" && a.sheet?.rendered && a.sheet.render());
    }
  });
  game.settings.register(SYSTEM_ID, "medicsLedger", {
    name: "Журнал медика: 21 болезнь и проклятие (хоумрул)",
    hint: "21 болезнь и проклятие как ActiveEffect с автоматикой (Чума Катрионы, Синяя смерть, Ликанавирус в Полнолуние, Чахотка, Алый туман, Бешенство и др.), значки в Экране ведущего, диагностика и тики через Пульс Календаря.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: value => {
      if (!value) closeApp("vedmak-medics-ledger");
      onChronicleToggle();
    }
  });
  game.settings.register(SYSTEM_ID, "medicsHideUndiagnosed", {
    name: "Журнал медика: скрывать название до диагностики",
    hint: "Пока недуг не диагностирован (СЛ 14 или вручную ведущим), игроки видят «Неизвестный недуг» и симптомы; ведущий всегда видит точное название.",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "continentalBank", {
    name: "Континентальный банк (хоумрул)",
    hint: "Счета банков Вивальди, Чианфанелли, Джанкарди и Империи: 16 уровней по 5 валютным таблицам + орены и марки, Кровавая печать, реальные предметы «Чек банка» (0,01 кг), займы, инвестиции, проценты за месяц и шпаргалка Демиплана.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: value => {
      if (!value) closeApp("vedmak-bank");
      onChronicleToggle();
    }
  });
  game.settings.register(SYSTEM_ID, "bankInterestMode", {
    name: "Континентальный банк: режим процентов по вкладам",
    hint: "Во всех режимах заёмные средства и суммы, внесённые внутри месяца, не приносят проценты.",
    scope: "world", config: true, type: String, default: "moderate",
    choices: Object.fromEntries(Object.entries(BANK_INTEREST_MODES).map(([k, v]) => [k, v.label])),
    onChange: () => BankApp.refresh()
  });
  game.settings.register(SYSTEM_ID, "bankLedger", {
    scope: "world", config: false, type: Object, default: { accounts: [] },
    onChange: () => BankApp.refresh()
  });
  game.settings.register(SYSTEM_ID, "propertyHoldings", {
    name: "Владения и недвижимость отряда (хоумрул)",
    hint: "Новый тип актёра «Владение» (16 рангов I–VI, 18 пристроек, 11 укреплений, 6 ловушек, 4 отсека хранения, 18 предметов мебели + Зеркало желаний, персонал, урожай, события 1d10 + РБ, отдых на привале и оплата из Банка).",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: onChronicleToggle
  });
  game.settings.register(SYSTEM_ID, "massCombatSiege", {
    name: "Массовые сражения и осады владений (хоумрул)",
    hint: "Отдельный пошаговый режим «Осада владения» (Общий стол, отряды 100 ПЗ, урон floor(ПЗ/10)d6, AoE ×2, 4 вида осадной техники, аура Вражеского командира, 4 Геройские роли и синхронизация с актёром «Владение»).",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: value => {
      if (!value) closeApp("vedmak-siege");
      onChronicleToggle();
    }
  });

  // --- Бой и автоматизация ---
  game.settings.register(SYSTEM_ID, "groupInitiative", {
    name: "Групповая инициатива",
    hint: "НИП одного вида без игрока-владельца (один источник в бестиарии или одно имя актора) бросают инициативу одним броском и ходят подряд. Ускоряет бой с толпой утопцев или бандитов.",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "autoDefense", {
    name: "Бой: защита НИП сама",
    hint: "Цели без игрока-владельца защищаются сразу лучшим способом: уклонение, блок, парирование или Сопротивление магии — что выше. Игроки выбирают защиту сами.",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "autoDamage", {
    name: "Бой: урон сразу после попадания",
    hint: "Урон бросается без окна: часть тела — из прицеливания или d10, первый тип урона оружия. Укрытие, адреналин и правка урона — если выключить и бросать кнопкой «Урон».",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "autoApply", {
    name: "Бой: применять урон и эффекты сразу",
    hint: "Ведущий применяет урон, эффекты заклинаний и статусы приёмов без кнопки «Применить». Нужен ведущий в игре.",
    scope: "world", config: true, type: Boolean, default: false
  });

  // --- Валюты, школы, сервис и прочие правила ---
  game.settings.register(SYSTEM_ID, "currencies", {
    scope: "world", config: false, type: Object, default: DEFAULT_MONEY_SETTING, onChange: refreshActors
  });
  game.settings.register(SYSTEM_ID, "witcherSchools", {
    scope: "world", config: false, type: Object, default: { list: [] }, onChange: refreshActors
  });
  game.settings.registerMenu(SYSTEM_ID, "witcherSchoolsMenu", {
    name: "Ведьмачьи школы",
    label: "Свои школы",
    hint: "Школы из дополнений (например, «Книги Весемира») или домашние: описание, Энергия, скованность движений, виды атаки без штрафа, поправки к параметрам и навыкам.",
    icon: "fa-solid fa-shield-cat",
    type: SchoolConfig,
    restricted: true
  });
  game.settings.registerMenu(SYSTEM_ID, "currencyMenu", {
    name: "Валюты и обмен",
    label: "Курсы и вес монет",
    hint: "Названия валют, курс к кроне, вес монеты и комиссия менялы. Цены в книгах — в кронах.",
    icon: "fa-solid fa-coins",
    type: CurrencyConfig,
    restricted: true
  });
  game.settings.registerMenu(SYSTEM_ID, "cleanupMenu", {
    name: "Чистка зависших эффектов",
    label: "Найти и снять",
    hint: "Бессрочные регенерации, поддержание заклинаний без заклинателя, вышедшие сроки и раунды вне боя, «Решимость» дуэли — по всем акторам и токенам. Снимается только отмеченное.",
    icon: "fa-solid fa-broom",
    type: CleanupApp,
    restricted: true
  });
  game.settings.register(SYSTEM_ID, "coinWeight", {
    name: "Вес монет",
    hint: "Монеты в кошельке входят в нагрузку: вес одной монеты задаётся в «Валюты и обмен» (по умолчанию 5 г — 200 монет весят килограмм). Домашнее правило: в корнике монеты ничего не весят.",
    scope: "world", config: true, type: Boolean, default: true, onChange: refreshActors
  });
  game.settings.register(SYSTEM_ID, "ammo", {
    name: "Бой: расход боеприпасов",
    hint: "Выстрел из лука или арбалета тратит один боеприпас из снаряжения персонажа: надетый, иначе стандартный, иначе любой. Без боеприпасов выстрелить нельзя. У чудовищ не считается.",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "zones", {
    name: "Зоны заклинаний и бомб на сцене",
    hint: "Конусы и круги ставятся мышью (колесо — поворот, правый клик — отмена), цели — все, кто в зоне. Мгновенная зона исчезает к следующему ходу заклинателя, на N раундов — через N раундов, активная — с концом поддержания.",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "investigation", {
    name: "Расследование",
    hint: "Правило «Журнала ведьмака»: тайны со Сложностью, улики с Запутанностью, Фокус персонажей, помехи. Окно «Расследования» — кнопкой во вкладке журналов и в «Дневнике» персонажа.",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: () => { ui.journal?.render(); game.actors.forEach(a => a.sheet?.rendered && a.sheet.render()); }
  });
  game.settings.register(SYSTEM_ID, "mysteries", {
    scope: "world", config: false, type: Object, default: { list: [] },
    onChange: () => foundry.applications.instances.get("vedmak-investigation")?.render()
  });
  game.settings.register(SYSTEM_ID, "settlementEvents", {
    name: "Поселения: события месяца",
    hint: "Шанс события в конце месяца, %: ярмарка, мор, разбойники, пожар… Правитель решает на листе поселения до следующего хода. 0 — событий нет.",
    scope: "world", config: true, type: Number, default: 40, range: { min: 0, max: 100, step: 5 }
  });
  settlementTemplates.registerTemplateSetting();
  game.settings.register(SYSTEM_ID, "settlementWeekPreview", {
    name: "Поселения: предпросмотр недели",
    hint: "Перед «Неделя прошла» — окно: что изменится на складе и в казне, чего не хватит, что достроится, что будет в конце месяца (по средним броскам).",
    scope: "client", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "settlementNeedsApproval", {
    name: "Поселения: одобрение от нужд",
    hint: "Если за месяц хоть раз не хватило еды или топлива, в конце месяца одобрение падает на 1. Выключено — как в журнале мира: одобрение от нужд сдвигает ведущий.",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "verbalDuel", {
    name: "Словесная дуэль",
    hint: "Подвкладка «Социальный бой» у персонажей и чудовищ: Решительность и действия словесной дуэли. Выключено — во вкладке «Бой» только обычный бой.",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: () => game.actors.forEach(a => a.sheet?.rendered && a.sheet.render())
  });
  game.settings.register(SYSTEM_ID, "contracts", {
    scope: "world", config: false, type: Object, default: { list: [] },
    onChange: () => ContractBoardApp.refresh()
  });
  game.settings.register(SYSTEM_ID, "factions", {
    scope: "world", config: false, type: Object, default: { seeded: false, list: [] },
    onChange: () => {
      ContractBoardApp.refresh();
      BankApp.refresh?.();
      game.actors.forEach(a => a.type === "loot" && a.sheet?.rendered && a.sheet.render());
    }
  });

  // Запомненные значения настроек мира (worldSetting) забываются раньше своих onChange
  for (const [id, cfg] of game.settings.settings) {
    if (cfg.namespace !== SYSTEM_ID || cfg.scope !== "world") continue;
    const onChange = cfg.onChange;
    cfg.onChange = (...args) => { forgetSetting(id.slice(SYSTEM_ID.length + 1)); return onChange?.(...args); };
  }
}
