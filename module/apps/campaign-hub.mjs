// Штаб кампании ведущего (Campaign Hub, PLAN 4.363):
// 4 вкладки в едином окне:
//   1) План сессии (Lazy DM: Сильное начало, сцены-эпизоды, чек-лист секретов и зацепок, награды)
//   2) Авто-летопись сессии и Discord-сводка (автозапись ключевых событий, копирование Markdown, сохранение в Журнал)
//   3) Реестр живых НИП (NPC CRM: локация, манера/голос, отношение, долги, фракция, статус)
//   4) Сюжетные арки и Фронты (зловещие предзнаменования, привязка к Часам, Заказам и Расследованиям)

import { SYSTEM_ID, esc, normName, compareRu, refuse, partyActors } from "../util.mjs";
import { setWorldSetting } from "../core/sockets.mjs";
import { dateOf, setWeather } from "../calendar/calendar.mjs";
import { WEATHER } from "../calendar/config.mjs";
import { postCard } from "../core/cards.mjs";
import { playSound, SOUNDS } from "../fx/sounds.mjs";
import { readClocksStore, tickClock } from "./clocks-timers.mjs";
import { broadcastGmSound, playMoodPlaylist } from "./soundboard.mjs";
import { showArtSpotlight } from "./handouts-spotlight.mjs";
import { listChronicles, chronicleMeta } from "./atmosphere-director.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export const HUB_SETTING = "campaignHub";

export const NPC_STATUSES = {
  alive:   { label: "Жив",       tone: "ok" },
  missing: { label: "Пропал",    tone: "amber" },
  captive: { label: "В плену",   tone: "amber" },
  dead:    { label: "Мёртв",     tone: "danger" }
};

export const NPC_ATTITUDES = {
  "-2": "Враждебный (−2)",
  "-1": "Недоверчивый (−1)",
  "0":  "Нейтральный (0)",
  "1":  "Дружелюбный (+1)",
  "2":  "Преданный союзник (+2)"
};

function defaultHubSlice(title = "Новая глава") {
  return {
    session: {
      number: 1,
      title,
      strongStart: "",
      scenes: [],
      secrets: [],
      rewards: ""
    },
    log: {
      recording: false,
      startedAt: 0,
      entries: []
    },
    fronts: []
  };
}

function sanitizeHubSlice(raw, fallbackTitle = "Новая глава") {
  const def = defaultHubSlice(fallbackTitle);
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    session: {
      ...def.session,
      ...(src.session ?? {}),
      number: Math.max(1, Math.floor(Number(src.session?.number) || 1)),
      title: String(src.session?.title ?? def.session.title),
      strongStart: String(src.session?.strongStart ?? ""),
      rewards: String(src.session?.rewards ?? ""),
      scenes: Array.isArray(src.session?.scenes) ? foundry.utils.deepClone(src.session.scenes) : [],
      secrets: Array.isArray(src.session?.secrets) ? foundry.utils.deepClone(src.session.secrets) : []
    },
    log: {
      ...def.log,
      ...(src.log ?? {}),
      recording: Boolean(src.log?.recording),
      startedAt: Number(src.log?.startedAt) || 0,
      entries: Array.isArray(src.log?.entries) ? foundry.utils.deepClone(src.log.entries) : []
    },
    fronts: Array.isArray(src.fronts) ? foundry.utils.deepClone(src.fronts) : []
  };
}

function defaultHubData() {
  return {
    v: 1,
    activeChronicleId: "all",
    ...defaultHubSlice("Новая глава"),
    byChronicle: {}
  };
}

/** Привести идентификатор Хроники к существующей группе (`"all"` по умолчанию). */
export function normalizeHubChronicleId(chronicleId = "all") {
  const id = String(chronicleId ?? "all").trim();
  if (!id || id === "all") return "all";
  return chronicleMeta(id)?.id || "all";
}

/** Вернуть изолированный срез Штаба кампании (`{ session, log, fronts }`) для выбранной Хроники. */
export function hubSlice(hub, chronicleId = hub?.activeChronicleId ?? "all") {
  if (!hub || typeof hub !== "object") return defaultHubSlice();
  const cid = normalizeHubChronicleId(chronicleId);
  if (cid === "all") return hub;
  if (!hub.byChronicle || typeof hub.byChronicle !== "object") hub.byChronicle = {};
  if (!hub.byChronicle[cid]) {
    const meta = chronicleMeta(cid);
    hub.byChronicle[cid] = defaultHubSlice(meta?.name || "Новая глава");
  }
  return hub.byChronicle[cid];
}

export function readCampaignHub() {
  try {
    const raw = game.settings.get(SYSTEM_ID, HUB_SETTING);
    if (raw && typeof raw === "object") {
      const rootSlice = sanitizeHubSlice(raw, "Новая глава");
      const byChronicle = {};
      if (raw.byChronicle && typeof raw.byChronicle === "object") {
        for (const [cid, val] of Object.entries(raw.byChronicle)) {
          if (!cid || cid === "all" || !val || typeof val !== "object") continue;
          byChronicle[cid] = sanitizeHubSlice(val, "Новая глава");
        }
      }
      return {
        v: 1,
        activeChronicleId: String(raw.activeChronicleId || "all") || "all",
        session: rootSlice.session,
        log: rootSlice.log,
        fronts: rootSlice.fronts,
        byChronicle
      };
    }
  } catch {}
  return defaultHubData();
}

export async function saveCampaignHub(data) {
  if (!game.user?.isGM) return;
  await setWorldSetting(HUB_SETTING, data);
}

/** Добавить запись в авто-летопись сессии (если recording=true или force=true). */
export async function appendSessionLog(text, { category = "note", isPublic = true, force = false, chronicleId = null } = {}) {
  if (!game.user?.isGM) return null;
  const hub = readCampaignHub();
  const cid = normalizeHubChronicleId(chronicleId ?? hub.activeChronicleId);
  const slice = hubSlice(hub, cid);
  if (!slice.log.recording && !force) return null;
  const clean = String(text ?? "").trim();
  if (!clean) return null;
  const d = dateOf();
  const entry = {
    id: foundry.utils.randomID(),
    ts: Date.now(),
    gameDate: d?.label ?? `${d?.day ?? 1}.${d?.month ?? 1}.${d?.year ?? 1272}`,
    category,
    isPublic: Boolean(isPublic),
    chronicleId: cid,
    text: clean.slice(0, 600)
  };
  slice.log.entries.push(entry);
  if (slice.log.entries.length > 250) slice.log.entries = slice.log.entries.slice(-250);
  await saveCampaignHub(hub);
  return entry;
}

/** Собрать готовую Markdown-сводку для Discord или Журнала кампании. */
export function buildDiscordRecap({ includeSecrets = false, chronicleId = null } = {}) {
  const hub = readCampaignHub();
  const cid = normalizeHubChronicleId(chronicleId ?? hub.activeChronicleId);
  const slice = hubSlice(hub, cid);
  const meta = chronicleMeta(cid);
  const s = slice.session;
  const entries = slice.log.entries.filter(e => includeSecrets || e.isPublic);
  const prefix = meta.isAll ? "" : `${meta.name} · `;
  const lines = [
    `# ${prefix}Сессия #${s.number}: ${s.title || "Хроника Континента"}`,
    ""
  ];
  if (entries.length) {
    lines.push("## Ключевые события");
    for (const e of entries) {
      const tag = e.isPublic ? "" : " *(тайно ГМ)*";
      lines.push(`- **[${e.gameDate}]** ${e.text}${tag}`);
    }
    lines.push("");
  }
  const revealedSecrets = (s.secrets ?? []).filter(x => x.done);
  if (revealedSecrets.length) {
    lines.push("## Открытые тайны и зацепки");
    for (const sec of revealedSecrets) lines.push(`- ${sec.text}`);
    lines.push("");
  }
  if (includeSecrets && s.rewards) {
    lines.push("## Заметки по наградам", s.rewards, "");
  }
  return lines.join("\n").trim();
}

/** Список живых НИП мира с метаданными CRM (`flags.vedmak.npcMeta`). */
export function listNpcDirectory({ query = "", location = "", status = "", chronicleId = "all", strictChronicle = false } = {}) {
  const q = normName(query);
  const locQ = normName(location);
  const targetCid = normalizeHubChronicleId(chronicleId);
  const actors = (game.actors?.contents ?? []).filter(a => {
    if (a.getFlag(SYSTEM_ID, "npcMeta")) return true;
    if (a.type === "monster" && a.system?.isHumanoid) return true;
    if (a.type === "character" && !a.hasPlayerOwner) return true;
    return false;
  });
  return actors.map(a => {
    const meta = a.getFlag(SYSTEM_ID, "npcMeta") ?? {};
    const stKey = NPC_STATUSES[meta.status] ? meta.status : "alive";
    const att = String(meta.attitude ?? "0");
    const rawCid = String(meta.chronicleId ?? "").trim();
    const cInfo = rawCid && rawCid !== "all" ? chronicleMeta(rawCid) : null;
    const resolvedCid = cInfo && !cInfo.isAll ? cInfo.id : "all";
    return {
      id: a.id,
      uuid: a.uuid,
      name: a.name,
      img: a.img || "icons/svg/mystery-man.svg",
      location: String(meta.location ?? ""),
      voice: String(meta.voice ?? ""),
      faction: String(meta.faction ?? ""),
      role: String(meta.role ?? ""),
      debts: String(meta.debts ?? ""),
      notes: String(meta.notes ?? ""),
      publicToParty: Boolean(meta.publicToParty),
      publicNotes: String(meta.publicNotes ?? ""),
      chronicleId: resolvedCid,
      chronicleName: cInfo && !cInfo.isAll ? cInfo.name : "",
      chronicleColor: cInfo && !cInfo.isAll ? cInfo.color : "",
      attitude: att,
      attitudeLabel: NPC_ATTITUDES[att] ?? "Нейтральный (0)",
      status: stKey,
      statusLabel: NPC_STATUSES[stKey].label,
      statusTone: NPC_STATUSES[stKey].tone,
      search: normName(`${a.name} ${meta.role ?? ""} ${meta.location ?? ""} ${meta.faction ?? ""} ${meta.voice ?? ""} ${meta.debts ?? ""} ${meta.notes ?? ""} ${meta.publicNotes ?? ""} ${cInfo && !cInfo.isAll ? cInfo.name : ""}`)
    };
  }).filter(n => {
    if (targetCid !== "all") {
      if (strictChronicle ? n.chronicleId !== targetCid : (n.chronicleId !== "all" && n.chronicleId !== targetCid)) {
        return false;
      }
    }
    if (q && !n.search.includes(q)) return false;
    if (locQ && !normName(n.location).includes(locQ)) return false;
    if (status && n.status !== status) return false;
    return true;
  }).sort((a, b) => compareRu(a.name, b.name));
}

/* -------------------------------------------------------------------------- */
/*  Окно «Штаб кампании» (ApplicationV2)                                      */
/* -------------------------------------------------------------------------- */

export class CampaignHubApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-campaign-hub",
    classes: ["vedmak", "vd-tool-win", "vd-hub-app"],
    window: { title: "Штаб кампании", icon: "fa-solid fa-chess-rook", resizable: true },
    position: { width: 960, height: 700 },
    actions: {
      setTab: CampaignHubApp.#onSetTab,
      setChronicle: CampaignHubApp.#onSetChronicle,
      openAtmoDirector: CampaignHubApp.#onOpenAtmoDirector,
      toggleStrictNpcChronicle: CampaignHubApp.#onToggleStrictNpcChronicle,
      saveSessionMeta: CampaignHubApp.#onSaveSessionMeta,
      nextSession: CampaignHubApp.#onNextSession,
      endSessionWizard: CampaignHubApp.#onEndSessionWizard,
      addSceneBeat: CampaignHubApp.#onAddSceneBeat,
      configSceneBeat: CampaignHubApp.#onConfigSceneBeat,
      toggleSceneBeat: CampaignHubApp.#onToggleSceneBeat,
      goSceneBeat: CampaignHubApp.#onGoSceneBeat,
      deleteSceneBeat: CampaignHubApp.#onDeleteSceneBeat,
      addSecret: CampaignHubApp.#onAddSecret,
      toggleSecret: CampaignHubApp.#onToggleSecret,
      sendSecretChat: CampaignHubApp.#onSendSecretChat,
      sendSecretMystery: CampaignHubApp.#onSendSecretMystery,
      deleteSecret: CampaignHubApp.#onDeleteSecret,
      toggleRecording: CampaignHubApp.#onToggleRecording,
      addLogEntry: CampaignHubApp.#onAddLogEntry,
      deleteLogEntry: CampaignHubApp.#onDeleteLogEntry,
      clearLog: CampaignHubApp.#onClearLog,
      copyDiscordPublic: CampaignHubApp.#onCopyDiscordPublic,
      copyDiscordFull: CampaignHubApp.#onCopyDiscordFull,
      saveLogJournal: CampaignHubApp.#onSaveLogJournal,
      openNpc: CampaignHubApp.#onOpenNpc,
      editNpcMeta: CampaignHubApp.#onEditNpcMeta,
      toggleNpcPublic: CampaignHubApp.#onToggleNpcPublic,
      spotlightNpc: CampaignHubApp.#onSpotlightNpc,
      openPartyJournal: CampaignHubApp.#onOpenPartyJournal,
      forgeNpc: () => game.vedmak?.npcForge?.open?.(),
      addFront: CampaignHubApp.#onAddFront,
      addPortent: CampaignHubApp.#onAddPortent,
      togglePortent: CampaignHubApp.#onTogglePortent,
      deleteFront: CampaignHubApp.#onDeleteFront
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/campaign-hub.hbs", scrollable: [".vd-hub-scroll"] }
  };

  activeTab = "session";
  selectedChronicleId = "";
  strictNpcChronicle = false;
  npcQuery = "";
  npcLocFilter = "";
  npcStatusFilter = "";
  #npcSearch = new Map();
  #lastRenderedChronicle = "";

  #currentChronicleId(hub = readCampaignHub()) {
    const cid = normalizeHubChronicleId(this.selectedChronicleId || hub.activeChronicleId || "all");
    this.selectedChronicleId = cid;
    return cid;
  }

  #captureSessionInputs(slice) {
    const root = this.element;
    if (!root || !slice?.session || this.activeTab !== "session") return;
    const numEl = root.querySelector('input[name="sesNum"]');
    const titEl = root.querySelector('input[name="sesTitle"]');
    const stEl = root.querySelector('textarea[name="sesStart"]');
    const rwEl = root.querySelector('textarea[name="sesRewards"]');
    if (numEl) slice.session.number = Math.max(1, Math.floor(Number(numEl.value) || 1));
    if (titEl) slice.session.title = String(titEl.value ?? "").trim();
    if (stEl) slice.session.strongStart = String(stEl.value ?? "");
    if (rwEl) slice.session.rewards = String(rwEl.value ?? "");
  }

  static open(opts = {}) {
    if (!game.user?.isGM) return refuse("Штаб кампании доступен только ведущему.");
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (existing) {
      if (opts.tab) existing.activeTab = opts.tab;
      if (opts.chronicleId) existing.selectedChronicleId = normalizeHubChronicleId(opts.chronicleId);
      Promise.resolve(existing.render({ force: true })).then(() => { if (existing.rendered) existing.bringToFront?.(); });
      return existing;
    }
    const app = new this();
    if (opts.tab) app.activeTab = opts.tab;
    if (opts.chronicleId) app.selectedChronicleId = normalizeHubChronicleId(opts.chronicleId);
    app.render({ force: true });
    return app;
  }

  async _prepareContext() {
    const hub = readCampaignHub();
    const cid = this.#currentChronicleId(hub);
    const slice = hubSlice(hub, cid);
    const chronicles = listChronicles().map(c => {
      const cSlice = hubSlice(hub, c.id);
      return {
        ...c,
        selected: c.id === cid,
        hasRecording: Boolean(cSlice?.log?.recording),
        sessionNum: Number(cSlice?.session?.number) || 1
      };
    });
    const activeChronicle = chronicles.find(c => c.id === cid) ?? chronicles[0];
    const scenesList = (game.scenes?.contents ?? []).map(s => ({ id: s.id, name: s.name })).sort((a, b) => compareRu(a.name, b.name));
    const clocks = readClocksStore().clocks;
    const npcs = listNpcDirectory({
      location: this.npcLocFilter,
      status: this.npcStatusFilter,
      chronicleId: cid,
      strictChronicle: this.strictNpcChronicle
    });
    this.#npcSearch = new Map(npcs.map(n => [n.uuid, n.search]));
    const locations = [...new Set(listNpcDirectory({ chronicleId: cid, strictChronicle: this.strictNpcChronicle }).map(n => n.location).filter(Boolean))].sort(compareRu);
    return {
      tab: this.activeTab,
      isSession: this.activeTab === "session",
      isLog: this.activeTab === "log",
      isNpcs: this.activeTab === "npcs",
      isFronts: this.activeTab === "fronts",
      chronicles,
      activeChronicle,
      isFilteredChronicle: cid !== "all",
      strictNpcChronicle: this.strictNpcChronicle,
      session: {
        ...slice.session,
        scenes: slice.session.scenes.map(b => {
          const scName = b.sceneId ? (game.scenes?.get(b.sceneId)?.name ?? "") : "";
          const plName = b.playlistId ? (game.playlists?.get(b.playlistId)?.name ?? "") : "";
          const clk = b.clockId ? clocks.find(c => c.id === b.clockId) : null;
          const badges = [];
          if (scName) badges.push({ icon: "fa-map", text: `${scName}${b.transferParty ? " (отряд)" : ""}` });
          if (plName) badges.push({ icon: "fa-music", text: plName });
          if (b.soundKey) badges.push({ icon: "fa-volume-high", text: b.soundKey });
          if (b.weatherKey && WEATHER?.[b.weatherKey]) badges.push({ icon: "fa-cloud-sun", text: WEATHER[b.weatherKey].label });
          if (b.darkness !== undefined && b.darkness !== "") badges.push({ icon: "fa-moon", text: `Свет ${Math.round((1 - Number(b.darkness)) * 100)}%` });
          if (b.waveName) badges.push({ icon: "fa-skull", text: `Волна: ${b.waveName}` });
          if (b.encounterPreset) badges.push({ icon: "fa-swords", text: `Бой: ${b.encounterPreset}` });
          if (b.handoutImg) badges.push({ icon: "fa-image", text: "Арт" });
          if (clk) badges.push({ icon: "fa-clock", text: clk.name });
          return {
            ...b,
            sceneName: scName,
            badges,
            canLaunch: Boolean(b.sceneId || b.playlistId || b.soundKey || b.weatherKey || (b.darkness !== undefined && b.darkness !== "") || b.waveName || b.encounterPreset || b.handoutImg || b.clockId)
          };
        })
      },
      scenesList,
      log: {
        ...slice.log,
        entries: [...slice.log.entries].reverse()
      },
      npcs,
      npcQuery: this.npcQuery,
      npcLocFilter: this.npcLocFilter,
      npcStatusFilter: this.npcStatusFilter,
      locations,
      statuses: Object.entries(NPC_STATUSES).map(([key, v]) => ({ key, label: v.label, selected: key === this.npcStatusFilter })),
      fronts: slice.fronts.map(f => {
        const clk = f.linkedClockId ? clocks.find(c => c.id === f.linkedClockId) : null;
        return { ...f, clockLabel: clk ? `${clk.name} (${clk.filled}/${clk.segments})` : "" };
      }),
      clocks
    };
  }

  #filterNpcRows(root = this.element) {
    if (!root) return;
    const q = normName(this.npcQuery);
    const grid = root.querySelector(".vd-hub-npc-grid");
    if (!grid) return;
    const rows = grid.querySelectorAll(".vd-hub-npc");
    let visible = 0;
    for (const row of rows) {
      const uuid = row.querySelector("[data-uuid]")?.dataset.uuid ?? "";
      const hay = (uuid && this.#npcSearch.get(uuid)) ?? normName(row.textContent);
      const hide = Boolean(q && !hay.includes(q));
      row.hidden = hide;
      row.style.display = hide ? "none" : "";
      if (!hide) visible++;
    }
    let emptyEl = grid.querySelector(".vd-hub-npc-filter-empty");
    if (rows.length > 0 && visible === 0) {
      if (!emptyEl) {
        emptyEl = document.createElement("div");
        emptyEl.className = "muted vd-hub-npc-filter-empty";
        emptyEl.textContent = "По запросу ничего не найдено.";
        grid.append(emptyEl);
      }
      emptyEl.hidden = false;
      emptyEl.style.display = "";
    } else if (emptyEl) {
      emptyEl.hidden = true;
      emptyEl.style.display = "none";
    }
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    if (!root) return;
    // Принудительно синхронизируем поля формы сессии при переключении Хроники (dirty value DOM не должен протекать)
    const curCid = context?.activeChronicle?.id ?? this.#currentChronicleId();
    const switchedChronicle = this.#lastRenderedChronicle !== curCid;
    this.#lastRenderedChronicle = curCid;
    if (this.activeTab === "session" && context?.session) {
      const sesMap = [
        ['input[name="sesNum"]', String(context.session.number ?? 1)],
        ['input[name="sesTitle"]', String(context.session.title ?? "")],
        ['textarea[name="sesStart"]', String(context.session.strongStart ?? "")],
        ['textarea[name="sesRewards"]', String(context.session.rewards ?? "")]
      ];
      for (const [sel, val] of sesMap) {
        const el = root.querySelector(sel);
        if (el && (switchedChronicle || !el.matches(":focus")) && el.value !== val) el.value = val;
      }
      if (switchedChronicle) {
        for (const sel of ['input[name="beatTitle"]', 'input[name="beatWave"]', 'input[name="beatNotes"]', 'input[name="secText"]']) {
          const el = root.querySelector(sel);
          if (el) el.value = "";
        }
      }
    } else if (switchedChronicle) {
      const logIn = root.querySelector('input[name="logText"]');
      if (logIn) logIn.value = "";
    }
    const qEl = root.querySelector('input[name="npcQuery"]');
    if (qEl && !qEl.dataset.bound) {
      qEl.dataset.bound = "1";
      qEl.addEventListener("input", () => {
        this.npcQuery = qEl.value;
        this.#filterNpcRows(root);
      });
    }
    if (this.activeTab === "npcs") this.#filterNpcRows(root);
    const locEl = root.querySelector('select[name="npcLoc"]');
    if (locEl && !locEl.dataset.bound) {
      locEl.dataset.bound = "1";
      locEl.addEventListener("change", () => { this.npcLocFilter = locEl.value; this.render(); });
    }
    const stEl = root.querySelector('select[name="npcStatus"]');
    if (stEl && !stEl.dataset.bound) {
      stEl.dataset.bound = "1";
      stEl.addEventListener("change", () => { this.npcStatusFilter = stEl.value; this.render(); });
    }
  }

  static #onSetTab(_ev, target) {
    const t = target.dataset.tab;
    if (["session", "log", "npcs", "fronts"].includes(t)) {
      this.activeTab = t;
      this.render();
    }
  }

  static async #onSetChronicle(_ev, target) {
    const nextCid = normalizeHubChronicleId(target.dataset.chronicle || "all");
    const hub = readCampaignHub();
    const prevCid = this.#currentChronicleId(hub);
    this.#captureSessionInputs(hubSlice(hub, prevCid));
    this.selectedChronicleId = nextCid;
    hub.activeChronicleId = nextCid;
    await saveCampaignHub(hub);
    playSound("ui-click");
    this.render();
  }

  static async #onOpenAtmoDirector() {
    if (typeof game.vedmak?.atmosphere?.open === "function") return game.vedmak.atmosphere.open();
    const mod = await import("./atmosphere-director.mjs").catch(() => null);
    return mod?.AtmosphereDirectorApp?.open?.();
  }

  static #onToggleStrictNpcChronicle() {
    this.strictNpcChronicle = !this.strictNpcChronicle;
    this.render();
  }

  static #onEndSessionWizard() {
    return openEndSessionWizard({ chronicleId: this.#currentChronicleId() });
  }

  static async #onSaveSessionMeta() {
    const hub = readCampaignHub();
    const cid = this.#currentChronicleId(hub);
    this.#captureSessionInputs(hubSlice(hub, cid));
    await saveCampaignHub(hub);
    ui.notifications.info(`План сессии (${chronicleMeta(cid).name}) сохранён.`);
  }

  static async #onNextSession() {
    const hub = readCampaignHub();
    const cid = this.#currentChronicleId(hub);
    const slice = hubSlice(hub, cid);
    slice.session.number = (Number(slice.session.number) || 1) + 1;
    slice.session.title = `Сессия #${slice.session.number}`;
    slice.session.scenes = slice.session.scenes.filter(s => !s.done);
    slice.session.secrets = slice.session.secrets.filter(s => !s.done);
    await saveCampaignHub(hub);
    ui.notifications.info(`Подготовлен план для сессии #${slice.session.number} (${chronicleMeta(cid).name}).`);
    this.render();
  }

  static async #onAddSceneBeat() {
    const root = this.element;
    const title = String(root.querySelector('input[name="beatTitle"]')?.value ?? "").trim();
    if (!title) return ui.notifications.warn("Введите название эпизода/сцены.");
    const sceneId = String(root.querySelector('select[name="beatScene"]')?.value ?? "");
    const waveName = String(root.querySelector('input[name="beatWave"]')?.value ?? "").trim();
    const notes = String(root.querySelector('input[name="beatNotes"]')?.value ?? "").trim();
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    slice.session.scenes.push({ id: foundry.utils.randomID(), title, sceneId, waveName, notes, done: false });
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onToggleSceneBeat(_ev, target) {
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    const b = slice.session.scenes.find(x => x.id === target.dataset.id);
    if (!b) return;
    b.done = !b.done;
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onConfigSceneBeat(_ev, target) {
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    const b = slice.session.scenes.find(x => x.id === target.dataset.id);
    if (!b) return;
    const scenes = (game.scenes?.contents ?? []).sort((a, c) => compareRu(a.name, c.name));
    const playlists = (game.playlists?.contents ?? []).sort((a, c) => compareRu(a.name, c.name));
    const clocks = readClocksStore().clocks;
    const encPresets = (() => {
      try {
        const raw = game.settings.get(SYSTEM_ID, "encounterPresets");
        return Array.isArray(raw?.list) ? raw.list : (Array.isArray(raw) ? raw : []);
      } catch { return []; }
    })();
    const darkOpts = [
      { v: "", lbl: "— не менять —" },
      { v: "0", lbl: "Ясный день (0% тьмы)" },
      { v: "0.45", lbl: "Сумерки (45% тьмы)" },
      { v: "0.85", lbl: "Ночь (85% тьмы)" },
      { v: "1", lbl: "Полная тьма (100%)" }
    ];
    const soundKeys = Object.keys(SOUNDS ?? {}).sort();
    const curDark = b.darkness === undefined || b.darkness === null ? "" : String(b.darkness);

    const cfg = await DialogV2.prompt({
      window: { title: `Пакет эпизода: ${b.title}`, icon: "fa-solid fa-clapperboard" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 520 },
      content: `<div class="vedmak-roll-dialog vd-beat-cfg">
        <div class="form-group"><label>Название эпизода</label><input type="text" name="title" value="${esc(b.title)}"></div>
        <div class="vd-tloot-grid2">
          <div class="form-group"><label>Сцена Foundry</label>
            <select name="sceneId"><option value="">— не менять —</option>${scenes.map(s => `<option value="${esc(s.id)}"${s.id === b.sceneId ? " selected" : ""}>${esc(s.name)}</option>`).join("")}</select>
          </div>
          <div class="form-group"><label>Плейлист настроения</label>
            <select name="playlistId"><option value="">— не менять —</option>${playlists.map(p => `<option value="${esc(p.id)}"${p.id === b.playlistId ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
          </div>
        </div>
        <label class="plate" style="margin:2px 0 6px"><input type="checkbox" name="transferParty"${b.transferParty !== false ? " checked" : ""}><span class="plate-text">Активировать сцену и перенести токены отряда (через Нексус)</span></label>
        <div class="vd-tloot-grid2">
          <div class="form-group"><label>Погода календаря</label>
            <select name="weatherKey"><option value="">— не менять —</option>${Object.entries(WEATHER ?? {}).map(([k, w]) => `<option value="${esc(k)}"${k === b.weatherKey ? " selected" : ""}>${esc(w.label ?? k)}</option>`).join("")}</select>
          </div>
          <div class="form-group"><label>Освещение / тьма сцены</label>
            <select name="darkness">${darkOpts.map(d => `<option value="${d.v}"${d.v === curDark ? " selected" : ""}>${esc(d.lbl)}</option>`).join("")}</select>
          </div>
        </div>
        <div class="vd-tloot-grid2">
          <div class="form-group"><label>Звуковая отбивка всем</label>
            <select name="soundKey"><option value="">— без звука —</option>${soundKeys.map(k => `<option value="${esc(k)}"${k === b.soundKey ? " selected" : ""}>${esc(k)}</option>`).join("")}</select>
          </div>
          <div class="form-group"><label>Тикнуть Часы (+1)</label>
            <select name="clockId"><option value="">— нет —</option>${clocks.map(c => `<option value="${esc(c.id)}"${c.id === b.clockId ? " selected" : ""}>${esc(c.name)} (${c.filled}/${c.segments})</option>`).join("")}</select>
          </div>
        </div>
        <div class="vd-tloot-grid2">
          <div class="form-group"><label>Волна Мастерской сцен (имя)</label><input type="text" name="waveName" value="${esc(b.waveName ?? "")}" placeholder="Напр. Засада 1"></div>
          <div class="form-group"><label>Пресет столкновения (скрыто)</label>
            <select name="encounterPreset"><option value="">— нет —</option>${encPresets.map(p => `<option value="${esc(p.name)}"${p.name === b.encounterPreset ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
          </div>
        </div>
        <div class="vd-tloot-grid2">
          <div class="form-group"><label>Арт / Spotlight (путь к картинке)</label><input type="text" name="handoutImg" value="${esc(b.handoutImg ?? "")}" placeholder="icons/… или путь к арту"></div>
          <div class="form-group"><label>Подпись арта</label><input type="text" name="handoutTitle" value="${esc(b.handoutTitle ?? "")}" placeholder="Таверна «Золотой осётр»"></div>
        </div>
        <div class="form-group"><label>Заметка ведущего</label><input type="text" name="notes" value="${esc(b.notes ?? "")}"></div>
      </div>`,
      ok: {
        label: "Сохранить пакет",
        callback: (_e, btn) => {
          const f = btn.form.elements;
          return {
            title: String(f.title?.value ?? "").trim() || b.title,
            sceneId: String(f.sceneId?.value ?? ""),
            transferParty: !!f.transferParty?.checked,
            playlistId: String(f.playlistId?.value ?? ""),
            weatherKey: String(f.weatherKey?.value ?? ""),
            darkness: String(f.darkness?.value ?? ""),
            soundKey: String(f.soundKey?.value ?? ""),
            clockId: String(f.clockId?.value ?? ""),
            waveName: String(f.waveName?.value ?? "").trim(),
            encounterPreset: String(f.encounterPreset?.value ?? ""),
            handoutImg: String(f.handoutImg?.value ?? "").trim(),
            handoutTitle: String(f.handoutTitle?.value ?? "").trim(),
            notes: String(f.notes?.value ?? "").trim()
          };
        }
      },
      rejectClose: false
    });
    if (!cfg) return;
    Object.assign(b, cfg);
    await saveCampaignHub(hub);
    ui.notifications.info(`Пакет эпизода «${b.title}» сохранён.`);
    this.render();
  }

  static async #onGoSceneBeat(_ev, target) {
    await launchSessionBeatById(target.dataset.id, { chronicleId: this.#currentChronicleId() });
    this.render();
  }

  static async #onDeleteSceneBeat(_ev, target) {
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    slice.session.scenes = slice.session.scenes.filter(x => x.id !== target.dataset.id);
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onAddSecret() {
    const text = String(this.element?.querySelector('input[name="secText"]')?.value ?? "").trim();
    if (!text) return;
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    slice.session.secrets.push({ id: foundry.utils.randomID(), text, done: false });
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onToggleSecret(_ev, target) {
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    const s = slice.session.secrets.find(x => x.id === target.dataset.id);
    if (!s) return;
    s.done = !s.done;
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onSendSecretChat(_ev, target) {
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    const s = slice.session.secrets.find(x => x.id === target.dataset.id);
    if (!s) return;
    s.done = true;
    await saveCampaignHub(hub);
    await postCard(null, "Узнано в ходе сессии", `<p>${esc(s.text)}</p>`, {
      icon: "fa-solid fa-key",
      speaker: { alias: "Открытая тайна" }
    });
    this.render();
  }

  static async #onSendSecretMystery(_ev, target) {
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    const s = slice.session.secrets.find(x => x.id === target.dataset.id);
    if (!s) return;
    const inv = await import("../investigation/investigation.mjs").catch(() => null);
    const list = inv?.mysteries?.() ?? [];
    const active = list.find(m => !m.solved);
    if (!active) return ui.notifications.warn("Нет активного расследования. Сначала создайте дело в «Расследованиях».");
    active.clues.push(inv.newClue({
      name: s.text.slice(0, 60),
      description: s.text,
      reveal: s.text,
      type: "witness",
      dc: 14,
      revealed: true
    }));
    await inv.saveMysteries(list);
    s.done = true;
    await saveCampaignHub(hub);
    ui.notifications.info(`Зацепка добавлена уликой в дело «${active.goal}».`);
    this.render();
  }

  static async #onDeleteSecret(_ev, target) {
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    slice.session.secrets = slice.session.secrets.filter(x => x.id !== target.dataset.id);
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onToggleRecording() {
    const hub = readCampaignHub();
    const cid = this.#currentChronicleId(hub);
    const slice = hubSlice(hub, cid);
    slice.log.recording = !slice.log.recording;
    if (slice.log.recording) slice.log.startedAt = Date.now();
    await saveCampaignHub(hub);
    playSound("ui-click");
    ui.notifications.info(slice.log.recording
      ? `Запись авто-летописи («${chronicleMeta(cid).name}») включена.`
      : `Запись авто-летописи («${chronicleMeta(cid).name}») остановлена.`);
    this.render();
  }

  static async #onAddLogEntry() {
    const root = this.element;
    const text = String(root.querySelector('input[name="logText"]')?.value ?? "").trim();
    const isPublic = Boolean(root.querySelector('input[name="logPublic"]')?.checked);
    if (!text) return;
    await appendSessionLog(text, { category: "manual", isPublic, force: true, chronicleId: this.#currentChronicleId() });
    this.render();
  }

  static async #onDeleteLogEntry(_ev, target) {
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    slice.log.entries = slice.log.entries.filter(e => e.id !== target.dataset.id);
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onClearLog() {
    const ok = await DialogV2.confirm({ classes: ["vedmak", "vedmak-dialog"], window: { title: "Очистить летопись" }, content: "<p>Удалить все записи текущей сессии этой Хроники?</p>", rejectClose: false });
    if (!ok) return;
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    slice.log.entries = [];
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onCopyDiscordPublic() {
    const md = buildDiscordRecap({ includeSecrets: false, chronicleId: this.#currentChronicleId() });
    await navigator.clipboard?.writeText?.(md).catch(() => {});
    ui.notifications.info("Публичная Discord-сводка скопирована в буфер обмена.");
  }

  static async #onCopyDiscordFull() {
    const md = buildDiscordRecap({ includeSecrets: true, chronicleId: this.#currentChronicleId() });
    await navigator.clipboard?.writeText?.(md).catch(() => {});
    ui.notifications.info("Полная сводка ведущего скопирована в буфер обмена.");
  }

  static async #onSaveLogJournal() {
    const hub = readCampaignHub();
    const cid = this.#currentChronicleId(hub);
    const slice = hubSlice(hub, cid);
    const meta = chronicleMeta(cid);
    const md = buildDiscordRecap({ includeSecrets: true, chronicleId: cid });
    const html = md.split("\n").map(l => {
      if (l.startsWith("# ")) return `<h1>${esc(l.slice(2))}</h1>`;
      if (l.startsWith("## ")) return `<h2>${esc(l.slice(3))}</h2>`;
      if (l.startsWith("- ")) return `<p>• ${esc(l.slice(2))}</p>`;
      return l ? `<p>${esc(l)}</p>` : "";
    }).join("");
    const folder = game.folders.find(f => f.type === "JournalEntry" && f.name === "Летопись кампании")
      ?? await Folder.create({ name: "Летопись кампании", type: "JournalEntry", color: "#4d3c23" });
    const prefix = meta.isAll ? "" : `[${meta.name}] `;
    const j = await JournalEntry.create({
      name: `${prefix}Сессия #${slice.session.number}: ${slice.session.title || "Летопись"}`,
      folder: folder.id,
      pages: [{ name: "Хроника", type: "text", text: { content: html, format: 1 } }]
    });
    ui.notifications.info(`Летопись сохранена в Журнал «${j.name}».`);
    j.sheet?.render(true);
  }

  static async #onOpenNpc(_ev, target) {
    (await fromUuid(target.dataset.uuid))?.sheet?.render(true);
  }

  static async #onSpotlightNpc(_ev, target) {
    const a = await fromUuid(target.dataset.uuid);
    if (!a) return;
    const alias = String(a.getFlag(SYSTEM_ID, "hiddenName") || "").trim();
    await game.vedmak?.handouts?.spotlight?.({ img: a.img, title: alias || a.name, subtitle: "" });
  }

  static async #onOpenPartyJournal() {
    const cid = this.#currentChronicleId();
    const opts = cid === "all" ? {} : { chronicleId: cid };
    if (typeof game.vedmak?.partyJournal?.open === "function") {
      return game.vedmak.partyJournal.open(opts);
    }
    const mod = await import("./party-journal.mjs").catch(() => null);
    return mod?.openPartyJournal?.(opts);
  }

  static async #onToggleNpcPublic(_ev, target) {
    if (!game.user?.isGM) return;
    const actor = await fromUuid(target.dataset.uuid);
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
      ? `«${actor.name}» открыт отряду в «Журнале ведьмака».`
      : `«${actor.name}» скрыт из «Журнала ведьмака».`);
    this.render();
    foundry.applications.instances.get("vedmak-party-journal")?.render();
  }

  static async #onEditNpcMeta(_ev, target) {
    const actor = await fromUuid(target.dataset.uuid);
    if (!actor) return;
    const cur = actor.getFlag(SYSTEM_ID, "npcMeta") ?? {};
    const curCid = String(cur.chronicleId || "all");
    const chOpts = listChronicles().map(c => `<option value="${esc(c.id)}"${c.id === curCid ? " selected" : ""}>${c.isAll ? "Общее (для всех хроник)" : esc(c.name)}</option>`).join("");
    const stOpts = Object.entries(NPC_STATUSES).map(([k, v]) => `<option value="${k}"${k === (cur.status || "alive") ? " selected" : ""}>${esc(v.label)}</option>`).join("");
    const attOpts = Object.entries(NPC_ATTITUDES).map(([k, v]) => `<option value="${k}"${k === String(cur.attitude ?? "0") ? " selected" : ""}>${esc(v)}</option>`).join("");
    const res = await DialogV2.prompt({
      window: { title: `Досье НИП: ${actor.name}`, icon: "fa-solid fa-address-card" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 500 },
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group"><label>Роль / род занятий</label><input type="text" name="role" value="${esc(cur.role ?? "")}" placeholder="Кузнец, солтыс, торговец редкостями…"></div>
        <div class="form-group"><label>Где находится (город / место)</label><input type="text" name="location" value="${esc(cur.location ?? "")}" placeholder="Новиград · корчма «Зимородок»"></div>
        <div class="form-group"><label>Фракция / круг</label><input type="text" name="faction" value="${esc(cur.faction ?? "")}" placeholder="Краснолюды / Нильфгаард / Вольные купцы"></div>
        <div class="form-group"><label>Хроника / группа игроков</label><select name="chronicleId">${chOpts}</select></div>
        <div class="form-group"><label>Голос и манера речи</label><input type="text" name="voice" value="${esc(cur.voice ?? "")}" placeholder="Хриплый, щурится, теребит перстень"></div>
        <div class="form-group"><label>Отношение к отряду</label><select name="attitude">${attOpts}</select></div>
        <div class="form-group"><label>Статус</label><select name="status">${stOpts}</select></div>
        <div class="form-group"><label>Долги, услуги и обещания (только ГМ)</label><input type="text" name="debts" value="${esc(cur.debts ?? "")}" placeholder="Должен отряду 100 крон за спасение"></div>
        <div class="form-group"><label>Заметки ГМ (скрыто от игроков)</label><textarea name="notes" rows="2">${esc(cur.notes ?? "")}</textarea></div>
        <label class="vd-chk" style="margin:6px 0 4px"><input type="checkbox" name="publicToParty"${cur.publicToParty ? " checked" : ""}><span>Открыть отряду в «Журнале ведьмака»</span></label>
        <div class="form-group"><label>Публичная справка (видно игрокам)</label><textarea name="publicNotes" rows="2" placeholder="Что известно отряду об этом персонаже (без спойлеров ГМ)…">${esc(cur.publicNotes ?? "")}</textarea></div>
      </div>`,
      ok: {
        label: "Сохранить",
        callback: (_e, btn) => {
          const f = btn.form.elements;
          const nextCid = String(f.chronicleId?.value ?? "all");
          return {
            ...cur,
            role: String(f.role?.value ?? "").trim(),
            location: String(f.location?.value ?? "").trim(),
            faction: String(f.faction?.value ?? "").trim(),
            chronicleId: nextCid === "all" ? "" : nextCid,
            voice: String(f.voice?.value ?? "").trim(),
            attitude: String(f.attitude?.value ?? "0"),
            status: String(f.status?.value ?? "alive"),
            debts: String(f.debts?.value ?? "").trim(),
            notes: String(f.notes?.value ?? "").trim(),
            publicToParty: Boolean(f.publicToParty?.checked),
            publicNotes: String(f.publicNotes?.value ?? "").trim()
          };
        }
      },
      rejectClose: false
    });
    if (!res) return;
    await actor.setFlag(SYSTEM_ID, "npcMeta", res);
    this.render();
    foundry.applications.instances.get("vedmak-party-journal")?.render();
  }

  static async #onAddFront() {
    const root = this.element;
    const title = String(root.querySelector('input[name="frTitle"]')?.value ?? "").trim();
    if (!title) return ui.notifications.warn("Введите название сюжетной арки / фронта.");
    const villain = String(root.querySelector('input[name="frVillain"]')?.value ?? "").trim();
    const goal = String(root.querySelector('input[name="frGoal"]')?.value ?? "").trim();
    const linkedClockId = String(root.querySelector('select[name="frClock"]')?.value ?? "");
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    slice.fronts.push({
      id: foundry.utils.randomID(),
      title, villain, goal, linkedClockId,
      status: "active",
      portents: []
    });
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onAddPortent(_ev, target) {
    const fId = target.dataset.id;
    const text = await DialogV2.prompt({
      window: { title: "Новое предзнаменование / шаг фронта", icon: "fa-solid fa-crow" },
      classes: ["vedmak", "vedmak-dialog"],
      content: `<div class="form-group"><label>Что случится, если герои не вмешаются?</label><input type="text" name="text" autofocus placeholder="На тракте пропал караван с рудой…"></div>`,
      ok: { label: "Добавить", callback: (_e, b) => String(b.form.elements.text?.value ?? "").trim() },
      rejectClose: false
    });
    if (!text) return;
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    const fr = slice.fronts.find(x => x.id === fId);
    if (!fr) return;
    fr.portents.push({ id: foundry.utils.randomID(), text, done: false });
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onTogglePortent(_ev, target) {
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    const fr = slice.fronts.find(x => x.id === target.dataset.frontId);
    const p = fr?.portents?.find(x => x.id === target.dataset.portentId);
    if (!p) return;
    p.done = !p.done;
    await saveCampaignHub(hub);
    if (p.done && fr.linkedClockId) {
      await tickClock(fr.linkedClockId, 1);
    }
    this.render();
  }

  static async #onDeleteFront(_ev, target) {
    const hub = readCampaignHub();
    const slice = hubSlice(hub, this.#currentChronicleId(hub));
    slice.fronts = slice.fronts.filter(x => x.id !== target.dataset.id);
    await saveCampaignHub(hub);
    this.render();
  }
}

/* -------------------------------------------------------------------------- */
/*  Режиссёрский «Пуск эпизода» в 1 клик (Сцена + Музыка + Свет + Бой + Арт)  */
/* -------------------------------------------------------------------------- */

export async function launchSessionBeatById(beatId, { chronicleId = null } = {}) {
  if (!game.user?.isGM) return refuse("Запуск эпизода доступен только ведущему.");
  const hub = readCampaignHub();
  let targetCid = normalizeHubChronicleId(chronicleId ?? hub.activeChronicleId);
  let b = hubSlice(hub, targetCid).session.scenes.find(x => x.id === beatId);
  if (!b) {
    const candidates = [["all", hub], ...Object.entries(hub.byChronicle ?? {})];
    for (const [cid, sl] of candidates) {
      const hit = sl?.session?.scenes?.find(x => x.id === beatId);
      if (hit) {
        b = hit;
        targetCid = cid;
        break;
      }
    }
  }
  if (!b) return null;
  const doneSteps = [];

  // 1. Сцена (с переносом отряда через Нексус или просто просмотр)
  let targetScene = b.sceneId ? game.scenes?.get(b.sceneId) : canvas?.scene;
  if (b.sceneId && targetScene) {
    if (b.transferParty !== false && game.vedmak?.nexus?.transferPartyToScene) {
      await game.vedmak.nexus.transferPartyToScene(targetScene).catch(() => targetScene.activate());
    } else if (b.transferParty !== false) {
      await targetScene.activate();
    } else {
      await targetScene.view();
    }
    doneSteps.push(`сцена «${targetScene.name}»`);
  }

  // 2. Тьма сцены
  if (targetScene && b.darkness !== undefined && b.darkness !== "") {
    const dVal = Math.max(0, Math.min(1, Number(b.darkness)));
    if (Number.isFinite(dVal)) {
      await targetScene.update({ "environment.darknessLevel": dVal }).catch(() => {});
      doneSteps.push(`тьма ${Math.round(dVal * 100)}%`);
    }
  }

  // 3. Погода календаря
  if (b.weatherKey && WEATHER?.[b.weatherKey]) {
    await setWeather(b.weatherKey).catch(() => {});
    doneSteps.push(`погода «${WEATHER[b.weatherKey].label}»`);
  }

  // 4. Плейлист и звуковая отбивка
  if (b.playlistId) {
    const pl = await playMoodPlaylist(b.playlistId).catch(() => null);
    if (pl) doneSteps.push(`музыка «${pl.name}»`);
  }
  if (b.soundKey && SOUNDS[b.soundKey]) {
    broadcastGmSound(b.soundKey);
    doneSteps.push(`звук «${b.soundKey}»`);
  }

  // 5. Волна Мастерской сцен
  if (b.waveName && (targetScene ?? canvas?.scene)) {
    const m = await import("./scene-workshop-director.mjs").catch(() => null);
    if (m?.spawnSceneWaveByName) {
      const cnt = await m.spawnSceneWaveByName(targetScene ?? canvas.scene, b.waveName);
      if (cnt) doneSteps.push(`волна «${b.waveName}»`);
    }
  }

  // 6. Пресет столкновения (скрыто, чтобы ГМ сам открыл врагов)
  if (b.encounterPreset) {
    const encMod = await import("./encounter-builder.mjs").catch(() => null);
    const presets = encMod?.readEncounterPresets?.() ?? [];
    const preset = presets.find(p => p.name === b.encounterPreset);
    const entries = preset?.items ?? preset?.entries ?? [];
    if (entries.length && encMod?.spawnEncounter) {
      await encMod.spawnEncounter(entries, { hidden: true, startCombat: false }).catch(() => {});
      doneSteps.push(`враги «${preset.name}» (скрыто)`);
    }
  }

  // 7. Показ арта игрокам
  if (b.handoutImg) {
    await showArtSpotlight({ img: b.handoutImg, title: b.handoutTitle || b.title, subtitle: b.subtitle || b.publicSubtitle || "" }).catch(() => {});
    doneSteps.push("арт");
  }

  // 8. Тик часов прогресса
  if (b.clockId) {
    await tickClock(b.clockId, 1).catch(() => {});
    doneSteps.push("часы +1");
  }

  await appendSessionLog(`Запущен эпизод «${b.title}»${doneSteps.length ? ` (${doneSteps.join(", ")})` : ""}.`, { category: "scene", isPublic: true, chronicleId: targetCid });
  ui.notifications.info(`Эпизод «${b.title}» запущен${doneSteps.length ? `: ${doneSteps.join(" · ")}` : ""}.`);
  return { beat: b, steps: doneSteps };
}

/* -------------------------------------------------------------------------- */
/*  Мастер завершения сессии за 30 секунд («End-of-Session Wizard»)           */
/* -------------------------------------------------------------------------- */

export async function openEndSessionWizard({ chronicleId = null } = {}) {
  if (!game.user?.isGM) return refuse("Мастер завершения сессии доступен только ведущему.");
  const hub = readCampaignHub();
  const cid = normalizeHubChronicleId(chronicleId ?? hub.activeChronicleId);
  const meta = chronicleMeta(cid);
  const slice = hubSlice(hub, cid);
  const s = slice.session;
  const party = partyActors();
  const clocks = readClocksStore().clocks;
  const doneBeats = (s.scenes ?? []).filter(x => x.done).length;
  const leftBeats = (s.scenes ?? []).filter(x => !x.done).length;
  const doneSecrets = (s.secrets ?? []).filter(x => x.done).length;
  const leftSecrets = (s.secrets ?? []).filter(x => !x.done).length;
  const combatCnt = (slice.log?.entries ?? []).filter(e => e.category === "combat").length;
  const suggestedIp = Math.max(2, Math.min(8, 2 + Math.min(2, doneBeats) + Math.min(2, combatCnt) + (doneSecrets >= 2 ? 1 : 0)));
  const recapPreview = buildDiscordRecap({ includeSecrets: false, chronicleId: cid });

  const clocksHtml = clocks.length
    ? clocks.map(c => `<label class="vd-eos-chk"><input type="checkbox" name="tickClock" value="${esc(c.id)}"><span><b>${esc(c.name)}</b> (${c.filled}/${c.segments} → ${Math.min(c.segments, c.filled + 1)}/${c.segments})</span></label>`).join("")
    : `<div class="muted">Активных часов прогресса нет.</div>`;

  const groupUids = new Set(!meta.isAll ? (meta.userIds ?? []) : []);
  const matchedAny = groupUids.size && party.some(a => [...groupUids].some(uid => (a.ownership?.[uid] ?? 0) >= CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER));
  const heroesHtml = party.length
    ? party.map(a => {
      const checked = !matchedAny || [...groupUids].some(uid => (a.ownership?.[uid] ?? 0) >= CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER);
      return `<label class="vd-eos-chk"><input type="checkbox" name="ipHero" value="${esc(a.id)}"${checked ? " checked" : ""}><span>${esc(a.name)}</span></label>`;
    }).join("")
    : `<div class="muted">Герои отряда не найдены.</div>`;

  const res = await DialogV2.wait({
    window: { title: `Завершить сессию #${s.number}${meta.isAll ? "" : ` (${meta.name})`}: ${s.title || "Итоги"}`, icon: "fa-solid fa-flag-checkered" },
    classes: ["vedmak", "vedmak-dialog", "vd-eos-dlg"],
    position: { width: 580 },
    content: `<div class="vedmak-roll-dialog vd-eos-body">
      <div class="vd-eos-sec">
        <h4><i class="fa-solid fa-star"></i> 1. Очки Улучшения (ОУ) за сессию</h4>
        <div class="vd-tloot-grid2">
          <div class="form-group"><label>ОУ каждому (реком. ${suggestedIp})</label><input type="number" name="ip" value="${suggestedIp}" min="0" max="20" step="1"></div>
          <div class="form-group"><label>Повод в чат</label><input type="text" name="ipReason" value="Итоги сессии #${s.number}${s.title ? `: ${esc(s.title)}` : ""}"></div>
        </div>
        <div class="vd-eos-chips">${heroesHtml}</div>
      </div>

      <div class="vd-eos-sec">
        <h4><i class="fa-solid fa-clock"></i> 2. Продвинуть Часы / Фронты (+1)</h4>
        <div class="vd-eos-list">${clocksHtml}</div>
      </div>

      <div class="vd-eos-sec">
        <h4><i class="fa-brands fa-discord"></i> 3. Летопись и Discord-сводка</h4>
        <textarea name="recap" rows="4" readonly>${esc(recapPreview)}</textarea>
        <div class="vd-eos-row">
          <label class="vd-eos-chk"><input type="checkbox" name="copyDiscord" checked><span>Скопировать в буфер для Discord</span></label>
          <label class="vd-eos-chk"><input type="checkbox" name="saveJournal" checked><span>Сохранить в Журнал кампании</span></label>
        </div>
      </div>

      <div class="vd-eos-sec">
        <h4><i class="fa-solid fa-forward-step"></i> 4. Подготовка Сессии #${(Number(s.number) || 1) + 1}</h4>
        <label class="vd-eos-chk"><input type="checkbox" name="rollover" checked><span>Перейти к Сессии #${(Number(s.number) || 1) + 1}, перенести несыгранные сцены (${leftBeats}) и нераскрытые тайны (${leftSecrets}) и очистить ленту текущей сессии</span></label>
      </div>
    </div>`,
    buttons: [
      {
        action: "finish", label: "Завершить сессию", default: true,
        callback: (_e, btn) => {
          const form = btn.form;
          const f = form.elements;
          return {
            ip: Math.max(0, Math.floor(Number(f.ip?.value) || 0)),
            ipReason: String(f.ipReason?.value ?? "").trim(),
            heroIds: [...form.querySelectorAll('input[name="ipHero"]:checked')].map(el => el.value),
            clockIds: [...form.querySelectorAll('input[name="tickClock"]:checked')].map(el => el.value),
            copyDiscord: !!f.copyDiscord?.checked,
            saveJournal: !!f.saveJournal?.checked,
            rollover: !!f.rollover?.checked
          };
        }
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!res || res === "cancel") return null;

  const summary = [];
  // 1. Выдача ОУ
  if (res.ip > 0 && res.heroIds.length) {
    const targets = party.filter(a => res.heroIds.includes(a.id));
    if (targets.length && game.vedmak?.gmScreen?.grantPartyReward) {
      await game.vedmak.gmScreen.grantPartyReward(targets, { ip: res.ip, reason: res.ipReason });
      summary.push(`ОУ +${res.ip} (${targets.length} гер.)`);
    }
  }
  // 2. Тик выбранных часов
  for (const cid of res.clockIds) {
    await tickClock(cid, 1).catch(() => {});
  }
  if (res.clockIds.length) summary.push(`часы: ${res.clockIds.length}`);
  // 3. Discord-копия и Журнал
  const md = buildDiscordRecap({ includeSecrets: false, chronicleId: cid });
  if (res.copyDiscord) {
    await navigator.clipboard?.writeText?.(md).catch(() => {});
    summary.push("Discord MD в буфере");
  }
  if (res.saveJournal) {
    const fullMd = buildDiscordRecap({ includeSecrets: true, chronicleId: cid });
    const html = fullMd.split("\n").map(l => {
      if (l.startsWith("# ")) return `<h1>${esc(l.slice(2))}</h1>`;
      if (l.startsWith("## ")) return `<h2>${esc(l.slice(3))}</h2>`;
      if (l.startsWith("- ")) return `<p>• ${esc(l.slice(2))}</p>`;
      return l ? `<p>${esc(l)}</p>` : "";
    }).join("");
    const prefix = meta.isAll ? "" : `[${meta.name}] `;
    await JournalEntry.create({
      name: `${prefix}Сессия #${s.number}: ${s.title || "Летопись"}`,
      pages: [{ name: "Хроника сессии", type: "text", text: { content: html } }]
    }).catch(() => {});
    summary.push("сохранено в Журнал");
  }
  // 4. Перенос на следующую сессию
  if (res.rollover) {
    const fresh = readCampaignHub();
    const fSlice = hubSlice(fresh, cid);
    fSlice.session.number = (Number(fSlice.session.number) || 1) + 1;
    fSlice.session.title = `Сессия #${fSlice.session.number}`;
    fSlice.session.scenes = (fSlice.session.scenes ?? []).filter(x => !x.done);
    fSlice.session.secrets = (fSlice.session.secrets ?? []).filter(x => !x.done);
    fSlice.log.recording = false;
    fSlice.log.entries = [];
    await saveCampaignHub(fresh);
    summary.push(`готова Сессия #${fSlice.session.number}`);
  }
  foundry.applications.instances.get("vedmak-campaign-hub")?.render();
  ui.notifications.info(`Сессия завершена: ${summary.join(" · ") || "готово"}.`);
  return { summary };
}
