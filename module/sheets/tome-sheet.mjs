// Тонкая ленивая обёртка листа ведьмачьих фолиантов, свитков, табличек и дневников (PLAN 4.367).
// Регистрируется как альтернативный лист JournalEntry (makeDefault: false) — 0 КБ в стартовом бандле.

import { ensureRareCss } from "../apps/lazy-ui.mjs";

const { HandlebarsApplicationMixin, DocumentSheetV2 } = foundry.applications.api;

let implCls = null;
let implPromise = null;
function loadImpl() {
  if (implCls) return Promise.resolve(implCls);
  return (implPromise ??= import("./tome-sheet-impl.mjs").then(m => {
    implCls = m.TomeSheetImpl;
    for (const [k, desc] of Object.entries(Object.getOwnPropertyDescriptors(implCls.prototype))) {
      if (k !== "constructor" && !(k in TomeJournalSheet.prototype)) {
        Object.defineProperty(TomeJournalSheet.prototype, k, desc);
      }
    }
    return implCls;
  }));
}

const act = name => async function (event, target) {
  const Cls = implCls ?? await loadImpl();
  return Cls.DEFAULT_OPTIONS.actions[name].call(this, event, target);
};

export class TomeJournalSheet extends HandlebarsApplicationMixin(DocumentSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["vedmak", "sheet", "journal-sheet", "tome-sheet"],
    viewPermission: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER,
    position: { width: 1020, height: 760 },
    window: { resizable: true, icon: "fa-solid fa-book-open" },
    form: { submitOnChange: false, closeOnSubmit: false },
    actions: {
      openCover: act("openCover"),
      closeCover: act("closeCover"),
      closeSheet: act("closeSheet"),
      nextSpread: act("nextSpread"),
      prevSpread: act("prevSpread"),
      jumpPage: act("jumpPage"),
      toggleToc: act("toggleToc"),
      toggleMute: act("toggleMute"),
      toggleRuneGlow: act("toggleRuneGlow"),
      toggleLens: act("toggleLens"),
      toggleLensBypass: act("toggleLensBypass"),
      togglePlayerPreview: act("togglePlayerPreview"),
      toggleBookmark: act("toggleBookmark"),
      jumpBookmark: act("jumpBookmark"),
      unlockCover: act("unlockCover"),
      gmToggleCoverLock: act("gmToggleCoverLock"),
      breakSeal: act("breakSeal"),
      gmToggleSeal: act("gmToggleSeal"),
      decodePage: act("decodePage"),
      shareTranslation: act("shareTranslation"),
      gmToggleGateUnlock: act("gmToggleGateUnlock"),
      gmToggleTorn: act("gmToggleTorn"),
      gmGiveTornScrap: act("gmGiveTornScrap"),
      addMarginNote: act("addMarginNote"),
      deleteMarginNote: act("deleteMarginNote"),
      playerAddPage: act("playerAddPage"),
      playerEditPage: act("playerEditPage"),
      claimAttachment: act("claimAttachment"),
      gmResetAttachment: act("gmResetAttachment"),
      gmToggleSingleClaim: act("gmToggleSingleClaim"),
      gmRemoveAttachment: act("gmRemoveAttachment"),
      gmToggleBestiaryTier: act("gmToggleBestiaryTier"),
      gmAddClueAttachment: act("gmAddClueAttachment"),
      toggleEditMode: act("toggleEditMode"),
      switchEditTab: act("switchEditTab"),
      applyPreset: act("applyPreset"),
      saveCustomPreset: act("saveCustomPreset"),
      deleteCustomPreset: act("deleteCustomPreset"),
      exportJson: act("exportJson"),
      importJson: act("importJson"),
      insertSnippet: act("insertSnippet"),
      addBestiaryPage: act("addBestiaryPage"),
      pickCoverImg: act("pickCoverImg"),
      clearCoverImg: act("clearCoverImg"),
      pickPageImg: act("pickPageImg"),
      clearPageImg: act("clearPageImg"),
      viewPageImg: act("viewPageImg"),
      saveStyle: act("saveStyle"),
      selectEditPage: act("selectEditPage"),
      addPage: act("addPage"),
      editPageSheet: act("editPageSheet"),
      movePageUp: act("movePageUp"),
      movePageDown: act("movePageDown"),
      deletePage: act("deletePage"),
      savePageSettings: act("savePageSettings"),
      showToPlayers: act("showToPlayers"),
      giveAsItem: act("giveAsItem"),
      openStandardSheet: act("openStandardSheet"),
      zoomIn: act("zoomIn"),
      zoomOut: act("zoomOut"),
      zoomReset: act("zoomReset")
    }
  };

  static PARTS = {
    body: {
      template: "systems/vedmak/templates/journal/tome-sheet.hbs",
      scrollable: [".vd-tome-scroll-canvas", ".vd-tome-drawer-body", ".vd-tome-toc-list"]
    }
  };

  tomeState = {
    closed: null,
    spreadIdx: 0,
    activePageId: null,
    editMode: false,
    editTab: "style",
    tocOpen: false,
    muted: false,
    runeGlow: false,
    lensOn: false,
    lensBypass: false,
    playerPreview: false,
    zoom: 1,
    panX: 0,
    panY: 0
  };

  async render(options = {}, _options = {}) {
    await Promise.all([ensureRareCss(), loadImpl()]);
    const opts = typeof options === "boolean" ? { force: options, ..._options } : (options ?? {});
    if (opts.vedmakEditMode === true && game.user?.isGM) {
      this.tomeState.editMode = true;
      this.tomeState.closed = false;
    }
    if (opts.vedmakStartClosed === true) this.tomeState.closed = true;
    else if (opts.vedmakStartClosed === false) this.tomeState.closed = false;
    if (opts.pageId) {
      this.tomeState.activePageId = String(opts.pageId);
      this.tomeState.closed = false;
    }
    return super.render(opts);
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._prepareContext.call(this, options, context);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const Cls = implCls ?? await loadImpl();
    return Cls.prototype._onRender.call(this, context, options);
  }

  _onClose(options) {
    implCls?.prototype?._onClose?.call(this, options);
    return super._onClose?.(options);
  }
}
