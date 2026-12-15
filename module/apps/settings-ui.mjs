// Улучшенное окно настроек Foundry (#settings-config) и кнопка быстрого входа в боковой панели:
// единый стиль «Гравюра», настройки системы «Ведьмак: НРИ» разложены по 8 вкладкам (открыта одна, PLAN 4.310),
// фильтр Мир/Клиент, вкладка «Хоумрулы» с карточкой и своим окном настройки у каждого хоумрула, тумблеры и учёт правок.

import { SYSTEM_ID, esc } from "../util.mjs";
import { ctOptions, COMBAT_TECH_DEFAULTS } from "../config/combat-techniques.mjs";
import { huntOptions } from "../config/hunters-path-core.mjs";
import { HOMEBREW_FEATURES, HOMEBREW_MASTER_KEYS } from "../features/registry.mjs";
import { HOMEBREW_CATEGORIES, HOMEBREW_UI, optionLabel } from "../config/homebrew-ui.mjs";
import { ensureRareCss } from "./lazy-ui.mjs";

const SYSTEM_GROUPS = [
  {
    id: "rules",
    short: "Правила",
    title: "Необязательные правила",
    subtitle: "Механики корника и книг, которые включаются по желанию стола",
    icon: "fa-solid fa-book-skull",
    keys: [
      "adrenaline", "booksMonsters", "monsterExtraAction",
      "verbalDuel", "investigation", "coinWeight", "allowBrowserBuy"
    ]
  },
  {
    id: "homebrew",
    short: "Хоумрулы",
    title: "Хоумрулы",
    subtitle: "Своды правил сообщества: каждый включается целиком, доп. опции — в его окне «Настроить»",
    icon: "fa-solid fa-flask",
    homebrew: true,
    keys: HOMEBREW_FEATURES.flatMap(f => [f.master, ...(f.menuKey ? [f.menuKey] : [])])
  },
  {
    id: "combat",
    short: "Бой",
    title: "Бой и автоматизация",
    subtitle: "Авто-защита и авто-урон, групповая инициатива, боеприпасы и шаблоны зон",
    icon: "fa-solid fa-shield-halved",
    keys: ["autoDefense", "autoDamage", "autoApply", "groupInitiative", "ammo", "zones"]
  },
  {
    id: "world",
    short: "Мир",
    title: "Континент, валюты и школы",
    subtitle: "Текущая территория социального статуса, курсы монет и свои ведьмачьи школы",
    icon: "fa-solid fa-earth-europe",
    keys: ["region", "mapAutoRegion", "witcherSchoolsMenu", "currencyMenu"]
  },
  {
    id: "calendar",
    short: "Календарь",
    title: "Календарь и атмосфера",
    subtitle: "Смена дня и ночи на сценах, погода, анонсы и наэкранные часы",
    icon: "fa-solid fa-moon",
    keys: ["calendarScenes", "calendarNight", "calendarAnnounce", "calendarClock"]
  },
  {
    id: "realm",
    short: "Поселения",
    title: "Поселения и королевство",
    subtitle: "Месячные события, одобрение подданных, оверлей карты и проверка связей",
    icon: "fa-solid fa-crown",
    keys: ["settlementEvents", "settlementNeedsApproval", "settlementWeekPreview", "realmMap", "worldCheckOnLoad"]
  },
  {
    id: "interface",
    short: "Интерфейс",
    title: "Интерфейс, звук и графика",
    subtitle: "Личные настройки игрока: худ, Нексус, масштаб листа, звук и анимации",
    icon: "fa-solid fa-sliders",
    keys: [
      "combatHud", "hudOutOfCombat", "sceneNexus", "characterSheetScale",
      "themedCursor", "lightGraphics",
      "fxSound", "fxVolume", "fxScene", "fxJB2A", "fxUi"
    ]
  },
  {
    id: "tools",
    short: "Сервис",
    title: "Обслуживание мира",
    subtitle: "Сохранённые правки компендиумов и очистка зависших эффектов",
    icon: "fa-solid fa-wrench",
    layout: "grid2",
    keys: ["packEditsMenu", "cleanupMenu"]
  }
];

/** Форматирование живых подписей для числовых ползунков системы. */
const RANGE_FORMATS = {
  characterSheetScale: v => `${Math.round(Number(v) * 100)}%`,
  fxVolume: v => `${Math.round(Number(v) * 100)}%`,
  calendarNight: v => `${Math.round(Number(v) * 100)}%`,
  settlementEvents: v => `${Math.round(Number(v))}%`
};

const CONTROL_SELECTOR = "input[name], select[name], textarea[name], range-picker[name], file-picker[name], color-picker[name], multi-select[name]";

/** Узнать ключ (без префикса vedmak.) и область (world/client) для строки .form-group. */
function inspectGroupEntry(fg) {
  const menuBtn = fg.querySelector(".form-fields > button[data-key]");
  if (menuBtn) {
    const fullKey = menuBtn.dataset.key || "";
    const shortKey = fullKey.startsWith(`${SYSTEM_ID}.`) ? fullKey.slice(SYSTEM_ID.length + 1) : fullKey;
    const menuCfg = game.settings.menus.get(fullKey);
    return { fullKey, shortKey, isMenu: true, scope: menuCfg?.restricted ? "world" : "client" };
  }
  const field = fg.querySelector(CONTROL_SELECTOR);
  const fullKey = field?.getAttribute("name") || "";
  const shortKey = fullKey.startsWith(`${SYSTEM_ID}.`) ? fullKey.slice(SYSTEM_ID.length + 1) : fullKey;
  const settingCfg = game.settings.settings.get(fullKey);
  const scope = settingCfg?.scope === "world" ? "world" : "client";
  return { fullKey, shortKey, isMenu: false, scope };
}

/** Прочитать текущее сериализованное значение контрола для отслеживания несохранённых правок. */
function controlValue(el) {
  if (!el) return "";
  if (el.tagName === "RANGE-PICKER") return String(el.value ?? el.querySelector("input[type='range']")?.value ?? "");
  if (el.tagName === "MULTI-SELECT") return Array.isArray(el.value) ? el.value.join(",") : String(el.value ?? "");
  if (el.tagName === "FILE-PICKER" || el.tagName === "COLOR-PICKER") return String(el.value ?? el.querySelector("input")?.value ?? "");
  if (el.type === "checkbox") return el.checked ? "1" : "0";
  return String(el.value ?? "");
}

/** Обогатить один .form-group: тумблер для чекбокса, живой процент у ползунка, метка типа. */
function decorateFormGroup(fg, { shortKey = "", scope = "", showScopeBadge = false } = {}) {
  fg.classList.add("vd-set-row");
  if (scope) fg.dataset.vdScope = scope;
  if (shortKey) fg.dataset.vdKey = shortKey;

  const fields = fg.querySelector(":scope > .form-fields");
  const label = fg.querySelector(":scope > label");

  // Определяем тип контрола для выравнивания
  const checkbox = fields?.querySelector(":scope > input[type='checkbox']");
  const rangePicker = fields?.querySelector(":scope > range-picker");
  const submenuBtn = fields?.querySelector(":scope > button[data-key]");
  const selectEl = fields?.querySelector(":scope > select");

  if (checkbox) {
    fg.dataset.vdKind = "toggle";
    checkbox.classList.add("vd-switch");
  } else if (rangePicker) {
    fg.dataset.vdKind = "range";
    const fmt = RANGE_FORMATS[shortKey];
    if (fmt && fields && !fields.querySelector(".vd-range-pill")) {
      const pill = document.createElement("span");
      pill.className = "vd-range-pill";
      const sync = () => {
        const raw = rangePicker.querySelector("input[type='range']")?.value ?? rangePicker.getAttribute("value") ?? rangePicker.value;
        pill.textContent = fmt(raw);
      };
      sync();
      rangePicker.addEventListener("input", sync);
      rangePicker.addEventListener("change", sync);
      fields.append(pill);
    }
  } else if (submenuBtn) {
    fg.dataset.vdKind = "menu";
    submenuBtn.classList.add("vd-set-action-btn");
  } else if (selectEl) {
    fg.dataset.vdKind = "select";
  } else {
    fg.dataset.vdKind = "input";
  }

  // Метка «Хоумрул» для опциональных дополнений сообщества (убирает дубль «(хоумрул)» из текста заголовка)
  if (HOMEBREW_MASTER_KEYS.has(shortKey) && label && !label.querySelector(".vd-hb-tag")) {
    fg.classList.add("is-homebrew-master");
    for (const node of [...label.childNodes]) {
      if (node.nodeType === Node.TEXT_NODE && /\(хоумрул\)/i.test(node.textContent || "")) {
        node.textContent = node.textContent.replace(/\s*\(хоумрул\)\s*/gi, " ").trimEnd();
      }
    }
    const hb = document.createElement("span");
    hb.className = "vd-hb-tag";
    hb.textContent = "Хоумрул";
    hb.title = "Опциональное дополнение сообщества: безопасно включается и выключается в любой момент";
    label.append(hb);
  }

  // Компактная метка области (Мир / Клиент), только когда пользователю видны обе области
  if (showScopeBadge && label && !label.querySelector(".vd-scope-tag")) {
    const tag = document.createElement("span");
    tag.className = `vd-scope-tag ${scope === "world" ? "is-world" : "is-client"}`;
    tag.textContent = scope === "world" ? "Мир" : "Клиент";
    tag.title = scope === "world" ? "Настройка всего мира (для всех игроков)" : "Личная настройка этого браузера";
    label.append(tag);
  }
}

/** Оформить боковую навигацию: иконки категорий, подсказка поиска, кнопка очистки. */
function enhanceSidebar(root) {
  const searchWrap = root.querySelector("aside search");
  const searchInput = searchWrap?.querySelector("input[type='search']");
  if (searchInput) {
    searchInput.placeholder = "Поиск по настройкам…";
    if (!searchWrap.querySelector(".vd-search-icon")) {
      const ico = document.createElement("i");
      ico.className = "fa-solid fa-magnifying-glass vd-search-icon";
      ico.setAttribute("aria-hidden", "true");
      searchWrap.prepend(ico);
    }
    if (!searchWrap.querySelector(".vd-search-clear")) {
      const clr = document.createElement("button");
      clr.type = "button";
      clr.className = "vd-search-clear plain";
      clr.title = "Очистить поиск";
      clr.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
      clr.hidden = !searchInput.value;
      clr.addEventListener("click", () => {
        searchInput.value = "";
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
        searchInput.focus();
      });
      searchInput.addEventListener("input", () => { clr.hidden = !searchInput.value; });
      searchInput.addEventListener("keydown", ev => {
        if (ev.key === "Escape" && searchInput.value) {
          ev.stopPropagation();
          searchInput.value = "";
          searchInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
      });
      searchWrap.append(clr);
    }
  }

  // Иконки для вкладок категорий и визуальный разделитель после системы
  const nav = root.querySelector("aside nav.tabs");
  if (!nav) return;
  const tabBtns = [...nav.querySelectorAll(":scope > button[data-tab]")];
  for (const btn of tabBtns) {
    const id = btn.dataset.tab;
    btn.classList.add(`vd-cat-${id === "core" ? "core" : id === "system" ? "system" : "module"}`);
    if (!btn.querySelector(".vd-tab-ico")) {
      const ico = document.createElement("i");
      ico.className = `vd-tab-ico ${
        id === "core" ? "fa-solid fa-gear"
          : id === "system" ? "fa-solid fa-shield-halved"
            : "fa-solid fa-puzzle-piece"
      }`;
      ico.setAttribute("aria-hidden", "true");
      btn.prepend(ico);
    }
  }
  const sysBtn = nav.querySelector(":scope > button[data-tab='system']");
  if (sysBtn && sysBtn.nextElementSibling && !nav.querySelector(".vd-nav-sep")) {
    const sep = document.createElement("div");
    sep.className = "vd-nav-sep";
    sep.innerHTML = "<span>Модули</span>";
    sysBtn.after(sep);
  }
}

/** Последняя открытая вкладка системы: окно настроек открывается снова на ней. */
let lastSystemTab = "rules";

const settingValue = key => { try { return game.settings.get(SYSTEM_ID, key); } catch { return undefined; } };

/** Открыть окно настройки хоумрула (лениво: стили редких окон и сам модуль окна). */
export async function openHomebrew(featureId) {
  const [, m] = await Promise.all([ensureRareCss(), import("./homebrew-config.mjs")]);
  return m.openHomebrewConfig(featureId);
}

/** Строка состояния доп. опций хоумрула для карточки: «2 из 4 опций», выбранный режим и т. п. */
function homebrewSummary(f) {
  if (f.id === "combatTechniques") {
    const opts = ctOptions();
    const bools = Object.entries(COMBAT_TECH_DEFAULTS).filter(([, v]) => typeof v === "boolean");
    return `Модулей включено: ${bools.filter(([k]) => opts[k]).length} из ${bools.length}`;
  }
  if (f.id === "huntersPath") {
    const opts = huntOptions();
    const p = opts.presets.find(x => x.key === opts.defaultPreset) ?? opts.presets[0];
    return p ? `Вылазка по умолчанию: ${p.label} (${p.mod > 0 ? `+${p.mod}` : p.mod})` : "";
  }
  const subs = f.subs ?? [];
  if (!subs.length) return "Без доп. опций";
  const parts = [];
  const bools = subs.filter(k => typeof settingValue(k) === "boolean");
  if (bools.length) parts.push(`Опций включено: ${bools.filter(k => settingValue(k)).length} из ${bools.length}`);
  for (const k of subs) {
    const cfg = game.settings.settings.get(`${SYSTEM_ID}.${k}`);
    if (!cfg?.choices) continue;
    const label = String(cfg.choices[settingValue(k)] ?? "").replace(/\s*\(.*\)\s*$/, "");
    parts.push(`${optionLabel(cfg.name)}: ${label}`);
  }
  return parts.join(" · ");
}

/** Карточка хоумрула: переключатель из формы настроек + состояние опций и кнопка «Настроить» (его окно). */
function homebrewCard(f, master, byKey) {
  const hb = HOMEBREW_UI[f.id] ?? {};
  const card = document.createElement("div");
  card.className = "vd-set-spotlight vd-hb-card";
  card.dataset.hb = f.id;
  const input = master.fg.querySelector("input[type='checkbox']");
  const label = master.fg.querySelector(":scope > label");
  const reqInput = hb.requires ? byKey.get(hb.requires)?.fg?.querySelector("input[type='checkbox']") : null;
  const pill = document.createElement("span");
  pill.className = "vd-spot-state is-warn";
  pill.hidden = true;
  label?.append(pill);
  master.fg.classList.add("is-spot-main");

  const foot = document.createElement("div");
  foot.className = "vd-hb-foot";
  const sum = document.createElement("span");
  sum.className = "vd-hb-sum";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "vd-hb-open vd-set-action-btn";
  btn.dataset.hbOpen = f.id;
  btn.textContent = "Настроить";
  btn.dataset.tooltip = `Окно хоумрула «${hb.title ?? f.id}»: что он даёт и его опции`;
  btn.addEventListener("click", () => openHomebrew(f.id));
  foot.append(sum, btn);
  card.append(master.fg, foot);

  card._syncPe = () => {
    const on = input ? input.checked : f.isEnabled();
    const reqOn = reqInput ? reqInput.checked : (hb.requires ? !!settingValue(hb.requires) : true);
    card.classList.toggle("is-active", on);
    pill.hidden = !(on && !reqOn);
    if (!pill.hidden) {
      const reqCfg = game.settings.settings.get(`${SYSTEM_ID}.${hb.requires}`);
      pill.textContent = `нужна «${optionLabel(reqCfg?.name ?? hb.requires)}»`;
    }
    sum.textContent = homebrewSummary(f);
  };
  card._syncPe();
  input?.addEventListener("change", card._syncPe);
  reqInput?.addEventListener("change", card._syncPe);
  return card;
}

/** Содержимое вкладки «Хоумрулы»: карточки по разделам из HOMEBREW_CATEGORIES. */
function buildHomebrewList(byKey, placed) {
  const list = document.createElement("div");
  list.className = "vd-set-list vd-hb-list";
  for (const cat of HOMEBREW_CATEGORIES) {
    const wrap = document.createElement("div");
    wrap.className = "vd-hb-cat";
    wrap.dataset.vdHbCat = cat.id;
    wrap.innerHTML = `<div class="vd-hb-cat-head"><h4>${esc(cat.title)}</h4><p>${esc(cat.subtitle)}</p></div>`;
    for (const f of HOMEBREW_FEATURES.filter(x => (HOMEBREW_UI[x.id]?.category ?? "chronicles") === cat.id)) {
      const master = byKey.get(f.master);
      if (!master) continue;
      placed.add(f.master);
      // Кнопка своего меню хоумрула («Боевые приёмы», «Путь охотника») — теперь в его окне и на карточке
      const menu = f.menuKey ? byKey.get(f.menuKey) : null;
      if (menu) { placed.add(f.menuKey); menu.fg.remove(); }
      wrap.append(homebrewCard(f, master, byKey));
    }
    if (wrap.querySelector(".vd-hb-card")) list.append(wrap);
  }
  return list;
}

/** Собрать структурированную вкладку системы «Ведьмак: НРИ». */
function enhanceSystemTab(root, sysSection) {
  const rawGroups = [...sysSection.querySelectorAll(":scope > .form-group")];
  if (!rawGroups.length) return;

  const entries = rawGroups.map(fg => ({ fg, ...inspectGroupEntry(fg) }));
  const worldCount = entries.filter(e => e.scope === "world").length;
  const clientCount = entries.filter(e => e.scope === "client").length;
  const hasBothScopes = worldCount > 0 && clientCount > 0;

  for (const e of entries) decorateFormGroup(e.fg, { shortKey: e.shortKey, scope: e.scope, showScopeBadge: hasBothScopes });

  const byKey = new Map(entries.map(e => [e.shortKey, e]));
  const placed = new Set();

  // Создаём верхнюю шапку вкладки системы
  const hero = document.createElement("header");
  hero.className = "vd-set-hero";
  const version = game.system?.version ?? "";
  const metaText = hasBothScopes
    ? `Мир: ${worldCount} · Личные: ${clientCount}`
    : `Личные настройки: ${clientCount}`;

  hero.innerHTML = `
    <div class="vd-set-hero-ident">
      <span class="vd-set-crest" aria-hidden="true"><i class="fa-solid fa-shield-halved"></i></span>
      <div class="vd-set-hero-text">
        <div class="vd-set-hero-title">
          <h2>${esc(game.system?.title ?? "Ведьмак: НРИ")}</h2>
          ${version ? `<span class="vd-set-ver">v${esc(version)}</span>` : ""}
        </div>
        <span class="vd-set-meta">${esc(metaText)}</span>
      </div>
    </div>
    ${hasBothScopes ? `
    <div class="vd-scope-filter" role="group" aria-label="Фильтр области настроек">
      <button type="button" class="plain active" data-vd-scope-filter="all">Все</button>
      <button type="button" class="plain" data-vd-scope-filter="world">Мир</button>
      <button type="button" class="plain" data-vd-scope-filter="client">Клиент</button>
    </div>` : ""}`;

  // Вкладки разделов: открыт один раздел, при поиске — все совпадения
  const jumpNav = document.createElement("nav");
  jumpNav.className = "vd-set-jump vd-set-tabs";
  jumpNav.setAttribute("role", "tablist");
  jumpNav.setAttribute("aria-label", "Разделы настроек системы");

  const body = document.createElement("div");
  body.className = "vd-set-groups";

  const builtGroups = [];

  for (const def of SYSTEM_GROUPS) {
    const items = [];
    for (const key of def.keys) {
      const hit = byKey.get(key);
      if (hit) { items.push(hit); placed.add(hit.shortKey); }
    }
    if (!items.length) continue;

    const grp = document.createElement("section");
    grp.className = "vd-set-group";
    grp.dataset.vdGroup = def.id;

    const head = document.createElement("header");
    head.className = "vd-set-group-head";
    head.innerHTML = `
      <span class="vd-set-group-ico" aria-hidden="true"><i class="${def.icon}"></i></span>
      <div class="vd-set-group-titles">
        <h3>${esc(def.title)}</h3>
        <p>${esc(def.subtitle)}</p>
      </div>
      <span class="vd-set-group-rule" aria-hidden="true"></span>
      <span class="vd-set-group-count">${items.length}</span>`;
    grp.append(head);

    const list = def.homebrew
      ? buildHomebrewList(byKey, placed)
      : document.createElement("div");
    if (!def.homebrew) {
      list.className = def.layout === "grid2" ? "vd-set-list is-grid2" : "vd-set-list";
      for (const item of items) list.append(item.fg);
    } else {
      // Счётчик «включено» в подзаголовке вкладки
      const sub = head.querySelector(".vd-set-group-titles p");
      const onoff = document.createElement("span");
      onoff.className = "vd-hb-onoff";
      sub?.append(" · ", onoff);
      grp._syncOnOff = () => {
        const all = [...list.querySelectorAll(".vd-hb-card")];
        onoff.textContent = `включено ${all.filter(c => c.classList.contains("is-active")).length} из ${all.length}`;
      };
    }

    grp.append(list);
    body.append(grp);
    builtGroups.push({ def, grp });
  }

  // Запасная группа для любых будущих настроек системы
  const leftover = entries.filter(e => !placed.has(e.shortKey));
  if (leftover.length) {
    const grp = document.createElement("section");
    grp.className = "vd-set-group";
    grp.dataset.vdGroup = "other";
    grp.innerHTML = `
      <header class="vd-set-group-head">
        <span class="vd-set-group-ico" aria-hidden="true"><i class="fa-solid fa-ellipsis"></i></span>
        <div class="vd-set-group-titles"><h3>Прочие настройки</h3><p>Дополнительные параметры системы</p></div>
        <span class="vd-set-group-rule" aria-hidden="true"></span>
        <span class="vd-set-group-count">${leftover.length}</span>
      </header>`;
    const list = document.createElement("div");
    list.className = "vd-set-list";
    for (const e of leftover) list.append(e.fg);
    grp.append(list);
    body.append(grp);
    builtGroups.push({ def: { id: "other", short: "Прочее", icon: "fa-solid fa-ellipsis" }, grp });
  }

  // Заполняем вкладки разделов
  let activeTab = builtGroups.some(g => g.def.id === lastSystemTab) ? lastSystemTab : builtGroups[0]?.def.id;
  const searchInput = () => root.querySelector("aside input[type='search']");
  for (const { def, grp } of builtGroups) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "plain vd-jump-btn";
    btn.dataset.vdJump = def.id;
    btn.setAttribute("role", "tab");
    btn.innerHTML = `<i class="${def.icon}" aria-hidden="true"></i><span>${esc(def.short)}</span>`;
    grp.setAttribute("role", "tabpanel");
    btn.addEventListener("click", () => {
      activeTab = lastSystemTab = def.id;
      // Вкладка при поиске — значит «покажи раздел»: поиск сбрасывается
      const search = searchInput();
      if (search?.value) {
        search.value = "";
        search.dispatchEvent(new Event("input", { bubbles: true }));
      }
      syncVisibility();
      sysSection.scrollTo({ top: 0 });
    });
    jumpNav.append(btn);
  }

  // Пустой экран при отсутствии совпадений в поиске / фильтре
  const empty = document.createElement("div");
  empty.className = "vd-set-empty";
  empty.hidden = true;
  empty.innerHTML = `
    <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
    <p>Подходящих настроек не найдено.</p>
    <button type="button" class="vd-set-reset-filter">Сбросить фильтр</button>`;

  sysSection.prepend(hero, jumpNav);
  sysSection.append(body, empty);

  // Обновление видимости групп, счётчиков и состояния пустого экрана
  let activeScope = "all";
  const syncVisibility = () => {
    let totalVisible = 0;
    const searching = Boolean(searchInput()?.value?.trim());
    const counts = new Map();
    for (const { def, grp } of builtGroups) {
      let visibleInGroup = 0;
      for (const fg of grp.querySelectorAll(".form-group")) {
        const scopeOk = activeScope === "all" || fg.dataset.vdScope === activeScope;
        fg.classList.toggle("vd-scope-hidden", !scopeOk);
        if (scopeOk && !fg.hidden) visibleInGroup++;
      }
      // Скрыть карточки хоумрулов, если скрыты все их строки, и разделы хоумрулов без карточек
      for (const spot of grp.querySelectorAll(".vd-set-spotlight")) {
        spot._syncPe?.();
        const spotHasAny = [...spot.querySelectorAll(".form-group")].some(fg => !fg.hidden && !fg.classList.contains("vd-scope-hidden"));
        spot.hidden = !spotHasAny;
      }
      for (const cat of grp.querySelectorAll(".vd-hb-cat")) {
        cat.hidden = ![...cat.querySelectorAll(".vd-hb-card")].some(c => !c.hidden);
      }
      grp._syncOnOff?.();
      counts.set(def.id, visibleInGroup);
      const cnt = grp.querySelector(".vd-set-group-count");
      if (cnt) cnt.textContent = String(visibleInGroup);
      totalVisible += visibleInGroup;
    }
    // Выбранная вкладка опустела (фильтр области) — пока так, показываем первую непустую; выбор не забывается
    const shownTab = counts.get(activeTab) > 0 ? activeTab : (builtGroups.find(g => counts.get(g.def.id) > 0)?.def.id ?? activeTab);
    for (const { def, grp } of builtGroups) {
      const n = counts.get(def.id) ?? 0;
      grp.hidden = n === 0 || (!searching && def.id !== shownTab);
      const jumpBtn = jumpNav.querySelector(`.vd-jump-btn[data-vd-jump="${def.id}"]`);
      if (!jumpBtn) continue;
      jumpBtn.hidden = n === 0;
      const on = !searching && def.id === shownTab;
      jumpBtn.classList.toggle("active", on);
      jumpBtn.setAttribute("aria-selected", String(on));
    }
    jumpNav.classList.toggle("is-searching", searching);
    empty.hidden = totalVisible > 0;
    jumpNav.hidden = totalVisible === 0;
  };
  sysSection._vdSync = syncVisibility;

  hero.querySelectorAll("[data-vd-scope-filter]").forEach(btn => {
    btn.addEventListener("click", () => {
      activeScope = btn.dataset.vdScopeFilter || "all";
      hero.querySelectorAll("[data-vd-scope-filter]").forEach(b => b.classList.toggle("active", b === btn));
      syncVisibility();
    });
  });

  empty.querySelector(".vd-set-reset-filter")?.addEventListener("click", () => {
    activeScope = "all";
    hero.querySelectorAll("[data-vd-scope-filter]").forEach(b => b.classList.toggle("active", b.dataset.vdScopeFilter === "all"));
    const search = root.querySelector("aside input[type='search']");
    if (search && search.value) {
      search.value = "";
      search.dispatchEvent(new Event("input", { bubbles: true }));
    }
    syncVisibility();
  });

  // Синхронизация со встроенным поиском CategoryBrowser (debounce 200 мс меняет атрибут hidden у .form-group)
  let syncing = false;
  const safeSync = () => {
    if (syncing) return;
    syncing = true;
    try { syncVisibility(); } finally { syncing = false; }
  };
  const mo = new MutationObserver(records => {
    if (records.some(r => r.target instanceof HTMLElement && r.target.classList.contains("form-group"))) safeSync();
  });
  mo.observe(body, { attributes: true, attributeFilter: ["hidden"], subtree: true });
  sysSection._vdObserver?.disconnect?.();
  sysSection._vdObserver = mo;
  // Поиск, очищенный до пустой строки, не меняет атрибуты строк: следим и за самим полем
  searchInput()?.addEventListener("input", () => setTimeout(safeSync, 260));
  safeSync();
}

/** Оформить остальные вкладки (Основные и модули) в том же стиле, не ломая их разметку. */
function enhanceOtherTabs(root) {
  for (const sec of root.querySelectorAll("section[data-category]:not([data-category='system'])")) {
    for (const fg of sec.querySelectorAll(":scope > .form-group")) {
      decorateFormGroup(fg, {});
    }
  }
}

/** Отслеживание несохранённых изменений и информативный футер окна. */
function bindDirtyTracker(root) {
  root._vdDirtyAbort?.abort?.();
  const ac = new AbortController();
  root._vdDirtyAbort = ac;
  const { signal } = ac;

  const footer = root.querySelector(".main > footer.form-footer");
  if (!footer) return;
  const submitBtn = footer.querySelector("button[type='submit']");

  let badge = footer.querySelector(".vd-set-dirty");
  if (!badge) {
    badge = document.createElement("span");
    badge.className = "vd-set-dirty";
    badge.hidden = true;
    footer.prepend(badge);
  }

  const controls = [...root.querySelectorAll(`section[data-category] .form-group :is(${CONTROL_SELECTOR})`)];
  const initial = new Map(controls.map(el => [el, controlValue(el)]));

  const recompute = () => {
    let dirty = 0;
    for (const [el, initVal] of initial) {
      const changed = controlValue(el) !== initVal;
      if (changed) dirty++;
      el.closest(".form-group")?.classList.toggle("is-dirty", changed);
    }
    badge.hidden = dirty === 0;
    if (dirty > 0) {
      badge.innerHTML = `<i class="vd-dirty-dot" aria-hidden="true"></i> Несохранённых изменений: <b>${dirty}</b>`;
    }
    submitBtn?.classList.toggle("is-dirty", dirty > 0);
  };

  // Окно хоумрула записало значение: поле формы показывает новое и не считается правкой
  root._vdRebase = el => { initial.set(el, controlValue(el)); recompute(); };

  root.addEventListener("change", recompute, { signal });
  root.addEventListener("input", recompute, { signal });
  root.querySelector("button.reset-defaults")?.addEventListener("click", () => queueMicrotask(recompute), { signal });
  recompute();
}

let sizedOnce = false;

/** Открыть окно настроек сразу на вкладке системы «Ведьмак: НРИ». */
export async function openSystemSettings() {
  const sheet = game.settings.sheet;
  await sheet.render({ force: true });
  sheet.changeTab?.("system", "categories");
  return sheet;
}

let settingsUiRegistered = false;

/** Подключить улучшенное оформление окна настроек (кнопка в боковой панели регистрируется в lazy-ui.mjs). */
export function registerSettingsUi() {
  if (settingsUiRegistered) return;
  settingsUiRegistered = true;

  // Редизайн стандартного окна SettingsConfig
  Hooks.on("renderSettingsConfig", (app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    if (!root) return;
    root.classList.add("vedmak", "vd-settings");

    // Комфортный стартовый размер окна на первом открытии (дальше пользователь волен менять размер сам)
    if (!sizedOnce && typeof app?.setPosition === "function") {
      sizedOnce = true;
      const w = Math.min(1020, Math.max(820, window.innerWidth - 64));
      const h = Math.min(760, Math.max(620, window.innerHeight - 64));
      const left = Math.max(16, Math.round((window.innerWidth - w) / 2));
      const top = Math.max(16, Math.round((window.innerHeight - h) / 2));
      try { app.setPosition({ width: w, height: h, left, top }); } catch { /* noop */ }
    }

    enhanceSidebar(root);
    const sysSection = root.querySelector("section[data-category='system']");
    if (sysSection && !sysSection.querySelector(".vd-set-hero")) {
      enhanceSystemTab(root, sysSection);
    }
    enhanceOtherTabs(root);
    bindDirtyTracker(root);
  });

  Hooks.on("closeSettingsConfig", (app, html) => {
    const root = app?.element instanceof HTMLElement ? app.element : (html instanceof HTMLElement ? html : html?.[0]);
    root?._vdDirtyAbort?.abort?.();
    if (root) root._vdDirtyAbort = null;
    root?.querySelector("section[data-category='system']")?._vdObserver?.disconnect?.();
  });

  const syncSpotlights = () => {
    const root = game.settings?.sheet?.element;
    if (!root) return;
    root.querySelector("section[data-category='system']")?._vdSync?.();
  };
  Hooks.on("closeCombatTechniquesConfig", syncSpotlights);
  Hooks.on("closeHuntingConfig", syncSpotlights);
  Hooks.on("closeHomebrewConfig", syncSpotlights);

  // Настройку мира записало окно хоумрула (или другой ведущий): открытая форма настроек показывает новое значение,
  // иначе «Сохранить» вернуло бы старое. Поле, которое пользователь уже поменял сам, не трогаем.
  const onSetting = setting => {
    const key = String(setting?.key ?? "");
    const root = game.settings?.sheet?.element;
    if (!root || !key.startsWith(`${SYSTEM_ID}.`)) return;
    const el = root.querySelector(`section[data-category] [name="${CSS.escape(key)}"]`);
    if (el && !el.closest(".form-group")?.classList.contains("is-dirty")) {
      const value = settingValue(key.slice(SYSTEM_ID.length + 1));
      if (el.type === "checkbox") el.checked = !!value;
      else if ("value" in el && value !== undefined) el.value = value;
      root._vdRebase?.(el);
    }
    syncSpotlights();
  };
  Hooks.on("updateSetting", onSetting);
  Hooks.on("createSetting", onSetting);
}
