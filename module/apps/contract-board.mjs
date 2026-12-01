// Окно «Доска заказов и фракции» (PLAN 4.289): журнал ведьмачьих контрактов и квестов кампании + трекер
// репутации королевств и фракций. Доступно и ведущему, и игрокам (скрытые записи и заметки ведущего изолированы).

import { compareRu, esc, refuse } from "../util.mjs";
import { partyActors } from "./gm-screen.mjs";
import {
  CONTRACT_STATUSES, STANDING_LEVELS, DEFAULT_FACTIONS,
  contracts, saveContracts, newContract, postContractNotice, completeContract,
  openContractMystery, spawnContractMonsters, parseCrownsAmount,
  factions, saveFactions, newFaction, shiftFactionStanding, standingInfo, factionCrest
} from "../campaign/contracts.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export class ContractBoardApp extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-contracts",
    classes: ["vedmak", "vedmak-dialog", "contract-board"],
    window: { title: "Доска заказов и фракции", icon: "fa-solid fa-scroll", resizable: true },
    position: { width: 960, height: 680 },
    actions: {
      switchTab: ContractBoardApp.#onSwitchTab,
      setFilter: ContractBoardApp.#onSetFilter,
      pickContract: ContractBoardApp.#onPickContract,
      addContract: ContractBoardApp.#onAddContract,
      editContract: ContractBoardApp.#onEditContract,
      deleteContract: ContractBoardApp.#onDeleteContract,
      setStatus: ContractBoardApp.#onSetStatus,
      toggleVisible: ContractBoardApp.#onToggleVisible,
      toggleStep: ContractBoardApp.#onToggleStep,
      addStep: ContractBoardApp.#onAddStep,
      deleteStep: ContractBoardApp.#onDeleteStep,
      postNotice: ContractBoardApp.#onPostNotice,
      completeOrder: ContractBoardApp.#onCompleteOrder,
      toMystery: ContractBoardApp.#onToMystery,
      spawnMonsters: ContractBoardApp.#onSpawnMonsters,
      flyMap: ContractBoardApp.#onFlyMap,
      pickFaction: ContractBoardApp.#onPickFaction,
      addFaction: ContractBoardApp.#onAddFaction,
      editFaction: ContractBoardApp.#onEditFaction,
      deleteFaction: ContractBoardApp.#onDeleteFaction,
      shiftStanding: ContractBoardApp.#onShiftStanding,
      resetFactions: ContractBoardApp.#onResetFactions
    }
  };

  static PARTS = {
    body: {
      template: "systems/vedmak/templates/apps/contract-board.hbs",
      scrollable: [".vd-cb-list", ".vd-cb-detail"]
    }
  };

  tab = "contracts";
  filter = "all";
  selectedContract = "";
  selectedFaction = "";

  static open(opts = {}) {
    const app = foundry.applications.instances.get("vedmak-contracts") ?? new ContractBoardApp();
    if (opts.tab) app.tab = opts.tab;
    if (opts.contractId) { app.tab = "contracts"; app.selectedContract = opts.contractId; }
    if (opts.factionId) { app.tab = "factions"; app.selectedFaction = opts.factionId; }
    app.render({ force: true });
    return app;
  }

  static refresh() {
    foundry.applications.instances.get("vedmak-contracts")?.render();
  }

  async _prepareContext() {
    const gm = game.user.isGM;
    const allContracts = contracts().filter(c => gm || c.visible);
    const counts = {
      all: allContracts.length,
      available: allContracts.filter(c => c.status === "available").length,
      active: allContracts.filter(c => c.status === "active").length,
      done: allContracts.filter(c => c.status === "done").length
    };
    const filtered = this.filter === "all"
      ? allContracts
      : allContracts.filter(c => c.status === this.filter);

    if (!filtered.some(c => c.id === this.selectedContract)) {
      this.selectedContract = filtered[0]?.id ?? "";
    }

    const allFactions = factions().filter(f => gm || f.visible);
    const facMap = new Map(allFactions.map(f => [f.id, f]));

    const contractList = filtered.map(c => {
      const st = CONTRACT_STATUSES[c.status] ?? CONTRACT_STATUSES.available;
      const doneSteps = (c.steps ?? []).filter(s => s.done).length;
      const totalSteps = (c.steps ?? []).length;
      return {
        ...c,
        selected: c.id === this.selectedContract,
        statusLabel: st.label,
        statusIcon: st.icon,
        statusTone: st.tone,
        skullsText: "☠".repeat(Math.max(1, Math.min(5, Number(c.skulls) || 3))),
        stepsBadge: totalSteps ? `${doneSteps}/${totalSteps}` : "",
        factionName: facMap.get(c.factionId)?.name ?? ""
      };
    });

    const curRaw = filtered.find(c => c.id === this.selectedContract) ?? null;
    let curContract = null;
    if (curRaw) {
      const st = CONTRACT_STATUSES[curRaw.status] ?? CONTRACT_STATUSES.available;
      const monsterEntry = curRaw.monsterUuid ? fromUuidSync(curRaw.monsterUuid) : null;
      const fac = facMap.get(curRaw.factionId) ?? null;
      curContract = {
        ...curRaw,
        statusLabel: st.label,
        statusIcon: st.icon,
        statusTone: st.tone,
        skullsText: "☠ ".repeat(Math.max(1, Math.min(5, Number(curRaw.skulls) || 3))).trim(),
        monsterName: monsterEntry?.name ?? "",
        factionName: fac?.name ?? "",
        factionCrest: fac ? factionCrest(fac) : "",
        stampLabel: curRaw.status === "done" ? "Выполнено" : (curRaw.status === "failed" ? "Провален" : (curRaw.haggled ? "Цену сбили" : "")),
        hasMapPoint: Number.isFinite(Number(curRaw.mapLng)) && Number.isFinite(Number(curRaw.mapLat)) && curRaw.mapLng !== null && curRaw.mapLat !== null && !!game.vedmakMap,
        canComplete: gm && curRaw.status !== "done" && curRaw.status !== "failed",
        statuses: Object.entries(CONTRACT_STATUSES).map(([key, cfg]) => ({
          key, label: cfg.label, active: key === curRaw.status
        }))
      };
    }

    if (!allFactions.some(f => f.id === this.selectedFaction)) {
      this.selectedFaction = allFactions[0]?.id ?? "";
    }

    const factionList = allFactions.map(f => {
      const info = standingInfo(f.standing);
      return {
        ...f,
        crest: factionCrest(f),
        selected: f.id === this.selectedFaction,
        standingLabel: info.label,
        standingTone: info.tone,
        standingSigned: `${f.standing > 0 ? "+" : ""}${f.standing}`,
        socialHint: info.socialHint
      };
    });

    const curFacRaw = allFactions.find(f => f.id === this.selectedFaction) ?? null;
    let curFaction = null;
    if (curFacRaw) {
      const info = standingInfo(curFacRaw.standing);
      const scale = [-3, -2, -1, 0, 1, 2, 3].map(v => {
        const lv = STANDING_LEVELS[String(v)];
        return {
          value: v,
          signed: v > 0 ? `+${v}` : String(v),
          label: lv.label,
          tone: lv.tone,
          active: v === curFacRaw.standing
        };
      });
      const relatedContracts = allContracts
        .filter(c => c.factionId === curFacRaw.id)
        .map(c => ({ id: c.id, title: c.title, statusLabel: CONTRACT_STATUSES[c.status]?.label ?? "" }));
      curFaction = {
        ...curFacRaw,
        crest: factionCrest(curFacRaw),
        standingLabel: info.label,
        standingTone: info.tone,
        standingSigned: `${curFacRaw.standing > 0 ? "+" : ""}${curFacRaw.standing}`,
        socialHint: info.socialHint,
        scale,
        deeds: (curFacRaw.deeds ?? []).map(d => ({
          ...d,
          deltaLabel: d.delta > 0 ? `+${d.delta}` : d.delta < 0 ? String(d.delta) : "·",
          tone: d.delta > 0 ? "good" : d.delta < 0 ? "bad" : "neu"
        })),
        relatedContracts
      };
    }

    return {
      gm,
      tab: this.tab,
      isContracts: this.tab === "contracts",
      isFactions: this.tab === "factions",
      filter: this.filter,
      counts,
      contractList,
      curContract,
      factionList,
      curFaction
    };
  }

  static #onSwitchTab(event, target) {
    this.tab = target.dataset.tab || "contracts";
    this.render();
  }

  static #onSetFilter(event, target) {
    this.filter = target.dataset.filter || "all";
    this.render();
  }

  static #onPickContract(event, target) {
    this.selectedContract = target.closest("[data-id]")?.dataset.id ?? "";
    this.tab = "contracts";
    this.render();
  }

  static #onPickFaction(event, target) {
    this.selectedFaction = target.closest("[data-id]")?.dataset.id ?? "";
    this.tab = "factions";
    this.render();
  }

  static async #openContractDialog(existing = null) {
    const facs = factions();
    const pack = game.packs.get("vedmak.bestiary");
    const packEntries = pack ? [...(await pack.getIndex())].map(e => ({ uuid: `Compendium.vedmak.bestiary.Actor.${e._id}`, name: e.name })) : [];
    const worldMonsters = game.actors.filter(a => a.type === "monster").map(a => ({ uuid: a.uuid, name: `[Мир] ${a.name}` }));
    const monsters = [...worldMonsters, ...packEntries.sort((a, b) => compareRu(a.name, b.name))];

    const c = existing ?? newContract();
    const content = `
      <div class="vedmak-roll-dialog">
        <div class="form-group"><label>Название заказа</label><input type="text" name="title" value="${esc(c.title)}" required></div>
        <div class="form-group"><label>Заказчик</label><input type="text" name="client" value="${esc(c.client)}" placeholder="Солтыс, купец, чародейка…"></div>
        <div class="form-group"><label>Локация / край</label><input type="text" name="location" value="${esc(c.location)}" placeholder="Велен, окр. Новиграда…"></div>
        <div class="form-group"><label>Награда</label><input type="text" name="reward" value="${esc(c.reward)}" placeholder="350 крон"></div>
        <div class="form-group"><label>Опасность (1–5 черепов)</label><input type="number" name="skulls" min="1" max="5" value="${Number(c.skulls) || 3}"></div>
        <div class="form-group">
          <label>Связанная фракция и сдвиг репутации</label>
          <div style="display:flex;gap:6px">
            <select name="factionId" style="flex:1">
              <option value="">— нет —</option>
              ${facs.map(f => `<option value="${esc(f.id)}" ${f.id === c.factionId ? "selected" : ""}>${esc(f.name)}</option>`).join("")}
            </select>
            <input type="number" name="factionDelta" min="-3" max="3" value="${Number(c.factionDelta ?? 1)}" style="width:68px" title="Сдвиг репутации при выполнении">
          </div>
        </div>
        <div class="form-group">
          <label>Чудовище из бестиария и количество</label>
          <div style="display:flex;gap:6px">
            <select name="monsterUuid" style="flex:1">
              <option value="">— не указано —</option>
              ${monsters.map(m => `<option value="${esc(m.uuid)}" ${m.uuid === c.monsterUuid ? "selected" : ""}>${esc(m.name)}</option>`).join("")}
            </select>
            <input type="number" name="monsterCount" min="1" max="30" value="${Number(c.monsterCount) || 1}" style="width:68px">
          </div>
        </div>
        <div class="form-group"><label>Текст объявления (видно игрокам)</label><textarea name="summary" rows="3">${esc(c.summary)}</textarea></div>
        <div class="form-group"><label>Секреты ведущего</label><textarea name="gmNotes" rows="2">${esc(c.gmNotes)}</textarea></div>
        <label class="vd-cb-chk"><input type="checkbox" name="visible" ${c.visible ? "checked" : ""}> Показывать игрокам на Доске заказов</label>
      </div>
    `;

    return DialogV2.wait({
      window: { title: existing ? `Править заказ: ${c.title}` : "Новый заказ на Доску", icon: "fa-solid fa-scroll" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 520 },
      content,
      buttons: [
        {
          action: "save", label: "Сохранить", default: true,
          callback: (e, btn) => {
            const f = btn.form.elements;
            return {
              ...c,
              title: f.title.value.trim() || "Без названия",
              client: f.client.value.trim(),
              location: f.location.value.trim(),
              reward: f.reward.value.trim() || "По уговору",
              skulls: Math.max(1, Math.min(5, Number(f.skulls.value) || 3)),
              factionId: f.factionId.value,
              factionDelta: Math.max(-3, Math.min(3, Number(f.factionDelta.value) || 0)),
              monsterUuid: f.monsterUuid.value,
              monsterCount: Math.max(1, Math.min(30, Number(f.monsterCount.value) || 1)),
              summary: f.summary.value.trim(),
              gmNotes: f.gmNotes.value.trim(),
              visible: !!f.visible.checked
            };
          }
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
  }

  static async #onAddContract() {
    if (!game.user.isGM) return refuse("Добавлять заказы может только ведущий.");
    const res = await ContractBoardApp.#openContractDialog(null);
    if (!res || res === "cancel") return;
    const list = contracts();
    list.unshift(res);
    await saveContracts(list);
    this.selectedContract = res.id;
    this.filter = "all";
    this.render();
  }

  static async #onEditContract() {
    if (!game.user.isGM || !this.selectedContract) return;
    const list = contracts();
    const idx = list.findIndex(c => c.id === this.selectedContract);
    if (idx < 0) return;
    const res = await ContractBoardApp.#openContractDialog(list[idx]);
    if (!res || res === "cancel") return;
    list[idx] = res;
    await saveContracts(list);
    this.render();
  }

  static async #onDeleteContract() {
    if (!game.user.isGM || !this.selectedContract) return;
    const list = contracts();
    const c = list.find(x => x.id === this.selectedContract);
    if (!c) return;
    const ok = await DialogV2.confirm({ window: { title: "Удалить заказ" }, content: `<p>Удалить заказ «${esc(c.title)}» с Доски?</p>` });
    if (!ok) return;
    await saveContracts(list.filter(x => x.id !== c.id));
    this.selectedContract = "";
    this.render();
  }

  static async #onSetStatus(event, target) {
    if (!game.user.isGM || !this.selectedContract) return;
    const st = target.dataset.status;
    if (!CONTRACT_STATUSES[st]) return;
    const list = contracts();
    const c = list.find(x => x.id === this.selectedContract);
    if (!c) return;
    c.status = st;
    await saveContracts(list);
    this.render();
  }

  static async #onToggleVisible() {
    if (!game.user.isGM || !this.selectedContract) return;
    const list = contracts();
    const c = list.find(x => x.id === this.selectedContract);
    if (!c) return;
    c.visible = !c.visible;
    await saveContracts(list);
    this.render();
  }

  static async #onToggleStep(event, target) {
    if (!game.user.isGM || !this.selectedContract) return;
    const stepId = target.closest("[data-step-id]")?.dataset.stepId;
    const list = contracts();
    const c = list.find(x => x.id === this.selectedContract);
    const step = c?.steps?.find(s => s.id === stepId);
    if (!step) return;
    step.done = !step.done;
    await saveContracts(list);
    this.render();
  }

  static async #onAddStep() {
    if (!game.user.isGM || !this.selectedContract) return;
    const text = await DialogV2.prompt({
      window: { title: "Новый этап заказа" },
      content: `<div class="form-group"><label>Описание этапа</label><input type="text" name="text" placeholder="Осмотреть руины на рассвете" autofocus></div>`,
      ok: { label: "Добавить", callback: (e, btn) => btn.form.elements.text.value.trim() },
      rejectClose: false
    });
    if (!text) return;
    const list = contracts();
    const c = list.find(x => x.id === this.selectedContract);
    if (!c) return;
    c.steps ??= [];
    c.steps.push({ id: foundry.utils.randomID(), text, done: false });
    await saveContracts(list);
    this.render();
  }

  static async #onDeleteStep(event, target) {
    if (!game.user.isGM || !this.selectedContract) return;
    const stepId = target.closest("[data-step-id]")?.dataset.stepId;
    const list = contracts();
    const c = list.find(x => x.id === this.selectedContract);
    if (!c) return;
    c.steps = (c.steps ?? []).filter(s => s.id !== stepId);
    await saveContracts(list);
    this.render();
  }

  static async #onPostNotice() {
    const c = contracts().find(x => x.id === this.selectedContract);
    if (c) await postContractNotice(c);
  }

  static async #onCompleteOrder() {
    if (!game.user.isGM || !this.selectedContract) return;
    const c = contracts().find(x => x.id === this.selectedContract);
    if (!c) return;
    const party = partyActors();
    const baseAmount = parseCrownsAmount(c.reward);
    const content = `
      <div class="vedmak-roll-dialog">
        <p style="margin:0 0 8px">Закрыть заказ <b>«${esc(c.title)}»</b> как выполненный и выдать награду?</p>
        <div class="form-group"><label>Сумма награды (кроны)</label><input type="number" name="crowns" min="0" value="${baseAmount}"></div>
        <div class="form-group">
          <label>Кому выплатить</label>
          <select name="recipient">
            ${party.length ? `<option value="__split__">Разделить поровну между отрядом (${party.length})</option>` : ""}
            ${party.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")}
            <option value="__none__">Без автовыплаты (отметить вручную)</option>
          </select>
        </div>
      </div>
    `;
    const picked = await DialogV2.wait({
      window: { title: "Сдать заказ", icon: "fa-solid fa-coins" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content,
      buttons: [
        {
          action: "ok", label: "Выплатить и закрыть", default: true,
          callback: (e, btn) => ({
            payCrowns: Number(btn.form.elements.crowns.value) || 0,
            recipientId: btn.form.elements.recipient.value
          })
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    await completeContract(c.id, picked);
    this.render();
  }

  static async #onToMystery() {
    if (!this.selectedContract) return;
    await openContractMystery(this.selectedContract);
    this.render();
  }

  static async #onSpawnMonsters() {
    if (!this.selectedContract) return;
    await spawnContractMonsters(this.selectedContract);
  }

  static async #onFlyMap() {
    const c = contracts().find(x => x.id === this.selectedContract);
    if (!c || c.mapLng === null || c.mapLat === null) return;
    await game.vedmakMap?.flyTo?.(c.mapLng, c.mapLat, 6.8);
  }

  /* ------------------------------ Фракции ------------------------------ */

  static async #openFactionDialog(existing = null) {
    const f = existing ?? newFaction();
    const content = `
      <div class="vedmak-roll-dialog">
        <div class="form-group"><label>Название фракции / державы</label><input type="text" name="name" value="${esc(f.name)}" required></div>
        <div class="form-group"><label>Отношение (−3 Вражда … +3 Союзники)</label><input type="number" name="standing" min="-3" max="3" value="${Number(f.standing) || 0}"></div>
        <div class="form-group"><label>Цвет значка</label><input type="color" name="color" value="${esc(f.color || "#8f7546")}"></div>
        <div class="form-group"><label>Описание (видно игрокам)</label><textarea name="notes" rows="3">${esc(f.notes)}</textarea></div>
        <div class="form-group"><label>Секреты ведущего</label><textarea name="gmNotes" rows="2">${esc(f.gmNotes)}</textarea></div>
        <label class="vd-cb-chk"><input type="checkbox" name="visible" ${f.visible ? "checked" : ""}> Показывать игрокам</label>
      </div>
    `;
    return DialogV2.wait({
      window: { title: existing ? `Править: ${f.name}` : "Новая фракция", icon: "fa-solid fa-shield-halved" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 460 },
      content,
      buttons: [
        {
          action: "save", label: "Сохранить", default: true,
          callback: (e, btn) => {
            const el = btn.form.elements;
            return {
              ...f,
              name: el.name.value.trim() || "Фракция",
              standing: Math.max(-3, Math.min(3, Math.round(Number(el.standing.value) || 0))),
              color: el.color.value || "#8f7546",
              notes: el.notes.value.trim(),
              gmNotes: el.gmNotes.value.trim(),
              visible: !!el.visible.checked
            };
          }
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
  }

  static async #onAddFaction() {
    if (!game.user.isGM) return;
    const res = await ContractBoardApp.#openFactionDialog(null);
    if (!res || res === "cancel") return;
    const list = factions();
    list.push(res);
    await saveFactions(list);
    this.selectedFaction = res.id;
    this.render();
  }

  static async #onEditFaction() {
    if (!game.user.isGM || !this.selectedFaction) return;
    const list = factions();
    const idx = list.findIndex(f => f.id === this.selectedFaction);
    if (idx < 0) return;
    const res = await ContractBoardApp.#openFactionDialog(list[idx]);
    if (!res || res === "cancel") return;
    list[idx] = res;
    await saveFactions(list);
    this.render();
  }

  static async #onDeleteFaction() {
    if (!game.user.isGM || !this.selectedFaction) return;
    const list = factions();
    const fac = list.find(f => f.id === this.selectedFaction);
    if (!fac) return;
    const ok = await DialogV2.confirm({ window: { title: "Удалить фракцию" }, content: `<p>Удалить фракцию «${esc(fac.name)}»?</p>` });
    if (!ok) return;
    await saveFactions(list.filter(f => f.id !== fac.id));
    this.selectedFaction = "";
    this.render();
  }

  static async #onShiftStanding(event, target) {
    if (!game.user.isGM || !this.selectedFaction) return;
    const delta = Number(target.dataset.delta) || 0;
    const setVal = target.dataset.set !== undefined ? Number(target.dataset.set) : null;
    const fac = factions().find(f => f.id === this.selectedFaction);
    if (!fac) return;
    const actualDelta = setVal !== null ? (setVal - fac.standing) : delta;
    if (!actualDelta) return;
    const reason = event.shiftKey ? "" : await DialogV2.prompt({
      window: { title: `Отношение: ${fac.name}` },
      content: `<div class="form-group"><label>Причина сдвига (${actualDelta > 0 ? `+${actualDelta}` : actualDelta})</label><input type="text" name="reason" placeholder="Помогли гарнизону / отказали в помощи…" autofocus></div>`,
      ok: { label: "Записать", callback: (e, btn) => btn.form.elements.reason.value.trim() },
      rejectClose: false
    });
    if (reason === null) return;
    await shiftFactionStanding(fac.id, actualDelta, reason || "");
    this.render();
  }

  static async #onResetFactions() {
    if (!game.user.isGM) return;
    const ok = await DialogV2.confirm({
      window: { title: "Сбросить фракции" },
      content: "<p>Восстановить 10 базовых фракций Континента с нейтральным отношением?</p>"
    });
    if (!ok) return;
    await saveFactions(foundry.utils.deepClone(DEFAULT_FACTIONS));
    this.selectedFaction = DEFAULT_FACTIONS[0].id;
    this.render();
  }
}
