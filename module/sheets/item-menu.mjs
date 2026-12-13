// Меню предмета по правой кнопке (PLAN 4.258): на строке оружия, брони и снаряжения остаются «Атака» / «В руки» и
// «снять / надеть»; остальные кнопки строки (не при себе, починить, разобрать, править, в чат, удалить и редкие) —
// в меню. Меню собирается из тех же кнопок строки (они спрятаны стилем), щелчок по пункту нажимает кнопку — действия
// листа те же, права наблюдателя (vd-locked) соблюдаются.
// Вещи в сумках (PLAN 4.313) и карточки «Ремесла» (PLAN 4.315: алхимия, формулы и чертежи, компоненты, усиления):
// в меню — действия самой карточки и всегда «Править», «В чат», «Удалить»; недостающие из них нажимаются временной
// кнопкой в карточке, поэтому идут теми же действиями листа.

/** Кнопки, которые остаются на строке. */
const KEEP = new Set(["itemToggleEquip"]);
/** Строки снаряжения: меню из спрятанных кнопок строки. */
const GEAR_ROW = ".gear-item, .bag-item, .gear-tile";
/** Карточки «Ремесла»: меню из кнопок карточки и общих действий. */
const CRAFT_ROW = ".alch-card, .recipe-card, .enh-card, .craft-tab .gear-tile";
/** Общие действия карточки «Ремесла» — в конце меню, в этом порядке. */
const STANDARD = [
  { action: "itemEdit", label: "Править", icon: "fa-pen-to-square", owner: false },
  { action: "itemPost", label: "В чат", icon: "fa-comment", owner: false },
  { action: "itemDelete", label: "Удалить", icon: "fa-trash", owner: true }
];
const STANDARD_KEYS = new Set(STANDARD.map(s => s.action));
let menu = null;

/** Закрыть меню: обратное движение, затем элемент убирается (PLAN 4.322); новое меню можно открыть сразу. */
function close() {
  if (!menu) return;
  const el = menu;
  menu = null;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  if (reduce || !el.isConnected) el.remove();
  else {
    el.classList.add("closing");
    el.addEventListener("animationend", () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 200);
  }
  document.removeEventListener("pointerdown", onOutside, true);
  document.removeEventListener("keydown", onKey, true);
  window.removeEventListener("wheel", close, true);
  window.removeEventListener("blur", close);
}
const onOutside = event => { if (!menu?.contains(event.target)) close(); };
const onKey = event => { if (event.key === "Escape") { event.stopPropagation(); close(); } };

const usable = a => !a.classList.contains("vd-locked") && !a.classList.contains("vd-inert") && !a.disabled && !a.closest("[hidden]");

/** Кнопки строки для меню: всё, кроме оставленных на строке и закрытых правами. */
export const menuButtons = row => [...row.querySelectorAll(":scope .item-tools > a[data-action], :scope .tile-tools > a[data-action]")]
  .filter(a => !KEEP.has(a.dataset.action) && usable(a));

/** Пункт меню: подпись, значок, что нажать. */
const entryOf = (btn, short = false) => ({
  // Подпись — до двоеточия: «Оставить не при себе: в повозке…» → «Оставить не при себе» (в «Ремесле» — и до скобки)
  label: btn.dataset.tooltip?.split(short ? /[:(]/ : /:/)[0].trim() || btn.textContent.trim()
    || btn.getAttribute("aria-label") || btn.dataset.action,
  icon: btn.querySelector("i")?.className ?? "",
  on: btn.classList.contains("active"),
  danger: btn.dataset.action === "itemDelete",
  run: () => btn.click()
});

/** Пункты карточки «Ремесла»: её действия (кроме общих), затем «Править», «В чат», «Удалить». */
function craftEntries(row, app) {
  const own = [...row.querySelectorAll("[data-action]")].filter(a => usable(a) && !a.closest("input, .needs")
    && a.dataset.action !== "itemCreate" && !a.classList.contains("item-name") && !a.classList.contains("tile-name"));
  const seen = new Set();
  const out = [];
  for (const btn of own) {
    const act = btn.dataset.action;
    if (STANDARD_KEYS.has(act) || seen.has(act)) continue;
    seen.add(act);
    out.push(entryOf(btn, true));
  }
  const editable = app?.isEditable !== false;
  // Временная кнопка в карточке: обработчик листа находит предмет по [data-item-id] вокруг неё
  const press = action => () => {
    const tmp = document.createElement("a");
    tmp.dataset.action = action;
    tmp.hidden = true;
    row.append(tmp);
    tmp.click();
    tmp.remove();
  };
  // Алхимию, компоненты, усиления тоже носят в сумках (PLAN 4.313)
  const item = app?.actor?.items?.get(row.dataset.itemId);
  const C = game.vedmak?.containers;
  if (editable && C && item && "inside" in (item.system ?? {})) {
    if (app.actor.items.some(i => i.id !== item.id && C.isContainer(i) && !i.system?.inside)) {
      out.push({ label: "Положить в сумку, рюкзак или сундук", icon: "fa-solid fa-suitcase", on: false, run: press("containerPut") });
    }
    if (C.containerOf(item)) {
      out.push({ label: `Достать из «${C.containerOf(item).name}»`, icon: "fa-solid fa-arrow-up-from-bracket", on: false, run: press("containerTakeOut") });
    }
  }
  for (const s of STANDARD) {
    if (s.owner && !editable) continue;
    const btn = own.find(a => a.dataset.action === s.action);
    out.push({ label: s.label, icon: `fa-solid ${s.icon}`, on: false, danger: s.action === "itemDelete", run: btn ? () => btn.click() : press(s.action) });
  }
  return out;
}

function open(row, x, y, app) {
  close();
  const entries = row.matches(CRAFT_ROW) ? craftEntries(row, app) : menuButtons(row).map(b => entryOf(b));
  if (!entries.length) return false;
  menu = document.createElement("nav");
  menu.className = "vd-item-menu";
  const title = row.querySelector(".item-name, .tile-name, .bag-item-name")?.textContent.trim() ?? "";
  if (title) {
    const head = document.createElement("b");
    head.textContent = title;
    menu.append(head);
  }
  for (const e of entries) {
    const entry = document.createElement("a");
    entry.className = [e.on ? "on" : "", e.danger ? "danger" : ""].filter(Boolean).join(" ");
    const icon = document.createElement("i");
    if (e.icon) icon.className = e.icon;
    entry.append(icon);
    const label = document.createElement("span");
    label.textContent = e.label;
    entry.append(label);
    entry.addEventListener("click", event => { event.preventDefault(); close(); e.run(); });
    menu.append(entry);
  }
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  const left = Math.max(4, Math.min(x, innerWidth - r.width - 4));
  const top = Math.max(4, Math.min(y, innerHeight - r.height - 4));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  // Раскрывается от точки щелчка, даже если меню прижато к краю экрана
  menu.style.setProperty("--vd-menu-ox", `${Math.round(x - left)}px`);
  menu.style.setProperty("--vd-menu-oy", `${Math.round(y - top)}px`);
  document.addEventListener("pointerdown", onOutside, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("wheel", close, true);
  window.addEventListener("blur", close);
  return true;
}

/** Повесить меню на окно листа (один раз: элемент окна живёт между перерисовками). */
export function bindItemMenu(app) {
  const root = app.element;
  if (!root || root.dataset.vdItemMenu) return;
  root.dataset.vdItemMenu = "1";
  root.addEventListener("contextmenu", event => {
    const row = event.target.closest(`${GEAR_ROW}, ${CRAFT_ROW}`);
    if (!row?.dataset.itemId || event.target.closest("input, textarea, select")) return;
    if (open(row, event.clientX, event.clientY, app)) event.preventDefault();
  });
}

export { close as closeItemMenu };
