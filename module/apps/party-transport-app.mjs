// Окно «Транспорт отряда» (PLAN 4.368, Столп 3):
// Доступно и ведущему, и игрокам: игроки видят состояние повозки/драккара/табора, скорость, укрытие,
// улучшения, вес груза и кнопку багажника; ведущий выбирает архетип, правит прочность/урон,
// чинит, ставит улучшения, управляет фуражом, упряжкой и привязкой актёра-багажника.

import { SYSTEM_ID, compareRu, esc, once, partyActors, refuse } from "../util.mjs";
import { playSound } from "../fx/sounds.mjs";
import { ensureRareCss } from "./lazy-ui.mjs";
import {
  TRANSPORT_PRESETS,
  TRANSPORT_UPGRADES,
  TRANSPORT_SETTING_KEY,
  getPartyTransport,
  savePartyTransport,
  createPartyTransport,
  switchTransportPreset,
  computeTransportSummary,
  countAllRations,
  createTransportCargoActor,
  consumeTransportSupplies,
  toggleTransportUpgrade,
  adjustTransportHp,
  repairTransportWithSkill,
  repairTransportForCrowns
} from "../campaign/party-transport.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

/** Собрать список возможных плательщиков (герои отряда + привязанный багажник с кронами). */
function listPayers(summary) {
  const out = [];
  for (const h of partyActors()) {
    out.push({
      uuid: h.uuid,
      name: h.name,
      crowns: Math.max(0, Math.floor(Number(h.system?.money?.crowns ?? 0)))
    });
  }
  if (summary?.cargoActor) {
    out.push({
      uuid: summary.cargoActor.uuid,
      name: `${summary.cargoActor.name} (казна транспорта)`,
      crowns: Math.max(0, Math.floor(Number(summary.cargoActor.system?.money?.crowns ?? 0)))
    });
  }
  return out;
}

export class PartyTransportApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-party-transport",
    classes: ["vedmak", "vd-tool-win", "vd-transport-app"],
    window: { title: "Транспорт отряда", icon: "fa-solid fa-caravan", resizable: true },
    position: { width: 860, height: 640 },
    actions: {
      selectPreset: PartyTransportApp.#onSelectPreset,
      togglePresetPicker: PartyTransportApp.#onTogglePresetPicker,
      disbandTransport: PartyTransportApp.#onDisbandTransport,
      createCargo: PartyTransportApp.#onCreateCargo,
      openCargo: PartyTransportApp.#onOpenCargo,
      adjustHp: PartyTransportApp.#onAdjustHp,
      applyDamage: PartyTransportApp.#onApplyDamage,
      repairSkill: PartyTransportApp.#onRepairSkill,
      repairCrowns: PartyTransportApp.#onRepairCrowns,
      adjustFodder: PartyTransportApp.#onAdjustFodder,
      consumeDay: PartyTransportApp.#onConsumeDay,
      toggleUpgrade: PartyTransportApp.#onToggleUpgrade,
      buyUpgrade: PartyTransportApp.#onBuyUpgrade,
      openCamp: PartyTransportApp.#onOpenCamp
    }
  };

  static PARTS = {
    body: {
      template: "systems/vedmak/templates/apps/party-transport.hbs",
      scrollable: [".vd-pt-scroll"]
    }
  };

  showPresetPicker = false;
  #hookIds = [];

  static async open() {
    ensureRareCss();
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    const app = existing ?? new this();
    await app.render({ force: true });
    if (app.element) app.bringToFront?.();
    return app;
  }

  static refresh() {
    const app = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (!app?.rendered) return;
    const active = document.activeElement;
    if (active && app.element?.contains(active) && active.matches?.("input[type='text'], input[type='number'], textarea")) {
      return;
    }
    app.render();
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const onSetting = setting => {
      if (setting?.key === `${SYSTEM_ID}.${TRANSPORT_SETTING_KEY}`) PartyTransportApp.refresh();
    };
    const onCargoChange = doc => {
      const tr = getPartyTransport();
      if (!tr?.cargoActorUuid) return;
      const actor = doc?.documentName === "Item" ? doc.parent : doc;
      if (actor?.uuid === tr.cargoActorUuid) PartyTransportApp.refresh();
    };
    for (const [hook, fn] of [
      ["updateSetting", onSetting],
      ["createSetting", onSetting],
      ["deleteSetting", onSetting],
      ["createItem", onCargoChange],
      ["updateItem", onCargoChange],
      ["deleteItem", onCargoChange],
      ["updateActor", onCargoChange]
    ]) {
      this.#hookIds.push([hook, Hooks.on(hook, fn)]);
    }
  }

  async _onClose(options) {
    for (const [hook, id] of this.#hookIds) Hooks.off(hook, id);
    this.#hookIds = [];
    return super._onClose(options);
  }

  async _prepareContext() {
    const isGM = Boolean(game.user?.isGM);
    const transport = getPartyTransport();
    const summary = transport ? computeTransportSummary(transport) : null;
    const rations = countAllRations({ transport });

    const presets = Object.values(TRANSPORT_PRESETS).map(p => ({
      ...p,
      terrainTag: p.sea ? "Морской" : (p.water ? "Водный" : "Сухопутный"),
      current: summary?.presetKey === p.key
    }));

    const lootActors = isGM
      ? [...(game.actors ?? [])]
          .filter(a => a.type === "loot")
          .sort((a, b) =>
            (Number(b.system?.kind === "cart") - Number(a.system?.kind === "cart"))
            || compareRu(a.name, b.name)
          )
          .map(a => ({
            uuid: a.uuid,
            label: `${a.system?.kind === "cart" ? "★ " : ""}${a.name} (${Math.round((Number(a.system?.load?.weight) || 0) * 10) / 10}${a.system?.capacity ? `/${a.system.capacity}` : ""} кг)`,
            selected: summary?.cargoActorUuid === a.uuid
          }))
      : [];

    const missingHp = summary ? Math.max(0, summary.hpMax - summary.hp) : 0;

    return {
      isGM,
      hasTransport: Boolean(summary),
      showPresetPicker: isGM && (!summary || this.showPresetPicker),
      summary,
      rations,
      presets,
      lootActors,
      missingHp,
      repairCrownCost: missingHp * 2,
      needsRepair: missingHp > 0
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;
    if (!el || !game.user?.isGM) return;

    const bindField = (selector, transform) => {
      el.querySelector(selector)?.addEventListener("change", async ev => {
        const cur = getPartyTransport({ includeInactive: true });
        if (!cur) return;
        const patch = transform(ev.currentTarget);
        if (!patch) return;
        await savePartyTransport({ ...cur, ...patch });
        this.render();
      });
    };

    bindField('input[name="transportName"]', inp => ({ name: inp.value.trim() || curFallbackName() }));
    bindField('input[name="horses"]', inp => ({ horses: Math.max(0, Math.round(Number(inp.value) || 0)) }));
    bindField('input[name="fodderDays"]', inp => ({ fodderDays: Math.max(0, Math.round(Number(inp.value) || 0)) }));
    bindField('input[name="kmDay"]', inp => ({ kmDay: Math.max(4, Math.round(Number(inp.value) || 20)) }));
    bindField('input[name="capacity"]', inp => ({ capacity: Math.max(20, Math.round(Number(inp.value) || 400)) }));
    bindField('input[name="crew"]', inp => ({ crew: inp.value.trim() }));
    bindField('textarea[name="notes"]', inp => ({ notes: inp.value.trim() }));
    bindField('select[name="cargoActorUuid"]', sel => ({ cargoActorUuid: sel.value || "" }));

    function curFallbackName() {
      const t = getPartyTransport({ includeInactive: true });
      return TRANSPORT_PRESETS[t?.preset]?.shortLabel || "Транспорт отряда";
    }
  }

  static async #onSelectPreset(_event, target) {
    if (!game.user?.isGM) return;
    const presetKey = target?.dataset?.preset;
    if (!TRANSPORT_PRESETS[presetKey]) return;
    const existing = getPartyTransport({ includeInactive: true });
    if (existing) {
      await switchTransportPreset(presetKey, { syncCargoCapacity: true });
    } else {
      await createPartyTransport(presetKey);
      playSound("ui-click");
    }
    this.showPresetPicker = false;
    this.render();
  }

  static #onTogglePresetPicker() {
    if (!game.user?.isGM) return;
    this.showPresetPicker = !this.showPresetPicker;
    this.render();
  }

  static async #onDisbandTransport() {
    if (!game.user?.isGM) return;
    const tr = getPartyTransport();
    if (!tr) return;
    const ok = await DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: "Распустить транспорт отряда?", icon: "fa-solid fa-trash" },
      content: `<p>Убрать <b>${esc(tr.name)}</b> из активного транспорта отряда? Привязанный актёр-багажник останется в мире со всеми вещами.</p>`,
      yes: { label: "Распустить" },
      no: { label: "Отмена" }
    });
    if (!ok) return;
    await savePartyTransport(null);
    this.showPresetPicker = false;
    this.render();
  }

  static async #onCreateCargo() {
    if (!game.user?.isGM) return;
    return once(this, "createCargo", async () => {
      const actor = await createTransportCargoActor();
      this.render();
      if (actor) actor.sheet?.render({ force: true });
    });
  }

  static #onOpenCargo() {
    const tr = getPartyTransport();
    const summary = computeTransportSummary(tr);
    if (!summary?.cargoActor) return refuse("Багажник ещё не привязан к транспорту.");
    if (!summary.canOpenCargo) return refuse("У вас нет прав на просмотр багажника.");
    summary.cargoActor.sheet?.render({ force: true });
  }

  static async #onAdjustHp(_event, target) {
    if (!game.user?.isGM) return;
    const delta = Number(target?.dataset?.delta) || 0;
    if (!delta) return;
    await adjustTransportHp(delta);
    this.render();
  }

  static async #onApplyDamage() {
    if (!game.user?.isGM) return;
    const summary = computeTransportSummary();
    if (!summary) return;
    const picked = await DialogV2.wait({
      window: { title: `Урон транспорту · ${summary.name}`, icon: "fa-solid fa-burst" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 380 },
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group">
          <label>Величина урона</label>
          <input type="number" name="dmg" value="10" min="1" max="500" step="1">
        </div>
        <div class="form-group">
          <label class="vd-chk"><input type="checkbox" name="useSp" checked> Учесть ПБ обшивки (${summary.sp})</label>
        </div>
      </div>`,
      buttons: [
        {
          action: "apply",
          label: "Нанести урон",
          default: true,
          callback: (_ev, btn) => ({
            dmg: Math.max(1, Math.round(Number(btn.form.elements.dmg?.value) || 0)),
            useSp: Boolean(btn.form.elements.useSp?.checked)
          })
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    await adjustTransportHp(-picked.dmg, { useSp: picked.useSp });
    this.render();
  }

  static async #onRepairSkill() {
    if (!game.user?.isGM) return;
    const summary = computeTransportSummary();
    if (!summary) return;
    const heroes = partyActors().sort((a, b) =>
      (b.system?.skills?.crafting?.base ?? 0) - (a.system?.skills?.crafting?.base ?? 0)
    );
    if (!heroes.length) return refuse("В партии нет персонажей для броска Ремесла.");
    let pickedUuid = heroes[0].uuid;
    if (heroes.length > 1) {
      const opts = heroes.map(h =>
        `<option value="${esc(h.uuid)}">${esc(h.name)} (Ремесло ${h.system?.skills?.crafting?.base ?? 0})</option>`
      ).join("");
      const dc = summary.hasToolRack ? 12 : 14;
      const res = await DialogV2.wait({
        window: { title: `Починка «${summary.name}»`, icon: "fa-solid fa-hammer" },
        classes: ["vedmak", "vedmak-dialog"],
        position: { width: 400 },
        content: `<div class="vedmak-roll-dialog">
          <p class="hint">Проверка Ремесла против СЛ ${dc}${summary.hasToolRack ? " (Кузнечный ларь снижает СЛ и добавляет +3 прочности)" : ""}.</p>
          <div class="form-group"><label>Кто чинит</label><select name="actorUuid">${opts}</select></div>
        </div>`,
        buttons: [
          { action: "roll", label: "Бросить Ремесло", default: true, callback: (_e, b) => b.form.elements.actorUuid.value },
          { action: "cancel", label: "Отмена" }
        ],
        rejectClose: false
      });
      if (!res || res === "cancel") return;
      pickedUuid = res;
    }
    await repairTransportWithSkill(pickedUuid);
    this.render();
  }

  static async #onRepairCrowns() {
    if (!game.user?.isGM) return;
    const summary = computeTransportSummary();
    if (!summary) return;
    const missing = Math.max(0, summary.hpMax - summary.hp);
    if (missing <= 0) return ui.notifications?.info?.("Транспорт полностью исправен.");
    const cost = missing * 2;
    const payers = listPayers(summary);
    const payerOpts = [
      `<option value="__free__">Без оплаты (решение ведущего)</option>`,
      ...payers.map(p => `<option value="${esc(p.uuid)}">${esc(p.name)} (${p.crowns} кр.)</option>`)
    ].join("");
    const picked = await DialogV2.wait({
      window: { title: `Починка в мастерской · ${summary.name}`, icon: "fa-solid fa-wrench" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">Восстановление <b>+${missing}</b> прочности (${summary.hp} → ${summary.hpMax}). Цена у плотника/корабела: <b>${cost} кр.</b></p>
        <div class="form-group"><label>Оплата</label><select name="payerUuid">${payerOpts}</select></div>
      </div>`,
      buttons: [
        { action: "pay", label: "Починить полностью", default: true, callback: (_e, b) => b.form.elements.payerUuid.value },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    await repairTransportForCrowns({ payerUuid: picked === "__free__" ? "" : picked, free: picked === "__free__" });
    this.render();
  }

  static async #onAdjustFodder(_event, target) {
    if (!game.user?.isGM) return;
    const delta = Number(target?.dataset?.delta) || 0;
    const cur = getPartyTransport({ includeInactive: true });
    if (!cur || !delta) return;
    await savePartyTransport({ ...cur, fodderDays: Math.max(0, (cur.fodderDays || 0) + delta) });
    playSound("ui-click");
    this.render();
  }

  static async #onConsumeDay() {
    if (!game.user?.isGM) return;
    return once(this, "consumeDay", async () => {
      const summary = computeTransportSummary();
      await consumeTransportSupplies({
        days: 1,
        includeFodder: Boolean(summary?.needsFodder),
        toChat: true,
        placeName: summary?.name || "Стоянка"
      });
      this.render();
    });
  }

  static async #onToggleUpgrade(_event, target) {
    if (!game.user?.isGM) return;
    const key = target?.dataset?.upgrade;
    if (!TRANSPORT_UPGRADES[key]) return;
    await toggleTransportUpgrade(key, { payCrowns: false });
    this.render();
  }

  static async #onBuyUpgrade(_event, target) {
    if (!game.user?.isGM) return;
    const key = target?.dataset?.upgrade;
    const upg = TRANSPORT_UPGRADES[key];
    if (!upg) return;
    const summary = computeTransportSummary();
    if (!summary) return;
    const payers = listPayers(summary);
    if (!payers.length) return refuse("Нет героев или багажника для оплаты кронами.");
    const payerOpts = payers.map(p =>
      `<option value="${esc(p.uuid)}">${esc(p.name)} (${p.crowns} кр.)</option>`
    ).join("");
    const payerUuid = await DialogV2.wait({
      window: { title: `Купить улучшение: ${upg.label}`, icon: upg.icon },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint"><b>${esc(upg.label)}</b> — ${esc(upg.effect)}.<br>Стоимость установки: <b>${upg.cost} кр.</b></p>
        <div class="form-group"><label>Кто оплачивает</label><select name="payerUuid">${payerOpts}</select></div>
      </div>`,
      buttons: [
        { action: "buy", label: `Оплатить (${upg.cost} кр.)`, default: true, callback: (_e, b) => b.form.elements.payerUuid.value },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!payerUuid || payerUuid === "cancel") return;
    await toggleTransportUpgrade(key, { payCrowns: true, payerUuid });
    this.render();
  }

  static async #onOpenCamp() {
    const { openPartyCamp } = await import("../combat/camp.mjs");
    await openPartyCamp({ mode: "night" });
  }
}
