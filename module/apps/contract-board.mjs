// Окно «Доска заказов и фракции» (PLAN 4.289): журнал ведьмачьих контрактов и квестов кампании + трекер
// репутации королевств и фракций. Доступно и ведущему, и игрокам (скрытые записи и заметки ведущего изолированы).

import { compareRu, esc, normName, refuse, partyActors } from "../util.mjs";
import { playSound } from "../fx/sounds.mjs";
import {
  CONTRACT_STATUSES, STANDING_LEVELS, DEFAULT_FACTIONS,
  DIPLOMAT_STANDING_LEVELS, DIPLOMAT_SCALE_PRESETS, DIPLOMAT_RUMOR_SPEEDS,
  FACTION_GROUPS, FACTIONS_CATALOG,
  contracts, saveContracts, newContract, postContractNotice, completeContract,
  openContractMystery, spawnContractMonsters, parseCrownsAmount,
  factions, saveFactions, newFaction, shiftFactionStanding, standingInfo,
  effectiveStandingInfo, enrichFaction, factionCrest, factionStanding100, clampStanding100,
  diplomatRumors, applyDiplomatRumor, cancelDiplomatRumor, addCatalogFaction, rollNpcRecognition
} from "../campaign/contracts.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import {
  HEAT_LEVELS, WANTED_REGIONS, EVIDENCE_KINDS, detectCurrentWantedRegion, regionWanted,
  adjustHeat, addEvidence, toggleEvidence, deleteEvidence, scanPartyContraband,
  runSecurityAudit, dispatchEnforcers, heatActionGhost, heatActionBribeWitness,
  heatActionFixer, heatActionScapegoat
} from "../campaign/wanted.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export class ContractBoardApp extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-contracts",
    classes: ["vedmak", "vedmak-dialog", "contract-board"],
    window: { title: "Доска заказов и фракции", icon: "fa-solid fa-scroll", resizable: true },
    position: { width: 1040, height: 700 },
    actions: {
      switchTab: ContractBoardApp.#onSwitchTab,
      setFilter: ContractBoardApp.#onSetFilter,
      clearContextFilter: ContractBoardApp.#onClearContextFilter,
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
      resetFactions: ContractBoardApp.#onResetFactions,
      // Волна 1: Книга дипломата (#3)
      openFactionCatalog: ContractBoardApp.#onOpenFactionCatalog,
      openDiplomatShift: ContractBoardApp.#onOpenDiplomatShift,
      rollRecognition: ContractBoardApp.#onRollRecognition,
      applyRumor: ContractBoardApp.#onApplyRumor,
      cancelRumor: ContractBoardApp.#onCancelRumor,
      // Волна 1: Дурная слава и розыск (#2)
      pickWantedRegion: ContractBoardApp.#onPickWantedRegion,
      wantedAdjust: ContractBoardApp.#onWantedAdjust,
      wantedAddEvidence: ContractBoardApp.#onWantedAddEvidence,
      wantedToggleEvidence: ContractBoardApp.#onWantedToggleEvidence,
      wantedDeleteEvidence: ContractBoardApp.#onWantedDeleteEvidence,
      wantedMagicRoll: ContractBoardApp.#onWantedMagicRoll,
      wantedAudit: ContractBoardApp.#onWantedAudit,
      wantedEnforcers: ContractBoardApp.#onWantedEnforcers,
      wantedGhost: ContractBoardApp.#onWantedGhost,
      wantedBribe: ContractBoardApp.#onWantedBribe,
      wantedFixer: ContractBoardApp.#onWantedFixer,
      wantedScapegoat: ContractBoardApp.#onWantedScapegoat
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
  realmFilter = "";
  placeFilter = "";
  selectedContract = "";
  selectedFaction = "";
  wantedRegion = "";

  static #REALM_LABELS = {
    temeria: "Темерия", velen: "Велен", redania: "Редания", kaedwen: "Каэдвен",
    aedirn: "Аэдирн", lyria: "Лирия", kovir: "Ковир", cintra: "Цинтра",
    verden: "Верден", cidaris: "Цидарис", novigrad: "Новиград", hengfors: "Хенгфорс",
    sodden: "Содден", brugge: "Бругге", kerack: "Керак", brokilon: "Брокилон",
    skellige: "Скеллиге", toussaint: "Туссент", mahakam: "Махакам",
    nilfgaard: "Нильфгаард", dol_blathanna: "Доль Блатанна", angren: "Ангрен",
    korath: "Корат", zerrikania: "Зеррикания", ofir: "Офир", haakland: "Хакланд"
  };

  static open(opts = {}) {
    const app = foundry.applications.instances.get("vedmak-contracts") ?? new ContractBoardApp();
    const hasOpts = opts && typeof opts === "object" && Object.keys(opts).length > 0;
    if (!hasOpts) {
      app.realmFilter = "";
      app.placeFilter = "";
    } else {
      if (opts.clearFilter) { app.realmFilter = ""; app.placeFilter = ""; }
      if (opts.realmId !== undefined || opts.placeName !== undefined) {
        app.realmFilter = String(opts.realmId ?? "").trim().toLowerCase();
        app.placeFilter = String(opts.placeName ?? "").trim();
        app.tab = opts.tab || "contracts";
        if (app.realmFilter && factions().some(f => f.id === app.realmFilter)) {
          app.selectedFaction = app.realmFilter;
        }
      }
      if (opts.tab) app.tab = opts.tab;
      if (opts.region) app.wantedRegion = String(opts.region);
      if (opts.contractId) { app.tab = "contracts"; app.selectedContract = opts.contractId; }
      if (opts.factionId) { app.tab = "factions"; app.selectedFaction = opts.factionId; }
    }
    app.render({ force: true });
    playSound("parchment");
    return app;
  }

  static refresh() {
    foundry.applications.instances.get("vedmak-contracts")?.render();
  }

  async _prepareContext() {
    const gm = game.user.isGM;
    const rawContracts = contracts().filter(c => gm || c.visible);
    const placeNeedle = normName(this.placeFilter);
    const realmKey = this.realmFilter;
    const realmLabel = ContractBoardApp.#REALM_LABELS[realmKey] ?? "";
    const realmNeedle = normName(realmLabel || realmKey);
    const hasContextFilter = !!(placeNeedle || realmKey);
    const matchesContext = c => {
      if (!hasContextFilter) return true;
      const hay = normName(`${c.location ?? ""} ${c.title ?? ""} ${c.summary ?? ""}`);
      if (placeNeedle && hay.includes(placeNeedle)) return true;
      if (realmKey && (c.factionId === realmKey || (realmNeedle && hay.includes(realmNeedle)))) return true;
      return false;
    };
    const allContracts = hasContextFilter ? rawContracts.filter(matchesContext) : rawContracts;
    const contextFilterLabel = [this.placeFilter, realmLabel && normName(realmLabel) !== placeNeedle ? realmLabel : ""].filter(Boolean).join(" · ");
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

    const dipOn = ccEnabled("diplomatsLedger");
    const wantedOn = ccEnabled("wantedHeat");
    if (this.tab === "wanted" && !wantedOn) this.tab = "contracts";

    const factionList = allFactions.map(raw => {
      const f = dipOn ? enrichFaction(raw) : raw;
      const eff = effectiveStandingInfo(f);
      return {
        ...f,
        crest: factionCrest(f),
        selected: f.id === this.selectedFaction,
        standingLabel: eff.info.label,
        standingTone: eff.info.tone,
        standingSigned: eff.signed,
        socialHint: eff.info.socialHint
      };
    });

    const curFacRaw = allFactions.find(f => f.id === this.selectedFaction) ?? null;
    let curFaction = null;
    if (curFacRaw) {
      const enriched = dipOn ? enrichFaction(curFacRaw) : curFacRaw;
      const eff = effectiveStandingInfo(enriched);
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
      const dipScale = dipOn ? DIPLOMAT_STANDING_LEVELS.map(lv => ({
        ...lv,
        range: `${lv.min > 0 ? "+" : ""}${lv.min}…${lv.max > 0 ? "+" : ""}${lv.max}`,
        active: eff.info.key === lv.key
      })) : [];
      // Кусочно-линейное отображение ПФ в 5 равных визуальных секторов (по 20% каждый), чтобы пин всегда стоял точно над активной ступенью
      const dipPct = dipOn ? (() => {
        const idx = DIPLOMAT_STANDING_LEVELS.findIndex(lv => lv.key === eff.info.key);
        const lv = DIPLOMAT_STANDING_LEVELS[Math.max(0, idx)];
        const span = Math.max(1, lv.max - lv.min);
        const frac = Math.max(0, Math.min(1, (eff.value - lv.min) / span));
        return Math.round((Math.max(0, idx) + frac) * 20);
      })() : 50;
      const rivalNames = dipOn ? (enriched.rivals ?? []).map(id => {
        const hit = allFactions.find(x => x.id === id) ?? FACTIONS_CATALOG.find(x => x.id === id);
        return hit?.name ?? id;
      }) : [];
      const relatedContracts = allContracts
        .filter(c => c.factionId === curFacRaw.id)
        .map(c => ({ id: c.id, title: c.title, statusLabel: CONTRACT_STATUSES[c.status]?.label ?? "" }));
      curFaction = {
        ...enriched,
        crest: factionCrest(curFacRaw),
        standingLabel: eff.info.label,
        standingTone: eff.info.tone,
        standingSigned: eff.signed,
        standingValue: eff.value,
        socialHint: eff.info.socialHint,
        perksSummary: eff.info.perksSummary ?? "",
        scale,
        dipScale,
        dipPct,
        rivalNames: rivalNames.join(", "),
        groupLabel: FACTION_GROUPS[enriched.group]?.label ?? "",
        deeds: (curFacRaw.deeds ?? []).map(d => ({
          ...d,
          deltaLabel: d.delta > 0 ? `+${d.delta}` : d.delta < 0 ? String(d.delta) : "·",
          tone: d.delta > 0 ? "good" : d.delta < 0 ? "bad" : "neu"
        })),
        relatedContracts
      };
    }

    const now = game.time?.worldTime ?? 0;
    const pendingRumors = (dipOn && gm) ? diplomatRumors().map(r => ({
      ...r,
      signedDelta: r.delta > 0 ? `+${r.delta}` : String(r.delta),
      ready: now >= (r.deliverAt ?? 0),
      visLabel: r.visibility === "secret" ? "тайно" : "публично"
    })) : [];

    // Вкладка «Розыск» (только при wantedHeat === true)
    let wantedCtx = null;
    if (wantedOn) {
      if (!this.wantedRegion || !WANTED_REGIONS.some(r => r.key === this.wantedRegion)) {
        this.wantedRegion = detectCurrentWantedRegion();
      }
      const detected = detectCurrentWantedRegion();
      const rw = regionWanted(this.wantedRegion);
      const scan = scanPartyContraband();
      wantedCtx = {
        region: rw.region,
        regionLabel: rw.label,
        heat: rw.heat,
        heatPct: Math.round((rw.heat / 5) * 100),
        level: rw.level,
        info: rw.info,
        regions: WANTED_REGIONS.map(r => {
          const rInfo = regionWanted(r.key);
          return {
            key: r.key,
            label: r.label,
            heat: rInfo.heat,
            level: rInfo.level,
            tone: rInfo.info.tone,
            active: r.key === rw.region,
            currentParty: r.key === detected
          };
        }),
        levels: HEAT_LEVELS.map(lv => ({ ...lv, active: lv.level === rw.level })),
        evidence: rw.evidence.map(e => ({
          ...e,
          kindLabel: EVIDENCE_KINDS[e.kind]?.label ?? e.kind,
          kindIcon: EVIDENCE_KINDS[e.kind]?.icon ?? "fa-solid fa-eye",
          isMagic: e.kind === "magic"
        })),
        activeEvidenceCount: rw.evidence.filter(e => e.active).length,
        history: rw.history.map(h => ({
          ...h,
          signed: h.delta > 0 ? `+${h.delta}` : String(h.delta),
          tone: h.delta > 0 ? "bad" : "good"
        })),
        scan
      };
    }

    return {
      gm,
      tab: this.tab,
      isContracts: this.tab === "contracts",
      isFactions: this.tab === "factions",
      isWanted: wantedOn && this.tab === "wanted",
      dipOn,
      wantedOn,
      pendingRumors,
      wanted: wantedCtx,
      wantedBadge: wantedOn ? regionWanted(detectCurrentWantedRegion()).heat : 0,
      filter: this.filter,
      hasContextFilter,
      contextFilterLabel,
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

  static #onClearContextFilter() {
    this.realmFilter = "";
    this.placeFilter = "";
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
    const preset = (this.placeFilter || this.realmFilter) ? newContract({
      location: this.placeFilter || (ContractBoardApp.#REALM_LABELS[this.realmFilter] ?? ""),
      factionId: factions().some(f => f.id === this.realmFilter) ? this.realmFilter : ""
    }) : null;
    const res = await ContractBoardApp.#openContractDialog(preset);
    if (!res || res === "cancel") return;
    const list = contracts();
    list.unshift(res);
    await saveContracts(list);
    playSound("parchment");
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
    playSound("parchment");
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
    if (c) {
      playSound("parchment");
      await postContractNotice(c);
    }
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
    playSound("ui-coin");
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
    await game.vedmakMap?.flyTo?.(c.mapLng, c.mapLat, 6.8, { mapId: c.mapId || "continent" });
  }

  /* ------------------------------ Фракции ------------------------------ */

  static async #openFactionDialog(existing = null) {
    const f = existing ?? newFaction();
    const dipOn = ccEnabled("diplomatsLedger");
    const standingField = dipOn
      ? `<div class="form-group"><label>Положение фракции (−100 Заклятый враг … +100 Поборник)</label><input type="number" name="standing100" min="-100" max="100" value="${factionStanding100(f)}"></div>`
      : `<div class="form-group"><label>Отношение (−3 Вражда … +3 Союзники)</label><input type="number" name="standing" min="-3" max="3" value="${Number(f.standing) || 0}"></div>`;
    const content = `
      <div class="vedmak-roll-dialog">
        <div class="form-group"><label>Название фракции / державы</label><input type="text" name="name" value="${esc(f.name)}" required></div>
        ${standingField}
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
            const patch = dipOn
              ? { standing100: clampStanding100(el.standing100.value) }
              : { standing: Math.max(-3, Math.min(3, Math.round(Number(el.standing.value) || 0))) };
            return {
              ...f,
              ...patch,
              name: el.name.value.trim() || "Фракция",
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

  /* ------------------ Волна 1: Книга дипломата (#3) ------------------ */

  static async #onOpenFactionCatalog() {
    if (!game.user.isGM) return refuse("Добавлять фракции может только ведущий.");
    const existingIds = new Set(factions().map(f => f.id));
    const groupsHtml = Object.entries(FACTION_GROUPS).map(([gKey, gCfg]) => {
      const items = FACTIONS_CATALOG.filter(f => f.group === gKey);
      const rows = items.map(f => {
        const have = existingIds.has(f.id);
        return `<div class="vd-cat-fac-row${have ? " is-have" : ""}">
          <span class="vd-cat-fac-info">
            <i class="${esc(f.icon)}" style="color:${esc(f.color)}"></i>
            <span><b>${esc(f.name)}</b><small>${esc(f.history)}</small></span>
          </span>
          ${have
            ? `<span class="vd-cat-have">Добавлена</span>`
            : `<button type="button" class="go-btn steel vd-cat-add-btn" data-cat-add="${esc(f.id)}">+ Добавить</button>`}
        </div>`;
      }).join("");
      return `<details class="vd-cat-grp" open><summary><i class="${esc(gCfg.icon)}"></i> ${esc(gCfg.label)} (${items.length})</summary><div class="vd-cat-list">${rows}</div></details>`;
    }).join("");

    await DialogV2.wait({
      window: { title: "Каталог фракций Континента (32)", icon: "fa-solid fa-book" },
      classes: ["vedmak", "vedmak-dialog", "vd-fac-catalog-dlg"],
      position: { width: 640, height: 600 },
      content: `<div class="vd-fac-cat-scroll">${groupsHtml}</div>`,
      render: (ev, dialog) => {
        dialog.element.addEventListener("click", async e => {
          const btn = e.target.closest("[data-cat-add]");
          if (!btn) return;
          const id = btn.dataset.catAdd;
          const added = await addCatalogFaction(id);
          if (added) {
            btn.replaceWith(Object.assign(document.createElement("span"), { className: "vd-cat-have", textContent: "Добавлена" }));
            this.selectedFaction = added.id;
            this.render();
          }
        });
      },
      buttons: [{ action: "close", label: "Готово", default: true }],
      rejectClose: false
    });
  }

  static async #onOpenDiplomatShift() {
    if (!game.user.isGM || !this.selectedFaction) return;
    const raw = factions().find(f => f.id === this.selectedFaction);
    if (!raw) return;
    const fac = enrichFaction(raw);
    const curVal = factionStanding100(fac);
    const allF = factions();
    const rivalObjs = (fac.rivals ?? []).map(id => allF.find(x => x.id === id)).filter(Boolean);

    const presetsHtml = DIPLOMAT_SCALE_PRESETS.map(p => `
      <button type="button" class="vd-dip-preset" data-pdelta="${p.delta}" title="${esc(p.hint)}">+${p.delta}</button>
      <button type="button" class="vd-dip-preset neg" data-pdelta="${-p.delta}" title="${esc(p.hint)}">−${p.delta}</button>
    `).join("");

    const rivalsHtml = rivalObjs.length
      ? `<div class="vd-dip-rivals" data-rivals-box>
          <div class="vd-cb-cap">Правило цепной реакции (только при публичном действии)</div>
          ${rivalObjs.map(r => `<label class="vd-cb-chk">
            <input type="checkbox" name="rival_${esc(r.id)}" data-rival-id="${esc(r.id)}" checked>
            <span>${esc(r.name)} (обратный сдвиг ПФ)</span>
          </label>`).join("")}
        </div>`
      : "";

    const speedOpts = Object.values(DIPLOMAT_RUMOR_SPEEDS).map(s => `<option value="${esc(s.key)}">${esc(s.label)}</option>`).join("");

    const picked = await DialogV2.wait({
      window: { title: `Изменить ПФ: ${fac.name}`, icon: "fa-solid fa-scale-balanced" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 520 },
      content: `<div class="vedmak-roll-dialog vd-dip-dlg">
        <p style="margin:0 0 6px">Текущее положение: <b>${curVal > 0 ? "+" : ""}${curVal}</b> (шкала −100…+100)</p>
        <div class="vd-dip-presets">${presetsHtml}</div>
        <div class="form-group"><label>Сдвиг ПФ</label><input type="number" name="delta" value="5" min="-200" max="200"></div>
        <div class="form-group"><label>Причина / деяние</label><input type="text" name="reason" placeholder="Доставили трофеи / сорвали заговор…" autofocus></div>
        <div class="form-group">
          <label>Видимость деяния</label>
          <select name="visibility">
            <option value="public">Публично (при свидетелях · цепная реакция активна)</option>
            <option value="secret">Тайно (без свидетелей · враги не узнают)</option>
          </select>
        </div>
        <div class="form-group">
          <label>Скорость распространения слухов</label>
          <select name="speed">${speedOpts}</select>
        </div>
        ${rivalsHtml}
      </div>`,
      render: (ev, dialog) => {
        const root = dialog.element;
        const deltaEl = root.querySelector('input[name="delta"]');
        const visEl = root.querySelector('select[name="visibility"]');
        const rBox = root.querySelector("[data-rivals-box]");
        root.querySelectorAll("[data-pdelta]").forEach(btn => {
          btn.addEventListener("click", () => { if (deltaEl) deltaEl.value = btn.dataset.pdelta; });
        });
        const syncVis = () => { if (rBox) rBox.style.opacity = visEl?.value === "secret" ? "0.4" : "1"; };
        visEl?.addEventListener("change", syncVis);
        syncVis();
      },
      buttons: [
        {
          action: "apply", label: "Применить", default: true,
          callback: (e, btn) => {
            const f = btn.form.elements;
            const delta = Math.round(Number(f.delta.value) || 0);
            const visibility = f.visibility.value || "public";
            const speed = f.speed.value || "local";
            const reason = f.reason.value.trim();
            const rivalsDelta = [];
            if (visibility === "public") {
              for (const chk of btn.form.querySelectorAll("input[data-rival-id]:checked")) {
                rivalsDelta.push({ id: chk.dataset.rivalId, delta: -delta });
              }
            }
            return { delta, visibility, speed, reason, rivalsDelta };
          }
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel" || !picked.delta) return;
    await shiftFactionStanding(fac.id, picked.delta, picked.reason, {
      visibility: picked.visibility,
      speed: picked.speed,
      rivalsDelta: picked.rivalsDelta
    });
    this.render();
  }

  static async #onRollRecognition() {
    if (!this.selectedFaction) return;
    const party = partyActors();
    if (!party.length) return refuse("В мире нет персонажей партии для проверки узнаваемости.");
    let actor = party[0];
    if (party.length > 1) {
      const id = await DialogV2.prompt({
        window: { title: "Узнал ли НИП? (1d10 ≤ Реп)", icon: "fa-solid fa-eye" },
        content: `<div class="form-group"><label>Персонаж</label><select name="actorId">${party.map(a => `<option value="${esc(a.id)}">${esc(a.name)} (Реп: ${a.system.reputation?.value ?? 0})</option>`).join("")}</select></div>`,
        ok: { label: "Бросить 1d10 ≤ Реп", callback: (e, btn) => btn.form.elements.actorId.value },
        rejectClose: false
      });
      if (!id) return;
      actor = game.actors.get(id);
    }
    if (actor) await rollNpcRecognition(this.selectedFaction, actor);
  }

  static async #onApplyRumor(event, target) {
    const id = target.closest("[data-rumor-id]")?.dataset.rumorId;
    if (!id) return;
    await applyDiplomatRumor(id);
    this.render();
  }

  static async #onCancelRumor(event, target) {
    const id = target.closest("[data-rumor-id]")?.dataset.rumorId;
    if (!id) return;
    await cancelDiplomatRumor(id);
    this.render();
  }

  /* ------------------ Волна 1: Дурная слава и розыск (#2) ------------------ */

  static #onPickWantedRegion(event, target) {
    this.wantedRegion = target.dataset.region || detectCurrentWantedRegion();
    this.render();
  }

  static async #onWantedAdjust(event, target) {
    if (!game.user.isGM) return;
    const delta = Number(target.dataset.delta) || 0;
    if (!delta) return;
    const region = this.wantedRegion || detectCurrentWantedRegion();
    const reason = event.shiftKey ? "" : await DialogV2.prompt({
      window: { title: `Дурная слава (${delta > 0 ? `+${delta}` : delta})` },
      content: `<div class="form-group"><label>Причина</label><input type="text" name="reason" placeholder="Стычка со стражей / свидетель / сбыт контрабанды…" autofocus></div>`,
      ok: { label: "Записать", callback: (e, btn) => btn.form.elements.reason.value.trim() },
      rejectClose: false
    });
    if (reason === null) return;
    await adjustHeat(region, delta, reason || "");
    this.render();
  }

  static async #onWantedAddEvidence() {
    if (!game.user.isGM) return;
    const region = this.wantedRegion || detectCurrentWantedRegion();
    const kindOpts = Object.values(EVIDENCE_KINDS).map(k => `<option value="${esc(k.key)}">${esc(k.label)}</option>`).join("");
    const picked = await DialogV2.wait({
      window: { title: "Добавить улику в реестр", icon: "fa-solid fa-fingerprint" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 460 },
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group"><label>Тип улики</label><select name="kind">${kindOpts}</select></div>
        <div class="form-group"><label>Описание улики</label><input type="text" name="text" placeholder="Стражник выжил и запомнил лица / остаток заклинания…" autofocus required></div>
        <div class="form-group"><label>Заметка ГМа</label><input type="text" name="note" placeholder="Необязательно"></div>
        <label class="vd-cb-chk"><input type="checkbox" name="applyHeat"> Сразу повысить Дурную славу (+1)</label>
        <label class="vd-cb-chk"><input type="checkbox" name="professional"> Множитель профессионализма (×0,5 → +0,5 вместо +1)</label>
      </div>`,
      buttons: [
        {
          action: "add", label: "Добавить", default: true,
          callback: (e, btn) => {
            const f = btn.form.elements;
            return {
              kind: f.kind.value,
              text: f.text.value.trim(),
              note: f.note.value.trim(),
              applyHeat: !!f.applyHeat.checked,
              professional: !!f.professional.checked
            };
          }
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel" || !picked.text) return;
    await addEvidence(region, picked);
    this.render();
  }

  static async #onWantedToggleEvidence(event, target) {
    const id = target.closest("[data-ev-id]")?.dataset.evId;
    if (!id) return;
    await toggleEvidence(this.wantedRegion || detectCurrentWantedRegion(), id);
    this.render();
  }

  static async #onWantedDeleteEvidence(event, target) {
    const id = target.closest("[data-ev-id]")?.dataset.evId;
    if (!id) return;
    await deleteEvidence(this.wantedRegion || detectCurrentWantedRegion(), id);
    this.render();
  }

  static async #onWantedMagicRoll() {
    const party = partyActors();
    if (!party.length) return refuse("Нет персонажей партии для проверки Магических познаний.");
    const hero = party[0];
    const res = await hero.rollSkill("spellCasting", { dc: 16, subtitle: "Магический остаток: сокрытие следа (СЛ 16)" });
    if (res && !res.success && game.user.isGM) {
      await adjustHeat(this.wantedRegion || detectCurrentWantedRegion(), 1, `Магический остаток выдан проверкой (${hero.name}: ${res.total} ≤ 16)`);
      this.render();
    }
  }

  static async #onWantedAudit() {
    await runSecurityAudit(this.wantedRegion || detectCurrentWantedRegion());
    this.render();
  }

  static async #onWantedEnforcers() {
    await dispatchEnforcers(this.wantedRegion || detectCurrentWantedRegion());
  }

  static async #onWantedGhost() {
    await heatActionGhost(this.wantedRegion || detectCurrentWantedRegion());
    this.render();
  }

  static async #onWantedBribe() {
    await heatActionBribeWitness(this.wantedRegion || detectCurrentWantedRegion());
    this.render();
  }

  static async #onWantedFixer() {
    await heatActionFixer(this.wantedRegion || detectCurrentWantedRegion());
    this.render();
  }

  static async #onWantedScapegoat() {
    await heatActionScapegoat(this.wantedRegion || detectCurrentWantedRegion());
    this.render();
  }
}
