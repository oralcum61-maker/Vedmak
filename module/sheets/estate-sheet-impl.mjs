// Лист актёра «Владение» (`estate`, модуль #4 — Система недвижимости и владений, ApplicationV2, «Гравюра»).

import { esc, refuse, compareRu, partyActors, once } from "../util.mjs";
import { isContainer, containerContents } from "../config/containers.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import {
  ESTATE_TIERS, ROMAN_RANK, ESTATE_ADDITIONS, ESTATE_FORTIFICATIONS, ESTATE_TRAPS,
  ESTATE_STAFF, ESTATE_REGIONS, ESTATE_COMPARTMENTS
} from "../config/estate.mjs";
import { bankLedger } from "../campaign/banking.mjs";
import { payMonthlyUpkeep, chargeEstateCost, rollEstateHarvest, rollEstateEvent, rollCursedMirror } from "../campaign/estate.mjs";
import { BANK_HOUSES } from "../config/banking.mjs";

const { DialogV2 } = foundry.applications.api;
const TextEditor = foundry.applications.ux.TextEditor.implementation;

/** Безопасные действия просмотра владения, доступные Наблюдателю после DocumentSheetV2._toggleDisabled. */
const ESTATE_VIEW_ACTIONS = new Set(["switchTab", "pickCompartment", "openOwner", "openStaffNpc", "itemEdit"]);

/** Плитки шапки, которые ведущий правит вручную (system.overrides). */
const ESTATE_KPI_LABELS = {
  sr: { label: "РБ обороны" },
  slotsMax: { label: "Ячейки пристроек (лимит)" },
  trapsMax: { label: "Ловушки (лимит)" },
  renown: { label: "Известность" },
  upkeep: { label: "Содержание", unit: "кр. в месяц" }
};

/** Непись для слуги: персонаж без игрока-владельца или чудовище. */
const isNpcActor = a => !!a && a.documentName === "Actor" && (a.type === "monster" || (a.type === "character" && !a.hasPlayerOwner));

/** Неписи мира для выбора слуге: сначала персонажи без игрока, потом чудовища — по алфавиту. */
function npcCandidates() {
  const all = (game.actors?.contents ?? []).filter(a => isNpcActor(a) && a.testUserPermission(game.user, "LIMITED"));
  const byName = (a, b) => compareRu(a.name, b.name);
  return {
    people: all.filter(a => a.type === "character").sort(byName),
    monsters: all.filter(a => a.type === "monster").sort(byName)
  };
}

/** Раскрывающийся список неписей (<option> с группами) для окон найма и привязки. */
function npcOptions(selected = "") {
  const { people, monsters } = npcCandidates();
  const opt = a => `<option value="${esc(a.uuid)}"${a.uuid === selected ? " selected" : ""}>${esc(a.name)}</option>`;
  return `<option value="">— без непися —</option>`
    + (people.length ? `<optgroup label="Неписи">${people.map(opt).join("")}</optgroup>` : "")
    + (monsters.length ? `<optgroup label="Чудовища и существа">${monsters.map(opt).join("")}</optgroup>` : "");
}

/** Проверка доступности и лимитов отсека владения (`cache` ≤ 20 кг, `armory` ≤ 10 предметов, `safe` разблокирован). */
function checkEstateCompartmentLimit(estate, item, comp) {
  const d = estate.system?.derived ?? {};
  if (comp === "cache") {
    if (!d.hasHiddenCache) return "Скрытый тайник ещё не построен в этом владении.";
    const qty = Number.isFinite(item?.system?.quantity) ? item.system.quantity : 1;
    const itemW = (Number(item?.system?.weight) || 0) * qty;
    let curW = 0;
    for (const i of estate.items) {
      if (item.parent === estate && i.id === item.id) continue;
      if ((i.flags?.vedmak?.compartment || "general") !== "cache") continue;
      const q = Number.isFinite(i.system?.quantity) ? i.system.quantity : 1;
      curW += (Number(i.system?.weight) || 0) * q;
    }
    if (curW + itemW > 20 + 1e-6) {
      return `Скрытый тайник переполнен: ${Math.round(curW * 10) / 10} + ${Math.round(itemW * 10) / 10} кг при пределе 20 кг.`;
    }
  } else if (comp === "safe") {
    if (!d.hasDwarvenSafe) return "Краснолюдский сейф не установлен в этом владении.";
  } else if (comp === "armory") {
    if (!d.hasArmory) return "Оружейная ещё не построена в этом владении.";
    let curCount = 0;
    for (const i of estate.items) {
      if (item.parent === estate && i.id === item.id) continue;
      if ((i.flags?.vedmak?.compartment || "general") === "armory") curCount += 1;
    }
    if (curCount + 1 > 10) {
      return `Оружейная заполнена (${curCount}/10 предметов).`;
    }
  }
  return "";
}

export class EstateSheetImpl {
  static DEFAULT_OPTIONS = {
    classes: ["vedmak", "sheet", "actor", "estate-sheet"],
    position: { width: 880, height: 740 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      switchTab: EstateSheetImpl._onSwitchTab,
      pickCompartment: EstateSheetImpl._onPickCompartment,
      addAddition: EstateSheetImpl._onAddAddition,
      finishAddition: EstateSheetImpl._onFinishAddition,
      deleteAddition: EstateSheetImpl._onDeleteAddition,
      addFortification: EstateSheetImpl._onAddFortification,
      finishFortification: EstateSheetImpl._onFinishFortification,
      repairFortification: EstateSheetImpl._onRepairFortification,
      deleteFortification: EstateSheetImpl._onDeleteFortification,
      addTrap: EstateSheetImpl._onAddTrap,
      toggleTrap: EstateSheetImpl._onToggleTrap,
      deleteTrap: EstateSheetImpl._onDeleteTrap,
      addStaff: EstateSheetImpl._onAddStaff,
      deleteStaff: EstateSheetImpl._onDeleteStaff,
      linkStaffNpc: EstateSheetImpl._onLinkStaffNpc,
      unlinkStaffNpc: EstateSheetImpl._onUnlinkStaffNpc,
      openStaffNpc: EstateSheetImpl._onOpenStaffNpc,
      addOwner: EstateSheetImpl._onAddOwner,
      removeOwner: EstateSheetImpl._onRemoveOwner,
      openOwner: EstateSheetImpl._onOpenOwner,
      resetBaseUpkeep: EstateSheetImpl._onResetBaseUpkeep,
      payUpkeep: EstateSheetImpl._onPayUpkeep,
      rollHarvest: EstateSheetImpl._onRollHarvest,
      rollEvent: EstateSheetImpl._onRollEvent,
      buyAesthetic: EstateSheetImpl._onBuyAesthetic,
      hostFeast: EstateSheetImpl._onHostFeast,
      investRuin: EstateSheetImpl._onInvestRuin,
      moveCompartment: EstateSheetImpl._onMoveCompartment,
      itemEdit: EstateSheetImpl._onItemEdit,
      itemDelete: EstateSheetImpl._onItemDelete,
      rollMirror: EstateSheetImpl._onRollMirror,
      startSiege: EstateSheetImpl._onStartSiege,
      editKpi: EstateSheetImpl._onEditKpi
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/actor/estate-sheet.hbs", scrollable: [".vd-est-scroll"] }
  };

  // ВАЖНО (Foundry v14): не использовать имя `this.state`!
  estState = { tab: "overview", compartment: "general" };

  async _prepareContext(options, context) {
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
        finishLabel: a.finishAt ? (game.vedmak?.calendar?.dateOf?.(a.finishAt)?.dateLabel ?? "") : ""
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
      const hasCustomWage = s.wage !== null && s.wage !== undefined && s.wage !== "" && Number.isFinite(Number(s.wage));
      const effWage = hasCustomWage ? Math.max(0, Math.floor(Number(s.wage))) : cfg.wage;
      const npcDoc = s.actorUuid ? fromUuidSync(s.actorUuid) : null;
      const npc = npcDoc?.documentName === "Actor"
        ? { uuid: npcDoc.uuid, name: npcDoc.name, img: npcDoc.img, canOpen: npcDoc.testUserPermission(game.user, "LIMITED") }
        : null;
      return {
        ...s,
        npc,
        npcLost: !!s.actorUuid && !npc,
        roleLabel: cfg.label,
        wage: effWage,
        defaultWage: cfg.wage,
        isCustomWage: hasCustomWage && effWage !== cfg.wage,
        bonus: cfg.bonus
      };
    });

    // Привязанные персонажи-владельцы / жильцы (без изменения прав доступа Foundry)
    const ownerUuids = [...new Set((system.owners ?? []).filter(Boolean))];
    const owners = ownerUuids.map(uuid => {
      const doc = fromUuidSync(uuid);
      if (!doc || doc.documentName !== "Actor" || doc.type !== "character") return null;
      return { uuid: doc.uuid, id: doc.id, name: doc.name, img: doc.img };
    }).filter(Boolean);
    const ownerIdsSet = new Set(owners.map(o => o.id));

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
    const linkedBankId = system.upkeep?.bankAccountId ?? "";
    const bankAccounts = bankOn ? bankLedger().accounts
      .map(a => {
        const accOwners = a.owners ?? a.ownerIds ?? [];
        const ownedByEstate = accOwners.some(id => ownerIdsSet.has(id));
        const ownedByUser = accOwners.some(id => (game.actors.get(id) ?? fromUuidSync(id))?.isOwner);
        const isLinked = a.id === linkedBankId;
        if (!gm && !ownedByEstate && !ownedByUser && !isLinked) return null;
        const canSeeBalance = gm || ownedByUser;
        const balSuffix = canSeeBalance ? ` (${a.balances?.crowns ?? 0} кр.)` : "";
        return {
          id: a.id,
          owned: ownedByEstate,
          label: `${ownedByEstate ? "★ " : ""}${BANK_HOUSES[a.bank]?.label ?? a.bank} · ${a.number}${balSuffix}`,
          selected: isLinked
        };
      })
      .filter(Boolean)
      .sort((a, b) => Number(b.owned) - Number(a.owned)) : [];

    Object.assign(context, {
      actor, system, systemFields: system.schema.fields, d, editable, gm,
      canKpi: editable && gm,
      rankRoman: ROMAN_RANK[d.rank ?? 1],
      tab: this.estState.tab,
      isOverview: this.estState.tab === "overview",
      isStorage: this.estState.tab === "storage",
      isStaff: this.estState.tab === "staff",
      tiers, regions, additions, fortifications, traps, staff, owners,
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

  /** При перетаскивании предмета на лист владения — помещаем в активный отсек (проверяя лимиты и удаляя у источника без дюпа!). */
  async _onDropItem(event, item) {
    if (!this.isEditable || !item) return null;
    const estate = this.actor;
    const comp = this.estState.compartment || "general";
    const limitErr = checkEstateCompartmentLimit(estate, item, comp);
    if (limitErr) return refuse(limitErr);

    if (item.parent === estate) {
      return item.setFlag("vedmak", "compartment", comp);
    }

    const source = item.parent?.documentName === "Actor" ? item.parent : null;
    if (source) {
      if (!source.isOwner) return refuse(`Забирать вещи у «${source.name}» может владелец или ведущий.`);
      if (item.system?.equipped) return refuse(`«${item.name}» надето или в руках — сначала снимите.`);
      if (item.system?.applied || item.system?.tattoo?.applied || item.flags?.vedmak?.tattoo?.applied) {
        return refuse(`«${item.name}» уже применено к персонажу — перенести во владение нельзя.`);
      }
      if (isContainer(item) && containerContents(item, source).items.length > 0) {
        return refuse(`В «${item.name}» лежат вещи — сначала выложите содержимое.`);
      }
      return once(estate, `drop:${item.uuid}`, async () => {
        const live = source.items.get(item.id);
        if (!live) return null;
        const freshErr = checkEstateCompartmentLimit(estate, live, comp);
        if (freshErr) return refuse(freshErr);
        const origData = live.toObject();
        const data = foundry.utils.deepClone(origData);
        delete data._id;
        if ("equipped" in (data.system ?? {})) data.system.equipped = false;
        if ("stored" in (data.system ?? {})) data.system.stored = false;
        if ("inside" in (data.system ?? {})) data.system.inside = "";
        data.flags = foundry.utils.mergeObject(data.flags ?? {}, { vedmak: { compartment: comp } });
        // Удаляем у источника ДО создания во владении (с откатом при сбое) — без дюпа
        await live.delete();
        try {
          return await estate.createEmbeddedDocuments("Item", [data]);
        } catch (err) {
          const restore = foundry.utils.deepClone(origData);
          delete restore._id;
          await source.createEmbeddedDocuments("Item", [restore]).catch(() => {});
          throw err;
        }
      });
    }

    const data = item.toObject();
    delete data._id;
    if ("equipped" in (data.system ?? {})) data.system.equipped = false;
    if ("stored" in (data.system ?? {})) data.system.stored = false;
    if ("inside" in (data.system ?? {})) data.system.inside = "";
    data.flags = foundry.utils.mergeObject(data.flags ?? {}, { vedmak: { compartment: comp } });
    return estate.createEmbeddedDocuments("Item", [data]);
  }

  /**
   * Перетаскивание актёра на лист владения: на строку слуги — привязать непися к этому слуге; на вкладку «Персонал» —
   * нанять непися; иначе персонаж становится владельцем (без прав доступа Foundry).
   */
  async _onDropActor(event, dropped) {
    if (!this.isEditable || !dropped) return null;
    const row = event?.target?.closest?.("[data-staff-id]");
    if (row || this.estState.tab === "staff") {
      if (!isNpcActor(dropped)) {
        if (row) return refuse(`«${dropped.name}» — персонаж игрока: слугой можно сделать только непися.`);
      } else if (row) {
        await EstateSheetImpl._setStaffNpc.call(this, row.dataset.staffId, dropped);
        return dropped;
      } else {
        await EstateSheetImpl._onAddStaff.call(this, null, null, dropped);
        return dropped;
      }
    }
    if (dropped.type !== "character") return null;
    const list = [...new Set((this.actor.system.owners ?? []).filter(Boolean))];
    if (list.includes(dropped.uuid)) return null;
    list.push(dropped.uuid);
    await this.actor.update({ "system.owners": list });
    ui.notifications.info(`«${dropped.name}» привязан к владению «${this.actor.name}».`);
    return dropped;
  }

  /** Нормализовать пустую строку customBase → null (возврат к стандартной цене ранга). */
  _normalizeSubmitData(data) {
    const raw = foundry.utils.getProperty(data, "system.upkeep.customBase");
    if (raw === "" || raw === undefined) {
      if (foundry.utils.hasProperty(data, "system.upkeep.customBase")) {
        foundry.utils.setProperty(data, "system.upkeep.customBase", null);
      }
    } else if (raw !== null) {
      const n = Math.floor(Number(raw));
      foundry.utils.setProperty(data, "system.upkeep.customBase", Number.isFinite(n) && n >= 0 ? n : null);
    }
    return data;
  }

  async _onRender(context, options) {
    const root = this.element;
    if (!root) return;
    if (!this.isEditable) {
      for (const el of root.querySelectorAll("button[data-action]")) {
        if (!ESTATE_VIEW_ACTIONS.has(el.dataset.action)) continue;
        if (el.dataset.semDisabled === "1" || el.classList.contains("is-locked")) continue;
        el.disabled = false;
        el.removeAttribute("disabled");
      }
    }
    if (root.dataset.vdEstBound) return;
    root.dataset.vdEstBound = "1";
    root.addEventListener("change", async ev => {
      const el = ev.target;
      if (!(el instanceof HTMLInputElement) || !el.matches("input[data-staff-wage]")) return;
      ev.stopPropagation();
      if (!this.isEditable) return;
      const id = el.closest("[data-staff-id]")?.dataset.staffId;
      if (!id) return;
      const list = foundry.utils.deepClone(this.actor.system.staff ?? []);
      const row = list.find(s => s.id === id);
      if (!row) return;
      const raw = el.value.trim();
      if (raw === "") {
        row.wage = null;
      } else {
        const n = Math.floor(Number(raw));
        row.wage = Number.isFinite(n) && n >= 0 ? n : null;
      }
      await this.actor.update({ "system.staff": list });
    }, true);
  }

  static _onSwitchTab(event, target) {
    this.estState.tab = target.dataset.tab || "overview";
    this.render();
  }

  static _onPickCompartment(event, target) {
    const key = target.dataset.compartment;
    if (key) { this.estState.compartment = key; this.render(); }
  }

  static async _onAddAddition() {
    if (!this.isEditable) return;
    const d = this.actor.system.derived;
    if (d.slotsFree <= 0) return ui.notifications.warn(`Все ячейки пристроек заняты (${d.slotsUsed}/${d.slotsMax}). Повысьте ранг владения!`);
    const opts = Object.values(ESTATE_ADDITIONS)
      .filter(a => a.minRank <= d.rank && (!a.ruralOnly || this.actor.system.isRural))
      .map(a => `<option value="${esc(a.key)}">${esc(a.label)} (${a.cost} кр., Ранг ${ROMAN_RANK[a.minRank]}+) — ${esc(a.bonus.slice(0, 60))}</option>`).join("");
    if (!opts) return ui.notifications.warn("Нет доступных пристроек для текущего ранга владения.");

    const gm = !!game.user?.isGM;
    const picked = await DialogV2.wait({
      window: { title: "Построить пристройку", icon: "fa-solid fa-hammer" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 520 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">Свободных ячеек: <b>${d.slotsFree} из ${d.slotsMax}</b>. Оплата списывается из казны, банка или кошелька владельца.</p>
        <div class="form-group"><label>Пристройка</label><select name="key">${opts}</select></div>
        <div class="form-group"><label>Тема (для Библиотеки, необязательно)</label><input type="text" name="topic" placeholder="Чудовища / История / Магия"></div>
        ${gm ? `<label class="vd-cb-chk"><input type="checkbox" name="instant" checked> Сразу готова (иначе стройка 1 мес. по Календарю)</label>
        <label class="vd-cb-chk"><input type="checkbox" name="free"> Без списания крон (бесплатно)</label>` : `<p class="hint">Стройка займёт время по Календарю (завершить досрочно может ведущий).</p>`}
      </div>`,
      buttons: [
        { action: "ok", label: "Построить", default: true,
          callback: (e, btn) => ({
            key: btn.form.elements.key.value,
            topic: btn.form.elements.topic.value.trim(),
            instant: gm && !!btn.form.elements.instant?.checked,
            free: gm && !!btn.form.elements.free?.checked
          }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const instant = gm && !!picked.instant;
    const cfg = ESTATE_ADDITIONS[picked.key];
    const paid = await chargeEstateCost(this.actor, cfg?.cost ?? 0, `Пристройка «${cfg?.label ?? picked.key}»`, { free: picked.free });
    if (!paid) return;
    const list = foundry.utils.deepClone(this.actor.system.additions ?? []);
    const now = game.time?.worldTime ?? 0;
    list.push({
      id: foundry.utils.randomID(),
      key: picked.key,
      status: instant ? "built" : "building",
      finishAt: instant ? 0 : now + (cfg?.buildDays ?? 30) * 86400,
      topic: picked.topic
    });
    await this.actor.update({ "system.additions": list });
  }

  static async _onFinishAddition(event, target) {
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

  static async _onDeleteAddition(event, target) {
    if (!this.isEditable) return;
    const id = target.closest("[data-add-id]")?.dataset.addId;
    const list = (this.actor.system.additions ?? []).filter(x => x.id !== id);
    await this.actor.update({ "system.additions": list });
  }

  static async _onAddFortification() {
    if (!this.isEditable) return;
    const haveKeys = new Set((this.actor.system.fortifications ?? []).map(f => f.key));
    const opts = Object.values(ESTATE_FORTIFICATIONS)
      .filter(f => !f.requires || haveKeys.has(f.requires))
      .map(f => `<option value="${esc(f.key)}">${esc(f.label)} (${f.cost} кр.${f.sr ? `, +${f.sr} РБ` : ""})</option>`).join("");
    const gm = !!game.user?.isGM;
    const picked = await DialogV2.wait({
      window: { title: "Возвести укрепление", icon: "fa-solid fa-shield-halved" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 500 },
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group"><label>Укрепление</label><select name="key">${opts}</select></div>
        ${gm ? `<label class="vd-cb-chk"><input type="checkbox" name="instant" checked> Сразу готово (иначе таймер стройки)</label>
        <label class="vd-cb-chk"><input type="checkbox" name="free"> Без списания крон (бесплатно)</label>` : `<p class="hint">Возведение займёт время по Календарю (завершить досрочно может ведущий).</p>`}
      </div>`,
      buttons: [
        { action: "ok", label: "Возвести", default: true,
          callback: (e, btn) => ({
            key: btn.form.elements.key.value,
            instant: gm && !!btn.form.elements.instant?.checked,
            free: gm && !!btn.form.elements.free?.checked
          }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const instant = gm && !!picked.instant;
    const cfg = ESTATE_FORTIFICATIONS[picked.key];
    const paid = await chargeEstateCost(this.actor, cfg?.cost ?? 0, `Укрепление «${cfg?.label ?? picked.key}»`, { free: picked.free });
    if (!paid) return;
    const list = foundry.utils.deepClone(this.actor.system.fortifications ?? []);
    const now = game.time?.worldTime ?? 0;
    list.push({
      id: foundry.utils.randomID(),
      key: picked.key,
      status: instant ? "built" : "building",
      hp: cfg?.hp ?? 0,
      maxHp: cfg?.hp ?? 0,
      finishAt: instant ? 0 : now + (cfg?.buildDays ?? 14) * 86400
    });
    await this.actor.update({ "system.fortifications": list });
  }

  static async _onFinishFortification(event, target) {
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

  static async _onRepairFortification(event, target) {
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

  static async _onDeleteFortification(event, target) {
    if (!this.isEditable) return;
    const id = target.closest("[data-fort-id]")?.dataset.fortId;
    const list = (this.actor.system.fortifications ?? []).filter(x => x.id !== id);
    await this.actor.update({ "system.fortifications": list });
  }

  static async _onAddTrap() {
    if (!this.isEditable) return;
    const d = this.actor.system.derived;
    if (d.trapsUsed >= d.trapsMax) {
      return ui.notifications.warn(`Достигнут лимит ловушек (${d.trapsUsed}/${d.trapsMax} = Ранг × 2).`);
    }
    const opts = Object.values(ESTATE_TRAPS)
      .map(t => `<option value="${esc(t.key)}">${esc(t.label)} (${t.cost} кр., СЛ ${t.dc}${t.damage ? `, ${t.damage}` : ""})</option>`).join("");
    const gm = !!game.user?.isGM;
    const picked = await DialogV2.wait({
      window: { title: "Установить ловушку / оберег", icon: "fa-solid fa-skull-crossbones" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 480 },
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group"><label>Тип ловушки (свободно ${d.trapsMax - d.trapsUsed} из ${d.trapsMax})</label><select name="key">${opts}</select></div>
        ${gm ? `<label class="vd-cb-chk"><input type="checkbox" name="free"> Без списания крон (бесплатно)</label>` : ""}
      </div>`,
      buttons: [
        { action: "ok", label: "Установить", default: true,
          callback: (e, btn) => ({ key: btn.form.elements.key.value, free: gm && !!btn.form.elements.free?.checked }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel" || !picked.key) return;
    const cfg = ESTATE_TRAPS[picked.key];
    const paid = await chargeEstateCost(this.actor, cfg?.cost ?? 0, `Ловушка «${cfg?.label ?? picked.key}»`, { free: picked.free });
    if (!paid) return;
    const list = foundry.utils.deepClone(this.actor.system.traps ?? []);
    list.push({ id: foundry.utils.randomID(), key: picked.key, armed: true });
    await this.actor.update({ "system.traps": list });
  }

  static async _onToggleTrap(event, target) {
    if (!this.isEditable) return;
    const id = target.closest("[data-trap-id]")?.dataset.trapId;
    const list = foundry.utils.deepClone(this.actor.system.traps ?? []);
    const row = list.find(x => x.id === id);
    if (!row) return;
    row.armed = !row.armed;
    await this.actor.update({ "system.traps": list });
  }

  static async _onDeleteTrap(event, target) {
    if (!this.isEditable) return;
    const id = target.closest("[data-trap-id]")?.dataset.trapId;
    const list = (this.actor.system.traps ?? []).filter(x => x.id !== id);
    await this.actor.update({ "system.traps": list });
  }

  static async _onAddStaff(_event, _target, presetNpc = null) {
    if (!this.isEditable) return;
    const roles = Object.values(ESTATE_STAFF);
    const firstWage = roles[0]?.wage ?? 0;
    const opts = roles.map(s => `<option value="${esc(s.key)}" data-wage="${s.wage}">${esc(s.label)} (${s.wage} кр./мес.)</option>`).join("");
    const picked = await DialogV2.wait({
      window: { title: "Нанять персонал", icon: "fa-solid fa-users" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 440 },
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group"><label>Должность</label><select name="role">${opts}</select></div>
        <div class="form-group"><label>Непись</label><select name="actorUuid">${npcOptions(presetNpc?.uuid ?? "")}</select></div>
        <div class="form-group"><label>Имя работника</label><input type="text" name="name" value="${esc(presetNpc?.name ?? "")}" placeholder="Матвей / Гарнизонный боец" autofocus></div>
        <div class="form-group"><label>Жалование (кр./мес.)</label><input type="number" name="wage" value="${firstWage}" min="0" step="1"></div>
      </div>`,
      render: (_ev, dlg) => {
        const root = dlg.element;
        const sel = root?.querySelector("select[name='role']");
        const wageEl = root?.querySelector("input[name='wage']");
        sel?.addEventListener("change", () => {
          const defWage = ESTATE_STAFF[sel.value]?.wage ?? 0;
          if (wageEl) wageEl.value = String(defWage);
        });
        // Выбрали непися — имя работника берётся у него, если поле пустое или в нём имя прежнего непися
        const npcSel = root?.querySelector("select[name='actorUuid']");
        const nameEl = root?.querySelector("input[name='name']");
        let autoName = nameEl?.value ?? "";
        npcSel?.addEventListener("change", () => {
          if (!nameEl || (nameEl.value.trim() && nameEl.value !== autoName)) return;
          autoName = npcSel.value ? (fromUuidSync(npcSel.value)?.name ?? "") : "";
          nameEl.value = autoName;
        });
      },
      buttons: [
        { action: "ok", label: "Нанять", default: true,
          callback: (e, btn) => {
            const role = btn.form.elements.role.value;
            const rawWage = btn.form.elements.wage?.value?.trim();
            const parsed = rawWage === "" ? null : Math.max(0, Math.floor(Number(rawWage)));
            const actorUuid = btn.form.elements.actorUuid?.value ?? "";
            return {
              role,
              actorUuid,
              name: btn.form.elements.name.value.trim() || (actorUuid ? fromUuidSync(actorUuid)?.name : "") || ESTATE_STAFF[role]?.label,
              wage: Number.isFinite(parsed) ? parsed : null
            };
          } },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const list = foundry.utils.deepClone(this.actor.system.staff ?? []);
    list.push({ id: foundry.utils.randomID(), role: picked.role, name: picked.name, wage: picked.wage, paid: true,
      actorUuid: picked.actorUuid ?? "" });
    await this.actor.update({ "system.staff": list });
  }

  /** Привязать к слуге непися (или отвязать — npc = null). Имя слуги берётся у непися, если оно было по умолчанию. */
  static async _setStaffNpc(id, npc) {
    const list = foundry.utils.deepClone(this.actor.system.staff ?? []);
    const row = list.find(s => s.id === id);
    if (!row) return;
    const oldNpcName = row.actorUuid ? fromUuidSync(row.actorUuid)?.name : null;
    const defaultName = !row.name || row.name === ESTATE_STAFF[row.role]?.label || (oldNpcName && row.name === oldNpcName);
    row.actorUuid = npc?.uuid ?? "";
    if (npc && defaultName) row.name = npc.name;
    await this.actor.update({ "system.staff": list });
  }

  static async _onLinkStaffNpc(_event, target) {
    if (!this.isEditable) return;
    const id = target.closest("[data-staff-id]")?.dataset.staffId;
    const row = (this.actor.system.staff ?? []).find(s => s.id === id);
    if (!row) return;
    const { people, monsters } = npcCandidates();
    if (!people.length && !monsters.length) {
      return ui.notifications.info("В мире нет неписей: создайте персонажа без игрока или чудовище — или перетащите его на строку слуги.");
    }
    const uuid = await DialogV2.wait({
      window: { title: `Непись для «${row.name || ESTATE_STAFF[row.role]?.label}»`, icon: "fa-solid fa-user-tag" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">Слуга станет этим неписем: его лист откроется из строки персонала. Можно также перетащить непися на строку.</p>
        <div class="form-group"><label>Непись</label><select name="actorUuid">${npcOptions(row.actorUuid)}</select></div>
      </div>`,
      buttons: [
        { action: "ok", label: "Привязать", default: true, callback: (_e, btn) => btn.form.elements.actorUuid.value },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (typeof uuid !== "string" || uuid === "cancel") return;
    const npc = uuid ? fromUuidSync(uuid) : null;
    if (uuid && !isNpcActor(npc)) return refuse("Этот актёр не найден или принадлежит игроку.");
    await EstateSheetImpl._setStaffNpc.call(this, id, npc);
  }

  static async _onUnlinkStaffNpc(_event, target) {
    if (!this.isEditable) return;
    const id = target.closest("[data-staff-id]")?.dataset.staffId;
    if (id) await EstateSheetImpl._setStaffNpc.call(this, id, null);
  }

  static _onOpenStaffNpc(_event, target) {
    const uuid = target.closest("[data-npc-uuid]")?.dataset.npcUuid;
    const doc = uuid ? fromUuidSync(uuid) : null;
    if (doc?.testUserPermission(game.user, "LIMITED")) doc.sheet?.render(true);
  }

  static async _onDeleteStaff(event, target) {
    if (!this.isEditable) return;
    const id = target.closest("[data-staff-id]")?.dataset.staffId;
    const list = (this.actor.system.staff ?? []).filter(x => x.id !== id);
    await this.actor.update({ "system.staff": list });
  }

  static async _onAddOwner() {
    if (!this.isEditable) return;
    const current = new Set((this.actor.system.owners ?? []).filter(Boolean));
    const canSee = a => game.user.isGM || a.testUserPermission(game.user, "LIMITED");
    const party = partyActors().filter(canSee);
    const partyIds = new Set(party.map(a => a.id));
    const rest = (game.actors?.contents ?? [])
      .filter(a => a.type === "character" && !partyIds.has(a.id) && canSee(a))
      .sort((a, b) => compareRu(a.name, b.name));
    const candidates = [...party, ...rest].filter(a => !current.has(a.uuid));
    if (!candidates.length) {
      return ui.notifications.info("Все персонажи мира уже привязаны к этому владению.");
    }
    const rows = candidates.map(a => `
      <label class="vd-cb-chk vd-est-pick-row">
        <input type="checkbox" name="ownerUuid" value="${esc(a.uuid)}">
        <img src="${esc(a.img)}" alt="" width="22" height="22">
        <span>${esc(a.name)}</span>
      </label>`).join("");
    const picked = await DialogV2.wait({
      window: { title: `Привязать персонажей к «${this.actor.name}»`, icon: "fa-solid fa-user-plus" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">Отметьте одного или нескольких персонажей (права доступа Foundry при этом не меняются).</p>
        <div class="vd-est-pick-list">${rows}</div>
      </div>`,
      buttons: [
        {
          action: "ok", label: "Привязать", default: true,
          callback: (_e, btn) => [...btn.form.querySelectorAll('input[name="ownerUuid"]:checked')].map(el => el.value)
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!Array.isArray(picked) || !picked.length) return;
    const next = [...new Set([...current, ...picked])];
    await this.actor.update({ "system.owners": next });
  }

  static async _onRemoveOwner(_event, target) {
    if (!this.isEditable) return;
    const uuid = target.closest("[data-owner-uuid]")?.dataset.ownerUuid;
    if (!uuid) return;
    const next = (this.actor.system.owners ?? []).filter(u => u && u !== uuid);
    await this.actor.update({ "system.owners": next });
  }

  static _onOpenOwner(_event, target) {
    const uuid = target.closest("[data-owner-uuid]")?.dataset.ownerUuid;
    const doc = uuid ? fromUuidSync(uuid) : null;
    doc?.sheet?.render(true);
  }

  /** Ручная правка показателя в шапке (ведущий): пустое поле — вернуть расчёт. */
  static async _onEditKpi(_event, target) {
    if (!this.isEditable || !game.user.isGM) return;
    const key = target.closest("[data-kpi]")?.dataset.kpi;
    const meta = ESTATE_KPI_LABELS[key];
    if (!meta) return;
    const d = this.actor.system.derived ?? {};
    const auto = d.auto?.[key] ?? 0;
    const cur = d.manual?.[key] ? this.actor.system.overrides?.[key] : "";
    const res = await DialogV2.wait({
      window: { title: `${meta.label}: ручная правка`, icon: "fa-solid fa-pen" },
      classes: ["vedmak", "vedmak-dialog", "check-dialog"],
      position: { width: 380 },
      content: `<div class="vedmak-roll-dialog"><div class="dlg-body">
        <div class="form-group"><label>${esc(meta.label)}${meta.unit ? ` (${esc(meta.unit)})` : ""}</label>
          <input type="number" name="value" min="0" step="1" value="${esc(String(cur ?? ""))}" placeholder="Расчёт: ${auto}" autofocus></div>
        <p class="hint">По расчёту — <b>${auto}</b>. Оставьте поле пустым, чтобы снова считать автоматически.</p>
      </div></div>`,
      buttons: [
        { action: "save", label: "Сохранить", icon: "fa-solid fa-check", default: true,
          callback: (_e, button) => button.form.elements.value.value },
        { action: "reset", label: "Вернуть расчёт", icon: "fa-solid fa-rotate-left", callback: () => "" }
      ],
      rejectClose: false
    });
    if (res === null || res === undefined) return;
    const n = Math.floor(Number(res));
    const value = String(res).trim() === "" || !Number.isFinite(n) || n < 0 ? null : n;
    await this.actor.update({ [`system.overrides.${key}`]: value });
  }

  static async _onResetBaseUpkeep() {
    if (!this.isEditable) return;
    await this.actor.update({ "system.upkeep.customBase": null });
  }

  static async _onPayUpkeep() {
    if (!this.isEditable) return;
    await payMonthlyUpkeep(this.actor);
  }
  static async _onRollHarvest() {
    if (!this.isEditable) return;
    await rollEstateHarvest(this.actor);
  }
  static async _onRollEvent() {
    if (!this.isEditable) return;
    await rollEstateEvent(this.actor);
  }

  static async _onBuyAesthetic() {
    if (!this.isEditable) return;
    const d = this.actor.system.derived;
    const cur = Number(this.actor.system.renown?.aestheticPurchased) || 0;
    if (cur >= d.aestheticCap) return ui.notifications.warn(`Достигнут лимит эстетики для Ранга ${ROMAN_RANK[d.rank]} (${cur}/${d.aestheticCap}).`);
    const gm = !!game.user?.isGM;
    const picked = await DialogV2.wait({
      window: { title: "Эстетика владения (+1 ОИ)", icon: "fa-solid fa-crown" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<div class="vedmak-roll-dialog">
        <p>Вложить <b>500 кр.</b> в отделку и убранство владения? Известность вырастет на <b>+1 ОИ</b> (${cur + 1}/${d.aestheticCap}).</p>
        ${gm ? `<label class="vd-cb-chk"><input type="checkbox" name="free"> Без списания крон (бесплатно)</label>` : ""}
      </div>`,
      buttons: [
        { action: "ok", label: "Оплатить 500 кр.", default: true, callback: (_e, btn) => ({ free: gm && !!btn.form.elements.free?.checked }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const paid = await chargeEstateCost(this.actor, 500, "Эстетика владения (+1 ОИ)", { free: picked.free });
    if (!paid) return;
    await this.actor.update({ "system.renown.aestheticPurchased": cur + 1 });
    ui.notifications.info(`Эстетика владения +1 ОИ (${cur + 1}/${d.aestheticCap}).`);
  }

  static async _onHostFeast() {
    if (!this.isEditable) return;
    const gm = !!game.user?.isGM;
    const picked = await DialogV2.wait({
      window: { title: "Устроить пир (+2 ОИ)", icon: "fa-solid fa-wine-glass" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<div class="vedmak-roll-dialog">
        <p>Устроить званый пир во владении за <b>1 000 кр.</b>? Известность вырастет на <b>+2 ОИ</b>.</p>
        ${gm ? `<label class="vd-cb-chk"><input type="checkbox" name="free"> Без списания крон (бесплатно)</label>` : ""}
      </div>`,
      buttons: [
        { action: "ok", label: "Устроить пир (1 000 кр.)", default: true, callback: (_e, btn) => ({ free: gm && !!btn.form.elements.free?.checked }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const paid = await chargeEstateCost(this.actor, 1000, "Пир во владении (+2 ОИ)", { free: picked.free });
    if (!paid) return;
    const cur = Number(this.actor.system.renown?.eventsBonus) || 0;
    await this.actor.update({ "system.renown.eventsBonus": cur + 2 });
    ui.notifications.info("Пир во владении проведён: +2 к Очкам Известности!");
  }

  static async _onInvestRuin() {
    if (!this.isEditable) return;
    const cur = Number(this.actor.system.ruin?.invested) || 0;
    const next = cur + 2000;
    const gm = !!game.user?.isGM;
    const picked = await DialogV2.wait({
      window: { title: "Восстановление руин (+2 000 кр.)", icon: "fa-solid fa-hammer" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 430 },
      content: `<div class="vedmak-roll-dialog">
        <p>Вложить <b>2 000 кр.</b> в восстановление руин (всего станет <b>${next.toLocaleString("ru-RU")} кр.</b>)?</p>
        ${gm ? `<label class="vd-cb-chk"><input type="checkbox" name="free"> Без списания крон (бесплатно)</label>` : ""}
      </div>`,
      buttons: [
        { action: "ok", label: "Вложить 2 000 кр.", default: true, callback: (_e, btn) => ({ free: gm && !!btn.form.elements.free?.checked }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const paid = await chargeEstateCost(this.actor, 2000, "Восстановление руин", { free: picked.free });
    if (!paid) return;
    await this.actor.update({ "system.ruin.invested": next });
    const bonusWorkshops = Math.floor(next / 5000);
    ui.notifications.info(`Вложено в восстановление руин: ${next.toLocaleString("ru-RU")} кр.${bonusWorkshops ? ` (открыто мастерских пристроек: ${bonusWorkshops})` : ""}.`);
  }

  static async _onMoveCompartment(event, target) {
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
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: `Переместить «${item.name}»` },
      content: `<div class="form-group"><label>Отсек</label><select name="comp">${opts}</select></div>`,
      ok: { label: "Переместить", callback: (e, btn) => btn.form.elements.comp.value },
      rejectClose: false
    });
    if (dest) {
      const limitErr = checkEstateCompartmentLimit(this.actor, item, dest);
      if (limitErr) return refuse(limitErr);
      await item.setFlag("vedmak", "compartment", dest);
    }
  }

  static _onItemEdit(event, target) {
    this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId)?.sheet?.render(true);
  }

  static async _onItemDelete(event, target) {
    if (!this.isEditable) return;
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (item) await item.delete();
  }

  static async _onRollMirror() {
    if (!this.isEditable) return;
    await rollCursedMirror(this.actor);
  }

  static _onStartSiege() {
    if (!this.isEditable) return;
    game.vedmak?.siege?.open?.({ estateUuid: this.actor.uuid });
  }
}
