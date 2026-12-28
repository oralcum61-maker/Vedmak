// Слой 1 (ядро инфраструктуры): регистрация системных, клиентских и хоумрул-настроек мира.
// Вынесено из корневого vedmak.mjs, чтобы точка входа оставалась компактным оркестратором.

import { SYSTEM_ID, forgetSetting } from "../util.mjs";
import * as CHARACTER_CFG from "../config/character.mjs";
import { COMBAT_TECH_DEFAULTS } from "../config/combat-techniques.mjs";
import { HUNT_SETTINGS_DEFAULTS } from "../config/hunters-path-core.mjs";
import { DEFAULT_MONEY_SETTING } from "../config/money.mjs";
import { applyCursor } from "./cursors.mjs";
import { refreshHomebrewActors } from "../features/registry.mjs";
import { applyCustomWantedRegions } from "../map/continent-geo.mjs";

/**
 * Зарегистрировать все настройки и меню системы «Ведьмак: НРИ».
 * Зависимости-классы приложений передаются из vedmak.mjs, чтобы избежать лишних связей ядра с apps/.
 */
export function registerSystemSettings({
  CombatHud,
  SceneNexus,
  CombatTechniquesConfig,
  HuntingConfig,
  CurrencyConfig,
  SchoolConfig,
  CleanupApp,
  combatTechniques,
  settlementTemplates
}) {
  let actorsRaf = 0;
  let actorsPrepPending = false;
  let charStatsRaf = 0;
  let lootCharRaf = 0;
  const scheduleActors = (prepare = true) => {
    if (prepare) actorsPrepPending = true;
    if (actorsRaf) return;
    actorsRaf = requestAnimationFrame(() => {
      actorsRaf = 0;
      const doPrep = actorsPrepPending;
      actorsPrepPending = false;
      game.actors.forEach(a => {
        if (doPrep) a.prepareData();
        if (a.sheet?.rendered) a.sheet.render();
      });
    });
  };
  const scheduleCharStats = () => {
    if (charStatsRaf) return;
    charStatsRaf = requestAnimationFrame(() => {
      charStatsRaf = 0;
      game.actors.forEach(a => { if (a.type === "character" && a.sheet?.rendered) a.sheet.render({ parts: ["stats"] }); });
    });
  };
  const scheduleLootAndChars = () => {
    if (lootCharRaf) return;
    lootCharRaf = requestAnimationFrame(() => {
      lootCharRaf = 0;
      game.actors.forEach(a => {
        if (!a.sheet?.rendered) return;
        if (a.type === "loot") a.sheet.render();
        else if (a.type === "character") a.sheet.render({ parts: ["stats"] });
      });
    });
  };
  const refreshActors = () => scheduleActors(true);
  const refreshApp = id => foundry.applications.instances.get(id)?.render();
  const closeApp = id => foundry.applications.instances.get(id)?.close({ animate: false });
  const onChronicleToggle = () => {
    refreshHomebrewActors();
    Hooks.callAll("vedmak.campaignChroniclesChanged");
  };

  game.settings.register(SYSTEM_ID, "booksMonsters", {
    name: "Чудовища из книг",
    hint: "Серебро действует на проклятых, реликтов, духов, трупоедов и вампиров; метеорит — на зверей, гибридов, драконидов, инсектоидов и огров.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => game.actors.forEach(a => a.prepareData())
  });
  game.settings.register(SYSTEM_ID, "region", {
    name: "Текущая территория",
    hint: "Регион отряда: определяет социальный статус рас, ведьмаков и магов (можно переопределить на листе).",
    scope: "world", config: true, type: String, default: "north",
    choices: Object.fromEntries(Object.entries(CHARACTER_CFG.REGIONS).map(([k, v]) => [k, v.label])),
    onChange: refreshActors
  });
  game.settings.register(SYSTEM_ID, "mapAutoRegion", {
    name: "Карта Континента: автосмена территории",
    hint: "Автоматически менять текущую территорию при пересечении границ на карте vedmak-map.",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "monsterExtraAction", {
    name: "НИП: дополнительное действие атаки",
    hint: "Разрешить чудовищам и НИП дополнительную атаку (−3 Вын, −3 к броску) сверх скорости атаки.",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "combatHud", {
    name: "Боевой худ",
    hint: "Нижняя панель быстрого доступа: оружие, защиты, магия, алхимия и состояния выбранного токена.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => CombatHud.refresh()
  });
  game.settings.register(SYSTEM_ID, "hudOutOfCombat", {
    name: "Худ вне боя",
    hint: "Показывать боевой худ и вне боя при выделении своего токена.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => CombatHud.refresh()
  });
  game.settings.register(SYSTEM_ID, "sceneNexus", {
    name: "Нексус вместо навигации сцен",
    hint: "Компактная доска сцен с миниатюрами вместо стандартной полосы навигации Foundry.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => SceneNexus.refresh()
  });
  game.settings.register(SYSTEM_ID, "sceneNexusOpen", { scope: "client", config: false, type: Boolean, default: false, onChange: () => SceneNexus.refresh() });
  game.settings.register(SYSTEM_ID, "sceneNexusFolded", { scope: "client", config: false, type: Array, default: [] });
  game.settings.register(SYSTEM_ID, "combatHudCollapsed", { scope: "client", config: false, type: Boolean, default: false });

  game.settings.register(SYSTEM_ID, "themedCursor", {
    name: "Курсоры системы",
    hint: "Тематические кованые курсоры системы вместо системных курсоров браузера.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: value => applyCursor(!!value)
  });
  applyCursor(!!game.settings.get(SYSTEM_ID, "themedCursor"));

  game.settings.register(SYSTEM_ID, "lightGraphics", {
    name: "Облегчённая графика",
    hint: "Отключить текстуры кожи, стали и бумаги ради ускорения интерфейса.",
    scope: "client", config: true, type: Boolean, default: false,
    onChange: value => document.body.classList.toggle("vd-lite", !!value)
  });
  document.body.classList.toggle("vd-lite", !!game.settings.get(SYSTEM_ID, "lightGraphics"));

  const applySheetScale = v => document.body.style.setProperty("--vd-char-scale", String(Number(v) || 1));
  game.settings.register(SYSTEM_ID, "characterSheetScale", {
    name: "Масштаб листа персонажа",
    hint: "Масштаб окна и шрифтов листа персонажа для этого браузера (открытый лист переоткройте).",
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
    hint: "Кость d6 за каждый нанесённый крит (до Тел): −10 Вын ради +1d6 урона, врем. ПЗ или «Второго дыхания».",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => {
      game.actors.forEach(a => a.sheet?.rendered && a.sheet.render());
      CombatHud.refresh();
    }
  });

  // --- Хоумрулы и расширения ---
  // Главные переключатели — в форме окна настроек (вкладка «Хоумрулы»). Доп. опции (`config: false`) правит окно
  // настройки своего хоумрула (apps/homebrew-config.mjs, PLAN 4.310); `name`/`hint` у них — подписи в этом окне.
  game.settings.register(SYSTEM_ID, "combatTechniques", {
    name: "Боевые приёмы (хоумрул)",
    hint: "Вкладка боевых приёмов, реакции в бою, улучшенная борьба, бросок 3d10, ребаланс оружия и комплекты ведьмачьей брони.",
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
    hint: "Выборочное включение модулей, режимы реакций, удушения и конвертация актёров мира.",
    icon: "fa-solid fa-swords",
    type: CombatTechniquesConfig,
    restricted: true
  });
  game.settings.register(SYSTEM_ID, "critTailsWings", {
    name: "Критические ранения хвоста и крыльев (хоумрул)",
    hint: "Критические ранения хвоста и крыльев, таблицы анатомии бестиария и прицельные удары по ним.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "performanceEnhancing", {
    name: "Расширенная алхимия (хоумрул)",
    hint: "Забор крови, противоядия, яды клинка, новые эликсиры, отвары с «Трансмутацией» СЛ 18 и формулы.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: value => {
      refreshHomebrewActors();
      Hooks.callAll("vedmak.performanceEnhancingChanged", !!value);
    }
  });
  game.settings.register(SYSTEM_ID, "peAltBlizzard", {
    name: "Расширенная алхимия: альтернативная «Пурга»",
    hint: "50% токс.: +2 Реа сразу и +1 за крит или «При смерти» цели (до +5) вместо +4 за убийство.",
    scope: "world", config: false, type: Boolean, default: false,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "peAltMaribor", {
    name: "Расширенная алхимия: альтернативный «Лес Марибора»",
    hint: "50% токс.: +30 к Выносливости на 30 мин (не суммируется; удобно без Адреналина).",
    scope: "world", config: false, type: Boolean, default: false,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "peSplitTrollDecoction", {
    name: "Расширенная алхимия: разделить отвары тролля",
    hint: "Раздельные отвары: обычный тролль (+1d6 ближнего урона) и скальный тролль (+8 ПБ при Трансмутации).",
    scope: "world", config: false, type: Boolean, default: true,
    onChange: () => {
      refreshHomebrewActors();
      Hooks.callAll("vedmak.performanceEnhancingChanged");
    }
  });
  game.settings.register(SYSTEM_ID, "peAlcohestism", {
    name: "Расширенная алхимия: «Алкагестизм»",
    hint: "Эликсиры требуют дополнительно Крепкий алкоголь, а отвары варятся только на Алкагесте.",
    scope: "world", config: false, type: Boolean, default: false,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "huntersPath", {
    name: "Путь охотника (хоумрул)",
    hint: "Цикл охоты и рыбалки, «Чудовищный поворот», приманки, разделка добычи и эффект «Запах крови».",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: value => {
      if (!value) closeApp("vedmak-hunting");
      refreshHomebrewActors();
      Hooks.callAll("vedmak.huntersPathChanged", !!value);
    }
  });
  game.settings.register(SYSTEM_ID, "huntersPathOpts", {
    scope: "world", config: false, type: Object, default: HUNT_SETTINGS_DEFAULTS,
    onChange: () => {
      refreshApp("vedmak-hunting");
      refreshApp("vedmak-hunting-config");
    }
  });
  game.settings.registerMenu(SYSTEM_ID, "huntersPathMenu", {
    name: "Путь охотника: сложности",
    label: "Настроить сложности",
    hint: "Базовые СЛ поиска дичи, охоты, рыбалки, разделки и 3 уровня сложности вылазки.",
    icon: "fa-solid fa-sliders",
    type: HuntingConfig,
    restricted: true
  });
  game.settings.register(SYSTEM_ID, "verbalOverhaul", {
    name: "Переработка словесного боя (хоумрул)",
    hint: "Вторичная защита и пат, новые социальные приёмы, иммунитеты ведьмаков, строгий Контраргумент и Потворства.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "voPhysicalCombat", {
    name: "Словесный бой: словесные действия в физическом бою",
    hint: "Разрешить словесные атаки и приёмы прямо в физическом бою (1 Вын за доп. действие).",
    scope: "world", config: false, type: Boolean, default: true,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "voOneVsOne", {
    name: "Словесный бой: «1 на 1» (ограничение Отпора)",
    hint: "Ограничить ответный урон от нескольких защитников формулой max + 2 × (победителей − 1).",
    scope: "world", config: false, type: Boolean, default: true,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "voResolveRecovery", {
    name: "Словесный бой: восстановление Решительности",
    hint: "Способ восстановления Решительности на привале и снятия штрафа −5 после падения до 0.",
    scope: "world", config: false, type: String, default: "simple5",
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
    hint: "Кнопка расширенного торга в лавках со скидкой и выкупом по размеру поселения и репутации.",
    scope: "world", config: false, type: Boolean, default: false,
    onChange: refreshHomebrewActors
  });

  // --- Хроники и своды Континента (#1–#6) ---
  game.settings.register(SYSTEM_ID, "diplomatsLedger", {
    name: "Книга дипломата: фракции −100..+100 (хоумрул)",
    hint: "Шкала фракций −100..+100 в Доске заказов, бонусы союзников, слухи через Календарь и узнаваемость.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: onChronicleToggle
  });
  game.settings.register(SYSTEM_ID, "diplomatRumors", {
    scope: "world", config: false, type: Object, default: { list: [] },
    onChange: () => refreshApp("vedmak-contracts")
  });
  game.settings.register(SYSTEM_ID, "wantedHeat", {
    name: "Дурная слава, розыск и чёрный рынок (хоумрул)",
    hint: "Личная Дурная слава персонажа (0..5), улики, спавн карателей, снижение славы, чёрный рынок и контрабанда.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: onChronicleToggle
  });
  game.settings.register(SYSTEM_ID, "medicsLedger", {
    name: "Журнал медика: 21 болезнь и проклятие (хоумрул)",
    hint: "Болезни и проклятия с автоматикой эффектов, диагностикой и развитием по тикам Календаря.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: value => {
      if (!value) closeApp("vedmak-medics-ledger");
      onChronicleToggle();
    }
  });
  game.settings.register(SYSTEM_ID, "medicsHideUndiagnosed", {
    name: "Журнал медика: скрывать название до диагностики",
    hint: "Скрывать от игроков название недуга до диагностики (СЛ 14 или вручную ведущим).",
    scope: "world", config: false, type: Boolean, default: true,
    onChange: refreshHomebrewActors
  });
  game.settings.register(SYSTEM_ID, "continentalBank", {
    name: "Континентальный банк (хоумрул)",
    hint: "Банковские счета Вивальди, Чианфанелли и Империи, чеки, займы, инвестиции и проценты за месяц.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: value => {
      if (!value) closeApp("vedmak-bank");
      onChronicleToggle();
    }
  });
  game.settings.register(SYSTEM_ID, "bankInterestMode", {
    name: "Континентальный банк: режим процентов по вкладам",
    hint: "Во всех режимах заёмные средства и суммы, внесённые внутри месяца, не приносят проценты.",
    scope: "world", config: false, type: String, default: "moderate",
    choices: {
      moderate: "Умеренный (0,5%–2,0%/мес., рекомендуется)",
      annual: "Книжные как годовые (÷12 · ~0,38%–1,04%/мес.)",
      bookOriginal: "Оригинал книги (4,5%–12,5%/мес.)"
    },
    onChange: () => refreshApp("vedmak-bank")
  });
  game.settings.register(SYSTEM_ID, "bankLedger", {
    scope: "world", config: false, type: Object, default: { accounts: [] },
    onChange: () => refreshApp("vedmak-bank")
  });
  game.settings.register(SYSTEM_ID, "propertyHoldings", {
    name: "Владения и недвижимость отряда (хоумрул)",
    hint: "Актёр «Владение»: пристройки, укрепления, ловушки, склады, мебель, персонал, урожай и привалы.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: onChronicleToggle
  });
  game.settings.register(SYSTEM_ID, "massCombatSiege", {
    name: "Массовые сражения и осады владений (хоумрул)",
    hint: "Пошаговый режим осады владения: отряды, осадная техника, вражеский командир и геройские роли.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: value => {
      if (!value) closeApp("vedmak-siege");
      onChronicleToggle();
    }
  });

  // --- Бой и автоматизация ---
  game.settings.register(SYSTEM_ID, "groupInitiative", {
    name: "Групповая инициатива",
    hint: "Однотипные НИП без игрока-владельца бросают общую инициативу и ходят подряд.",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "autoDefense", {
    name: "Бой: защита НИП сама",
    hint: "НИП без игрока-владельца автоматически защищаются своим лучшим навыком.",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "autoDamage", {
    name: "Бой: урон сразу после попадания",
    hint: "Бросать урон сразу после попадания без окна (для укрытия, адреналина и правок выключите).",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "autoApply", {
    name: "Бой: применять урон и эффекты сразу",
    hint: "Применять урон, эффекты и статусы автоматически без кнопки «Применить» (нужен ведущий).",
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
    hint: "Свои и дополнительные ведьмачьи школы: бонусы к параметрам, навыкам, Энергии и скованности.",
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
    hint: "Поиск и снятие зависших эффектов, просроченных длительностей и поддержаний по миру.",
    icon: "fa-solid fa-broom",
    type: CleanupApp,
    restricted: true
  });
  game.settings.register(SYSTEM_ID, "coinWeight", {
    name: "Вес монет",
    hint: "Учитывать вес монет в нагрузке (по умолчанию 5 г за монету; настраивается в «Валюты и обмен»).",
    scope: "world", config: true, type: Boolean, default: true, onChange: refreshActors
  });
  game.settings.register(SYSTEM_ID, "allowBrowserBuy", {
    name: "Покупка напрямую из Каталога",
    hint: "Разрешить игрокам покупать предметы за кроны прямо в Каталоге компендиумов (иначе покупки идут через лавки мира; ведущему доступно всегда).",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => refreshApp("vedmak-compendium-browser")
  });
  game.settings.register(SYSTEM_ID, "ammo", {
    name: "Бой: расход боеприпасов",
    hint: "Тратить стрелу или болт из снаряжения при каждом выстреле персонажа (чудовищ не затрагивает).",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "zones", {
    name: "Зоны заклинаний и бомб на сцене",
    hint: "Шаблоны конусов и кругов на сцене с авто-выбором целей и автоудалением по сроку.",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "investigation", {
    name: "Расследование",
    hint: "Тайны, улики, Фокус и помехи из «Журнала ведьмака» в отдельном окне расследований.",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: () => { ui.journal?.render(); game.actors.forEach(a => a.sheet?.rendered && a.sheet.render()); }
  });
  game.settings.register(SYSTEM_ID, "mysteries", {
    scope: "world", config: false, type: Object, default: { list: [] },
    onChange: () => foundry.applications.instances.get("vedmak-investigation")?.render()
  });
  game.settings.register(SYSTEM_ID, "settlementEvents", {
    name: "Поселения: события месяца",
    hint: "Шанс ежемесячного события в поселении (0% — отключить случайные события).",
    scope: "world", config: true, type: Number, default: 40, range: { min: 0, max: 100, step: 5 }
  });
  settlementTemplates.registerTemplateSetting();
  game.settings.register(SYSTEM_ID, "settlementWeekPreview", {
    name: "Поселения: предпросмотр недели",
    hint: "Показывать сводку изменений казны, склада и строек перед прокруткой недели.",
    scope: "client", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "sceneLayerBadges", {
    name: "Слои сцены: счётчики объектов",
    hint: "Показывать ведущему количество объектов текущего этажа на кнопках слоёв слева.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => import("../apps/scene-layers.mjs").then(m => m.refreshLayerBadges())
  });
  game.settings.register(SYSTEM_ID, "paletteSyncLevel", {
    name: "Палитра слоёв: следовать за этажом",
    hint: "Автоматически переключать целевой этаж и высоту открытой палитры при смене этажа сцены (если палитра не закреплена кнопкой 📌).",
    scope: "client", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "combatFollowLevel", {
    name: "Бой: следовать за этажом хода",
    hint: "Автоматически переключать просматриваемый этаж сцены, когда ход переходит к бойцу на другом доступном этаже.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => ui.combat?.render()
  });
  game.settings.register(SYSTEM_ID, "combatFollowLevelMode", {
    name: "Бой: режим следования за этажом",
    hint: "«Все видимые ходы» удобно ведущему; «Только мои ходы» избавит игроков от скачков камеры при разделённой партии.",
    scope: "client", config: true, type: String, default: "all",
    choices: {
      all: "Все видимые ходы",
      own: "Только мои ходы"
    }
  });
  game.settings.register(SYSTEM_ID, "combatFollowPan", {
    name: "Бой: центрировать камеру при смене этажа",
    hint: "Плавно наводить камеру на активного бойца после автопереключения этажа.",
    scope: "client", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "combatNextUpAlert", {
    name: "Бой: напоминание «Ваш ход следующий»",
    hint: "Тихо уведомлять следующего игрока в очереди инициативы, чтобы он успел продумать ход заранее.",
    scope: "client", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "combatFastMooks", {
    name: "Бой: режим «Молния» для рядовых НИП",
    hint: "Ведущему: атаки рядовых врагов из трекера и HUD бросаются сразу без диалога настроек (также работает через Shift+клик).",
    scope: "client", config: false, type: Boolean, default: false,
    onChange: () => ui.combat?.render()
  });
  game.settings.register(SYSTEM_ID, "floorTransitionBanner", {
    name: "Сцена: титр при смене этажа",
    hint: "Показывать ненавязчивое название этажа на 1.5 с при переходе между этажами многоуровневой сцены.",
    scope: "client", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "onionPresetState", {
    scope: "client", config: false, type: Object, default: {}
  });
  game.settings.register(SYSTEM_ID, "settlementNeedsApproval", {
    name: "Поселения: одобрение от нужд",
    hint: "Снижать одобрение на 1 в конце месяца при нехватке еды или топлива.",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "verbalDuel", {
    name: "Словесная дуэль",
    hint: "Подвкладка «Социальный бой» с Решительностью и действиями словесной дуэли.",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: () => game.actors.forEach(a => a.sheet?.rendered && a.sheet.render())
  });
  game.settings.register(SYSTEM_ID, "contracts", {
    scope: "world", config: false, type: Object, default: { list: [] },
    onChange: () => refreshApp("vedmak-contracts")
  });
  game.settings.register(SYSTEM_ID, "calendarReminders", {
    scope: "world", config: false, type: Object, default: { list: [] },
    onChange: () => Hooks.callAll("vedmakCalendarChanged")
  });
  game.settings.register(SYSTEM_ID, "encounterPresets", {
    scope: "world", config: false, type: Object, default: { list: [] }
  });
  game.settings.register(SYSTEM_ID, "customScenePresets", {
    scope: "world", config: false, type: Object, default: { list: [] },
    onChange: () => refreshApp("vedmak-scene-studio")
  });
  game.settings.register(SYSTEM_ID, "sceneWorkshopPresets", {
    scope: "world", config: false, type: Object, default: { lights: [], walls: [], sounds: [], prefabs: [] },
    onChange: () => refreshApp("vedmak-scene-studio")
  });
  game.settings.register(SYSTEM_ID, "biomeSceneMap", {
    scope: "world", config: false, type: Object, default: {}
  });
  game.settings.register(SYSTEM_ID, "partyBestiary", {
    scope: "world", config: false, type: Object, default: { v: 1, entries: {} },
    onChange: () => {
      refreshApp("vedmak-party-bestiary");
      CombatHud.refresh();
    }
  });
  game.settings.register(SYSTEM_ID, "activeTravelJourney", {
    scope: "world", config: false, type: Object, default: null,
    onChange: () => refreshApp("vedmak-travel-planner")
  });
  game.settings.register(SYSTEM_ID, "chroniclePulseState", {
    scope: "world", config: false, type: Object, default: {}
  });
  game.settings.register(SYSTEM_ID, "monsterDefaultCombatView", {
    name: "Чудовища: открывать в Боевом виде",
    hint: "Открывать листы чудовищ и НИП сразу в компактном одноэкранном Боевом виде ведущего.",
    scope: "client", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "progressClocks", {
    scope: "world", config: false, type: Object, default: { v: 1, clocks: [] },
    onChange: () => {
      refreshApp("vedmak-clocks-timers");
      Promise.all([
        import("../apps/lazy-ui.mjs").then(u => u.ensureRareCss()),
        import("../apps/clocks-timers.mjs")
      ]).then(([, m]) => m.renderClocksHud()).catch(() => {});
    }
  });
  game.settings.register(SYSTEM_ID, "handoutsArchive", {
    scope: "world", config: false, type: Object, default: { v: 1, items: [] },
    onChange: () => refreshApp("vedmak-handouts")
  });
  game.settings.register(SYSTEM_ID, "loreVault", {
    scope: "world", config: false, type: Object, default: { v: 1, entries: {} }
  });
  game.settings.register(SYSTEM_ID, "tomeCustomPresets", {
    scope: "world", config: false, type: Object, default: { v: 1, presets: {} }
  });
  game.settings.register(SYSTEM_ID, "wantedPosters", {
    scope: "world", config: false, type: Object, default: { list: [] },
    onChange: () => refreshApp("vedmak-contracts")
  });
  game.settings.register(SYSTEM_ID, "partyTransport", {
    scope: "world", config: false, type: Object, default: null,
    onChange: () => {
      refreshApp("vedmak-party-transport");
      refreshApp("vedmak-travel-planner");
    }
  });
  game.settings.register(SYSTEM_ID, "combatAutoPlaylist", {
    scope: "world", config: false, type: Object, default: { enabled: false, combatPlaylistId: "", calmPlaylistId: "" },
    onChange: () => refreshApp("vedmak-soundboard")
  });
  game.settings.register(SYSTEM_ID, "atmosphereDirector", {
    scope: "world", config: false, type: Object, default: {},
    onChange: () => {
      refreshApp("vedmak-atmosphere-director");
      refreshApp("vedmak-campaign-hub");
      refreshApp("vedmak-party-journal");
    }
  });
  game.settings.register(SYSTEM_ID, "gmScreenPins", {
    scope: "world", config: false, type: Object, default: { list: [] },
    onChange: () => refreshApp("vedmak-gm-screen")
  });
  game.settings.register(SYSTEM_ID, "gmGenFavorites", {
    scope: "client", config: false, type: Array, default: []
  });
  game.settings.register(SYSTEM_ID, "browserFavorites", {
    scope: "client", config: false, type: Array, default: []
  });
  game.settings.register(SYSTEM_ID, "campaignHub", {
    scope: "world", config: false, type: Object, default: { v: 1 },
    onChange: () => refreshApp("vedmak-campaign-hub")
  });
  // Свои регионы Дурной славы (PLAN 4.303): [{ key, label }] — дописываются к регионам Континента
  game.settings.register(SYSTEM_ID, "customWantedRegions", {
    scope: "world", config: false, type: Object, default: { list: [] },
    onChange: value => {
      applyCustomWantedRegions(value?.list);
      refreshApp("vedmak-contracts");
      scheduleCharStats();
    }
  });
  Hooks.once("setup", () => {
    try { applyCustomWantedRegions(game.settings.get(SYSTEM_ID, "customWantedRegions")?.list); } catch { /* мир без настройки */ }
  });
  game.settings.register(SYSTEM_ID, "factions", {
    scope: "world", config: false, type: Object, default: { seeded: false, list: [] },
    onChange: () => {
      refreshApp("vedmak-contracts");
      refreshApp("vedmak-bank");
      scheduleLootAndChars();
    }
  });

  // Запомненные значения настроек мира (worldSetting) забываются раньше своих onChange
  for (const [id, cfg] of game.settings.settings) {
    if (cfg.namespace !== SYSTEM_ID || cfg.scope !== "world") continue;
    const onChange = cfg.onChange;
    cfg.onChange = (...args) => { forgetSetting(id.slice(SYSTEM_ID.length + 1)); return onChange?.(...args); };
  }
}
