// Улучшенное окно настроек Foundry (#settings-config) и кнопка быстрого входа в боковой панели:
// единый стиль «Гравюра», группировка настроек системы «Ведьмак: НРИ» по 7 тематическим разделам,
// фильтр Мир/Клиент, быстрый переход по разделам, парная карточка «Боевых приёмов», тумблеры и учёт правок.

import { SYSTEM_ID, esc } from "../util.mjs";
import { ctEnabled, ctOptions, COMBAT_TECH_DEFAULTS } from "../config/combat-techniques.mjs";
import { hpEnabled, huntOptions } from "../config/hunters-path-core.mjs";
import { COLLAPSIBLE_SPOTLIGHTS, HOMEBREW_MASTER_KEYS, HOMEBREW_RULE_KEYS } from "../features/registry.mjs";

const SYSTEM_GROUPS = [
  {
    id: "rules",
    short: "Правила",
    title: "Правила и хоумрулы",
    subtitle: "Опциональные механики, домашние своды правил и хроники кампании",
    icon: "fa-solid fa-book-skull",
    keys: [
      ...HOMEBREW_RULE_KEYS,
      "adrenaline", "booksMonsters", "monsterExtraAction",
      "verbalDuel", "investigation", "coinWeight", "allowBrowserBuy"
    ]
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

  // Панель быстрого перехода по разделам
  const jumpNav = document.createElement("nav");
  jumpNav.className = "vd-set-jump";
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

    const list = document.createElement("div");
    list.className = def.layout === "grid2" ? "vd-set-list is-grid2" : "vd-set-list";

    // Парная флагманская карточка «Боевых приёмов» (переключатель + кнопка тонкой настройки модулей)
    const ctToggle = items.find(e => e.shortKey === "combatTechniques");
    const ctMenu = items.find(e => e.shortKey === "combatTechniquesMenu");
    if (ctToggle && ctMenu) {
      const spotlight = document.createElement("div");
      spotlight.className = "vd-set-spotlight";
      const totalMods = Object.values(COMBAT_TECH_DEFAULTS).filter(v => typeof v === "boolean").length;

      const pill = document.createElement("span");
      pill.className = "vd-spot-state";
      const input = ctToggle.fg.querySelector("input[type='checkbox']");
      const mainLabel = ctToggle.fg.querySelector(":scope > label");
      const syncState = () => {
        const opts = ctOptions();
        const activeMods = Object.entries(COMBAT_TECH_DEFAULTS).filter(([k, v]) => typeof v === "boolean" && opts[k]).length;
        const on = input ? input.checked : ctEnabled();
        spotlight.classList.toggle("is-active", on);
        pill.hidden = !on;
        pill.textContent = on ? `${activeMods}/${totalMods} модулей` : "";
      };
      spotlight._syncPe = syncState;
      syncState();
      input?.addEventListener("change", syncState);
      mainLabel?.append(pill);

      ctToggle.fg.classList.add("is-spot-main");
      ctMenu.fg.classList.add("is-spot-sub");
      spotlight.append(ctToggle.fg, ctMenu.fg);
      list.append(spotlight);
    }

    // Сворачиваемые флагманские карточки для хоумрулов с под-настройками
    const spotMap = new Map();
    const spotPlaced = new Set();
    for (const cfg of COLLAPSIBLE_SPOTLIGHTS) {
      const mItem = items.find(e => e.shortKey === cfg.master);
      const sItems = cfg.subs.map(k => items.find(e => e.shortKey === k)).filter(Boolean);
      if (!mItem || !sItems.length) continue;

      const spot = document.createElement("div");
      spot.className = "vd-set-spotlight vd-spot-pe";
      spot.dataset.spot = cfg.master;
      const pill = document.createElement("span");
      pill.className = "vd-spot-state";
      const mainInput = mItem.fg.querySelector("input[type='checkbox']");
      const mainLabel = mItem.fg.querySelector(":scope > label");
      const reqInput = cfg.requires ? byKey.get(cfg.requires)?.fg?.querySelector("input[type='checkbox']") : null;
      const subControls = sItems.map(e => e.fg.querySelector("input[type='checkbox'], select")).filter(Boolean);
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "plain vd-spot-pe-toggle";
      toggleBtn.innerHTML = `<i class="fa-solid fa-chevron-right" aria-hidden="true"></i> <span>${esc(cfg.expandLabel)}</span>`;
      let manualExpand = false;
      const syncSpot = () => {
        const selfOn = mainInput ? mainInput.checked : cfg.isEnabled();
        const reqOn = reqInput ? reqInput.checked : true;
        const on = selfOn && reqOn;
        const searching = Boolean(root.querySelector("aside input[type='search']")?.value?.trim());
        const collapsed = !on && !manualExpand && !searching;
        const boolSubs = subControls.filter(i => i.type === "checkbox");
        const activeBool = boolSubs.filter(i => i.checked).length;
        spot.classList.toggle("is-active", on);
        spot.classList.toggle("is-sub-muted", !on);
        spot.classList.toggle("is-sub-collapsed", collapsed);
        toggleBtn.hidden = on || searching;
        toggleBtn.classList.toggle("is-open", manualExpand);
        toggleBtn.setAttribute("aria-expanded", String(!collapsed));
        pill.classList.toggle("is-warn", !reqOn && selfOn);
        if (!reqOn && selfOn) {
          pill.hidden = false;
          pill.textContent = "нужна «Словесная дуэль»";
        } else if (!on) {
          pill.hidden = true;
          pill.textContent = "";
        } else if (boolSubs.length === subControls.length) {
          pill.hidden = false;
          pill.textContent = `${activeBool}/${boolSubs.length} опций`;
        } else {
          pill.hidden = false;
          pill.textContent = `${subControls.length} опц.`;
        }
      };
      spot._syncPe = syncSpot;
      syncSpot();
      mainInput?.addEventListener("change", syncSpot);
      reqInput?.addEventListener("change", syncSpot);
      for (const sc of subControls) sc.addEventListener("change", syncSpot);
      toggleBtn.addEventListener("click", () => {
        manualExpand = !manualExpand;
        syncSpot();
      });
      mainLabel?.append(pill);

      mItem.fg.classList.add("is-spot-main");
      for (const sub of sItems) sub.fg.classList.add("is-spot-sub");
      spot.append(mItem.fg, toggleBtn, ...sItems.map(s => s.fg));
      spotMap.set(mItem, spot);
      spotPlaced.add(mItem);
      for (const s of sItems) spotPlaced.add(s);
    }

    // Парная карточка «Путь охотника» (тумблер + кнопка «Настроить сложности»)
    const hpToggle = items.find(e => e.shortKey === "huntersPath");
    const hpMenu = items.find(e => e.shortKey === "huntersPathMenu");
    if (hpToggle && hpMenu) {
      const hpSpot = document.createElement("div");
      hpSpot.className = "vd-set-spotlight";
      const pill = document.createElement("span");
      pill.className = "vd-spot-state";
      const input = hpToggle.fg.querySelector("input[type='checkbox']");
      const mainLabel = hpToggle.fg.querySelector(":scope > label");
      const syncHp = () => {
        const on = input ? input.checked : hpEnabled();
        const opts = huntOptions();
        const defP = opts.presets.find(p => p.key === opts.defaultPreset) ?? opts.presets[0];
        const sgn = defP.mod > 0 ? `+${defP.mod}` : String(defP.mod);
        hpSpot.classList.toggle("is-active", on);
        hpSpot.classList.toggle("is-sub-muted", !on);
        pill.hidden = !on;
        pill.textContent = on ? `${defP.label} (${sgn})` : "";
      };
      hpSpot._syncPe = syncHp;
      syncHp();
      input?.addEventListener("change", syncHp);
      mainLabel?.append(pill);
      hpToggle.fg.classList.add("is-spot-main");
      hpMenu.fg.classList.add("is-spot-sub");
      hpSpot.append(hpToggle.fg, hpMenu.fg);
      spotMap.set(hpToggle, hpSpot);
      spotPlaced.add(hpToggle);
      spotPlaced.add(hpMenu);
    }

    for (const item of items) {
      if (ctToggle && ctMenu && (item === ctToggle || item === ctMenu)) continue;
      if (spotMap.has(item)) {
        list.append(spotMap.get(item));
        continue;
      }
      if (spotPlaced.has(item)) continue;
      list.append(item.fg);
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

  // Заполняем панель быстрого перехода по разделам
  for (let i = 0; i < builtGroups.length; i++) {
    const { def, grp } = builtGroups[i];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `plain vd-jump-btn${i === 0 ? " active" : ""}`;
    btn.dataset.vdJump = def.id;
    btn.innerHTML = `<i class="${def.icon}" aria-hidden="true"></i><span>${esc(def.short)}</span>`;
    btn.addEventListener("click", () => {
      jumpNav.querySelectorAll(".vd-jump-btn").forEach(b => b.classList.toggle("active", b === btn));
      const top = grp.offsetTop - jumpNav.offsetHeight - 10;
      sysSection.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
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
    for (const { def, grp } of builtGroups) {
      let visibleInGroup = 0;
      for (const fg of grp.querySelectorAll(".form-group")) {
        const scopeOk = activeScope === "all" || fg.dataset.vdScope === activeScope;
        fg.classList.toggle("vd-scope-hidden", !scopeOk);
        if (scopeOk && !fg.hidden) visibleInGroup++;
      }
      // Скрыть объединённые карточки хоумрулов, если скрыты все их строки; обновить сворачивание PE
      for (const spot of grp.querySelectorAll(".vd-set-spotlight")) {
        spot._syncPe?.();
        const spotHasAny = [...spot.querySelectorAll(".form-group")].some(fg => !fg.hidden && !fg.classList.contains("vd-scope-hidden"));
        spot.hidden = !spotHasAny;
      }
      grp.hidden = visibleInGroup === 0;
      const cnt = grp.querySelector(".vd-set-group-count");
      if (cnt) cnt.textContent = String(visibleInGroup);
      const jumpBtn = jumpNav.querySelector(`.vd-jump-btn[data-vd-jump="${def.id}"]`);
      if (jumpBtn) jumpBtn.hidden = visibleInGroup === 0;
      totalVisible += visibleInGroup;
    }
    empty.hidden = totalVisible > 0;
    jumpNav.hidden = totalVisible === 0;
  };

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

  // Подсветка текущего раздела при прокрутке
  let scrollRaf = 0;
  sysSection.addEventListener("scroll", () => {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      const marker = sysSection.scrollTop + jumpNav.offsetHeight + 28;
      let current = null;
      for (const { def, grp } of builtGroups) {
        if (!grp.hidden && grp.offsetTop <= marker) current = def.id;
      }
      if (!current) current = builtGroups.find(g => !g.grp.hidden)?.def.id ?? null;
      if (current) {
        jumpNav.querySelectorAll(".vd-jump-btn").forEach(b => b.classList.toggle("active", b.dataset.vdJump === current));
      }
    });
  }, { passive: true });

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

/** Подключить улучшенное оформление окна настроек и быструю кнопку в боковой панели. */
export function registerSettingsUi() {
  // Кнопка быстрого входа прямо в боковой панели «Настройки» Foundry
  Hooks.on("renderSettings", (_app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    const sec = root?.querySelector("section.settings");
    if (!sec || sec.querySelector(".vd-open-sys-settings")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-open-sys-settings";
    btn.innerHTML = `<i class="fa-solid fa-shield-halved" aria-hidden="true"></i> Настройки «${esc(game.system?.title ?? "Ведьмак: НРИ")}»`;
    btn.addEventListener("click", () => openSystemSettings());
    const configureBtn = sec.querySelector("button[data-app='configure']");
    if (configureBtn) configureBtn.before(btn);
    else sec.append(btn);
  });

  // Редизайн стандартного окна SettingsConfig
  Hooks.on("renderSettingsConfig", (app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    if (!root) return;
    root.classList.add("vd-settings");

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
    for (const spot of root.querySelectorAll("section[data-category='system'] .vd-set-spotlight")) {
      spot._syncPe?.();
    }
  };
  Hooks.on("closeCombatTechniquesConfig", syncSpotlights);
  Hooks.on("closeHuntingConfig", syncSpotlights);
}
