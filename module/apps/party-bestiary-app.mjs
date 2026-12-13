// Окно «Бестиарий отряда» (Codex, PLAN 4.363): доступно и игрокам, и ведущему.
// Игроки читают открытые «Слухи» и «Ведьмачьи знания» (слабости, масла, знаки, трофеи) и ведут общие заметки;
// ведущий добавляет чудовищ с холста/из Бестиария и переключает уровни раскрытия в 1 клик.

import { SYSTEM_ID, esc, cleanHtml, compareRu, normName, refuse } from "../util.mjs";
import { MONSTER_CLASSES } from "../data/actor/monster.mjs";
import { isAway } from "../config/containers.mjs";
import {
  listBestiaryEntries, getBestiaryEntry, unlockBestiaryEntry, partyBestiaryOp
} from "../campaign/party-bestiary.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

/** Найти персонажа текущего игрока (выделенный токен → закреплённый персонаж → первый свой). */
function resolveBestiaryActor() {
  const controlled = canvas?.tokens?.controlled?.find(t => t.actor?.type === "character" && t.actor.isOwner)?.actor;
  if (controlled) return controlled;
  if (game.user?.character?.type === "character" && game.user.character.isOwner) return game.user.character;
  return game.actors?.find(a => a.type === "character" && a.isOwner) ?? null;
}

/** Проверить переносимые (`!isAway`) масла и бомбы персонажа против подсказок записи бестиария. */
function matchOwnedAlchemy(actor, entry) {
  if (!actor || !entry) return { ownedOil: null, ownedBombs: [] };
  const carried = (actor.itemTypes.alchemical ?? []).filter(i =>
    (Number(i.system?.quantity) || 0) > 0 && !i.system?.applied && !isAway(i, actor)
  );
  const oilHint = normName(entry.oilHint ?? "");
  const clsNorm = normName(entry.classLabel ?? "");
  const oilTokens = oilHint.split(/[\s,.;:/()]+/).filter(w => w.length >= 4 && w !== "масло" && w !== "против");
  const oilItem = carried.find(i => {
    if (i.system.kind !== "oil" && i.system.use?.action !== "oil") return false;
    const nm = normName(i.name);
    const tgt = normName(i.system.oilTarget ?? "");
    if (oilHint && (nm.includes(oilHint) || oilHint.includes(nm))) return true;
    if (clsNorm && tgt && (tgt.includes(clsNorm) || clsNorm.includes(tgt))) return true;
    return oilTokens.some(tok => nm.includes(tok) || (tgt && tgt.includes(tok)));
  });

  const bombTokens = String(entry.bombHint ?? "")
    .split(/[,;/•·]+/)
    .map(s => normName(s))
    .filter(s => s.length >= 3);
  const ownedBombs = [];
  if (bombTokens.length) {
    for (const i of carried) {
      if (i.system.kind !== "bomb" && i.system.use?.action !== "throw") continue;
      const nm = normName(i.name);
      if (bombTokens.some(tok => nm.includes(tok) || tok.includes(nm))) {
        ownedBombs.push({ id: i.id, name: i.name, qty: Number(i.system.quantity) || 1 });
      }
    }
  }
  return {
    ownedOil: oilItem ? { id: oilItem.id, name: oilItem.name, qty: Number(oilItem.system.quantity) || 1 } : null,
    ownedBombs
  };
}

export class PartyBestiaryApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-party-bestiary",
    classes: ["vedmak", "vd-tool-win", "vd-party-bestiary"],
    window: { title: "Бестиарий отряда", icon: "fa-solid fa-book-skull", resizable: true },
    position: { width: 860, height: 660 },
    actions: {
      selectEntry: PartyBestiaryApp.#onSelectEntry,
      setClassFilter: PartyBestiaryApp.#onSetClassFilter,
      addFromToken: PartyBestiaryApp.#onAddFromToken,
      addFromPack: PartyBestiaryApp.#onAddFromPack,
      toggleUnlock: PartyBestiaryApp.#onToggleUnlock,
      deleteEntry: PartyBestiaryApp.#onDeleteEntry,
      saveNote: PartyBestiaryApp.#onSaveNote,
      applyBestiaryOil: PartyBestiaryApp.#onApplyBestiaryOil,
      rollMonsterLore: PartyBestiaryApp.#onRollMonsterLore
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/party-bestiary.hbs", scrollable: [".vd-pb-list", ".vd-pb-detail"] }
  };

  selectedKey = "";
  classFilter = "";
  searchText = "";

  static open({ key = "" } = {}) {
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    const app = existing ?? new this();
    if (key) app.selectedKey = key;
    app.render({ force: true });
    if (app.rendered) app.bringToFront?.();
    return app;
  }

  static refresh() {
    const app = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (!app?.rendered) return;
    const active = document.activeElement;
    if (active && app.element?.contains(active) && active.matches?.("input, textarea")) return;
    app.render();
  }

  async _prepareContext() {
    const gm = Boolean(game.user?.isGM);
    const canEdit = gm;
    const all = listBestiaryEntries({ includeHiddenForGM: true });
    const playerActor = resolveBestiaryActor();

    // Фильтр по классу применяется к списку; текстовый поиск работает мгновенно по DOM без перерисовки (PLAN 4.366)
    const byClass = this.classFilter ? all.filter(e => e.monsterClass === this.classFilter) : all;

    if (!byClass.some(e => e.key === this.selectedKey)) {
      this.selectedKey = byClass[0]?.key ?? all[0]?.key ?? "";
    }
    const active = all.find(e => e.key === this.selectedKey) ?? null;

    const classCounts = new Map();
    for (const e of all) classCounts.set(e.monsterClass, (classCounts.get(e.monsterClass) || 0) + 1);
    const classes = [
      { key: "", label: `Все (${all.length})`, active: !this.classFilter },
      ...Object.entries(MONSTER_CLASSES)
        .filter(([k]) => classCounts.has(k))
        .map(([k, label]) => ({ key: k, label: `${label} (${classCounts.get(k)})`, active: k === this.classFilter }))
    ];

    const isCommonOpen = e => canEdit || Boolean(e.commonUnlocked || e.basicUnlocked);
    const isWitcherOpen = e => canEdit || Boolean(e.witcherUnlocked);

    const activeShowCommon = active ? isCommonOpen(active) : false;
    const activeShowWitcher = active ? isWitcherOpen(active) : false;
    const owned = active && activeShowWitcher ? matchOwnedAlchemy(playerActor, active) : { ownedOil: null, ownedBombs: [] };
    const TextEditorImpl = foundry.applications?.ux?.TextEditor?.implementation ?? TextEditor;
    const enrichLore = async raw => {
      const cleaned = cleanHtml(String(raw ?? "").trim());
      if (!cleaned) return "";
      return typeof TextEditorImpl?.enrichHTML === "function"
        ? TextEditorImpl.enrichHTML(cleaned, { secrets: canEdit })
        : cleaned;
    };
    const activeCommonHtml = active && activeShowCommon ? await enrichLore(active.commonHtml) : "";
    const activeWitcherHtml = active && activeShowWitcher ? await enrichLore(active.witcherHtml) : "";

    return {
      gm,
      canEdit,
      hasPlayerActor: Boolean(playerActor),
      playerActorName: playerActor?.name ?? "",
      searchText: this.searchText,
      classes,
      entries: byClass.map(e => {
        const commonOpen = isCommonOpen(e);
        const witcherOpen = isWitcherOpen(e);
        // Анти-спойлер: ареал и подсказка масла индексируются в поиске только при открытом уровне знаний
        const search = normName([
          e.name,
          e.classLabel,
          commonOpen ? (e.habitat ?? "") : "",
          witcherOpen ? (e.oilHint ?? "") : "",
          witcherOpen ? (e.bombHint ?? "") : ""
        ].filter(Boolean).join(" "));
        const rowOwned = witcherOpen && playerActor ? matchOwnedAlchemy(playerActor, e) : null;
        return {
          ...e,
          search,
          selected: e.key === this.selectedKey,
          hidden: !e.commonUnlocked && !e.witcherUnlocked,
          hasOwnedPrep: Boolean(rowOwned?.ownedOil || rowOwned?.ownedBombs?.length)
        };
      }),
      active: active ? {
        ...active,
        canEdit,
        commonHtml: activeCommonHtml,
        witcherHtml: activeWitcherHtml,
        showCommon: activeShowCommon,
        showWitcher: activeShowWitcher,
        ownedOil: owned.ownedOil,
        ownedBombs: owned.ownedBombs
      } : null,
      totalCount: all.length
    };
  }

  #applyDomSearch() {
    const el = this.element;
    if (!el) return;
    const q = normName(this.searchText ?? "");
    let shown = 0;
    const rows = el.querySelectorAll(".vd-pb-row[data-search]");
    for (const row of rows) {
      const hit = !q || (row.dataset.search ?? "").includes(q);
      row.hidden = !hit;
      if (hit) shown++;
    }
    const emptyEl = el.querySelector("[data-pb-search-empty]");
    if (emptyEl) emptyEl.hidden = !q || shown > 0 || rows.length === 0;
  }

  _onRender() {
    const el = this.element;
    if (!el) return;
    const search = el.querySelector('input[name="pbSearch"]');
    if (search) {
      if (search.value !== this.searchText) search.value = this.searchText;
      search.addEventListener("input", () => {
        this.searchText = search.value;
        this.#applyDomSearch();
      });
    }
    if (this.searchText.trim()) this.#applyDomSearch();
  }

  static #onSelectEntry(_ev, target) {
    this.selectedKey = target.dataset.key || "";
    this.render();
  }

  static #onSetClassFilter(_ev, target) {
    this.classFilter = target.dataset.cls || "";
    this.render();
  }

  static async #onAddFromToken() {
    if (!game.user?.isGM) return refuse("Добавлять записи может только ведущий.");
    const tok = canvas?.tokens?.controlled?.find(t => t.actor?.type === "monster")
      ?? [...(game.user.targets ?? [])].find(t => t.actor?.type === "monster");
    if (!tok?.actor) return ui.notifications.warn("Выделите токен чудовища на сцене.");
    const entry = await unlockBestiaryEntry(tok.actor, "both", { encounteredDelta: 1, notify: true });
    if (entry) { this.selectedKey = entry.key; this.render(); }
  }

  static async #onAddFromPack() {
    if (!game.user?.isGM) return refuse("Добавлять записи может только ведущий.");
    const pack = game.packs.get("vedmak.bestiary");
    const worldMons = game.actors.filter(a => a.type === "monster" && !a.system?.isHumanoid);
    const choices = worldMons.map(a => ({ uuid: a.uuid, name: `${a.name} (мир)` }));
    if (pack) {
      const idx = await pack.getIndex({ fields: ["system.monsterClass"] });
      for (const e of idx) {
        if (e.system?.monsterClass === "humanoid") continue;
        choices.push({ uuid: e.uuid, name: e.name });
      }
    }
    choices.sort((a, b) => compareRu(a.name, b.name));
    if (!choices.length) return ui.notifications.warn("Нет чудовищ в Бестиарии.");

    const opts = choices.map(c => `<option value="${esc(c.uuid)}">${esc(c.name)}</option>`).join("");
    const picked = await DialogV2.wait({
      window: { title: "Добавить в Бестиарий отряда", icon: "fa-solid fa-book-skull" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 460 },
      content: `<div class="form-group"><label>Чудовище</label><select name="uuid">${opts}</select></div>
        <div class="form-group"><label>Уровень раскрытия игрокам</label>
          <select name="kind">
            <option value="common">Народные поверья (слухи)</option>
            <option value="witcher">Ведьмачьи знания (слабости и тактика)</option>
            <option value="both" selected>Оба уровня сразу</option>
          </select>
        </div>`,
      buttons: [
        { action: "add", label: "Открыть в Бестиарии", default: true, callback: (_e, btn) => ({ uuid: btn.form.elements.uuid.value, kind: btn.form.elements.kind.value }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const doc = await fromUuid(picked.uuid);
    if (!doc) return;
    const entry = await unlockBestiaryEntry(doc, picked.kind, { notify: true });
    if (entry) { this.selectedKey = entry.key; this.render(); }
  }

  static async #onToggleUnlock(_ev, target) {
    if (!game.user?.isGM) return;
    const key = target.dataset.key;
    const field = target.dataset.field;
    const cur = getBestiaryEntry(key);
    if (!cur) return;
    await partyBestiaryOp({ op: "toggle", key, field, value: !cur[field] });
    this.render();
  }

  static async #onDeleteEntry(_ev, target) {
    if (!game.user?.isGM) return;
    const key = target.dataset.key;
    const ok = await DialogV2.confirm({
      window: { title: "Удалить запись Бестиария" },
      classes: ["vedmak", "vedmak-dialog"],
      content: "<p>Удалить эту запись из Бестиария отряда?</p>",
      rejectClose: false
    });
    if (!ok) return;
    await partyBestiaryOp({ op: "delete", key });
    if (this.selectedKey === key) this.selectedKey = "";
    this.render();
  }

  static async #onSaveNote(_ev, target) {
    const key = target.dataset.key || this.selectedKey;
    const ta = this.element?.querySelector('textarea[name="partyNotes"]');
    if (!key || !ta) return;
    await partyBestiaryOp({ op: "setNote", key, note: ta.value });
    ui.notifications.info("Заметки отряда в Бестиарии сохранены.");
  }

  /** Нанести имеющееся у персонажа масло в 1 клик прямо из карточки бестиария (PLAN 4.366). */
  static async #onApplyBestiaryOil(_ev, target) {
    const actor = resolveBestiaryActor();
    if (!actor) return ui.notifications.warn("Выберите персонажа или выделите его токен на сцене.");
    const item = actor.items.get(target.dataset.itemId);
    if (!item || isAway(item, actor)) return ui.notifications.warn("Масло не найдено в переносимом инвентаре.");
    const { useAlchemical } = await import("../crafting/alchemy.mjs");
    await useAlchemical(actor, item);
  }

  /** Быстрая проверка «Монстрологии» (Чудовищеведения) на закрытой записи бестиария (PLAN 4.366). */
  static async #onRollMonsterLore(event) {
    const actor = resolveBestiaryActor();
    if (!actor) return ui.notifications.warn("Выберите персонажа или выделите его токен на сцене.");
    await actor.rollSkill("monsterLore", { skipDialog: event.shiftKey });
  }
}
