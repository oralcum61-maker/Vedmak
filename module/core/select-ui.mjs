// Выпадающие списки (PLAN 4.303+): облик — шаблон styles/core/select.css; здесь — единое раскрытие своей плашкой
// во всех браузерах:
// - В Chrome/Edge 135+ и Electron Foundry (appearance: base-select): закрепляем естественную ширину «по самому длинному
//   пункту» и ставим класс vd-bs (заранее при отрисовке окон и на pointerover/pointerdown/focusin, чтобы клик никогда не
//   успевал открыть системное окно раньше подмены).
// - В остальных браузерах (Firefox, Safari, Яндекс, старый Chromium): перехватываем раскрытие одиночного <select> и
//   показываем ту же плашку «Гравюры» (.vd-sel-pop, Top Layer через popover="manual") с полной поддержкой клавиатуры,
//   optgroup, поиска по буквам, авто-переворота у края экрана и стандартными событиями input + change.

const DONE = new WeakSet();
const BOUND_DOCS = new WeakSet();

const isSingleSelect = el => el?.tagName === "SELECT" && !el.multiple && !(el.size > 1);

/** Подходит ли список для base-select (одиночный, в системе; в карте vedmak-map base-select уже включён стилями модуля). */
function eligibleBaseSelect(el) {
  if (!isSingleSelect(el) || DONE.has(el)) return false;
  if (!el.isConnected || !el.closest("body.system-vedmak")) return false;
  if (el.closest("#vedmak-continent-curtain")) return false;
  return true;
}

/** Закрепить ширину «по содержимому» и включить base-select (одиночный ленивый вызов на pointerover/focusin). */
export function upgradeSelect(el, { onlyVisible = false } = {}) {
  if (!eligibleBaseSelect(el)) return false;
  const width = el.getBoundingClientRect().width;
  const hiddenOverlay = getComputedStyle(el).opacity === "0";
  if (onlyVisible && width <= 0 && !hiddenOverlay) return false;
  DONE.add(el);
  if (width > 0 && !hiddenOverlay && !el.closest("multi-select")) {
    const rawZ = el.offsetWidth > 0 ? width / el.offsetWidth : 1;
    const z = Math.abs(rawZ - 1) > 0.02 ? rawZ : 1;
    const localW = width / z;
    const saved = el.style.cssText;
    el.style.setProperty("width", "auto", "important");
    el.style.setProperty("flex", "none", "important");
    el.style.setProperty("min-width", "0", "important");
    el.style.setProperty("max-width", "none", "important");
    const natural = el.getBoundingClientRect().width / z;
    el.style.cssText = saved;
    if (Math.abs(natural - localW) <= 1.5) el.style.minWidth = `min(${Math.ceil(localW)}px, 100%)`;
  }
  el.classList.add("vd-bs");
  return true;
}

/**
 * Пройтись по видимым <select> в контейнере батчами read -> write -> read -> write,
 * чтобы вместо 2*N синхронных reflow на каждом окне происходило не более 2 reflow суммарно.
 */
export function upgradeSelectsIn(root) {
  if (!root?.querySelectorAll) return;
  if (!document.body?.classList?.contains("system-vedmak")) return;
  if (root instanceof Element && root.closest?.("#vedmak-continent-curtain")) return;
  const selects = root.querySelectorAll("select");
  if (!selects.length) return;

  const win = (root.ownerDocument ?? document).defaultView ?? window;
  const toFinish = [];
  const toMeasure = [];

  // Фаза 1 (READ-ONLY): собираем геометрию видимых списков за один проход
  for (const el of selects) {
    if (!eligibleBaseSelect(el)) continue;
    const width = el.getBoundingClientRect().width;
    const hiddenOverlay = win.getComputedStyle(el).opacity === "0";
    if (width <= 0 && !hiddenOverlay) continue;
    toFinish.push(el);
    if (width > 0 && !hiddenOverlay && !el.closest("multi-select")) {
      const ow = el.offsetWidth;
      const rawZ = ow > 0 ? width / ow : 1;
      const z = Math.abs(rawZ - 1) > 0.02 ? rawZ : 1;
      toMeasure.push({ el, z, localW: width / z, saved: el.style.cssText, natural: 0 });
    }
  }
  if (!toFinish.length) return;

  // Фаза 2 (WRITE-ONLY): временно снимаем ограничения ширины
  for (const m of toMeasure) {
    m.el.style.setProperty("width", "auto", "important");
    m.el.style.setProperty("flex", "none", "important");
    m.el.style.setProperty("min-width", "0", "important");
    m.el.style.setProperty("max-width", "none", "important");
  }

  // Фаза 3 (READ-ONLY): один общий layout reflow для замера естественных ширин
  for (const m of toMeasure) {
    m.natural = m.el.getBoundingClientRect().width / m.z;
  }

  // Фаза 4 (WRITE-ONLY): возвращаем исходные стили, ставим minWidth и vd-bs
  for (const m of toMeasure) {
    m.el.style.cssText = m.saved;
    if (Math.abs(m.natural - m.localW) <= 1.5) {
      m.el.style.minWidth = `min(${Math.ceil(m.localW)}px, 100%)`;
    }
  }
  for (const el of toFinish) {
    DONE.add(el);
    el.classList.add("vd-bs");
  }
}

/* -------------------------------------------------------------------------- */
/*  Запасная плашка .vd-sel-pop для браузеров без appearance: base-select     */
/* -------------------------------------------------------------------------- */

let activeSelect = null;
let activePop = null;
let activeItems = [];
let activeIdx = -1;
let typeBuf = "";
let typeTimer = 0;

function eligibleFallback(el) {
  if (!isSingleSelect(el) || el.disabled) return false;
  if (!el.isConnected || !el.closest("body.system-vedmak")) return false;
  return true;
}

function ensurePopover(el) {
  const doc = el.ownerDocument;
  const host = el.closest("dialog:modal") ?? doc.body;
  let pop = doc.querySelector(".vd-sel-pop");
  if (!pop) {
    pop = doc.createElement("div");
    pop.className = "vd-sel-pop";
    pop.setAttribute("role", "listbox");
    pop.tabIndex = -1;
    if ("popover" in pop) pop.setAttribute("popover", "manual");
    else pop.hidden = true;
  }
  if (pop.parentNode !== host) host.appendChild(pop);
  return pop;
}

function setActiveIndex(nextIdx, { scroll = true } = {}) {
  if (!activeItems.length) { activeIdx = -1; return; }
  const prev = activeItems[activeIdx];
  if (prev) prev.node.classList.remove("is-active");
  activeIdx = nextIdx;
  const cur = activeItems[activeIdx];
  if (!cur) return;
  cur.node.classList.add("is-active");
  if (scroll) cur.node.scrollIntoView({ block: "nearest" });
}

function stepEnabled(from, dir) {
  const n = activeItems.length;
  if (!n) return -1;
  let i = from;
  for (let tries = 0; tries < n; tries++) {
    i = (i + dir + n) % n;
    if (!activeItems[i].disabled) return i;
  }
  return -1;
}

function positionPopup(el, pop) {
  const win = el.ownerDocument.defaultView ?? window;
  const rect = el.getBoundingClientRect();
  const vw = win.innerWidth;
  const vh = win.innerHeight;
  const pad = 8;
  const gap = 3;

  pop.style.minWidth = `${Math.ceil(rect.width)}px`;
  pop.style.maxWidth = `${Math.max(160, Math.min(vw - pad * 2, Math.max(rect.width, 440)))}px`;
  pop.style.maxHeight = "";
  pop.style.left = "0px";
  pop.style.top = "0px";

  const spaceBelow = Math.max(0, vh - rect.bottom - gap - pad);
  const spaceAbove = Math.max(0, rect.top - gap - pad);
  const naturalH = pop.scrollHeight;
  const capH = Math.min(352, Math.floor(vh * 0.6));
  const openAbove = spaceBelow < Math.min(naturalH, capH) && spaceAbove > spaceBelow;
  const availH = Math.max(80, Math.min(capH, openAbove ? spaceAbove : spaceBelow));
  pop.style.maxHeight = `${availH}px`;

  const popRect = pop.getBoundingClientRect();
  const top = openAbove ? Math.max(pad, rect.top - gap - popRect.height) : Math.min(vh - popRect.height - pad, rect.bottom + gap);
  const left = Math.max(pad, Math.min(rect.left, vw - popRect.width - pad));
  pop.style.top = `${Math.round(top)}px`;
  pop.style.left = `${Math.round(left)}px`;
}

/** Закрыть запасную плашку выбора. */
export function closeFallbackSelect({ restoreFocus = false } = {}) {
  const el = activeSelect;
  const pop = activePop;
  activeSelect = null;
  activePop = null;
  activeItems = [];
  activeIdx = -1;
  typeBuf = "";
  if (typeTimer) { clearTimeout(typeTimer); typeTimer = 0; }
  if (el) {
    el.classList.remove("vd-open");
    el.setAttribute("aria-expanded", "false");
  }
  if (pop) {
    try {
      if (typeof pop.hidePopover === "function" && pop.matches(":popover-open")) pop.hidePopover();
      else pop.hidden = true;
    } catch {
      pop.hidden = true;
    }
    pop.replaceChildren();
    const body = pop.ownerDocument?.body;
    if (body && pop.parentNode !== body) body.appendChild(pop);
  }
  if (restoreFocus && el?.isConnected) el.focus({ preventScroll: true });
}

function commitFallbackOption(el, optIndex) {
  const changed = el.selectedIndex !== optIndex;
  closeFallbackSelect({ restoreFocus: true });
  if (!changed) return;
  el.selectedIndex = optIndex;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Открыть запасную плашку выбора для указанного <select>. */
export function openFallbackSelect(el) {
  if (!eligibleFallback(el)) return false;
  const doc = el.ownerDocument;
  closeFallbackSelect();

  const pop = ensurePopover(el);
  const cs = getComputedStyle(el);
  const fs = cs.getPropertyValue("--vd-sel-fs").trim() || cs.fontSize || "12.5px";
  pop.style.setProperty("--vd-sel-fs", fs);

  const frag = doc.createDocumentFragment();
  const items = [];
  const appendOption = (opt, inGroup, groupDisabled) => {
    if (opt.hidden) return;
    const disabled = Boolean(opt.disabled || groupDisabled);
    const checked = opt.index === el.selectedIndex;
    const div = doc.createElement("div");
    div.className = `vd-sel-opt${inGroup ? " is-in-grp" : ""}${checked ? " is-checked" : ""}${disabled ? " is-disabled" : ""}`;
    div.setAttribute("role", "option");
    div.setAttribute("aria-selected", checked ? "true" : "false");
    if (disabled) div.setAttribute("aria-disabled", "true");
    div.textContent = (opt.textContent?.trim() || opt.label?.trim() || "\u00a0");
    const itemPos = items.length;
    div.dataset.idx = String(itemPos);
    div.addEventListener("pointerenter", () => {
      if (!disabled) setActiveIndex(itemPos, { scroll: false });
    });
    div.addEventListener("mousedown", ev => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (!disabled) commitFallbackOption(el, opt.index);
    });
    items.push({ node: div, optIndex: opt.index, disabled, text: div.textContent.toLowerCase() });
    frag.appendChild(div);
  };

  for (const child of el.children) {
    if (child.tagName === "OPTGROUP") {
      if (child.hidden) continue;
      const grp = doc.createElement("div");
      grp.className = "vd-sel-grp";
      grp.setAttribute("role", "presentation");
      grp.textContent = child.label || "";
      frag.appendChild(grp);
      for (const opt of child.children) {
        if (opt.tagName === "OPTION") appendOption(opt, true, child.disabled);
      }
    } else if (child.tagName === "OPTION") {
      appendOption(child, false, false);
    }
  }
  if (!items.length) return false;

  pop.replaceChildren(frag);
  activeSelect = el;
  activePop = pop;
  activeItems = items;
  el.classList.add("vd-open");
  el.setAttribute("aria-expanded", "true");

  try {
    if (typeof pop.showPopover === "function") pop.showPopover();
    else pop.hidden = false;
  } catch {
    pop.hidden = false;
  }
  positionPopup(el, pop);

  const selectedPos = items.findIndex(it => it.optIndex === el.selectedIndex && !it.disabled);
  const firstEnabled = selectedPos >= 0 ? selectedPos : items.findIndex(it => !it.disabled);
  setActiveIndex(firstEnabled, { scroll: true });
  return true;
}

function bindFallbackDocument(doc) {
  if (!doc || BOUND_DOCS.has(doc)) return;
  BOUND_DOCS.add(doc);
  const win = doc.defaultView ?? window;

  doc.addEventListener("mousedown", ev => {
    if (ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const t = ev.target;
    if (activePop && activePop.contains(t)) return;
    let sel = t?.tagName === "SELECT" ? t : null;
    if (!sel) {
      const lbl = t?.closest?.("label");
      if (lbl?.control?.tagName === "SELECT" && !t.closest("button, a, input, textarea")) sel = lbl.control;
    }
    if (sel && eligibleFallback(sel)) {
      ev.preventDefault();
      if (activeSelect === sel) { closeFallbackSelect({ restoreFocus: true }); return; }
      sel.focus({ preventScroll: true });
      openFallbackSelect(sel);
      return;
    }
    if (activeSelect) closeFallbackSelect();
  }, { capture: true });

  doc.addEventListener("click", ev => {
    if (!activeSelect) return;
    if (ev.target === activeSelect) { ev.preventDefault(); return; }
    const lbl = ev.target?.closest?.("label");
    if (lbl && lbl.control === activeSelect) ev.preventDefault();
  }, { capture: true });

  doc.addEventListener("keydown", ev => {
    const sel = activeSelect ?? (doc.activeElement?.tagName === "SELECT" ? doc.activeElement : null);
    if (!sel || !eligibleFallback(sel)) return;

    if (!activeSelect) {
      if ([" ", "Enter", "ArrowDown", "ArrowUp"].includes(ev.key)) {
        ev.preventDefault();
        openFallbackSelect(sel);
        if (ev.key === "ArrowDown") setActiveIndex(stepEnabled(activeIdx, 1));
        else if (ev.key === "ArrowUp") setActiveIndex(stepEnabled(activeIdx, -1));
      }
      return;
    }

    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      closeFallbackSelect({ restoreFocus: true });
    } else if (ev.key === "Tab") {
      closeFallbackSelect();
    } else if (ev.key === "ArrowDown") {
      ev.preventDefault();
      setActiveIndex(stepEnabled(activeIdx, 1));
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      setActiveIndex(stepEnabled(activeIdx, -1));
    } else if (ev.key === "Home") {
      ev.preventDefault();
      setActiveIndex(stepEnabled(activeItems.length - 1, 1));
    } else if (ev.key === "End") {
      ev.preventDefault();
      setActiveIndex(stepEnabled(0, -1));
    } else if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      const cur = activeItems[activeIdx];
      if (cur && !cur.disabled) commitFallbackOption(sel, cur.optIndex);
      else closeFallbackSelect({ restoreFocus: true });
    } else if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      ev.preventDefault();
      typeBuf += ev.key.toLowerCase();
      if (typeTimer) clearTimeout(typeTimer);
      typeTimer = setTimeout(() => { typeBuf = ""; typeTimer = 0; }, 600);
      const start = Math.max(0, activeIdx);
      for (let i = 0; i < activeItems.length; i++) {
        const idx = (start + i) % activeItems.length;
        const it = activeItems[idx];
        if (!it.disabled && it.text.startsWith(typeBuf)) {
          setActiveIndex(idx);
          break;
        }
      }
    }
  }, { capture: true });

  doc.addEventListener("scroll", ev => {
    if (!activeSelect) return;
    if (activePop && (ev.target === activePop || activePop.contains(ev.target))) return;
    if (!activeSelect.isConnected || ev.target === doc || ev.target?.contains?.(activeSelect)) closeFallbackSelect();
  }, { capture: true, passive: true });

  win.addEventListener("resize", () => { if (activeSelect) closeFallbackSelect(); }, { passive: true });
  win.addEventListener("blur", () => { if (activeSelect) closeFallbackSelect(); });
}

function bindBaseSelectDocument(doc, scheduleScan) {
  if (!doc || BOUND_DOCS.has(doc)) return;
  BOUND_DOCS.add(doc);
  const onEvent = ev => {
    const t = ev.target;
    if (t?.tagName === "SELECT") { upgradeSelect(t); return; }
    const ctrl = t?.closest?.("label")?.control;
    if (ctrl?.tagName === "SELECT") upgradeSelect(ctrl);
  };
  doc.addEventListener("pointerover", onEvent, { capture: true, passive: true });
  doc.addEventListener("pointerdown", onEvent, { capture: true, passive: true });
  doc.addEventListener("focusin", onEvent, { capture: true, passive: true });
  doc.addEventListener("toggle", ev => {
    if (ev.target?.tagName === "DETAILS" && ev.target.open) scheduleScan(ev.target);
  }, { capture: true });
  doc.addEventListener("click", ev => {
    const tab = ev.target?.closest?.('[data-tab], [data-action="tab"], [role="tab"]');
    if (tab) scheduleScan(tab.closest(".application, .app, #sidebar") ?? doc);
  }, { capture: true, passive: true });
}

let registered = false;

/** Подключить единую плашку списков: base-select (Chrome/Edge 135+, Electron) или Top-Layer фолбэк (Firefox/Safari/Яндекс). */
export function registerSelectUi() {
  if (registered) return;
  registered = true;
  const supportsBase = Boolean(
    globalThis.CSS?.supports?.("appearance", "base-select")
    && globalThis.CSS?.supports?.("selector(::picker(select))")
  );

  if (supportsBase) {
    const scheduleScan = root => {
      if (!root) return;
      const doc = root.ownerDocument ?? document;
      bindBaseSelectDocument(doc, scheduleScan);
      (doc.defaultView ?? window).requestAnimationFrame(() => upgradeSelectsIn(root));
    };
    bindBaseSelectDocument(document, scheduleScan);
    Hooks.once("ready", () => scheduleScan(document));
    for (const hook of ["renderApplicationV2", "renderApplication", "renderDialogV2", "renderSidebarTab"]) {
      Hooks.on(hook, (_app, el) => {
        const node = el instanceof HTMLElement ? el : el?.[0];
        if (node) scheduleScan(node);
      });
    }
  } else {
    bindFallbackDocument(document);
    for (const hook of ["renderApplicationV2", "renderApplication", "renderDialogV2"]) {
      Hooks.on(hook, (_app, el) => {
        if (activeSelect && !activeSelect.isConnected) closeFallbackSelect();
        const node = el instanceof HTMLElement ? el : el?.[0];
        if (node?.ownerDocument) bindFallbackDocument(node.ownerDocument);
      });
    }
  }
}
