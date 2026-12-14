// Полная реализация листа ведьмачьих фолиантов, свитков, каменных табличек и дневников (PLAN 4.367).
// Подгружается лениво из tome-sheet.mjs.

import { SYSTEM_ID, esc, cleanHtml, compareRu, refuse } from "../util.mjs";
import { SKILLS } from "../config/skills.mjs";
import {
  TOME_FLAG, TOME_PAGE_FLAG, TOME_FRAG_FLAG,
  TOME_FORMATS, TOME_VARIANTS, TOME_MATERIALS, TOME_PAPERS, TOME_CLASPS, TOME_FONT_STYLES,
  TOME_INK_COLORS, TOME_TEXT_SIZES, TOME_TEXT_ALIGNS, TOME_LIGHTING, TOME_STAMPS, TOME_COVER_LOCK_MODES,
  TOME_COVER_IMG_STYLES, TOME_PAGE_IMG_POS, TOME_PAGE_IMG_STYLES,
  TOME_SEAL_CRESTS, TOME_SEAL_COLORS, TOME_BOOKMARK_COLORS, TOME_WEAR_LAYERS,
  TOME_GATE_KINDS, TOME_PRESETS,
  defaultTomeConfig, defaultPageConfig, getTomeConfig, getPageConfig,
  normalizeTomeConfig, normalizePageConfig,
  sealSvg, coverCrestSvg, coverCrestInfo, buildScrambledLines, safeImgUrl
} from "../config/tomes.mjs";
import {
  registerTomes, tomeOp, readVaultEntry, writeVaultEntry, deleteVaultEntry, vaultKeyFor, coverLockVaultKey,
  hasTomeCoverPassword, saveTomeCoverPassword, broadcastTomeCacheInvalidate,
  userHasCoverUnlocked, actorCanAutoReadPage, resolvePlayerActor, showTomeToPlayers, giveTomeAsItem,
  giveTornPageAsItem, restoreTornPageFromItem, buildBestiaryPageDataFromActor,
  allTomePresets, readCustomTomePresets, saveCustomTomePreset, deleteCustomTomePreset,
  exportTomeToJson, importTomeFromJson,
  cacheDecodedPage, getCachedDecodedPage, clearCachedDecodedPage
} from "../campaign/tomes.mjs";
import { mysteries } from "../investigation/investigation.mjs";
import { CLUE_TYPES } from "../config/investigation.mjs";
import { playSound } from "../fx/sounds.mjs";

const { DialogV2 } = foundry.applications.api;
const TextEditor = foundry.applications.ux.TextEditor.implementation;

const SAFE_READER_ACTIONS = new Set([
  "openCover", "closeCover", "closeSheet", "nextSpread", "prevSpread", "jumpPage",
  "toggleToc", "toggleMute", "toggleRuneGlow", "toggleLens", "toggleLensBypass",
  "toggleBookmark", "jumpBookmark", "unlockCover", "breakSeal",
  "decodePage", "shareTranslation", "addMarginNote", "deleteMarginNote",
  "playerAddPage", "playerEditPage", "claimAttachment", "viewPageImg",
  "zoomIn", "zoomOut", "zoomReset"
]);

const TOME_MIN_ZOOM = 0.6;
const TOME_MAX_ZOOM = 2.4;
const TOME_ZOOM_STEP = 0.2;

function clampTomeZoom(z) {
  const n = Number(z);
  if (!Number.isFinite(n)) return 1;
  return Math.max(TOME_MIN_ZOOM, Math.min(TOME_MAX_ZOOM, Math.round(n * 100) / 100));
}

function orderedPages(journal) {
  return [...(journal?.pages?.contents ?? [])].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
}

function playTomeSfx(sheet, key) {
  if (sheet?.tomeState?.muted) return;
  try { playSound(key); } catch {}
}

/** Проверить, можно ли показать пользователю страницу и как именно. */
async function buildPageView(sheet, journal, page, idx, cfg, { isGM, playerActor }) {
  const pCfg = getPageConfig(page);
  const vKey = pCfg.gate.vaultKey || vaultKeyFor(journal.id, page.id);
  const gate = pCfg.gate;
  const skillLabel = SKILLS[gate.skill]?.label ?? gate.skill;
  const kindMeta = TOME_GATE_KINDS[gate.kind] ?? TOME_GATE_KINDS.language;

  let locked = false;
  let unlockedViaAuto = false;
  let needsVaultFetch = false;
  let canShareTranslation = false;
  let rawHtml = "";
  let visibleAttachments = pCfg.attachments;

  if (page.type === "image") {
    rawHtml = "";
  } else if (pCfg.torn && !isGM) {
    rawHtml = "";
    visibleAttachments = [];
  } else if (!gate.enabled) {
    rawHtml = String(page.text?.content ?? "");
  } else if (isGM) {
    const vEntry = readVaultEntry(vKey);
    rawHtml = String(vEntry?.html ?? pCfg.sharedDecodedHtml ?? page.text?.content ?? "");
    if (Array.isArray(vEntry?.attachments) && vEntry.attachments.length) visibleAttachments = vEntry.attachments;
  } else if (gate.unlockedForAll) {
    rawHtml = String(pCfg.sharedDecodedHtml || page.text?.content || "");
  } else {
    const cached = getCachedDecodedPage(journal.id, page.id);
    const userAllowed = gate.unlockedBy.includes(game.user?.id) || actorCanAutoReadPage(playerActor, gate);
    const cacheFresh = Boolean(cached && typeof cached._cachedAt === "number" && (Date.now() - cached._cachedAt) < 3000);
    if (cached && typeof cached.html === "string" && (userAllowed || cacheFresh)) {
      rawHtml = cached.html;
      if (Array.isArray(cached.attachments)) visibleAttachments = cached.attachments;
      canShareTranslation = true;
    } else if (userAllowed) {
      if (cached) clearCachedDecodedPage(journal.id, page.id);
      unlockedViaAuto = actorCanAutoReadPage(playerActor, gate);
      needsVaultFetch = true;
      locked = false;
      visibleAttachments = [];
    } else {
      if (cached) clearCachedDecodedPage(journal.id, page.id);
      locked = true;
      visibleAttachments = [];
    }
  }

  // Обогатить видимый HTML (поддерживает @UUID, [[/check]], [[/status]], <section class="secret">)
  let enrichedHtml = "";
  if (rawHtml.trim()) {
    try {
      enrichedHtml = await TextEditor.enrichHTML(rawHtml, {
        async: true,
        secrets: journal.isOwner || isGM,
        relativeTo: page
      });
    } catch {
      enrichedHtml = cleanHtml(rawHtml);
    }
  }

  // Публичная вводка на запертой странице (если ГМ написал вводный абзац в page.text.content)
  let publicIntroHtml = "";
  if (gate.enabled && String(page.text?.content ?? "").trim() && (locked || isGM)) {
    try {
      publicIntroHtml = await TextEditor.enrichHTML(String(page.text.content), {
        async: true,
        secrets: journal.isOwner || isGM,
        relativeTo: page
      });
    } catch {
      publicIntroHtml = cleanHtml(String(page.text.content));
    }
  }

  const scrambledLines = locked
    ? buildScrambledLines({ seed: `${journal.id}:${page.id}`, kind: gate.kind, skill: gate.skill, paragraphs: 3 })
    : [];

  const attViews = visibleAttachments.map(a => {
    const claimed = Array.isArray(a.claimedBy) ? a.claimedBy : [];
    const actorClaimed = Boolean(playerActor && claimed.includes(playerActor.uuid));
    const takenAll = a.singleClaim && claimed.length > 0;
    const partyDone = (a.kind === "bestiary" || a.kind === "clue") && claimed.includes("party");
    const kindIcon = a.kind === "recipe" ? "fa-scroll"
      : a.kind === "spell" ? "fa-sparkles"
      : a.kind === "bestiary" ? "fa-book-skull"
      : a.kind === "clue" ? "fa-magnifying-glass"
      : "fa-hand-holding";
    const actionLabel = a.kind === "bestiary" ? (partyDone ? "В Бестиарии ✓" : "В Бестиарий отряда")
      : a.kind === "clue" ? (partyDone ? "Улика взята ✓" : "Взять улику в Расследование")
      : a.kind === "item" ? (takenAll ? `Забрал: ${claimed[0]}` : "Забрать находку")
      : (actorClaimed ? "Уже переписано ✓" : "Переписать себе");
    const disabled = !isGM && (takenAll || actorClaimed || partyDone);
    return {
      ...a,
      kindIcon,
      actionLabel,
      disabled,
      takenAll,
      claimedText: claimed.length ? claimed.join(", ") : ""
    };
  });

    const notes = pCfg.playerNotes.map(n => ({
    ...n,
    authorLabel: n.actorName || n.userName || n.author || "Игрок",
    canDelete: isGM || n.userId === game.user?.id
  }));

  const pageFontCls = pCfg.fontStyle && TOME_FONT_STYLES[pCfg.fontStyle] ? TOME_FONT_STYLES[pCfg.fontStyle].cls : "";
  const pageInkCls = pCfg.inkColor && TOME_INK_COLORS[pCfg.inkColor] ? TOME_INK_COLORS[pCfg.inkColor].cls : "";
  const pageSizeCls = pCfg.textSize && TOME_TEXT_SIZES[pCfg.textSize] ? TOME_TEXT_SIZES[pCfg.textSize].cls : "";
  const pageAlignCls = pCfg.textAlign && TOME_TEXT_ALIGNS[pCfg.textAlign] ? TOME_TEXT_ALIGNS[pCfg.textAlign].cls : "";
  const stampMeta = TOME_STAMPS[pCfg.stamp?.key] ?? TOME_STAMPS.none;
  const stampText = pCfg.stamp?.key === "custom" ? String(pCfg.stamp?.text ?? "").trim() : (stampMeta.text || "");
  const hasStamp = Boolean(pCfg.stamp?.key && pCfg.stamp.key !== "none" && stampText);
  const useRevealLens = Boolean(gate.enabled && (gate.revealLens || gate.kind === "hiddenInk"));
  const lensMasksDecoded = Boolean(useRevealLens && !locked && !isGM && !sheet.tomeState.lensBypass);

  return {
    id: page.id,
    index: idx,
    number: idx + 1,
    name: page.name || `Страница ${idx + 1}`,
    type: page.type,
    isImage: page.type === "image",
    imageSrc: page.type === "image" ? safeImgUrl(page.src) : "",
    imageCaption: page.type === "image" ? String(page.image?.caption ?? "") : "",
    pageImg: pCfg.img,
    pageImgPos: pCfg.imgPos,
    pageImgStyle: pCfg.imgStyle,
    pageImgCaption: pCfg.imgCaption,
    hasPageImgTop: Boolean(pCfg.img && (pCfg.imgPos === "top" || pCfg.imgPos === "full")),
    hasPageImgFloat: Boolean(pCfg.img && (pCfg.imgPos === "floatLeft" || pCfg.imgPos === "floatRight")),
    hasPageImgBottom: Boolean(pCfg.img && pCfg.imgPos === "bottom"),
    pageOverrideCls: [pageFontCls, pageInkCls, pageSizeCls, pageAlignCls].filter(Boolean).join(" "),
    hasStamp,
    stampText,
    stampColor: pCfg.stamp?.color || "crimson",
    stampAngle: Number(pCfg.stamp?.angle ?? -11),
    isBookmarked: cfg.bookmarkPageId === page.id,
    torn: pCfg.torn,
    dropCap: pCfg.dropCap && !locked && !pCfg.torn && page.type !== "image",
    marginNote: pCfg.marginNote,
    gate: {
      ...gate,
      skillLabel,
      kindLabel: kindMeta.label,
      kindIcon: kindMeta.icon,
      hintText: gate.publicHint || kindMeta.hint
    },
    useRevealLens,
    lensMasksDecoded,
    lensHintText: String(gate.lensHint ?? "").trim(),
    locked,
    unlockedViaAuto,
    needsVaultFetch,
    canShareTranslation,
    publicIntroHtml,
    enrichedHtml,
    scrambledLines,
    isRunicScript: gate.kind === "runes" || gate.skill === "langDwarven",
    isCipherScript: gate.kind === "cipher" || gate.kind === "hiddenInk",
    attachments: attViews,
    notes,
    allowPlayerNotes: cfg.allowPlayerNotes || isGM,
    canPlayerEditPage: Boolean(!isGM && cfg.allowPlayerWrite && page.type === "text" && !pCfg.torn && !gate.enabled)
  };
}

export class TomeSheetImpl {
  static DEFAULT_OPTIONS = {
    actions: {
      openCover: TomeSheetImpl.#onOpenCover,
      closeCover: TomeSheetImpl.#onCloseCover,
      closeSheet: TomeSheetImpl.#onCloseSheet,
      nextSpread: TomeSheetImpl.#onNextSpread,
      prevSpread: TomeSheetImpl.#onPrevSpread,
      jumpPage: TomeSheetImpl.#onJumpPage,
      toggleToc: TomeSheetImpl.#onToggleToc,
      toggleMute: TomeSheetImpl.#onToggleMute,
      toggleRuneGlow: TomeSheetImpl.#onToggleRuneGlow,
      toggleLens: TomeSheetImpl.#onToggleLens,
      toggleLensBypass: TomeSheetImpl.#onToggleLensBypass,
      togglePlayerPreview: TomeSheetImpl.#onTogglePlayerPreview,
      toggleBookmark: TomeSheetImpl.#onToggleBookmark,
      jumpBookmark: TomeSheetImpl.#onJumpBookmark,
      unlockCover: TomeSheetImpl.#onUnlockCover,
      gmToggleCoverLock: TomeSheetImpl.#onGmToggleCoverLock,
      breakSeal: TomeSheetImpl.#onBreakSeal,
      gmToggleSeal: TomeSheetImpl.#onGmToggleSeal,
      decodePage: TomeSheetImpl.#onDecodePage,
      shareTranslation: TomeSheetImpl.#onShareTranslation,
      gmToggleGateUnlock: TomeSheetImpl.#onGmToggleGateUnlock,
      gmToggleTorn: TomeSheetImpl.#onGmToggleTorn,
      gmGiveTornScrap: TomeSheetImpl.#onGmGiveTornScrap,
      addMarginNote: TomeSheetImpl.#onAddMarginNote,
      deleteMarginNote: TomeSheetImpl.#onDeleteMarginNote,
      playerAddPage: TomeSheetImpl.#onPlayerAddPage,
      playerEditPage: TomeSheetImpl.#onPlayerEditPage,
      claimAttachment: TomeSheetImpl.#onClaimAttachment,
      gmResetAttachment: TomeSheetImpl.#onGmResetAttachment,
      gmToggleSingleClaim: TomeSheetImpl.#onGmToggleSingleClaim,
      gmRemoveAttachment: TomeSheetImpl.#onGmRemoveAttachment,
      gmToggleBestiaryTier: TomeSheetImpl.#onGmToggleBestiaryTier,
      gmAddClueAttachment: TomeSheetImpl.#onGmAddClueAttachment,
      toggleEditMode: TomeSheetImpl.#onToggleEditMode,
      switchEditTab: TomeSheetImpl.#onSwitchEditTab,
      applyPreset: TomeSheetImpl.#onApplyPreset,
      saveCustomPreset: TomeSheetImpl.#onSaveCustomPreset,
      deleteCustomPreset: TomeSheetImpl.#onDeleteCustomPreset,
      exportJson: TomeSheetImpl.#onExportJson,
      importJson: TomeSheetImpl.#onImportJson,
      insertSnippet: TomeSheetImpl.#onInsertSnippet,
      addBestiaryPage: TomeSheetImpl.#onAddBestiaryPage,
      pickCoverImg: TomeSheetImpl.#onPickCoverImg,
      clearCoverImg: TomeSheetImpl.#onClearCoverImg,
      pickPageImg: TomeSheetImpl.#onPickPageImg,
      clearPageImg: TomeSheetImpl.#onClearPageImg,
      viewPageImg: TomeSheetImpl.#onViewPageImg,
      saveStyle: TomeSheetImpl.#onSaveStyle,
      selectEditPage: TomeSheetImpl.#onSelectEditPage,
      addPage: TomeSheetImpl.#onAddPage,
      editPageSheet: TomeSheetImpl.#onEditPageSheet,
      movePageUp: TomeSheetImpl.#onMovePageUp,
      movePageDown: TomeSheetImpl.#onMovePageDown,
      deletePage: TomeSheetImpl.#onDeletePage,
      savePageSettings: TomeSheetImpl.#onSavePageSettings,
      showToPlayers: TomeSheetImpl.#onShowToPlayers,
      giveAsItem: TomeSheetImpl.#onGiveAsItem,
      openStandardSheet: TomeSheetImpl.#onOpenStandardSheet,
      zoomIn: TomeSheetImpl.#onZoomIn,
      zoomOut: TomeSheetImpl.#onZoomOut,
      zoomReset: TomeSheetImpl.#onZoomReset
    }
  };

  async _prepareContext(_options, context = {}) {
    registerTomes();
    const journal = this.document;
    const realGM = Boolean(game.user?.isGM);
    const playerPreview = realGM && Boolean(this.tomeState.playerPreview);
    const isGM = realGM && !playerPreview;
    const cfg = getTomeConfig(journal);
    const fmt = TOME_FORMATS[cfg.format] ?? TOME_FORMATS.tome;
    const pages = orderedPages(journal);
    const playerActor = isGM ? null : resolvePlayerActor(game.user);

    const coverLocked = Boolean(
      (cfg.format === "tome" || cfg.format === "diary")
      && cfg.coverLock?.enabled
      && !isGM
      && !cfg.coverLock.unlockedForAll
      && !(realGM ? false : cfg.coverLock.unlockedBy.includes(game.user?.id))
    );

    // Определить начальное закрытое/запечатанное состояние
    if (this.tomeState.closed === null) {
      if (cfg.format === "scroll") this.tomeState.closed = !cfg.sealBroken && cfg.startClosed;
      else if (cfg.format === "tablet") this.tomeState.closed = false;
      else this.tomeState.closed = (cfg.startClosed || coverLocked) && !this.tomeState.editMode;
    }
    if (coverLocked) this.tomeState.closed = true;
    if (cfg.format === "scroll" && cfg.sealBroken) this.tomeState.closed = false;
    if (cfg.format === "tablet") this.tomeState.closed = false;

    const isSpreadFormat = cfg.format === "tome" || cfg.format === "diary";
    const hasFrontispiece = isSpreadFormat && Boolean(cfg.frontispiece?.enabled);
    const spreadOffset = hasFrontispiece ? 1 : 0;
    const totalSpreads = Math.max(1, Math.ceil((pages.length + spreadOffset) / 2));

    // Синхронизировать activePageId и spreadIdx
    if (this.tomeState.activePageId && pages.some(p => p.id === this.tomeState.activePageId)) {
      const idx = pages.findIndex(p => p.id === this.tomeState.activePageId);
      if (isSpreadFormat) this.tomeState.spreadIdx = Math.floor((idx + spreadOffset) / 2);
    } else if (pages.length) {
      this.tomeState.spreadIdx = Math.max(0, Math.min(totalSpreads - 1, this.tomeState.spreadIdx));
      const baseIdx = isSpreadFormat ? Math.max(0, this.tomeState.spreadIdx * 2 - spreadOffset) : 0;
      this.tomeState.activePageId = pages[Math.min(pages.length - 1, baseIdx)]?.id ?? pages[0].id;
    } else {
      this.tomeState.spreadIdx = 0;
      this.tomeState.activePageId = null;
    }
    this.tomeState.spreadIdx = Math.max(0, Math.min(totalSpreads - 1, this.tomeState.spreadIdx));

    // Какие страницы рендерить сейчас
    let leftPage = null;
    let rightPage = null;
    let singlePage = null;
    let showFrontispiece = false;
    const pageViews = [];

    if (isSpreadFormat) {
      if (hasFrontispiece && this.tomeState.spreadIdx === 0) {
        showFrontispiece = true;
        if (pages[0]) {
          rightPage = await buildPageView(this, journal, pages[0], 0, cfg, { isGM, playerActor });
          pageViews.push(rightPage);
        }
      } else if (!hasFrontispiece && pages.length === 1) {
        rightPage = await buildPageView(this, journal, pages[0], 0, cfg, { isGM, playerActor });
        pageViews.push(rightPage);
      } else {
        const leftIdx = this.tomeState.spreadIdx * 2 - spreadOffset;
        const rightIdx = leftIdx + 1;
        if (leftIdx >= 0 && pages[leftIdx]) {
          leftPage = await buildPageView(this, journal, pages[leftIdx], leftIdx, cfg, { isGM, playerActor });
          pageViews.push(leftPage);
        }
        if (pages[rightIdx]) {
          rightPage = await buildPageView(this, journal, pages[rightIdx], rightIdx, cfg, { isGM, playerActor });
          pageViews.push(rightPage);
        }
      }
    } else if (cfg.format === "tablet") {
      const activeIdx = Math.max(0, pages.findIndex(p => p.id === this.tomeState.activePageId));
      if (pages[activeIdx]) {
        singlePage = await buildPageView(this, journal, pages[activeIdx], activeIdx, cfg, { isGM, playerActor });
        pageViews.push(singlePage);
      }
    } else {
      for (let i = 0; i < pages.length; i++) {
        pageViews.push(await buildPageView(this, journal, pages[i], i, cfg, { isGM, playerActor }));
      }
    }

    // Оглавление / закладки
    const tocPages = pages.map((p, i) => {
      const pc = getPageConfig(p);
      return {
        id: p.id,
        number: i + 1,
        name: p.name || `Страница ${i + 1}`,
        active: p.id === this.tomeState.activePageId || (isSpreadFormat && Math.floor((i + spreadOffset) / 2) === this.tomeState.spreadIdx),
        torn: pc.torn,
        gated: pc.gate.enabled,
        unlockedForAll: pc.gate.unlockedForAll,
        isBookmarked: cfg.bookmarkPageId === p.id,
        isImage: p.type === "image",
        canMoveUp: i > 0,
        canMoveDown: i < pages.length - 1
      };
    });

    const wearClasses = Object.entries(cfg.wear)
      .filter(([, on]) => on)
      .map(([k]) => `wear-${k}`)
      .join(" ");

    const bookmarkHex = TOME_BOOKMARK_COLORS[cfg.bookmarkColor]?.hex ?? "#8b2420";
    const sealWholeHtml = sealSvg(cfg.sealCrest, cfg.sealColor, false);
    const sealBrokenHtml = sealSvg(cfg.sealCrest, cfg.sealColor, true);
    const crestInfo = coverCrestInfo(cfg.sealCrest);
    const coverCrestHtml = crestInfo.svg;

    // Контекст панели редактирования ГМ
    let editCtx = null;
    if (realGM && this.tomeState.editMode) {
      const editPage = pages.find(p => p.id === this.tomeState.activePageId) ?? pages[0] ?? null;
      let editPageCtx = null;
      if (editPage) {
        const epCfg = getPageConfig(editPage);
        const vKey = epCfg.gate.vaultKey || vaultKeyFor(journal.id, editPage.id);
        const vEntry = readVaultEntry(vKey);
        const secretHtml = String(vEntry?.html ?? epCfg.sharedDecodedHtml ?? "");
        const editAttachments = (epCfg.gate.enabled && Array.isArray(vEntry?.attachments) && vEntry.attachments.length)
          ? vEntry.attachments
          : epCfg.attachments;
        editPageCtx = {
          id: editPage.id,
          name: editPage.name,
          type: editPage.type,
          isText: editPage.type === "text",
          publicText: String(editPage.text?.content ?? ""),
          torn: epCfg.torn,
          dropCap: epCfg.dropCap,
          marginNote: epCfg.marginNote,
          fontStyle: epCfg.fontStyle,
          inkColor: epCfg.inkColor,
          textSize: epCfg.textSize,
          textAlign: epCfg.textAlign,
          stamp: epCfg.stamp,
          img: epCfg.img,
          imgPos: epCfg.imgPos,
          imgStyle: epCfg.imgStyle,
          imgCaption: epCfg.imgCaption,
          gate: epCfg.gate,
          secretHtml,
          attachments: editAttachments.map(a => ({
            ...a,
            isBestiary: a.kind === "bestiary",
            isPhysicalItem: a.kind === "item",
            claimedCount: Array.isArray(a.claimedBy) ? a.claimedBy.length : 0
          }))
        };
      }
      const skillsList = Object.entries(SKILLS)
        .map(([k, s]) => ({ key: k, label: s.label }))
        .sort((a, b) => compareRu(a.label, b.label));
      const allPresetsMap = allTomePresets();
      const hasCoverPassword = hasTomeCoverPassword(journal.id);
      const coverPassphrase = "";

      editCtx = {
        tab: this.tomeState.editTab,
        isStyle: this.tomeState.editTab === "style",
        isPages: this.tomeState.editTab === "pages",
        presets: Object.entries(allPresetsMap).map(([k, p]) => ({
          key: k,
          label: `${p.label} (${TOME_FORMATS[p.format]?.shortLabel ?? ""})`,
          isCustom: Boolean(p.isCustom),
          selected: cfg.preset === k
        })),
        hasSelectedCustomPreset: Boolean(allPresetsMap[cfg.preset]?.isCustom),
        formats: Object.entries(TOME_FORMATS).map(([k, f]) => ({ key: k, label: f.label, selected: cfg.format === k })),
        variants: Object.entries(TOME_VARIANTS)
          .filter(([, v]) => v.format === cfg.format)
          .map(([k, v]) => ({ key: k, label: v.label, selected: cfg.variant === k })),
        materials: Object.entries(TOME_MATERIALS).map(([k, m]) => ({ key: k, label: m.label, selected: cfg.material === k })),
        papers: Object.entries(TOME_PAPERS).map(([k, p]) => ({ key: k, label: p.label, selected: cfg.paper === k })),
        fontStyles: Object.entries(TOME_FONT_STYLES).map(([k, f]) => ({ key: k, label: f.label, selected: cfg.fontStyle === k })),
        inkColors: Object.entries(TOME_INK_COLORS).map(([k, c]) => ({ key: k, label: c.label, selected: cfg.inkColor === k })),
        textSizes: Object.entries(TOME_TEXT_SIZES).map(([k, s]) => ({ key: k, label: s.label, selected: cfg.textSize === k })),
        textAligns: Object.entries(TOME_TEXT_ALIGNS).map(([k, a]) => ({ key: k, label: a.label, selected: cfg.textAlign === k })),
        lightings: Object.entries(TOME_LIGHTING).map(([k, l]) => ({ key: k, label: l.label, selected: cfg.lighting === k })),
        stamps: Object.entries(TOME_STAMPS).map(([k, s]) => ({ key: k, label: s.label })),
        coverLockModes: Object.entries(TOME_COVER_LOCK_MODES).map(([k, m]) => ({ key: k, label: m.label, selected: cfg.coverLock.mode === k })),
        hasCoverPassword,
        coverPassphrase,
        coverImgStyles: Object.entries(TOME_COVER_IMG_STYLES).map(([k, s]) => ({ key: k, label: s.label, selected: cfg.coverImgStyle === k })),
        pageImgPositions: Object.entries(TOME_PAGE_IMG_POS).map(([k, s]) => ({ key: k, label: s.label })),
        pageImgStyles: Object.entries(TOME_PAGE_IMG_STYLES).map(([k, s]) => ({ key: k, label: s.label })),
        clasps: Object.entries(TOME_CLASPS).map(([k, c]) => ({ key: k, label: c.label, selected: cfg.clasp === k })),
        crests: Object.entries(TOME_SEAL_CRESTS).map(([k, c]) => ({ key: k, label: c.label, selected: cfg.sealCrest === k })),
        sealColors: Object.entries(TOME_SEAL_COLORS).map(([k, c]) => ({ key: k, label: c.label, selected: cfg.sealColor === k })),
        bookmarkColors: Object.entries(TOME_BOOKMARK_COLORS).map(([k, c]) => ({ key: k, label: c.label, selected: cfg.bookmarkColor === k })),
        wearItems: Object.entries(TOME_WEAR_LAYERS).map(([k, w]) => ({ key: k, label: w.label, checked: Boolean(cfg.wear[k]) })),
        gateKinds: Object.entries(TOME_GATE_KINDS).map(([k, g]) => ({ key: k, label: g.label })),
        skillsList,
        editPage: editPageCtx
      };
    }

    const spreadRangeLabel = (pages.length || hasFrontispiece)
      ? `${this.tomeState.spreadIdx + 1} / ${totalSpreads}`
      : "0 / 0";
    const activeNotePageId = rightPage?.id ?? leftPage?.id ?? singlePage?.id ?? pages[0]?.id ?? "";
    const isDossierCover = cfg.material === "leatherTerra" || cfg.variant === "travelerNotes" || cfg.clasp === "twine";
    const isTwineClasp = cfg.clasp === "twine";
    const isDeckled = Boolean(cfg.wear?.fray);
    const hasLensEligiblePage = pageViews.some(pv => pv.useRevealLens) || cfg.format === "tablet";
    const bookmarkedPage = cfg.bookmarkPageId ? pages.find(p => p.id === cfg.bookmarkPageId) : null;
    const isCurrentBookmarked = Boolean(activeNotePageId && cfg.bookmarkPageId === activeNotePageId);
    const coverLockSkillLabel = SKILLS[cfg.coverLock?.skill]?.label ?? cfg.coverLock?.skill ?? "Взлом замков";

    const zoomScale = clampTomeZoom(this.tomeState.zoom ?? 1);
    this.tomeState.zoom = zoomScale;
    const isZoomed = zoomScale > 1.02;
    const panX = isZoomed ? Math.round(Number(this.tomeState.panX) || 0) : 0;
    const panY = isZoomed ? Math.round(Number(this.tomeState.panY) || 0) : 0;
    this.tomeState.panX = panX;
    this.tomeState.panY = panY;

    const stageEnterCls = !this._hasEntered ? "is-entering-stage" : "";
    const justOpenedSpreadAnim = Boolean(this._justOpenedSpread);
    const justClosedAnim = Boolean(this._justClosedCover);
    const justUnrolledAnim = Boolean(this._justUnrolledScroll);
    this._hasEntered = true;
    this._justOpenedSpread = false;
    this._justClosedCover = false;
    this._justUnrolledScroll = false;

    return Object.assign(context, {
      journal,
      isGM,
      realGM,
      playerPreview,
      editable: this.isEditable,
      cfg,
      fmt,
      displayTitle: cfg.coverTitle || journal.name,
      isTome: cfg.format === "tome",
      isDiary: cfg.format === "diary",
      isSpreadFormat,
      isScroll: cfg.format === "scroll",
      isTablet: cfg.format === "tablet",
      closed: Boolean(this.tomeState.closed),
      coverLocked,
      coverLockSkillLabel,
      coverLockUnlocked: Boolean(cfg.coverLock?.enabled && !coverLocked),
      sealedScroll: cfg.format === "scroll" && !cfg.sealBroken && Boolean(this.tomeState.closed),
      variantCls: TOME_VARIANTS[cfg.variant]?.cls ?? "var-grimoire",
      isScrollRoll: cfg.format === "scroll" && cfg.variant === "scrollRoll",
      isNoticePin: cfg.format === "scroll" && cfg.variant === "notice",
      isDossierCover,
      isTwineClasp,
      isDeckled,
      showFrontispiece,
      fontStyleCls: TOME_FONT_STYLES[cfg.fontStyle]?.cls ?? "font-book",
      inkColorCls: TOME_INK_COLORS[cfg.inkColor]?.cls ?? "ink-sepia",
      textSizeCls: TOME_TEXT_SIZES[cfg.textSize]?.cls ?? "tsize-md",
      textAlignCls: TOME_TEXT_ALIGNS[cfg.textAlign]?.cls ?? "talign-left",
      lightingCls: TOME_LIGHTING[cfg.lighting]?.cls ?? "light-candle",
      coverImgStyleCls: `cimg-${cfg.coverImgStyle || "medallion"}`,
      isCoverFullBleed: Boolean(cfg.coverImg && cfg.coverImgStyle === "fullbleed"),
      materialCls: TOME_MATERIALS[cfg.material]?.cls ?? "mat-leather-dark",
      paperCls: TOME_PAPERS[cfg.paper]?.cls ?? "pap-parchment",
      claspKey: cfg.clasp,
      hasClasp: cfg.clasp !== "none",
      wearClasses,
      bookmarkHex,
      hasBookmarkRibbon: isSpreadFormat && !this.tomeState.closed,
      bookmarkedPageId: bookmarkedPage?.id ?? "",
      bookmarkedPageName: bookmarkedPage?.name ?? "",
      isCurrentBookmarked,
      canPinBookmark: Boolean(activeNotePageId && !this.tomeState.closed && (isGM || cfg.allowPlayerNotes || cfg.allowPlayerWrite)),
      sealWholeHtml,
      sealBrokenHtml,
      sealDieImg: crestInfo.img && cfg.sealCrest !== "temeria" ? crestInfo.img : "",
      coverCrestHtml,
      coverCrestImg: crestInfo.img,
      coverCrestIsMedallion: crestInfo.isMedallion,
      coverCrestIsShield: crestInfo.isShield,
      coverCrestIsCorner: crestInfo.isCornerStamp,
      crestLabel: TOME_SEAL_CRESTS[cfg.sealCrest]?.label ?? "",
      pagesCount: pages.length,
      leftPage,
      rightPage,
      singlePage,
      activeNotePageId,
      canAddMarginNote: Boolean(activeNotePageId && (cfg.allowPlayerNotes || isGM) && !this.tomeState.closed),
      canPlayerAddPage: Boolean(!isGM && cfg.allowPlayerWrite && !this.tomeState.closed && !coverLocked),
      scrollPages: cfg.format === "scroll" ? pageViews : [],
      tocPages,
      tocOpen: Boolean(this.tomeState.tocOpen),
      editMode: Boolean(realGM && this.tomeState.editMode),
      muted: Boolean(this.tomeState.muted),
      runeGlow: Boolean(this.tomeState.runeGlow),
      lensOn: Boolean(this.tomeState.lensOn),
      lensBypass: Boolean(this.tomeState.lensBypass),
      showLensBtn: Boolean(!this.tomeState.closed && hasLensEligiblePage),
      spreadIdx: this.tomeState.spreadIdx,
      totalSpreads,
      canPrev: this.tomeState.spreadIdx > 0,
      canNext: this.tomeState.spreadIdx < totalSpreads - 1,
      spreadRangeLabel,
      zoomScale,
      zoomPct: Math.round(zoomScale * 100),
      panX,
      panY,
      isZoomed,
      canZoomIn: zoomScale < TOME_MAX_ZOOM - 0.01,
      canZoomOut: zoomScale > TOME_MIN_ZOOM + 0.01,
      stageEnterCls,
      justOpenedSpreadAnim,
      justClosedAnim,
      justUnrolledAnim,
      editCtx,
      needsAutoVaultPages: pageViews.filter(p => p.needsVaultFetch).map(p => p.id)
    });
  }

  async _onRender(context, _options) {
    const el = this.element;
    if (!el) return;

    // 1. Разблокировать безопасные кнопки чтения для игроков с правом Наблюдателя (Foundry DocumentSheetV2._toggleDisabled)
    if (!this.isEditable) {
      for (const btn of el.querySelectorAll("button[data-action]")) {
        if (!SAFE_READER_ACTIONS.has(btn.dataset.action)) continue;
        if (btn.dataset.semDisabled === "1") continue;
        btn.disabled = false;
        btn.removeAttribute("disabled");
      }
    }

    // 1b. Клик по встроенной иллюстрации внутри текста ProseMirror → крупный просмотр
    if (!el.dataset.vdImgZoomBound) {
      el.dataset.vdImgZoomBound = "1";
      el.addEventListener("click", ev => {
        const img = ev.target?.closest?.(".vd-tp-body img");
        if (!img || img.closest("[data-action]")) return;
        const src = safeImgUrl(img.getAttribute("src") || "");
        if (!src) return;
        ev.preventDefault();
        new foundry.applications.apps.ImagePopout({
          src,
          window: { title: img.getAttribute("alt") || this.document.name || "Иллюстрация" }
        }).render({ force: true });
      });
    }

    // 1c. Клик по пустому затемнённому фону вокруг книги закрывает просмотр (если не открыт редактор ГМ и не был драг панорамирования)
    if (!el.dataset.vdBackdropBound) {
      el.dataset.vdBackdropBound = "1";
      el.addEventListener("click", ev => {
        if (this.tomeState.editMode) return;
        if (this._suppressBackdropClickUntil && Date.now() < this._suppressBackdropClickUntil) return;
        const t = ev.target;
        if (t?.classList?.contains("vd-tome-stage") || t?.classList?.contains("vd-tome-zoom-rig") || t?.classList?.contains("vd-tome-cover-wrap") || t?.classList?.contains("vd-scroll-sealed-wrap") || t?.classList?.contains("vd-tome-scroll-canvas")) {
          this.close();
        }
      });
    }

    // 1d. Плавный зум колесом мыши и панорамирование перетаскиванием
    const stageZoomEl = el.querySelector(".vd-tome-stage");
    if (stageZoomEl && !stageZoomEl.dataset.vdZoomBound) {
      stageZoomEl.dataset.vdZoomBound = "1";
      const hasOverflowScroll = node => {
        for (let cur = node; cur && cur !== stageZoomEl; cur = cur.parentElement) {
          if (!(cur instanceof HTMLElement)) continue;
          if (!cur.matches(".vd-tome-page, .vd-tome-scroll-canvas, .vd-tome-toc-list, .vd-tome-drawer-body")) continue;
          if (cur.scrollHeight > cur.clientHeight + 3) return true;
        }
        return false;
      };
      stageZoomEl.addEventListener("wheel", ev => {
        if (ev.target?.closest?.(".vd-tome-drawer, .vd-tome-toc-pop, .vd-tome-dock")) return;
        const forceZoom = ev.ctrlKey || ev.metaKey;
        if (!forceZoom && hasOverflowScroll(ev.target)) return;
        if (!Number.isFinite(ev.deltaY) || ev.deltaY === 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        const dir = ev.deltaY < 0 ? 1 : -1;
        const step = forceZoom ? 0.12 : 0.14;
        const cur = clampTomeZoom(this.tomeState.zoom ?? 1);
        TomeSheetImpl.#applyZoom.call(this, cur + dir * step, {
          anchorX: ev.clientX,
          anchorY: ev.clientY
        });
      }, { passive: false });

      stageZoomEl.addEventListener("pointerdown", ev => {
        const z = clampTomeZoom(this.tomeState.zoom ?? 1);
        const isMiddle = ev.button === 1;
        const isLeft = ev.button === 0;
        if (!isMiddle && !isLeft) return;
        if (!isMiddle && z <= 1.02) return;
        if (ev.target?.closest?.(".vd-tome-drawer, .vd-tome-toc-pop, .vd-tome-dock")) return;
        if (isLeft && !ev.shiftKey) {
          if (ev.target?.closest?.("button, a, input, textarea, select, [data-action], .vd-tp-body, .vd-tp-title, .vd-tp-notes")) return;
        }
        ev.preventDefault();
        const startX = ev.clientX;
        const startY = ev.clientY;
        const basePanX = Number(this.tomeState.panX) || 0;
        const basePanY = Number(this.tomeState.panY) || 0;
        let moved = false;
        stageZoomEl.classList.add("is-panning");
        const onMove = mv => {
          const dx = mv.clientX - startX;
          const dy = mv.clientY - startY;
          if (!moved && Math.hypot(dx, dy) > 4) moved = true;
          if (!moved) return;
          const clamped = TomeSheetImpl.#clampPan.call(this, z, basePanX + dx, basePanY + dy);
          this.tomeState.panX = clamped.panX;
          this.tomeState.panY = clamped.panY;
          TomeSheetImpl.#syncZoomDom.call(this);
        };
        const stop = () => {
          stageZoomEl.classList.remove("is-panning");
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", stop);
          window.removeEventListener("pointercancel", stop);
          this._tomePanStop = null;
          if (moved) this._suppressBackdropClickUntil = Date.now() + 240;
        };
        this._tomePanStop = stop;
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", stop);
        window.addEventListener("pointercancel", stop);
      });
    }

    // 2. Клавиатурная навигация ← / → и зум + / − / 0 (однократная привязка с очисткой в _onClose)
    if (!this._tomeKeyHandler) {
      this._tomeKeyHandler = ev => {
        if (!this.rendered || !this.element?.isConnected) return;
        const active = document.activeElement;
        if (active && active.matches?.("input, textarea, select, [contenteditable='true']")) return;
        if (this.element.closest(".application") !== ui.activeWindow?.element) return;
        if (ev.key === "Escape") {
          ev.preventDefault();
          this.close();
          return;
        }
        if (ev.key === "+" || ev.key === "=") {
          ev.preventDefault();
          TomeSheetImpl.#onZoomIn.call(this);
          return;
        }
        if (ev.key === "-" || ev.key === "_") {
          ev.preventDefault();
          TomeSheetImpl.#onZoomOut.call(this);
          return;
        }
        if (ev.key === "0") {
          ev.preventDefault();
          TomeSheetImpl.#onZoomReset.call(this);
          return;
        }
        if (this.tomeState.closed) return;
        if (ev.key === "ArrowRight") {
          ev.preventDefault();
          TomeSheetImpl.#onNextSpread.call(this);
        } else if (ev.key === "ArrowLeft") {
          ev.preventDefault();
          TomeSheetImpl.#onPrevSpread.call(this);
        }
      };
      window.addEventListener("keydown", this._tomeKeyHandler);
    }

    // 3. Живой предпросмотр конструктора (Live-Preview), Drag-and-drop вложений/клочков/монстров, линза свечи и 3D-наклон обложки
    if (!el.dataset.vdLensBound) {
      el.dataset.vdLensBound = "1";
      el.addEventListener("pointermove", ev => {
        const root = el.querySelector(".vd-tome-root");
        if (!root) return;
        if (this.tomeState.lensOn) {
          for (const target of root.querySelectorAll(".vd-tp-lens-surface")) {
            const rect = target.getBoundingClientRect();
            const lx = Math.round(ev.clientX - rect.left);
            const ly = Math.round(ev.clientY - rect.top);
            target.style.setProperty("--vd-lens-x", `${lx}px`);
            target.style.setProperty("--vd-lens-y", `${ly}px`);
          }
          const stage = root.querySelector(".vd-tome-stage");
          if (stage) {
            const sr = stage.getBoundingClientRect();
            stage.style.setProperty("--vd-lens-sx", `${Math.round(ev.clientX - sr.left)}px`);
            stage.style.setProperty("--vd-lens-sy", `${Math.round(ev.clientY - sr.top)}px`);
          }
        }
        const cover = root.querySelector(".vd-tome-cover:not(.is-opening)");
        if (cover && !document.body.classList.contains("vd-lite")) {
          const cr = cover.getBoundingClientRect();
          if (ev.clientX >= cr.left && ev.clientX <= cr.right && ev.clientY >= cr.top && ev.clientY <= cr.bottom) {
            const nx = ((ev.clientX - cr.left) / cr.width - 0.5) * 2;
            const ny = ((ev.clientY - cr.top) / cr.height - 0.5) * 2;
            cover.style.setProperty("--vd-tilt-y", `${(nx * 3.2).toFixed(2)}deg`);
            cover.style.setProperty("--vd-tilt-x", `${(8.5 - ny * 2.4).toFixed(2)}deg`);
          }
        }
      });
    }

    // 3b. Drag-and-drop на сцену: клочок вырванной страницы (игрок или ГМ) → вклеить; монстр (ГМ) → страница бестиария
    const stageEl = el.querySelector(".vd-tome-stage");
    if (stageEl && !stageEl.dataset.vdStageDrop) {
      stageEl.dataset.vdStageDrop = "1";
      stageEl.addEventListener("dragover", ev => {
        if (ev.target?.closest?.("[data-tome-att-drop]")) return;
        ev.preventDefault();
      });
      stageEl.addEventListener("drop", async ev => {
        if (ev.target?.closest?.("[data-tome-att-drop]")) return;
        let data = null;
        try { data = JSON.parse(ev.dataTransfer.getData("text/plain") || "null"); } catch {}
        if (!data?.uuid) return;
        const doc = await fromUuid(data.uuid).catch(() => null);
        if (!doc) return;
        if (doc.documentName === "Item" && doc.getFlag?.(SYSTEM_ID, TOME_FRAG_FLAG)) {
          ev.preventDefault();
          await restoreTornPageFromItem(doc);
          return;
        }
        if (game.user?.isGM && doc.documentName === "Actor" && doc.type === "monster") {
          ev.preventDefault();
          await TomeSheetImpl.#appendBestiaryPageForActor.call(this, doc);
        }
      });
    }

    if (game.user?.isGM) {
      const styleForm = el.querySelector("[data-tome-style-form]");
      const passInput = styleForm?.querySelector('input[name="coverLockPassphrase"]');
      if (passInput) {
        const hasPass = Boolean(context?.editCtx?.hasCoverPassword);
        passInput.placeholder = hasPass
          ? "Пароль установлен (введите новый для смены)"
          : "Секретное слово (игрокам не видно)";
        const row = passInput.closest(".vd-td-row");
        row?.querySelector(".vd-clear-cover-pass")?.remove();
        if (hasPass && row) {
          const clearBtn = document.createElement("button");
          clearBtn.type = "button";
          clearBtn.className = "vd-tome-btn xs vd-clear-cover-pass";
          clearBtn.innerHTML = '<i class="fa-solid fa-eraser"></i> Сбросить пароль';
          clearBtn.addEventListener("click", async () => {
            await deleteVaultEntry(coverLockVaultKey(this.document.id));
            passInput.value = "";
            ui.notifications.info("Кодовое слово замка сброшено.");
            await this.render();
          });
          row.append(clearBtn);
        }
      }
      if (styleForm && !styleForm.dataset.vdLiveBound) {
        styleForm.dataset.vdLiveBound = "1";
        styleForm.addEventListener("change", ev => {
          const target = ev.target;
          if (!target?.name || target.name === "tomePreset") return;
          if (target.matches("select, input[type='checkbox']") || target.name === "coverLockPassphrase") {
            TomeSheetImpl.#onSaveStyle.call(this, null, null, { silent: true });
          }
        });
        styleForm.addEventListener("input", ev => {
          const target = ev.target;
          if (!target?.name || target.name === "tomePreset" || target.name === "coverLockPassphrase") return;
          if (target.matches("input[type='text'], input[type='number'], input[type='password'], textarea")) {
            clearTimeout(this._liveStyleTimer);
            this._liveStyleTimer = setTimeout(() => {
              if (this.rendered) TomeSheetImpl.#onSaveStyle.call(this, null, null, { silent: true });
            }, 460);
          }
        });
      }
      const dropZones = el.querySelectorAll("[data-tome-att-drop]");
      for (const dz of dropZones) {
        if (dz.dataset.vdDropBound) continue;
        dz.dataset.vdDropBound = "1";
        dz.addEventListener("dragover", ev => {
          ev.preventDefault();
          dz.classList.add("is-dragover");
        });
        dz.addEventListener("dragleave", () => dz.classList.remove("is-dragover"));
        dz.addEventListener("drop", async ev => {
          ev.preventDefault();
          dz.classList.remove("is-dragover");
          let data = null;
          try {
            data = JSON.parse(ev.dataTransfer.getData("text/plain") || "null");
          } catch {}
          if (data?.uuid) await TomeSheetImpl.#handleAttachmentDrop.call(this, data.uuid, dz.dataset.pageId || this.tomeState.activePageId);
        });
      }
    }

    // 4. Автоподгрузка перевода из Vault для игроков, владеющих языком или уже расшифровавших страницу
    const autoIds = context?.needsAutoVaultPages ?? [];
    if (!game.user?.isGM && autoIds.length && !this._fetchingVault) {
      this._fetchingVault = true;
      const actor = resolvePlayerActor(game.user);
      Promise.all(autoIds.map(async pid => {
        const res = await tomeOp({ op: "readVault", journalId: this.document.id, pageId: pid, actorUuid: actor?.uuid ?? "" });
        if (res?.ok && typeof res.html === "string") {
          cacheDecodedPage(this.document.id, pid, { html: res.html, attachments: res.attachments ?? [] });
          return true;
        }
        return false;
      })).then(results => {
        this._fetchingVault = false;
        if (results.some(Boolean) && this.rendered) this.render();
      }).catch(() => { this._fetchingVault = false; });
    }
  }

  _onClose() {
    this._hasEntered = false;
    this._suppressBackdropClickUntil = 0;
    this._tomePanStop?.();
    if (this._tomeKeyHandler) {
      window.removeEventListener("keydown", this._tomeKeyHandler);
      this._tomeKeyHandler = null;
    }
    if (this._flipTimer) {
      clearTimeout(this._flipTimer);
      this._flipTimer = null;
    }
    if (this._liveStyleTimer) {
      clearTimeout(this._liveStyleTimer);
      this._liveStyleTimer = null;
    }
  }

  /* ------------------------------------------------------------------------ */
  /*  Масштабирование (зум + панорамирование) и 3D-анимации книги            */
  /* ------------------------------------------------------------------------ */

  static #clampPan(zoom, rawX, rawY) {
    const z = clampTomeZoom(zoom);
    if (z <= 1.02) return { panX: 0, panY: 0 };
    const stage = this.element?.querySelector(".vd-tome-stage");
    const rect = stage?.getBoundingClientRect();
    const w = rect?.width || 1100;
    const h = rect?.height || 760;
    const maxX = Math.max(140, Math.round(w * (z - 1) * 0.56 + 100));
    const maxY = Math.max(120, Math.round(h * (z - 1) * 0.56 + 100));
    return {
      panX: Math.max(-maxX, Math.min(maxX, Math.round(Number(rawX) || 0))),
      panY: Math.max(-maxY, Math.min(maxY, Math.round(Number(rawY) || 0)))
    };
  }

  static #syncZoomDom() {
    const el = this.element;
    if (!el) return;
    const z = clampTomeZoom(this.tomeState.zoom ?? 1);
    const isZoomed = z > 1.02;
    const { panX, panY } = TomeSheetImpl.#clampPan.call(this, z, this.tomeState.panX, this.tomeState.panY);
    this.tomeState.zoom = z;
    this.tomeState.panX = panX;
    this.tomeState.panY = panY;

    const stage = el.querySelector(".vd-tome-stage");
    const rig = el.querySelector(".vd-tome-zoom-rig");
    stage?.classList.toggle("is-zoomed", isZoomed);
    if (rig) {
      rig.style.setProperty("--vd-zoom", String(z));
      rig.style.setProperty("--vd-pan-x", `${panX}px`);
      rig.style.setProperty("--vd-pan-y", `${panY}px`);
    }
    const readout = el.querySelector('[data-action="zoomReset"]');
    if (readout) readout.textContent = `${Math.round(z * 100)}%`;

    const outBtn = el.querySelector('[data-action="zoomOut"]');
    const inBtn = el.querySelector('[data-action="zoomIn"]');
    if (outBtn) {
      const dis = z <= TOME_MIN_ZOOM + 0.01;
      outBtn.disabled = dis;
      outBtn.dataset.semDisabled = dis ? "1" : "0";
    }
    if (inBtn) {
      const dis = z >= TOME_MAX_ZOOM - 0.01;
      inBtn.disabled = dis;
      inBtn.dataset.semDisabled = dis ? "1" : "0";
    }
  }

  static #applyZoom(nextZoom, { anchorX = null, anchorY = null } = {}) {
    const prevZ = clampTomeZoom(this.tomeState.zoom ?? 1);
    const z = clampTomeZoom(nextZoom);
    if (Math.abs(z - prevZ) < 0.005) return;
    let nextPanX = Number(this.tomeState.panX) || 0;
    let nextPanY = Number(this.tomeState.panY) || 0;
    if (z <= 1.02) {
      nextPanX = 0;
      nextPanY = 0;
    } else if (Number.isFinite(anchorX) && Number.isFinite(anchorY)) {
      const stage = this.element?.querySelector(".vd-tome-stage");
      const r = stage?.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) {
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const ratio = z / prevZ;
        nextPanX = (anchorX - cx) * (1 - ratio) + nextPanX * ratio;
        nextPanY = (anchorY - cy) * (1 - ratio) + nextPanY * ratio;
      }
    }
    const clamped = TomeSheetImpl.#clampPan.call(this, z, nextPanX, nextPanY);
    this.tomeState.zoom = z;
    this.tomeState.panX = clamped.panX;
    this.tomeState.panY = clamped.panY;
    TomeSheetImpl.#syncZoomDom.call(this);
  }

  static #onZoomIn() {
    TomeSheetImpl.#applyZoom.call(this, (this.tomeState.zoom ?? 1) + TOME_ZOOM_STEP);
  }

  static #onZoomOut() {
    TomeSheetImpl.#applyZoom.call(this, (this.tomeState.zoom ?? 1) - TOME_ZOOM_STEP);
  }

  static #onZoomReset() {
    this.tomeState.zoom = 1;
    this.tomeState.panX = 0;
    this.tomeState.panY = 0;
    TomeSheetImpl.#syncZoomDom.call(this);
  }

  static async #animateFlip(direction) {
    const spread = this.element?.querySelector(".vd-tome-spread");
    if (!spread) return;
    for (const old of spread.querySelectorAll(".vd-tome-flip-leaf")) old.remove();
    if (this._flipTimer) { clearTimeout(this._flipTimer); this._flipTimer = null; }
    const leaf = document.createElement("div");
    leaf.className = `vd-tome-flip-leaf dir-${direction}`;
    spread.append(leaf);
    // Проверяем getAnimations() — при prefers-reduced-motion: reduce не ждём несуществующий animationend
    const anims = typeof leaf.getAnimations === "function" ? leaf.getAnimations() : [];
    if (!anims.length) {
      leaf.remove();
      return;
    }
    await new Promise(resolve => {
      let done = false;
      const finish = () => { if (done) return; done = true; leaf.remove(); resolve(); };
      leaf.addEventListener("animationend", finish, { once: true });
      this._flipTimer = setTimeout(finish, 460);
    });
  }

  static async #animateOpenCoverTransition() {
    const book = this.element?.querySelector(".vd-tome-cover-book");
    const cover = book?.querySelector(".vd-tome-cover") ?? this.element?.querySelector(".vd-tome-cover");
    if (!cover) {
      this._justOpenedSpread = true;
      return;
    }
    if (this._flipTimer) { clearTimeout(this._flipTimer); this._flipTimer = null; }
    cover.classList.add("is-opening");
    book?.classList.add("is-opening");
    const anims = typeof cover.getAnimations === "function" ? cover.getAnimations() : [];
    if (anims.length) {
      await new Promise(resolve => {
        let done = false;
        const finish = () => { if (done) return; done = true; resolve(); };
        cover.addEventListener("animationend", finish, { once: true });
        this._flipTimer = setTimeout(finish, 480);
      });
    }
    this._justOpenedSpread = true;
  }

  static async #animateCloseCoverTransition() {
    const spread = this.element?.querySelector(".vd-tome-spread");
    if (!spread) return;
    if (this._flipTimer) { clearTimeout(this._flipTimer); this._flipTimer = null; }
    spread.classList.add("is-closing");
    const anims = typeof spread.getAnimations === "function" ? spread.getAnimations() : [];
    if (anims.length) {
      await new Promise(resolve => {
        let done = false;
        const finish = () => { if (done) return; done = true; resolve(); };
        spread.addEventListener("animationend", finish, { once: true });
        this._flipTimer = setTimeout(finish, 340);
      });
    }
    this._justClosedCover = true;
  }

  static async #onOpenCover() {
    const cfg = getTomeConfig(this.document);
    const isEffectiveGM = Boolean(game.user?.isGM) && !this.tomeState.playerPreview;
    if (cfg.coverLock?.enabled && !isEffectiveGM && !userHasCoverUnlocked(game.user, cfg)) {
      return TomeSheetImpl.#onUnlockCover.call(this);
    }
    playTomeSfx(this, "tome-cover");
    await TomeSheetImpl.#animateOpenCoverTransition.call(this);
    this.tomeState.closed = false;
    await this.render();
  }

  static async #onCloseCover() {
    playTomeSfx(this, "tome-cover");
    await TomeSheetImpl.#animateCloseCoverTransition.call(this);
    this.tomeState.closed = true;
    this.tomeState.tocOpen = false;
    await this.render();
  }

  static async #onCloseSheet() {
    await this.close();
  }

  static async #onNextSpread() {
    const cfg = getTomeConfig(this.document);
    const pages = orderedPages(this.document);
    const offset = cfg.frontispiece?.enabled ? 1 : 0;
    const total = Math.max(1, Math.ceil((pages.length + offset) / 2));
    if (this.tomeState.spreadIdx >= total - 1) return;
    playTomeSfx(this, "parchment");
    await TomeSheetImpl.#animateFlip.call(this, "next");
    this.tomeState.spreadIdx++;
    const idx = Math.max(0, this.tomeState.spreadIdx * 2 - offset);
    this.tomeState.activePageId = pages[idx]?.id ?? this.tomeState.activePageId;
    await this.render();
  }

  static async #onPrevSpread() {
    if (this.tomeState.spreadIdx <= 0) return;
    const cfg = getTomeConfig(this.document);
    const pages = orderedPages(this.document);
    const offset = cfg.frontispiece?.enabled ? 1 : 0;
    playTomeSfx(this, "parchment");
    await TomeSheetImpl.#animateFlip.call(this, "prev");
    this.tomeState.spreadIdx--;
    const idx = Math.max(0, this.tomeState.spreadIdx * 2 - offset);
    this.tomeState.activePageId = pages[idx]?.id ?? this.tomeState.activePageId;
    await this.render();
  }

  static async #onJumpPage(_event, target) {
    const pid = target.dataset.pageId;
    if (!pid) return;
    const cfg = getTomeConfig(this.document);
    const pages = orderedPages(this.document);
    const idx = pages.findIndex(p => p.id === pid);
    if (idx < 0) return;
    const offset = (cfg.format === "tome" || cfg.format === "diary") && cfg.frontispiece?.enabled ? 1 : 0;
    this.tomeState.activePageId = pid;
    this.tomeState.spreadIdx = Math.floor((idx + offset) / 2);
    this.tomeState.closed = false;
    this.tomeState.tocOpen = false;
    playTomeSfx(this, cfg.format === "tablet" ? "tome-stone" : "parchment");
    await this.render();
    if (cfg.format === "scroll") {
      this.element?.querySelector(`[data-scroll-page="${pid}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  static async #onToggleToc() {
    this.tomeState.tocOpen = !this.tomeState.tocOpen;
    await this.render();
  }

  static async #onToggleMute() {
    this.tomeState.muted = !this.tomeState.muted;
    await this.render();
  }

  static async #onToggleRuneGlow() {
    this.tomeState.runeGlow = !this.tomeState.runeGlow;
    playTomeSfx(this, this.tomeState.runeGlow ? "craft-rune" : "tome-stone");
    await this.render();
  }

  static async #onToggleLens() {
    this.tomeState.lensOn = !this.tomeState.lensOn;
    playTomeSfx(this, this.tomeState.lensOn ? "torch-on" : "torch-off");
    await this.render();
  }

  static async #onToggleLensBypass() {
    this.tomeState.lensBypass = !this.tomeState.lensBypass;
    await this.render();
  }

  static async #onTogglePlayerPreview() {
    if (!game.user?.isGM) return;
    this.tomeState.playerPreview = !this.tomeState.playerPreview;
    if (this.tomeState.playerPreview) {
      const cfg = getTomeConfig(this.document);
      if (cfg.coverLock?.enabled && !cfg.coverLock.unlockedForAll) this.tomeState.closed = true;
    }
    await this.render();
  }

  static async #onToggleBookmark(_event, target) {
    const pid = target.dataset.pageId || this.tomeState.activePageId;
    if (!pid) return;
    const res = await tomeOp({ op: "setBookmark", journalId: this.document.id, pageId: pid });
    if (!res?.ok) return ui.notifications.warn(res?.error || "Не удалось переставить закладку.");
    playTomeSfx(this, "parchment");
    ui.notifications.info(res.bookmarkPageId ? "Шёлковая закладка переложена на эту страницу." : "Закладка снята.");
    await this.render();
  }

  static async #onJumpBookmark() {
    const cfg = getTomeConfig(this.document);
    if (!cfg.bookmarkPageId) return;
    await TomeSheetImpl.#onJumpPage.call(this, null, { dataset: { pageId: cfg.bookmarkPageId } });
  }

  /* ------------------------------------------------------------------------ */
  /*  Физический замок на обложке (проверка навыка / кодовое слово)           */
  /* ------------------------------------------------------------------------ */

  static async #onUnlockCover() {
    const cfg = getTomeConfig(this.document);
    if (!cfg.coverLock?.enabled) return;
    const mode = cfg.coverLock.mode || "skill";
    const skillKey = SKILLS[cfg.coverLock.skill] ? cfg.coverLock.skill : "picklock";
    const skillLabel = SKILLS[skillKey]?.label ?? skillKey;
    const hintHtml = cfg.coverLock.hint ? `<p class="hint"><em>${esc(cfg.coverLock.hint)}</em></p>` : "";
    const passField = (mode === "passphrase" || mode === "both")
      ? `<div class="form-group"><label>Кодовое слово / пароль</label><input type="text" name="passphrase" placeholder="Произнесите или введите слово…" autofocus></div>`
      : "";
    const buttons = [];
    if (mode === "passphrase" || mode === "both") {
      buttons.push({
        action: "pass",
        label: "Открыть словом",
        icon: "fa-solid fa-key",
        default: mode === "passphrase",
        callback: (_e, btn) => ({ action: "pass", passphrase: String(btn.form.elements.passphrase?.value ?? "").trim() })
      });
    }
    if (mode === "skill" || mode === "both") {
      buttons.push({
        action: "skill",
        label: `Вскрыть (${skillLabel}, СЛ ${cfg.coverLock.dc})`,
        icon: "fa-solid fa-lock-open",
        default: mode !== "passphrase",
        callback: () => ({ action: "skill" })
      });
    }
    if (game.user?.isGM) {
      buttons.push({
        action: "gm",
        label: "Открыть (ГМ)",
        icon: "fa-solid fa-crown",
        callback: () => ({ action: "gm" })
      });
    }
    buttons.push({ action: "cancel", label: "Отмена" });

    const choice = await DialogV2.wait({
      window: { title: `Запертая книга: ${this.document.name}`, icon: "fa-solid fa-lock" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 440 },
      content: `<div class="vd-dlg-form">${hintHtml}${passField || `<p>Переплёт скреплён замком (${esc(skillLabel)}, СЛ ${cfg.coverLock.dc}).</p>`}</div>`,
      buttons,
      rejectClose: false
    });
    if (!choice || choice === "cancel") return;

    if (choice.action === "gm" && game.user?.isGM) {
      await tomeOp({ op: "gmToggleCoverLock", journalId: this.document.id, openForAll: true });
      playTomeSfx(this, "tome-cover");
      await TomeSheetImpl.#animateOpenCoverTransition.call(this);
      this.tomeState.closed = false;
      return this.render();
    }

    if (choice.action === "pass") {
      if (!choice.passphrase) return ui.notifications.warn("Введите кодовое слово.");
      const ack = await tomeOp({ op: "unlockCover", journalId: this.document.id, passphrase: choice.passphrase });
      if (!ack?.ok) return ui.notifications.warn(ack?.error || "Замок не поддаётся.");
      playTomeSfx(this, "craft-rune");
      ui.notifications.info("Замок щёлкнул и раскрылся!");
      await TomeSheetImpl.#animateOpenCoverTransition.call(this);
      this.tomeState.closed = false;
      return this.render();
    }

    const actor = resolvePlayerActor(game.user);
    if (!actor) return ui.notifications.warn("Выберите своего персонажа для проверки.");
    const nonce = foundry.utils.randomID();
    const res = await actor.rollSkill(skillKey, {
      dc: cfg.coverLock.dc,
      subtitle: `Замок фолианта: ${this.document.name}`,
      flags: { tomeCoverUnlock: { journalId: this.document.id, nonce } }
    });
    if (!res) return;
    if (!res.success) return ui.notifications.info("Замок пока не поддался.");
    const ack = await tomeOp({ op: "unlockCover", journalId: this.document.id, actorUuid: actor.uuid, nonce });
    if (!ack?.ok) return ui.notifications.warn(ack?.error || "Не удалось подтвердить взлом.");
    playTomeSfx(this, "tome-cover");
    ui.notifications.info("Замок обложки вскрыт!");
    await TomeSheetImpl.#animateOpenCoverTransition.call(this);
    this.tomeState.closed = false;
    await this.render();
  }

  static async #onGmToggleCoverLock() {
    if (!game.user?.isGM) return;
    const cfg = getTomeConfig(this.document);
    const openForAll = !cfg.coverLock.unlockedForAll;
    await tomeOp({ op: "gmToggleCoverLock", journalId: this.document.id, openForAll });
    ui.notifications.info(openForAll ? "Замок обложки открыт для всех." : "Замок обложки снова заперт.");
    await this.render();
  }

  /* ------------------------------------------------------------------------ */
  /*  Сургучная печать                                                        */
  /* ------------------------------------------------------------------------ */

  static async #onBreakSeal() {
    const sealBtn = this.element?.querySelector(".vd-seal-btn");
    if (sealBtn) {
      sealBtn.disabled = true;
      sealBtn.classList.add("is-cracking");
    }
    playTomeSfx(this, "tome-wax");
    const actor = resolvePlayerActor(game.user);
    const res = await tomeOp({ op: "breakSeal", journalId: this.document.id, actorUuid: actor?.uuid ?? "" });
    if (!res?.ok) {
      if (sealBtn) { sealBtn.disabled = false; sealBtn.classList.remove("is-cracking"); }
      return ui.notifications.warn(res?.error || "Не удалось сломать печать.");
    }
    this._justUnrolledScroll = true;
    this.tomeState.closed = false;
    await this.render();
  }

  static async #onGmToggleSeal() {
    if (!game.user?.isGM) return;
    const cfg = getTomeConfig(this.document);
    const nextBroken = !cfg.sealBroken;
    await tomeOp({ op: "setSeal", journalId: this.document.id, broken: nextBroken });
    this.tomeState.closed = !nextBroken;
    await this.render();
  }

  /* ------------------------------------------------------------------------ */
  /*  Языковой барьер и расшифровка (без локаута + обходы ГМ)                 */
  /* ------------------------------------------------------------------------ */

  static async #onDecodePage(_event, target) {
    const pid = target.dataset.pageId;
    const page = this.document.pages?.get(pid);
    if (!page) return;
    const pCfg = getPageConfig(page);
    if (!pCfg.gate.enabled) return;

    const actor = resolvePlayerActor(game.user);
    if (!actor) return ui.notifications.warn("Выберите своего персонажа для проверки.");
    target.disabled = true;

    try {
      // Если персонаж уже знает язык — расшифровка без броска
      if (actorCanAutoReadPage(actor, pCfg.gate)) {
        const ack = await tomeOp({ op: "unlockPage", journalId: this.document.id, pageId: pid, actorUuid: actor.uuid });
        if (ack?.ok) {
          cacheDecodedPage(this.document.id, pid, { html: ack.html ?? "", attachments: ack.attachments ?? [] });
          if (getTomeConfig(this.document).format === "tablet") {
            this.tomeState.runeGlow = true;
            playTomeSfx(this, "craft-rune");
          } else playTomeSfx(this, "parchment");
          ui.notifications.info(`${actor.name} свободно читает текст.`);
          await this.render();
          return;
        }
      }

      const nonce = foundry.utils.randomID();
      const skillKey = SKILLS[pCfg.gate.skill] ? pCfg.gate.skill : "education";
      const res = await actor.rollSkill(skillKey, {
        dc: pCfg.gate.dc,
        subtitle: `Фолиант: ${this.document.name} · ${page.name}`,
        flags: { tomeDecode: { journalId: this.document.id, pageId: pid, nonce } }
      });
      if (!res) { target.disabled = false; return; }
      if (!res.success) {
        target.disabled = false;
        ui.notifications.info("Пока разобрать надпись не удалось.");
        return;
      }
      const ack = await tomeOp({ op: "unlockPage", journalId: this.document.id, pageId: pid, actorUuid: actor.uuid, nonce });
      if (ack?.ok) {
        cacheDecodedPage(this.document.id, pid, { html: ack.html ?? "", attachments: ack.attachments ?? [] });
        if (getTomeConfig(this.document).format === "tablet") {
          this.tomeState.runeGlow = true;
          playTomeSfx(this, "craft-rune");
        } else playTomeSfx(this, "parchment");
        ui.notifications.info("Текст расшифрован!");
        await this.render();
      } else {
        target.disabled = false;
        ui.notifications.warn(ack?.error || "Не удалось подтвердить расшифровку.");
      }
    } catch (err) {
      target.disabled = false;
      console.error("vedmak | tome decode", err);
    }
  }

  static async #onShareTranslation(_event, target) {
    const pid = target.dataset.pageId;
    if (!pid) return;
    const actor = resolvePlayerActor(game.user);
    const res = await tomeOp({ op: "shareTranslation", journalId: this.document.id, pageId: pid, actorUuid: actor?.uuid ?? "" });
    if (!res?.ok) return ui.notifications.warn(res?.error || "Не удалось поделиться переводом.");
    ui.notifications.info("Перевод страницы открыт для всего отряда.");
    await this.render();
  }

  static async #onGmToggleGateUnlock(_event, target) {
    if (!game.user?.isGM) return;
    const pid = target.dataset.pageId || this.tomeState.activePageId;
    const page = this.document.pages?.get(pid);
    if (!page) return;
    const pCfg = getPageConfig(page);
    const openForAll = !pCfg.gate.unlockedForAll;
    await tomeOp({ op: "gmToggleGateUnlock", journalId: this.document.id, pageId: pid, openForAll });
    clearCachedDecodedPage(this.document.id, pid);
    ui.notifications.info(openForAll ? "Страница открыта всем игрокам." : "Замок страницы снова закрыт.");
    await this.render();
  }

  static async #onGmToggleTorn(_event, target) {
    if (!game.user?.isGM) return;
    const pid = target.dataset.pageId || this.tomeState.activePageId;
    if (!pid) return;
    const res = await tomeOp({ op: "gmToggleTorn", journalId: this.document.id, pageId: pid });
    if (res?.ok) {
      ui.notifications.info(res.torn ? "Страница помечена как вырванная." : "Страница вклеена обратно.");
      await this.render();
    }
  }

  static async #onGmGiveTornScrap(_event, target) {
    if (!game.user?.isGM) return;
    const pid = target.dataset.pageId || this.tomeState.activePageId;
    const page = this.document.pages?.get(pid);
    if (!page) return;
    await giveTornPageAsItem(this.document, page);
  }

  /* ------------------------------------------------------------------------ */
  /*  Заметки на полях и дневник игроков (allowPlayerWrite)                   */
  /* ------------------------------------------------------------------------ */

  static async #onAddMarginNote(_event, target) {
    const pid = target.dataset.pageId;
    if (!pid) return;
    const text = await DialogV2.prompt({
      window: { title: "Пометка на полях", icon: "fa-solid fa-feather-pointed" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<p class="hint">Короткая заметка на полях этой страницы (видна отряду, до 240 символов):</p>
        <textarea name="note" rows="3" maxlength="240" placeholder="Например: «Спросить про этот герб в Оксенфурте»" autofocus></textarea>`,
      ok: {
        label: "Записать на полях",
        callback: (_e, btn) => String(btn.form.elements.note?.value ?? "").trim()
      },
      rejectClose: false
    });
    if (!text) return;
    const actor = resolvePlayerActor(game.user);
    const res = await tomeOp({ op: "addMarginNote", journalId: this.document.id, pageId: pid, text, actorUuid: actor?.uuid ?? "" });
    if (!res?.ok) return ui.notifications.warn(res?.error || "Не удалось добавить заметку.");
    playTomeSfx(this, "tome-quill");
    await this.render();
  }

  static async #onDeleteMarginNote(_event, target) {
    const pid = target.dataset.pageId;
    const noteId = target.dataset.noteId;
    if (!pid || !noteId) return;
    const res = await tomeOp({ op: "deleteMarginNote", journalId: this.document.id, pageId: pid, noteId });
    if (!res?.ok) return ui.notifications.warn(res?.error || "Не удалось удалить заметку.");
    await this.render();
  }

  static async #onPlayerAddPage() {
    const picked = await DialogV2.wait({
      window: { title: "Новая запись в дневнике", icon: "fa-solid fa-feather-pointed" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 480 },
      content: `
        <div class="vd-dlg-form">
          <div class="form-group"><label>Заголовок записи / дата</label><input type="text" name="title" placeholder="День 14, тракт на Вызиму" autofocus></div>
          <div class="form-group"><label>Текст записи</label><textarea name="body" rows="6" placeholder="Запишите события, зацепки или наблюдения…"></textarea></div>
        </div>`,
      buttons: [
        {
          action: "save",
          label: "Вписать в дневник",
          default: true,
          callback: (_e, btn) => {
            const fd = new FormData(btn.form);
            return {
              title: String(fd.get("title") ?? "").trim(),
              body: String(fd.get("body") ?? "").trim()
            };
          }
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const html = picked.body.split(/\n{2,}/).filter(Boolean).map(p => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("") || "<p></p>";
    const res = await tomeOp({ op: "playerAddPage", journalId: this.document.id, title: picked.title, html });
    if (!res?.ok) return ui.notifications.warn(res?.error || "Не удалось добавить запись.");
    playTomeSfx(this, "tome-quill");
    if (res.pageId) {
      const cfg = getTomeConfig(this.document);
      const pages = orderedPages(this.document);
      const idx = pages.findIndex(p => p.id === res.pageId);
      const offset = cfg.frontispiece?.enabled ? 1 : 0;
      this.tomeState.activePageId = res.pageId;
      if (idx >= 0) this.tomeState.spreadIdx = Math.floor((idx + offset) / 2);
    }
    await this.render();
  }

  static async #onPlayerEditPage(_event, target) {
    const pid = target.dataset.pageId || this.tomeState.activePageId;
    const page = this.document.pages?.get(pid);
    if (!page) return;
    const plain = String(page.text?.content ?? "")
      .replace(/<\/p>\s*<p[^>]*>/gi, "\n\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .trim();
    const picked = await DialogV2.wait({
      window: { title: `Править запись: ${page.name}`, icon: "fa-solid fa-pen" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 480 },
      content: `
        <div class="vd-dlg-form">
          <div class="form-group"><label>Заголовок</label><input type="text" name="title" value="${esc(page.name)}"></div>
          <div class="form-group"><label>Текст</label><textarea name="body" rows="7">${esc(plain)}</textarea></div>
        </div>`,
      buttons: [
        {
          action: "save",
          label: "Сохранить запись",
          default: true,
          callback: (_e, btn) => {
            const fd = new FormData(btn.form);
            return {
              title: String(fd.get("title") ?? "").trim(),
              body: String(fd.get("body") ?? "").trim()
            };
          }
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const html = picked.body.split(/\n{2,}/).filter(Boolean).map(p => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("") || "<p></p>";
    const res = await tomeOp({ op: "playerWritePage", journalId: this.document.id, pageId: pid, title: picked.title, html });
    if (!res?.ok) return ui.notifications.warn(res?.error || "Не удалось сохранить запись.");
    playTomeSfx(this, "tome-quill");
    await this.render();
  }

  /* ------------------------------------------------------------------------ */
  /*  Вложения страницы (рецепты, заклинания, предметы, Бестиарий, улики)     */
  /* ------------------------------------------------------------------------ */

  static async #onClaimAttachment(_event, target) {
    const pid = target.dataset.pageId;
    const attId = target.dataset.attId;
    const kind = target.dataset.attKind;
    if (!pid || !attId) return;

    let mysteryId = "";
    if (kind === "clue" && !target.dataset.hasLink) {
      const openM = mysteries().filter(m => !m.solved && (game.user?.isGM || m.visible));
      if (openM.length > 1) {
        const opts = openM.map(m => `<option value="${esc(m.id)}">${esc(m.goal)}</option>`).join("");
        mysteryId = await DialogV2.prompt({
          window: { title: "К какому расследованию прикрепить улику?", icon: "fa-solid fa-magnifying-glass" },
          classes: ["vedmak", "vedmak-dialog"],
          content: `<div class="form-group"><label>Активная тайна</label><select name="mid">${opts}</select></div>`,
          ok: { label: "Прикрепить", callback: (_e, btn) => String(btn.form.elements.mid?.value ?? "") },
          rejectClose: false
        }) || "";
        if (!mysteryId) return;
      } else if (openM.length === 1) {
        mysteryId = openM[0].id;
      }
    }

    const actor = resolvePlayerActor(game.user);
    target.disabled = true;
    const res = await tomeOp({
      op: "claimAttachment",
      journalId: this.document.id,
      pageId: pid,
      attachmentId: attId,
      actorUuid: actor?.uuid ?? "",
      mysteryId
    });
    if (!res?.ok) {
      target.disabled = false;
      return ui.notifications.warn(res?.error || "Не удалось применить вложение.");
    }
    playTomeSfx(this, "parchment");
    if (res.alreadyOwned) ui.notifications.info(`«${res.name}» уже есть у персонажа.`);
    else ui.notifications.info(`Готово: «${res.name}».`);
    // Обновить кэш расшифрованных вложений, если страница была из vault
    const cached = getCachedDecodedPage(this.document.id, pid);
    if (cached && !game.user?.isGM) {
      const ref = await tomeOp({ op: "readVault", journalId: this.document.id, pageId: pid, actorUuid: actor?.uuid ?? "" });
      if (ref?.ok) cacheDecodedPage(this.document.id, pid, { html: ref.html ?? "", attachments: ref.attachments ?? [] });
    }
    await this.render();
  }

  static async #handleAttachmentDrop(uuid, pageId) {
    if (!game.user?.isGM || !uuid || !pageId) return;
    const page = this.document.pages?.get(pageId);
    if (!page) return;
    const doc = await fromUuid(uuid).catch(() => null);
    if (!doc) return;
    let att = null;
    if (doc.documentName === "Actor" && doc.type === "monster") {
      att = {
        id: foundry.utils.randomID(8),
        kind: "bestiary",
        uuid: doc.uuid,
        label: doc.name,
        sub: "Запись Бестиария отряда",
        bestiaryTier: "common",
        singleClaim: false,
        claimedBy: []
      };
    } else if (doc.documentName === "Item") {
      const kind = doc.type === "recipe" ? "recipe" : doc.type === "spell" ? "spell" : "item";
      att = {
        id: foundry.utils.randomID(8),
        kind,
        uuid: doc.uuid,
        label: doc.name,
        sub: kind === "recipe" ? "Чертёж / формула" : kind === "spell" ? "Заклинание / ритуал" : "Вложенный предмет",
        bestiaryTier: "common",
        singleClaim: kind === "item",
        claimedBy: []
      };
    } else {
      return ui.notifications.warn("На страницу можно перетащить Предмет (рецепт, заклинание, вещь) или Чудовище.");
    }
    await TomeSheetImpl.#mutatePageAttachments.call(this, page, list => {
      if (list.length >= 6) {
        ui.notifications.warn("Максимум 6 вложений на страницу.");
        return false;
      }
      list.push(att);
      return true;
    });
    ui.notifications.info(`Вложение «${att.label}» добавлено на страницу.`);
  }

  static async #mutatePageAttachments(page, mutator) {
    const pCfg = getPageConfig(page);
    const vKey = pCfg.gate.vaultKey || vaultKeyFor(this.document.id, page.id);
    if (pCfg.gate.enabled) {
      const vEntry = readVaultEntry(vKey) ?? { html: pCfg.sharedDecodedHtml || "", attachments: foundry.utils.deepClone(pCfg.attachments) };
      const list = Array.isArray(vEntry.attachments) ? foundry.utils.deepClone(vEntry.attachments) : foundry.utils.deepClone(pCfg.attachments);
      if (mutator(list) === false) return;
      await writeVaultEntry(vKey, { html: vEntry.html ?? "", attachments: list });
      if (pCfg.gate.unlockedForAll) {
        await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, { ...pCfg, attachments: list });
      }
    } else {
      const list = foundry.utils.deepClone(pCfg.attachments);
      if (mutator(list) === false) return;
      await page.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, { ...pCfg, attachments: list });
    }
    await this.render();
  }

  static async #onGmAddClueAttachment(_event, target) {
    if (!game.user?.isGM) return;
    const pid = target.dataset.pageId || this.tomeState.activePageId;
    const page = this.document.pages?.get(pid);
    if (!page) return;
    const mList = mysteries();
    const existingOpts = [
      `<option value="">— Создать новую заготовку улики (в любую активную тайну) —</option>`,
      ...mList.flatMap(m => (m.clues ?? []).map(c =>
        `<option value="${esc(m.id)}::${esc(c.id)}">${esc(m.goal)} → ${esc(c.name)}</option>`
      ))
    ].join("");
    const typeOpts = Object.entries(CLUE_TYPES ?? { scene: { label: "Осмотр" } })
      .map(([k, v]) => `<option value="${esc(k)}">${esc(v.label ?? k)}</option>`).join("");

    const res = await DialogV2.wait({
      window: { title: "Добавить улику Расследования на страницу", icon: "fa-solid fa-magnifying-glass" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 480 },
      content: `
        <div class="vd-dlg-form">
          <div class="form-group">
            <label>Привязать существующую улику</label>
            <select name="existing">${existingOpts}</select>
          </div>
          <hr>
          <p class="hint">Или задайте встроенную заготовку (добавится в активную тайну при клике):</p>
          <div class="form-group"><label>Название улики</label><input type="text" name="name" placeholder="Упоминание тайного культа"></div>
          <div class="form-group"><label>Тип / СЛ</label><div style="display:flex;gap:6px"><select name="type">${typeOpts}</select><input type="number" name="dc" value="14" min="5" max="30" style="width:76px"></div></div>
          <div class="form-group"><label>Описание</label><textarea name="desc" rows="2" placeholder="Что даёт эта зацепка…"></textarea></div>
        </div>`,
      buttons: [
        {
          action: "add",
          label: "Добавить на страницу",
          default: true,
          callback: (_e, btn) => {
            const fd = new FormData(btn.form);
            return {
              existing: String(fd.get("existing") ?? ""),
              name: String(fd.get("name") ?? "").trim(),
              type: String(fd.get("type") ?? "scene"),
              dc: Math.max(5, Math.min(30, Number(fd.get("dc")) || 14)),
              desc: String(fd.get("desc") ?? "").trim()
            };
          }
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!res || res === "cancel") return;

    let att;
    if (res.existing) {
      const [mysteryId, clueId] = res.existing.split("::");
      const m = mList.find(x => x.id === mysteryId);
      const c = m?.clues?.find(x => x.id === clueId);
      if (!m || !c) return;
      att = {
        id: foundry.utils.randomID(8),
        kind: "clue",
        uuid: "",
        mysteryId,
        clueId,
        inlineClue: null,
        label: c.name,
        sub: `Тайна: ${m.goal}`,
        bestiaryTier: "common",
        singleClaim: false,
        claimedBy: []
      };
    } else {
      const name = res.name || "Зацепка из книги";
      att = {
        id: foundry.utils.randomID(8),
        kind: "clue",
        uuid: "",
        mysteryId: "",
        clueId: "",
        inlineClue: { name, type: res.type, dc: res.dc, description: res.desc, reveal: res.desc },
        label: name,
        sub: `Улика · СЛ ${res.dc}`,
        bestiaryTier: "common",
        singleClaim: false,
        claimedBy: []
      };
    }

    await TomeSheetImpl.#mutatePageAttachments.call(this, page, list => {
      if (list.length >= 6) { ui.notifications.warn("Максимум 6 вложений на страницу."); return false; }
      list.push(att);
      return true;
    });
  }

  static async #onGmResetAttachment(_event, target) {
    if (!game.user?.isGM) return;
    await tomeOp({ op: "gmResetAttachment", journalId: this.document.id, pageId: target.dataset.pageId, attachmentId: target.dataset.attId });
    ui.notifications.info("Состояние выдачи вложения сброшено.");
    await this.render();
  }

  static async #onGmToggleSingleClaim(_event, target) {
    if (!game.user?.isGM) return;
    const res = await tomeOp({ op: "gmToggleSingleClaim", journalId: this.document.id, pageId: target.dataset.pageId, attachmentId: target.dataset.attId });
    if (res?.ok) {
      ui.notifications.info(res.singleClaim ? "Вложение: однократный забор на партию." : "Вложение: по разу на каждого героя.");
      await this.render();
    }
  }

  static async #onGmToggleBestiaryTier(_event, target) {
    if (!game.user?.isGM) return;
    const page = this.document.pages?.get(target.dataset.pageId);
    if (!page) return;
    await TomeSheetImpl.#mutatePageAttachments.call(this, page, list => {
      const a = list.find(x => x.id === target.dataset.attId);
      if (a) a.bestiaryTier = a.bestiaryTier === "witcher" ? "common" : "witcher";
    });
  }

  static async #onGmRemoveAttachment(_event, target) {
    if (!game.user?.isGM) return;
    const page = this.document.pages?.get(target.dataset.pageId);
    if (!page) return;
    await TomeSheetImpl.#mutatePageAttachments.call(this, page, list => {
      const i = list.findIndex(x => x.id === target.dataset.attId);
      if (i >= 0) list.splice(i, 1);
    });
  }

  /* ------------------------------------------------------------------------ */
  /*  Конструктор ГМ (оформление + страницы + замки)                          */
  /* ------------------------------------------------------------------------ */

  static async #onToggleEditMode() {
    if (!game.user?.isGM) return;
    this.tomeState.editMode = !this.tomeState.editMode;
    await this.render();
  }

  static async #onSwitchEditTab(_event, target) {
    if (!game.user?.isGM) return;
    const tab = target.dataset.tab === "pages" ? "pages" : "style";
    this.tomeState.editTab = tab;
    if (tab === "pages") this.tomeState.closed = false;
    await this.render();
  }

  static async #onApplyPreset() {
    if (!game.user?.isGM) return;
    const sel = this.element?.querySelector('select[name="tomePreset"]');
    const presetKey = sel?.value;
    const allP = allTomePresets();
    if (!presetKey || !allP[presetKey]) return;
    const cur = getTomeConfig(this.document);
    const next = {
      ...defaultTomeConfig(presetKey, readCustomTomePresets()),
      coverTitle: cur.coverTitle,
      coverImg: cur.coverImg || allP[presetKey].coverImg || "",
      allowPlayerNotes: cur.allowPlayerNotes,
      allowPlayerWrite: cur.allowPlayerWrite,
      linkedItemUuid: cur.linkedItemUuid,
      bookmarkPageId: cur.bookmarkPageId,
      frontispiece: cur.frontispiece,
      coverLock: cur.coverLock
    };
    await this.document.setFlag(SYSTEM_ID, TOME_FLAG, next);
    if (next.format === "tablet") this.tomeState.closed = false;
    await this.render();
  }

  static async #onSaveCustomPreset() {
    if (!game.user?.isGM) return;
    const label = await DialogV2.prompt({
      window: { title: "Сохранить свой шаблон стиля", icon: "fa-solid fa-star" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<p class="hint">Сохранит текущие материал, бумагу, шрифт, чернила, свет, герб и износ в список пресетов мира.</p>
        <div class="form-group"><label>Название шаблона</label><input type="text" name="label" placeholder="Например: Письма Дийкстры" autofocus></div>`,
      ok: { label: "Сохранить шаблон", callback: (_e, btn) => String(btn.form.elements.label?.value ?? "").trim() },
      rejectClose: false
    });
    if (!label) return;
    const cur = getTomeConfig(this.document);
    const saved = await saveCustomTomePreset(label, cur);
    if (saved?.key) {
      await this.document.setFlag(SYSTEM_ID, TOME_FLAG, { ...cur, preset: saved.key });
      ui.notifications.info(`Шаблон «${label}» сохранён.`);
      await this.render();
    }
  }

  static async #onDeleteCustomPreset() {
    if (!game.user?.isGM) return;
    const sel = this.element?.querySelector('select[name="tomePreset"]');
    const presetKey = sel?.value;
    if (!presetKey || !presetKey.startsWith("custom_")) return;
    const ok = await deleteCustomTomePreset(presetKey);
    if (ok) {
      ui.notifications.info("Пользовательский шаблон удалён.");
      await this.render();
    }
  }

  static async #onExportJson() {
    if (!game.user?.isGM) return;
    const json = exportTomeToJson(this.document);
    if (!json) return;
    try { await navigator.clipboard?.writeText?.(json); } catch {}
    await DialogV2.wait({
      window: { title: `Экспорт JSON: ${this.document.name}`, icon: "fa-solid fa-file-export" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 540 },
      content: `<p class="hint">JSON скопирован в буфер обмена (включая оформление, страницы и секреты Vault). Его можно сохранить в файл или перенести в другой мир:</p>
        <textarea rows="10" readonly style="font-family:monospace;font-size:11px">${esc(json)}</textarea>`,
      buttons: [{ action: "close", label: "Готово", default: true }],
      rejectClose: false
    });
  }

  static async #onImportJson() {
    if (!game.user?.isGM) return;
    const raw = await DialogV2.prompt({
      window: { title: "Импорт фолианта из JSON", icon: "fa-solid fa-file-import" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 540 },
      content: `<p class="hint">Вставьте JSON, полученный кнопкой «Экспорт JSON»:</p>
        <textarea name="json" rows="10" style="font-family:monospace;font-size:11px" placeholder="{ &quot;vedmakTomeExport&quot;: 2, ... }" autofocus></textarea>`,
      ok: { label: "Импортировать", callback: (_e, btn) => String(btn.form.elements.json?.value ?? "").trim() },
      rejectClose: false
    });
    if (!raw) return;
    const created = await importTomeFromJson(raw, { folderName: this.document.folder?.name || "", open: true });
    if (created) ui.notifications.info(`Импортирован фолиант «${created.name}».`);
  }

  static #onInsertSnippet(_event, target) {
    const kind = target.dataset.snippet;
    const ta = this.element?.querySelector('[data-tome-page-form] textarea[name="publicText"]');
    if (!ta || !kind) return;
    const SNIPPETS = {
      epigraph: `<blockquote class="vd-q-epigraph">«Зло — это зло, Стрегобор. Меньшее, большее, среднее — всё едино.»</blockquote>\n`,
      sign: `<p class="vd-q-sign">— Написано в Каэр Морхене, 1268 г.</p>\n`,
      strike: `<p><s>Перечёркнутая строка…</s></p>\n`,
      rubric: `<p class="vd-q-rubric">Важная пометка киноварью</p>\n`,
      check: `<p>[[/check education 14 Проверка эрудиции]]</p>\n`,
      secret: `<section class="secret"><p>Скрытая заметка только для ведущего…</p></section>\n`,
      hr: `<hr class="vd-q-rule">\n`
    };
    const snippet = SNIPPETS[kind];
    if (!snippet) return;
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? ta.value.length;
    ta.value = ta.value.slice(0, start) + snippet + ta.value.slice(end);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = start + snippet.length;
  }

  static async #appendBestiaryPageForActor(monster) {
    const pageData = buildBestiaryPageDataFromActor(monster);
    if (!pageData) return null;
    const pages = orderedPages(this.document);
    pageData.sort = pages.reduce((m, p) => Math.max(m, Number(p.sort) || 0), 0) + 100000;
    const [created] = await this.document.createEmbeddedDocuments("JournalEntryPage", [pageData]);
    if (created) {
      const cfg = getTomeConfig(this.document);
      const nextPages = orderedPages(this.document);
      const idx = nextPages.findIndex(p => p.id === created.id);
      const offset = cfg.frontispiece?.enabled ? 1 : 0;
      this.tomeState.activePageId = created.id;
      this.tomeState.spreadIdx = Math.floor(Math.max(0, idx + offset) / 2);
      this.tomeState.closed = false;
      ui.notifications.info(`Страница бестиария «${monster.name}» добавлена в фолиант.`);
      await this.render();
    }
    return created;
  }

  static async #onAddBestiaryPage() {
    if (!game.user?.isGM) return;
    const monsters = game.actors.filter(a => a.type === "monster").sort((a, b) => compareRu(a.name, b.name));
    if (!monsters.length) return ui.notifications.warn("В мире пока нет актёров-чудовищ. Перетащите монстра из компендиума прямо на книгу.");
    const opts = monsters.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("");
    const pickedId = await DialogV2.prompt({
      window: { title: "Собрать страницу Бестиария из актёра", icon: "fa-solid fa-book-skull" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<p class="hint">Создаст оформленную страницу с гравюрой чудовища, уязвимостями и кнопкой «В Бестиарий отряда».</p>
        <div class="form-group"><label>Чудовище</label><select name="mid">${opts}</select></div>`,
      ok: { label: "Добавить страницу", callback: (_e, btn) => String(btn.form.elements.mid?.value ?? "") },
      rejectClose: false
    });
    const m = pickedId ? game.actors.get(pickedId) : null;
    if (m) await TomeSheetImpl.#appendBestiaryPageForActor.call(this, m);
  }

  static async #onPickCoverImg() {
    if (!game.user?.isGM) return;
    const input = this.element?.querySelector('input[name="coverImg"]');
    const FP = foundry.applications.apps.FilePicker.implementation;
    new FP({
      type: "image",
      current: input?.value || "",
      callback: path => {
        if (input) input.value = path;
        TomeSheetImpl.#onSaveStyle.call(this);
      }
    }).render(true);
  }

  static async #onClearCoverImg() {
    if (!game.user?.isGM) return;
    const input = this.element?.querySelector('input[name="coverImg"]');
    if (input) input.value = "";
    await TomeSheetImpl.#onSaveStyle.call(this);
  }

  static async #onPickPageImg() {
    if (!game.user?.isGM) return;
    const input = this.element?.querySelector('[data-tome-page-form] input[name="pageImg"]');
    const FP = foundry.applications.apps.FilePicker.implementation;
    new FP({
      type: "image",
      current: input?.value || "",
      callback: path => {
        if (input) input.value = path;
        TomeSheetImpl.#onSavePageSettings.call(this);
      }
    }).render(true);
  }

  static async #onClearPageImg() {
    if (!game.user?.isGM) return;
    const input = this.element?.querySelector('[data-tome-page-form] input[name="pageImg"]');
    if (input) input.value = "";
    await TomeSheetImpl.#onSavePageSettings.call(this);
  }

  static #onViewPageImg(_event, target) {
    const src = safeImgUrl(target.dataset.imgSrc || target.querySelector("img")?.getAttribute("src") || "");
    if (!src) return;
    const title = target.dataset.imgCaption || this.document.name || "Иллюстрация";
    new foundry.applications.apps.ImagePopout({ src, window: { title } }).render({ force: true });
  }

  static async #onSaveStyle(_event, _target, { silent = false } = {}) {
    if (!game.user?.isGM) return;
    const panel = this.element?.querySelector("[data-tome-style-form]");
    if (!panel) return;
    const cur = getTomeConfig(this.document);
    const getVal = n => panel.querySelector(`[name="${n}"]`)?.value;
    const getChk = n => Boolean(panel.querySelector(`[name="${n}"]`)?.checked);
    const wear = {};
    for (const k of Object.keys(TOME_WEAR_LAYERS)) wear[k] = getChk(`wear_${k}`);
    const lockEnabled = getChk("coverLockEnabled");
    const coverPassEl = panel.querySelector('[name="coverLockPassphrase"]');
    if (coverPassEl) {
      const passVal = String(coverPassEl.value ?? "").trim();
      if (lockEnabled && passVal) {
        await saveTomeCoverPassword(this.document.id, passVal);
        coverPassEl.value = "";
      } else if (!lockEnabled) {
        await deleteVaultEntry(coverLockVaultKey(this.document.id));
      }
    }
    const next = normalizeTomeConfig({
      ...cur,
      format: getVal("format"),
      variant: getVal("variant"),
      material: getVal("material"),
      paper: getVal("paper"),
      fontStyle: getVal("fontStyle"),
      inkColor: getVal("inkColor"),
      textSize: getVal("textSize"),
      textAlign: getVal("textAlign"),
      lighting: getVal("lighting"),
      clasp: getVal("clasp"),
      sealCrest: getVal("sealCrest"),
      sealColor: getVal("sealColor"),
      bookmarkColor: getVal("bookmarkColor"),
      coverTitle: getVal("coverTitle"),
      subtitle: getVal("subtitle"),
      coverImg: getVal("coverImg"),
      coverImgStyle: getVal("coverImgStyle"),
      startClosed: getChk("startClosed"),
      allowPlayerNotes: getChk("allowPlayerNotes"),
      allowPlayerWrite: getChk("allowPlayerWrite"),
      frontispiece: {
        enabled: getChk("fpEnabled"),
        owner: String(getVal("fpOwner") ?? ""),
        year: String(getVal("fpYear") ?? ""),
        quote: String(getVal("fpQuote") ?? "")
      },
      coverLock: {
        ...cur.coverLock,
        enabled: lockEnabled,
        mode: getVal("coverLockMode") || cur.coverLock.mode,
        skill: getVal("coverLockSkill") || cur.coverLock.skill,
        dc: Number(getVal("coverLockDc")) || cur.coverLock.dc,
        hint: String(getVal("coverLockHint") ?? ""),
        unlockedForAll: lockEnabled ? cur.coverLock.unlockedForAll : false,
        unlockedBy: lockEnabled ? cur.coverLock.unlockedBy : []
      },
      wear
    });
    await this.document.setFlag(SYSTEM_ID, TOME_FLAG, next);
    if (next.coverLock.enabled && !next.coverLock.unlockedForAll && (!cur.coverLock.enabled || cur.coverLock.unlockedForAll)) {
      broadcastTomeCacheInvalidate(this.document.id, null);
    }
    if (next.format === "tablet") this.tomeState.closed = false;
    if (!silent) ui.notifications.info("Оформление сохранено.");
    await this.render();
  }

  static async #onSelectEditPage(_event, target) {
    const pid = target.dataset.pageId;
    if (!pid) return;
    const cfg = getTomeConfig(this.document);
    const pages = orderedPages(this.document);
    const idx = pages.findIndex(p => p.id === pid);
    if (idx < 0) return;
    const offset = cfg.frontispiece?.enabled ? 1 : 0;
    this.tomeState.activePageId = pid;
    this.tomeState.spreadIdx = Math.floor((idx + offset) / 2);
    this.tomeState.closed = false;
    await this.render();
  }

  static async #onAddPage(_event, target) {
    if (!game.user?.isGM) return;
    const type = target.dataset.pageType === "image" ? "image" : "text";
    const pages = orderedPages(this.document);
    const maxSort = pages.reduce((m, p) => Math.max(m, Number(p.sort) || 0), 0);
    const num = pages.length + 1;
    const payload = type === "image"
      ? { name: `Иллюстрация ${num}`, type: "image", src: "icons/sundries/books/book-open-brown.webp", sort: maxSort + 100000 }
      : { name: `Страница ${num}`, type: "text", text: { content: "<p></p>", format: 1 }, sort: maxSort + 100000 };
    payload.flags = { [SYSTEM_ID]: { [TOME_PAGE_FLAG]: defaultPageConfig() } };
    const [created] = await this.document.createEmbeddedDocuments("JournalEntryPage", [payload]);
    if (created) {
      const cfg = getTomeConfig(this.document);
      const offset = cfg.frontispiece?.enabled ? 1 : 0;
      this.tomeState.activePageId = created.id;
      const nextPages = orderedPages(this.document);
      this.tomeState.spreadIdx = Math.floor(Math.max(0, nextPages.findIndex(p => p.id === created.id) + offset) / 2);
      this.tomeState.closed = false;
      await this.render();
    }
  }

  static async #onEditPageSheet(_event, target) {
    if (!game.user?.isGM) return;
    const pid = target.dataset.pageId || this.tomeState.activePageId;
    const page = this.document.pages?.get(pid);
    if (page) page.sheet.render({ force: true });
  }

  static async #onMovePageUp(_event, target) {
    if (!game.user?.isGM) return;
    await TomeSheetImpl.#swapPageOrder.call(this, target.dataset.pageId, -1);
  }

  static async #onMovePageDown(_event, target) {
    if (!game.user?.isGM) return;
    await TomeSheetImpl.#swapPageOrder.call(this, target.dataset.pageId, 1);
  }

  static async #swapPageOrder(pid, delta) {
    const pages = orderedPages(this.document);
    const idx = pages.findIndex(p => p.id === pid);
    const other = idx + delta;
    if (idx < 0 || other < 0 || other >= pages.length) return;
    const reordered = [...pages];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(other, 0, moved);
    const updates = reordered.map((p, i) => ({ _id: p.id, sort: (i + 1) * 100000 }));
    await this.document.updateEmbeddedDocuments("JournalEntryPage", updates);
    const cfg = getTomeConfig(this.document);
    const offset = cfg.frontispiece?.enabled ? 1 : 0;
    this.tomeState.activePageId = pid;
    this.tomeState.spreadIdx = Math.floor((other + offset) / 2);
    await this.render();
  }

  static async #onDeletePage(_event, target) {
    if (!game.user?.isGM) return;
    const pid = target.dataset.pageId;
    const page = this.document.pages?.get(pid);
    if (!page) return;
    const ok = await DialogV2.confirm({
      window: { title: "Удалить страницу?" },
      classes: ["vedmak", "vedmak-dialog"],
      content: `<p>Удалить страницу «${esc(page.name)}» из фолианта?</p>`
    });
    if (!ok) return;
    await deleteVaultEntry(vaultKeyFor(this.document.id, pid));
    await page.delete();
    clearCachedDecodedPage(this.document.id, pid);
    await this.render();
  }

  static async #onSavePageSettings() {
    if (!game.user?.isGM) return;
    const panel = this.element?.querySelector("[data-tome-page-form]");
    if (!panel) return;
    const pid = panel.dataset.pageId || this.tomeState.activePageId;
    const page = this.document.pages?.get(pid);
    if (!page) return;
    const cur = getPageConfig(page);
    const getVal = n => panel.querySelector(`[name="${n}"]`)?.value;
    const getChk = n => Boolean(panel.querySelector(`[name="${n}"]`)?.checked);

    const newTitle = String(getVal("pageTitle") ?? page.name).trim() || page.name;
    const gateEnabled = getChk("gateEnabled");
    const gateKind = getVal("gateKind") || "language";
    const gateSkill = getVal("gateSkill") || "langElder";
    const gateDc = Math.max(5, Math.min(35, Number(getVal("gateDc")) || 16));
    const gateAuto = Math.max(0, Math.min(15, Number(getVal("gateAuto")) || 0));
    const publicHint = String(getVal("gateHint") ?? "").trim();
    const secretHtml = String(getVal("secretHtml") ?? "");
    const vKey = cur.gate.vaultKey || vaultKeyFor(this.document.id, page.id);

    let nextAttachments = foundry.utils.deepClone(cur.attachments);
    if (gateEnabled) {
      // Переносим вложения и секретный перевод в loreVault, чтобы не лежали в открытых флагах страницы
      const prevVault = readVaultEntry(vKey);
      const vaultAtts = Array.isArray(prevVault?.attachments) && prevVault.attachments.length
        ? prevVault.attachments
        : nextAttachments;
      await writeVaultEntry(vKey, { html: secretHtml, attachments: vaultAtts });
      if (!cur.gate.unlockedForAll) nextAttachments = [];
    } else if (cur.gate.enabled) {
      // Замок снят: вернуть вложения из Vault на страницу и почистить Vault
      const prevVault = readVaultEntry(vKey);
      if (Array.isArray(prevVault?.attachments) && prevVault.attachments.length && !nextAttachments.length) {
        nextAttachments = prevVault.attachments;
      }
      await deleteVaultEntry(vKey);
    }

    const nextCfg = normalizePageConfig({
      ...cur,
      torn: getChk("pageTorn"),
      dropCap: getChk("pageDropCap"),
      marginNote: String(getVal("marginNote") ?? "").trim(),
      fontStyle: String(getVal("pageFontStyle") ?? ""),
      inkColor: String(getVal("pageInkColor") ?? ""),
      textSize: String(getVal("pageTextSize") ?? ""),
      textAlign: String(getVal("pageTextAlign") ?? ""),
      stamp: {
        key: String(getVal("stampKey") ?? "none"),
        text: String(getVal("stampText") ?? "").trim(),
        color: String(getVal("stampColor") ?? "crimson"),
        angle: Number(getVal("stampAngle") ?? -11)
      },
      img: String(getVal("pageImg") ?? "").trim(),
      imgPos: getVal("pageImgPos") || "top",
      imgStyle: getVal("pageImgStyle") || "framed",
      imgCaption: String(getVal("pageImgCaption") ?? "").trim(),
      gate: {
        ...cur.gate,
        enabled: gateEnabled,
        kind: gateKind,
        skill: gateSkill,
        dc: gateDc,
        autoSkillMin: gateAuto,
        vaultKey: gateEnabled ? vKey : "",
        publicHint,
        lensHint: String(getVal("gateLensHint") ?? "").trim(),
        revealLens: getChk("gateRevealLens"),
        unlockedForAll: gateEnabled ? cur.gate.unlockedForAll : false,
        unlockedBy: gateEnabled ? cur.gate.unlockedBy : []
      },
      sharedDecodedHtml: gateEnabled && cur.gate.unlockedForAll ? cleanHtml(secretHtml) : "",
      attachments: nextAttachments
    });

    const patch = {
      name: newTitle,
      [`flags.${SYSTEM_ID}.${TOME_PAGE_FLAG}`]: nextCfg
    };
    const pubTextEl = panel.querySelector('[name="publicText"]');
    if (pubTextEl && page.type === "text") {
      patch["text.content"] = String(pubTextEl.value ?? "");
    }
    await page.update(patch);
    clearCachedDecodedPage(this.document.id, pid);
    if ((gateEnabled && !cur.gate.unlockedForAll) || nextCfg.torn) {
      broadcastTomeCacheInvalidate(this.document.id, pid);
    }
    ui.notifications.info(`Страница «${newTitle}» сохранена.`);
    await this.render();
  }

  static async #onShowToPlayers() {
    if (!game.user?.isGM) return;
    await showTomeToPlayers(this.document, { pageId: this.tomeState.activePageId });
  }

  static async #onGiveAsItem() {
    if (!game.user?.isGM) return;
    await giveTomeAsItem(this.document);
  }

  static async #onOpenStandardSheet() {
    if (!game.user?.isGM) return;
    const StandardCls = foundry.applications.sheets.journal.JournalEntrySheet;
    if (StandardCls) new StandardCls({ document: this.document }).render({ force: true });
  }
}
