// Окно «Доска заказов и фракции» (PLAN 4.289): журнал ведьмачьих контрактов и квестов кампании + трекер
// репутации королевств и фракций. Доступно и ведущему, и игрокам (скрытые записи и заметки ведущего изолированы).

import { compareRu, esc, normName, refuse, partyActors, renderTemplate, motionOn } from "../util.mjs";
import { currencies } from "../config/money.mjs";
import { asGM } from "../core/sockets.mjs";
import { playSound } from "../fx/sounds.mjs";
import {
  wantedPosters, openWantedPosterDialog, deleteWantedPoster, toggleWantedPosterVisible
} from "../campaign/wanted-posters.mjs";
import {
  CONTRACT_STATUSES, STANDING_LEVELS, DEFAULT_FACTIONS,
  DIPLOMAT_STANDING_LEVELS, DIPLOMAT_SCALE_PRESETS, DIPLOMAT_RUMOR_SPEEDS,
  FACTION_GROUPS, FACTIONS_CATALOG,
  contracts, saveContracts, newContract, postContractNotice, completeContract,
  openContractMystery, spawnContractMonsters, parseCrownsAmount,
  factions, saveFactions, removeFaction, ensureCatalogFactions, newFaction, shiftFactionStanding, standingInfo,
  effectiveStandingInfo, enrichFaction, factionCrest, factionStanding100, clampStanding100,
  factionForActor, actorFactionStanding, actorFactionStanding100,
  diplomatRumors, applyDiplomatRumor, cancelDiplomatRumor, addCatalogFaction, rollNpcRecognition
} from "../campaign/contracts.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import {
  HEAT_LEVELS, WANTED_REGIONS, EVIDENCE_KINDS, detectCurrentWantedRegion, regionWanted,
  defaultWantedActor, resolveWantedActor,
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
      setBoardView: ContractBoardApp.#onSetBoardView,
      inspectPin: ContractBoardApp.#onInspectPin,
      closePinDrawer: ContractBoardApp.#onClosePinDrawer,
      tearOffContract: ContractBoardApp.#onTearOffContract,
      openBoardPoster: ContractBoardApp.#onOpenBoardPoster,
      newWantedPoster: ContractBoardApp.#onNewWantedPoster,
      toggleBoardPosterVisible: ContractBoardApp.#onToggleBoardPosterVisible,
      deleteBoardPoster: ContractBoardApp.#onDeleteBoardPoster,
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
      toNoticeTome: ContractBoardApp.#onToNoticeTome,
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
      editWantedRegions: ContractBoardApp.#onEditWantedRegions,
      openSelectedActor: ContractBoardApp.#onOpenSelectedActor,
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
      wantedScapegoat: ContractBoardApp.#onWantedScapegoat,
      openWantedPoster: ContractBoardApp.#onOpenWantedPoster
    }
  };

  static PARTS = {
    body: {
      template: "systems/vedmak/templates/apps/contract-board.hbs",
      scrollable: [".vd-cb-list", ".vd-cb-detail", ".vd-cb-board-scroll", ".vd-cb-drawer-scroll"]
    }
  };

  static #readSavedBoardView() {
    try {
      return localStorage.getItem("vedmak.contractBoardView") === "diorama" ? "diorama" : "list";
    } catch {
      return "list";
    }
  }

  static #saveBoardView(view) {
    try { localStorage.setItem("vedmak.contractBoardView", view === "diorama" ? "diorama" : "list"); } catch {}
  }

  static #pinTilt(seed) {
    let h = 2166136261;
    const s = String(seed ?? "");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const norm = ((h >>> 0) % 441) / 100 - 2.2;
    return `${norm.toFixed(2)}deg`;
  }

  tab = "contracts";
  boardView = ContractBoardApp.#readSavedBoardView();
  dioramaSelected = "";
  filter = "all";
  realmFilter = "";
  placeFilter = "";
  selectedContract = "";
  selectedFaction = "";
  wantedRegion = "";
  selectedActorId = "";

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
    const normTab = t => (t === "factions" || t === "wanted" ? t : "contracts");
    const hasOpts = opts && typeof opts === "object" && Object.keys(opts).length > 0;
    if (!hasOpts) {
      app.realmFilter = "";
      app.placeFilter = "";
    } else {
      if (opts.clearFilter) { app.realmFilter = ""; app.placeFilter = ""; }
      if (opts.realmId !== undefined || opts.placeName !== undefined) {
        app.realmFilter = String(opts.realmId ?? "").trim().toLowerCase();
        app.placeFilter = String(opts.placeName ?? "").trim();
        app.tab = normTab(opts.tab);
        if (app.realmFilter && factions().some(f => f.id === app.realmFilter)) {
          app.selectedFaction = app.realmFilter;
        }
      }
      if (opts.tab) app.tab = normTab(opts.tab);
      if (opts.view === "diorama" || opts.view === "list") app.boardView = opts.view;
      if (opts.region) app.wantedRegion = String(opts.region);
      if (opts.actor || opts.actorId || opts.actorUuid) {
        const a = resolveWantedActor(opts.actor ?? opts.actorUuid ?? opts.actorId);
        if (a) app.selectedActorId = a.id;
      }
      if (opts.contractId) {
        app.tab = "contracts";
        app.selectedContract = opts.contractId;
        if (app.boardView === "diorama") app.dioramaSelected = opts.contractId;
      }
      if (opts.factionId) { app.tab = "factions"; app.selectedFaction = opts.factionId; }
    }
    app.render({ force: true });
    playSound("parchment");
    return app;
  }

  /** Список персонажей, доступных для выбора на вкладках «Фракции» и «Розыск». */
  #availableCharacters() {
    const gm = game.user.isGM;
    const party = partyActors().filter(a => gm || a.isOwner);
    const seen = new Set(party.map(a => a.id));
    const others = (game.actors?.contents ?? [])
      .filter(a => a.type === "character" && !seen.has(a.id) && (gm || a.isOwner))
      .sort((a, b) => compareRu(a.name, b.name));
    return [...party, ...others];
  }

  /** Текущий выбранный персонаж для личной репутации и Дурной славы. */
  #resolveSelectedActor() {
    const list = this.#availableCharacters();
    if (!list.length) {
      this.selectedActorId = "";
      return null;
    }
    let cur = list.find(a => a.id === this.selectedActorId) ?? null;
    if (!cur) {
      const def = defaultWantedActor();
      cur = (def && list.find(a => a.id === def.id)) ?? list[0];
      this.selectedActorId = cur?.id ?? "";
    }
    return cur;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const sel = this.element?.querySelector("select[data-cb-actor]");
    if (sel && !sel.dataset.vdBound) {
      sel.dataset.vdBound = "1";
      sel.addEventListener("change", ev => {
        this.selectedActorId = ev.currentTarget.value || "";
        this.render();
      });
    }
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
    if (this.dioramaSelected && !filtered.some(c => c.id === this.dioramaSelected)) {
      this.dioramaSelected = "";
    }

    const allFactions = factions().filter(f => gm || f.visible);
    const facMap = new Map(allFactions.map(f => [f.id, f]));
    const curList = currencies();
    const curMap = new Map(curList.map(x => [x.key, x]));
    const allMysteries = (() => {
      try { return game.settings.get("vedmak", "mysteries")?.list ?? []; } catch { return []; }
    })();
    const nowTime = game.time?.worldTime ?? 0;

    const buildDeadline = c => {
      const days = Math.max(0, Math.floor(Number(c.deadlineDays) || 0));
      if (!days) return { deadlineDays: 0, deadlineLabel: "", isOverdue: false };
      const deadlineAt = (Number(c.createdAt) || 0) + days * 86400;
      const open = c.status !== "done" && c.status !== "failed";
      const overdue = open && nowTime >= deadlineAt;
      if (!open) return { deadlineDays: days, deadlineLabel: `Срок: ${days} дн.`, isOverdue: false };
      if (overdue) {
        const overDays = Math.max(1, Math.floor((nowTime - deadlineAt) / 86400));
        return { deadlineDays: days, deadlineLabel: `Просрочен (${overDays} дн.)`, isOverdue: true };
      }
      const leftDays = Math.max(1, Math.ceil((deadlineAt - nowTime) / 86400));
      return { deadlineDays: days, deadlineLabel: `Осталось ${leftDays} дн.`, isOverdue: false };
    };

    const contractList = filtered.map(c => {
      const st = CONTRACT_STATUSES[c.status] ?? CONTRACT_STATUSES.available;
      const doneSteps = (c.steps ?? []).filter(s => s.done).length;
      const totalSteps = (c.steps ?? []).length;
      const skulls = Math.max(1, Math.min(5, Number(c.skulls) || 3));
      const dl = buildDeadline(c);
      const isOfficialPin = Boolean(c.factionId || parseCrownsAmount(c.reward) >= 400 || skulls >= 4);
      const isClosed = c.status === "done" || c.status === "failed";
      const pinImg = isOfficialPin
        ? (isClosed ? "systems/vedmak/assets/textures/tomes/prop-wax-broken.webp" : "systems/vedmak/assets/textures/tomes/prop-wax-seal.webp")
        : "systems/vedmak/assets/textures/tomes/prop-iron-nail.webp";
      const pinStamp = c.status === "active" ? "В работе" : (c.status === "done" ? "Выполнено" : (c.status === "failed" ? "Провалено" : ""));
      const flatSummary = String(c.summary ?? "").replace(/\s+/g, " ").trim();
      return {
        ...c,
        selected: c.id === this.selectedContract,
        dioramaOpen: c.id === this.dioramaSelected,
        statusLabel: st.label,
        statusIcon: st.icon,
        statusTone: st.tone,
        skulls,
        skullsText: "☠".repeat(skulls),
        skullList: Array.from({ length: skulls }),
        stepsBadge: totalSteps ? `${doneSteps}/${totalSteps}` : "",
        factionName: facMap.get(c.factionId)?.name ?? "",
        rewardIp: Math.max(0, Math.floor(Number(c.rewardIp) || 0)),
        pinTilt: ContractBoardApp.#pinTilt(c.id),
        isOfficialPin,
        pinImg,
        pinStamp,
        summaryExcerpt: flatSummary.length > 135 ? `${flatSummary.slice(0, 132)}…` : flatSummary,
        ...dl
      };
    });

    const rawBoardPosters = wantedPosters().filter(p => gm || p.visible);
    const matchesPosterContext = p => {
      if (!hasContextFilter) return true;
      const hay = normName(`${p.regionLabel ?? ""} ${p.region ?? ""} ${p.issuer ?? ""} ${p.name ?? ""}`);
      if (placeNeedle && hay.includes(placeNeedle)) return true;
      if (realmKey && (p.region === realmKey || (realmNeedle && hay.includes(realmNeedle)))) return true;
      return false;
    };
    const boardPosters = (hasContextFilter ? rawBoardPosters.filter(matchesPosterContext) : rawBoardPosters).map(p => ({
      ...p,
      pinTilt: ContractBoardApp.#pinTilt(`wp:${p.id}`),
      topCrime: p.crimes?.[0] || "Разыскивается по указу местных властей",
      extraCrimesCount: Math.max(0, (p.crimes?.length ?? 0) - 1),
      heatStars: Array.from({ length: Math.max(0, Math.min(5, Math.ceil(Number(p.heat) || 0))) })
    }));

    const curRaw = filtered.find(c => c.id === this.selectedContract) ?? null;
    let curContract = null;
    if (curRaw) {
      const st = CONTRACT_STATUSES[curRaw.status] ?? CONTRACT_STATUSES.available;
      const monsterEntry = curRaw.monsterUuid ? fromUuidSync(curRaw.monsterUuid) : null;
      const fac = facMap.get(curRaw.factionId) ?? null;
      const skulls = Math.max(1, Math.min(5, Number(curRaw.skulls) || 3));
      const dl = buildDeadline(curRaw);
      const curCfg = curMap.get(curRaw.rewardCurrency || "crowns") ?? curList[0] ?? { key: "crowns", label: "Кроны", abbr: "кр." };
      const rawMystery = allMysteries.find(m => (curRaw.mysteryId && m.id === curRaw.mysteryId) || m.contractId === curRaw.id) ?? null;
      const mysteryLinked = rawMystery && (gm || rawMystery.visible) ? {
        id: rawMystery.id,
        goal: rawMystery.goal,
        solved: !!rawMystery.solved,
        statusLabel: rawMystery.solved ? "Решена" : "В работе"
      } : null;
      curContract = {
        ...curRaw,
        mysteryId: rawMystery?.id || curRaw.mysteryId || "",
        mysteryLinked,
        canOpenMystery: Boolean(mysteryLinked) || gm,
        rewardCurrency: curCfg.key,
        rewardCurrencyLabel: curCfg.label,
        rewardCurrencyAbbr: curCfg.abbr,
        rewardIp: Math.max(0, Math.floor(Number(curRaw.rewardIp) || 0)),
        ...dl,
        statusLabel: st.label,
        statusIcon: st.icon,
        statusTone: st.tone,
        skulls,
        skullsText: "☠ ".repeat(skulls).trim(),
        skullList: Array.from({ length: skulls }),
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

    const charList = this.#availableCharacters();
    const curActor = this.#resolveSelectedActor();
    const detectedRegion = detectCurrentWantedRegion();
    const actorOptions = charList.map(a => {
      const rw = wantedOn ? regionWanted(this.wantedRegion || detectedRegion, a) : null;
      const suffix = (this.tab === "wanted" && rw && rw.heat > 0) ? ` · Слава ${rw.heat}` : "";
      return {
        id: a.id,
        uuid: a.uuid,
        name: a.name,
        img: a.img,
        label: `${a.name}${suffix}`,
        selected: a.id === curActor?.id
      };
    });

    // «Книга дипломата»: фракции по 7 группам книги, свои фракции ведущего — в конце (PLAN 4.314)
    const groupOrder = Object.keys(FACTION_GROUPS);
    const groupRank = f => { const i = groupOrder.indexOf(f.group); return i < 0 ? groupOrder.length : i; };
    const listSource = dipOn
      ? allFactions.map((f, i) => ({ f, i })).sort((a, b) => groupRank(a.f) - groupRank(b.f) || a.i - b.i).map(x => x.f)
      : allFactions;
    let lastGroup = null;
    const factionList = listSource.map(raw => {
      let groupHead = "";
      if (dipOn) {
        const g = FACTION_GROUPS[raw.group] ? raw.group : "";
        if (g !== lastGroup) { groupHead = FACTION_GROUPS[g]?.label ?? "Прочие фракции"; lastGroup = g; }
      }
      const f = dipOn ? enrichFaction(raw, curActor) : factionForActor(raw, curActor);
      const eff = effectiveStandingInfo(f, curActor);
      return {
        ...f,
        groupHead,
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
      const enriched = dipOn ? enrichFaction(curFacRaw, curActor) : factionForActor(curFacRaw, curActor);
      const eff = effectiveStandingInfo(enriched, curActor);
      const actorStanding3 = curActor ? actorFactionStanding(curActor, curFacRaw.id) : 0;
      const scale = [-3, -2, -1, 0, 1, 2, 3].map(v => {
        const lv = STANDING_LEVELS[String(v)];
        return {
          value: v,
          signed: v > 0 ? `+${v}` : String(v),
          label: lv.label,
          tone: lv.tone,
          active: v === actorStanding3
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
        deeds: (enriched.deeds ?? []).map(d => ({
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

    // Вкладка «Розыск» (личная Дурная слава выбранного персонажа, только при wantedHeat === true)
    let wantedCtx = null;
    if (wantedOn) {
      if (!this.wantedRegion || !WANTED_REGIONS.some(r => r.key === this.wantedRegion)) {
        this.wantedRegion = detectedRegion;
      }
      const rw = regionWanted(this.wantedRegion, curActor);
      const scan = curActor ? scanPartyContraband(curActor) : { carriers: [], totalItems: 0, hasHiddenCache: false, hasSmugglersDen: false, exposed: false, auditBonus: 0, carrierSearchBonus: 0 };
      wantedCtx = {
        actorName: curActor?.name ?? "",
        hasActor: Boolean(curActor),
        region: rw.region,
        regionLabel: rw.label,
        heat: rw.heat,
        heatPct: Math.round((rw.heat / 5) * 100),
        level: rw.level,
        info: rw.info,
        regions: WANTED_REGIONS.map(r => {
          const rInfo = regionWanted(r.key, curActor);
          return {
            key: r.key,
            label: r.label,
            heat: rInfo.heat,
            level: rInfo.level,
            tone: rInfo.info.tone,
            active: r.key === rw.region,
            currentParty: r.key === detectedRegion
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

    const isDiorama = this.boardView === "diorama";
    const drawerContract = (isDiorama && this.dioramaSelected && curContract && curContract.id === this.dioramaSelected)
      ? curContract
      : null;

    return {
      gm,
      tab: this.tab,
      boardView: this.boardView,
      isDiorama,
      isListView: !isDiorama,
      isContracts: this.tab === "contracts",
      isFactions: this.tab === "factions",
      isWanted: wantedOn && this.tab === "wanted",
      dipOn,
      wantedOn,
      curActor: curActor ? { id: curActor.id, uuid: curActor.uuid, name: curActor.name, img: curActor.img } : null,
      actorOptions,
      hasMultipleActors: actorOptions.length > 1,
      pendingRumors,
      wanted: wantedCtx,
      wantedBadge: (wantedOn && curActor) ? regionWanted(detectedRegion, curActor).heat : 0,
      filter: this.filter,
      hasContextFilter,
      contextFilterLabel,
      counts,
      contractList,
      curContract,
      drawerContract,
      boardPosters,
      boardTotalPins: contractList.length + boardPosters.length,
      factionList,
      curFaction
    };
  }

  static #onSwitchTab(event, target) {
    this.tab = target.dataset.tab || "contracts";
    this.render();
  }

  static #onSetBoardView(_event, target) {
    const view = target.dataset.view === "diorama" ? "diorama" : "list";
    if (this.boardView === view) return;
    this.boardView = view;
    ContractBoardApp.#saveBoardView(view);
    playSound("parchment");
    this.render();
  }

  static #onInspectPin(_event, target) {
    const id = target.closest("[data-id]")?.dataset.id ?? "";
    if (!id) return;
    this.selectedContract = id;
    this.dioramaSelected = this.dioramaSelected === id ? "" : id;
    this.tab = "contracts";
    playSound("parchment");
    this.render();
  }

  static #onClosePinDrawer() {
    this.dioramaSelected = "";
    this.render();
  }

  static async #onTearOffContract(_event, target) {
    const id = target?.dataset?.id || this.selectedContract;
    if (!id) return;
    const list = contracts();
    const c = list.find(x => x.id === id);
    if (!c) return;
    if (!game.user.isGM && !c.visible) return;

    const cardEl = this.element?.querySelector(`[data-pin-card="${CSS.escape(id)}"]`);
    playSound("tome-cover");
    if (cardEl && motionOn()) {
      cardEl.classList.add("is-tearing");
      await new Promise(r => setTimeout(r, 240));
    }

    if (game.user.isGM) {
      const noticePayload = { ...c, patron: c.patron || c.client };
      if (typeof game.vedmak?.tomes?.createContractNotice === "function") {
        await game.vedmak.tomes.createContractNotice(noticePayload, { open: true });
      } else {
        const { createContractNoticeTome } = await import("../campaign/tomes.mjs");
        await createContractNoticeTome(noticePayload, { open: true });
      }
      if (c.status === "available") {
        c.status = "active";
        await saveContracts(list);
        ui.notifications?.info?.(`Заказ «${c.title}» сорван с доски и переведён «В работу».`);
      }
      this.render();
      return;
    }

    // Игрок: открыть существующую листовку-журнал (если выдана) или уведомить ведущего в чате
    const expectedName = `Заказ: ${String(c.title || "").trim()}`;
    const existingJournal = game.journal?.contents?.find(
      j => j.name === expectedName && j.testUserPermission(game.user, "OBSERVER")
    );
    if (existingJournal) {
      await existingJournal.sheet?.render({ force: true, vedmakStartClosed: false });
      return;
    }
    const actor = this.#resolveSelectedActor();
    const who = actor?.name || game.user.name;
    await ChatMessage.create({
      speaker: actor ? ChatMessage.getSpeaker({ actor }) : { alias: who },
      content: `<div class="vedmak-card"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-scroll"></i></span><div class="card-ident"><span class="card-name">Заказ снят с доски</span><span class="card-sub">${esc(who)}</span></div></header><div class="card-body"><p><b>${esc(who)}</b> срывает с Доски объявлений заказ <b>«${esc(c.title)}»</b>${c.reward ? ` (${esc(c.reward)})` : ""}.</p></div></div>`
    });
    ui.notifications?.info?.(`Вы сорвали объявление «${c.title}» — ведущий уведомлён.`);
  }

  static async #onOpenBoardPoster(_event, target) {
    const id = target.closest("[data-poster-id]")?.dataset.posterId ?? target.dataset.id ?? "";
    const poster = wantedPosters().find(p => p.id === id);
    if (!poster) return;
    if (!game.user.isGM && !poster.visible) return;
    await openWantedPosterDialog({ poster });
  }

  static async #onNewWantedPoster() {
    if (!game.user.isGM) return refuse("Прибивать плакаты розыска может только ведущий.");
    const actor = this.#resolveSelectedActor();
    const regionKey = this.realmFilter || this.wantedRegion || detectCurrentWantedRegion();
    await openWantedPosterDialog({ actor, regionKey });
  }

  static async #onToggleBoardPosterVisible(event, target) {
    event?.stopPropagation?.();
    if (!game.user.isGM) return;
    const id = target.closest("[data-poster-id]")?.dataset.posterId ?? "";
    if (!id) return;
    await toggleWantedPosterVisible(id);
    this.render();
  }

  static async #onDeleteBoardPoster(event, target) {
    event?.stopPropagation?.();
    if (!game.user.isGM) return;
    const id = target.closest("[data-poster-id]")?.dataset.posterId ?? "";
    const p = wantedPosters().find(x => x.id === id);
    if (!p) return;
    const ok = await DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: "Снять плакат с Доски" },
      content: `<p>Снять плакат «РАЗЫСКИВАЕТСЯ: ${esc(p.name)}» с Доски объявлений?</p>`
    });
    if (!ok) return;
    await deleteWantedPoster(id);
    playSound("parchment");
    this.render();
  }

  static async #onOpenWantedPoster() {
    const actor = this.#resolveSelectedActor();
    const regionKey = this.wantedRegion || detectCurrentWantedRegion();
    if (!game.user.isGM) {
      const existing = wantedPosters().find(p => p.visible && actor && p.actorUuid === actor.uuid && p.region === regionKey)
        ?? wantedPosters().find(p => p.visible && actor && p.actorUuid === actor.uuid);
      if (existing) return openWantedPosterDialog({ poster: existing });
      return refuse("На доске пока нет видимого плаката розыска для этого персонажа.");
    }
    await openWantedPosterDialog({ actor, regionKey });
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
    const c = existing ?? newContract();
    const pack = game.packs.get("vedmak.bestiary");
    const packEntries = pack
      ? [...(await pack.getIndex({ fields: ["system.monsterClass"] }))]
        .filter(e => e.system?.monsterClass !== "beast" || `Compendium.vedmak.bestiary.Actor.${e._id}` === c.monsterUuid)
        .map(e => ({ uuid: `Compendium.vedmak.bestiary.Actor.${e._id}`, name: e.name }))
      : [];
    const worldMonsters = game.actors
      .filter(a => a.type === "monster" && (a.system?.monsterClass !== "beast" || a.uuid === c.monsterUuid))
      .map(a => ({ uuid: a.uuid, name: `[Мир] ${a.name}` }));
    const monsters = [...worldMonsters, ...packEntries.sort((a, b) => compareRu(a.name, b.name))];
    const curList = currencies();
    const curSelected = c.rewardCurrency || "crowns";
    let content = await renderTemplate("systems/vedmak/templates/dialog/contracts/contract-edit.hbs", {
      title: c.title,
      client: c.client,
      location: c.location,
      reward: c.reward,
      skulls: Number(c.skulls) || 3,
      factions: facs.map(f => ({ id: f.id, name: f.name, selected: f.id === c.factionId })),
      factionDelta: Number(c.factionDelta ?? 1),
      monsters: monsters.map(m => ({ uuid: m.uuid, name: m.name, selected: m.uuid === c.monsterUuid })),
      monsterCount: Number(c.monsterCount) || 1,
      summary: c.summary,
      gmNotes: c.gmNotes,
      visible: !!c.visible
    });
    const extraFields = `<div class="form-group">
      <label>Валюта награды, ОУ и срок (дней)</label>
      <div style="display:flex;gap:6px;flex:1;min-width:0">
        <select name="rewardCurrency" style="flex:1;min-width:0" title="Валюта выплаты при сдаче заказа">
          ${curList.map(x => `<option value="${esc(x.key)}"${x.key === curSelected ? " selected" : ""}>${esc(x.label)} (${esc(x.abbr)})</option>`).join("")}
        </select>
        <input type="number" name="rewardIp" min="0" step="1" value="${Math.max(0, Math.floor(Number(c.rewardIp) || 0))}" style="flex:none;width:72px" title="Награда ОУ каждому получателю" placeholder="ОУ">
        <input type="number" name="deadlineDays" min="0" step="1" value="${Math.max(0, Math.floor(Number(c.deadlineDays) || 0))}" style="flex:none;width:78px" title="Срок выполнения в днях с создания (0 — без срока)" placeholder="дн.">
      </div>
    </div>`;
    if (content.includes('<div class="form-group"><label>Опасность')) {
      content = content.replace('<div class="form-group"><label>Опасность', `${extraFields}\n  <div class="form-group"><label>Опасность`);
    }

    return DialogV2.wait({
      window: { title: existing ? `Править заказ: ${c.title}` : "Новый заказ на Доску", icon: "fa-solid fa-scroll" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 540 },
      content,
      buttons: [
        {
          action: "save", label: "Сохранить", default: true,
          callback: (e, btn) => {
            const f = btn.form.elements;
            const deadlineDays = Math.max(0, Math.floor(Number(f.deadlineDays?.value) || 0));
            return {
              ...c,
              title: f.title.value.trim() || "Без названия",
              client: f.client.value.trim(),
              location: f.location.value.trim(),
              reward: f.reward.value.trim() || "По уговору",
              rewardCurrency: f.rewardCurrency?.value || "crowns",
              rewardIp: Math.max(0, Math.floor(Number(f.rewardIp?.value) || 0)),
              deadlineDays,
              createdAt: c.createdAt || (game.time?.worldTime ?? 0),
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
    const ok = await DialogV2.confirm({ classes: ["vedmak", "vedmak-dialog"], window: { title: "Удалить заказ" }, content: `<p>Удалить заказ «${esc(c.title)}» с Доски?</p>` });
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
      classes: ["vedmak", "vedmak-dialog"],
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
    if (!game.user.isGM || !this.selectedContract) return;
    const c = contracts().find(x => x.id === this.selectedContract);
    if (c) {
      playSound("parchment");
      await postContractNotice(c);
    }
  }

  static async #onToNoticeTome() {
    if (!game.user.isGM || !this.selectedContract) return;
    const c = contracts().find(x => x.id === this.selectedContract);
    if (c) {
      playSound("parchment");
      await game.vedmak?.tomes?.createContractNotice?.({ ...c, patron: c.patron || c.client }, { open: true });
    }
  }

  /** Диалог сдачи заказа с выбором суммы, валюты, ОУ и получателя (переиспользуется из Расследований и чата). */
  static async promptComplete(contractId) {
    if (!game.user.isGM || !contractId) return null;
    const c = contracts().find(x => x.id === contractId);
    if (!c) return null;
    if (c.status === "done") {
      ui.notifications?.info?.(`Заказ «${c.title}» уже закрыт.`);
      return null;
    }
    const party = partyActors();
    const baseAmount = parseCrownsAmount(c.reward);
    const curList = currencies();
    const curSelected = c.rewardCurrency || "crowns";
    const baseIp = Math.max(0, Math.floor(Number(c.rewardIp) || 0));
    let content = await renderTemplate("systems/vedmak/templates/dialog/contracts/contract-complete.hbs", {
      title: c.title,
      baseAmount,
      hasParty: party.length > 0,
      partyCount: party.length,
      party: party.map(a => ({ id: a.id, name: a.name }))
    });
    content = content.replace("Сумма награды (кроны)", "Сумма награды");
    const extraComplete = `<div class="form-group">
      <label>Валюта и награда ОУ</label>
      <div style="display:flex;gap:6px;flex:1;min-width:0">
        <select name="rewardCurrency" style="flex:1;min-width:0">
          ${curList.map(x => `<option value="${esc(x.key)}"${x.key === curSelected ? " selected" : ""}>${esc(x.label)} (${esc(x.abbr)})</option>`).join("")}
        </select>
        <input type="number" name="rewardIp" min="0" step="1" value="${baseIp}" style="flex:none;width:76px" title="ОУ каждому получателю" placeholder="ОУ">
      </div>
    </div>`;
    content = content.replace(
      /<\/div>\s*<div class="form-group">\s*<label>Кому выплатить<\/label>/,
      `</div>\n  ${extraComplete}\n  <div class="form-group">\n    <label>Кому выплатить</label>`
    );
    const picked = await DialogV2.wait({
      window: { title: "Сдать заказ", icon: "fa-solid fa-coins" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 440 },
      content,
      buttons: [
        {
          action: "ok", label: "Выплатить и закрыть", default: true,
          callback: (e, btn) => ({
            payAmount: Math.max(0, Math.floor(Number(btn.form.elements.crowns?.value) || 0)),
            currency: btn.form.elements.rewardCurrency?.value || curSelected,
            rewardIp: Math.max(0, Math.floor(Number(btn.form.elements.rewardIp?.value) || 0)),
            recipientId: btn.form.elements.recipient?.value || "__split__"
          })
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return null;
    const done = await completeContract(c.id, picked);
    if (done) {
      playSound("ui-coin");
      ContractBoardApp.refresh();
    }
    return done;
  }

  static async #onCompleteOrder() {
    if (!game.user.isGM || !this.selectedContract) return;
    await ContractBoardApp.promptComplete(this.selectedContract);
    this.render();
  }

  static async #onToMystery() {
    if (!this.selectedContract) return;
    await openContractMystery(this.selectedContract);
    this.render();
  }

  static async #onSpawnMonsters() {
    if (!game.user.isGM || !this.selectedContract) return;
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
    const content = await renderTemplate("systems/vedmak/templates/dialog/contracts/faction-edit.hbs", {
      name: f.name,
      dipOn,
      standing100: factionStanding100(f),
      standing: Number(f.standing) || 0,
      color: f.color || "#8f7546",
      notes: f.notes,
      gmNotes: f.gmNotes,
      visible: !!f.visible
    });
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
    const id = await ContractBoardApp.promptNewFaction();
    if (!id) return;
    this.selectedFaction = id;
    this.render();
  }

  /** Ведущий: новая фракция окном правки (и с листа персонажа, PLAN 4.303). Возвращает id или null. */
  static async promptNewFaction() {
    if (!game.user.isGM) return null;
    const res = await ContractBoardApp.#openFactionDialog(null);
    if (!res || res === "cancel") return null;
    const list = factions();
    list.push(res);
    await saveFactions(list);
    return res.id;
  }

  /** Ведущий: свои регионы Дурной славы (PLAN 4.303). */
  static async #onEditWantedRegions() {
    if (!game.user.isGM) return;
    const { editCustomWantedRegions } = await import("./custom-regions.mjs");
    const key = await editCustomWantedRegions();
    if (key) { this.wantedRegion = key; this.render(); }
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
    const ok = await DialogV2.confirm({ classes: ["vedmak", "vedmak-dialog"], window: { title: "Удалить фракцию" }, content: `<p>Удалить фракцию «${esc(fac.name)}»?</p>` });
    if (!ok) return;
    await removeFaction(fac.id);
    this.selectedFaction = "";
    this.render();
  }

  static async #onShiftStanding(event, target) {
    if (!game.user.isGM || !this.selectedFaction) return;
    const actor = this.#resolveSelectedActor();
    if (!actor) return refuse("Выберите персонажа для изменения репутации.");
    const delta = Number(target.dataset.delta) || 0;
    const setVal = target.dataset.set !== undefined ? Number(target.dataset.set) : null;
    const fac = factions().find(f => f.id === this.selectedFaction);
    if (!fac) return;
    const curVal = actorFactionStanding(actor, fac.id);
    const actualDelta = setVal !== null ? (setVal - curVal) : delta;
    if (!actualDelta) return;
    const reason = event.shiftKey ? "" : await DialogV2.prompt({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: `Отношение (${actor.name}): ${fac.name}` },
      content: `<div class="form-group"><label>Причина сдвига (${actualDelta > 0 ? `+${actualDelta}` : actualDelta})</label><input type="text" name="reason" placeholder="Помог гарнизону / отказал в помощи…" autofocus></div>`,
      ok: { label: "Записать", callback: (e, btn) => btn.form.elements.reason.value.trim() },
      rejectClose: false
    });
    if (reason === null) return;
    await shiftFactionStanding(fac.id, actualDelta, reason || "", { actor });
    this.render();
  }

  static async #onResetFactions() {
    if (!game.user.isGM) return;
    const ok = await DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: "Сбросить фракции" },
      content: ccEnabled("diplomatsLedger")
        ? "<p>Восстановить все 32 фракции «Книги дипломата» и 10 базовых фракций Континента с нейтральным отношением? Свои фракции ведущего пропадут.</p>"
        : "<p>Восстановить 10 базовых фракций Континента с нейтральным отношением?</p>"
    });
    if (!ok) return;
    await saveFactions(foundry.utils.deepClone(DEFAULT_FACTIONS), { removed: [] });
    await ensureCatalogFactions();
    this.selectedFaction = DEFAULT_FACTIONS[0].id;
    this.render();
  }

  /* ------------------ Волна 1: Книга дипломата (#3) ------------------ */

  static async #onOpenFactionCatalog() {
    if (!game.user.isGM) return refuse("Добавлять фракции может только ведущий.");
    const existingIds = new Set(factions().map(f => f.id));
    const groups = Object.entries(FACTION_GROUPS).map(([gKey, gCfg]) => {
      const items = FACTIONS_CATALOG.filter(f => f.group === gKey);
      return {
        icon: gCfg.icon,
        label: gCfg.label,
        count: items.length,
        items: items.map(f => ({
          id: f.id,
          icon: f.icon,
          color: f.color,
          name: f.name,
          history: f.history,
          have: existingIds.has(f.id)
        }))
      };
    });
    const content = await renderTemplate("systems/vedmak/templates/dialog/contracts/faction-catalog.hbs", { groups });

    await DialogV2.wait({
      window: { title: "Каталог фракций Континента (32)", icon: "fa-solid fa-book" },
      classes: ["vedmak", "vedmak-dialog", "vd-fac-catalog-dlg"],
      position: { width: 640, height: 600 },
      content,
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
    const actor = this.#resolveSelectedActor();
    if (!actor) return refuse("Выберите персонажа для изменения положения во фракции.");
    const raw = factions().find(f => f.id === this.selectedFaction);
    if (!raw) return;
    const fac = enrichFaction(raw, actor);
    const curVal = actorFactionStanding100(actor, fac.id);
    const allF = factions();
    const rivalObjs = (fac.rivals ?? []).map(id => allF.find(x => x.id === id)).filter(Boolean);

    const content = await renderTemplate("systems/vedmak/templates/dialog/contracts/diplomat-shift.hbs", {
      curValSigned: `${curVal > 0 ? "+" : ""}${curVal}`,
      presets: DIPLOMAT_SCALE_PRESETS.map(p => ({ delta: p.delta, negDelta: -p.delta, hint: p.hint })),
      speeds: Object.values(DIPLOMAT_RUMOR_SPEEDS).map(s => ({ key: s.key, label: s.label })),
      hasRivals: rivalObjs.length > 0,
      rivals: rivalObjs.map(r => ({ id: r.id, name: r.name }))
    });

    const picked = await DialogV2.wait({
      window: { title: `Изменить ПФ (${actor.name}): ${fac.name}`, icon: "fa-solid fa-scale-balanced" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 520 },
      content,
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
      actor,
      visibility: picked.visibility,
      speed: picked.speed,
      rivalsDelta: picked.rivalsDelta
    });
    this.render();
  }

  static async #onRollRecognition() {
    if (!this.selectedFaction) return;
    const actor = this.#resolveSelectedActor();
    if (!actor) return refuse("Выберите персонажа для проверки узнаваемости.");
    await rollNpcRecognition(this.selectedFaction, actor);
  }

  static async #onApplyRumor(event, target) {
    if (!game.user.isGM) return;
    const id = target.closest("[data-rumor-id]")?.dataset.rumorId;
    if (!id) return;
    await applyDiplomatRumor(id);
    this.render();
  }

  static async #onCancelRumor(event, target) {
    if (!game.user.isGM) return;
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

  static #onOpenSelectedActor() {
    this.#resolveSelectedActor()?.sheet?.render(true);
  }

  static async #onWantedAdjust(event, target) {
    if (!game.user.isGM) return;
    const actor = this.#resolveSelectedActor();
    if (!actor) return refuse("Выберите персонажа для изменения Дурной славы.");
    const delta = Number(target.dataset.delta) || 0;
    if (!delta) return;
    const region = this.wantedRegion || detectCurrentWantedRegion();
    const reason = event.shiftKey ? "" : await DialogV2.prompt({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: `Дурная слава (${actor.name}: ${delta > 0 ? `+${delta}` : delta})` },
      content: `<div class="form-group"><label>Причина</label><input type="text" name="reason" placeholder="Стычка со стражей / свидетель / сбыт контрабанды…" autofocus></div>`,
      ok: { label: "Записать", callback: (e, btn) => btn.form.elements.reason.value.trim() },
      rejectClose: false
    });
    if (reason === null) return;
    await adjustHeat(region, delta, reason || "", { actor });
    this.render();
  }

  static async #onWantedAddEvidence() {
    if (!game.user.isGM) return;
    const actor = this.#resolveSelectedActor();
    if (!actor) return refuse("Выберите персонажа для добавления улики.");
    const region = this.wantedRegion || detectCurrentWantedRegion();
    const content = await renderTemplate("systems/vedmak/templates/dialog/wanted/evidence-add.hbs", {
      kinds: Object.values(EVIDENCE_KINDS).map(k => ({ key: k.key, label: k.label }))
    });
    const picked = await DialogV2.wait({
      window: { title: `Добавить улику (${actor.name})`, icon: "fa-solid fa-fingerprint" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 460 },
      content,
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
    await addEvidence(region, { ...picked, actor });
    this.render();
  }

  static async #onWantedToggleEvidence(event, target) {
    if (!game.user.isGM) return;
    const actor = this.#resolveSelectedActor();
    const id = target.closest("[data-ev-id]")?.dataset.evId;
    if (!id || !actor) return;
    await toggleEvidence(this.wantedRegion || detectCurrentWantedRegion(), id, actor);
    this.render();
  }

  static async #onWantedDeleteEvidence(event, target) {
    if (!game.user.isGM) return;
    const actor = this.#resolveSelectedActor();
    const id = target.closest("[data-ev-id]")?.dataset.evId;
    if (!id || !actor) return;
    await deleteEvidence(this.wantedRegion || detectCurrentWantedRegion(), id, actor);
    this.render();
  }

  static async #onWantedMagicRoll() {
    const hero = this.#resolveSelectedActor();
    if (!hero) return refuse("Выберите персонажа для проверки Магических познаний.");
    if (!hero.isOwner && !game.user.isGM) return refuse(`Нет прав на персонажа «${hero.name}».`);
    const region = this.wantedRegion || detectCurrentWantedRegion();
    const nonce = foundry.utils.randomID();
    const res = await hero.rollSkill("spellCasting", {
      dc: 16,
      subtitle: "Магический остаток: сокрытие следа (СЛ 16)",
      flags: { wantedCheck: { kind: "magic", region, nonce } }
    });
    if (res && !res.success) {
      if (game.user.isGM) {
        await adjustHeat(region, 1, `Магический остаток выдан проверкой (${hero.name}: ${res.total} ≤ 16)`, { actor: hero });
      } else {
        await asGM("wantedHeatActionCommit", { kind: "magic", region, heroUuid: hero.uuid, nonce });
      }
      this.render();
    }
  }

  static async #onWantedAudit() {
    if (!game.user.isGM) return;
    const actor = this.#resolveSelectedActor();
    if (!actor) return refuse("Выберите персонажа для аудита безопасности.");
    await runSecurityAudit(this.wantedRegion || detectCurrentWantedRegion(), { actor });
    this.render();
  }

  static async #onWantedEnforcers() {
    if (!game.user.isGM) return;
    const actor = this.#resolveSelectedActor();
    await dispatchEnforcers(this.wantedRegion || detectCurrentWantedRegion(), actor);
  }

  static async #onWantedGhost() {
    if (!game.user.isGM) return;
    const actor = this.#resolveSelectedActor();
    if (!actor) return refuse("Выберите персонажа для действия «Призрак».");
    await heatActionGhost(this.wantedRegion || detectCurrentWantedRegion(), { actor });
    this.render();
  }

  static async #onWantedBribe() {
    const actor = this.#resolveSelectedActor();
    await heatActionBribeWitness(this.wantedRegion || detectCurrentWantedRegion(), { actor });
    this.render();
  }

  static async #onWantedFixer() {
    const actor = this.#resolveSelectedActor();
    await heatActionFixer(this.wantedRegion || detectCurrentWantedRegion(), { actor });
    this.render();
  }

  static async #onWantedScapegoat() {
    const actor = this.#resolveSelectedActor();
    await heatActionScapegoat(this.wantedRegion || detectCurrentWantedRegion(), { actor });
    this.render();
  }
}
