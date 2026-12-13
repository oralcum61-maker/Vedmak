// Библиотека 16 готовых ведьмачьих фолиантов, свитков, каменных табличек и дневников (PLAN 4.368 — Столп 2).
// Позволяет ведущему в 1 клик создать готовый артефакт с антиспойлер-секретами `loreVault`, замками, линзой или
// вырванными страницами — и сразу открыть или выложить на стол игрокам.

import { SYSTEM_ID, cleanHtml, normName, refuse } from "../util.mjs";
import {
  TOME_FLAG, TOME_PAGE_FLAG, TOME_SHEET_CLASS,
  TOME_FORMATS, TOME_VARIANTS,
  defaultTomeConfig, normalizeTomeConfig, normalizePageConfig
} from "../config/tomes.mjs";
import { TOME_LIBRARY_CATEGORIES, TOME_LIBRARY_TEMPLATES } from "../config/tome-templates.mjs";
import {
  registerTomes, writeVaultEntry, vaultKeyFor, coverLockVaultKey,
  showTomeToPlayers, openCreateTomeDialog
} from "../campaign/tomes.mjs";
import { playSound } from "../fx/sounds.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Собрать бейджи механик шаблона для карточки Библиотеки. */
function buildTemplateBadges(tpl) {
  const badges = [];
  const cfg = tpl.config ?? {};
  const pages = Array.isArray(tpl.pages) ? tpl.pages : [];

  if (cfg.coverLock?.enabled) {
    badges.push({ kind: "lock", icon: "fa-lock", label: "Замок" });
  }
  if (pages.some(p => p.pageConfig?.gate?.revealLens || p.pageConfig?.gate?.kind === "hiddenInk")) {
    badges.push({ kind: "lens", icon: "fa-fire-flame-curved", label: "Линза" });
  }
  if (pages.some(p => p.pageConfig?.torn)) {
    badges.push({ kind: "torn", icon: "fa-scissors", label: "Вырванный лист" });
  }
  if (cfg.allowPlayerWrite) {
    badges.push({ kind: "write", icon: "fa-feather-pointed", label: "Дневник игроков" });
  }
  if (tpl.coverPassphrase || pages.some(p => Boolean(p.secret))) {
    badges.push({ kind: "vault", icon: "fa-eye-slash", label: "Секрет loreVault" });
  }
  if (cfg.frontispiece?.enabled) {
    badges.push({ kind: "exlibris", icon: "fa-bookmark", label: "Экслибрис" });
  }
  if (pages.some(p => p.pageConfig?.stamp?.key && p.pageConfig.stamp.key !== "none")) {
    badges.push({ kind: "stamp", icon: "fa-stamp", label: "Штамп" });
  }
  return badges;
}

/**
 * Создать готовый ведьмачий фолиант / свиток / табличку / дневник по id шаблона из Библиотеки.
 * Безопасно записывает секретные переводы, шифровки и кодовые слова в `loreVault`.
 */
export async function createTomeFromTemplate(templateId, {
  folderName = "Фолианты и свитки",
  open = true,
  showToPlayers = false
} = {}) {
  if (!game.user?.isGM) return refuse("Создавать фолианты из Библиотеки может только ведущий.");
  registerTomes();

  const tpl = TOME_LIBRARY_TEMPLATES.find(t => t.id === String(templateId ?? ""));
  if (!tpl) return refuse("Шаблон фолианта не найден.");

  const base = defaultTomeConfig(tpl.preset || "kaerMorhen");
  const rawCfg = {
    ...base,
    ...(tpl.config ?? {}),
    format: tpl.format || base.format,
    variant: tpl.variant || base.variant,
    preset: tpl.preset || base.preset,
    wear: { ...base.wear, ...(tpl.config?.wear ?? {}) },
    frontispiece: { ...base.frontispiece, ...(tpl.config?.frontispiece ?? {}) },
    coverLock: { ...base.coverLock, ...(tpl.config?.coverLock ?? {}) }
  };
  const cfg = normalizeTomeConfig(rawCfg);

  let folder = null;
  if (folderName) {
    folder = game.folders.find(f => f.type === "JournalEntry" && f.name === folderName)
      ?? await Folder.create({ name: folderName, type: "JournalEntry" });
  }

  const tplPages = Array.isArray(tpl.pages) && tpl.pages.length
    ? tpl.pages
    : [{ name: "Страница I", text: "<p></p>", pageConfig: {} }];

  const pageInputs = tplPages.map((p, idx) => {
    const pCfg = normalizePageConfig(p.pageConfig);
    pCfg.gate.vaultKey = "";
    return {
      name: String(p.name || `Страница ${idx + 1}`).slice(0, 120),
      type: "text",
      sort: (idx + 1) * 100000,
      text: { content: cleanHtml(String(p.text ?? "")), format: 1 },
      flags: { [SYSTEM_ID]: { [TOME_PAGE_FLAG]: pCfg } }
    };
  });

  const journal = await JournalEntry.create({
    name: String(tpl.title || "Новый фолиант").trim().slice(0, 120),
    folder: folder?.id ?? null,
    flags: {
      core: { sheetClass: TOME_SHEET_CLASS },
      [SYSTEM_ID]: { [TOME_FLAG]: cfg }
    },
    pages: pageInputs
  });
  if (!journal) return null;

  // Записать кодовое слово замка и секретные переводы / расшифровки в антиспойлер-хранилище loreVault
  if (tpl.coverPassphrase) {
    await writeVaultEntry(coverLockVaultKey(journal.id), { html: String(tpl.coverPassphrase).trim() });
  }
  const createdPages = [...journal.pages.contents].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  for (let i = 0; i < createdPages.length; i++) {
    const src = tplPages[i];
    if (!src?.secret) continue;
    const page = createdPages[i];
    const pCfg = normalizePageConfig(src.pageConfig);
    const vKey = vaultKeyFor(journal.id, page.id);
    await writeVaultEntry(vKey, {
      html: cleanHtml(String(src.secret)),
      attachments: Array.isArray(src.secretAttachments) ? src.secretAttachments : []
    });
    pCfg.gate.vaultKey = vKey;
    await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, pCfg);
  }

  const sfx = cfg.format === "tablet" ? "tome-stone" : (cfg.format === "scroll" ? "parchment" : "tome-cover");
  playSound(sfx);
  ui.notifications?.info?.(`Создан артефакт «${journal.name}».`);

  if (showToPlayers) {
    await showTomeToPlayers(journal, { fromCover: cfg.startClosed });
  }
  if (open) {
    await journal.sheet.render({ force: true, vedmakStartClosed: cfg.startClosed });
  }
  return journal;
}

export class TomeLibraryApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-tome-library",
    classes: ["vedmak", "vd-tool-win", "vd-tlib"],
    window: { title: "Библиотека фолиантов (16 шаблонов)", icon: "fa-solid fa-book-bookmark", resizable: true },
    position: { width: 920, height: 660 },
    actions: {
      setCategory: TomeLibraryApp.#onSetCategory,
      clearSearch: TomeLibraryApp.#onClearSearch,
      createTome: TomeLibraryApp.#onCreateTome,
      createAndShow: TomeLibraryApp.#onCreateAndShow,
      createBlank: TomeLibraryApp.#onCreateBlank
    }
  };

  static PARTS = {
    body: {
      template: "systems/vedmak/templates/apps/tome-library.hbs",
      scrollable: [".vd-tlib-grid"]
    }
  };

  #category = "all";
  #search = "";

  static async open() {
    if (!game.user?.isGM) return refuse("Библиотека шаблонов фолиантов доступна только ведущему.");
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (existing) {
      await existing.render({ force: true });
      if (existing.element) existing.bringToFront?.();
      return existing;
    }
    const app = new this();
    app.render({ force: true });
    playSound("parchment");
    return app;
  }

  async _prepareContext() {
    const counts = { all: TOME_LIBRARY_TEMPLATES.length };
    for (const t of TOME_LIBRARY_TEMPLATES) {
      counts[t.category] = (counts[t.category] ?? 0) + 1;
    }
    const categories = TOME_LIBRARY_CATEGORIES.map(c => ({
      ...c,
      count: counts[c.key] ?? 0,
      active: c.key === this.#category
    }));

    const needle = normName(this.#search);
    const items = TOME_LIBRARY_TEMPLATES
      .filter(t => this.#category === "all" || t.category === this.#category)
      .map(t => {
        const fmt = TOME_FORMATS[t.format] ?? TOME_FORMATS.tome;
        const vari = TOME_VARIANTS[t.variant] ?? null;
        const badges = buildTemplateBadges(t);
        const searchHay = normName([
          t.title, t.description, fmt.label, vari?.label ?? "",
          ...(t.tags ?? []), ...badges.map(b => b.label)
        ].join(" "));
        const hiddenBySearch = Boolean(needle && !searchHay.includes(needle));
        return {
          id: t.id,
          title: t.title,
          category: t.category,
          format: t.format,
          formatLabel: fmt.shortLabel,
          formatIcon: fmt.icon,
          variantLabel: vari?.label ?? "",
          description: t.description,
          pagesCount: t.pages?.length ?? 1,
          tags: t.tags ?? [],
          badges,
          searchHay,
          hiddenBySearch
        };
      });

    const visibleCount = items.filter(x => !x.hiddenBySearch).length;

    return {
      categories,
      search: this.#search,
      items,
      totalCount: TOME_LIBRARY_TEMPLATES.length,
      visibleCount
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    if (!root) return;
    const searchEl = root.querySelector('input[data-tlib-search]');
    if (searchEl && !searchEl.dataset.vdBound) {
      searchEl.dataset.vdBound = "1";
      searchEl.addEventListener("input", ev => {
        this.#search = String(ev.currentTarget.value ?? "");
        this.#filterDomBySearch();
      });
    }
  }

  #filterDomBySearch() {
    const root = this.element;
    if (!root) return;
    const needle = normName(this.#search);
    let shown = 0;
    for (const card of root.querySelectorAll("[data-tlib-card]")) {
      const hay = card.dataset.searchHay ?? "";
      const match = !needle || hay.includes(needle);
      card.hidden = !match;
      if (match) shown++;
    }
    const emptyEl = root.querySelector("[data-tlib-empty]");
    if (emptyEl) emptyEl.hidden = shown > 0;
    const clearBtn = root.querySelector('[data-action="clearSearch"]');
    if (clearBtn) clearBtn.hidden = !this.#search;
    const cntEl = root.querySelector("[data-tlib-shown]");
    if (cntEl) cntEl.textContent = String(shown);
  }

  static #onSetCategory(_event, target) {
    const cat = target.dataset.category || "all";
    if (this.#category === cat) return;
    this.#category = cat;
    playSound("ui-click");
    this.render();
  }

  static #onClearSearch() {
    this.#search = "";
    const input = this.element?.querySelector("input[data-tlib-search]");
    if (input) {
      input.value = "";
      input.focus();
    }
    this.#filterDomBySearch();
  }

  static async #onCreateTome(_event, target) {
    const id = target.closest("[data-id]")?.dataset.id;
    if (!id) return;
    await createTomeFromTemplate(id, { open: true, showToPlayers: false });
  }

  static async #onCreateAndShow(_event, target) {
    const id = target.closest("[data-id]")?.dataset.id;
    if (!id) return;
    await createTomeFromTemplate(id, { open: true, showToPlayers: true });
  }

  static async #onCreateBlank() {
    await openCreateTomeDialog();
  }
}

/** Открыть окно Библиотеки 16 готовых ведьмачьих фолиантов (только ведущий). */
export function openTomeLibrary() {
  return TomeLibraryApp.open();
}
