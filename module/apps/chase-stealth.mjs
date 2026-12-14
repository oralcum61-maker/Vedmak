// Трекер «Погоня и Скрытность / Тревога стражи» (PLAN 4.362):
//  1. Режим «Погоня» (пешая / верхом / по крышам / по воде): дорожка дистанции, участники с холста,
//     раундовые броски Атлетики/Верховой езды/Мореплавания, колода ведьмачьих осложнений и итог в чат.
//  2. Режим «Скрытность и Тревога»: шкала бдительности стражи (0 → Подозрение → Поиск → ТРЕВОГА),
//     групповые проверки Скрытности, автоподъём личного розыска (`wanted`) и запуск волны подкреплений сцены!

import { SYSTEM_ID, esc, partyActors, refuse, plural } from "../util.mjs";
import { SKILLS } from "../config/skills.mjs";
import { buildSkillParts } from "../core/skill-parts.mjs";
import { performCheck } from "../dice/check.mjs";
import { postCard } from "../core/cards.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { playSound } from "../fx/sounds.mjs";
import { getSceneWaves, triggerSceneWave } from "./scene-workshop-director.mjs";
import { hasFreeRun } from "../crafting/alchemy-triggers.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export const CHASE_MODES = {
  foot:     { label: "Пешая погоня",  skill: "athletics", stepM: 10, icon: "fa-person-running" },
  mounted:  { label: "Верхом",        skill: "riding",    stepM: 25, icon: "fa-horse" },
  rooftops: { label: "По крышам",     skill: "athletics", stepM: 8,  icon: "fa-city" },
  water:    { label: "По реке / морю",skill: "sailing",   stepM: 20, icon: "fa-ship" }
};

export const GUARD_PRESETS = [
  { label: "Пьяный караул",          dc: 10 },
  { label: "Городская стража",       dc: 14 },
  { label: "Охотники за колдуньями", dc: 16 },
  { label: "Элита Нильфгаарда",      dc: 18 }
];

const COMPLICATIONS = {
  foot: [
    { title: "Опрокинутая телега с рыбой", text: "Узкий переулок перегорожен! Перепрыгнуть или проскочить — Атлетика СЛ 14 (провал: −1 шаг дистанции)." },
    { title: "Толпа на базарной площади", text: "Торговцы и зеваки мешают бегу. Пробиться без задержки — Ловкость рук или Сила СЛ 13." },
    { title: "Разлитые помои и скользкая мостовая", text: "Удержаться на ногах — Атлетика СЛ 14, иначе сбит с ног и потеря темпа." },
    { title: "Городской патруль за углом", text: "Навстречу идут двое алебардщиков — свернуть в подворотню (Уличное чутьё СЛ 14) или прорваться." },
    { title: "Запертая калитка", text: "Впереди дощатый забор. Перелезть в один рывок — Атлетика СЛ 15 или взлом на бегу." }
  ],
  mounted: [
    { title: "Поваленное бурей дерево", text: "Перепрыгнуть завал верхом — Верховая езда СЛ 15, иначе лошадь шарахается (−1 шаг)." },
    { title: "Размытый брод", text: "Глубокая грязь и течение замедляют скакунов — Верховая езда СЛ 14." },
    { title: "Стадо овец на тракте", text: "Пастух в панике, овцы разбегаются под копыта — Верховая езда СЛ 13." },
    { title: "Засада на обочине", text: "Натянута верёвка между соснами — Внимание СЛ 15, чтобы вовремя пригнуться!" }
  ],
  rooftops: [
    { title: "Прогнившая черепица", text: "Крыша осыпается под сапогами — Атлетика СЛ 15, иначе скольжение к краю (−1 шаг)." },
    { title: "Широкий просвет между домами", text: "Прыжок через проулок (4 м) — Атлетика СЛ 16." },
    { title: "Бельевые верёвки и голуби", text: "Внезапная стая бьёт в лицо — Внимание или Уклонение СЛ 14." },
    { title: "Труба дымохода и едкий дым", text: "Видимость падает — Стойкость СЛ 13, чтобы не закашляться." }
  ],
  water: [
    { title: "Подводная мель и коряги", text: "Провести лодку между камнями — Мореплавание СЛ 15." },
    { title: "Резкий порыв встречного ветра", text: "Удержать парус и курс — Мореплавание СЛ 14." },
    { title: "Купеческая баржа поперёк фарватера", text: "Обойти впритирку к борту — Мореплавание СЛ 15." },
    { title: "Речной туман", text: "Берега скрылись в молочной дымке — Внимание СЛ 14, чтобы не потерять цель." }
  ]
};

function defaultState() {
  return {
    tab: "chase",
    chase: {
      mode: "foot",
      round: 0,
      gap: 3,
      maxGap: 8,
      runners: [],    // [{ id, uuid, name, img }]
      pursuers: [],   // [{ id, uuid, name, img }]
      lastComplication: null,
      status: "active" // active | caught | escaped
    },
    stealth: {
      alarm: 0,
      maxAlarm: 6,
      guardDc: 14,
      waveId: "",
      raiseWanted: true,
      autoTrigger: true,
      triggered: false,
      infiltrators: [], // [{ id, uuid, name, img, lastRoll, lastOk }]
      clues: []         // [string]
    }
  };
}

const memoryStates = new Map();

function currentSceneKey() {
  return canvas?.scene?.id || "__none__";
}

function readState() {
  const scene = canvas?.scene;
  const saved = scene?.getFlag?.(SYSTEM_ID, "chaseStealth");
  if (saved && typeof saved === "object") {
    const merged = foundry.utils.mergeObject(defaultState(), foundry.utils.deepClone(saved), { inplace: false });
    memoryStates.set(currentSceneKey(), foundry.utils.deepClone(merged));
    return merged;
  }
  const cached = memoryStates.get(currentSceneKey());
  return cached ? foundry.utils.deepClone(cached) : defaultState();
}

async function saveState(st) {
  const cloned = foundry.utils.deepClone(st);
  memoryStates.set(currentSceneKey(), cloned);
  const scene = canvas?.scene;
  if (scene && game.user?.isGM) {
    await scene.setFlag(SYSTEM_ID, "chaseStealth", cloned);
  }
}

/** Уникальный ключ участника: для несвязанного токена — его token UUID/id, для связанного актёра — actor.uuid. */
function tokenParticipantKey(token) {
  const td = token?.document ?? token;
  if (!td) return "";
  if (td.actorLink) return td.actor?.uuid ?? td.uuid ?? td.id ?? "";
  return td.uuid ?? td.id ?? td.actor?.uuid ?? "";
}

function resolveParticipantActor(entry) {
  if (!entry) return null;
  if (entry.uuid) {
    try {
      const doc = fromUuidSync(entry.uuid);
      if (doc) return doc.actor ?? doc;
    } catch {}
  }
  return game.actors.get(entry.actorId ?? entry.id) ?? null;
}

function alarmStage(alarm, maxAlarm) {
  const pct = maxAlarm > 0 ? alarm / maxAlarm : 0;
  if (alarm >= maxAlarm) return { key: "alarm", label: "ТРЕВОГА! ОБНАРУЖЕНЫ!", tone: "danger" };
  if (pct >= 0.65) return { key: "search", label: "Активный поиск", tone: "warn" };
  if (pct >= 0.3) return { key: "suspect", label: "Подозрение стражи", tone: "amber" };
  return { key: "quiet", label: "Тихо · чисто", tone: "ok" };
}

/* -------------------------------------------------------------------------- */
/*  Публичная логика раунда погони, проверки скрытности и тревоги              */
/* -------------------------------------------------------------------------- */

export async function runChaseRound(st = readState()) {
  if (!game.user?.isGM) return refuse("Вести раунд погони может только ведущий.");
  const ch = st.chase;
  const cfg = CHASE_MODES[ch.mode] ?? CHASE_MODES.foot;
  if (!ch.runners.length && !ch.pursuers.length) {
    ui.notifications.warn("Добавьте хотя бы одного беглеца или преследователя.");
    return null;
  }

  ch.round = (Number(ch.round) || 0) + 1;
  const footChase = ch.mode === "foot" || ch.mode === "rooftops";
  const rollSide = async list => {
    const out = [];
    for (const p of list) {
      const actor = resolveParticipantActor(p);
      if (!actor) continue;
      const parts = buildSkillParts(actor, cfg.skill);
      const res = await performCheck({ actor, title: `Погоня: ${cfg.label}`, parts, toChat: false });
      out.push({ name: actor.name, total: res.total, freeRun: footChase && hasFreeRun(actor) });
    }
    const best = out.length ? Math.max(...out.map(x => x.total)) : 10;
    return { rows: out, best };
  };

  const runRes = await rollSide(ch.runners);
  const purRes = await rollSide(ch.pursuers);
  const diff = runRes.best - purRes.best;

  let delta = 0;
  if (diff >= 5) delta = 2;
  else if (diff >= 1) delta = 1;
  else if (diff <= -5) delta = -2;
  else if (diff <= -1) delta = -1;

  ch.gap = Math.max(0, Math.min(ch.maxGap, ch.gap + delta));
  ch.status = ch.gap <= 0 ? "caught" : (ch.gap >= ch.maxGap ? "escaped" : "active");

  const pool = COMPLICATIONS[ch.mode] ?? COMPLICATIONS.foot;
  const comp = pool[Math.floor(Math.random() * pool.length)];
  ch.lastComplication = comp;

  await saveState(st);

  const deltaLbl = delta > 0 ? `+${delta} (отрыв растёт)` : delta < 0 ? `${delta} (догоняют!)` : "0 (дистанция прежняя)";
  const outcomeHtml = ch.status === "caught"
    ? `<p style="color:#e67a63"><b>ДОГНАЛИ!</b> Дистанция сократилась до нуля — начинается схватка!</p>`
    : ch.status === "escaped"
      ? `<p style="color:#8cd48c"><b>ОТОРВАЛИСЬ!</b> Беглецы скрылись из виду!</p>`
      : "";
  const fmtRow = r => `${esc(r.name)} (${r.total})${r.freeRun ? " · <em>Волколак</em>" : ""}`;
  const freeRunNames = [...runRes.rows, ...purRes.rows].filter(r => r.freeRun).map(r => r.name);
  const freeRunHtml = freeRunNames.length
    ? `<p><b>Отвар из волколака:</b> ${esc(freeRunNames.join(", "))} — долгий бег без траты Выносливости и усталости от спринта.</p>`
    : "";

  const chaseBody = `<p><b>Беглецы:</b> ${runRes.rows.map(fmtRow).join(", ") || "—"} · лучш. <b>${runRes.best}</b></p>`
    + `<p><b>Преследователи:</b> ${purRes.rows.map(fmtRow).join(", ") || "—"} · лучш. <b>${purRes.best}</b></p>`
    + freeRunHtml
    + `<p><b>Осложнение — ${esc(comp.title)}:</b> ${esc(comp.text)}</p>`
    + outcomeHtml;
  await postCard(null, `${cfg.label} — Раунд ${ch.round}`, chaseBody, {
    subtitle: `Дистанция: ${ch.gap} / ${ch.maxGap} (~${ch.gap * cfg.stepM} м) · ${deltaLbl}`,
    icon: `fa-solid ${cfg.icon}`,
    cls: "vd-chase-card",
    speaker: { alias: `Погоня · Раунд ${ch.round}` }
  });

  return st;
}

/** Сработать тревоге стражи: поднять личный розыск, выпустить связанную волну сцены и объявить в чат. */
export async function triggerStealthAlarm(st = readState()) {
  if (!game.user?.isGM) return refuse("Поднимать тревогу может только ведущий.");
  const sl = st.stealth;
  sl.alarm = sl.maxAlarm;
  sl.triggered = true;
  await saveState(st);

  const actionsDone = [];

  // 1. Повысить личный розыск участников в текущем регионе (если включён wantedHeat)
  if (sl.raiseWanted && ccEnabled("wantedHeat")) {
    try {
      const { detectCurrentWantedRegion, adjustHeat } = await import("../campaign/wanted.mjs");
      const regionKey = detectCurrentWantedRegion();
      const heroes = sl.infiltrators.map(resolveParticipantActor).filter(a => a?.type === "character");
      const targets = heroes.length ? heroes : partyActors();
      for (const h of targets) {
        await adjustHeat(regionKey, 1, "Обнаружение при проникновении (тревога стражи)", { actor: h, silent: true });
      }
      if (targets.length) {
        actionsDone.push(`Личный розыск +1 (${targets.map(h => h.name).join(", ")})`);
      }
    } catch (err) { console.warn("vedmak | stealth alarm wanted:", err); }
  }

  // 2. Выпустить связанную волну подкреплений текущей сцены
  if (sl.waveId && canvas?.scene) {
    try {
      const wave = getSceneWaves(canvas.scene).find(w => w.id === sl.waveId);
      if (wave) {
        const count = await triggerSceneWave(canvas.scene, wave.id, { startCombat: true, pan: true });
        actionsDone.push(`Волна подкреплений «${wave.name}» (${count} ток.)`);
      }
    } catch (err) { console.warn("vedmak | stealth alarm wave:", err); }
  }

  playSound("ui-turn");
  const alarmBody = `<p>Стража подняла тревогу — факелы зажигаются, ворота запирают, подкрепление бежит на шум!</p>`
    + (actionsDone.length ? `<p><b>Сработало автоматически:</b> ${esc(actionsDone.join(" · "))}.</p>` : "");
  await postCard(null, "ТРЕВОГА! Проникновение раскрыто!", alarmBody, {
    subtitle: `Шкала бдительности: ${sl.alarm} / ${sl.maxAlarm}`,
    icon: "fa-solid fa-bell",
    cls: "vd-alarm-card",
    speaker: { alias: "ТРЕВОГА СТРАЖИ" }
  });

  return { st, actionsDone };
}

export async function runStealthChecks(st = readState(), onlyActorId = "") {
  if (!game.user?.isGM) return refuse("Проводить проверки скрытности может только ведущий.");
  const sl = st.stealth;
  const list = onlyActorId
    ? sl.infiltrators.filter(p => p.id === onlyActorId || p.uuid === onlyActorId || (p.tokenId && p.tokenId === onlyActorId))
    : sl.infiltrators;
  if (!list.length) {
    ui.notifications.warn("Добавьте участников проникновения.");
    return null;
  }

  const dc = Math.max(5, Math.min(30, Number(sl.guardDc) || 14));
  let alarmDelta = 0;
  const rows = [];

  for (const entry of list) {
    const actor = resolveParticipantActor(entry);
    if (!actor) continue;
    const parts = buildSkillParts(actor, "stealth");
    const res = await performCheck({ actor, title: "Скрытность против стражи", parts, dc, toChat: false });
    entry.lastRoll = res.total;
    entry.lastOk = res.success;
    let d = 0;
    if (!res.success) d = (dc - res.total) >= 5 ? 2 : 1;
    else if ((res.total - dc) >= 7 && sl.alarm > 0) d = -1;
    alarmDelta += d;
    rows.push({
      name: actor.name,
      total: res.total,
      ok: res.success,
      delta: d
    });
  }

  sl.alarm = Math.max(0, Math.min(sl.maxAlarm, sl.alarm + alarmDelta));
  await saveState(st);

  const stage = alarmStage(sl.alarm, sl.maxAlarm);
  const rowsHtml = rows.map(r =>
    `<li><b>${esc(r.name)}:</b> ${r.total} vs СЛ ${dc} — ${r.ok ? "<b>Успех</b>" : "<b>Провал</b>"}${r.delta ? ` (${r.delta > 0 ? `+${r.delta}` : r.delta} к тревоге)` : ""}</li>`
  ).join("");
  await postCard(null, `Проверка скрытности (СЛ ${dc})`, `<ul class="vd-dt-report">${rowsHtml}</ul>`, {
    subtitle: `Тревога: ${sl.alarm}/${sl.maxAlarm} · ${stage.label}`,
    icon: "fa-solid fa-eye-slash",
    cls: "vd-stealth-card",
    speaker: { alias: "Скрытность" }
  });

  if (sl.alarm >= sl.maxAlarm && sl.autoTrigger && !sl.triggered) {
    await triggerStealthAlarm(st);
  }
  return st;
}

/* -------------------------------------------------------------------------- */
/*  Окно «Погоня и Скрытность» (ApplicationV2)                                */
/* -------------------------------------------------------------------------- */

export class ChaseStealthApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-chase-stealth",
    classes: ["vedmak", "vd-tool-win", "vd-chase-stealth"],
    window: { title: "Погоня и Скрытность / Тревога", icon: "fa-solid fa-person-running", resizable: true },
    position: { width: 760, height: 640 },
    actions: {
      setTab: ChaseStealthApp.#onSetTab,
      addSideTokens: ChaseStealthApp.#onAddSideTokens,
      addSideParty: ChaseStealthApp.#onAddSideParty,
      removeParticipant: ChaseStealthApp.#onRemoveParticipant,
      chaseRound: ChaseStealthApp.#onChaseRound,
      chaseGap: ChaseStealthApp.#onChaseGap,
      chaseReset: ChaseStealthApp.#onChaseReset,
      addInfiltratorsTokens: ChaseStealthApp.#onAddInfiltratorsTokens,
      addInfiltratorsParty: ChaseStealthApp.#onAddInfiltratorsParty,
      removeInfiltrator: ChaseStealthApp.#onRemoveInfiltrator,
      setGuardPreset: ChaseStealthApp.#onSetGuardPreset,
      stealthCheckAll: ChaseStealthApp.#onStealthCheckAll,
      stealthCheckOne: ChaseStealthApp.#onStealthCheckOne,
      alarmStep: ChaseStealthApp.#onAlarmStep,
      alarmTriggerNow: ChaseStealthApp.#onAlarmTriggerNow,
      stealthReset: ChaseStealthApp.#onStealthReset
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/chase-stealth.hbs", scrollable: [".vd-cs-scroll"] }
  };

  #busy = false;

  static open(options = {}) {
    if (!game.user?.isGM) {
      ui.notifications.warn("Трекер погони и тревоги доступен только ведущему.");
      return null;
    }
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (existing) {
      if (options.tab) {
        const st = readState();
        st.tab = options.tab;
        saveState(st);
      }
      Promise.resolve(existing.render({ force: true }))
        .then(() => { if (existing.rendered) existing.bringToFront?.(); })
        .catch(() => {});
      return existing;
    }
    if (options.tab) {
      const st = readState();
      st.tab = options.tab;
      memoryStates.set(currentSceneKey(), st);
    }
    const app = new this(options);
    app.render({ force: true });
    return app;
  }

  async _prepareContext() {
    const st = readState();
    const ch = st.chase;
    const sl = st.stealth;
    const modeCfg = CHASE_MODES[ch.mode] ?? CHASE_MODES.foot;

    const trackCells = [];
    for (let i = 0; i <= ch.maxGap; i++) {
      trackCells.push({
        idx: i,
        meters: i * modeCfg.stepM,
        isPursuer: i === 0,
        isRunner: i === ch.gap,
        passed: i <= ch.gap
      });
    }

    const alarmCells = [];
    for (let i = 1; i <= sl.maxAlarm; i++) {
      alarmCells.push({
        idx: i,
        lit: i <= sl.alarm,
        hot: i >= Math.ceil(sl.maxAlarm * 0.7)
      });
    }

    const waves = canvas?.scene ? getSceneWaves(canvas.scene) : [];
    const stage = alarmStage(sl.alarm, sl.maxAlarm);
    const footChase = ch.mode === "foot" || ch.mode === "rooftops";
    const markFreeRun = list => list.map(p => ({ ...p, freeRun: footChase && hasFreeRun(resolveParticipantActor(p)) }));
    const chaseView = { ...ch, runners: markFreeRun(ch.runners), pursuers: markFreeRun(ch.pursuers) };
    const freeRunNames = [...chaseView.runners, ...chaseView.pursuers].filter(p => p.freeRun).map(p => p.name);

    return {
      tab: st.tab,
      isChase: st.tab === "chase",
      isStealth: st.tab === "stealth",
      chase: chaseView,
      footChase,
      freeRunNames,
      modeCfg,
      chaseModes: Object.entries(CHASE_MODES).map(([k, v]) => ({ key: k, label: v.label, selected: k === ch.mode })),
      skillLabel: SKILLS[modeCfg.skill]?.label ?? modeCfg.skill,
      trackCells,
      gapMeters: ch.gap * modeCfg.stepM,
      stealth: sl,
      stage,
      alarmCells,
      guardPresets: GUARD_PRESETS,
      waves: waves.map(w => ({ id: w.id, name: w.name, selected: w.id === sl.waveId })),
      wantedEnabled: ccEnabled("wantedHeat")
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;
    if (!el) return;
    if (context?.isChase && context.footChase && context.freeRunNames?.length) {
      const topBar = el.querySelector(".vd-tool-card .vd-card-top");
      if (topBar && !topBar.querySelector(".vd-cs-freerun-pill")) {
        const pill = document.createElement("span");
        pill.className = "vd-pill tone-ok vd-cs-freerun-pill";
        pill.dataset.tooltip = `Отвар из волколака (${context.freeRunNames.join(", ")}): долгий бег без траты Выносливости и усталости от спринта`;
        pill.textContent = "Волколак: без усталости";
        topBar.append(pill);
      }
      for (const side of ["runners", "pursuers"]) {
        const list = context.chase?.[side] ?? [];
        for (let i = 0; i < list.length; i++) {
          if (!list[i]?.freeRun) continue;
          const rmBtn = el.querySelector(`button[data-action="removeParticipant"][data-side="${side}"][data-idx="${i}"]`);
          const row = rmBtn?.closest(".vd-cs-actor");
          if (!row || row.querySelector(".vd-cs-freerun-tag")) continue;
          const tag = document.createElement("span");
          tag.className = "vd-pill tone-ok vd-cs-freerun-tag";
          tag.dataset.tooltip = "Отвар из волколака: спринт без траты Выносливости и усталости";
          tag.textContent = "Волколак";
          row.insertBefore(tag, rmBtn);
        }
      }
    }
    el.querySelector('select[name="chaseMode"]')?.addEventListener("change", async ev => {
      const st = readState();
      st.chase.mode = ev.target.value;
      await saveState(st);
      this.render();
    });
    el.querySelector('input[name="guardDc"]')?.addEventListener("change", async ev => {
      const st = readState();
      st.stealth.guardDc = Math.max(5, Math.min(30, Number(ev.target.value) || 14));
      await saveState(st);
      this.render();
    });
    el.querySelector('select[name="waveId"]')?.addEventListener("change", async ev => {
      const st = readState();
      st.stealth.waveId = ev.target.value;
      await saveState(st);
    });
    for (const chkName of ["raiseWanted", "autoTrigger"]) {
      el.querySelector(`input[name="${chkName}"]`)?.addEventListener("change", async ev => {
        const st = readState();
        st.stealth[chkName] = !!ev.target.checked;
        await saveState(st);
      });
    }
  }

  static async #onSetTab(_ev, target) {
    const st = readState();
    st.tab = target.dataset.tab || "chase";
    await saveState(st);
    this.render();
  }

  static async #onAddSideTokens(_ev, target) {
    if (this.#busy) return;
    const side = target.dataset.side === "pursuers" ? "pursuers" : "runners";
    const toks = canvas?.tokens?.controlled ?? [];
    if (!toks.length) return ui.notifications.warn("Выделите токены на карте.");
    this.#busy = true;
    try {
      const st = readState();
      const list = st.chase[side];
      for (const t of toks) {
        const a = t.actor;
        if (!a) continue;
        const key = tokenParticipantKey(t);
        const docUuid = t.document?.uuid ?? a.uuid;
        const linked = Boolean(t.document?.actorLink);
        if (list.some(x => x.id === key || x.uuid === docUuid || (linked && (x.uuid === a.uuid || x.id === a.id)))) continue;
        list.push({ id: key, tokenId: t.document?.id ?? t.id ?? "", actorId: a.id, uuid: docUuid, name: t.name || a.name, img: t.document?.texture?.src || a.img });
      }
      await saveState(st);
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onAddSideParty(_ev, target) {
    if (this.#busy) return;
    const side = target.dataset.side === "pursuers" ? "pursuers" : "runners";
    this.#busy = true;
    try {
      const st = readState();
      const list = st.chase[side];
      for (const a of partyActors()) {
        if (list.some(x => x.id === a.uuid || x.uuid === a.uuid || x.id === a.id)) continue;
        list.push({ id: a.uuid, actorId: a.id, uuid: a.uuid, name: a.name, img: a.img });
      }
      await saveState(st);
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onRemoveParticipant(_ev, target) {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const side = target.dataset.side === "pursuers" ? "pursuers" : "runners";
      const idx = Number(target.dataset.idx);
      const st = readState();
      st.chase[side].splice(idx, 1);
      await saveState(st);
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onChaseRound() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      await runChaseRound(readState());
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onChaseGap(_ev, target) {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const delta = Number(target.dataset.delta) || 0;
      const st = readState();
      st.chase.gap = Math.max(0, Math.min(st.chase.maxGap, st.chase.gap + delta));
      st.chase.status = st.chase.gap <= 0 ? "caught" : (st.chase.gap >= st.chase.maxGap ? "escaped" : "active");
      await saveState(st);
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onChaseReset() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const st = readState();
      st.chase.round = 0;
      st.chase.gap = 3;
      st.chase.status = "active";
      st.chase.lastComplication = null;
      await saveState(st);
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onAddInfiltratorsTokens() {
    if (this.#busy) return;
    const toks = canvas?.tokens?.controlled ?? [];
    if (!toks.length) return ui.notifications.warn("Выделите токены на карте.");
    this.#busy = true;
    try {
      const st = readState();
      const list = st.stealth.infiltrators;
      for (const t of toks) {
        const a = t.actor;
        if (!a) continue;
        const key = tokenParticipantKey(t);
        const docUuid = t.document?.uuid ?? a.uuid;
        const linked = Boolean(t.document?.actorLink);
        if (list.some(x => x.id === key || x.uuid === docUuid || (linked && (x.uuid === a.uuid || x.id === a.id)))) continue;
        list.push({ id: key, tokenId: t.document?.id ?? t.id ?? "", actorId: a.id, uuid: docUuid, name: t.name || a.name, img: t.document?.texture?.src || a.img, lastRoll: null, lastOk: null });
      }
      await saveState(st);
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onAddInfiltratorsParty() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const st = readState();
      const list = st.stealth.infiltrators;
      for (const a of partyActors()) {
        if (list.some(x => x.id === a.uuid || x.uuid === a.uuid || x.id === a.id)) continue;
        list.push({ id: a.uuid, actorId: a.id, uuid: a.uuid, name: a.name, img: a.img, lastRoll: null, lastOk: null });
      }
      await saveState(st);
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onRemoveInfiltrator(_ev, target) {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const idx = Number(target.dataset.idx);
      const st = readState();
      st.stealth.infiltrators.splice(idx, 1);
      await saveState(st);
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onSetGuardPreset(_ev, target) {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const st = readState();
      st.stealth.guardDc = Number(target.dataset.dc) || 14;
      await saveState(st);
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onStealthCheckAll() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      await runStealthChecks(readState());
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onStealthCheckOne(_ev, target) {
    if (this.#busy) return;
    this.#busy = true;
    try {
      await runStealthChecks(readState(), target.dataset.actorId || "");
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onAlarmStep(_ev, target) {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const delta = Number(target.dataset.delta) || 0;
      const st = readState();
      st.stealth.alarm = Math.max(0, Math.min(st.stealth.maxAlarm, st.stealth.alarm + delta));
      await saveState(st);
      if (st.stealth.alarm >= st.stealth.maxAlarm && st.stealth.autoTrigger && !st.stealth.triggered) {
        await triggerStealthAlarm(st);
      }
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onAlarmTriggerNow() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      await triggerStealthAlarm(readState());
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onStealthReset() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const st = readState();
      st.stealth.alarm = 0;
      st.stealth.triggered = false;
      for (const p of st.stealth.infiltrators) { p.lastRoll = null; p.lastOk = null; }
      await saveState(st);
      this.render();
    } finally {
      this.#busy = false;
    }
  }
}
