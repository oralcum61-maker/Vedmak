// Многослойный Web Audio движок эмбиента для «Режиссёра атмосферы».
// Все 15 слоёв — реальные CC0/CC-BY полевые и студийные записи (assets/sounds/ambient/*.ogg),
// сводимые в реальном времени через Web Audio API с плавными кроссфейдами (setTargetAtTime),
// мягким лимитером, защитой от автоплея и компактной клиентской пилюлей локальной громкости (#vd-ambient-pill).

import { playSound, soundsOn } from "./sounds.mjs";
import { setting } from "../util.mjs";

const LS_VOL_KEY = "vedmak.ambientLocalVol";
const LS_MUTE_KEY = "vedmak.ambientLocalMute";
const AMB_PATH = "systems/vedmak/assets/sounds/ambient/";

/** 15 слоёв эмбиента Континента (реальные OGG-записи). */
export const AMBIENT_LAYERS = [
  { key: "rain",   label: "Дождь",               icon: "fa-cloud-rain",      hint: "Мягкая завеса дождя и естественные всплески капель" },
  { key: "storm",  label: "Гроза",               icon: "fa-cloud-bolt",      hint: "Ливень, порывы ветра, резкий треск и раскаты грома" },
  { key: "wind",   label: "Ветер",               icon: "fa-wind",            hint: "Порывы северного ветра в кронах и на стенах" },
  { key: "fire",   label: "Костёр / Очаг",       icon: "fa-fire",            hint: "Тёплый жар очага и живой треск поленьев" },
  { key: "tavern", label: "Корчма",              icon: "fa-beer-mug-empty",  hint: "Живой гомон зала, посуда и треск очага" },
  { key: "crowd",  label: "Город / Базар",       icon: "fa-people-group",    hint: "Шум новиградской площади и разговоры толпы" },
  { key: "swamp",  label: "Болота Велена",       icon: "fa-frog",            hint: "Сырые топи, насекомые и ночные голоса болот" },
  { key: "crypt",  label: "Склеп / Руины",       icon: "fa-skull",           hint: "Холодный гул подземелья и эхо капель воды" },
  { key: "sea",    label: "Море Скеллиге",       icon: "fa-water",           hint: "Мерный накат прибоя и шум береговых волн" },
  { key: "river",  label: "Горный поток",        icon: "fa-water-ladder",    hint: "Быстрый перекат ручья и шум течения" },
  { key: "night",  label: "Ночной лес",          icon: "fa-moon",            hint: "Тёмный лес, ночной ветер и далёкие лесные звуки" },
  { key: "snow",   label: "Метель / Белый Хлад", icon: "fa-snowflake",       hint: "Ледяной высокогорный ветер и стылая вьюга" },
  { key: "forge",  label: "Кузня / Лагерь",      icon: "fa-hammer",          hint: "Угли горна и перестук кузнечного молота по наковальне" },
  { key: "battle", label: "Далёкий бой",         icon: "fa-shield-halved",   hint: "Рокот боевых барабанов вдалеке и тревожный строй" },
  { key: "magic",  label: "Место силы / Чары",   icon: "fa-wand-sparkles",   hint: "Таинственный эфирный гул Монолита и магии Сфер" }
];

export const AMBIENT_LAYER_KEYS = AMBIENT_LAYERS.map(l => l.key);

/** 14 готовых ведьмачьих пресетов эмбиента. */
export const AMBIENT_PRESETS = {
  velenSwamp: {
    key: "velenSwamp",
    label: "Веленское болото",
    short: "Болото",
    icon: "fa-frog",
    master: 0.58,
    layers: { rain: 0.22, wind: 0.26, swamp: 0.78, crypt: 0.10, night: 0.34 }
  },
  noisyTavern: {
    key: "noisyTavern",
    label: "Шумная корчма",
    short: "Корчма",
    icon: "fa-beer-mug-empty",
    master: 0.56,
    layers: { rain: 0.12, fire: 0.48, tavern: 0.80 }
  },
  novigradMarket: {
    key: "novigradMarket",
    label: "Базар Новиграда",
    short: "Базар",
    icon: "fa-people-group",
    master: 0.56,
    layers: { crowd: 0.78, wind: 0.18, forge: 0.16 }
  },
  campfireNight: {
    key: "campfireNight",
    label: "Ночной привал у костра",
    short: "Привал",
    icon: "fa-fire",
    master: 0.56,
    layers: { wind: 0.22, fire: 0.78, night: 0.52 }
  },
  skelligeStorm: {
    key: "skelligeStorm",
    label: "Шторм на Скеллиге",
    short: "Шторм",
    icon: "fa-cloud-bolt",
    master: 0.60,
    layers: { rain: 0.44, storm: 0.78, wind: 0.68, sea: 0.78 }
  },
  ancientCrypt: {
    key: "ancientCrypt",
    label: "Древний склеп",
    short: "Склеп",
    icon: "fa-skull",
    master: 0.58,
    layers: { wind: 0.24, crypt: 0.84 }
  },
  rainyNovigrad: {
    key: "rainyNovigrad",
    label: "Дождливый Новиград",
    short: "Новиград",
    icon: "fa-cloud-rain",
    master: 0.55,
    layers: { rain: 0.78, storm: 0.18, wind: 0.30, tavern: 0.20, sea: 0.18 }
  },
  dawnRoad: {
    key: "dawnRoad",
    label: "Тракт на рассвете",
    short: "Тракт",
    icon: "fa-sun",
    master: 0.52,
    layers: { wind: 0.40, fire: 0.10, river: 0.28, night: 0.22 }
  },
  kaerMorhen: {
    key: "kaerMorhen",
    label: "Крепость Каэр Морхен",
    short: "Каэр Морхен",
    icon: "fa-mountain",
    master: 0.56,
    layers: { fire: 0.46, wind: 0.44, river: 0.34, night: 0.20 }
  },
  placeOfPower: {
    key: "placeOfPower",
    label: "Место силы / Монолит",
    short: "Место силы",
    icon: "fa-wand-sparkles",
    master: 0.56,
    layers: { magic: 0.76, wind: 0.30, night: 0.38 }
  },
  warCamp: {
    key: "warCamp",
    label: "Военный лагерь",
    short: "Лагерь",
    icon: "fa-shield-halved",
    master: 0.58,
    layers: { fire: 0.48, battle: 0.58, crowd: 0.36, forge: 0.34, wind: 0.22 }
  },
  mahakamForge: {
    key: "mahakamForge",
    label: "Кузни Махакама",
    short: "Кузни",
    icon: "fa-hammer",
    master: 0.58,
    layers: { forge: 0.82, fire: 0.54, crypt: 0.24 }
  },
  whiteFrost: {
    key: "whiteFrost",
    label: "Метель Белого Хлада",
    short: "Белый Хлад",
    icon: "fa-snowflake",
    master: 0.58,
    layers: { snow: 0.82, wind: 0.56, crypt: 0.18 }
  },
  silence: {
    key: "silence",
    label: "Тишина",
    short: "Тишина",
    icon: "fa-volume-xmark",
    master: 0.55,
    layers: {}
  }
};

const clamp01 = v => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
};

/** Привести карту уровней слоёв к полному словарю ключей (0…1). */
export function normalizeAmbientLayers(raw = {}) {
  const out = {};
  for (const k of AMBIENT_LAYER_KEYS) {
    out[k] = Math.round(clamp01(raw?.[k] ?? 0) * 100) / 100;
  }
  return out;
}

function readLocalVol() {
  try {
    const v = globalThis.localStorage?.getItem(LS_VOL_KEY);
    if (v !== null && v !== undefined && v !== "") return clamp01(Number(v));
  } catch {}
  return 0.85;
}

function readLocalMute() {
  try {
    return globalThis.localStorage?.getItem(LS_MUTE_KEY) === "1";
  } catch {}
  return false;
}

function foundryAmbientVolume() {
  try {
    const v = Number(game?.settings?.get("core", "globalAmbientVolume"));
    if (Number.isFinite(v)) return clamp01(v);
  } catch {}
  return 0.5;
}

/* -------------------------------------------------------------------------- */
/*  Аудиоконтекст и загрузка реальных OGG-записей слоёв эмбиента              */
/* -------------------------------------------------------------------------- */

let fallbackCtx = null;
let activeEngineCtx = null;
const AMB_BUFFERS = new Map();

function closeFallbackContext(target = fallbackCtx) {
  if (!target || target !== fallbackCtx) return;
  fallbackCtx = null;
  try {
    if (target.state !== "closed") target.close().catch(() => {});
  } catch {}
}

function getAudioContext() {
  try {
    const existing = game?.audio?.environment?.context ?? game?.audio?.interface?.context;
    if (existing && existing.state !== "closed") {
      if (fallbackCtx && fallbackCtx !== existing && activeEngineCtx !== fallbackCtx) {
        closeFallbackContext(fallbackCtx);
      }
      return existing;
    }
    if (fallbackCtx && fallbackCtx.state !== "closed") return fallbackCtx;
    fallbackCtx = null;
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Ctor) return null;
    return (fallbackCtx = new Ctor());
  } catch {
    return null;
  }
}

function ambientUrl(key) {
  const ver = encodeURIComponent(String(game?.system?.version || "4.32.0"));
  const rel = `${AMB_PATH}${key}.ogg?v=${ver}`;
  return globalThis.foundry?.utils?.getRoute ? foundry.utils.getRoute(rel) : `/${rel}`;
}

function loadAmbientBuffer(ctx, key) {
  const cacheKey = key;
  if (!AMB_BUFFERS.has(cacheKey)) {
    const url = ambientUrl(key);
    const p = (async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(url, { cache: "force-cache" });
          if (res.ok) {
            const arr = await res.arrayBuffer();
            if (ctx.state === "closed") return null;
            return await ctx.decodeAudioData(arr);
          }
        } catch {}
      }
      return null;
    })().then(buf => {
      if (!buf) AMB_BUFFERS.delete(cacheKey);
      return buf;
    });
    AMB_BUFFERS.set(cacheKey, p);
  }
  return AMB_BUFFERS.get(cacheKey);
}

/** Создать управляемый слой эмбиента на базе реальной зацикленной OGG-записи. */
function buildLayer(ctx, dest, key) {
  const out = ctx.createGain();
  out.gain.setValueAtTime(0.0001, ctx.currentTime);
  out.connect(dest);

  let currentLevel = 0;
  let alive = true;
  let srcNode = null;

  loadAmbientBuffer(ctx, key).then(buf => {
    if (!alive || !buf || ctx.state === "closed") return;
    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.playbackRate.value = 1;
      src.connect(out);
      src.start(ctx.currentTime, Math.random() * Math.max(0.1, buf.duration * 0.5));
      srcNode = src;
    } catch {}
  });

  return {
    setLevel(lvl) {
      currentLevel = clamp01(lvl);
      const t = ctx.currentTime;
      out.gain.cancelScheduledValues(t);
      out.gain.setTargetAtTime(Math.max(0.0001, currentLevel), t, 0.28);
    },
    stop() {
      alive = false;
      try { srcNode?.stop?.(); } catch {}
      try { srcNode?.disconnect?.(); } catch {}
      srcNode = null;
      try { out.disconnect(); } catch {}
    }
  };
}

/* -------------------------------------------------------------------------- */
/*  Звук предчувствия ведьмачьего медальона (из реальной записи)              */
/* -------------------------------------------------------------------------- */

/** Проиграть звук ведьмачьего медальона при предчувствии. */
export function playMedallionHum(_threat = "monster", _intensity = "med") {
  try {
    if (!soundsOn("ui-will")) return;
    playSound("medallion-hum");
  } catch {}
}

/* -------------------------------------------------------------------------- */
/*  Синглтон ambientEngine                                                    */
/* -------------------------------------------------------------------------- */

const PILL_ID = "vd-ambient-pill";

class AmbientEngine {
  #ctx = null;
  #masterGain = null;
  #limiter = null;
  #layers = new Map(); // key -> { setLevel, stop }
  #fadeTimers = new Map(); // timerId -> fading layer instance
  #stopTimer = null;
  #unlockArmed = false;
  #hooksBound = false;
  #state = {
    playing: false,
    master: 0.55,
    layers: normalizeAmbientLayers({}),
    label: "",
    groupName: "",
    preset: "silence",
    localMuted: readLocalMute(),
    localVolume: readLocalVol()
  };

  #ensureGraph() {
    const ctx = getAudioContext();
    if (!ctx) return null;
    if (this.#ctx !== ctx) {
      this.#teardownNodes({ releaseGraph: true });
      this.#ctx = ctx;
      activeEngineCtx = ctx;
      this.#masterGain = ctx.createGain();
      this.#masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);
      this.#limiter = ctx.createDynamicsCompressor();
      this.#limiter.threshold.value = -10;
      this.#limiter.knee.value = 12;
      this.#limiter.ratio.value = 4;
      this.#limiter.attack.value = 0.01;
      this.#limiter.release.value = 0.2;
      this.#masterGain.connect(this.#limiter);
      this.#limiter.connect(ctx.destination);
    }
    this.#bindFoundryHook();
    return ctx;
  }

  #bindFoundryHook() {
    if (this.#hooksBound || !globalThis.Hooks?.on) return;
    this.#hooksBound = true;
    Hooks.on("updateSetting", s => {
      if (s?.key === "core.globalAmbientVolume") this.#updateMasterGain();
    });
  }

  #armAutoplayUnlock(ctx) {
    if (!ctx || ctx.state !== "suspended") return;
    ctx.resume().then(() => this.#refreshPill()).catch(() => {});
    if (this.#unlockArmed) return;
    this.#unlockArmed = true;
    const unlock = () => {
      this.#unlockArmed = false;
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      if (this.#ctx?.state === "suspended") {
        this.#ctx.resume().then(() => {
          this.#updateMasterGain();
          this.#refreshPill();
        }).catch(() => {});
      }
    };
    window.addEventListener("pointerdown", unlock, { once: true, capture: true });
    window.addEventListener("keydown", unlock, { once: true, capture: true });
  }

  #effectiveGain() {
    if (!this.#state.playing || this.#state.localMuted) return 0.0001;
    const raw = foundryAmbientVolume() * this.#state.master * this.#state.localVolume;
    return Math.max(0.0001, Math.min(1, raw));
  }

  #updateMasterGain(tc = 0.25) {
    if (!this.#ctx || !this.#masterGain) return;
    const t = this.#ctx.currentTime;
    this.#masterGain.gain.cancelScheduledValues(t);
    this.#masterGain.gain.setTargetAtTime(this.#effectiveGain(), t, tc);
  }

  #teardownNodes({ releaseGraph = false } = {}) {
    for (const [tid, fading] of this.#fadeTimers) {
      clearTimeout(tid);
      try { fading.stop(); } catch {}
    }
    this.#fadeTimers.clear();
    for (const layer of this.#layers.values()) {
      try { layer.stop(); } catch {}
    }
    this.#layers.clear();
    if (releaseGraph) {
      try { this.#masterGain?.disconnect(); } catch {}
      try { this.#limiter?.disconnect(); } catch {}
      const prev = this.#ctx;
      this.#masterGain = null;
      this.#limiter = null;
      this.#ctx = null;
      if (activeEngineCtx === prev) activeEngineCtx = null;
      if (prev && prev === fallbackCtx) closeFallbackContext(prev);
    }
  }

  #refreshPill() {
    if (this.#state.playing && this.#hasActiveSound()) mountAmbientPill();
    else unmountAmbientPill();
  }

  #hasActiveSound() {
    return Object.values(this.#state.layers).some(v => v > 0.005);
  }

  /** Применить новое состояние эмбиента на клиенте с плавным кроссфейдом. */
  applyState({ playing = false, master = 0.55, layers = {}, label = "", groupName = "", preset = "" } = {}) {
    if (this.#stopTimer) {
      clearTimeout(this.#stopTimer);
      this.#stopTimer = null;
    }
    const cleanLayers = normalizeAmbientLayers(layers);
    const hasSound = Object.values(cleanLayers).some(v => v > 0.005);
    const shouldPlay = Boolean(playing) && hasSound;

    this.#state.master = clamp01(master);
    this.#state.layers = cleanLayers;
    this.#state.preset = String(preset ?? "");
    this.#state.label = String(label ?? "").trim()
      || AMBIENT_PRESETS[this.#state.preset]?.label
      || "Свой микс";
    this.#state.groupName = String(groupName ?? "").trim();

    if (!shouldPlay) {
      return this.stop();
    }

    this.#state.playing = true;
    const ctx = this.#ensureGraph();
    if (ctx) {
      this.#armAutoplayUnlock(ctx);
      for (const k of AMBIENT_LAYER_KEYS) {
        const lvl = cleanLayers[k];
        if (lvl > 0.005) {
          let inst = this.#layers.get(k);
          if (!inst) {
            inst = buildLayer(ctx, this.#masterGain, k);
            this.#layers.set(k, inst);
          }
          inst.setLevel(lvl);
        } else if (this.#layers.has(k)) {
          const old = this.#layers.get(k);
          old.setLevel(0);
          this.#layers.delete(k);
          const tid = setTimeout(() => {
            this.#fadeTimers.delete(tid);
            try { old.stop(); } catch {}
          }, 650);
          this.#fadeTimers.set(tid, old);
        }
      }
      this.#updateMasterGain(0.32);
    }
    this.#refreshPill();
    return this.getState();
  }

  /** Плавно остановить весь эмбиент на этом клиенте. */
  stop() {
    this.#state.playing = false;
    if (this.#stopTimer) {
      clearTimeout(this.#stopTimer);
      this.#stopTimer = null;
    }
    if (this.#ctx && this.#masterGain) {
      this.#updateMasterGain(0.18);
      this.#stopTimer = setTimeout(() => {
        this.#stopTimer = null;
        if (!this.#state.playing) this.#teardownNodes({ releaseGraph: true });
      }, 700);
    } else {
      this.#teardownNodes({ releaseGraph: true });
    }
    unmountAmbientPill();
    return this.getState();
  }

  /** Локально заглушить/включить звук эмбиента только у этого игрока. */
  setLocalMute(muted) {
    this.#state.localMuted = Boolean(muted);
    try { globalThis.localStorage?.setItem(LS_MUTE_KEY, this.#state.localMuted ? "1" : "0"); } catch {}
    if (!this.#state.localMuted && this.#ctx?.state === "suspended") {
      this.#ctx.resume().catch(() => {});
    }
    this.#updateMasterGain(0.14);
    this.#refreshPill();
    return this.#state.localMuted;
  }

  /** Локальная громкость эмбиента (0…1) у этого игрока. */
  setLocalVolume(v) {
    this.#state.localVolume = clamp01(v);
    try { globalThis.localStorage?.setItem(LS_VOL_KEY, String(Math.round(this.#state.localVolume * 100) / 100)); } catch {}
    if (this.#state.localVolume > 0 && this.#state.localMuted) {
      this.#state.localMuted = false;
      try { globalThis.localStorage?.setItem(LS_MUTE_KEY, "0"); } catch {}
    }
    if (this.#ctx?.state === "suspended") this.#ctx.resume().catch(() => {});
    this.#updateMasterGain(0.10);
    this.#refreshPill();
    return this.#state.localVolume;
  }

  /** Разбудить AudioContext по клику пользователя. */
  resumeAudio() {
    if (this.#ctx?.state === "suspended") {
      return this.#ctx.resume().then(() => {
        this.#updateMasterGain(0.15);
        this.#refreshPill();
      }).catch(() => {});
    }
    return Promise.resolve();
  }

  /** Текущее состояние движка (безопасная копия). */
  getState() {
    return {
      playing: this.#state.playing,
      master: this.#state.master,
      layers: { ...this.#state.layers },
      label: this.#state.label,
      groupName: this.#state.groupName,
      preset: this.#state.preset,
      localMuted: this.#state.localMuted,
      localVolume: this.#state.localVolume,
      suspended: Boolean(this.#ctx && this.#ctx.state === "suspended")
    };
  }
}

export const ambientEngine = new AmbientEngine();

globalThis.addEventListener?.("beforeunload", () => {
  try { ambientEngine.stop(); } catch {}
  closeFallbackContext();
}, { once: true });

/* -------------------------------------------------------------------------- */
/*  Компактная клиентская пилюля громкости эмбиента (#vd-ambient-pill)        */
/* -------------------------------------------------------------------------- */

function updatePillPosition(el) {
  if (!el) return;
  const players = document.getElementById("players");
  const h = players ? Math.round(players.getBoundingClientRect().height) : 0;
  el.style.bottom = `${Math.max(58, h + 22)}px`;
}

/** Смонтировать или обновить клиентскую пилюлю активного эмбиента. */
export function mountAmbientPill() {
  const st = ambientEngine.getState();
  if (!st.playing) {
    unmountAmbientPill();
    return null;
  }
  let el = document.getElementById(PILL_ID);
  if (!el) {
    el = document.createElement("aside");
    el.id = PILL_ID;
    el.className = "vd-amb-pill";
    el.setAttribute("aria-label", "Эмбиент сцены");
    el.innerHTML = `
      <span class="vd-amb-wave" aria-hidden="true"><i></i><i></i><i></i></span>
      <div class="vd-amb-meta">
        <span class="vd-amb-lbl"></span>
        <span class="vd-amb-grp" hidden></span>
      </div>
      <button type="button" class="vd-amb-unlock" hidden title="Нажмите, чтобы разрешить звук в браузере">
        <i class="fa-solid fa-play"></i>
      </button>
      <button type="button" class="vd-amb-mute" aria-label="Заглушить эмбиент у себя" title="Заглушить / включить эмбиент у себя">
        <i class="fa-solid fa-volume-high"></i>
      </button>
      <input type="range" class="vd-amb-vol" min="0" max="100" step="1" aria-label="Локальная громкость эмбиента" title="Ваша громкость эмбиента">
    `;
    const unlockBtn = el.querySelector(".vd-amb-unlock");
    const muteBtn = el.querySelector(".vd-amb-mute");
    const volInp = el.querySelector(".vd-amb-vol");

    unlockBtn?.addEventListener("click", () => ambientEngine.resumeAudio());
    muteBtn?.addEventListener("click", () => {
      const cur = ambientEngine.getState();
      ambientEngine.setLocalMute(!cur.localMuted);
    });
    volInp?.addEventListener("input", ev => {
      const pct = Math.max(0, Math.min(100, Number(ev.currentTarget.value) || 0));
      ambientEngine.setLocalVolume(pct / 100);
    });
    document.body.append(el);
  }

  const lblEl = el.querySelector(".vd-amb-lbl");
  const grpEl = el.querySelector(".vd-amb-grp");
  const unlockBtn = el.querySelector(".vd-amb-unlock");
  const muteIcon = el.querySelector(".vd-amb-mute i");
  const volInp = el.querySelector(".vd-amb-vol");

  if (lblEl) lblEl.textContent = st.label || "Эмбиент";
  if (grpEl) {
    const showGrp = Boolean(st.groupName && st.groupName !== "Все игроки");
    grpEl.textContent = showGrp ? st.groupName : "";
    grpEl.hidden = !showGrp;
  }
  if (unlockBtn) unlockBtn.hidden = !st.suspended;
  el.classList.toggle("is-muted", st.localMuted);
  el.classList.toggle("is-suspended", st.suspended);
  if (muteIcon) {
    muteIcon.className = st.localMuted
      ? "fa-solid fa-volume-xmark"
      : (st.localVolume < 0.45 ? "fa-solid fa-volume-low" : "fa-solid fa-volume-high");
  }
  if (volInp && document.activeElement !== volInp) {
    volInp.value = String(Math.round(st.localVolume * 100));
  }
  updatePillPosition(el);
  return el;
}

/** Убрать клиентскую пилюлю эмбиента с экрана. */
export function unmountAmbientPill() {
  document.getElementById(PILL_ID)?.remove();
}
