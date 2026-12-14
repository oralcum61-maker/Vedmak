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

function defaultHubData() {
  return {
    v: 1,
    session: {
      number: 1,
      title: "Новая глава",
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

export function readCampaignHub() {
  try {
    const raw = game.settings.get(SYSTEM_ID, HUB_SETTING);
    if (raw && typeof raw === "object") {
      const def = defaultHubData();
      return {
        v: 1,
        session: { ...def.session, ...(raw.session ?? {}), scenes: Array.isArray(raw.session?.scenes) ? foundry.utils.deepClone(raw.session.scenes) : [], secrets: Array.isArray(raw.session?.secrets) ? foundry.utils.deepClone(raw.session.secrets) : [] },
        log: { ...def.log, ...(raw.log ?? {}), entries: Array.isArray(raw.log?.entries) ? foundry.utils.deepClone(raw.log.entries) : [] },
        fronts: Array.isArray(raw.fronts) ? foundry.utils.deepClone(raw.fronts) : []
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
export async function appendSessionLog(text, { category = "note", isPublic = true, force = false } = {}) {
  if (!game.user?.isGM) return null;
  const hub = readCampaignHub();
  if (!hub.log.recording && !force) return null;
  const clean = String(text ?? "").trim();
  if (!clean) return null;
  const d = dateOf();
  const entry = {
    id: foundry.utils.randomID(),
    ts: Date.now(),
    gameDate: d?.label ?? `${d?.day ?? 1}.${d?.month ?? 1}.${d?.year ?? 1272}`,
    category,
    isPublic: Boolean(isPublic),
    text: clean.slice(0, 600)
  };
  hub.log.entries.push(entry);
  if (hub.log.entries.length > 250) hub.log.entries = hub.log.entries.slice(-250);
  await saveCampaignHub(hub);
  return entry;
}

/** Собрать готовую Markdown-сводку для Discord или Журнала кампании. */
export function buildDiscordRecap({ includeSecrets = false } = {}) {
  const hub = readCampaignHub();
  const s = hub.session;
  const entries = hub.log.entries.filter(e => includeSecrets || e.isPublic);
  const lines = [
    `# Сессия #${s.number}: ${s.title || "Хроника Континента"}`,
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
export function listNpcDirectory({ query = "", location = "", status = "" } = {}) {
  const q = normName(query);
  const locQ = normName(location);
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
      attitude: att,
      attitudeLabel: NPC_ATTITUDES[att] ?? "Нейтральный (0)",
      status: stKey,
      statusLabel: NPC_STATUSES[stKey].label,
      statusTone: NPC_STATUSES[stKey].tone,
      search: normName(`${a.name} ${meta.role ?? ""} ${meta.location ?? ""} ${meta.faction ?? ""} ${meta.voice ?? ""} ${meta.debts ?? ""} ${meta.notes ?? ""} ${meta.publicNotes ?? ""}`)
    };
  }).filter(n => {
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
      saveSessionMeta: CampaignHubApp.#onSaveSessionMeta,
      nextSession: CampaignHubApp.#onNextSession,
      endSessionWizard: () => openEndSessionWizard(),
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
  npcQuery = "";
  npcLocFilter = "";
  npcStatusFilter = "";
  #npcSearch = new Map();

  static open(opts = {}) {
    if (!game.user?.isGM) return refuse("Штаб кампании доступен только ведущему.");
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (existing) {
      if (opts.tab) existing.activeTab = opts.tab;
      Promise.resolve(existing.render({ force: true })).then(() => { if (existing.rendered) existing.bringToFront?.(); });
      return existing;
    }
    const app = new this();
    if (opts.tab) app.activeTab = opts.tab;
    app.render({ force: true });
    return app;
  }

  async _prepareContext() {
    const hub = readCampaignHub();
    const scenesList = (game.scenes?.contents ?? []).map(s => ({ id: s.id, name: s.name })).sort((a, b) => compareRu(a.name, b.name));
    const clocks = readClocksStore().clocks;
    const npcs = listNpcDirectory({ location: this.npcLocFilter, status: this.npcStatusFilter });
    this.#npcSearch = new Map(npcs.map(n => [n.uuid, n.search]));
    const locations = [...new Set(listNpcDirectory().map(n => n.location).filter(Boolean))].sort(compareRu);
    return {
      tab: this.activeTab,
      isSession: this.activeTab === "session",
      isLog: this.activeTab === "log",
      isNpcs: this.activeTab === "npcs",
      isFronts: this.activeTab === "fronts",
      session: {
        ...hub.session,
        scenes: hub.session.scenes.map(b => {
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
        ...hub.log,
        entries: [...hub.log.entries].reverse()
      },
      npcs,
      npcQuery: this.npcQuery,
      npcLocFilter: this.npcLocFilter,
      npcStatusFilter: this.npcStatusFilter,
      locations,
      statuses: Object.entries(NPC_STATUSES).map(([key, v]) => ({ key, label: v.label, selected: key === this.npcStatusFilter })),
      fronts: hub.fronts.map(f => {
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

  static async #onSaveSessionMeta() {
    const root = this.element;
    const hub = readCampaignHub();
    hub.session.number = Math.max(1, Math.floor(Number(root.querySelector('input[name="sesNum"]')?.value) || 1));
    hub.session.title = String(root.querySelector('input[name="sesTitle"]')?.value ?? "").trim();
    hub.session.strongStart = String(root.querySelector('textarea[name="sesStart"]')?.value ?? "");
    hub.session.rewards = String(root.querySelector('textarea[name="sesRewards"]')?.value ?? "");
    await saveCampaignHub(hub);
    ui.notifications.info("План сессии сохранён.");
  }

  static async #onNextSession() {
    const hub = readCampaignHub();
    hub.session.number = (Number(hub.session.number) || 1) + 1;
    hub.session.title = `Сессия #${hub.session.number}`;
    hub.session.scenes = hub.session.scenes.filter(s => !s.done);
    hub.session.secrets = hub.session.secrets.filter(s => !s.done);
    await saveCampaignHub(hub);
    ui.notifications.info(`Подготовлен план для сессии #${hub.session.number} (незавершённые сцены и секреты перенесены).`);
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
    hub.session.scenes.push({ id: foundry.utils.randomID(), title, sceneId, waveName, notes, done: false });
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onToggleSceneBeat(_ev, target) {
    const hub = readCampaignHub();
    const b = hub.session.scenes.find(x => x.id === target.dataset.id);
    if (!b) return;
    b.done = !b.done;
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onConfigSceneBeat(_ev, target) {
    const hub = readCampaignHub();
    const b = hub.session.scenes.find(x => x.id === target.dataset.id);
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
    await launchSessionBeatById(target.dataset.id);
    this.render();
  }

  static async #onDeleteSceneBeat(_ev, target) {
    const hub = readCampaignHub();
    hub.session.scenes = hub.session.scenes.filter(x => x.id !== target.dataset.id);
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onAddSecret() {
    const text = String(this.element?.querySelector('input[name="secText"]')?.value ?? "").trim();
    if (!text) return;
    const hub = readCampaignHub();
    hub.session.secrets.push({ id: foundry.utils.randomID(), text, done: false });
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onToggleSecret(_ev, target) {
    const hub = readCampaignHub();
    const s = hub.session.secrets.find(x => x.id === target.dataset.id);
    if (!s) return;
    s.done = !s.done;
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onSendSecretChat(_ev, target) {
    const hub = readCampaignHub();
    const s = hub.session.secrets.find(x => x.id === target.dataset.id);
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
    const s = hub.session.secrets.find(x => x.id === target.dataset.id);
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
    hub.session.secrets = hub.session.secrets.filter(x => x.id !== target.dataset.id);
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onToggleRecording() {
    const hub = readCampaignHub();
    hub.log.recording = !hub.log.recording;
    if (hub.log.recording) hub.log.startedAt = Date.now();
    await saveCampaignHub(hub);
    playSound("ui-click");
    ui.notifications.info(hub.log.recording ? "Запись авто-летописи сессии включена." : "Запись авто-летописи остановлена.");
    this.render();
  }

  static async #onAddLogEntry() {
    const root = this.element;
    const text = String(root.querySelector('input[name="logText"]')?.value ?? "").trim();
    const isPublic = Boolean(root.querySelector('input[name="logPublic"]')?.checked);
    if (!text) return;
    await appendSessionLog(text, { category: "manual", isPublic, force: true });
    this.render();
  }

  static async #onDeleteLogEntry(_ev, target) {
    const hub = readCampaignHub();
    hub.log.entries = hub.log.entries.filter(e => e.id !== target.dataset.id);
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onClearLog() {
    const ok = await DialogV2.confirm({ window: { title: "Очистить летопись" }, content: "<p>Удалить все записи текущей сессии?</p>", rejectClose: false });
    if (!ok) return;
    const hub = readCampaignHub();
    hub.log.entries = [];
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onCopyDiscordPublic() {
    const md = buildDiscordRecap({ includeSecrets: false });
    await navigator.clipboard?.writeText?.(md).catch(() => {});
    ui.notifications.info("Публичная Discord-сводка скопирована в буфер обмена.");
  }

  static async #onCopyDiscordFull() {
    const md = buildDiscordRecap({ includeSecrets: true });
    await navigator.clipboard?.writeText?.(md).catch(() => {});
    ui.notifications.info("Полная сводка ведущего скопирована в буфер обмена.");
  }

  static async #onSaveLogJournal() {
    const hub = readCampaignHub();
    const md = buildDiscordRecap({ includeSecrets: true });
    const html = md.split("\n").map(l => {
      if (l.startsWith("# ")) return `<h1>${esc(l.slice(2))}</h1>`;
      if (l.startsWith("## ")) return `<h2>${esc(l.slice(3))}</h2>`;
      if (l.startsWith("- ")) return `<p>• ${esc(l.slice(2))}</p>`;
      return l ? `<p>${esc(l)}</p>` : "";
    }).join("");
    const folder = game.folders.find(f => f.type === "JournalEntry" && f.name === "Летопись кампании")
      ?? await Folder.create({ name: "Летопись кампании", type: "JournalEntry", color: "#4d3c23" });
    const j = await JournalEntry.create({
      name: `Сессия #${hub.session.number}: ${hub.session.title || "Летопись"}`,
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
    if (typeof game.vedmak?.partyJournal?.open === "function") {
      return game.vedmak.partyJournal.open();
    }
    const mod = await import("./party-journal.mjs").catch(() => null);
    return mod?.openPartyJournal?.();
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
          return {
            ...cur,
            role: String(f.role?.value ?? "").trim(),
            location: String(f.location?.value ?? "").trim(),
            faction: String(f.faction?.value ?? "").trim(),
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
    hub.fronts.push({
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
    const fr = hub.fronts.find(x => x.id === fId);
    if (!fr) return;
    fr.portents.push({ id: foundry.utils.randomID(), text, done: false });
    await saveCampaignHub(hub);
    this.render();
  }

  static async #onTogglePortent(_ev, target) {
    const hub = readCampaignHub();
    const fr = hub.fronts.find(x => x.id === target.dataset.frontId);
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
    hub.fronts = hub.fronts.filter(x => x.id !== target.dataset.id);
    await saveCampaignHub(hub);
    this.render();
  }
}

/* -------------------------------------------------------------------------- */
/*  Режиссёрский «Пуск эпизода» в 1 клик (Сцена + Музыка + Свет + Бой + Арт)  */
/* -------------------------------------------------------------------------- */

export async function launchSessionBeatById(beatId) {
  if (!game.user?.isGM) return refuse("Запуск эпизода доступен только ведущему.");
  const hub = readCampaignHub();
  const b = hub.session.scenes.find(x => x.id === beatId);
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

  await appendSessionLog(`Запущен эпизод «${b.title}»${doneSteps.length ? ` (${doneSteps.join(", ")})` : ""}.`, { category: "scene", isPublic: true });
  ui.notifications.info(`Эпизод «${b.title}» запущен${doneSteps.length ? `: ${doneSteps.join(" · ")}` : ""}.`);
  return { beat: b, steps: doneSteps };
}

/* -------------------------------------------------------------------------- */
/*  Мастер завершения сессии за 30 секунд («End-of-Session Wizard»)           */
/* -------------------------------------------------------------------------- */

export async function openEndSessionWizard() {
  if (!game.user?.isGM) return refuse("Мастер завершения сессии доступен только ведущему.");
  const hub = readCampaignHub();
  const s = hub.session;
  const party = partyActors();
  const clocks = readClocksStore().clocks;
  const doneBeats = (s.scenes ?? []).filter(x => x.done).length;
  const leftBeats = (s.scenes ?? []).filter(x => !x.done).length;
  const doneSecrets = (s.secrets ?? []).filter(x => x.done).length;
  const leftSecrets = (s.secrets ?? []).filter(x => !x.done).length;
  const combatCnt = (hub.log?.entries ?? []).filter(e => e.category === "combat").length;
  const suggestedIp = Math.max(2, Math.min(8, 2 + Math.min(2, doneBeats) + Math.min(2, combatCnt) + (doneSecrets >= 2 ? 1 : 0)));
  const recapPreview = buildDiscordRecap({ includeSecrets: false });

  const clocksHtml = clocks.length
    ? clocks.map(c => `<label class="vd-eos-chk"><input type="checkbox" name="tickClock" value="${esc(c.id)}"><span><b>${esc(c.name)}</b> (${c.filled}/${c.segments} → ${Math.min(c.segments, c.filled + 1)}/${c.segments})</span></label>`).join("")
    : `<div class="muted">Активных часов прогресса нет.</div>`;

  const heroesHtml = party.length
    ? party.map(a => `<label class="vd-eos-chk"><input type="checkbox" name="ipHero" value="${esc(a.id)}" checked><span>${esc(a.name)}</span></label>`).join("")
    : `<div class="muted">Герои отряда не найдены.</div>`;

  const res = await DialogV2.wait({
    window: { title: `Завершить сессию #${s.number}: ${s.title || "Итоги"}`, icon: "fa-solid fa-flag-checkered" },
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
  const md = buildDiscordRecap({ includeSecrets: false });
  if (res.copyDiscord) {
    await navigator.clipboard?.writeText?.(md).catch(() => {});
    summary.push("Discord MD в буфере");
  }
  if (res.saveJournal) {
    const fullMd = buildDiscordRecap({ includeSecrets: true });
    const html = fullMd.split("\n").map(l => {
      if (l.startsWith("# ")) return `<h1>${esc(l.slice(2))}</h1>`;
      if (l.startsWith("## ")) return `<h2>${esc(l.slice(3))}</h2>`;
      if (l.startsWith("- ")) return `<p>• ${esc(l.slice(2))}</p>`;
      return l ? `<p>${esc(l)}</p>` : "";
    }).join("");
    await JournalEntry.create({
      name: `Сессия #${s.number}: ${s.title || "Летопись"}`,
      pages: [{ name: "Хроника сессии", type: "text", text: { content: html } }]
    }).catch(() => {});
    summary.push("сохранено в Журнал");
  }
  // 4. Перенос на следующую сессию
  if (res.rollover) {
    const fresh = readCampaignHub();
    fresh.session.number = (Number(fresh.session.number) || 1) + 1;
    fresh.session.title = `Сессия #${fresh.session.number}`;
    fresh.session.scenes = (fresh.session.scenes ?? []).filter(x => !x.done);
    fresh.session.secrets = (fresh.session.secrets ?? []).filter(x => !x.done);
    fresh.log.recording = false;
    fresh.log.entries = [];
    await saveCampaignHub(fresh);
    summary.push(`готова Сессия #${fresh.session.number}`);
  }
  foundry.applications.instances.get("vedmak-campaign-hub")?.render();
  ui.notifications.info(`Сессия завершена: ${summary.join(" · ") || "готово"}.`);
  return { summary };
}
