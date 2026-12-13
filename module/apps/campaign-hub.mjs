// Штаб кампании ведущего (Campaign Hub, PLAN 4.363):
// 4 вкладки в едином окне:
//   1) План сессии (Lazy DM: Сильное начало, сцены-эпизоды, чек-лист секретов и зацепок, награды)
//   2) Авто-летопись сессии и Discord-сводка (автозапись ключевых событий, копирование Markdown, сохранение в Журнал)
//   3) Реестр живых НИП (NPC CRM: локация, манера/голос, отношение, долги, фракция, статус)
//   4) Сюжетные арки и Фронты (зловещие предзнаменования, привязка к Часам, Заказам и Расследованиям)

import { SYSTEM_ID, esc, normName, compareRu, refuse } from "../util.mjs";
import { setWorldSetting } from "../core/sockets.mjs";
import { dateOf } from "../calendar/calendar.mjs";
import { postCard } from "../core/cards.mjs";
import { playSound } from "../fx/sounds.mjs";
import { readClocksStore, tickClock } from "./clocks-timers.mjs";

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
      debts: String(meta.debts ?? ""),
      notes: String(meta.notes ?? ""),
      attitude: att,
      attitudeLabel: NPC_ATTITUDES[att] ?? "Нейтральный (0)",
      status: stKey,
      statusLabel: NPC_STATUSES[stKey].label,
      statusTone: NPC_STATUSES[stKey].tone,
      search: normName(`${a.name} ${meta.location ?? ""} ${meta.faction ?? ""} ${meta.voice ?? ""} ${meta.debts ?? ""} ${meta.notes ?? ""}`)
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
      addSceneBeat: CampaignHubApp.#onAddSceneBeat,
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
      spotlightNpc: CampaignHubApp.#onSpotlightNpc,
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

  static open(opts = {}) {
    if (!game.user?.isGM) return refuse("Штаб кампании доступен только ведущему.");
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (existing) {
      if (opts.tab) existing.activeTab = opts.tab;
      existing.render({ force: true });
      existing.bringToFront?.();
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
    const npcs = listNpcDirectory({ query: this.npcQuery, location: this.npcLocFilter, status: this.npcStatusFilter });
    const locations = [...new Set(listNpcDirectory().map(n => n.location).filter(Boolean))].sort(compareRu);
    return {
      tab: this.activeTab,
      isSession: this.activeTab === "session",
      isLog: this.activeTab === "log",
      isNpcs: this.activeTab === "npcs",
      isFronts: this.activeTab === "fronts",
      session: {
        ...hub.session,
        scenes: hub.session.scenes.map(b => ({
          ...b,
          sceneName: b.sceneId ? (game.scenes?.get(b.sceneId)?.name ?? "") : ""
        }))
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

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    if (!root) return;
    const qEl = root.querySelector('input[name="npcQuery"]');
    if (qEl && !qEl.dataset.bound) {
      qEl.dataset.bound = "1";
      qEl.addEventListener("input", () => { this.npcQuery = qEl.value; this.render(); });
    }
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

  static async #onGoSceneBeat(_ev, target) {
    const hub = readCampaignHub();
    const b = hub.session.scenes.find(x => x.id === target.dataset.id);
    if (!b) return;
    if (b.sceneId) {
      const sc = game.scenes?.get(b.sceneId);
      if (sc) await sc.view();
    }
    if (b.waveName && canvas?.scene) {
      const m = await import("./scene-workshop-director.mjs").catch(() => null);
      if (m?.spawnSceneWaveByName) await m.spawnSceneWaveByName(canvas.scene, b.waveName);
    }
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

  static async #onEditNpcMeta(_ev, target) {
    const actor = await fromUuid(target.dataset.uuid);
    if (!actor) return;
    const cur = actor.getFlag(SYSTEM_ID, "npcMeta") ?? {};
    const stOpts = Object.entries(NPC_STATUSES).map(([k, v]) => `<option value="${k}"${k === (cur.status || "alive") ? " selected" : ""}>${esc(v.label)}</option>`).join("");
    const attOpts = Object.entries(NPC_ATTITUDES).map(([k, v]) => `<option value="${k}"${k === String(cur.attitude ?? "0") ? " selected" : ""}>${esc(v)}</option>`).join("");
    const res = await DialogV2.prompt({
      window: { title: `Досье НИП: ${actor.name}`, icon: "fa-solid fa-address-card" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 480 },
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group"><label>Где находится (город / место)</label><input type="text" name="location" value="${esc(cur.location ?? "")}" placeholder="Новиград · корчма «Зимородок»"></div>
        <div class="form-group"><label>Фракция / круг</label><input type="text" name="faction" value="${esc(cur.faction ?? "")}" placeholder="Краснолюды / Нильфгаард / Вольные купцы"></div>
        <div class="form-group"><label>Голос и манера речи</label><input type="text" name="voice" value="${esc(cur.voice ?? "")}" placeholder="Хриплый, щурится, теребит перстень"></div>
        <div class="form-group"><label>Отношение к отряду</label><select name="attitude">${attOpts}</select></div>
        <div class="form-group"><label>Статус</label><select name="status">${stOpts}</select></div>
        <div class="form-group"><label>Долги, услуги и обещания</label><input type="text" name="debts" value="${esc(cur.debts ?? "")}" placeholder="Должен отряду 100 крон за спасение"></div>
        <div class="form-group"><label>Заметки ГМ</label><textarea name="notes" rows="2">${esc(cur.notes ?? "")}</textarea></div>
      </div>`,
      ok: {
        label: "Сохранить",
        callback: (_e, btn) => {
          const f = btn.form.elements;
          return {
            location: String(f.location?.value ?? "").trim(),
            faction: String(f.faction?.value ?? "").trim(),
            voice: String(f.voice?.value ?? "").trim(),
            attitude: String(f.attitude?.value ?? "0"),
            status: String(f.status?.value ?? "alive"),
            debts: String(f.debts?.value ?? "").trim(),
            notes: String(f.notes?.value ?? "").trim()
          };
        }
      },
      rejectClose: false
    });
    if (!res) return;
    await actor.setFlag(SYSTEM_ID, "npcMeta", res);
    this.render();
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
