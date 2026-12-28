// «Журнал ведьмака» (Party Journal, PLAN 4.368):
// Единое окно для игроков и ведущего в стиле «Гравюра» (2 колонки, живой поиск без мерцания, 5 вкладок):
//   1) Задания и заказы (открытые активные/доступные заказы + активные открытые расследования)
//   2) Завершённые (выполненные/проваленные видимые заказы + раскрытые дела)
//   3) Персонажи и фракции (открытые отряду НИП + личное отношение фракций)
//   4) Фолианты и улики (доступные фолианты/свитки/таблички/дневники + сводка открытых улик)
//   5) Летопись пути (публичные записи Штаба кампании + видимые вехи карты Континента)
//
// Строгий антиспойлер: никаких gmNotes, скрытых заказов/фракций/тайн, нераскрытых улик,
// gmOnly-записей карты, !isPublic записей Штаба, скрытых имён (flags.vedmak.hiddenName) или npcMeta.notes/debts.

import { SYSTEM_ID, compareRu, cleanHtml, normName, partyActors, plural } from "../util.mjs";
import {
  CONTRACT_STATUSES, FACTION_GROUPS,
  contracts, factions, actorFactionRecord, enrichFaction, effectiveStandingInfo, factionCrest
} from "../campaign/contracts.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { mysteries, deadlineLeft } from "../investigation/investigation.mjs";
import { CLUE_TYPES, MYSTERY_DIFFICULTY } from "../config/investigation.mjs";
import { TOME_FORMATS, getTomeConfig } from "../config/tomes.mjs";
import { isTomeJournal, userHasCoverUnlocked } from "../campaign/tomes.mjs";
import { displayActorName } from "../combat/common.mjs";
import { playSound } from "../fx/sounds.mjs";
import { readCampaignHub, normalizeHubChronicleId, NPC_STATUSES, NPC_ATTITUDES } from "./campaign-hub.mjs";
import { listChronicles, chronicleMeta, resolveGroupForUser, readAtmosphereStore } from "./atmosphere-director.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const VALID_TABS = new Set(["quests", "completed", "glossary", "tomes", "chronicle"]);

const SUSPECT_STATUS = {
  suspect: { label: "Под подозрением", tone: "amber" },
  prime:   { label: "Главный подозреваемый", tone: "danger" },
  cleared: { label: "Вне подозрений", tone: "ok" }
};

const CHRONICLE_CATS = {
  combat:   { label: "Бой",       icon: "fa-solid fa-swords",       tone: "danger" },
  contract: { label: "Заказ",     icon: "fa-solid fa-scroll",       tone: "gold" },
  scene:    { label: "Событие",   icon: "fa-solid fa-compass",      tone: "amber" },
  manual:   { label: "Хроника",   icon: "fa-solid fa-feather",      tone: "ok" },
  map:      { label: "Континент", icon: "fa-solid fa-map-location-dot", tone: "gold" },
  note:     { label: "Заметка",   icon: "fa-solid fa-bookmark",     tone: "neu" }
};

let refreshHooksBound = false;
function bindJournalRefreshHooks() {
  if (refreshHooksBound) return;
  refreshHooksBound = true;
  const watchKeys = new Set([
    `${SYSTEM_ID}.contracts`,
    `${SYSTEM_ID}.mysteries`,
    `${SYSTEM_ID}.factions`,
    `${SYSTEM_ID}.campaignHub`,
    `${SYSTEM_ID}.atmosphereDirector`,
    "vedmak-map.chronicle",
    "vedmak-map.fog",
    "vedmak-map.tokens",
    "vedmak-map.placesOverrides",
    "vedmak-map.customPlaces"
  ]);
  let journalRefreshTimer = 0;
  const rerenderIfSafe = () => {
    const app = foundry.applications.instances.get("vedmak-party-journal");
    if (!app?.rendered) return;
    clearTimeout(journalRefreshTimer);
    journalRefreshTimer = setTimeout(() => {
      journalRefreshTimer = 0;
      const cur = foundry.applications.instances.get("vedmak-party-journal");
      if (!cur?.rendered) return;
      const active = document.activeElement;
      if (active && cur.element?.contains(active) && active.matches?.("input, textarea, select")) return;
      cur.render();
    }, 150);
  };
  Hooks.on("updateSetting", setting => {
    const k = setting?.key;
    if (!watchKeys.has(k)) return;
    const app = foundry.applications.instances.get("vedmak-party-journal");
    if (!app?.rendered) return;
    if (k?.startsWith("vedmak-map.") && app.activeTab && app.activeTab !== "chronicle" && app.activeTab !== "quests") return;
    rerenderIfSafe();
  });
  Hooks.on("updateActor", (_actor, changes) => {
    if (changes?.flags?.[SYSTEM_ID]?.npcMeta || changes?.flags?.[SYSTEM_ID]?.hiddenName || changes?.system?.factionStandings) {
      rerenderIfSafe();
    }
  });
  Hooks.on("updateJournalEntry", () => {
    const app = foundry.applications.instances.get("vedmak-party-journal");
    if (app?.rendered && app.activeTab === "tomes") rerenderIfSafe();
  });
}

function buildContractDeadline(c, nowTime) {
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
}

function haversineKm(lng1, lat1, lng2, lat2) {
  const R = 6371.0088;
  const toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function readMapSettingSlice(settingKey, mapId = "continent") {
  try {
    const raw = game.settings.get("vedmak-map", settingKey);
    if (!raw || typeof raw !== "object") return null;
    if (Array.isArray(raw)) return mapId === "continent" ? raw : null;
    return raw[mapId] ?? null;
  } catch {
    return null;
  }
}

/** Проверить, скрыта ли точка карты туманом войны для игроков (зеркало vedmak-map/module/fog.mjs). */
function isMapPointFoggedForPlayer(lng, lat, mapId = "continent") {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (typeof game.vedmakMap?.isPointFoggedForPlayers === "function") {
    try { return Boolean(game.vedmakMap.isPointFoggedForPlayers(lng, lat, mapId)); } catch {}
  }
  const st = readMapSettingSlice("fog", mapId);
  if (!st?.enabled) return false;

  let fogged = false;
  if (st.preset === "all") {
    fogged = true;
  } else if (st.preset === "east_south" && mapId === "continent") {
    if (lat < -13.55 || (lng > 5.35 && lat < 16.8)) fogged = true;
  }

  const circles = Array.isArray(st.circles) ? st.circles : [];
  for (const c of circles) {
    if (!c || !Number.isFinite(Number(c.lng)) || !Number.isFinite(Number(c.lat))) continue;
    if (haversineKm(lng, lat, Number(c.lng), Number(c.lat)) <= Number(c.radiusKm || 120)) {
      fogged = c.action === "hide";
    }
  }

  if (fogged && st.autoParty !== false) {
    const partyRadius = Number(st.partyRadiusKm || 140);
    const toks = readMapSettingSlice("tokens", mapId);
    if (Array.isArray(toks)) {
      for (const t of toks) {
        if (t?.party && !t.gmOnly && Number.isFinite(Number(t.lng)) && Number.isFinite(Number(t.lat))) {
          if (haversineKm(lng, lat, Number(t.lng), Number(t.lat)) <= partyRadius) return false;
        }
      }
    }
  }
  return fogged;
}

/** Проверить, скрыто ли место карты от игроков (gmOnly / hidden / deleted / под туманом). */
function isMapPlaceHiddenForPlayer(placeId, mapId = "continent") {
  if (!placeId) return false;
  const pid = String(placeId);
  const ovMap = readMapSettingSlice("placesOverrides", mapId);
  const ov = ovMap && typeof ovMap === "object" ? ovMap[pid] : null;
  if (ov && (ov.deleted || ov.gmOnly || ov.hidden === true || ov.visible === false)) return true;
  const custom = readMapSettingSlice("customPlaces", mapId);
  if (Array.isArray(custom)) {
    const cp = custom.find(p => p && String(p.id) === pid);
    if (cp) {
      if (cp.deleted || cp.gmOnly || cp.hidden === true || cp.visible === false) return true;
      const clng = Number(cp.lng);
      const clat = Number(cp.lat);
      if (Number.isFinite(clng) && Number.isFinite(clat) && isMapPointFoggedForPlayer(clng, clat, mapId)) return true;
    }
  }
  return false;
}

/** Прочитать видимые записи летописи из модуля vedmak-map (без спойлеров gmOnly и тумана войны). */
function readVisibleMapChronicle(gm = Boolean(game.user?.isGM)) {
  if (!game.vedmakMap && !game.modules?.get("vedmak-map")?.active) return [];
  const out = [];
  try {
    const raw = game.settings.get("vedmak-map", "chronicle");
    if (!raw || typeof raw !== "object") return [];
    const entriesByMap = Array.isArray(raw) ? [["continent", raw]] : Object.entries(raw);
    for (const [mapId, list] of entriesByMap) {
      if (!Array.isArray(list)) continue;
      for (const e of list) {
        if (!e || typeof e !== "object" || e.deleted) continue;
        // Строгий антиспойлер: никаких gmOnly / скрытых вех
        if (e.gmOnly || e.visible === false || e.hidden === true || e.visibility === "gm") continue;
        const entryMapId = String(e.mapId || mapId || "continent");
        const lng = Number(e.lng);
        const lat = Number(e.lat);
        const hasCoords = e.lng !== undefined && e.lng !== null && e.lng !== ""
          && e.lat !== undefined && e.lat !== null && e.lat !== ""
          && Number.isFinite(lng) && Number.isFinite(lat);
        if (!gm) {
          if (hasCoords && isMapPointFoggedForPlayer(lng, lat, entryMapId)) continue;
          if (e.placeId && isMapPlaceHiddenForPlayer(e.placeId, entryMapId)) continue;
        }
        const title = String(e.title || e.label || "Событие на карте").trim();
        const text = String(e.text || e.description || e.notes || "").trim();
        const dateLabel = String(e.dateLabel || e.date || "").trim();
        const sortTs = Number(e.ts) || (Number(e.worldTime) ? Number(e.worldTime) * 1000 : 0);
        out.push({
          key: `chr:map:${entryMapId}:${e.id || foundry.utils.randomID(6)}`,
          source: "map",
          sourceLabel: "Карта Континента",
          category: "map",
          categoryLabel: CHRONICLE_CATS.map.label,
          categoryIcon: CHRONICLE_CATS.map.icon,
          categoryTone: CHRONICLE_CATS.map.tone,
          dateLabel: dateLabel || "В пути",
          title,
          text: text || title,
          hasMapPoint: hasCoords && Boolean(game.vedmakMap),
          mapLng: hasCoords ? lng : null,
          mapLat: hasCoords ? lat : null,
          mapId: entryMapId,
          sortTs,
          worldTime: Number(e.worldTime) || 0,
          search: normName(`${title} ${text} ${dateLabel} карта континента`)
        });
      }
    }
  } catch { /* модуль карты или настройка не зарегистрированы */ }
  return out;
}

/** Прочитать публичные записи авто-летописи из Штаба кампании (`isPublic === true`) с учётом Хроник. */
function readPublicHubChronicle(matchChronicle = null) {
  const hub = readCampaignHub();
  const slices = [["all", hub.log?.entries]];
  for (const [cid, sl] of Object.entries(hub.byChronicle ?? {})) {
    slices.push([cid, sl?.log?.entries]);
  }
  const out = [];
  for (const [rawCid, list] of slices) {
    if (!Array.isArray(list) || !list.length) continue;
    const entryCid = normalizeHubChronicleId(rawCid);
    if (matchChronicle && !matchChronicle(entryCid)) continue;
    const cMeta = chronicleMeta(entryCid);
    for (const e of list) {
      if (!e || e.isPublic !== true || !String(e.text ?? "").trim()) continue;
      const cat = CHRONICLE_CATS[e.category] ?? CHRONICLE_CATS.note;
      const text = String(e.text).trim();
      const title = text.length > 72 ? `${text.slice(0, 71)}…` : text;
      const chName = cMeta.isAll ? "" : cMeta.name;
      out.push({
        key: `chr:hub:${entryCid}:${e.id || foundry.utils.randomID(6)}`,
        source: "hub",
        sourceLabel: chName ? `Летопись · ${chName}` : "Летопись похода",
        chronicleId: entryCid,
        chronicleName: chName,
        chronicleColor: cMeta.color,
        category: e.category || "note",
        categoryLabel: cat.label,
        categoryIcon: cat.icon,
        categoryTone: cat.tone,
        dateLabel: String(e.gameDate || "Хроника").trim(),
        title,
        text,
        hasMapPoint: false,
        mapLng: null,
        mapLat: null,
        mapId: "",
        sortTs: Number(e.ts) || 0,
        worldTime: 0,
        search: normName(`${text} ${e.gameDate ?? ""} ${cat.label} ${chName}`)
      });
    }
  }
  return out;
}

export class PartyJournalApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-party-journal",
    classes: ["vedmak", "vd-tool-win", "vd-pjournal"],
    window: { title: "Журнал ведьмака", icon: "fa-solid fa-book-journal-whills", resizable: true },
    position: { width: 980, height: 680 },
    actions: {
      setTab: PartyJournalApp.#onSetTab,
      setGlossarySub: PartyJournalApp.#onSetGlossarySub,
      setChronicle: PartyJournalApp.#onSetChronicle,
      toggleStrictChronicle: PartyJournalApp.#onToggleStrictChronicle,
      toggleHiddenNpcs: PartyJournalApp.#onToggleHiddenNpcs,
      selectItem: PartyJournalApp.#onSelectItem,
      openContractBoard: PartyJournalApp.#onOpenContractBoard,
      openMystery: PartyJournalApp.#onOpenMystery,
      flyMap: PartyJournalApp.#onFlyMap,
      openActorSheet: PartyJournalApp.#onOpenActorSheet,
      toggleNpcPublic: PartyJournalApp.#onToggleNpcPublic,
      openTome: PartyJournalApp.#onOpenTome,
      clearSearch: PartyJournalApp.#onClearSearch
    }
  };

  static PARTS = {
    body: {
      template: "systems/vedmak/templates/apps/party-journal.hbs",
      scrollable: [".vd-pj-list", ".vd-pj-detail"]
    }
  };

  activeTab = "quests";
  glossarySub = "npcs";
  selectedChronicle = "";
  strictChronicle = false;
  showHiddenNpcs = false;
  selectedKey = "";
  selectedActorId = "";
  searchQuery = "";
  #searchIndex = new Map();

  static async open(opts = {}) {
    bindJournalRefreshHooks();
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    const app = existing ?? new this();
    if (opts && typeof opts === "object") {
      if (opts.tab && VALID_TABS.has(opts.tab)) app.activeTab = opts.tab;
      if (opts.subView === "npcs" || opts.subView === "factions") app.glossarySub = opts.subView;
      if (typeof opts.chronicleId === "string" && opts.chronicleId) {
        const cid = normalizeHubChronicleId(opts.chronicleId);
        app.selectedChronicle = cid === "all" && game.user?.isGM ? "__all__" : cid;
      }
      if (opts.id) app.selectedKey = String(opts.id);
      if (opts.actorId) app.selectedActorId = String(opts.actorId);
      if (typeof opts.query === "string") app.searchQuery = opts.query;
    }
    await app.render({ force: true });
    if (app.element) app.bringToFront?.();
    playSound("parchment");
    return app;
  }

  #resolveChronicleView(gm) {
    const store = readAtmosphereStore();
    const allList = listChronicles(store);
    const assigned = !gm ? resolveGroupForUser(game.user?.id, store) : null;
    const myCid = !gm ? (assigned?.isAll ? "all" : assigned.id) : "";

    let pills = [];
    let filterCid = "__all__";
    if (gm) {
      pills = [
        { id: "__all__", name: "Все", color: "#c9a352", isAll: true },
        ...allList.map(c => ({ ...c, name: c.isAll ? "Общие" : c.name }))
      ];
      const validIds = new Set(pills.map(p => p.id));
      filterCid = validIds.has(this.selectedChronicle) ? this.selectedChronicle : "__all__";
      this.selectedChronicle = filterCid;
    } else if (myCid && myCid !== "all") {
      const mine = allList.find(c => c.id === myCid) ?? { id: myCid, name: assigned.name, color: assigned.color, isAll: false };
      pills = [
        { id: mine.id, name: mine.name, color: mine.color, isAll: false },
        { id: "all", name: "Общие", color: "#c9a352", isAll: true }
      ];
      const validIds = new Set(pills.map(p => p.id));
      filterCid = validIds.has(this.selectedChronicle) ? this.selectedChronicle : myCid;
      this.selectedChronicle = filterCid;
    } else {
      filterCid = "all";
      this.selectedChronicle = "all";
    }

    const canToggleStrict = filterCid !== "__all__" && filterCid !== "all";
    const strictMode = canToggleStrict && Boolean(this.strictChronicle);
    const activePill = pills.find(p => p.id === filterCid) ?? null;

    return {
      filterCid,
      strictMode,
      canToggleStrict,
      showChronicleBar: pills.length > 1,
      activeChronicleLabel: activePill?.name ?? (assigned?.isAll ? "Общая хроника" : assigned?.name ?? ""),
      pills: pills.map(p => ({ ...p, selected: p.id === filterCid })),
      matches: rawItemCid => {
        const itemCid = normalizeHubChronicleId(rawItemCid || "all");
        if (!gm) {
          if (itemCid !== "all" && itemCid !== myCid) return false;
        }
        if (filterCid === "__all__") return true;
        if (filterCid === "all") return itemCid === "all";
        return strictMode ? itemCid === filterCid : (itemCid === "all" || itemCid === filterCid);
      }
    };
  }

  #chronicleBadge(rawCid) {
    const cid = normalizeHubChronicleId(rawCid || "all");
    if (cid === "all") return { chronicleId: "all", chronicleName: "", chronicleColor: "" };
    const meta = chronicleMeta(cid);
    return {
      chronicleId: cid,
      chronicleName: meta.isAll ? "" : meta.name,
      chronicleColor: meta.color
    };
  }

  /** Доступные персонажи для просмотра личной репутации фракций. */
  #availableCharacters() {
    const gm = Boolean(game.user?.isGM);
    const party = partyActors().filter(a => gm || a.isOwner);
    const seen = new Set(party.map(a => a.id));
    const others = (game.actors?.contents ?? [])
      .filter(a => a.type === "character" && !seen.has(a.id) && (gm || a.isOwner))
      .sort((a, b) => compareRu(a.name, b.name));
    return [...party, ...others];
  }

  #resolveFactionActor() {
    const list = this.#availableCharacters();
    if (!list.length) {
      this.selectedActorId = "";
      return null;
    }
    let cur = list.find(a => a.id === this.selectedActorId) ?? null;
    if (!cur) {
      const own = game.user?.character;
      cur = (own && list.find(a => a.id === own.id)) ?? list[0];
      this.selectedActorId = cur?.id ?? "";
    }
    return cur;
  }

  /** Собрать антиспойлерную карточку заказа (без gmNotes и скрытых данных о монстре). */
  #buildContractEntry(c, facMap, mystById, mystByContract, nowTime, gm = Boolean(game.user?.isGM)) {
    const st = CONTRACT_STATUSES[c.status] ?? CONTRACT_STATUSES.available;
    const steps = (Array.isArray(c.steps) ? c.steps : []).map(s => ({
      id: s.id,
      text: String(s.text ?? ""),
      done: Boolean(s.done)
    }));
    const doneSteps = steps.filter(s => s.done).length;
    const totalSteps = steps.length;
    const skulls = Math.max(1, Math.min(5, Number(c.skulls) || 3));
    const dl = buildContractDeadline(c, nowTime);
    const fac = facMap.get(c.factionId) ?? null;
    const rawMyst = (c.mysteryId && mystById.get(c.mysteryId)) || mystByContract.get(c.id) || null;
    const linkedMystery = (rawMyst && rawMyst.visible === true) ? {
      id: rawMyst.id,
      goal: rawMyst.goal,
      solved: Boolean(rawMyst.solved),
      revealedCount: (rawMyst.clues ?? []).filter(cl => cl.revealed).length,
      foundCount: (rawMyst.clues ?? []).filter(cl => cl.revealed && cl.found).length
    } : null;
    const contractMapId = String(c.mapId || "continent");
    const rawHasMapPoint = c.mapLng !== null && c.mapLng !== undefined && c.mapLng !== ""
      && c.mapLat !== null && c.mapLat !== undefined && c.mapLat !== ""
      && Number.isFinite(Number(c.mapLng)) && Number.isFinite(Number(c.mapLat))
      && Boolean(game.vedmakMap);
    const hasMapPoint = rawHasMapPoint && (gm || !isMapPointFoggedForPlayer(Number(c.mapLng), Number(c.mapLat), contractMapId));
    const title = String(c.title || "Заказ").trim();
    const client = String(c.client || "").trim();
    const location = String(c.location || "").trim();
    const reward = String(c.reward || "По уговору").trim();
    const summary = String(c.summary || "").trim();

    const chBadge = this.#chronicleBadge(c.chronicleId);

    return {
      key: `contract:${c.id}`,
      kind: "contract",
      kindLabel: "Заказ",
      ...chBadge,
      id: c.id,
      title,
      subtitle: [location || client, reward].filter(Boolean).join(" · "),
      client,
      location,
      reward,
      rewardIp: Math.max(0, Math.floor(Number(c.rewardIp) || 0)),
      haggled: Boolean(c.haggled),
      summary,
      status: c.status,
      statusLabel: st.label,
      statusIcon: st.icon,
      statusTone: st.tone,
      skulls,
      skullList: Array.from({ length: skulls }),
      steps,
      doneSteps,
      totalSteps,
      stepsBadge: totalSteps ? `${doneSteps}/${totalSteps}` : "",
      progressPct: totalSteps ? Math.round((doneSteps / totalSteps) * 100) : (c.status === "done" ? 100 : 0),
      factionId: fac?.id ?? "",
      factionName: fac?.name ?? "",
      factionCrest: fac ? factionCrest(fac) : "",
      linkedMystery,
      hasMapPoint,
      mapLng: hasMapPoint ? Number(c.mapLng) : null,
      mapLat: hasMapPoint ? Number(c.mapLat) : null,
      mapId: String(c.mapId || "continent"),
      stampLabel: c.status === "done" ? "Выполнено" : (c.status === "failed" ? "Провален" : (c.haggled ? "Торг состоялся" : "")),
      ...dl,
      search: normName(`${title} ${client} ${location} ${reward} ${summary} ${fac?.name ?? ""} ${steps.map(s => s.text).join(" ")}`)
    };
  }

  /** Собрать антиспойлерную карточку расследования (только visible===true, только revealed улики). */
  #buildMysteryEntry(m, contractById) {
    const diff = MYSTERY_DIFFICULTY[m.difficulty] ?? MYSTERY_DIFFICULTY.average;
    const maxC = Math.max(1, Number(m.complexity?.max) || diff.complexity || 50);
    const valC = Math.max(0, Math.min(maxC, Number(m.complexity?.value) ?? maxC));
    const solvedPct = m.solved ? 100 : Math.round(((maxC - valC) / maxC) * 100);
    const dl = deadlineLeft(m);

    // Строго только открытые улики (`revealed === true`); текст разгадки (`reveal`) только если `found === true`
    const revealedClues = (Array.isArray(m.clues) ? m.clues : [])
      .filter(cl => cl && cl.revealed === true)
      .map(cl => {
        const tp = CLUE_TYPES[cl.type] ?? CLUE_TYPES.scene;
        return {
          id: cl.id,
          name: String(cl.name || "Улика"),
          typeLabel: tp.label,
          found: Boolean(cl.found),
          damaged: Boolean(cl.damaged),
          keyClue: Boolean(cl.keyClue && cl.found),
          redHerring: Boolean(cl.redHerring && cl.found),
          description: String(cl.description || "").trim(),
          reveal: cl.found ? String(cl.reveal || "").trim() : ""
        };
      });

    // Строго только видимые подозреваемые (`visible === true`)
    const visibleSuspects = (Array.isArray(m.suspects) ? m.suspects : [])
      .filter(s => s && s.visible === true)
      .map(s => {
        const st = SUSPECT_STATUS[s.status] ?? SUSPECT_STATUS.suspect;
        return {
          id: s.id,
          name: String(s.name || "Подозреваемый"),
          img: s.img || "icons/svg/mystery-man.svg",
          motive: String(s.motive || "").trim(),
          alibi: String(s.alibi || "").trim(),
          statusLabel: st.label,
          statusTone: st.tone
        };
      });

    // Строго только открытые подсказки (`revealed === true`)
    const revealedHints = (Array.isArray(m.hints) ? m.hints : [])
      .filter(h => h && h.revealed === true && String(h.text ?? "").trim())
      .map(h => String(h.text).trim());

    const linkedRaw = m.contractId ? contractById.get(m.contractId) : null;
    const linkedContract = (linkedRaw && linkedRaw.visible !== false)
      ? { id: linkedRaw.id, title: linkedRaw.title }
      : null;

    const foundCount = revealedClues.filter(c => c.found).length;
    const goal = String(m.goal || "Тайна").trim();
    const chBadge = this.#chronicleBadge(m.chronicleId);

    return {
      key: `mystery:${m.id}`,
      kind: "mystery",
      kindLabel: "Расследование",
      ...chBadge,
      id: m.id,
      title: goal,
      subtitle: `${diff.label} · улик ${foundCount}/${revealedClues.length}`,
      difficultyLabel: diff.label,
      solved: Boolean(m.solved),
      statusLabel: m.solved ? "Раскрыто" : "Идёт следствие",
      statusIcon: m.solved ? "fa-solid fa-circle-check" : "fa-solid fa-magnifying-glass",
      statusTone: m.solved ? "ok" : "run",
      complexityValue: valC,
      complexityMax: maxC,
      solvedPct,
      deadlineLabel: dl?.label || String(m.deadline || "").trim(),
      isOverdue: Boolean(dl?.over),
      revealedClues,
      foundCount,
      revealedCount: revealedClues.length,
      visibleSuspects,
      revealedHints,
      linkedContract,
      search: normName(`${goal} ${diff.label} ${revealedClues.map(c => `${c.name} ${c.description} ${c.reveal}`).join(" ")} ${visibleSuspects.map(s => s.name).join(" ")}`)
    };
  }

  /** Собрать антиспойлерный список НИП для вкладки «Персонажи и фракции». */
  #buildNpcEntries(gm, cView) {
    const user = game.user;
    const out = [];
    for (const a of game.actors?.contents ?? []) {
      // Герои игроков не попадают в справочник НИП
      if (a.type === "character" && a.hasPlayerOwner) continue;
      const meta = a.getFlag(SYSTEM_ID, "npcMeta");
      const hasMeta = Boolean(meta && typeof meta === "object");
      if (cView && !cView.matches(meta?.chronicleId)) continue;
      const explicitlyHidden = Boolean(hasMeta && meta.publicToParty === false);
      const isPublicFlag = Boolean(meta?.publicToParty === true);
      const isObserverWithMeta = Boolean(hasMeta && !explicitlyHidden && user && !gm && a.testUserPermission(user, "OBSERVER"));
      const isPlayerObserver = Boolean(hasMeta && !explicitlyHidden && game.users?.some(u => !u.isGM && a.testUserPermission(u, "OBSERVER")));
      const unlockedForParty = !explicitlyHidden && (isPublicFlag || (gm ? isPlayerObserver : isObserverWithMeta));

      if (!unlockedForParty) {
        if (!(gm && this.showHiddenNpcs)) continue;
        // Для ГМ с тумблером «Показать скрытых» показываем только релевантных НИП (как в CRM)
        const isCrmCandidate = hasMeta || (a.type === "monster" && a.system?.isHumanoid) || (a.type === "character" && !a.hasPlayerOwner);
        if (!isCrmCandidate) continue;
      }

      const m = hasMeta ? meta : {};
      const stKey = NPC_STATUSES[m.status] ? m.status : "alive";
      const attKey = String(m.attitude ?? "0");
      const name = displayActorName(a, { forGM: gm });
      const role = String(m.role || a.system?.profession?.name || "").trim();
      const location = String(m.location || "").trim();
      const faction = String(m.faction || "").trim();
      // СТРОГО только publicNotes (и официальное playerNotes у монстра/НИП) — НИКОГДА m.notes, m.debts, a.system.notes!
      const publicNotes = String(m.publicNotes || "").trim();
      const playerNotesHtml = (a.type === "monster" && String(a.system?.playerNotes ?? "").trim())
        ? cleanHtml(a.system.playerNotes)
        : "";
      const canOpenSheet = gm || Boolean(!explicitlyHidden && user && a.testUserPermission(user, "OBSERVER"));
      const statusLabel = gm ? NPC_STATUSES[stKey].label : "";
      const statusTone = gm ? NPC_STATUSES[stKey].tone : "";
      const attitudeLabel = gm ? (NPC_ATTITUDES[attKey] ?? "Нейтральный (0)") : "";
      const chBadge = this.#chronicleBadge(m.chronicleId);

      out.push({
        key: `npc:${a.id}`,
        kind: "npc",
        ...chBadge,
        id: a.id,
        uuid: a.uuid,
        title: name,
        subtitle: [role, location, faction].filter(Boolean).join(" · ") || (gm ? statusLabel : "Персонаж"),
        img: a.img || "icons/svg/mystery-man.svg",
        role,
        location,
        faction,
        status: gm ? stKey : "",
        statusLabel,
        statusTone,
        attitude: gm ? attKey : "",
        attitudeLabel,
        publicNotes,
        playerNotesHtml,
        publicToParty: isPublicFlag,
        unlockedForParty,
        isHiddenToParty: !unlockedForParty,
        canOpenSheet,
        search: normName(`${name} ${role} ${location} ${faction} ${publicNotes} ${statusLabel}`)
      });
    }
    return out.sort((a, b) => Number(b.unlockedForParty) - Number(a.unlockedForParty) || compareRu(a.title, b.title));
  }

  /** Собрать видимые фракции с личным отношением выбранного персонажа. */
  #buildFactionEntries(curActor) {
    const dipOn = ccEnabled("diplomatsLedger");
    const visFactions = factions().filter(f => f.visible !== false);
    return visFactions.map(raw => {
      const rec = curActor ? actorFactionRecord(curActor, raw.id) : { standing: 0, standing100: 0, deeds: [] };
      const enriched = enrichFaction(raw, curActor);
      const eff = effectiveStandingInfo(enriched, curActor);
      const crest = factionCrest(raw);
      const groupLabel = FACTION_GROUPS[enriched.group]?.label ?? "";
      const deeds = (rec.deeds ?? []).map(d => ({
        text: String(d.text ?? ""),
        date: String(d.date ?? ""),
        deltaLabel: d.delta > 0 ? `+${d.delta}` : d.delta < 0 ? String(d.delta) : "·",
        tone: d.delta > 0 ? "ok" : d.delta < 0 ? "danger" : "neu"
      }));
      return {
        key: `faction:${raw.id}`,
        kind: "faction",
        id: raw.id,
        title: raw.name,
        subtitle: `${eff.info.label} (${eff.signed})${groupLabel ? ` · ${groupLabel}` : ""}`,
        crest,
        icon: raw.icon || "fa-solid fa-shield-halved",
        groupLabel,
        standingLabel: eff.info.label,
        standingSigned: eff.signed,
        standingTone: eff.info.tone,
        socialHint: eff.info.socialHint || "",
        // Строго публичная справка (notes / history) — НИКОГДА raw.gmNotes!
        notes: String(enriched.notes || enriched.history || "").trim(),
        dipOn,
        allyPerk: dipOn && enriched.allyUnlocked ? enriched.allyPerk : "",
        championPerk: dipOn && enriched.championUnlocked ? enriched.championPerk : "",
        deeds,
        search: normName(`${raw.name} ${groupLabel} ${eff.info.label} ${enriched.notes ?? ""} ${enriched.history ?? ""}`)
      };
    }).sort((a, b) => compareRu(a.title, b.title));
  }

  /** Собрать доступные игроку фолианты и сводку открытых улик по делам. */
  #buildTomesAndClues(gm, visibleMysteries, cView) {
    const user = game.user;
    const tomeItems = [];
    for (const j of game.journal?.contents ?? []) {
      if (!isTomeJournal(j)) continue;
      if (!user || !j.testUserPermission(user, "OBSERVER")) continue;
      const cfg = getTomeConfig(j);
      const tomeCid = j.getFlag(SYSTEM_ID, "chronicleId") || cfg.chronicleId || "all";
      if (cView && !cView.matches(tomeCid)) continue;
      const chBadge = this.#chronicleBadge(tomeCid);
      const fmt = TOME_FORMATS[cfg.format] ?? TOME_FORMATS.tome;
      const lockEnabled = Boolean(cfg.coverLock?.enabled);
      const coverUnlocked = !lockEnabled || userHasCoverUnlocked(user, cfg);
      const isSealed = !cfg.sealBroken && Boolean(cfg.startClosed) && cfg.format === "scroll";
      let sealStatus = "Открыт";
      let sealTone = "ok";
      let sealIcon = "fa-solid fa-book-open";
      if (lockEnabled && !coverUnlocked) {
        sealStatus = "Под замком";
        sealTone = "danger";
        sealIcon = "fa-solid fa-lock";
      } else if (isSealed) {
        sealStatus = "Запечатан сургучом";
        sealTone = "amber";
        sealIcon = "fa-solid fa-stamp";
      }
      const pagesCount = j.pages?.size ?? 0;
      const partyHasAccess = gm
        ? (Number(j.ownership?.default) >= CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER
          || game.users.some(u => !u.isGM && j.testUserPermission(u, "OBSERVER")))
        : true;
      const subtitle = String(cfg.subtitle || "").trim();

      tomeItems.push({
        key: `tome:${j.id}`,
        kind: "tome",
        ...chBadge,
        id: j.id,
        uuid: j.uuid,
        title: j.name,
        subtitle: [fmt.shortLabel, subtitle].filter(Boolean).join(" · "),
        format: cfg.format,
        formatLabel: fmt.shortLabel,
        formatFull: fmt.label,
        formatIcon: `fa-solid ${fmt.icon}`,
        coverSubtitle: subtitle,
        coverImg: cfg.coverImg || fmt.itemImg,
        pagesCount,
        pagesLabel: `${pagesCount} ${plural(pagesCount, "страница", "страницы", "страниц")}`,
        sealStatus,
        sealTone,
        sealIcon,
        gmOnlyNote: gm && !partyHasAccess,
        search: normName(`${j.name} ${fmt.shortLabel} ${subtitle} ${sealStatus}`)
      });
    }
    tomeItems.sort((a, b) => compareRu(a.title, b.title));

    const clueItems = [];
    for (const m of visibleMysteries) {
      for (const cl of m.revealedClues) {
        clueItems.push({
          key: `clue:${m.id}:${cl.id}`,
          kind: "clue",
          mysteryId: m.id,
          mysteryGoal: m.title,
          mysterySolved: m.solved,
          clueId: cl.id,
          title: cl.name,
          subtitle: `${m.title} · ${cl.typeLabel}`,
          typeLabel: cl.typeLabel,
          found: cl.found,
          damaged: cl.damaged,
          keyClue: cl.keyClue,
          redHerring: cl.redHerring,
          statusLabel: cl.found ? (cl.redHerring ? "Ложный след" : "Разгадана") : "Требует проверки",
          statusTone: cl.found ? (cl.redHerring ? "warn" : "ok") : "amber",
          description: cl.description,
          reveal: cl.reveal,
          search: normName(`${cl.name} ${m.title} ${cl.typeLabel} ${cl.description} ${cl.reveal}`)
        });
      }
    }

    return { tomeItems, clueItems };
  }

  async _prepareContext() {
    const gm = Boolean(game.user?.isGM);
    const nowTime = game.time?.worldTime ?? 0;
    const cView = this.#resolveChronicleView(gm);

    // Видимые контракты и видимые расследования (строгий антиспойлер + фильтр Хроник)
    const visibleContracts = contracts().filter(c => c && c.visible !== false && cView.matches(c.chronicleId));
    const visibleFactions = factions().filter(f => f && f.visible !== false);
    const facMap = new Map(visibleFactions.map(f => [f.id, f]));
    const contractById = new Map(visibleContracts.map(c => [c.id, c]));

    const visibleMysteriesRaw = mysteries().filter(m => m && m.visible === true && cView.matches(m.chronicleId));
    const mystById = new Map(visibleMysteriesRaw.map(m => [m.id, m]));
    const mystByContract = new Map();
    for (const m of visibleMysteriesRaw) {
      if (m.contractId) mystByContract.set(m.contractId, m);
    }

    const activeContracts = visibleContracts
      .filter(c => c.status === "available" || c.status === "active")
      .map(c => this.#buildContractEntry(c, facMap, mystById, mystByContract, nowTime, gm));
    const doneContracts = visibleContracts
      .filter(c => c.status === "done" || c.status === "failed")
      .map(c => this.#buildContractEntry(c, facMap, mystById, mystByContract, nowTime, gm));

    const allMysteryEntries = visibleMysteriesRaw.map(m => this.#buildMysteryEntry(m, contractById));
    const activeMysteries = allMysteryEntries.filter(m => !m.solved);
    const solvedMysteries = allMysteryEntries.filter(m => m.solved);

    const npcEntries = this.#buildNpcEntries(gm, cView);
    const charList = this.#availableCharacters();
    const curActor = this.#resolveFactionActor();
    const actorOptions = charList.map(a => ({
      id: a.id,
      name: a.name,
      selected: a.id === curActor?.id
    }));
    const factionEntries = this.#buildFactionEntries(curActor);

    const { tomeItems, clueItems } = this.#buildTomesAndClues(gm, allMysteryEntries, cView);

    const chronicleEntries = [
      ...readPublicHubChronicle(cid => cView.matches(cid)),
      ...readVisibleMapChronicle(gm)
    ].sort((a, b) => (b.sortTs - a.sortTs) || (b.worldTime - a.worldTime));

    // Сборка групп левой колонки для текущей вкладки
    let groups = [];
    let flatItems = [];
    if (this.activeTab === "quests") {
      if (activeContracts.length) groups.push({ id: "grp-contracts", label: "Активные заказы", items: activeContracts });
      if (activeMysteries.length) groups.push({ id: "grp-mysteries", label: "Открытые расследования", items: activeMysteries });
      flatItems = [...activeContracts, ...activeMysteries];
    } else if (this.activeTab === "completed") {
      if (doneContracts.length) groups.push({ id: "grp-done-contracts", label: "Завершённые заказы", items: doneContracts });
      if (solvedMysteries.length) groups.push({ id: "grp-solved-mysteries", label: "Раскрытые тайны", items: solvedMysteries });
      flatItems = [...doneContracts, ...solvedMysteries];
    } else if (this.activeTab === "glossary") {
      if (this.glossarySub === "factions") {
        if (factionEntries.length) groups.push({ id: "grp-factions", label: "Фракции Континента", items: factionEntries });
        flatItems = factionEntries;
      } else {
        if (npcEntries.length) groups.push({ id: "grp-npcs", label: "Персонажи и знакомые", items: npcEntries });
        flatItems = npcEntries;
      }
    } else if (this.activeTab === "tomes") {
      if (tomeItems.length) groups.push({ id: "grp-tomes", label: "Фолианты, свитки и таблички", items: tomeItems });
      if (clueItems.length) groups.push({ id: "grp-clues", label: "Открытые улики по делам", items: clueItems });
      flatItems = [...tomeItems, ...clueItems];
    } else if (this.activeTab === "chronicle") {
      if (chronicleEntries.length) groups.push({ id: "grp-chronicle", label: "Вехи пути отряда", items: chronicleEntries });
      flatItems = chronicleEntries;
    }

    if (!flatItems.some(it => it.key === this.selectedKey)) {
      this.selectedKey = flatItems[0]?.key ?? "";
    }

    this.#searchIndex = new Map(flatItems.map(it => [it.key, it.search || normName(`${it.title} ${it.subtitle}`)]));
    for (const g of groups) {
      g.items = g.items.map(it => ({ ...it, selected: it.key === this.selectedKey }));
    }
    const current = flatItems.find(it => it.key === this.selectedKey) ?? null;

    return {
      gm,
      tab: this.activeTab,
      isQuests: this.activeTab === "quests",
      isCompleted: this.activeTab === "completed",
      isGlossary: this.activeTab === "glossary",
      isTomes: this.activeTab === "tomes",
      isChronicle: this.activeTab === "chronicle",
      glossarySub: this.glossarySub,
      isGlossaryNpcs: this.activeTab === "glossary" && this.glossarySub === "npcs",
      isGlossaryFactions: this.activeTab === "glossary" && this.glossarySub === "factions",
      showHiddenNpcs: this.showHiddenNpcs,
      chronicleView: cView,
      searchQuery: this.searchQuery,
      counts: {
        quests: activeContracts.length + activeMysteries.length,
        completed: doneContracts.length + solvedMysteries.length,
        glossary: npcEntries.filter(n => n.unlockedForParty).length + factionEntries.length,
        npcs: npcEntries.length,
        factions: factionEntries.length,
        tomes: tomeItems.length + clueItems.length,
        chronicle: chronicleEntries.length
      },
      curActor: curActor ? { id: curActor.id, name: curActor.name, img: curActor.img } : null,
      actorOptions,
      hasMultipleActors: actorOptions.length > 1,
      groups,
      hasItems: flatItems.length > 0,
      current,
      curIsContract: current?.kind === "contract",
      curIsMystery: current?.kind === "mystery",
      curIsNpc: current?.kind === "npc",
      curIsFaction: current?.kind === "faction",
      curIsTome: current?.kind === "tome",
      curIsClue: current?.kind === "clue",
      curIsChronicle: current?.source === "hub" || current?.source === "map"
    };
  }

  #applySearchFilter(root = this.element) {
    if (!root) return;
    const q = normName(this.searchQuery);
    const list = root.querySelector(".vd-pj-list");
    if (!list) return;
    let totalVisible = 0;
    for (const grp of list.querySelectorAll(".vd-pj-group")) {
      let grpVis = 0;
      for (const row of grp.querySelectorAll(".vd-pj-item")) {
        const key = row.dataset.key ?? "";
        const hay = (key && this.#searchIndex.get(key)) ?? normName(row.textContent);
        const hide = Boolean(q && !hay.includes(q));
        row.hidden = hide;
        row.style.display = hide ? "none" : "";
        if (!hide) { grpVis++; totalVisible++; }
      }
      grp.hidden = grpVis === 0;
      grp.style.display = grpVis === 0 ? "none" : "";
    }
    const clearBtn = root.querySelector('[data-action="clearSearch"]');
    if (clearBtn) clearBtn.hidden = !this.searchQuery;
    const emptyEl = list.querySelector(".vd-pj-filter-empty");
    if (emptyEl) {
      const showEmpty = Boolean(q) && totalVisible === 0 && list.querySelectorAll(".vd-pj-item").length > 0;
      emptyEl.hidden = !showEmpty;
      emptyEl.style.display = showEmpty ? "" : "none";
    }
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    if (!root) return;

    const searchEl = root.querySelector('input[name="pjSearch"]');
    if (searchEl && !searchEl.dataset.bound) {
      searchEl.dataset.bound = "1";
      searchEl.addEventListener("input", () => {
        this.searchQuery = searchEl.value;
        this.#applySearchFilter(root);
      });
    }
    this.#applySearchFilter(root);

    const actorSel = root.querySelector("select[data-pj-actor]");
    if (actorSel && !actorSel.dataset.bound) {
      actorSel.dataset.bound = "1";
      actorSel.addEventListener("change", () => {
        this.selectedActorId = actorSel.value || "";
        this.render();
      });
    }

    if (!context?.gm) {
      for (const pill of root.querySelectorAll(".vd-pj-npc-meta .vd-pj-pill")) {
        if (!pill.textContent?.trim()) pill.remove();
      }
    }
  }

  static #onSetTab(_ev, target) {
    const t = target.dataset.tab;
    if (VALID_TABS.has(t) && t !== this.activeTab) {
      this.activeTab = t;
      this.selectedKey = "";
      playSound("parchment");
      this.render();
    }
  }

  static #onSetGlossarySub(_ev, target) {
    const sub = target.dataset.sub;
    if ((sub === "npcs" || sub === "factions") && sub !== this.glossarySub) {
      this.glossarySub = sub;
      this.selectedKey = "";
      playSound("ui-click");
      this.render();
    }
  }

  static #onToggleHiddenNpcs() {
    if (!game.user?.isGM) return;
    this.showHiddenNpcs = !this.showHiddenNpcs;
    playSound("ui-click");
    this.render();
  }

  static #onSetChronicle(_ev, target) {
    const id = String(target.dataset.chronicle || "").trim();
    if (!id) return;
    this.selectedChronicle = id;
    playSound("ui-click");
    this.render();
  }

  static #onToggleStrictChronicle() {
    this.strictChronicle = !this.strictChronicle;
    playSound("ui-click");
    this.render();
  }

  static #onSelectItem(_ev, target) {
    const key = target.closest("[data-key]")?.dataset.key ?? "";
    if (!key || key === this.selectedKey) return;
    this.selectedKey = key;
    playSound("ui-click");
    this.render();
  }

  static #onClearSearch() {
    this.searchQuery = "";
    const inp = this.element?.querySelector('input[name="pjSearch"]');
    if (inp) { inp.value = ""; inp.focus(); }
    this.#applySearchFilter(this.element);
  }

  static async #onOpenContractBoard(_ev, target) {
    const contractId = target.dataset.contractId || "";
    const factionId = target.dataset.factionId || "";
    const opts = contractId ? { tab: "contracts", contractId } : (factionId ? { tab: "factions", factionId } : {});
    if (typeof game.vedmak?.contracts?.open === "function") {
      return game.vedmak.contracts.open(opts);
    }
    const mod = await import("./contract-board.mjs").catch(() => null);
    return mod?.ContractBoardApp?.open?.(opts);
  }

  static async #onOpenMystery(_ev, target) {
    const id = target.dataset.mysteryId || "";
    if (typeof game.vedmak?.investigation?.open === "function") {
      return game.vedmak.investigation.open(id || null);
    }
    const mod = await import("./investigation-app.mjs").catch(() => null);
    return mod?.InvestigationApp?.open?.(id || null);
  }

  static async #onFlyMap(_ev, target) {
    const lng = Number(target.dataset.lng);
    const lat = Number(target.dataset.lat);
    const mapId = target.dataset.mapId || "continent";
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    if (!game.user?.isGM && isMapPointFoggedForPlayer(lng, lat, mapId)) {
      return ui.notifications.info("Эта область ещё скрыта туманом войны.");
    }
    await game.vedmakMap?.flyTo?.(lng, lat, 6.8, { mapId });
  }

  static async #onOpenActorSheet(_ev, target) {
    const doc = await fromUuid(target.dataset.uuid).catch(() => null);
    if (!doc) return;
    if (!game.user?.isGM) {
      if (doc.getFlag?.(SYSTEM_ID, "npcMeta")?.publicToParty === false) return;
      if (!doc.testUserPermission(game.user, "OBSERVER")) return;
    }
    doc.sheet?.render(true);
  }

  static async #onToggleNpcPublic(_ev, target) {
    if (!game.user?.isGM) return;
    const actor = await fromUuid(target.dataset.uuid).catch(() => null);
    if (!actor) return;
    const cur = foundry.utils.deepClone(actor.getFlag(SYSTEM_ID, "npcMeta") ?? {});
    const nextPublic = !cur.publicToParty;
    await actor.setFlag(SYSTEM_ID, "npcMeta", {
      ...cur,
      publicToParty: nextPublic,
      publicNotes: String(cur.publicNotes ?? "")
    });
    playSound("ui-click");
    ui.notifications.info(nextPublic
      ? `«${actor.name}» открыт отряду в Журнале ведьмака.`
      : `«${actor.name}» скрыт из Журнала ведьмака.`);
    this.render();
    foundry.applications.instances.get("vedmak-campaign-hub")?.render();
  }

  static async #onOpenTome(_ev, target) {
    const doc = await fromUuid(target.dataset.uuid).catch(() => null);
    if (!doc || doc.documentName !== "JournalEntry") return;
    if (!game.user?.isGM && !doc.testUserPermission(game.user, "OBSERVER")) return;
    playSound("tome-cover");
    await doc.sheet?.render({ force: true });
  }
}

export function openPartyJournal(opts = {}) {
  return PartyJournalApp.open(opts);
}
