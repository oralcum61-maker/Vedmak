// Лист актёра «Владение» (`estate`, модуль #4 — Система недвижимости и владений, ApplicationV2, «Гравюра»).

import { esc, refuse, compareRu } from "../util.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import {
  ESTATE_TIERS, ROMAN_RANK, ESTATE_ADDITIONS, ESTATE_FORTIFICATIONS, ESTATE_TRAPS,
  ESTATE_STAFF, ESTATE_REGIONS, ESTATE_COMPARTMENTS
} from "../config/estate.mjs";
import { bankLedger } from "../campaign/banking.mjs";
import { payMonthlyUpkeep, rollEstateHarvest, rollEstateEvent, rollCursedMirror } from "../campaign/estate.mjs";
import { BANK_HOUSES } from "../config/banking.mjs";

const { HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;
const TextEditor = foundry.applications.ux.TextEditor.implementation;

export class EstateSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["vedmak", "sheet", "actor", "estate-sheet"],
    position: { width: 880, height: 740 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      switchTab: EstateSheet.#onSwitchTab,
      pickCompartment: EstateSheet.#onPickCompartment,
      addAddition: EstateSheet.#onAddAddition,
      finishAddition: EstateSheet.#onFinishAddition,
      deleteAddition: EstateSheet.#onDeleteAddition,
      addFortification: EstateSheet.#onAddFortification,
      finishFortification: EstateSheet.#onFinishFortification,
      repairFortification: EstateSheet.#onRepairFortification,
      deleteFortification: EstateSheet.#onDeleteFortification,
      addTrap: EstateSheet.#onAddTrap,
      toggleTrap: EstateSheet.#onToggleTrap,
      deleteTrap: EstateSheet.#onDeleteTrap,
      addStaff: EstateSheet.#onAddStaff,
      deleteStaff: EstateSheet.#onDeleteStaff,
      payUpkeep: EstateSheet.#onPayUpkeep,
      rollHarvest: EstateSheet.#onRollHarvest,
      rollEvent: EstateSheet.#onRollEvent,
      buyAesthetic: EstateSheet.#onBuyAesthetic,
      hostFeast: EstateSheet.#onHostFeast,
      investRuin: EstateSheet.#onInvestRuin,
      moveCompartment: EstateSheet.#onMoveCompartment,
      itemEdit: EstateSheet.#onItemEdit,
      itemDelete: EstateSheet.#onItemDelete,
      rollMirror: EstateSheet.#onRollMirror,
      startSiege: EstateSheet.#onStartSiege
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/actor/estate-sheet.hbs", scrollable: [".vd-est-scroll"] }
  };

  // ВАЖНО (Foundry v14): не использовать имя `this.state`!
  estState = { tab: "overview", compartment: "general" };

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.actor;
    const system = actor.system;
    const d = system.derived ?? {};
    const editable = this.isEditable;
    const gm = game.user.isGM;

    const tiers = Object.values(ESTATE_TIERS).map(t => ({
      ...t, roman: ROMAN_RANK[t.rank], selected: t.key === system.tier
    }));
    const regions = Object.values(ESTATE_REGIONS).map(r => ({
      ...r, selected: r.key === system.region
    }));

    const additions = (system.additions ?? []).map(a => {
      const cfg = ESTATE_ADDITIONS[a.key] ?? { label: a.key, bonus: "" };
      return {
        ...a, label: cfg.label, bonus: cfg.bonus,
        building: a.status === "building",
        finishLabel: a.finishAt ? (game.vedmak?.calendar?.formatDate?.(a.finishAt)?.dateLabel ?? "") : ""
      };
    });

    const fortifications = (system.fortifications ?? []).map(f => {
      const cfg = ESTATE_FORTIFICATIONS[f.key] ?? { label: f.key, bonus: "", sr: 0 };
      return {
        ...f, label: cfg.label, bonus: cfg.bonus, sr: cfg.sr ?? 0,
        building: f.status === "building",
        damaged: f.status === "damaged"
      };
    });

    const traps = (system.traps ?? []).map(t => {
      const cfg = ESTATE_TRAPS[t.key] ?? { label: t.key, bonus: "", dc: 18, damage: "" };
      return { ...t, label: cfg.label, bonus: cfg.bonus, dc: cfg.dc, damage: cfg.damage };
    });

    const staff = (system.staff ?? []).map(s => {
      const cfg = ESTATE_STAFF[s.role] ?? ESTATE_STAFF.fieldhand;
      return { ...s, roleLabel: cfg.label, wage: cfg.wage, bonus: cfg.bonus };
    });

    // Отсеки хранения предметов
    const compList = [
      { ...ESTATE_COMPARTMENTS.general, unlocked: true, count: 0, meta: "" },
      { ...ESTATE_COMPARTMENTS.cache, unlocked: !!d.hasHiddenCache, count: 0, meta: `${d.cacheWeight ?? 0}/20 кг`, over: !!d.cacheOver },
      { ...ESTATE_COMPARTMENTS.safe, unlocked: !!d.hasDwarvenSafe, count: 0, meta: "ПБ 15/ПЗ 40" },
      { ...ESTATE_COMPARTMENTS.armory, unlocked: !!d.hasArmory, count: 0, meta: `${d.armoryCount ?? 0}/10`, over: !!d.armoryOver }
    ];
    if (!compList.find(c => c.key === this.estState.compartment && c.unlocked)) {
      this.estState.compartment = "general";
    }
    const itemsByComp = { general: [], cache: [], safe: [], armory: [] };
    for (const item of actor.items) {
      const comp = item.flags?.vedmak?.compartment || "general";
      const bucket = itemsByComp[comp] ? comp : "general";
      const furn = item.flags?.vedmak?.furniture;
      const qty = Number.isFinite(item.system?.quantity) ? item.system.quantity : 1;
      const weight = Math.round((Number(item.system?.weight) || 0) * qty * 10) / 10;
      itemsByComp[bucket].push({
        id: item.id, name: item.name, img: item.img, qty, weight,
        isFurniture: !!furn,
        renown: furn?.renown ? `+${furn.renown * qty} ОИ` : "",
        furnBonus: furn?.bonus ?? "",
        cursedMirror: !!furn?.cursedMirror
      });
    }
    for (const c of compList) {
      c.count = itemsByComp[c.key].length;
      c.active = c.key === this.estState.compartment;
    }
    const curItems = (itemsByComp[this.estState.compartment] ?? []).sort((a, b) => compareRu(a.name, b.name));

    const bankOn = ccEnabled("continentalBank");
    const bankAccounts = bankOn ? bankLedger().accounts.map(a => ({
      id: a.id,
      label: `${BANK_HOUSES[a.bank]?.label ?? a.bank} · ${a.number} (${a.balances?.crowns ?? 0} кр.)`,
      selected: a.id === (system.upkeep?.bankAccountId ?? "")
    })) : [];

    Object.assign(context, {
      actor, system, systemFields: system.schema.fields, d, editable, gm,
      rankRoman: ROMAN_RANK[d.rank ?? 1],
      tab: this.estState.tab,
      isOverview: this.estState.tab === "overview",
      isStorage: this.estState.tab === "storage",
      isStaff: this.estState.tab === "staff",
      tiers, regions, additions, fortifications, traps, staff,
      compartments: compList, curCompartment: this.estState.compartment, curItems,
      bankOn, bankAccounts,
      siegeOn: ccEnabled("massCombatSiege"),
      harvestModes: [
        { key: "food", label: "Продовольствие (раз в 3 мес.)", selected: system.harvest?.mode === "food" },
        { key: "reagents", label: "Реагенты и травы (раз в 1 мес.)", selected: system.harvest?.mode === "reagents" },
        ...(d.hasAlchemistGreenhouse ? [{ key: "both", label: "Оба (Оранжерея алхимика!)", selected: system.harvest?.mode === "both" }] : [])
      ],
      enrichedDescription: await TextEditor.enrichHTML(system.description ?? "", { secrets: actor.isOwner, relativeTo: actor })
    });
    return context;
  }

  /** При перетаскивании предмета на лист владения — помещаем в активный отсек (проверяя лимиты!). */
  async _onDropItem(event, item) {
    if (!this.isEditable) return null;
    const comp = this.estState.compartment || "general";
    if (item.parent === this.actor) {
      return item.setFlag("vedmak", "compartment", comp);
    }
    const data = item.toObject();
    delete data._id;
    data.flags = foundry.utils.mergeObject(data.flags ?? {}, { vedmak: { compartment: comp } });
    return this.actor.createEmbeddedDocuments("Item", [data]);
  }

  static #onSwitchTab(event, target) {
    this.estState.tab = target.dataset.tab || "overview";
    this.render();
  }

  static #onPickCompartment(event, target) {
    const key = target.dataset.compartment;
    if (key) { this.estState.compartment = key; this.render(); }
  }

  static async #onAddAddition() {
    if (!this.isEditable) return;
    const d = this.actor.system.derived;
    if (d.slotsFree <= 0) return ui.notifications.warn(`Все ячейки пристроек заняты (${d.slotsUsed}/${d.slotsMax}). Повысьте ранг владения!`);
    const opts = Object.values(ESTATE_ADDITIONS)
      .filter(a => a.minRank <= d.rank && (!a.ruralOnly || this.actor.system.isRural))
      .map(a => `<option value="${esc(a.key)}">${esc(a.label)} (${a.cost} кр., Ранг ${ROMAN_RANK[a.minRank]}+) — ${esc(a.bonus.slice(0, 60))}</option>`).join("");
    if (!opts) return ui.notifications.warn("Нет доступных пристроек для текущего ранга владения.");

    const picked = await DialogV2.wait({
      window: { title: "Построить пристройку", icon: "fa-solid fa-hammer" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 520 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">Свободных ячеек: <b>${d.slotsFree} из ${d.slotsMax}</b>.</p>
        <div class="form-group"><label>Пристройка</label><select name="key">${opts}</select></div>
        <div class="form-group"><label>Тема (для Библиотеки, необязательно)</label><input type="text" name="topic" placeholder="Чудовища / История / Магия"></div>
        <label class="vd-cb-chk"><input type="checkbox" name="instant" checked> Сразу готова (иначе стройка 1 мес. по Календарю)</label>
      </div>`,
      buttons: [
        { action: "ok", label: "Добавить", default: true,
          callback: (e, btn) => ({ key: btn.form.elements.key.value, topic: btn.form.elements.topic.value.trim(), instant: !!btn.form.elements.instant.checked }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const cfg = ESTATE_ADDITIONS[picked.key];
    const list = foundry.utils.deepClone(this.actor.system.additions ?? []);
    const now = game.time?.worldTime ?? 0;
    list.push({
      id: foundry.utils.randomID(),
      key: picked.key,
      status: picked.instant ? "built" : "building",
      finishAt: picked.instant ? 0 : now + (cfg?.buildDays ?? 30) * 86400,
      topic: picked.topic
    });
    await this.actor.update({ "system.additions": list });
  }

  static async #onFinishAddition(event, target) {
    if (!this.isEditable) return;
    if (!game.user.isGM) return refuse("Завершать стройку досрочно может только ведущий.");
    const id = target.closest("[data-add-id]")?.dataset.addId;
    const list = foundry.utils.deepClone(this.actor.system.additions ?? []);
    const row = list.find(x => x.id === id);
    if (!row) return;
    row.status = "built";
    row.finishAt = 0;
    await this.actor.update({ "system.additions": list });
  }

  static async #onDeleteAddition(event, target) {
    if (!this.isEditable) return;
    const id = target.closest("[data-add-id]")?.dataset.addId;
    const list = (this.actor.system.additions ?? []).filter(x => x.id !== id);
    await this.actor.update({ "system.additions": list });
  }

  static async #onAddFortification() {
    if (!this.isEditable) return;
    const haveKeys = new Set((this.actor.system.fortifications ?? []).map(f => f.key));
    const opts = Object.values(ESTATE_FORTIFICATIONS)
      .filter(f => !f.requires || haveKeys.has(f.requires))
      .map(f => `<option value="${esc(f.key)}">${esc(f.label)} (${f.cost} кр.${f.sr ? `, +${f.sr} РБ` : ""})</option>`).join("");
    const picked = await DialogV2.wait({
      window: { title: "Возвести укрепление", icon: "fa-solid fa-shield-halved" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 500 },
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group"><label>Укрепление</label><select name="key">${opts}</select></div>
        <label class="vd-cb-chk"><input type="checkbox" name="instant" checked> Сразу готово (иначе таймер стройки)</label>
      </div>`,
      buttons: [
        { action: "ok", label: "Возвести", default: true,
          callback: (e, btn) => ({ key: btn.form.elements.key.value, instant: !!btn.form.elements.instant.checked }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const cfg = ESTATE_FORTIFICATIONS[picked.key];
    const list = foundry.utils.deepClone(this.actor.system.fortifications ?? []);
    const now = game.time?.worldTime ?? 0;
    list.push({
      id: foundry.utils.randomID(),
      key: picked.key,
      status: picked.instant ? "built" : "building",
      hp: cfg?.hp ?? 0,
      maxHp: cfg?.hp ?? 0,
      finishAt: picked.instant ? 0 : now + (cfg?.buildDays ?? 14) * 86400
    });
    await this.actor.update({ "system.fortifications": list });
  }

  static async #onFinishFortification(event, target) {
    if (!this.isEditable) return;
    if (!game.user.isGM) return refuse("Завершать строительство укреплений досрочно может только ведущий.");
    const id = target.closest("[data-fort-id]")?.dataset.fortId;
    const list = foundry.utils.deepClone(this.actor.system.fortifications ?? []);
    const row = list.find(x => x.id === id);
    if (!row) return;
    row.status = "built";
    row.finishAt = 0;
    row.hp = row.maxHp || (ESTATE_FORTIFICATIONS[row.key]?.hp ?? 0);
    await this.actor.update({ "system.fortifications": list });
  }

  static async #onRepairFortification(event, target) {
    if (!this.isEditable) return;
    const id = target.closest("[data-fort-id]")?.dataset.fortId;
    const list = foundry.utils.deepClone(this.actor.system.fortifications ?? []);
    const row = list.find(x => x.id === id);
    if (!row) return;
    if (row.status === "building" && !game.user.isGM) {
      return refuse("Завершать строительство укреплений досрочно может только ведущий.");
    }
    row.status = "built";
    row.finishAt = 0;
    row.hp = row.maxHp || (ESTATE_FORTIFICATIONS[row.key]?.hp ?? 0);
    await this.actor.update({ "system.fortifications": list });
  }

  static async #onDeleteFortification(event, target) {
    if (!this.isEditable) return;
    const id = target.closest("[data-fort-id]")?.dataset.fortId;
    const list = (this.actor.system.fortifications ?? []).filter(x => x.id !== id);
    await this.actor.update({ "system.fortifications": list });
  }

  static async #onAddTrap() {
    if (!this.isEditable) return;
    const d = this.actor.system.derived;
    if (d.trapsUsed >= d.trapsMax) {
      return ui.notifications.warn(`Достигнут лимит ловушек (${d.trapsUsed}/${d.trapsMax} = Ранг × 2).`);
    }
    const opts = Object.values(ESTATE_TRAPS)
      .map(t => `<option value="${esc(t.key)}">${esc(t.label)} (${t.cost} кр., СЛ ${t.dc}${t.damage ? `, ${t.damage}` : ""})</option>`).join("");
    const key = await DialogV2.prompt({
      window: { title: "Установить ловушку / оберег", icon: "fa-solid fa-skull-crossbones" },
      content: `<div class="form-group"><label>Тип ловушки (свободно ${d.trapsMax - d.trapsUsed} из ${d.trapsMax})</label><select name="key">${opts}</select></div>`,
      ok: { label: "Установить", callback: (e, btn) => btn.form.elements.key.value },
      rejectClose: false
    });
    if (!key) return;
    const list = foundry.utils.deepClone(this.actor.system.traps ?? []);
    list.push({ id: foundry.utils.randomID(), key, armed: true });
    await this.actor.update({ "system.traps": list });
  }

  static async #onToggleTrap(event, target) {
    if (!this.isEditable) return;
    const id = target.closest("[data-trap-id]")?.dataset.trapId;
    const list = foundry.utils.deepClone(this.actor.system.traps ?? []);
    const row = list.find(x => x.id === id);
    if (!row) return;
    row.armed = !row.armed;
    await this.actor.update({ "system.traps": list });
  }

  static async #onDeleteTrap(event, target) {
    if (!this.isEditable) return;
    const id = target.closest("[data-trap-id]")?.dataset.trapId;
    const list = (this.actor.system.traps ?? []).filter(x => x.id !== id);
    await this.actor.update({ "system.traps": list });
  }

  static async #onAddStaff() {
    if (!this.isEditable) return;
    const opts = Object.values(ESTATE_STAFF).map(s => `<option value="${esc(s.key)}">${esc(s.label)} (${s.wage} кр./мес.)</option>`).join("");
    const picked = await DialogV2.wait({
      window: { title: "Нанять персонал", icon: "fa-solid fa-users" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group"><label>Должность</label><select name="role">${opts}</select></div>
        <div class="form-group"><label>Имя работника</label><input type="text" name="name" placeholder="Матвей / Гарнизонный боец" autofocus></div>
      </div>`,
      buttons: [
        { action: "ok", label: "Нанять", default: true,
          callback: (e, btn) => ({ role: btn.form.elements.role.value, name: btn.form.elements.name.value.trim() || ESTATE_STAFF[btn.form.elements.role.value]?.label }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const list = foundry.utils.deepClone(this.actor.system.staff ?? []);
    list.push({ id: foundry.utils.randomID(), role: picked.role, name: picked.name, paid: true });
    await this.actor.update({ "system.staff": list });
  }

  static async #onDeleteStaff(event, target) {
    if (!this.isEditable) return;
    const id = target.closest("[data-staff-id]")?.dataset.staffId;
    const list = (this.actor.system.staff ?? []).filter(x => x.id !== id);
    await this.actor.update({ "system.staff": list });
  }

  static async #onPayUpkeep() {
    if (!this.isEditable) return;
    await payMonthlyUpkeep(this.actor);
  }
  static async #onRollHarvest() {
    if (!this.isEditable) return;
    await rollEstateHarvest(this.actor);
  }
  static async #onRollEvent() {
    if (!this.isEditable) return;
    await rollEstateEvent(this.actor);
  }

  static async #onBuyAesthetic() {
    if (!this.isEditable) return;
    const d = this.actor.system.derived;
    const cur = Number(this.actor.system.renown?.aestheticPurchased) || 0;
    if (cur >= d.aestheticCap) return ui.notifications.warn(`Достигнут лимит эстетики для Ранга ${ROMAN_RANK[d.rank]} (${cur}/${d.aestheticCap}).`);
    await this.actor.update({ "system.renown.aestheticPurchased": cur + 1 });
    ui.notifications.info(`Эстетика владения +1 ОИ (500 кр. · ${cur + 1}/${d.aestheticCap}).`);
  }

  static async #onHostFeast() {
    if (!this.isEditable) return;
    const cur = Number(this.actor.system.renown?.eventsBonus) || 0;
    await this.actor.update({ "system.renown.eventsBonus": cur + 2 });
    ui.notifications.info("Пир во владении (1 000 кр.): +2 к Очкам Известности!");
  }

  static async #onInvestRuin() {
    if (!this.isEditable) return;
    const cur = Number(this.actor.system.ruin?.invested) || 0;
    const next = cur + 2000;
    await this.actor.update({ "system.ruin.invested": next });
    const bonusWorkshops = Math.floor(next / 5000);
    ui.notifications.info(`Вложено в восстановление руин: ${next.toLocaleString("ru-RU")} кр.${bonusWorkshops ? ` (открыто мастерских пристроек: ${bonusWorkshops})` : ""}.`);
  }

  static async #onMoveCompartment(event, target) {
    if (!this.isEditable) return;
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (!item) return;
    const d = this.actor.system.derived;
    const opts = [
      `<option value="general">Общий склад</option>`,
      ...(d.hasHiddenCache ? [`<option value="cache">Скрытый тайник</option>`] : []),
      ...(d.hasDwarvenSafe ? [`<option value="safe">Краснолюдский сейф</option>`] : []),
      ...(d.hasArmory ? [`<option value="armory">Оружейная</option>`] : [])
    ].join("");
    const dest = await DialogV2.prompt({
      window: { title: `Переместить «${item.name}»` },
      content: `<div class="form-group"><label>Отсек</label><select name="comp">${opts}</select></div>`,
      ok: { label: "Переместить", callback: (e, btn) => btn.form.elements.comp.value },
      rejectClose: false
    });
    if (dest) await item.setFlag("vedmak", "compartment", dest);
  }

  static #onItemEdit(event, target) {
    this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId)?.sheet?.render(true);
  }

  static async #onItemDelete(event, target) {
    if (!this.isEditable) return;
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (item) await item.delete();
  }

  static async #onRollMirror() {
    await rollCursedMirror(this.actor);
  }

  static #onStartSiege() {
    game.vedmak?.siege?.open?.({ estateUuid: this.actor.uuid });
  }
}
