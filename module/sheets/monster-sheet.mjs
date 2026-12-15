// Лист чудовища (бестиарий, корник стр. 267–313).

import { VedmakActorSheet } from "./actor-sheet-base.mjs";
import { MONSTER_CLASSES, THREAT_COMPLEXITY, THREAT_DIFFICULTY, MATERIAL_WEAKNESS, ABILITY_KINDS } from "../data/actor/monster.mjs";
import { BODY_TYPES, RESIST_KEYS, SIZE_MODS, ANATOMY_TYPES, critTailsWingsEnabled } from "../config/combat.mjs";
import { currencyForName, lootCoins } from "../character/money.mjs";
import { asGM } from "../core/sockets.mjs";
import { traitSummary } from "../combat/monster-traits.mjs";
import { professionContext, enrichProfessionContext, swapBranch } from "./profession-context.mjs";
import { setAbilityValue } from "../character/advancement.mjs";
import { prepareCombatContext } from "./base/combat-context.mjs";
import { applySignPick } from "./base/gear-magic-context.mjs";
import { applyCraftSearch } from "./character/craft-context.mjs";
import { normName, cleanHtml, setting } from "../util.mjs";
import { toggleActorHiddenName, displayActorName, postCard } from "../combat/common.mjs";
import { abilityText, plainFromHtml } from "./ability-text.mjs";

/** Списки объектов на форме (name="system.abilities.0.name") — собираются обратно в массивы. */
const OBJECT_ARRAYS = ["abilities", "loot"];

/**
 * Ссылка на документ — такая же, как из @UUID[…]{…}: щелчок открывает, мышью тянется на лист.
 * Строится сразу, без обогащения HTML. Для компендиума нужны data-pack и data-type — по ним Foundry
 * собирает данные перетаскивания.
 */
function contentLink(uuid, name) {
  const esc = foundry.utils.escapeHTML;
  const m = uuid.match(/^Compendium\.([^.]+\.[^.]+)\.(\w+)\.([^.]+)$/);
  const type = m?.[2] ?? uuid.split(".")[0];
  const pack = m ? ` data-pack="${esc(m[1])}" data-type="${esc(type)}" data-id="${esc(m[3])}"` : "";
  const icon = CONFIG[type]?.sidebarIcon ?? "fa-solid fa-link";
  return `<a class="content-link" draggable="true" data-link data-uuid="${esc(uuid)}"${pack}><i class="${icon}"></i>${esc(name)}</a>`;
}

const ROW_TEMPLATES = {
  abilities: { name: "Новая способность", kind: "ability", description: "" },
  loot: { name: "", quantity: "1", uuid: "", taken: false }
};

export class MonsterSheet extends VedmakActorSheet {

  static DEFAULT_OPTIONS = {
    classes: ["monster"],
    position: { width: 900, height: 800 },
    actions: {
      rowAdd: MonsterSheet.#onRowAdd,
      rowDelete: MonsterSheet.#onRowDelete,
      toggleAbilityEdit: MonsterSheet.#onToggleAbilityEdit,
      abilityPost: MonsterSheet.#onAbilityPost,
      lootCoins: MonsterSheet.#onLootCoins,
      lootReset: MonsterSheet.#onLootReset,
      harvestAllLoot: MonsterSheet.#onHarvestAllLoot,
      resetAllLoot: MonsterSheet.#onResetAllLoot,
      askLoreCheck: MonsterSheet.#onAskLoreCheck,
      rollDefining: MonsterSheet.#onRollDefining,
      rollAbility: MonsterSheet.#onRollAbility,
      swapBranch: MonsterSheet.#onSwapBranch,
      toggleCombatView: MonsterSheet.#onToggleCombatView,
      quickVital: MonsterSheet.#onQuickVital,
      toggleHiddenName: MonsterSheet.#onToggleHiddenName,
      spotlightArt: MonsterSheet.#onSpotlightArt
    }
  };

  /** Способности и добыча: просмотр или правка (состояние окна). */
  editAbilities = false;
  /** Компактный одноэкранный «Боевой вид» ГМа (состояние окна). */
  combatView = false;

  constructor(options = {}) {
    super(options);
    this.combatView = options.combatView !== undefined
      ? Boolean(options.combatView)
      : Boolean(setting("monsterDefaultCombatView", false));
  }
  /** Живой DOM-поиск на вкладках Атаки/Снаряжение, Ремесло и Магия (переживает перерисовку). */
  _tabSearch = { gear: "", craft: "", magic: "" };

  static PARTS = {
    header:  { template: "systems/vedmak/templates/actor/monster-header.hbs" },
    tabs:    { template: "templates/generic/tab-navigation.hbs" },
    stats:   { template: "systems/vedmak/templates/actor/monster-stats.hbs", scrollable: [""] },
    combat:  { template: "systems/vedmak/templates/actor/tab-combat.hbs", scrollable: [""] },
    skills:  { template: "systems/vedmak/templates/actor/tab-skills.hbs", scrollable: [""] },
    gear:    { template: "systems/vedmak/templates/actor/tab-gear.hbs", scrollable: [""] },
    craft:   { template: "systems/vedmak/templates/actor/tab-craft.hbs", scrollable: [""] },
    magic:   { template: "systems/vedmak/templates/actor/tab-magic.hbs", scrollable: [""] },
    lore:    { template: "systems/vedmak/templates/actor/monster-lore.hbs", scrollable: [""] },
    effects: { template: "systems/vedmak/templates/actor/tab-effects.hbs", scrollable: [""] }
  };

  static TABS = {
    primary: {
      tabs: [
        { id: "stats",   label: "Параметры" },
        { id: "combat",  label: "Бой" },
        { id: "skills",  label: "Навыки" },
        { id: "gear",    label: "Атаки" },
        { id: "craft",   label: "Ремесло" },
        { id: "magic",   label: "Магия" },
        { id: "lore",    label: "Знания" },
        { id: "effects", label: "Эффекты" }
      ],
      initial: "stats"
    },
    // Подвкладки «Навыков» (PLAN 4.259): навыки и профессия НИП — как у персонажа
    skills: {
      tabs: [
        { id: "list", label: "Навыки" },
        { id: "profession", label: "Профессия" }
      ],
      initial: "list"
    },
    // Подвкладки «Боя»: обычный бой, боевые приёмы (хоумрул, только у гуманоида) и словесная дуэль — как у персонажа
    combat: {
      tabs: [
        { id: "fight",      label: "Бой" },
        { id: "techniques", label: "Приёмы" },
        { id: "social",     label: "Социальный бой" }
      ],
      initial: "fight"
    },
    // Подвкладки «Ремесла» (только у гуманоида, PLAN 4.358)
    craft: {
      tabs: [
        { id: "alchemy",      label: "Алхимия" },
        { id: "recipes",      label: "Чертежи и формулы" },
        { id: "components",   label: "Компоненты" },
        { id: "enhancements", label: "Усиления" }
      ],
      initial: "alchemy"
    }
  };

  /** У чудовищ по умолчанию видны только изученные навыки. */
  trainedOnly = true;

  /** Если гуманоида перевели обратно в чудовище на вкладке «Ремесло» — вернуть на «Параметры». */
  _configureRenderOptions(options) {
    if (this.tabGroups.primary === "craft" && !this.actor.system.isHumanoid) this.tabGroups.primary = "stats";
    super._configureRenderOptions(options);
    if (!this.actor.system.isHumanoid && Array.isArray(options.parts)) {
      options.parts = options.parts.filter(p => p !== "craft");
    }
  }

  /** У гуманоида вкладка «Атаки» — «Снаряжение» и открыто «Ремесло»; у чудовищ «Ремесла» нет (PLAN 4.358). */
  _prepareTabs(group) {
    const tabs = super._prepareTabs(group);
    if (group === "primary" && tabs) {
      if (this.actor.system.isHumanoid) {
        if (tabs.gear) tabs.gear.label = "Снаряжение";
      } else {
        delete tabs.craft;
      }
    }
    return tabs;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const system = this.actor.system;
    // Право «Ограниченный»: только то, что видно глазами. Класс, описание, поверья и ведьмачьи знания
    // открывает проверка Образования или Монстрологии против СЛ — их говорит ведущий, а не лист
    if (context.limited) {
      context.limitedFacts = [["Рост", system.info.height], ["Вес", system.info.weight]]
        .filter(([, value]) => value).map(([label, value]) => ({ label, value }));
      context.limitedHint = "Что известно о таком существе, ведущий расскажет после проверки знаний.";
      // Заметки для игроков — то, что ведущий уже открыл
      if (system.playerNotes) context.limitedNotes = await this.enrich(system.playerNotes);
      return context;
    }
    // Две группы вкладок (с 4.42 — ещё подвкладки «Боя»): Foundry сам готовит вкладки, только когда группа одна
    context.tabs = this._prepareTabs("primary");
    Object.assign(context, {
      monsterClasses: MONSTER_CLASSES,
      threatComplexity: THREAT_COMPLEXITY,
      threatDifficulty: THREAT_DIFFICULTY,
      bodyTypes: BODY_TYPES,
      critTailsWings: critTailsWingsEnabled(),
      anatomyTypes: ANATOMY_TYPES,
      effectiveAnatomyLabel: ANATOMY_TYPES[system.effectiveAnatomy] ?? "",
      sizes: Object.fromEntries(Object.entries(SIZE_MODS).map(([k, v]) => [k, v.label])),
      weaknesses: MATERIAL_WEAKNESS,
      resistKeys: RESIST_KEYS,
      weaknessNow: { silver: "серебро", meteorite: "метеоритная сталь" }[system.weakness] ?? "нет"
    });
    context.stats = context.stats.filter(s => s.key !== "luck");
    context.editAbilities = this.editAbilities;
    context.combatView = this.combatView;
    context.hiddenName = String(this.actor.getFlag("vedmak", "hiddenName") ?? "");
    context.isGM = Boolean(game.user?.isGM);
    return context;
  }

  /**
   * Обогащённый HTML и тяжёлый контекст — только вкладке, которая их показывает.
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if (context.limited) return context;
    const system = this.actor.system;
    if (partId === "skills") {
      context.prof = await enrichProfessionContext(professionContext(this.actor), this.actor);
      context.skillTabs = this._prepareTabs("skills");
    }
    if (partId === "stats") {
      context.abilityKinds = ABILITY_KINDS;
      context.hasResistText = !!(system.info.resistText || system.info.immunityText || system.info.susceptText);
      const listNames = arr => (arr ?? []).map(k => RESIST_KEYS[k] ?? k).filter(Boolean);
      const rParts = [
        listNames(system.resistances).length ? `сопр.: ${listNames(system.resistances).join(", ")}` : "",
        listNames(system.susceptibilities).length ? `воспр.: ${listNames(system.susceptibilities).join(", ")}` : "",
        listNames(system.immunities).length ? `иммун.: ${listNames(system.immunities).join(", ")}` : ""
      ].filter(Boolean);
      context.resistSummary = rParts.join(" · ") || "не заданы";
      context.hasResists = rParts.length > 0;
      // Способности по разделам книги; номер строки — для правки и удаления
      // Длинный текст из книги (PLAN 4.304) — сутью и пунктами под «Подробнее»; короткий и с разметкой — как есть
      const rows = await Promise.all(system.abilities.map(async (a, index) => {
        const plain = plainFromHtml(a.description);
        const split = plain && plain.length > 180 ? abilityText(plain) : null;
        return { ...a, index, enriched: split ? "" : await this.enrich(a.description),
          summaryHtml: split?.summary ?? "", rulesHtml: split?.rules ?? [] };
      }));
      context.abilityGroups = Object.entries(ABILITY_KINDS)
        // Заголовок группы — во множественном числе, если в ней не одна запись («Способности», «Уязвимости»)
        .map(([kind, label]) => ({ kind, rows: rows.filter(r => (ABILITY_KINDS[r.kind] ? r.kind : "ability") === kind),
          label: { ability: "Способности", weakness: "Уязвимости", variant: "Разновидности", note: "Заметки" }[kind] ?? label }))
        .map(g => ({ ...g, label: g.rows.length === 1 ? ABILITY_KINDS[g.kind] : g.label }))
        .filter(g => g.rows.length);
      context.abilityRows = rows;
      // Что из способностей система делает сама: регенерация, бесплотность, полёт
      context.autoTraits = traitSummary(this.actor);
      // Одноэкранный «Боевой вид» ГМа: атаки, защиты, уязвимости, магия, активные эффекты и статусы
      if (this.combatView) {
        prepareCombatContext(this.actor, context);
        const suscepts = listNames(system.susceptibilities);
        const resists = listNames(system.resistances);
        const immunes = listNames(system.immunities);
        const spells = (this.actor.itemTypes.spell ?? []).map(sp => ({
          id: sp.id, name: sp.name, img: sp.img, cost: sp.system.staCost ?? 0
        }));
        context.combatBlock = {
          dodgeBase: system.skills.dodge?.base ?? 0,
          suscepts,
          resists,
          immunes,
          spells,
          hasModifiers: Boolean(
            system.weakness || suscepts.length || resists.length || immunes.length
            || context.hasResistText || system.lacksAnatomy || system.lacksLegs || context.autoTraits?.length
          )
        };
      }
    }
    if (partId === "lore") {
      const [description, common, witcher, notes, playerNotes] = await Promise.all([system.description, system.commonKnowledge,
        system.witcherKnowledge, this.actor.isOwner ? system.notes : "", system.playerNotes].map(html => this.enrich(html)));
      Object.assign(context, { enrichedDescription: description, enrichedCommon: common, enrichedWitcher: witcher, enrichedNotes: notes,
        enrichedPlayerNotes: playerNotes });
      // Добыча: ссылка на предмет компендиума тянется мышью на лист героя. Ссылку строим сами —
      // без обогащения HTML на каждую строку
      context.loot = system.loot.map((l, index) => ({
        ...l, index, link: l.uuid ? contentLink(l.uuid, l.name) : "", coins: !l.uuid && !!currencyForName(l.name)
      }));
    }
    return context;
  }

  /** name="system.abilities.0.name" → массив. */
  _processFormData(event, form, formData) {
    const data = super._processFormData(event, form, formData);
    for (const key of OBJECT_ARRAYS) {
      const v = data.system?.[key];
      if (v && !Array.isArray(v) && typeof v === "object") {
        data.system[key] = Object.keys(v).sort((a, b) => a - b).map(k => v[k]);
      }
    }
    // Отметка «монеты взяты» — не поле формы: без этого правка добычи сбрасывала бы её у всех строк
    if (Array.isArray(data.system?.loot)) {
      const old = this.actor.system.loot;
      data.system.loot.forEach((row, i) => { row.taken = !!old[i]?.taken; });
    }
    return data;
  }

  /* ------------------------------ Действия ------------------------------ */

  static async #onRollDefining(event) { await this.actor.rollDefining({ skipDialog: event.shiftKey }); }

  static async #onSwapBranch(event, target) {
    await swapBranch(this.actor, Number(target.dataset.alt), Number(target.dataset.branch));
  }

  static async #onRollAbility(event, target) {
    await this.actor.rollAbility(Number(target.dataset.branch), Number(target.dataset.index), { skipDialog: event.shiftKey });
  }

  static #onToggleCombatView() {
    this.combatView = !this.combatView;
    if (this.combatView) this.tabGroups.primary = "stats";
    this.render({ parts: ["header", "tabs", "stats"] });
  }

  _attachFrameListeners() {
    super._attachFrameListeners();
    if (this.element.dataset.vdMonsterDelegated) return;
    this.element.dataset.vdMonsterDelegated = "1";
    this.element.addEventListener("change", event => {
      if (event.target instanceof Element && event.target.matches("input[data-sheet-search]")) {
        event.stopPropagation();
      }
    }, true);
    this.element.addEventListener("input", event => {
      const input = event.target;
      if (!(input instanceof Element) || !input.matches("input[data-sheet-search]")) return;
      const key = input.dataset.sheetSearch;
      if (!key) return;
      this._tabSearch[key] = input.value;
      this.#applyTabSearch(key);
    });
    this.element.addEventListener("keydown", event => {
      if (event.key === "Enter" && event.target instanceof Element && event.target.matches("input[data-sheet-search]")) {
        event.preventDefault();
      }
    });
  }

  #applyTabSearch(key) {
    const root = this.element;
    if (!root) return;
    const q = normName(this._tabSearch?.[key] ?? "");
    if (key === "gear") {
      const section = root.querySelector(".gear-tab");
      if (!section) return;
      let total = 0;
      let shown = 0;
      for (const rack of section.querySelectorAll(".gear-rack")) {
        const rackLabel = normName(rack.querySelector(":scope > .group-head .bronze-tag")?.textContent ?? "");
        const wholeRack = !!q && rackLabel.includes(q);
        const items = rack.querySelectorAll(".gear-item");
        const groups = rack.querySelectorAll(".gear-group");
        if (items.length) {
          let any = false;
          for (const row of items) {
            total++;
            const txt = normName(`${row.querySelector(".item-name")?.textContent ?? ""} ${row.querySelector(".item-sub")?.textContent ?? ""}`);
            const hit = !q || wholeRack || txt.includes(q);
            row.hidden = !hit;
            if (hit) { any = true; shown++; }
          }
          rack.hidden = !!q && !any;
        } else if (groups.length) {
          let anyRack = false;
          for (const grp of groups) {
            const catLabel = normName(grp.querySelector(".gear-cat")?.textContent ?? "");
            const wholeGrp = wholeRack || (!!q && catLabel.includes(q));
            let anyGrp = false;
            for (const tile of grp.querySelectorAll(".gear-tile")) {
              total++;
              const txt = normName(`${tile.querySelector(".tile-name")?.textContent ?? ""} ${tile.querySelector(".tile-meta")?.textContent ?? ""}`);
              const hit = !q || wholeGrp || txt.includes(q);
              tile.hidden = !hit;
              if (hit) { anyGrp = true; anyRack = true; shown++; }
            }
            grp.hidden = !!q && !anyGrp;
          }
          rack.hidden = !!q && !anyRack;
        } else {
          rack.hidden = !!q && !wholeRack;
        }
      }
      for (const bagRack of section.querySelectorAll(".bag-rack")) {
        const rackLabel = normName(bagRack.querySelector(":scope > .group-head .bronze-tag")?.textContent ?? "");
        const wholeRack = !!q && rackLabel.includes(q);
        let anyRack = false;
        for (const bag of bagRack.querySelectorAll(".bag")) {
          const bagTitle = normName(`${bag.querySelector(".bag-name")?.textContent ?? ""} ${bag.querySelector(".bag-meta")?.textContent ?? ""}`);
          const wholeBag = wholeRack || (!!q && bagTitle.includes(q));
          const bagItems = bag.querySelectorAll(".bag-item");
          let anyBag = false;
          for (const row of bagItems) {
            total++;
            const txt = normName(row.querySelector(".bag-item-name")?.textContent ?? "");
            const hit = !q || wholeBag || txt.includes(q);
            row.hidden = !hit;
            if (hit) { anyBag = true; anyRack = true; shown++; }
          }
          const emptyNote = bag.querySelector(".bag-empty");
          if (emptyNote) emptyNote.hidden = !!q;
          const keepBag = !q || anyBag || wholeBag;
          bag.hidden = !keepBag;
          if (keepBag) {
            anyRack = true;
            if (q && anyBag) {
              if (bag.tagName === "DETAILS") bag.open = true;
              const det = bag.closest("details") ?? bag.querySelector("details");
              if (det) det.open = true;
              bag.setAttribute("open", "");
            } else if (!q && bag.tagName !== "DETAILS") {
              bag.removeAttribute("open");
            }
          }
        }
        bagRack.hidden = !!q && !anyRack;
      }
      const cnt = section.querySelector('[data-search-count="gear"]');
      if (cnt) { cnt.hidden = !q; if (q) cnt.textContent = `${shown} / ${total}`; }
      const empty = section.querySelector('[data-search-empty="gear"]');
      if (empty) empty.hidden = !q || shown > 0;
      return;
    }
    if (key === "magic") {
      const section = root.querySelector(".magic-tab");
      if (!section) return;
      let total = 0;
      let shown = 0;
      const signsPanel = section.querySelector(".vd-panel.signs");
      if (signsPanel) {
        const visiblePairs = new Set();
        for (const col of signsPanel.querySelectorAll(".sign-col")) {
          total++;
          const hit = !q || normName(col.textContent).includes(q);
          col.hidden = !hit;
          if (hit) {
            shown++;
            const pairId = col.querySelector("[data-pair-id]")?.dataset.pairId;
            if (pairId) visiblePairs.add(pairId);
          }
        }
        signsPanel.hidden = !!q && visiblePairs.size === 0;
        if (!q) applySignPick(this);
        else {
          const details = [...section.querySelectorAll(".sign-detail")];
          const firstMatch = details.find(d => visiblePairs.has(d.dataset.pairId));
          for (const d of details) d.hidden = d !== firstMatch;
        }
      }
      for (const grp of section.querySelectorAll(".vd-panel.spell-group")) {
        const grpLabel = normName(grp.querySelector(".group-head .bronze-tag")?.textContent ?? "");
        const wholeGrp = !!q && grpLabel.includes(q);
        let any = false;
        for (const card of grp.querySelectorAll(".spell-card")) {
          total++;
          const txt = normName(`${card.querySelector(".item-name")?.textContent ?? ""} ${card.querySelector(".spell-text")?.textContent ?? ""}`);
          const hit = !q || wholeGrp || txt.includes(q);
          card.hidden = !hit;
          if (hit) { any = true; shown++; }
        }
        grp.hidden = !!q && !any;
      }
      const cnt = section.querySelector('[data-search-count="magic"]');
      if (cnt) { cnt.hidden = !q; if (q) cnt.textContent = `${shown} / ${total}`; }
      const empty = section.querySelector('[data-search-empty="magic"]');
      if (empty) empty.hidden = !q || shown > 0;
      return;
    }
    if (key === "craft") applyCraftSearch(this);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this.element?.classList.toggle("vm-combat-mode", !!this.combatView);
    const parts = Array.isArray(options?.parts) ? options.parts : null;
    const hasPart = id => !parts || parts.includes(id);
    for (const key of ["gear", "craft", "magic"]) {
      if (!hasPart(key)) continue;
      const input = this.element?.querySelector(`input[data-sheet-search="${key}"]`);
      if (!input) continue;
      input.disabled = false;
      input.removeAttribute("disabled");
      const val = this._tabSearch[key] ?? "";
      if (input.value !== val) input.value = val;
      if (val.trim()) this.#applyTabSearch(key);
    }
    // Значения древа и определяющего навыка хранятся в предмете профессии — как у персонажа
    this._listen("input.ability-value", "change", (event, input) => {
      event.stopPropagation();
      const prof = this.actor.system.profession;
      if (prof) setAbilityValue(prof, Number(input.dataset.branch), Number(input.dataset.index), input.value);
    });
    this._listen("input.defining-value", "change", (event, input) => {
      event.stopPropagation();
      this.actor.system.profession?.update({ "system.definingSkill.value": Math.max(0, Number(input.value) || 0) });
    });
  }

  /** Профессия у НИП одна: новая заменяет прежнюю (очки древа прежней пропадут). */
  async _onDropItem(event, item) {
    if (item.type === "profession" && this.actor.isOwner && item.parent?.uuid !== this.actor.uuid) {
      const old = this.actor.itemTypes.profession;
      if (old.length) {
        const ok = await foundry.applications.api.DialogV2.confirm({
          classes: ["vedmak", "vedmak-dialog"], window: { title: "Сменить профессию" },
          content: `<p>Заменить «${foundry.utils.escapeHTML(old[0].name)}» на «${foundry.utils.escapeHTML(item.name)}»? Очки, вложенные в древо прежней профессии, пропадут.</p>` });
        if (!ok) return null;
        await this.actor.deleteEmbeddedDocuments("Item", old.map(i => i.id));
      }
    }
    return super._onDropItem(event, item);
  }

  static async #onRowAdd(event, target) {
    const field = target.dataset.field;
    const rows = foundry.utils.deepClone(this.actor.system.toObject()[field] ?? []);
    rows.push(foundry.utils.deepClone(ROW_TEMPLATES[field] ?? {}));
    this.editAbilities = true;
    await this.actor.update({ [`system.${field}`]: rows });
  }

  static async #onRowDelete(event, target) {
    const field = target.dataset.field;
    const index = Number(target.closest("[data-index]").dataset.index);
    const rows = foundry.utils.deepClone(this.actor.system.toObject()[field] ?? []);
    rows.splice(index, 1);
    await this.actor.update({ [`system.${field}`]: rows });
  }

  static #onToggleAbilityEdit() {
    this.editAbilities = !this.editAbilities;
    this.render();
  }

  /** Способность — в чат, чтобы игроки видели, что происходит. */
  /** Монеты из добычи — в кошелёк персонажа пользователя или выделенного токена. */
  static async #onLootCoins(event, target) {
    const row = this.actor.system.loot[Number(target.closest("[data-index]").dataset.index)];
    if (row) await lootCoins(this.actor, row);
  }

  /** Ведущий возвращает монеты в добычу: их снова можно взять. */
  static async #onLootReset(event, target) {
    if (!game.user.isGM) return;
    const index = Number(target.closest("[data-index]").dataset.index);
    const row = this.actor.system.loot[index];
    if (row) await asGM("lootTaken", { uuid: this.actor.uuid, index, name: row.name, taken: false });
  }

  static async #onHarvestAllLoot() {
    const { harvestMonsterLoot } = await import("../combat/tactics.mjs");
    await harvestMonsterLoot(this.actor);
  }

  static async #onResetAllLoot() {
    const { resetAllMonsterLoot } = await import("../combat/tactics.mjs");
    await resetAllMonsterLoot(this.actor);
  }

  static async #onAskLoreCheck() {
    const { promptMonsterKnowledge } = await import("../combat/tactics.mjs");
    await promptMonsterKnowledge(this.actor);
  }

  static async #onQuickVital(_event, target) {
    if (!this.isEditable) return;
    const key = target.dataset.key;
    const delta = Number(target.dataset.delta) || 0;
    if (!key || !delta) return;
    const cur = Number(this.actor.system?.[key]?.value ?? 0);
    const rawMax = this.actor.system?.[key]?.max;
    const hasMax = rawMax !== null && rawMax !== undefined && Number.isFinite(Number(rawMax));
    const max = hasMax ? Math.max(0, Number(rawMax)) : 999;

    if (key === "hp") {
      if (delta < 0) {
        let loss = Math.abs(delta);
        const patch = {};
        const hpTemp = Math.max(0, Number(this.actor.system?.hp?.temp ?? 0));
        if (hpTemp > 0) {
          const take = Math.min(loss, hpTemp);
          loss -= take;
          patch["system.hp.temp"] = hpTemp - take;
        }
        if (loss > 0) patch["system.hp.value"] = cur - loss;
        if (Object.keys(patch).length) await this.actor.update(patch);
        return;
      }
      const next = Math.min(Math.max(max, cur), cur + delta);
      await this.actor.update({ "system.hp.value": next });
      return;
    }

    const next = key === "sta" ? Math.max(0, Math.min(max, cur + delta)) : Math.min(max, cur + delta);
    await this.actor.update({ [`system.${key}.value`]: next });
  }

  static async #onToggleHiddenName(event) {
    if (!game.user?.isGM) return;
    if (event.shiftKey) {
      const cur = String(this.actor.getFlag("vedmak", "hiddenName") ?? (this.actor.system?.isHumanoid ? "Незнакомец" : "Неизвестная тварь"));
      const alias = await foundry.applications.api.DialogV2.prompt({
        window: { title: `Псевдоним: ${this.actor.name}`, icon: "fa-solid fa-eye-slash" },
        classes: ["vedmak", "vedmak-dialog"],
        content: `<div class="vedmak-roll-dialog"><div class="form-group"><label>Имя для игроков (пусто — раскрыть)</label><input type="text" name="alias" value="${foundry.utils.escapeHTML(cur)}" autofocus></div></div>`,
        ok: { label: "Сохранить", callback: (_e, btn) => String(btn.form.elements.alias?.value ?? "").trim() },
        rejectClose: false
      });
      if (alias === null || alias === undefined) return;
      await toggleActorHiddenName(this.actor, alias);
    } else {
      await toggleActorHiddenName(this.actor);
    }
    this.render();
  }

  static async #onSpotlightArt() {
    if (!game.user?.isGM) return;
    const [, mod] = await Promise.all([
      import("../apps/lazy-ui.mjs").then(u => u.ensureRareCss()).catch(() => {}),
      import("../apps/handouts-spotlight.mjs").catch(() => null)
    ]);
    if (mod?.showArtSpotlight) {
      const alias = String(this.actor.getFlag("vedmak", "hiddenName") || "").trim();
      await mod.showArtSpotlight({
        img: this.actor.img,
        title: alias || this.actor.name,
        subtitle: alias ? "" : (MONSTER_CLASSES[this.actor.system?.monsterClass] ?? ""),
        actorUuid: this.actor.uuid
      });
    }
  }

  static async #onAbilityPost(event, target) {
    const a = this.actor.system.abilities[Number(target.closest("[data-index]").dataset.index)];
    if (!a) return;
    const kind = ABILITY_KINDS[a.kind] ?? ABILITY_KINDS.ability;
    const tok = this.token ?? this.actor.token ?? null;
    const shownName = displayActorName(this.actor, { forGM: false, token: tok });
    const speaker = ChatMessage.getSpeaker({ actor: this.actor, token: tok });
    if (shownName) speaker.alias = shownName;
    await postCard(this.actor, a.name, cleanHtml(a.description), {
      subtitle: `${shownName} · ${kind}`,
      icon: "fa-solid fa-paw",
      cls: "ability",
      speaker
    });
  }
}
