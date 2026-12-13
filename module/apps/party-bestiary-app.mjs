// Окно «Бестиарий отряда» (Codex, PLAN 4.363): доступно и игрокам, и ведущему.
// Игроки читают открытые «Слухи» и «Ведьмачьи знания» (слабости, масла, знаки, трофеи) и ведут общие заметки;
// ведущий добавляет чудовищ с холста/из Бестиария и переключает уровни раскрытия в 1 клик.

import { SYSTEM_ID, esc, compareRu, refuse } from "../util.mjs";
import { MONSTER_CLASSES } from "../data/actor/monster.mjs";
import {
  listBestiaryEntries, getBestiaryEntry, unlockBestiaryEntry, partyBestiaryOp
} from "../campaign/party-bestiary.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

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
      saveNote: PartyBestiaryApp.#onSaveNote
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
    const all = listBestiaryEntries({ includeHiddenForGM: true });
    const q = this.searchText.trim().toLowerCase();

    const filtered = all.filter(e => {
      if (this.classFilter && e.monsterClass !== this.classFilter) return false;
      if (q && !`${e.name} ${e.classLabel} ${e.habitat} ${e.oilHint}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (!filtered.some(e => e.key === this.selectedKey)) {
      this.selectedKey = filtered[0]?.key ?? all[0]?.key ?? "";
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

    return {
      gm,
      searchText: this.searchText,
      classes,
      entries: filtered.map(e => ({
        ...e,
        selected: e.key === this.selectedKey,
        hidden: !e.commonUnlocked && !e.witcherUnlocked
      })),
      active: active ? {
        ...active,
        showCommon: gm || active.commonUnlocked,
        showWitcher: gm || active.witcherUnlocked
      } : null,
      totalCount: all.length
    };
  }

  _onRender() {
    const el = this.element;
    if (!el) return;
    const search = el.querySelector('input[name="pbSearch"]');
    if (search) {
      let timer = null;
      search.addEventListener("input", () => {
        this.searchText = search.value;
        clearTimeout(timer);
        timer = setTimeout(() => {
          const pos = search.selectionStart;
          this.render().then(() => {
            const fresh = this.element?.querySelector('input[name="pbSearch"]');
            if (fresh) { fresh.focus(); fresh.setSelectionRange?.(pos, pos); }
          });
        }, 160);
      });
    }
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
}
