// Слои и этажи сцен Foundry v14: горячие клавиши, счётчики объектов на #scene-controls,
// автосинхронизация палитры создания с этажом, умная межэтажная вставка (включая «Вставить на месте»),
// меню операций с этажами для выделенных объектов и улучшения нативной вкладки ui.placeables.

import { SYSTEM_ID, esc, setting } from "../util.mjs";
import { registerBroadcast } from "../core/sockets.mjs";
import {
  SCENE_LAYERS, LAYER_BY_NAME, LAYER_BY_DOC,
  tokenLevelId, levelBaseElevation, countLayerDocsOnLevel, docLevelsLabel,
  moveDocumentsToLevel, switchToDocument, docOf, dropTokenToLowerLevel,
  waitCanvasReady, isIndoorLevel, formatElevationRange
} from "../core/levels.mjs";

const { DialogV2 } = foundry.applications.api;

let currentLayer = "tokens";
let previousLayer = "walls";
let palettePinned = false;
let badgeTimer = null;

/** Закреплена ли палитра создания (отключает автосмену этажа при переключении уровня). */
export function isPalettePinned() {
  return palettePinned;
}

/** Включить или снять закрепление палитры. */
export function setPalettePinned(v) {
  palettePinned = !!v;
  updatePalettePinUi();
}

/* -------------------------------------------------------------------------- */
/*  Навигация по этажам и перенос выделенных токенов (хоткеи)                  */
/* -------------------------------------------------------------------------- */

/** Переключить просмотр на соседний доступный этаж (`dir = 1` выше, `-1` ниже). */
export async function cycleLevel(dir = 1) {
  const scene = canvas?.scene;
  if (!canvas?.ready || !scene) return false;
  const avail = Array.from(game.user.isGM ? (scene.levels?.sorted ?? []) : (scene.availableLevels ?? []));
  if (avail.length < 2) return false;
  const idx = avail.findIndex(l => l.id === canvas.level?.id);
  const nextIdx = idx < 0 ? 0 : idx + (dir >= 0 ? 1 : -1);
  if (nextIdx < 0 || nextIdx >= avail.length) return false;
  const target = avail[nextIdx];
  await scene.view({ level: target.id });
  return true;
}

/** Перенести выделенные токены на соседний этаж (`dir = 1` выше, `-1` ниже) и при желании последовать за ними. */
export async function moveControlledTokensLevel(dir = 1, { follow = true } = {}) {
  const scene = canvas?.scene;
  if (!game.user?.isGM || !canvas?.ready || !scene) return 0;
  const controlled = (canvas.tokens?.controlled ?? []).map(t => t.document).filter(Boolean);
  if (!controlled.length) {
    ui.notifications.info("Выделите токены, чтобы перенести их на другой этаж.");
    return 0;
  }
  const sorted = [...(scene.levels?.sorted ?? [])];
  if (sorted.length < 2) return 0;
  const curId = tokenLevelId(controlled[0]) ?? canvas.level?.id;
  const idx = sorted.findIndex(l => l.id === curId);
  const nextIdx = idx + (dir >= 0 ? 1 : -1);
  if (idx < 0 || nextIdx < 0 || nextIdx >= sorted.length) {
    ui.notifications.info(dir >= 0 ? "Выше этажа нет." : "Ниже этажа нет.");
    return 0;
  }
  const target = sorted[nextIdx];
  const n = await moveDocumentsToLevel(scene, "Token", controlled, target.id, { mode: "move" });
  if (n && follow && canvas.level?.id !== target.id) {
    await scene.view({ level: target.id });
  }
  if (n) ui.notifications.info(`На этаж «${target.name}» перенесено токенов: ${n}.`);
  return n;
}

/** Переключиться на предыдущий активный слой сцены (`Shift+Tab`, только ведущий). */
export async function toggleLastLayer() {
  if (!game.user?.isGM || !canvas?.ready || !ui.controls) return false;
  const cur = ui.controls.control?.name ?? currentLayer;
  const next = previousLayer && previousLayer !== cur && ui.controls.controls?.[previousLayer]
    ? previousLayer
    : (cur === "tokens" ? "walls" : "tokens");
  if (!ui.controls.controls?.[next]) return false;
  await ui.controls.activate({ control: next });
  return true;
}

/** Активировать слой по имени из `SCENE_LAYERS` (хоткеи `Ctrl+Alt+1..8`, только ведущий). */
export async function activateSceneLayer(layerName) {
  if (!game.user?.isGM || !canvas?.ready || !ui.controls?.controls?.[layerName]) return false;
  await ui.controls.activate({ control: layerName });
  return true;
}

/**
 * Вставить объекты из буфера активного слоя на их точные исходные `(x, y)` на текущем этаже
 * со сдвигом `elevation` на разницу базовых высот этажей (`Ctrl+Shift+V`).
 */
export async function pasteInPlace() {
  if (!game.user?.isGM || !canvas?.ready || !canvas.scene || !canvas.level) return 0;
  const layer = canvas.activeLayer;
  const clip = layer?.clipboard?.objects;
  const docName = layer?.constructor?.documentName;
  if (!clip?.length || !docName || !LAYER_BY_DOC[docName]) {
    ui.notifications.info("Буфер обмена текущего слоя пуст — сначала скопируйте объекты (Ctrl+C).");
    return 0;
  }
  const docs = clip.map(docOf).filter(d => d && d.parent === canvas.scene);
  if (!docs.length) {
    ui.notifications.warn("В буфере объекты с другой сцены — используйте обычную вставку Ctrl+V.");
    return 0;
  }
  const n = await moveDocumentsToLevel(canvas.scene, docName, docs, canvas.level.id, { mode: "copy" });
  if (n) ui.notifications.info(`Вставлено на месте (${canvas.level.name}): ${n}.`);
  return n;
}

/* -------------------------------------------------------------------------- */
/*  v14 Guard #1: Автосинхронизация открытой палитры создания с этажом         */
/* -------------------------------------------------------------------------- */

function updatePalettePinUi() {
  const pal = ui.placeablesPalette;
  const btn = pal?.element?.querySelector?.(".vd-pal-pin");
  if (!btn) return;
  btn.classList.toggle("on", palettePinned);
  btn.dataset.tooltip = palettePinned
    ? "Палитра закреплена: этаж и высота не меняются при переключении уровней (щелчок — вернуть автосинхронизацию)"
    : "Автосинхронизация этажа палитры включена (щелчок — закрепить текущие этажи кисти)";
}

/** Синхронизировать открытую `ui.placeablesPalette` на текущий `canvas.level`, если она не закреплена. */
export async function syncPaletteToLevel() {
  if (!game.user?.isGM || palettePinned || !setting("paletteSyncLevel", true)) return false;
  const pal = ui.placeablesPalette;
  if (!pal?.rendered || !canvas?.ready || !canvas.level) return false;
  const settingKey = pal.constructor?.SETTING_KEY;
  const def = typeof pal.constructor?._getDefaultLevelData === "function"
    ? pal.constructor._getDefaultLevelData()
    : { levels: [canvas.level.id], elevation: canvas.level.elevation.base };
  if (!def || typeof def !== "object") return false;
  try {
    if (settingKey && game.settings.settings.has(`core.${settingKey}`)) {
      const cur = foundry.utils.deepClone(game.settings.get("core", settingKey) ?? {});
      const merged = foundry.utils.mergeObject(cur, def, { inplace: false });
      await game.settings.set("core", settingKey, merged);
    }
    if (pal.document?.updateSource) pal.document.updateSource(def);
    if (pal.rendered) pal.render({ force: false });
    return true;
  } catch (err) {
    console.warn("vedmak | palette sync failed", err);
    return false;
  }
}

function decoratePaletteWindow(app, element) {
  if (!game.user?.isGM) return;
  const root = element instanceof HTMLElement ? element : element?.[0];
  if (!root) return;
  if (app !== ui.placeablesPalette && !root.classList.contains("placeable-palette")) return;
  const header = root.querySelector(".window-header");
  if (!header || header.querySelector(".vd-pal-pin")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `header-control icon fa-solid fa-thumbtack vd-pal-pin${palettePinned ? " on" : ""}`;
  btn.setAttribute("aria-label", "Закрепить этаж палитры");
  btn.addEventListener("click", ev => {
    ev.preventDefault();
    ev.stopPropagation();
    setPalettePinned(!palettePinned);
    if (!palettePinned) syncPaletteToLevel();
  });
  const closeBtn = header.querySelector('[data-action="close"]');
  if (closeBtn) closeBtn.before(btn);
  else header.append(btn);
  updatePalettePinUi();
}

/* -------------------------------------------------------------------------- */
/*  v14 Guard #2: Умный сдвиг elevation при вставке между этажами              */
/* -------------------------------------------------------------------------- */

function registerSmartPasteHooks() {
  for (const meta of SCENE_LAYERS) {
    if (meta.singleLevel) continue;
    Hooks.on(`paste${meta.docName}`, (objects, data) => {
      const scene = canvas?.scene;
      const targetLvl = canvas?.level;
      if (!scene || !targetLvl || (scene.levels?.size ?? 0) <= 1) return;
      const newBase = levelBaseElevation(scene, targetLvl);
      for (let i = 0; i < data.length; i++) {
        const srcDoc = docOf(objects[i]);
        const d = data[i];
        if (!d) continue;
        // Вставка с другой сцены: привязываем к текущему этажу, чтобы объект не оказался «на всех этажах»
        if (!srcDoc || srcDoc.parent !== scene) {
          d.levels = [targetLvl.id];
          if (meta.hasElev && Number.isFinite(Number(d.elevation))) {
            const oldBase = srcDoc?.parent && (srcDoc._source?.levels?.length === 1)
              ? levelBaseElevation(srcDoc.parent, srcDoc._source.levels[0])
              : 0;
            d.elevation = Number(d.elevation) + (newBase - oldBase);
          } else if (meta.hasElevRange && d.elevation && typeof d.elevation === "object") {
            d.elevation = { bottom: targetLvl._source.elevation.bottom, top: targetLvl._source.elevation.top };
          }
          continue;
        }
        const srcLevels = srcDoc._source?.levels ?? [];
        if (srcLevels.length !== 1) continue;
        const srcLvlId = srcLevels[0];
        if (srcLvlId === targetLvl.id) continue;
        const delta = newBase - levelBaseElevation(scene, srcLvlId);
        d.levels = [targetLvl.id];
        if (!delta) continue;
        if (meta.hasElevRange && d.elevation && typeof d.elevation === "object") {
          if (Number.isFinite(d.elevation.bottom)) d.elevation.bottom += delta;
          if (Number.isFinite(d.elevation.top)) d.elevation.top += delta;
        } else if (meta.hasElev && Number.isFinite(Number(d.elevation))) {
          d.elevation = Number(d.elevation) + delta;
        }
      }
    });
  }
}

/* -------------------------------------------------------------------------- */
/*  Операции с этажами выделенных объектов (диалог и меню ui.placeables)       */
/* -------------------------------------------------------------------------- */

/** Показать диалог выбора целевого этажа для переноса или копирования списка документов. */
export async function promptTargetLevelAndRun(docName, docs, mode = "move") {
  const scene = canvas?.scene;
  const meta = LAYER_BY_DOC[docName];
  if (!scene || !meta || !docs?.length || !game.user?.isGM) return 0;
  const sorted = [...(scene.levels?.sorted ?? [])].toReversed();
  if (sorted.length < 2) return 0;
  const curId = canvas.level?.id;
  const defTarget = sorted.find(l => l.id !== curId)?.id ?? sorted[0]?.id;
  const options = sorted.map(l => `<option value="${l.id}" ${l.id === defTarget ? "selected" : ""}>${esc(l.name)}</option>`).join("");
  const titleMap = {
    move: `Перенести на этаж (${meta.label}: ${docs.length})`,
    copy: `Скопировать на этаж (${meta.label}: ${docs.length})`,
    add: `Добавить на этаж (${meta.label}: ${docs.length})`
  };
  const targetId = await DialogV2.wait({
    window: { title: titleMap[mode] ?? "Выбор этажа", icon: "fa-solid fa-elevator" },
    classes: ["vedmak", "vedmak-dialog", "vd-lvl-dlg"],
    position: { width: 390 },
    content: `<div class="vd-ld-head">
      <span class="vd-ld-ico"><i class="fa-solid fa-elevator"></i></span>
      <div class="vd-ld-htext"><b>${esc(meta.label)} · ${docs.length}</b><small>Выберите целевой этаж сцены</small></div>
    </div>
    <div class="vd-ld-body"><div class="vd-ld-panel">
      <label class="vd-ld-row"><span class="vd-ld-cap">Этаж</span><select name="level">${options}</select></label>
      <p class="vd-ld-note">Высота объектов будет автоматически сдвинута на разницу базовых высот этажей.</p>
    </div></div>`,
    buttons: [
      { action: "ok", label: mode === "copy" ? "Скопировать" : mode === "add" ? "Добавить" : "Перенести", default: true, callback: (_e, b) => b.form.elements.level.value },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!targetId || targetId === "cancel") return 0;
  const n = await moveDocumentsToLevel(scene, docName, docs, targetId, { mode });
  const lvlName = scene.levels.get(targetId)?.name ?? "";
  if (n) {
    const verb = mode === "copy" ? "Скопировано" : mode === "add" ? "Добавлено" : "Перенесено";
    ui.notifications.info(`${verb} на «${lvlName}» (${meta.short}): ${n}.`);
  }
  return n;
}

/** Окно пакетных операций с этажами для активного слоя (кнопка в #scene-controls). */
export async function openLayerLevelOpsDialog(layerName = null) {
  const scene = canvas?.scene;
  if (!game.user?.isGM || !canvas?.ready || !scene || scene.levels.size < 2) return;
  const name = layerName ?? ui.controls?.control?.name ?? "tokens";
  const meta = LAYER_BY_NAME[name];
  if (!meta) return;
  const layer = canvas[meta.layer ?? meta.name];
  const controlled = (layer?.controlled ?? []).map(p => p.document).filter(Boolean);
  const sorted = [...scene.levels.sorted].toReversed();
  const curId = canvas.level?.id;
  const defTarget = sorted.find(l => l.id !== curId)?.id ?? sorted[0]?.id;
  const targetOpts = sorted.map(l => `<option value="${l.id}" ${l.id === defTarget ? "selected" : ""}>${esc(l.name)}</option>`).join("");
  const curCount = countLayerDocsOnLevel(scene, meta.collection, curId, { includeAllLevels: false });

  const res = await DialogV2.wait({
    window: { title: `Этажи · ${meta.label}`, icon: "fa-solid fa-elevator" },
    classes: ["vedmak", "vedmak-dialog", "vd-lvl-dlg"],
    position: { width: 430 },
    content: `<div class="vd-ld-head">
      <span class="vd-ld-ico"><i class="${meta.icon}"></i></span>
      <div class="vd-ld-htext"><b>${esc(meta.label)}</b><small>Выделено: ${controlled.length} · На этаже «${esc(canvas.level?.name ?? "")}»: ${curCount}</small></div>
    </div>
    <div class="vd-ld-body"><div class="vd-ld-panel">
      <label class="vd-ld-row"><span class="vd-ld-cap">Операция</span>
        <select name="op">
          <option value="move" ${controlled.length ? "" : "disabled"}>Перенести выделенные на другой этаж</option>
          <option value="copy" ${controlled.length ? "" : "disabled"}>Скопировать выделенные на другой этаж</option>
          ${meta.singleLevel ? "" : `<option value="add" ${controlled.length ? "" : "disabled"}>Добавить выделенные ещё на этаж</option>`}
          ${meta.singleLevel ? "" : `<option value="all" ${controlled.length ? "" : "disabled"}>Назначить выделенные на все этажи</option>`}
          ${meta.singleLevel ? "" : `<option value="only" ${controlled.length ? "" : "disabled"}>Оставить выделенные только на текущем этаже</option>`}
          <option value="selectFloor" ${controlled.length ? "" : "selected"}>Выделить все объекты слоя на текущем этаже (${curCount})</option>
          <option value="pasteInPlace">Вставить из буфера на месте (Ctrl+Shift+V)</option>
        </select>
      </label>
      <label class="vd-ld-row"><span class="vd-ld-cap">Целевой этаж</span><select name="target">${targetOpts}</select></label>
    </div></div>`,
    buttons: [
      { action: "ok", label: "Выполнить", default: true, callback: (_e, b) => ({ op: b.form.elements.op.value, target: b.form.elements.target.value }) },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!res || res === "cancel") return;
  if (res.op === "selectFloor") {
    if (!layer) return;
    layer.releaseAll?.();
    let count = 0;
    for (const p of layer.placeables ?? []) {
      const d = p.document;
      const onFloor = meta.singleLevel ? tokenLevelId(d) === curId : (d.levels?.size > 0 && d.levels.has(curId));
      if (onFloor && typeof p.control === "function") {
        p.control({ releaseOthers: false });
        count++;
      }
    }
    ui.notifications.info(`Выделено объектов слоя «${meta.label}» на этаже: ${count}.`);
    return;
  }
  if (res.op === "pasteInPlace") return pasteInPlace();
  if (!controlled.length) return ui.notifications.warn("Сначала выделите объекты на слое.");
  const targetId = res.op === "only" ? curId : res.target;
  const n = await moveDocumentsToLevel(scene, meta.docName, controlled, targetId, { mode: res.op });
  if (n) ui.notifications.info(`Обработано объектов (${meta.short}): ${n}.`);
}

/* -------------------------------------------------------------------------- */
/*  #scene-controls: счётчики объектов по слоям и кнопки                       */
/* -------------------------------------------------------------------------- */

/** Обновить числовые бейджи на кнопках слоёв `#scene-controls` для текущего этажа. */
export function refreshLayerBadges() {
  const nav = document.getElementById("scene-controls");
  if (!nav) return;
  const show = game.user?.isGM && setting("sceneLayerBadges", true) && canvas?.ready && !!canvas.scene;
  const scene = canvas?.scene;
  const lvlId = canvas?.level?.id ?? null;
  for (const meta of SCENE_LAYERS) {
    const btn = nav.querySelector(`[data-control="${meta.name}"]`);
    if (!btn) continue;
    let badge = btn.querySelector(".vd-layer-cnt");
    if (!show) {
      badge?.remove();
      continue;
    }
    const onFloor = countLayerDocsOnLevel(scene, meta.collection, lvlId, { includeAllLevels: true });
    if (!onFloor) {
      badge?.remove();
      continue;
    }
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "vd-layer-cnt";
      btn.append(badge);
    }
    badge.textContent = onFloor > 99 ? "99+" : String(onFloor);
  }
}

function scheduleBadgeRefresh() {
  if (!game.user?.isGM) return;
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(() => {
    badgeTimer = null;
    refreshLayerBadges();
  }, 90);
}

/* -------------------------------------------------------------------------- */
/*  Улучшения нативной вкладки ui.placeables                                   */
/* -------------------------------------------------------------------------- */

function resolvePlaceableDoc(app, li, meta) {
  if (!li || !canvas?.scene) return null;
  if (typeof app?._getPlaceableFromElement === "function") {
    const d = app._getPlaceableFromElement(li);
    if (d) return d;
  }
  const id = li.dataset?.entryId ?? li.dataset?.documentId ?? li.closest?.("[data-entry-id]")?.dataset?.entryId;
  return id && meta ? canvas.scene[meta.collection]?.get(id) ?? null : null;
}

function enhancePlaceableTab(app, element) {
  const root = element instanceof HTMLElement ? element : element?.[0];
  const scene = canvas?.scene;
  const docName = app?.documentClass?.documentName;
  const meta = docName ? LAYER_BY_DOC[docName] : null;
  if (!root || !scene || !meta) return;

  // Перехват клика по записи с другого этажа (в ядре v14 _onClickEntry игнорирует !doc.rendered)
  if (!root.dataset.vdPlClick) {
    root.dataset.vdPlClick = "1";
    root.addEventListener("click", ev => {
      if (ev.target.closest("button")) return;
      const entry = ev.target.closest(".placeable-entry");
      if (!entry) return;
      const doc = resolvePlaceableDoc(app, entry, meta);
      if (doc && !doc.rendered) {
        ev.preventDefault();
        ev.stopPropagation();
        switchToDocument(doc, { activateLayer: false, control: true, pan: true });
      }
    }, true);
  }

  const multi = (scene.levels?.size ?? 0) > 1;
  const hasHidden = !!app.schema?.has?.("hidden");
  const hasLocked = !!app.schema?.has?.("locked");
  const isGM = !!game.user?.isGM;

  for (const li of root.querySelectorAll(".placeable-entry")) {
    const doc = resolvePlaceableDoc(app, li, meta);
    if (!doc) continue;

    // Метка этажа(ей) на многоуровневой сцене
    li.querySelector(".vd-pl-lvl")?.remove();
    if (multi) {
      const lbl = docLevelsLabel(doc, scene);
      if (lbl) {
        const span = document.createElement("span");
        span.className = `vd-pl-lvl${doc.rendered ? "" : " off"}`;
        span.textContent = lbl;
        span.dataset.tooltip = doc.rendered ? `Этаж: ${lbl}` : `Этаж: ${lbl} — щелчок переключит этаж и найдёт объект`;
        const host = li.querySelector(".entry-name, .document-name") ?? li;
        host.after ? host.after(span) : li.append(span);
      }
    }

    // Быстрые иконки скрытия/блокировки (только ведущий)
    li.querySelector(".vd-pl-quick")?.remove();
    if (isGM && (hasHidden || hasLocked)) {
      const box = document.createElement("span");
      box.className = "vd-pl-quick";
      if (hasHidden) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `vd-pl-qbtn${doc.hidden ? " on" : ""}`;
        b.innerHTML = `<i class="fa-solid ${doc.hidden ? "fa-eye-slash" : "fa-eye"}"></i>`;
        b.dataset.tooltip = doc.hidden ? "Скрыто (щелчок — показать)" : "Видимо (щелчок — скрыть)";
        b.addEventListener("click", ev => {
          ev.preventDefault();
          ev.stopPropagation();
          doc.update({ hidden: !doc.hidden });
        });
        box.append(b);
      }
      if (hasLocked) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `vd-pl-qbtn${doc.locked ? " on" : ""}`;
        b.innerHTML = `<i class="fa-solid ${doc.locked ? "fa-lock" : "fa-lock-open"}"></i>`;
        b.dataset.tooltip = doc.locked ? "Заблокировано (щелчок — разблокировать)" : "Разблокировано (щелчок — заблокировать)";
        b.addEventListener("click", ev => {
          ev.preventDefault();
          ev.stopPropagation();
          doc.update({ locked: !doc.locked });
        });
        box.append(b);
      }
      li.append(box);
    }
  }
}

function registerPlaceableContextHooks() {
  for (const meta of SCENE_LAYERS) {
    Hooks.on(`get${meta.docName}PlaceableContextOptions`, (app, options) => {
      if (!game.user?.isGM) return;
      const getDoc = li => resolvePlaceableDoc(app, li, meta);
      const isMulti = () => (canvas?.scene?.levels?.size ?? 0) > 1;
      options.push({
        label: "Перенести на этаж…",
        icon: "fa-solid fa-elevator",
        visible: li => isMulti() && !!getDoc(li),
        onClick: (_event, li) => { const d = getDoc(li); if (d) promptTargetLevelAndRun(meta.docName, [d], "move"); }
      });
      options.push({
        label: "Скопировать на этаж…",
        icon: "fa-solid fa-clone",
        visible: li => isMulti() && !!getDoc(li),
        onClick: (_event, li) => { const d = getDoc(li); if (d) promptTargetLevelAndRun(meta.docName, [d], "copy"); }
      });
      if (!meta.singleLevel) {
        options.push({
          label: "На все этажи",
          icon: "fa-solid fa-layer-group",
          visible: li => {
            const d = getDoc(li);
            return isMulti() && !!d && (d.levels?.size ?? 0) > 0;
          },
          onClick: (_event, li) => {
            const d = getDoc(li);
            if (d && canvas.scene) moveDocumentsToLevel(canvas.scene, meta.docName, [d], null, { mode: "all" });
          }
        });
        options.push({
          label: "Только на текущий этаж",
          icon: "fa-solid fa-bullseye",
          visible: li => {
            const d = getDoc(li);
            return isMulti() && !!d && !!canvas.level && (d.levels?.size !== 1 || !d.levels.has(canvas.level.id));
          },
          onClick: (_event, li) => {
            const d = getDoc(li);
            if (d && canvas.scene && canvas.level) {
              moveDocumentsToLevel(canvas.scene, meta.docName, [d], canvas.level.id, { mode: "only" });
            }
          }
        });
      }
    });
  }
}

/* -------------------------------------------------------------------------- */
/*  Регистрация горячих клавиш и хуков                                         */
/* -------------------------------------------------------------------------- */

function registerKeybindings() {
  const { CONTROL, ALT, SHIFT } = foundry.helpers.interaction.KeyboardManager.MODIFIER_KEYS;

  game.keybindings.register(SYSTEM_ID, "levelUp", {
    name: "Сцена: этаж выше",
    hint: "Переключить просмотр на следующий доступный этаж выше.",
    editable: [{ key: "BracketRight" }],
    onDown: () => { cycleLevel(1); return true; }
  });
  game.keybindings.register(SYSTEM_ID, "levelDown", {
    name: "Сцена: этаж ниже",
    hint: "Переключить просмотр на следующий доступный этаж ниже.",
    editable: [{ key: "BracketLeft" }],
    onDown: () => { cycleLevel(-1); return true; }
  });
  game.keybindings.register(SYSTEM_ID, "tokensLevelUp", {
    name: "Сцена: поднять выделенные токены на этаж выше",
    hint: "Переносит выделенные токены на соседний верхний этаж со сдвигом высоты (ведущий).",
    editable: [{ key: "BracketRight", modifiers: [SHIFT] }],
    restricted: true,
    onDown: () => { moveControlledTokensLevel(1); return true; }
  });
  game.keybindings.register(SYSTEM_ID, "tokensLevelDown", {
    name: "Сцена: опустить выделенные токены на этаж ниже",
    hint: "Переносит выделенные токены на соседний нижний этаж со сдвигом высоты (ведущий).",
    editable: [{ key: "BracketLeft", modifiers: [SHIFT] }],
    restricted: true,
    onDown: () => { moveControlledTokensLevel(-1); return true; }
  });
  game.keybindings.register(SYSTEM_ID, "toggleLastLayer", {
    name: "Слои: переключиться на предыдущий слой",
    hint: "Мгновенно возвращается на предыдущий использованный слой холста (ведущий).",
    editable: [{ key: "Tab", modifiers: [SHIFT] }],
    restricted: true,
    onDown: () => { toggleLastLayer(); return true; }
  });
  game.keybindings.register(SYSTEM_ID, "pasteInPlace", {
    name: "Слои: вставить на месте с учётом этажа",
    hint: "Вставляет скопированные объекты активного слоя в их исходные координаты (x, y) на текущем этаже со сдвигом высоты.",
    editable: [{ key: "KeyV", modifiers: [CONTROL, SHIFT] }],
    restricted: true,
    onDown: () => { pasteInPlace(); return true; }
  });
  game.keybindings.register(SYSTEM_ID, "openSceneStudio", {
    name: "Студия этажей и слоёв",
    hint: "Открыть или закрыть Студию этажей и слоёв сцены (ведущий).",
    editable: [{ key: "KeyL", modifiers: [SHIFT] }],
    restricted: true,
    onDown: () => { game.vedmak?.sceneStudio?.toggle?.(); return true; }
  });
  game.keybindings.register(SYSTEM_ID, "toggleOnionOverlay", {
    name: "Калька слоёв: включить / выключить",
    hint: "Быстро включает или скрывает PIXI-кальку неактивных слоёв и соседнего этажа (ведущий).",
    editable: [{ key: "KeyO", modifiers: [ALT] }],
    restricted: true,
    onDown: () => { game.vedmak?.sceneStudio?.onion?.toggle?.(); return true; }
  });
  game.keybindings.register(SYSTEM_ID, "toggleLos3D", {
    name: "3D-линейка прострела",
    hint: "Показать или скрыть 3D-луч прострела между выделенным токеном и целью (ведущий).",
    editable: [{ key: "KeyR", modifiers: [ALT] }],
    restricted: true,
    onDown: () => { game.vedmak?.sceneStudio?.los?.toggle?.(); return true; }
  });
  game.keybindings.register(SYSTEM_ID, "dropTokenFall", {
    name: "Сцена: сбросить выделенный токен вниз с падением",
    hint: "Переносит выделенный токен на нижний этаж с расчётом урона от падения по правилам Ведьмака (ведущий).",
    editable: [{ key: "BracketLeft", modifiers: [ALT, SHIFT] }],
    restricted: true,
    onDown: () => {
      const toks = (canvas?.tokens?.controlled ?? []).map(t => t.document).filter(Boolean);
      if (!toks.length) ui.notifications.info("Выделите токен, чтобы сбросить его на этаж ниже.");
      else toks.forEach(td => dropTokenToLowerLevel(td, { applyDamage: true, dc: 15, followView: toks.length === 1 }));
      return true;
    }
  });

  // 8 горячих клавиш прямого переключения слоёв (Ctrl+Alt+1..8)
  SCENE_LAYERS.forEach((meta, idx) => {
    const keyNum = idx + 1;
    game.keybindings.register(SYSTEM_ID, `layer_${meta.name}`, {
      name: `Слой ${keyNum}: ${meta.label}`,
      hint: `Активировать слой «${meta.label}» (ведущий).`,
      editable: [{ key: `Digit${keyNum}`, modifiers: [CONTROL, ALT] }],
      restricted: true,
      onDown: () => { activateSceneLayer(meta.name); return true; }
    });
  });
}

let registered = false;

/** Зарегистрировать все хоткеи, бейджи слоёв, гварды v14 и улучшения ui.placeables. */
export function registerSceneLayers() {
  if (registered) return;
  registered = true;

  registerKeybindings();
  registerSmartPasteHooks();
  registerPlaceableContextHooks();

  Hooks.on("getSceneControlButtons", controls => {
    if (!game.user?.isGM) return;
    if (controls.tokens?.tools) {
      controls.tokens.tools.vedmakLos3D = {
        name: "vedmakLos3D",
        title: "3D-линейка прострела (Alt+R)",
        icon: "fa-solid fa-crosshairs",
        order: 96,
        button: true,
        visible: true,
        onChange: () => game.vedmak?.sceneStudio?.los?.toggle?.()
      };
    }
    const multi = (canvas?.scene?.levels?.size ?? 0) > 1;
    for (const meta of SCENE_LAYERS) {
      const ctrl = controls[meta.name];
      if (!ctrl?.tools) continue;
      ctrl.tools.vedmakOnionToggle = {
        name: "vedmakOnionToggle",
        title: "Калька слоёв (Alt+O)",
        icon: "fa-solid fa-clone",
        order: 97,
        button: true,
        visible: true,
        onChange: () => game.vedmak?.sceneStudio?.onion?.toggle?.()
      };
      ctrl.tools.vedmakSceneStudio = {
        name: "vedmakSceneStudio",
        title: "Мастерская сцен и этажей (Shift+L)",
        icon: "fa-solid fa-layer-group",
        order: 98,
        button: true,
        visible: true,
        onChange: () => game.vedmak?.sceneStudio?.toggle?.()
      };
      if (multi) {
        ctrl.tools.vedmakLevelOps = {
          name: "vedmakLevelOps",
          title: `Операции с этажами (${meta.label})`,
          icon: "fa-solid fa-elevator",
          order: 99,
          button: true,
          visible: true,
          onChange: () => openLayerLevelOpsDialog(meta.name)
        };
      }
    }
  });

  Hooks.on("renderSceneControls", () => {
    const active = ui.controls?.control?.name;
    if (active && LAYER_BY_NAME[active] && active !== currentLayer) {
      previousLayer = currentLayer;
      currentLayer = active;
    }
    refreshLayerBadges();
  });

  let lastCanvasSceneId = null;
  let lastCanvasLevelId = null;
  let floorBannerTimer = null;

  function showFloorBanner(scene, level) {
    if (!setting("floorTransitionBanner", true) || !scene || !level || (scene.levels?.size ?? 0) <= 1) return;
    document.querySelector(".vd-floor-banner")?.remove();
    clearTimeout(floorBannerTimer);
    const range = formatElevationRange(level, scene.grid?.units || "");
    const indoor = isIndoorLevel(scene, level.id);
    const el = document.createElement("div");
    el.className = "vd-floor-banner";
    el.innerHTML = `<i class="fa-solid ${indoor ? "fa-house-chimney" : "fa-layer-group"}"></i>
      <b>${esc(level.name || "Этаж")}</b>
      ${range ? `<span>${esc(range)}</span>` : ""}`;
    document.body.append(el);
    requestAnimationFrame(() => el.classList.add("in"));
    floorBannerTimer = setTimeout(() => {
      el.classList.remove("in");
      setTimeout(() => el.remove(), 320);
    }, 1500);
  }

  Hooks.on("canvasReady", () => {
    scheduleBadgeRefresh();
    syncPaletteToLevel();
    const sc = canvas?.scene;
    const lv = canvas?.level;
    if (sc && lv && sc.id === lastCanvasSceneId && lv.id !== lastCanvasLevelId) {
      showFloorBanner(sc, lv);
    }
    lastCanvasSceneId = sc?.id ?? null;
    lastCanvasLevelId = lv?.id ?? null;
  });

  // Кросс-этажные пинги: Foundry v14 отбрасывает ping, если отправитель на другом этаже — показываем кликабельную плашку
  let crossPingTimer = null;
  function showCrossFloorPing({ user, scene, level, x, y, pull }) {
    document.querySelector(".vd-xping-toast")?.remove();
    clearTimeout(crossPingTimer);
    const el = document.createElement("div");
    el.className = "vd-xping-toast";
    el.innerHTML = `<span class="vd-xping-dot" style="--pip:${esc(user.color?.css || "#c9a352")}"></span>
      <span class="vd-xping-txt"><b>${esc(user.name)}</b> ${pull ? "зовёт" : "пингует"} на этаже «${esc(level.name || "Этаж")}»</span>
      <button type="button" class="vd-xping-go">Перейти</button>
      <button type="button" class="vd-xping-x" aria-label="Закрыть">×</button>`;
    el.querySelector(".vd-xping-go")?.addEventListener("click", async () => {
      el.remove();
      await scene.view({ level: level.id });
      await waitCanvasReady(5000, { sceneId: scene.id, levelId: level.id });
      await canvas.animatePan({ x, y, duration: 320 });
      canvas.controls?.drawPing?.({ x, y }, { user });
    });
    el.querySelector(".vd-xping-x")?.addEventListener("click", () => el.remove());
    document.body.append(el);
    crossPingTimer = setTimeout(() => el.remove(), 6500);
  }

  const bindUserActivity = () => {
    game.socket?.on("userActivity", async (userId, data) => {
      try {
        if (!data?.ping || !data?.cursor || !canvas?.ready || !canvas.scene) return;
        if (userId === game.user?.id) return;
        const scene = canvas.scene;
        if (data.ping.scene !== scene.id || (scene.levels?.size ?? 0) <= 1) return;
        const sender = game.users.get(userId);
        if (!sender || !sender.viewedLevel || sender.viewedLevel === canvas.level?.id) return;
        const targetLvl = scene.levels.get(sender.viewedLevel);
        if (!targetLvl) return;
        if (!game.user.isGM) {
          const avail = Array.from(scene.availableLevels ?? []);
          if (!avail.some(l => l.id === targetLvl.id)) return;
          if (data.ping.pull && sender.isGM) {
            await scene.view({ level: targetLvl.id });
            await waitCanvasReady(5000, { sceneId: scene.id, levelId: targetLvl.id });
            await canvas.animatePan({ x: data.cursor.x, y: data.cursor.y, scale: data.ping.zoom, duration: 350 });
            canvas.controls?.drawPing?.(data.cursor, { user: sender, style: data.ping.style });
            return;
          }
        }
        showCrossFloorPing({ user: sender, scene, level: targetLvl, x: data.cursor.x, y: data.cursor.y, pull: !!data.ping.pull });
      } catch { /* ignore */ }
    });
  };
  if (game.ready) bindUserActivity();
  else Hooks.once("ready", bindUserActivity);

  // Сокет притягивания камеры от ведущего (Закладки камеры в Мастерской сцен)
  registerBroadcast("cameraPull", async (data, senderId) => {
    if (!game.users.get(senderId)?.isGM) return;
    if (!data?.sceneId) return;
    const scene = game.scenes.get(data.sceneId);
    if (!scene) return;
    if (!game.user.isGM && !scene.visible) return;
    const levelId = data.levelId && scene.levels?.has(data.levelId) ? data.levelId : null;
    if (levelId && !game.user.isGM) {
      const avail = Array.from(scene.availableLevels ?? []);
      if (avail.length && !avail.some(l => l.id === levelId)) return;
    }
    const needSwitch = canvas?.scene?.id !== scene.id || (levelId && canvas?.level?.id !== levelId);
    if (needSwitch) {
      const viewOpts = levelId ? { level: levelId } : {};
      if (data.transition?.type) viewOpts.transition = data.transition;
      await scene.view(viewOpts);
      await waitCanvasReady(6000, { sceneId: scene.id, levelId });
    }
    if (canvas?.ready && canvas.scene?.id === scene.id && Number.isFinite(data.x) && Number.isFinite(data.y)) {
      const panOpts = { x: data.x, y: data.y, duration: Math.max(150, Math.min(2000, Number(data.duration) || 480)) };
      if (Number.isFinite(data.scale) && data.scale > 0.1 && data.scale < 4) panOpts.scale = data.scale;
      await canvas.animatePan(panOpts);
      if (data.ping) {
        const sender = game.users.get(senderId);
        canvas.controls?.drawPing?.({ x: data.x, y: data.y }, { user: sender });
      }
    }
  });

  for (const meta of SCENE_LAYERS) {
    for (const prefix of ["create", "update", "delete"]) {
      Hooks.on(`${prefix}${meta.docName}`, doc => {
        if (doc?.parent?.id === canvas?.scene?.id) scheduleBadgeRefresh();
      });
    }
  }

  Hooks.on("renderApplicationV2", decoratePaletteWindow);
  Hooks.on("renderPlaceableTab", enhancePlaceableTab);
}
