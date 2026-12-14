// DOM-слушатели и глобальные клавиатурные/мышиные обработчики боевого худа «Медальон на цепи».
// Листовой модуль подсистемы apps/hud/: не импортирует другие файлы из apps/hud/ и combat-hud.mjs.

import { SYSTEM_ID } from "../../util.mjs";
import { SKILLS } from "../../config/skills.mjs";
import { removeZones } from "../../combat/zones.mjs";
import { castSpell } from "../../magic/cast.mjs";
import { bindVolumeSlider } from "../../fx/volume.mjs";

/** Правый щелчок по заклинанию — в «Избранное» или из него (флаг актора, видно всем, кто им играет). */
export async function toggleSpellFavorite(hud, itemId) {
  const actor = hud.actor;
  if (!actor?.isOwner || !itemId) return;
  const fav = actor.getFlag(SYSTEM_ID, "hudFavorites") ?? [];
  const next = fav.includes(itemId) ? fav.filter(id => id !== itemId) : [...fav, itemId];
  // Удалённые заклинания из списка вычищаются заодно
  await actor.setFlag(SYSTEM_ID, "hudFavorites", next.filter(id => actor.items.has(id)));
}

/** Щелчок мимо худа закрывает список (но не по окнам, которые список открыл, — они поверх). */
export function handleOutsideClick(hud, event) {
  if (!hud.pop || !hud.rendered) return;
  if (hud.element.contains(event.target)) return;
  if (event.target.closest?.(".application, .dialog, #tooltip, .locked-tooltip, #context-menu")) return;
  hud.setPop(null);
}

/** Esc закрывает список; в открытом гримуаре «/» — к поиску, 1–5 — избранное. */
export function handleHudKeydown(hud, event) {
  if (!hud.pop || !hud.rendered) return;
  const typing = event.target.closest?.("input, textarea, [contenteditable]");
  if (event.key === "Escape" && !typing) { hud.setPop(null); return; }
  if (hud.pop !== "magic" || typing || event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.key === "/") {
    event.preventDefault();
    hud.element.querySelector(".hm-grim .hm-find")?.focus();
    return;
  }
  const fav = hud.element.querySelector(`.hm-fav[data-hotkey="${event.key}"]`);
  if (fav) {
    event.preventDefault();
    const item = hud.actor?.items.get(fav.dataset.itemId);
    if (item) castSpell(hud.actor, item, { skipDialog: event.shiftKey });
  }
}

/**
 * Гримуар: вид, поиск и стихия прячут строки без перерисовки (фокус остаётся в поле); стрелки двигают выбор,
 * Enter — сотворить, правый щелчок — в избранное. Карточка слева показывает выбранное.
 */
function bindMagic(hud, root, justOpened = false) {
  const grim = root.querySelector(".hm-grim");
  if (!grim) return;
  const input = grim.querySelector(".hm-find");
  const list = grim.querySelector(".hm-glist");
  const rows = [...grim.querySelectorAll(".hm-sp")];
  const groups = [...grim.querySelectorAll(".hm-lvl")];
  const els = [...grim.querySelectorAll(".hm-el")];
  const empty = grim.querySelector(".hm-gempty");
  const card = grim.querySelector(".hm-gcard");
  const left = Number(grim.dataset.energy ?? 0);
  const show = row => {
    for (const r of rows) r.classList.toggle("sel", r === row);
    if (!row) { card.hidden = true; return; }
    hud.magicSel = row.dataset.itemId;
    const ds = row.dataset;
    const need = Number(ds.need) || 0;
    const over = grim.dataset.energy !== "" ? need - left : 0;
    card.hidden = false;
    card.querySelector("img").src = row.querySelector("img").src;
    card.querySelector(".hm-gn").textContent = ds.name;
    card.querySelector(".hm-gs").textContent = ds.sub;
    card.querySelector(".hm-gcost").textContent = `${ds.cost} ${ds.resource}`;
    const en = card.querySelector(".hm-gen");
    en.textContent = grim.dataset.energy === "" ? "—" : over > 0 ? `перегрузка на ${over}` : "хватает";
    en.classList.toggle("warn", over > 0);
    for (const [cls, val] of [["range", ds.range], ["dur", ds.duration]]) {
      card.querySelector(`.hm-g${cls}`).textContent = val || "—";
    }
  };
  const apply = () => {
    const q = hud.magicQuery.trim().toLowerCase();
    const kind = hud.magicKind;
    const el = hud.magicElement;
    let shownCount = 0;
    for (const r of rows) {
      const ok = (q ? r.dataset.search.includes(q) : kind === "all" || (kind === "fav" ? r.dataset.fav === "1" : r.dataset.kind === kind))
        && (!el || r.dataset.element === el);
      r.hidden = !ok;
      if (ok) shownCount++;
    }
    for (const g of groups) g.hidden = !g.querySelector(".hm-sp:not([hidden])");
    for (const b of els) b.classList.toggle("on", b.dataset.element === el);
    if (empty) empty.hidden = shownCount > 0;
    const sel = rows.find(r => !r.hidden && r.dataset.itemId === hud.magicSel) ?? rows.find(r => !r.hidden);
    show(sel ?? null);
  };
  const visible = () => rows.filter(r => !r.hidden);
  input.value = hud.magicQuery;
  input.addEventListener("input", () => { hud.magicQuery = input.value; apply(); });
  input.addEventListener("keydown", event => {
    const v = visible();
    const i = v.findIndex(r => r.classList.contains("sel"));
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = v[Math.max(0, Math.min(v.length - 1, i + (event.key === "ArrowDown" ? 1 : -1)))];
      show(next);
      next?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      const item = v[i] && hud.actor?.items.get(v[i].dataset.itemId);
      if (item) castSpell(hud.actor, item, { skipDialog: event.shiftKey });
    } else if (event.key === "Escape" && input.value) {
      event.stopPropagation();
      input.value = "";
      hud.magicQuery = "";
      apply();
    }
  });
  for (const b of els) {
    b.addEventListener("click", () => {
      hud.magicElement = hud.magicElement === b.dataset.element ? "" : b.dataset.element;
      apply();
    });
  }
  list.addEventListener("pointerover", event => { const r = event.target.closest(".hm-sp"); if (r) show(r); });
  grim.addEventListener("contextmenu", event => {
    const r = event.target.closest(".hm-sp, .hm-fav");
    if (!r) return;
    event.preventDefault();
    toggleSpellFavorite(hud, r.dataset.itemId);
  });
  apply();
  // Только что открытый гримуар сразу ловит ввод в поиск
  if (justOpened) input.focus({ preventScroll: true });
}

/** Навык по имени: Enter или выбор из подсказок — бросок. */
function bindSkill(hud, root) {
  const input = root.querySelector("input.hm-skill");
  if (!input) return;
  const roll = event => {
    const label = input.value.trim().toLowerCase();
    if (!label || !hud.actor) return;
    const key = Object.entries(SKILLS).find(([, s]) => s.label.toLowerCase() === label)?.[0]
      ?? Object.entries(SKILLS).find(([, s]) => s.label.toLowerCase().startsWith(label))?.[0];
    if (!key || !hud.actor.system.skills?.[key]) return ui.notifications.warn(`Навык «${input.value}» не найден.`);
    input.value = "";
    hud.actor.rollSkill(key, { skipDialog: event.shiftKey });
  };
  input.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); roll(event); } });
  // Выбор из подсказки (datalist) приходит событием input без набора с клавиатуры
  input.addEventListener("input", event => {
    const exact = Object.values(SKILLS).some(s => s.label.toLowerCase() === input.value.trim().toLowerCase());
    if (exact && (!event.inputType || event.inputType === "insertReplacementText")) roll(event);
  });
}

/** Наведение на флакон: полосы на трубке токсичности — сколько он добавит. */
function bindAlchemy(root) {
  const pop = root.querySelector(".hm-pop.alc");
  const tube = pop?.querySelector(".hm-tube");
  if (!tube) return;
  const ghost = tube.querySelector(".ghost");
  const note = pop.querySelector(".hm-toxnote");
  const value = Number(tube.dataset.value);
  const max = Number(tube.dataset.max) || 100;
  const base = note.textContent;
  pop.addEventListener("pointerover", event => {
    const f = event.target.closest(".hm-flask");
    const add = Number(f?.dataset.tox) || 0;
    ghost.hidden = !add;
    if (!add) { note.textContent = base; note.classList.remove("warn"); return; }
    ghost.style.left = `${Math.min(100, 100 * value / max)}%`;
    ghost.style.width = `${Math.max(0, Math.min(100, 100 * (value + add) / max) - Math.min(100, 100 * value / max))}%`;
    const after = value + add;
    note.textContent = `«${f.dataset.name}» добавит ${add}%: ${after > max ? "больше предела — отравление" : after === max ? "ровно предел" : `будет ${after}%`}`;
    note.classList.toggle("warn", after >= max);
  });
  pop.addEventListener("pointerleave", () => {
    ghost.hidden = true;
    note.textContent = base;
    note.classList.remove("warn");
  });
}

/** Полоса активных эффектов: ПКМ по статусу снимает его, ПКМ по поддерживаемому открывает лист эффекта. */
function bindTray(hud, root) {
  const tray = root?.querySelector(".hm-tray");
  if (!tray) return;
  tray.addEventListener("contextmenu", async event => {
    const btn = event.target.closest(".hm-buff");
    if (!btn || !hud.actor) return;
    event.preventDefault();
    const kind = btn.dataset.buffKind;
    if (kind === "status" && btn.dataset.status && hud.actor.isOwner) {
      await hud.actor.toggleStatusEffect(btn.dataset.status, { active: false });
    } else if (kind === "optMaintain" && btn.dataset.effectId && hud.actor.isOwner) {
      await hud.actor.effects.get(btn.dataset.effectId)?.delete();
    } else if (btn.dataset.effectId) {
      hud.actor.effects.get(btn.dataset.effectId)?.sheet?.render(true);
    } else if (kind === "zone" && btn.dataset.regionId) {
      const region = canvas?.scene?.regions?.get(btn.dataset.regionId);
      if (region) await removeZones([region]);
    }
  });
}

/** Перетаскивание в гнездо: удар из «+N» или заклинание из гримуара. */
function bindSockets(hud, root) {
  for (const src of root.querySelectorAll("[data-socket-key]")) {
    src.draggable = true;
    src.addEventListener("dragstart", event => {
      event.dataTransfer.setData("text/vedmak-socket", src.dataset.socketKey);
      event.dataTransfer.effectAllowed = "copy";
      root.classList.add("hm-dragging");
    });
    src.addEventListener("dragend", () => root.classList.remove("hm-dragging"));
  }
  for (const sock of root.querySelectorAll(".hm-sock")) {
    sock.addEventListener("dragover", event => {
      if (!event.dataTransfer.types.includes("text/vedmak-socket")) return;
      event.preventDefault();
      sock.classList.add("drop");
    });
    sock.addEventListener("dragleave", () => sock.classList.remove("drop"));
    sock.addEventListener("drop", async event => {
      const key = event.dataTransfer.getData("text/vedmak-socket");
      sock.classList.remove("drop");
      if (!key || !hud.actor?.isOwner) return;
      event.preventDefault();
      const i = Number(sock.dataset.index);
      const keys = [...root.querySelectorAll(".hm-sock")].map(s => s.dataset.key ?? "");
      const other = keys.indexOf(key);
      if (other >= 0 && other !== i) keys[other] = keys[i];   // уже в другом гнезде — поменять местами
      keys[i] = key;
      await hud.actor.setFlag(SYSTEM_ID, "hudSockets", keys);
    });
  }
}

/** Привязать все интерактивные обработчики после отрисовки худа. */
export function bindHudListeners(hud, root, justOpened) {
  // Двойной щелчок по портрету — лист персонажа
  root.querySelector(".hm-face")?.addEventListener("dblclick", () => hud.actor?.sheet.render(true));
  bindVolumeSlider(root.querySelector(".hm-vol input"));
  bindMagic(hud, root, justOpened === "magic");
  bindSkill(hud, root);
  bindAlchemy(root);
  bindSockets(hud, root);
  bindTray(hud, root);
}
