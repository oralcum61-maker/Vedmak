// Единая Командная палитра (Ctrl+K, PLAN 4.365 / 4.366):
// Одно окно по центру экрана на нативном <dialog closedby="any"> в стиле «Гравюры».
// Для ведущего:
//   1. Все 26+ окон и быстрых инструментов ГМ (включая Карту Континента, ⚡ Прохожего, Добычу на стол, Проверку);
//   2. Актёров (герои, НИП из CRM, монстры, поселения, лавки), Сцены (Enter — открыть, Shift+Enter — активировать), Журналы, Часы;
//   3. Поселения на карте Континента (если активен модуль vedmak-map);
//   4. Слэш-команды прямо из строки: /время, /погода, /звук, /час, /проверка, /нип, /добыча, /пз, /засада.
// Для игрока («Палитра игрока»):
//   1. Экипированное оружие (атака в 1 клик), магия/знаки/инвокации (сотворение), носимая алхимия и навыки героя;
//   2. Безопасные окна игрока (Лист, Привал, Бестиарий, Каталог, Заказы, Розыск, Банк, Таверна, Расследования, Охота, Связи, Соцбой, Карта);
//   3. Видимые поселения карты (с учётом тумана), собственные актёры и журналы (с правом Наблюдателя+).

import { SYSTEM_ID, esc, normName } from "../util.mjs";
import { SKILLS } from "../config/skills.mjs";
import { STATS } from "../config/stats.mjs";
import { SOUNDS } from "../fx/sounds.mjs";
import { WEATHER } from "../calendar/config.mjs";
import { isAway } from "../config/containers.mjs";
import { ALCHEMY_KINDS, ALCHEMY_ACTIONS } from "../config/crafting.mjs";
import { useAlchemical } from "../crafting/alchemy.mjs";
import { visibleMaps } from "../relations/relations.mjs";

const DIALOG_ID = "vd-command-palette";

const GM_TITLE = "Командная палитра ведущего";
const PLAYER_TITLE = "Палитра игрока";
const GM_PLACEHOLDER = "Окно, сцена, актёр, город или команда (/время, /погода, /звук, /нип, /проверка, /добыча, /пз)…";
const PLAYER_PLACEHOLDER = "Оружие, заклинание, навык, зелье или окно (Привал, Бестиарий, Каталог, Банк…)";

const SPELL_KIND_LABELS = {
  spell: "Заклинание",
  sign: "Знак",
  invocation: "Инвокация",
  ritual: "Ритуал",
  hex: "Порча",
  gift: "Дар"
};

const SLASH_HINTS = [
  { cmd: "/время +2ч",          desc: "Перевести календарь (+30м, +2ч, +1д)" },
  { cmd: "/погода буря",        desc: "Сменить погоду (ясно, дождь, буря, туман, снег)" },
  { cmd: "/звук рёв",           desc: "Проиграть звук Soundboard всем игрокам" },
  { cmd: "/час +1",             desc: "Тикнуть активные Часы прогресса (+1 / -1)" },
  { cmd: "/проверка внимание 14", desc: "Запросить интерактивную проверку у отряда" },
  { cmd: "/нип стражник",       desc: "Сгенерировать быстрого прохожего НИП в чат ГМ" },
  { cmd: "/добыча 200",         desc: "Кинуть монеты на стол с дележом долей" },
  { cmd: "/пз -8",              desc: "Изменить ПЗ у всех выделенных токенов сцены" },
  { cmd: "/засада лес",         desc: "Открыть сцену засады и столкновение по биому" },
  { cmd: "/фолиант Гримуар",    desc: "Создать ведьмачий фолиант, свиток или табличку" },
  { cmd: "/глава Велен",        desc: "Показать заставку главы / локации отряду" }
];

function buildToolEntries() {
  const v = game.vedmak ?? {};
  const list = [
    { id: "tool:gmScreen",     cat: "Окно ГМ", icon: "fa-book-open-reader", label: "Экран ведущего",        sub: "Shift+G · герои, справочник, заметки", run: () => v.gmScreen?.open?.() },
    { id: "tool:campaignHub",  cat: "Окно ГМ", icon: "fa-chess-rook",       label: "Штаб кампании",         sub: "План сессии, летопись, НИП CRM, Фронты", run: () => v.campaignHub?.open?.() },
    { id: "tool:quickNpc",     cat: "1 клик",  icon: "fa-bolt",             label: "Прохожий на коленке",   sub: "Мгновенный НИП с именем, голосом и секретом", run: () => v.quick?.improvNpc?.() },
    { id: "tool:shareLoot",    cat: "1 клик",  icon: "fa-sack-dollar",      label: "Кинуть добычу на стол", sub: "Монеты с дележом долей и предметы в чат", run: () => v.quick?.shareLoot?.() },
    { id: "tool:quickCheck",   cat: "1 клик",  icon: "fa-bullhorn",         label: "Запросить проверку",    sub: "Интерактивный бросок отряда с живым счётчиком", run: () => v.quick?.promptCheck?.() },
    { id: "tool:endSession",   cat: "1 клик",  icon: "fa-flag-checkered",   label: "Завершить сессию",      sub: "Мастер закрытия: ОУ, фронты, Discord, перенос", run: () => v.campaignHub?.openEndSession?.() },
    { id: "tool:encounter",    cat: "Бой",     icon: "fa-swords",           label: "Конструктор столкновений", sub: "Баланс отряда, волны и пресеты врагов", run: () => v.encounter?.open?.() },
    { id: "tool:swarm",        cat: "Бой",     icon: "fa-users-rays",       label: "Атака сворой / Залп",   sub: "Групповая атака выделенных врагов", run: () => v.combatTools?.swarmAttack?.() },
    { id: "tool:batchTokens",  cat: "Бой",     icon: "fa-users-gear",       label: "Массовая правка токенов", sub: "ПЗ, Вын, статусы и скрытость по выделению", run: () => v.combatTools?.batchTokens?.() },
    { id: "tool:chase",        cat: "Бой",     icon: "fa-person-running",   label: "Погоня и Тревога",      sub: "Трекер дистанции и шкала скрытности", run: () => v.chaseStealth?.open?.() },
    { id: "tool:verbalDuel",   cat: "Бой",     icon: "fa-comments",         label: "Трекер соцбоя",         sub: "Шкалы Решительности, дуэльные бонусы и лог", run: () => v.verbalDuel?.open?.() },
    { id: "tool:sceneStudio",  cat: "Сцена",   icon: "fa-layer-group",      label: "Мастерская сцен",       sub: "Shift+L · этажи, слои, сетка, атмосфера", run: () => v.sceneStudio?.open?.() },
    { id: "tool:clocks",       cat: "Стол",    icon: "fa-clock",            label: "Часы и таймер",         sub: "Часы прогресса и обратный отсчёт", run: () => v.clocks?.open?.() },
    { id: "tool:soundboard",   cat: "Стол",    icon: "fa-music",            label: "Аудиопульт и Soundboard", sub: "Звуки всем игрокам и автомузыка боя", run: () => v.soundboard?.open?.() },
    { id: "tool:atmosphere",   cat: "Стол",    icon: "fa-clapperboard",     label: "Режиссёр атмосферы",    sub: "Атмосфера, Хроники игроков, эмбиент-микшер, главы и дрожь медальона", run: () => v.atmosphere?.open?.() },
    { id: "tool:ritualMaster", cat: "Магия",   icon: "fa-hat-wizard",       label: "Мастер сложных ритуалов", sub: "Реагенты из сумки и повозки, помощники, календарь и рунный круг", run: () => v.rituals?.open?.() },
    { id: "tool:handouts",     cat: "Стол",    icon: "fa-envelope-open-text", label: "Раздатки и Показ арта", sub: "Письма с шифром и Spotlight портретов", run: () => v.handouts?.open?.() },
    { id: "tool:createTome",   cat: "Стол",    icon: "fa-book-open",          label: "Создать фолиант / табличку", sub: "Древние книги, свитки с сургучом, каменные плиты и дневники", run: () => v.tomes?.openCreate?.() },
    { id: "tool:tomeLibrary",  cat: "Стол",    icon: "fa-book-bookmark",      label: "Библиотека фолиантов (16)", sub: "Готовые ведьмачьи заказы, стелы, шифровки, дневники с линзой", run: () => v.tomes?.openLibrary?.() },
    { id: "tool:partyJournal", cat: "Отряд",   icon: "fa-compass",            label: "Журнал ведьмака (отряда)", sub: "Задания, открытый глоссарий НИП, фолианты и летопись пути", run: () => v.partyJournal?.open?.() },
    { id: "tool:playerTrade",  cat: "Отряд",   icon: "fa-handshake",          label: "Обмен между персонажами", sub: "Живая передача вещей и монет с обоюдным подтверждением", run: () => v.playerTrade?.open?.() },
    { id: "tool:transport",    cat: "Мир",     icon: "fa-caravan",            label: "Транспорт и лагерь отряда", sub: "Повозка, драккар, баржа, багажник, фураж и улучшения", run: () => v.transport?.open?.() },
    { id: "tool:calendar",     cat: "Мир",     icon: "fa-calendar-days",    label: "Календарь и погода",    sub: "Дата Континента, луны, праздники", run: () => v.calendar?.open?.() },
    { id: "tool:travel",       cat: "Мир",     icon: "fa-route",            label: "Походный журнал",       sub: "Переходы день за днём, пайки и засады", run: () => v.travel?.open?.() },
    { id: "tool:camp",         cat: "Мир",     icon: "fa-campground",       label: "Привал у костра 2.0",   sub: "Отдых, роли на ночь, дозоры, укрытие транспорта и пайки", run: () => v.partyCamp?.() },
    { id: "tool:contracts",    cat: "Город",   icon: "fa-scroll",           label: "Доска заказов и фракции", sub: "Контракты, репутация и личный розыск", run: () => v.contracts?.open?.() },
    { id: "tool:dioramaBoard", cat: "Город",   icon: "fa-thumbtack",        label: "Доска объявлений (диорама)", sub: "Дубовый щит с прибитыми листовками и плакатами розыска", run: () => v.contracts?.open?.({ view: "diorama" }) },
    { id: "tool:wantedPoster", cat: "Город",   icon: "fa-skull-crossbones", label: "Плакат «РАЗЫСКИВАЕТСЯ»", sub: "Гравюрный плакат розыска на доску, в свиток или чат", run: () => v.wantedPosters?.openDialog?.() },
    { id: "tool:wanted",       cat: "Город",   icon: "fa-fire",             label: "Личный розыск",         sub: "Дурная слава и чёрный рынок", run: () => v.contracts?.open?.({ tab: "wanted" }) },
    { id: "tool:tavern",       cat: "Город",   icon: "fa-beer-mug-empty",   label: "Таверна и Корчма",      sub: "Кости, гвинт, попойки и генератор заведений", run: () => v.tavern?.open?.() },
    { id: "tool:npcForge",     cat: "Город",   icon: "fa-user-plus",        label: "Кузница НИП",           sub: "Конструктор гуманоидных НИП со снаряжением", run: () => v.npcForge?.open?.() },
    { id: "tool:investigation",cat: "Город",   icon: "fa-magnifying-glass", label: "Расследования 2.0",     sub: "Тайны, улики, доска нитей и Фокус", run: () => v.investigation?.open?.() },
    { id: "tool:relations",    cat: "Город",   icon: "fa-diagram-project",  label: "Карта отношений (Связи)", sub: "Схемы интриг и фракций", run: () => v.relations?.open?.() },
    { id: "tool:bestiary",     cat: "Мир",     icon: "fa-book-skull",       label: "Бестиарий отряда",      sub: "Изученные чудовища и слабости", run: () => v.bestiary?.open?.() },
    { id: "tool:browser",      cat: "Справочник", icon: "fa-book-open",     label: "Единый каталог",        sub: "Поиск по всем компендиумам системы", run: () => v.browser?.open?.() },
    { id: "tool:gmGen",        cat: "Подготовка", icon: "fa-wand-magic-sparkles", label: "Генераторы ГМ",   sub: "Кузница кладов, скейлер монстров, заказ под ключ", run: () => v.gmGenerators?.open?.() },
    { id: "tool:downtime",     cat: "Мир",     icon: "fa-hourglass-half",   label: "Межсезонье и Наставники", sub: "Обучение, заработок, лечение, починка", run: () => v.downtime?.open?.() },
    { id: "tool:bank",         cat: "Город",   icon: "fa-landmark",         label: "Континентальный банк",  sub: "Счета, чеки, займы, инвестиции", run: () => v.bank?.open?.() },
    { id: "tool:diseases",     cat: "Город",   icon: "fa-kit-medical",      label: "Журнал медика",         sub: "Болезни, проклятия и лечение", run: () => v.diseases?.open?.() },
    { id: "tool:hunting",      cat: "Мир",     icon: "fa-paw",              label: "Путь охотника",         sub: "Выслеживание, охота, рыбалка, разделка", run: () => v.hunting?.open?.() },
    { id: "tool:enrichers",    cat: "Справочник", icon: "fa-code",          label: "Справочник тегов",      sub: "[[/check]], [[/damage]], [[/wave]]…", run: () => v.enrichers?.cheatsheet?.() },
    { id: "tool:worldCheck",   cat: "Подготовка", icon: "fa-stethoscope",   label: "Проверить мир",         sub: "Аудит связей поселений и акторов", run: () => v.worldCheck?.askWorldCheck?.() }
  ];
  if (game.vedmakMap?.open) {
    list.unshift({
      id: "tool:map", cat: "Мир", icon: "fa-earth-europe", label: "Карта Континента",
      sub: "M · интерактивный атлас, маршруты и 3D-рельеф",
      run: () => game.vedmakMap.open()
    });
  }
  return list;
}

/** Разобрать слэш-команду и вернуть список подходящих вариантов выполнения (строго только ГМ). */
function matchSlashCommands(raw) {
  if (!game.user?.isGM) return [];
  const txt = raw.trim();
  if (!txt.startsWith("/")) return [];
  const parts = txt.slice(1).trim().split(/\s+/).filter(Boolean);
  const head = normName(parts[0] || "");
  const rest = parts.slice(1).join(" ").trim();
  const out = [];

  // 1. /время +2ч / +1д / +30м
  if (!head || "время".startsWith(head) || "time".startsWith(head)) {
    const m = rest.match(/^([+-]?\d+)\s*(м|мин|ч|час|д|дн)?/i);
    const val = m ? Number(m[1]) : 1;
    const unit = (m?.[2] || "ч").toLowerCase();
    const secs = unit.startsWith("д") ? val * 86400 : unit.startsWith("м") ? val * 60 : val * 3600;
    const lbl = unit.startsWith("д") ? `${val} дн.` : unit.startsWith("м") ? `${val} мин.` : `${val} ч.`;
    out.push({
      id: "slash:time", cat: "Команда", icon: "fa-clock-rotate-left",
      label: `/время ${rest || "+1ч"}`,
      sub: `Сдвинуть календарь мира на ${lbl}`,
      run: async () => {
        if (game.vedmak?.calendar?.advance) await game.vedmak.calendar.advance(secs);
        else await game.time.advance(secs);
        ui.notifications.info(`Время мира переведено: ${lbl}.`);
      }
    });
  }

  // 2. /погода <ключ>
  if (!head || "погода".startsWith(head) || "weather".startsWith(head)) {
    const wList = Object.entries(WEATHER ?? {});
    const qW = normName(rest);
    const matches = wList.filter(([k, w]) => !qW || normName(w.label ?? k).includes(qW) || normName(k).includes(qW)).slice(0, 4);
    for (const [k, w] of matches) {
      out.push({
        id: `slash:wx:${k}`, cat: "Команда", icon: "fa-cloud-sun-rain",
        label: `/погода ${w.label ?? k}`,
        sub: "Переключить погоду календаря и синхронизировать сцены",
        run: async () => {
          await game.vedmak?.calendar?.setWeather?.(k);
          ui.notifications.info(`Погода изменена: ${w.label ?? k}.`);
        }
      });
    }
  }

  // 3. /звук <запрос>
  if (!head || "звук".startsWith(head) || "sound".startsWith(head)) {
    const qS = normName(rest);
    const keys = Object.keys(SOUNDS ?? {}).filter(k => !qS || normName(k).includes(qS)).slice(0, 5);
    if (!keys.length && qS) {
      const aliasMap = {
        рев: "monster-roar", рёв: "monster-roar", волк: "wolf-howl", вой: "wolf-howl",
        ворон: "crow-caw", крылья: "wings-flap", меч: "swing", клинок: "sword-draw",
        кровь: "blood", бомба: "bomb", таверна: "tavern-mug", кружка: "tavern-mug",
        толпа: "crowd-cheer", лютня: "lute-chord", костер: "camp", костёр: "camp",
        факел: "torch-on", аард: "aard", игни: "igni", квен: "quen", ирден: "yrden", аксий: "axii",
        портал: "portal", гром: "thunder-strike", молния: "thunder-strike", стекло: "glass-shatter",
        призрак: "ghost-wail", рог: "war-horn", барабан: "war-drums", набат: "bell-alarm",
        колокол: "bell-alarm", цепи: "chains-rattle", дверь: "door-heavy", замок: "lockpick",
        сундук: "chest-open", вода: "water-splash", ветер: "wind-gust", копыта: "horse-gallop",
        монеты: "coins-pouch", медальон: "medallion-hum", капкан: "trap-snap"
      };
      for (const [ru, key] of Object.entries(aliasMap)) {
        if (ru.includes(qS) && SOUNDS[key] && !keys.includes(key)) keys.push(key);
      }
    }
    for (const k of (keys.length ? keys : ["monster-roar", "swing", "tavern-mug"])) {
      out.push({
        id: `slash:snd:${k}`, cat: "Звук", icon: "fa-volume-high",
        label: `/звук ${k}`,
        sub: "Проиграть этот студийный звук всем игрокам",
        run: () => game.vedmak?.soundboard?.play?.(k)
      });
    }
  }

  // 4. /час [+1 | -1 | имя]
  if (!head || "час".startsWith(head) || "clock".startsWith(head)) {
    const store = game.settings.get(SYSTEM_ID, "progressClocks");
    const clocks = store?.clocks ?? [];
    const dm = rest.match(/([+-]\d+)/);
    const delta = dm ? Number(dm[1]) : 1;
    const nameQ = normName(rest.replace(/([+-]\d+)/, ""));
    const matched = clocks.filter(c => !nameQ || normName(c.name).includes(nameQ)).slice(0, 4);
    for (const c of matched) {
      out.push({
        id: `slash:clk:${c.id}`, cat: "Часы", icon: "fa-clock",
        label: `/час ${c.name} (${delta > 0 ? `+${delta}` : delta})`,
        sub: `Сейчас ${c.filled}/${c.segments} → ${Math.max(0, Math.min(c.segments, c.filled + delta))}/${c.segments}`,
        run: () => game.vedmak?.clocks?.tick?.(c.id, delta)
      });
    }
    if (!matched.length) {
      out.push({
        id: "slash:clk:open", cat: "Часы", icon: "fa-clock",
        label: "/час — открыть Часы прогресса",
        sub: "Создать или настроить часы",
        run: () => game.vedmak?.clocks?.open?.()
      });
    }
  }

  // 5. /проверка <навык> [СЛ]
  if (!head || "проверка".startsWith(head) || "check".startsWith(head)) {
    const dcMatch = rest.match(/\b(\d+)\s*$/);
    const dc = dcMatch ? Number(dcMatch[1]) : 14;
    const skQ = normName(rest.replace(/\b\d+\s*$/, ""));
    const skHits = Object.entries(SKILLS)
      .filter(([k, s]) => !skQ || normName(s.label).includes(skQ) || normName(k).includes(skQ))
      .slice(0, 4);
    for (const [k, s] of skHits) {
      out.push({
        id: `slash:chk:${k}`, cat: "Проверка", icon: "fa-bullhorn",
        label: `/проверка ${s.label} · СЛ ${dc}`,
        sub: `Отправить живую карточку проверки (${STATS[s.stat]?.abbr ?? ""}) всему отряду`,
        run: () => game.vedmak?.quick?.postCheck?.({ checkKey: k, dc })
      });
    }
  }

  // 6. /нип [роль]
  if (!head || "нип".startsWith(head) || "npc".startsWith(head)) {
    out.push({
      id: "slash:npc", cat: "1 клик", icon: "fa-bolt",
      label: `/нип ${rest || "выбрать роль"}`,
      sub: "Мгновенный прохожий НИП в чат ведущего",
      run: () => game.vedmak?.quick?.improvNpc?.(rest || "")
    });
  }

  // 7. /добыча <кроны> [название]
  if (!head || "добыча".startsWith(head) || "лут".startsWith(head) || "loot".startsWith(head)) {
    const cm = rest.match(/^(\d+)(?:\s+(.*))?$/);
    const coins = cm ? Number(cm[1]) : 0;
    const title = cm?.[2]?.trim() || "Добыча на столе";
    out.push({
      id: "slash:loot", cat: "1 клик", icon: "fa-sack-dollar",
      label: coins ? `/добыча ${coins} кр. — ${title}` : "/добыча — открыть окно дележа",
      sub: coins ? "Выложить монеты прямо в чат с дележом долей" : "Настроить монеты и предметы на стол",
      run: () => coins ? game.vedmak?.quick?.postLoot?.({ coins, title }) : game.vedmak?.quick?.shareLoot?.()
    });
  }

  // 8. /пз ±N или /урон N
  if (!head || "пз".startsWith(head) || "урон".startsWith(head) || "hp".startsWith(head)) {
    const rawNum = Number(rest.replace(",", "."));
    const delta = Number.isFinite(rawNum) && rawNum !== 0
      ? (head.startsWith("урон") && rawNum > 0 ? -Math.trunc(rawNum) : Math.trunc(rawNum))
      : -5;
    const cnt = canvas?.tokens?.controlled?.length ?? 0;
    out.push({
      id: "slash:hp", cat: "Бой", icon: "fa-heart-pulse",
      label: `/пз ${delta > 0 ? `+${delta}` : delta} (выделено токенов: ${cnt})`,
      sub: cnt ? "Изменить ПЗ у всех выделенных токенов на сцене" : "Сначала выделите токены на сцене",
      run: async () => {
        const toks = canvas?.tokens?.controlled ?? [];
        if (!toks.length) return ui.notifications.warn("Выделите токены на сцене.");
        const actors = [];
        const seen = new Set();
        for (const t of toks) {
          const a = t.actor;
          if (!a) continue;
          // Дедупликация связанных токенов одного мирового актора; несвязанные токены имеют разные uuid
          const key = a.isToken ? (a.uuid || `token:${t.id}`) : a.id;
          if (seen.has(key)) continue;
          seen.add(key);
          actors.push(a);
        }
        for (const a of actors) {
          const cur = Number(a.system?.hp?.value ?? 0);
          const max = Number(a.system?.hp?.max ?? 999);
          await a.update({ "system.hp.value": Math.min(max, cur + delta) });
        }
        ui.notifications.info(`ПЗ (${delta > 0 ? `+${delta}` : delta}) применено к актёрам: ${actors.length}.`);
      }
    });
  }

  // 9. /засада [биом]
  if (!head || "засада".startsWith(head) || "ambush".startsWith(head)) {
    out.push({
      id: "slash:ambush", cat: "Бой", icon: "fa-khanda",
      label: `/засада ${rest || "по текущему биому"}`,
      sub: "Открыть сцену засады и Конструктор столкновений",
      run: () => game.vedmak?.continent?.openBiomeAmbushScene?.({ biomeKey: rest || undefined, pullParty: true, openBuilder: true })
        ?? game.vedmak?.encounter?.open?.()
    });
  }

  // 10. /фолиант [название]
  if (!head || "фолиант".startsWith(head) || "книга".startsWith(head) || "табличка".startsWith(head) || "свиток".startsWith(head) || "дневник".startsWith(head) || "tome".startsWith(head)) {
    const preset = head.startsWith("таблич") ? "elvenStele"
      : head.startsWith("свит") ? "ancientScroll"
      : head.startsWith("дневник") ? "witcherDiary"
      : "kaerMorhen";
    out.push({
      id: "slash:tome", cat: "Стол", icon: "fa-book-open",
      label: rest ? `/фолиант «${rest}»` : "/фолиант — создать книгу, свиток или табличку",
      sub: rest ? "Сразу создать и открыть конструктор фолианта" : "Открыть мастер выбора из 20 ведьмачьих пресетов",
      run: () => rest
        ? game.vedmak?.tomes?.create?.({ name: rest, preset, open: true })
        : game.vedmak?.tomes?.openCreate?.()
    });
  }

  // 11. /глава [название] или /атмосфера или /медальон
  if (!head || "глава".startsWith(head) || "атмосфера".startsWith(head) || "медальон".startsWith(head) || "chapter".startsWith(head)) {
    if (head && "медальон".startsWith(head)) {
      out.push({
        id: "slash:medallion", cat: "Стол", icon: "fa-shield-cat",
        label: "/медальон — открыть пульт дрожи медальона",
        sub: "Отправить предчувствие выбранной Хронике или игроку",
        run: () => game.vedmak?.atmosphere?.open?.({ tab: "medallion" })
      });
    } else if (head && "атмосфера".startsWith(head)) {
      out.push({
        id: "slash:atmosphere", cat: "Стол", icon: "fa-clapperboard",
        label: "/атмосфера — открыть Режиссёр атмосферы",
        sub: "Хроники игроков, эмбиент-микшер, главы и медальон",
        run: () => game.vedmak?.atmosphere?.open?.()
      });
    } else {
      out.push({
        id: "slash:chapter", cat: "Стол", icon: "fa-clapperboard",
        label: rest ? `/глава «${rest}»` : "/глава — заставка главы / локации",
        sub: rest ? "Показать кинематографичную заставку локации отряду" : "Открыть Режиссёр атмосферы → Заставка главы",
        run: () => rest
          ? game.vedmak?.atmosphere?.quickShowLocationCard?.({ title: rest })
          : game.vedmak?.atmosphere?.open?.({ tab: "chapter" })
      });
    }
  }

  if (!out.length) {
    for (const h of SLASH_HINTS) {
      out.push({ id: `hint:${h.cmd}`, cat: "Подсказка", icon: "fa-terminal", label: h.cmd, sub: h.desc, fill: `${h.cmd.split(" ")[0]} ` });
    }
  }
  return out;
}

/** Определить активного персонажа игрока (выделенный свой токен → назначенный персонаж → первый свой герой). */
function resolvePlayerHero() {
  const firstTok = canvas?.tokens?.controlled?.[0]?.actor;
  if (firstTok?.isOwner) return firstTok;
  const anyTok = canvas?.tokens?.controlled?.find?.(t => t.actor?.isOwner)?.actor;
  if (anyTok) return anyTok;
  const assigned = game.user?.character;
  if (assigned && assigned.isOwner !== false) return assigned;
  return game.actors?.find?.(a => a.type === "character" && a.isOwner) ?? null;
}

/** Собрать безопасные окна и действия, доступные игроку в Палитре игрока. */
function buildPlayerWindowEntries(hero) {
  const v = game.vedmak ?? {};
  const list = [];
  if (hero) {
    list.push({
      id: "ptool:sheet", cat: "Окно", icon: "fa-user-shield",
      label: "Лист персонажа",
      sub: `${hero.name} · открыть карточку героя`,
      img: hero.img,
      run: () => hero.sheet?.render({ force: true })
    });
  }
  if (game.vedmakMap?.open) {
    list.push({
      id: "ptool:map", cat: "Мир", icon: "fa-earth-europe",
      label: "Карта Континента",
      sub: "M · интерактивный атлас, маршруты и метки отряда",
      run: () => game.vedmakMap.open()
    });
  }
  list.push(
    { id: "ptool:partyJournal",  cat: "Отряд",      icon: "fa-compass",           label: "Журнал ведьмака",         sub: "Активные заказы, открытые НИП, фолианты и летопись пути", run: () => v.partyJournal?.open?.() },
    { id: "ptool:playerTrade",   cat: "Отряд",      icon: "fa-handshake",         label: "Обмен с игроком",         sub: "Передать вещи и монеты другому персонажу", run: () => v.playerTrade?.open?.({ actorA: hero }) },
    { id: "ptool:transport",     cat: "Отряд",      icon: "fa-caravan",           label: "Транспорт отряда",        sub: "Повозка, драккар, багажник, прочность и припасы", run: () => v.transport?.open?.() },
    { id: "ptool:camp",          cat: "Отряд",      icon: "fa-campground",        label: "Привал у костра 2.0",     sub: "Отдых, роли на ночь, дозоры и восстановление", run: () => v.partyCamp?.() },
    { id: "ptool:ritualMaster",  cat: "Магия",      icon: "fa-hat-wizard",        label: "Мастер ритуалов",         sub: "Реагенты из сумки и повозки, помощники, Энергия и рунный круг", run: () => v.rituals?.open?.(hero) },
    { id: "ptool:bestiary",      cat: "Справочник", icon: "fa-book-skull",        label: "Бестиарий отряда",        sub: "Изученные чудовища, слабости и заметки", run: () => v.bestiary?.open?.() },
    { id: "ptool:browser",       cat: "Справочник", icon: "fa-book-open",         label: "Единый каталог",          sub: "Поиск по доступным компендиумам системы", run: () => v.browser?.open?.() },
    { id: "ptool:contracts",     cat: "Город",      icon: "fa-scroll",            label: "Доска заказов и фракции", sub: "Активные заказы и репутация персонажа", run: () => v.contracts?.open?.() },
    { id: "ptool:dioramaBoard",  cat: "Город",      icon: "fa-thumbtack",         label: "Доска объявлений",        sub: "Деревянная доска с прибитыми листовками и плакатами", run: () => v.contracts?.open?.({ view: "diorama" }) },
    { id: "ptool:wanted",        cat: "Город",      icon: "fa-fire",              label: "Личный розыск",           sub: "Дурная слава персонажа по регионам", run: () => v.wanted?.open?.() ?? v.contracts?.open?.({ tab: "wanted" }) },
    { id: "ptool:bank",          cat: "Город",      icon: "fa-landmark",          label: "Континентальный банк",    sub: "Счета, векселя, займы и переводы", run: () => v.bank?.open?.() },
    { id: "ptool:tavern",        cat: "Город",      icon: "fa-beer-mug-empty",    label: "Таверна",                 sub: "Кости, гвинт и азартные игры", run: () => v.tavern?.open?.() },
    { id: "ptool:investigation", cat: "Город",      icon: "fa-magnifying-glass",  label: "Расследования",           sub: "Улики, доска нитей и Фокус", run: () => v.investigation?.open?.() },
    { id: "ptool:hunting",       cat: "Мир",        icon: "fa-paw",               label: "Путь охотника",           sub: "Выслеживание, охота, рыбалка и добыча", run: () => v.hunting?.open?.() }
  );

  // Карты отношений — только если есть хотя бы одна открытая (не скрытая) схема
  let relMaps = [];
  try { relMaps = visibleMaps(); } catch { relMaps = []; }
  if (relMaps.length > 0 && v.relations?.open) {
    list.push({
      id: "ptool:relations", cat: "Связи", icon: "fa-diagram-project",
      label: "Карты отношений",
      sub: relMaps.length === 1 ? relMaps[0].name : `Доступно схем: ${relMaps.length}`,
      run: () => v.relations.open("", relMaps[0].id)
    });
    if (relMaps.length > 1) {
      for (const m of relMaps) {
        list.push({
          id: `ptool:rel:${m.id}`, cat: "Связи", icon: "fa-diagram-project",
          label: `Связи: ${m.name}`,
          sub: "Открыть видимую карту отношений",
          run: () => v.relations.open("", m.id)
        });
      }
    }
  }

  // Трекер соцбоя (подвкладка «Социальный бой» или отдельное окно, если зарегистрировано)
  let verbalOn = true;
  try { verbalOn = game.settings.get(SYSTEM_ID, "verbalDuel") !== false; } catch {}
  if (verbalOn) {
    list.push({
      id: "ptool:verbalDuel", cat: "Соцбой", icon: "fa-comments",
      label: "Трекер соцбоя",
      sub: hero ? `Социальный бой и Решительность · ${hero.name}` : "Словесная дуэль и Решительность",
      run: async () => {
        if (typeof v.verbalDuel?.open === "function") return v.verbalDuel.open();
        if (typeof v.verbal?.open === "function") return v.verbal.open();
        const target = hero ?? resolvePlayerHero();
        if (!target?.sheet) {
          ui.notifications?.warn?.("Назначьте своего персонажа или выделите его токен.");
          return;
        }
        target.sheet.tabGroups ??= {};
        target.sheet.tabGroups.primary = "combat";
        target.sheet.tabGroups.combat = "social";
        await target.sheet.render({ force: true });
        target.sheet.changeTab?.("combat", "primary");
        target.sheet.changeTab?.("social", "combat");
      }
    });
  }
  return list;
}

/** Поиск для игрока: оружие, магия, носимая алхимия, навыки героя, безопасные окна, открытые города карты, свои актёры и журналы. */
function queryPlayerPalette(rawQuery = "") {
  const trimmed = String(rawQuery ?? "").trim();
  // Строго блокируем все слэш-команды ведущего для не-ГМ
  if (trimmed.startsWith("/")) return [];

  const q = normName(trimmed);
  const hero = resolvePlayerHero();
  const scored = [];
  const push = (item, text, baseScore = 0) => {
    if (!q) {
      scored.push({ item, score: baseScore });
      return;
    }
    const hay = normName(text);
    if (!hay.includes(q)) return;
    const lblNorm = normName(item.label);
    const prefix = lblNorm.startsWith(q) ? 50 : 0;
    scored.push({ item, score: baseScore + prefix + (lblNorm.includes(q) ? 20 : 0) });
  };

  // 1. Снаряжение, магия, алхимия и навыки активного персонажа игрока
  const quickWeapons = [];
  const quickSpells = [];
  const quickAlchemy = [];
  if (hero) {
    // Экипированное оружие (атака в 1 клик)
    for (const w of hero.itemTypes?.weapon ?? []) {
      if (!w.system?.equipped || isAway(w, hero)) continue;
      const dmg = [w.system.damage, w.system.silverDamage ? `сер. ${w.system.silverDamage}` : ""].filter(Boolean).join(" / ");
      const skLbl = SKILLS[w.system.skill]?.label ?? "";
      const entry = {
        id: `pwep:${w.id}`, cat: "Оружие", icon: "fa-sword",
        label: w.name,
        sub: `Атака${dmg ? ` · ${dmg}` : ""}${skLbl ? ` · ${skLbl}` : ""} · ${hero.name}`,
        img: w.img,
        run: ({ shift } = {}) => hero.attack(w, { skipDialog: !!shift })
      };
      quickWeapons.push(entry);
      push(entry, `${w.name} оружие атака удар ${skLbl}`, 115);
    }

    // Заклинания, знаки, инвокации, ритуалы, порчи, дары (сотворение в 1 клик)
    for (const sp of hero.itemTypes?.spell ?? []) {
      const kindLbl = SPELL_KIND_LABELS[sp.system?.kind] ?? "Магия";
      const sta = Number(sp.system?.staCost ?? 0);
      const entry = {
        id: `psp:${sp.id}`, cat: kindLbl, icon: "fa-wand-sparkles",
        label: sp.name,
        sub: `Сотворить · ${kindLbl}${sta > 0 ? ` · Вын ${sta}` : ""} · ${hero.name}`,
        img: sp.img,
        run: ({ shift } = {}) => hero.cast(sp, { skipDialog: !!shift })
      };
      quickSpells.push(entry);
      push(entry, `${sp.name} магия заклинание знак инвокация ритуал порча ${kindLbl}`, 110);
    }

    // Носимые (!isAway) зелья, эликсиры, масла, бомбы, отвары, составы (применение в 1 клик)
    for (const al of hero.itemTypes?.alchemical ?? []) {
      const qty = Number(al.system?.quantity ?? 1);
      if (qty <= 0 || isAway(al, hero)) continue;
      const actKey = al.system?.use?.action || "";
      const verb = (actKey && ALCHEMY_ACTIONS[actKey] && ALCHEMY_ACTIONS[actKey] !== "—")
        ? ALCHEMY_ACTIONS[actKey]
        : "Применить";
      const kindLbl = ALCHEMY_KINDS[al.system?.kind] ?? "Алхимия";
      const entry = {
        id: `pal:${al.id}`, cat: "Алхимия", icon: "fa-flask",
        label: qty > 1 ? `${al.name} ×${qty}` : al.name,
        sub: `${verb} · ${kindLbl} · ${hero.name}`,
        img: al.img,
        run: () => useAlchemical(hero, al)
      };
      quickAlchemy.push(entry);
      push(entry, `${al.name} зелье эликсир масло бомба отвар состав алхимия ${kindLbl} ${verb}`, 108);
    }

    // Навыки персонажа (проверка в 1 клик — только при введённом поиске, чтобы не забивать пустой экран)
    if (q) {
      for (const [k, s] of Object.entries(SKILLS)) {
        const sk = hero.system?.skills?.[k];
        if (!sk) continue;
        const statDef = STATS[s.stat];
        const base = sk.base ?? 0;
        push({
          id: `psk:${k}`, cat: "Навык", icon: "fa-dice-d10",
          label: s.label,
          sub: `Проверка (${statDef?.abbr ?? ""}) · база ${base} · ${hero.name}`,
          run: ({ shift } = {}) => hero.rollSkill(k, { skipDialog: !!shift })
        }, `${s.label} ${k} навык проверка ${statDef?.label ?? ""} ${statDef?.abbr ?? ""}`, 95);
      }
    }
  }

  // 2. Безопасные окна и действия игрока
  const windows = buildPlayerWindowEntries(hero);
  if (!q) {
    const emptyList = [
      ...quickWeapons.slice(0, 2),
      ...quickSpells.slice(0, 2),
      ...quickAlchemy.slice(0, 2),
      ...windows
    ];
    return emptyList.slice(0, 14);
  }
  for (const w of windows) {
    push(w, `${w.label} ${w.sub} ${w.cat}`, 100);
  }

  // 3. Собственные актёры игрока (строго OWNER)
  const typeLbl = { character: "Герой", monster: "Спутник", settlement: "Поселение", loot: "Сумка/Склад", unit: "Отряд", estate: "Владение" };
  for (const a of game.actors?.contents ?? []) {
    if (!a.isOwner) continue;
    const subParts = [typeLbl[a.type] ?? "Актёр"];
    if (a.type === "character" || a.type === "monster") {
      subParts.push(`ПЗ ${a.system?.hp?.value ?? 0}/${a.system?.hp?.max ?? 0}`);
    }
    push({
      id: `pact:${a.id}`, cat: typeLbl[a.type] ?? "Актёр", icon: a.type === "character" ? "fa-user-shield" : "fa-user",
      label: a.name,
      sub: subParts.join(" · "),
      img: a.img,
      run: () => a.sheet?.render({ force: true })
    }, a.name, 70);
  }

  // 4. Журналы и Фолианты с правом Наблюдателя (OBSERVER+)
  const TOME_CATS = {
    tome:   { cat: "Фолиант",  icon: "fa-book" },
    scroll: { cat: "Свиток",   icon: "fa-scroll" },
    tablet: { cat: "Табличка", icon: "fa-monument" },
    diary:  { cat: "Дневник",  icon: "fa-book-journal-whills" }
  };
  for (const j of game.journal?.contents ?? []) {
    if (!j.testUserPermission?.(game.user, "OBSERVER")) continue;
    const tc = j.flags?.[SYSTEM_ID]?.tome;
    const meta = tc ? (TOME_CATS[tc.format] ?? TOME_CATS.tome) : { cat: "Журнал", icon: "fa-book-journal-whills" };
    push({
      id: `pjrn:${j.id}`, cat: meta.cat, icon: meta.icon,
      label: j.name,
      sub: tc?.subtitle ? `${tc.subtitle} · стр.: ${j.pages?.size ?? 0}` : `Страниц: ${j.pages?.size ?? 0}`,
      run: () => j.sheet?.render({ force: true })
    }, `${j.name} ${tc?.subtitle ?? ""} ${meta.cat}`, tc ? 66 : 60);
  }

  // 5. Видимые поселения на Карте Континента (без gmOnly/скрытых и с учётом тумана войны)
  if (typeof game.vedmakMap?.focusPlaceByName === "function" && typeof game.vedmakMap?.getPlaces === "function") {
    const places = getCachedMapPlaces();
    for (const p of places) {
      if (!p?.ru || p.gmOnly || p.hidden || p.deleted) continue;
      push({
        id: `pmap:${p.id || p.ru}`, cat: "Континент", icon: "fa-location-dot",
        label: p.ru,
        sub: "Показать поселение на Карте Континента",
        run: async () => {
          await game.vedmakMap.open?.();
          await game.vedmakMap.focusPlaceByName(p.ru);
        }
      }, p.ru, 55);
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label, "ru"));
  return scored.slice(0, 18).map(x => x.item);
}

/** Собрать единую выдачу по поисковой строке (для ГМ: инструменты + сцены + актёры + журналы + часы + карта; для игрока: Палитра игрока). */
export function queryCommandPalette(rawQuery = "") {
  if (!game.user?.isGM) return queryPlayerPalette(rawQuery);

  const trimmed = String(rawQuery ?? "").trim();
  if (trimmed.startsWith("/")) return matchSlashCommands(trimmed);

  const q = normName(trimmed);
  const scored = [];
  const push = (item, text, baseScore = 0) => {
    if (!q) {
      scored.push({ item, score: baseScore });
      return;
    }
    const hay = normName(text);
    if (!hay.includes(q)) return;
    const prefix = normName(item.label).startsWith(q) ? 50 : 0;
    scored.push({ item, score: baseScore + prefix + (normName(item.label).includes(q) ? 20 : 0) });
  };

  // 1. Инструменты ГМ
  for (const t of buildToolEntries()) {
    push(t, `${t.label} ${t.sub} ${t.cat}`, 100);
  }

  // Если запрос пуст — показываем топ-инструменты + закреплённые часы + слэш-подсказки
  if (!q) {
    const clocks = (game.settings.get(SYSTEM_ID, "progressClocks")?.clocks ?? []).slice(0, 3);
    for (const c of clocks) {
      scored.push({
        score: 80,
        item: {
          id: `clk:${c.id}`, cat: "Часы", icon: "fa-clock",
          label: `${c.name} (${c.filled}/${c.segments})`,
          sub: "Enter — тикнуть +1",
          run: () => game.vedmak?.clocks?.tick?.(c.id, 1)
        }
      });
    }
    return scored.slice(0, 14).map(x => x.item);
  }

  // 2. Сцены (Enter — открыть, Shift+Enter — активировать)
  for (const sc of game.scenes?.contents ?? []) {
    push({
      id: `sc:${sc.id}`, cat: "Сцена", icon: "fa-map",
      label: sc.name,
      sub: sc.active ? "Активная сцена · Enter — перейти" : "Enter — посмотреть · Shift+Enter — активировать",
      run: async ({ shift } = {}) => shift ? sc.activate() : sc.view()
    }, sc.name, 75);
  }

  // 3. Актёры (герои, НИП, чудовища, поселения, лавки)
  const typeLbl = { character: "Герой", monster: "НИП/Монстр", settlement: "Поселение", loot: "Лавка/Склад", unit: "Отряд", estate: "Владение" };
  for (const a of game.actors?.contents ?? []) {
    const meta = a.getFlag(SYSTEM_ID, "npcMeta");
    const subParts = [typeLbl[a.type] ?? a.type];
    if (meta?.location) subParts.push(meta.location);
    if (meta?.faction) subParts.push(meta.faction);
    if (a.type === "character" || a.type === "monster") {
      subParts.push(`ПЗ ${a.system?.hp?.value ?? 0}/${a.system?.hp?.max ?? 0}`);
    }
    push({
      id: `act:${a.id}`, cat: typeLbl[a.type] ?? "Актёр", icon: a.type === "character" ? "fa-user-shield" : "fa-user",
      label: a.name,
      sub: subParts.join(" · "),
      img: a.img,
      run: () => a.sheet?.render({ force: true })
    }, `${a.name} ${meta?.location ?? ""} ${meta?.faction ?? ""} ${meta?.role ?? ""}`, 70);
  }

  // 4. Журналы и Фолианты
  const TOME_CATS = {
    tome:   { cat: "Фолиант",  icon: "fa-book" },
    scroll: { cat: "Свиток",   icon: "fa-scroll" },
    tablet: { cat: "Табличка", icon: "fa-monument" },
    diary:  { cat: "Дневник",  icon: "fa-book-journal-whills" }
  };
  for (const j of game.journal?.contents ?? []) {
    const tc = j.flags?.[SYSTEM_ID]?.tome;
    const meta = tc ? (TOME_CATS[tc.format] ?? TOME_CATS.tome) : { cat: "Журнал", icon: "fa-book-journal-whills" };
    push({
      id: `jrn:${j.id}`, cat: meta.cat, icon: meta.icon,
      label: j.name,
      sub: tc?.subtitle ? `${tc.subtitle} · стр.: ${j.pages?.size ?? 0}` : `Страниц: ${j.pages?.size ?? 0}`,
      run: () => j.sheet?.render({ force: true })
    }, `${j.name} ${tc?.subtitle ?? ""} ${meta.cat}`, tc ? 66 : 60);
  }

  // 5. Часы прогресса
  for (const c of game.settings.get(SYSTEM_ID, "progressClocks")?.clocks ?? []) {
    push({
      id: `clk:${c.id}`, cat: "Часы", icon: "fa-clock",
      label: `${c.name} (${c.filled}/${c.segments})`,
      sub: "Enter — тикнуть +1 · Shift+Enter — откат −1",
      run: ({ shift } = {}) => game.vedmak?.clocks?.tick?.(c.id, shift ? -1 : 1)
    }, c.name, 68);
  }

  // 6. Поселения на карте Континента (если модуль vedmak-map активен)
  if (typeof game.vedmakMap?.focusPlaceByName === "function") {
    const places = getCachedMapPlaces();
    for (const p of places) {
      if (!p?.ru) continue;
      push({
        id: `map:${p.id || p.ru}`, cat: "Континент", icon: "fa-location-dot",
        label: p.ru,
        sub: "Показать поселение на Карте Континента",
        run: async () => {
          await game.vedmakMap.open?.();
          await game.vedmakMap.focusPlaceByName(p.ru);
        }
      }, p.ru, 55);
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label, "ru"));
  return scored.slice(0, 18).map(x => x.item);
}

/* -------------------------------------------------------------------------- */
/*  Нативный <dialog closedby="any"> Командной палитры                        */
/* -------------------------------------------------------------------------- */

let dialogEl = null;
let curItems = [];
let activeIdx = 0;
let cachedPlacesRef = null;
let cachedPlacesTs = 0;

function getCachedMapPlaces() {
  const now = Date.now();
  if (cachedPlacesRef && now - cachedPlacesTs < 15000) return cachedPlacesRef;
  cachedPlacesRef = game.vedmakMap?.getPlaces?.() ?? [];
  cachedPlacesTs = now;
  return cachedPlacesRef;
}

function renderList(listEl) {
  if (!listEl) return;
  if (!curItems.length) {
    listEl.innerHTML = game.user?.isGM
      ? `<div class="vd-cp-empty">Ничего не найдено. Попробуйте слэш-команду: <code>/время +2ч</code>, <code>/нип стражник</code>, <code>/проверка внимание 14</code>.</div>`
      : `<div class="vd-cp-empty">Ничего не найдено. Введите название оружия, заклинания, навыка, зелья или окна (Привал, Бестиарий, Каталог, Банк…).</div>`;
    return;
  }
  activeIdx = Math.max(0, Math.min(activeIdx, curItems.length - 1));
  listEl.innerHTML = curItems.map((it, idx) => `
    <button type="button" class="vd-cp-row${idx === activeIdx ? " is-active" : ""}" data-idx="${idx}" role="option" aria-selected="${idx === activeIdx ? "true" : "false"}">
      <span class="vd-cp-ico">${it.img ? `<img src="${esc(it.img)}" alt="">` : `<i class="fa-solid ${esc(it.icon || "fa-bolt")}" aria-hidden="true"></i>`}</span>
      <span class="vd-cp-txt">
        <b>${esc(it.label)}</b>
        <small>${esc(it.sub || "")}</small>
      </span>
      <span class="vd-cp-cat">${esc(it.cat || "")}</span>
    </button>`).join("");
  listEl.querySelector(".vd-cp-row.is-active")?.scrollIntoView({ block: "nearest" });
}

async function runItem(idx, { shift = false } = {}) {
  const it = curItems[idx];
  if (!it) return;
  if (it.fill) {
    const inp = dialogEl?.querySelector(".vd-cp-input");
    if (inp) {
      inp.value = it.fill;
      inp.focus();
      curItems = queryCommandPalette(inp.value);
      activeIdx = 0;
      renderList(dialogEl.querySelector(".vd-cp-list"));
    }
    return;
  }
  dialogEl?.close("run");
  await it.run?.({ shift });
}

function syncDialogMode(dlg) {
  if (!dlg) return;
  const gm = Boolean(game.user?.isGM);
  const titleEl = dlg.querySelector("#vd-cp-title");
  if (titleEl) titleEl.textContent = gm ? GM_TITLE : PLAYER_TITLE;
  const icoEl = dlg.querySelector(".vd-cp-head-l i");
  if (icoEl) icoEl.className = gm ? "fa-solid fa-terminal" : "fa-solid fa-compass";
  const inp = dlg.querySelector(".vd-cp-input");
  if (inp) inp.placeholder = gm ? GM_PLACEHOLDER : PLAYER_PLACEHOLDER;
  const chipsEl = dlg.querySelector(".vd-cp-chips");
  if (chipsEl) {
    chipsEl.hidden = !gm;
    chipsEl.style.display = gm ? "" : "none";
  }
  const footEl = dlg.querySelector(".vd-cp-foot");
  if (footEl) {
    footEl.innerHTML = gm
      ? `<span><kbd>↑</kbd><kbd>↓</kbd> выбор</span><span><kbd>Enter</kbd> открыть / выполнить</span><span><kbd>Shift+Enter</kbd> альт. действие (активировать сцену)</span>`
      : `<span><kbd>↑</kbd><kbd>↓</kbd> выбор</span><span><kbd>Enter</kbd> выполнить / открыть</span><span><kbd>Shift+Enter</kbd> быстрый бросок без диалога</span>`;
  }
}

function ensureDialog() {
  if (dialogEl?.isConnected) return dialogEl;
  const dlg = document.createElement("dialog");
  dlg.id = DIALOG_ID;
  dlg.className = "vedmak vd-cp-dialog";
  dlg.setAttribute("closedby", "any");
  dlg.setAttribute("aria-labelledby", "vd-cp-title");
  dlg.innerHTML = `
    <div class="vd-cp-shell">
      <header class="vd-cp-head">
        <div class="vd-cp-head-l">
          <i class="fa-solid fa-terminal" aria-hidden="true"></i>
          <h1 id="vd-cp-title">${GM_TITLE}</h1>
        </div>
        <button type="button" class="vd-cp-close" aria-label="Закрыть"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </header>
      <div class="vd-cp-search-bar">
        <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
        <input type="search" class="vd-cp-input" autofocus autocomplete="off" spellcheck="false"
          placeholder="${GM_PLACEHOLDER}">
        <kbd>Esc</kbd>
      </div>
      <div class="vd-cp-chips" aria-label="Быстрые команды">
        ${SLASH_HINTS.slice(0, 6).map(h => `<button type="button" class="vd-cp-chip" data-fill="${esc(h.cmd.split(" ")[0])} " title="${esc(h.desc)}">${esc(h.cmd.split(" ")[0])}</button>`).join("")}
      </div>
      <div class="vd-cp-list" role="listbox" aria-label="Результаты поиска"></div>
      <footer class="vd-cp-foot">
        <span><kbd>↑</kbd><kbd>↓</kbd> выбор</span>
        <span><kbd>Enter</kbd> открыть / выполнить</span>
        <span><kbd>Shift+Enter</kbd> альт. действие (активировать сцену)</span>
      </footer>
    </div>`;

  const inp = dlg.querySelector(".vd-cp-input");
  const listEl = dlg.querySelector(".vd-cp-list");

  dlg.querySelector(".vd-cp-close")?.addEventListener("click", () => dlg.close("cancel"));
  dlg.addEventListener("close", () => { dlg.returnValue = ""; });

  // Fallback for browsers without native <dialog closedby="any"> support (pointerdown + pointerup outside rect)
  const DlgCtor = globalThis.HTMLDialogElement;
  if (!DlgCtor || !("closedBy" in DlgCtor.prototype)) {
    const outside = e => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dlg.addEventListener("pointerdown", e => { pressedOutside = outside(e); });
    dlg.addEventListener("pointerup", e => { if (pressedOutside && outside(e)) dlg.close("backdrop"); });
  }

  inp.addEventListener("input", () => {
    curItems = queryCommandPalette(inp.value);
    activeIdx = 0;
    renderList(listEl);
  });

  inp.addEventListener("keydown", ev => {
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      if (curItems.length) { activeIdx = (activeIdx + 1) % curItems.length; renderList(listEl); }
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      if (curItems.length) { activeIdx = (activeIdx - 1 + curItems.length) % curItems.length; renderList(listEl); }
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      runItem(activeIdx, { shift: ev.shiftKey });
    } else if (ev.key === "Tab" && curItems[activeIdx]?.fill) {
      ev.preventDefault();
      runItem(activeIdx);
    }
  });

  listEl.addEventListener("click", ev => {
    const row = ev.target.closest(".vd-cp-row");
    if (!row) return;
    runItem(Number(row.dataset.idx), { shift: ev.shiftKey });
  });

  dlg.querySelector(".vd-cp-chips")?.addEventListener("click", ev => {
    if (!game.user?.isGM) return;
    const ch = ev.target.closest("[data-fill]");
    if (!ch) return;
    inp.value = ch.dataset.fill;
    inp.focus();
    curItems = queryCommandPalette(inp.value);
    activeIdx = 0;
    renderList(listEl);
  });

  syncDialogMode(dlg);
  document.body.append(dlg);
  dialogEl = dlg;
  return dlg;
}

/** Открыть Командную палитру (ведущего или «Палитру игрока» — с необязательным предзаполнением строки). */
export function openCommandPalette(initialQuery = "") {
  cachedPlacesRef = null;
  const dlg = ensureDialog();
  syncDialogMode(dlg);
  const inp = dlg.querySelector(".vd-cp-input");
  const listEl = dlg.querySelector(".vd-cp-list");
  const cleanInit = !game.user?.isGM && String(initialQuery ?? "").trim().startsWith("/")
    ? ""
    : String(initialQuery ?? "");
  if (inp) inp.value = cleanInit;
  curItems = queryCommandPalette(inp?.value ?? "");
  activeIdx = 0;
  renderList(listEl);
  if (!dlg.open) dlg.showModal();
  inp?.focus();
  inp?.select?.();
  return dlg;
}

export function closeCommandPalette() {
  if (dialogEl?.open) dialogEl.close("api");
}

export function toggleCommandPalette() {
  if (dialogEl?.open) return closeCommandPalette();
  return openCommandPalette();
}
