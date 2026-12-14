// Процедурный многослойный Web Audio движок эмбиента для «Режиссёра атмосферы».
// Нулевые внешние аудиофайлы: все 9 слоёв синтезируются в реальном времени через Web Audio API
// с плавными кроссфейдами (setTargetAtTime), мягким лимитером, защитой от автоплея и
// компактной клиентской пилюлей локальной громкости (#vd-ambient-pill).

import { soundsOn } from "./sounds.mjs";
import { setting } from "../util.mjs";

const LS_VOL_KEY = "vedmak.ambientLocalVol";
const LS_MUTE_KEY = "vedmak.ambientLocalMute";

/** 9 процедурных слоёв эмбиента Континента. */
export const AMBIENT_LAYERS = [
  { key: "rain",   label: "Дождь",          icon: "fa-cloud-rain",      hint: "Мягкая завеса дождя и редкие капли по крыше" },
  { key: "storm",  label: "Гроза",          icon: "fa-cloud-bolt",      hint: "Ливень, низкий гул бури и далёкие раскаты грома" },
  { key: "wind",   label: "Ветер",          icon: "fa-wind",            hint: "Порывы северного ветра в кронах и башнях" },
  { key: "fire",   label: "Костёр / Очаг",  icon: "fa-fire",            hint: "Тёплый ровный жар очага и треск сухих поленьев" },
  { key: "tavern", label: "Корчма",         icon: "fa-beer-mug-empty",  hint: "Приглушённый гул зала, редкий звон кружек и скрип дерева" },
  { key: "swamp",  label: "Болота Велена",  icon: "fa-frog",            hint: "Сырой воздух топей, далёкие сверчки и редкие лягушки" },
  { key: "crypt",  label: "Склеп / Руины",  icon: "fa-skull",           hint: "Низкий каменный гул подземелья и эхо редких капель" },
  { key: "sea",    label: "Море Скеллиге",  icon: "fa-water",           hint: "Мерный накат прибоя, шипение пены и глубокий отлив" },
  { key: "night",  label: "Ночной лес",     icon: "fa-moon",            hint: "Прохладный ночной ветер, стрекот и редкий крик совы" }
];

export const AMBIENT_LAYER_KEYS = AMBIENT_LAYERS.map(l => l.key);

/** 8 готовых ведьмачьих пресетов эмбиента. */
export const AMBIENT_PRESETS = {
  velenSwamp: {
    key: "velenSwamp",
    label: "Веленское болото",
    short: "Болото",
    icon: "fa-frog",
    master: 0.58,
    layers: { rain: 0.20, storm: 0, wind: 0.28, fire: 0, tavern: 0, swamp: 0.74, crypt: 0.08, sea: 0, night: 0.34 }
  },
  noisyTavern: {
    key: "noisyTavern",
    label: "Шумная корчма",
    short: "Корчма",
    icon: "fa-beer-mug-empty",
    master: 0.56,
    layers: { rain: 0.14, storm: 0, wind: 0, fire: 0.48, tavern: 0.78, swamp: 0, crypt: 0, sea: 0, night: 0 }
  },
  campfireNight: {
    key: "campfireNight",
    label: "Ночной привал у костра",
    short: "Привал",
    icon: "fa-fire",
    master: 0.55,
    layers: { rain: 0, storm: 0, wind: 0.22, fire: 0.78, tavern: 0, swamp: 0, crypt: 0, sea: 0, night: 0.52 }
  },
  skelligeStorm: {
    key: "skelligeStorm",
    label: "Шторм на Скеллиге",
    short: "Шторм",
    icon: "fa-cloud-bolt",
    master: 0.60,
    layers: { rain: 0.44, storm: 0.76, wind: 0.68, fire: 0, tavern: 0, swamp: 0, crypt: 0, sea: 0.78, night: 0 }
  },
  ancientCrypt: {
    key: "ancientCrypt",
    label: "Древний склеп",
    short: "Склеп",
    icon: "fa-skull",
    master: 0.58,
    layers: { rain: 0, storm: 0, wind: 0.26, fire: 0, tavern: 0, swamp: 0, crypt: 0.82, sea: 0, night: 0 }
  },
  rainyNovigrad: {
    key: "rainyNovigrad",
    label: "Дождливый Новиград",
    short: "Новиград",
    icon: "fa-cloud-rain",
    master: 0.55,
    layers: { rain: 0.76, storm: 0.18, wind: 0.30, fire: 0, tavern: 0.22, swamp: 0, crypt: 0, sea: 0.18, night: 0 }
  },
  dawnRoad: {
    key: "dawnRoad",
    label: "Тракт на рассвете",
    short: "Тракт",
    icon: "fa-sun",
    master: 0.50,
    layers: { rain: 0, storm: 0, wind: 0.42, fire: 0.12, tavern: 0, swamp: 0, crypt: 0, sea: 0, night: 0.24 }
  },
  silence: {
    key: "silence",
    label: "Тишина",
    short: "Тишина",
    icon: "fa-volume-xmark",
    master: 0.55,
    layers: { rain: 0, storm: 0, wind: 0, fire: 0, tavern: 0, swamp: 0, crypt: 0, sea: 0, night: 0 }
  }
};

const clamp01 = v => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
};

/** Привести карту уровней слоёв к полному словарю из 9 ключей (0…1). */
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

function foundryInterfaceVolume() {
  try {
    const iface = Number(game?.settings?.get("core", "globalInterfaceVolume") ?? 0.5);
    const own = Number(setting("fxVolume", 0.7));
    return Math.max(0, Math.min(1, (Number.isFinite(iface) ? iface : 0.5) * (Number.isFinite(own) ? own : 0.7)));
  } catch {}
  return 0.35;
}

/* -------------------------------------------------------------------------- */
/*  Аудиоконтекст и бесшовные буферы шума                                     */
/* -------------------------------------------------------------------------- */

let fallbackCtx = null;
let activeEngineCtx = null;
const NOISE_CACHE = new WeakMap();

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

/** Сгладить шов цикла буфера косинусным кроссфейдом (0 щелчков при loop = true). */
function crossfadeLoop(buf, fadeSec = 0.22) {
  const fade = Math.min(Math.floor(buf.sampleRate * fadeSec), Math.floor(buf.length / 4));
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    const n = d.length;
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      const a = Math.sin(t * Math.PI * 0.5);
      const b = Math.cos(t * Math.PI * 0.5);
      d[i] = d[i] * a + d[n - fade + i] * b;
    }
    // Плавно сводим хвост к началу для точного стыка
    const tailFade = Math.min(fade, 1024);
    for (let i = 0; i < tailFade; i++) {
      const t = i / tailFade;
      d[n - tailFade + i] = d[n - tailFade + i] * (1 - t) + d[i] * t;
    }
  }
  return buf;
}

function getNoiseBuffers(ctx) {
  if (NOISE_CACHE.has(ctx)) return NOISE_CACHE.get(ctx);
  const sr = ctx.sampleRate || 44100;

  // 1. Стерео розовый шум (фильтр Пола Келлета, 4 с)
  const pinkLen = Math.ceil(sr * 4);
  const pink = ctx.createBuffer(2, pinkLen, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = pink.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < pinkLen; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.052;
      b6 = w * 0.115926;
    }
  }
  crossfadeLoop(pink, 0.25);

  // 2. Стерео коричневый шум (4 с)
  const brownLen = Math.ceil(sr * 4);
  const brown = ctx.createBuffer(2, brownLen, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = brown.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < brownLen; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.024 * w) / 1.024;
      d[i] = Math.max(-1, Math.min(1, last * 2.8));
    }
  }
  crossfadeLoop(brown, 0.25);

  // 3. Короткий моно белый шум для искр/всплесков (1.5 с)
  const whiteLen = Math.ceil(sr * 1.5);
  const white = ctx.createBuffer(1, whiteLen, sr);
  const wd = white.getChannelData(0);
  for (let i = 0; i < whiteLen; i++) wd[i] = Math.random() * 2 - 1;

  const pack = { pink, brown, white };
  NOISE_CACHE.set(ctx, pack);
  return pack;
}

function makeLoopSource(ctx, buffer, rate = 1) {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.playbackRate.value = rate;
  return src;
}

function makePan(ctx, pan = 0) {
  if (typeof ctx.createStereoPanner === "function") {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    return p;
  }
  const g = ctx.createGain();
  g.gain.value = 1;
  return g;
}

/** Создать управляемый слой эмбиента: обёртка следит за таймерами и остановкой узлов. */
function buildLayer(ctx, dest, key, noises) {
  const out = ctx.createGain();
  out.gain.setValueAtTime(0.0001, ctx.currentTime);
  out.connect(dest);

  const stoppers = [];
  const timers = new Set();
  let currentLevel = 0;
  let alive = true;

  const trackNode = n => {
    stoppers.push(() => {
      try { if (typeof n.stop === "function") n.stop(); } catch {}
      try { n.disconnect(); } catch {}
    });
    return n;
  };

  const scheduleEvent = (minMs, maxMs, fn) => {
    const loop = () => {
      if (!alive) return;
      const delay = minMs + Math.random() * Math.max(20, maxMs - minMs);
      const id = setTimeout(() => {
        timers.delete(id);
        if (!alive) return;
        try {
          if (currentLevel > 0.02 && ctx.state === "running") fn(currentLevel);
        } catch {}
        if (alive) loop();
      }, delay);
      timers.add(id);
    };
    loop();
  };

  // --- Рецепты 9 процедурных слоёв ---
  if (key === "rain") {
    const src = trackNode(makeLoopSource(ctx, noises.pink, 1.0));
    const hp = trackNode(ctx.createBiquadFilter());
    hp.type = "highpass"; hp.frequency.value = 380;
    const bp = trackNode(ctx.createBiquadFilter());
    bp.type = "bandpass"; bp.frequency.value = 1850; bp.Q.value = 0.55;
    const lp = trackNode(ctx.createBiquadFilter());
    lp.type = "lowpass"; lp.frequency.value = 5400;
    const bedGain = trackNode(ctx.createGain());
    bedGain.gain.value = 0.62;
    src.connect(hp); hp.connect(bp); bp.connect(lp); lp.connect(bedGain); bedGain.connect(out);
    src.start();

    scheduleEvent(190, 580, lvl => {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const pan = makePan(ctx, (Math.random() - 0.5) * 1.4);
      const f0 = 1500 + Math.random() * 1900;
      osc.type = "sine";
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f0 * 0.65, now + 0.028);
      const peak = (0.015 + Math.random() * 0.025) * (0.4 + 0.6 * lvl);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(peak, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
      osc.connect(g); g.connect(pan); pan.connect(out);
      osc.start(now); osc.stop(now + 0.04);
    });
  } else if (key === "storm") {
    const rainSrc = trackNode(makeLoopSource(ctx, noises.pink, 0.92));
    const bp = trackNode(ctx.createBiquadFilter());
    bp.type = "bandpass"; bp.frequency.value = 1050; bp.Q.value = 0.45;
    const gRain = trackNode(ctx.createGain()); gRain.gain.value = 0.52;
    rainSrc.connect(bp); bp.connect(gRain); gRain.connect(out);
    rainSrc.start();

    const lowSrc = trackNode(makeLoopSource(ctx, noises.brown, 0.85));
    const lp = trackNode(ctx.createBiquadFilter());
    lp.type = "lowpass"; lp.frequency.value = 240;
    const gLow = trackNode(ctx.createGain()); gLow.gain.value = 0.46;
    lowSrc.connect(lp); lp.connect(gLow); gLow.connect(out);
    lowSrc.start();

    // Далёкие раскаты грома
    scheduleEvent(5800, 14500, lvl => {
      const now = ctx.currentTime;
      const boom = (delay, peak, dur) => {
        const s = ctx.createBufferSource();
        s.buffer = noises.brown; s.loop = true;
        const flt = ctx.createBiquadFilter();
        flt.type = "lowpass";
        flt.frequency.setValueAtTime(160 + Math.random() * 70, now + delay);
        flt.frequency.exponentialRampToValueAtTime(52, now + delay + dur);
        flt.Q.value = 2.4;
        const g = ctx.createGain();
        const pan = makePan(ctx, (Math.random() - 0.5) * 1.1);
        g.gain.setValueAtTime(0.0001, now + delay);
        g.gain.linearRampToValueAtTime(peak * (0.45 + 0.55 * lvl), now + delay + 0.28 + Math.random() * 0.35);
        g.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
        s.connect(flt); flt.connect(g); g.connect(pan); pan.connect(out);
        s.start(now + delay, Math.random() * 2);
        s.stop(now + delay + dur + 0.1);
      };
      boom(0, 0.58, 3.4 + Math.random() * 1.6);
      if (Math.random() < 0.72) boom(0.9 + Math.random() * 0.8, 0.36, 2.8 + Math.random() * 1.4);
    });
  } else if (key === "wind") {
    const src = trackNode(makeLoopSource(ctx, noises.pink, 0.96));
    const bp1 = trackNode(ctx.createBiquadFilter());
    bp1.type = "bandpass"; bp1.frequency.value = 340; bp1.Q.value = 3.1;
    const bp2 = trackNode(ctx.createBiquadFilter());
    bp2.type = "bandpass"; bp2.frequency.value = 640; bp2.Q.value = 2.6;

    const lfo1 = trackNode(ctx.createOscillator());
    lfo1.type = "sine"; lfo1.frequency.value = 0.075;
    const lfo1G = trackNode(ctx.createGain()); lfo1G.gain.value = 165;
    lfo1.connect(lfo1G); lfo1G.connect(bp1.frequency);

    const lfo2 = trackNode(ctx.createOscillator());
    lfo2.type = "sine"; lfo2.frequency.value = 0.115;
    const lfo2G = trackNode(ctx.createGain()); lfo2G.gain.value = 210;
    lfo2.connect(lfo2G); lfo2G.connect(bp2.frequency);

    const breathe = trackNode(ctx.createGain());
    breathe.gain.value = 0.56;
    const lfoA = trackNode(ctx.createOscillator());
    lfoA.type = "sine"; lfoA.frequency.value = 0.09;
    const lfoAG = trackNode(ctx.createGain()); lfoAG.gain.value = 0.22;
    lfoA.connect(lfoAG); lfoAG.connect(breathe.gain);

    src.connect(bp1); src.connect(bp2);
    bp1.connect(breathe); bp2.connect(breathe);
    breathe.connect(out);
    src.start(); lfo1.start(); lfo2.start(); lfoA.start();
  } else if (key === "fire") {
    const src = trackNode(makeLoopSource(ctx, noises.brown, 0.95));
    const lp = trackNode(ctx.createBiquadFilter());
    lp.type = "lowpass"; lp.frequency.value = 185;
    const flicker = trackNode(ctx.createGain());
    flicker.gain.value = 0.62;
    const lfo = trackNode(ctx.createOscillator());
    lfo.type = "sine"; lfo.frequency.value = 1.65;
    const lfoG = trackNode(ctx.createGain()); lfoG.gain.value = 0.11;
    lfo.connect(lfoG); lfoG.connect(flicker.gain);
    src.connect(lp); lp.connect(flicker); flicker.connect(out);
    src.start(); lfo.start();

    // Треск поленьев и искр
    scheduleEvent(110, 440, lvl => {
      const now = ctx.currentTime;
      const snap = (offset, amp) => {
        const s = ctx.createBufferSource();
        s.buffer = noises.white;
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = 2200 + Math.random() * 3400;
        bp.Q.value = 1.8;
        const g = ctx.createGain();
        const dur = 0.009 + Math.random() * 0.016;
        const pan = makePan(ctx, (Math.random() - 0.5) * 0.8);
        g.gain.setValueAtTime(0.0001, now + offset);
        g.gain.exponentialRampToValueAtTime(amp * (0.4 + 0.6 * lvl), now + offset + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
        s.connect(bp); bp.connect(g); g.connect(pan); pan.connect(out);
        s.start(now + offset, Math.random() * 1.1, dur + 0.01);
      };
      snap(0, 0.14 + Math.random() * 0.16);
      if (Math.random() < 0.35) snap(0.025 + Math.random() * 0.04, 0.09 + Math.random() * 0.1);
    });
  } else if (key === "tavern") {
    const src = trackNode(makeLoopSource(ctx, noises.pink, 0.88));
    const bp = trackNode(ctx.createBiquadFilter());
    bp.type = "bandpass"; bp.frequency.value = 430; bp.Q.value = 0.72;
    const lp = trackNode(ctx.createBiquadFilter());
    lp.type = "lowpass"; lp.frequency.value = 1320;
    const gBed = trackNode(ctx.createGain()); gBed.gain.value = 0.50;
    const lfo = trackNode(ctx.createOscillator());
    lfo.type = "sine"; lfo.frequency.value = 0.18;
    const lfoG = trackNode(ctx.createGain()); lfoG.gain.value = 0.08;
    lfo.connect(lfoG); lfoG.connect(gBed.gain);
    src.connect(bp); bp.connect(lp); lp.connect(gBed); gBed.connect(out);
    src.start(); lfo.start();

    // Приглушённые волны разговоров, стук кружек, скрип дерева
    scheduleEvent(1150, 3200, lvl => {
      const now = ctx.currentTime;
      const roll = Math.random();
      if (roll < 0.68) {
        // Волна приглушённых голосов (формантный шум)
        const s = ctx.createBufferSource();
        s.buffer = noises.pink; s.loop = true;
        const f = ctx.createBiquadFilter();
        f.type = "bandpass"; f.frequency.value = 310 + Math.random() * 440; f.Q.value = 2.6;
        const g = ctx.createGain();
        const dur = 0.42 + Math.random() * 0.55;
        const pan = makePan(ctx, (Math.random() - 0.5) * 1.3);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime((0.14 + Math.random() * 0.12) * lvl, now + dur * 0.35);
        g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        s.connect(f); f.connect(g); g.connect(pan); pan.connect(out);
        s.start(now, Math.random() * 2.5); s.stop(now + dur + 0.05);
      } else if (roll < 0.86) {
        // Стук деревянной кружки о стол
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const pan = makePan(ctx, (Math.random() - 0.5) * 1.1);
        osc.type = "triangle";
        osc.frequency.setValueAtTime(130 + Math.random() * 35, now);
        osc.frequency.exponentialRampToValueAtTime(62, now + 0.075);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(0.11 * lvl, now + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
        osc.connect(g); g.connect(pan); pan.connect(out);
        osc.start(now); osc.stop(now + 0.1);
      } else {
        // Лёгкий звон стекла/олова вдалеке
        for (const freq of [1840 + Math.random() * 140, 2460 + Math.random() * 160]) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          const pan = makePan(ctx, (Math.random() - 0.5) * 1.2);
          osc.type = "sine"; osc.frequency.value = freq;
          g.gain.setValueAtTime(0.0001, now);
          g.gain.exponentialRampToValueAtTime(0.022 * lvl, now + 0.004);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
          osc.connect(g); g.connect(pan); pan.connect(out);
          osc.start(now); osc.stop(now + 0.14);
        }
      }
    });
  } else if (key === "swamp") {
    const src = trackNode(makeLoopSource(ctx, noises.brown, 0.82));
    const bp = trackNode(ctx.createBiquadFilter());
    bp.type = "bandpass"; bp.frequency.value = 220; bp.Q.value = 0.8;
    const lp = trackNode(ctx.createBiquadFilter());
    lp.type = "lowpass"; lp.frequency.value = 520;
    const gBed = trackNode(ctx.createGain()); gBed.gain.value = 0.48;
    src.connect(bp); bp.connect(lp); lp.connect(gBed); gBed.connect(out);
    src.start();

    scheduleEvent(1400, 4000, lvl => {
      const now = ctx.currentTime;
      const pan = makePan(ctx, (Math.random() - 0.5) * 1.5);
      if (Math.random() < 0.58) {
        // Сверчок (3–4 коротких трели)
        const base = 4050 + Math.random() * 480;
        const count = 3 + Math.floor(Math.random() * 3);
        for (let i = 0; i < count; i++) {
          const t0 = now + i * 0.052;
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = "sine"; osc.frequency.value = base;
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.exponentialRampToValueAtTime(0.024 * lvl, t0 + 0.008);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.032);
          osc.connect(g); g.connect(pan); pan.connect(out);
          osc.start(t0); osc.stop(t0 + 0.04);
        }
      } else {
        // Болотная лягушка (2 низких гортанных кваканья)
        const base = 155 + Math.random() * 45;
        for (let i = 0; i < 2; i++) {
          const t0 = now + i * 0.26;
          const osc = ctx.createOscillator();
          const f = ctx.createBiquadFilter();
          const g = ctx.createGain();
          osc.type = "sawtooth";
          osc.frequency.setValueAtTime(base, t0);
          osc.frequency.exponentialRampToValueAtTime(base * 0.78, t0 + 0.14);
          f.type = "bandpass"; f.frequency.value = 340 + Math.random() * 90; f.Q.value = 3.2;
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.exponentialRampToValueAtTime(0.065 * lvl, t0 + 0.03);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
          osc.connect(f); f.connect(g); g.connect(pan); pan.connect(out);
          osc.start(t0); osc.stop(t0 + 0.18);
        }
      }
    });
  } else if (key === "crypt") {
    // Низкий каменный гармонический гул + слабый сквозняк
    const o1 = trackNode(ctx.createOscillator());
    const o2 = trackNode(ctx.createOscillator());
    const o3 = trackNode(ctx.createOscillator());
    o1.type = "sine"; o1.frequency.value = 55;
    o2.type = "triangle"; o2.frequency.value = 82.41;
    o3.type = "sine"; o3.frequency.value = 110.5;
    const lp = trackNode(ctx.createBiquadFilter());
    lp.type = "lowpass"; lp.frequency.value = 240;
    const droneG = trackNode(ctx.createGain());
    droneG.gain.value = 0.22;
    const lfo = trackNode(ctx.createOscillator());
    lfo.type = "sine"; lfo.frequency.value = 0.055;
    const lfoG = trackNode(ctx.createGain()); lfoG.gain.value = 0.07;
    lfo.connect(lfoG); lfoG.connect(droneG.gain);

    const g1 = trackNode(ctx.createGain()); g1.gain.value = 0.55;
    const g2 = trackNode(ctx.createGain()); g2.gain.value = 0.30;
    const g3 = trackNode(ctx.createGain()); g3.gain.value = 0.16;
    o1.connect(g1); o2.connect(g2); o3.connect(g3);
    g1.connect(lp); g2.connect(lp); g3.connect(lp);
    lp.connect(droneG); droneG.connect(out);

    const draft = trackNode(makeLoopSource(ctx, noises.pink, 0.78));
    const bp = trackNode(ctx.createBiquadFilter());
    bp.type = "bandpass"; bp.frequency.value = 460; bp.Q.value = 2.1;
    const gDraft = trackNode(ctx.createGain()); gDraft.gain.value = 0.18;
    draft.connect(bp); bp.connect(gDraft); gDraft.connect(out);
    o1.start(); o2.start(); o3.start(); lfo.start(); draft.start();

    // Эхо капель воды в склепе
    scheduleEvent(2200, 6200, lvl => {
      const now = ctx.currentTime;
      const pan = makePan(ctx, (Math.random() - 0.5) * 1.2);
      const base = 760 + Math.random() * 440;
      const drop = (delay, amp, lpCut) => {
        const osc = ctx.createOscillator();
        const flt = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(base, now + delay);
        osc.frequency.exponentialRampToValueAtTime(base * 1.75, now + delay + 0.036);
        flt.type = "lowpass"; flt.frequency.value = lpCut;
        g.gain.setValueAtTime(0.0001, now + delay);
        g.gain.exponentialRampToValueAtTime(amp * lvl, now + delay + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.055);
        osc.connect(flt); flt.connect(g); g.connect(pan); pan.connect(out);
        osc.start(now + delay); osc.stop(now + delay + 0.07);
      };
      drop(0, 0.095, 2800);
      drop(0.24, 0.042, 1600);
      drop(0.51, 0.018, 1000);
    });
  } else if (key === "sea") {
    const surfSrc = trackNode(makeLoopSource(ctx, noises.pink, 0.94));
    const lp = trackNode(ctx.createBiquadFilter());
    lp.type = "lowpass"; lp.frequency.value = 820; lp.Q.value = 0.7;
    const swell = trackNode(ctx.createGain());
    swell.gain.value = 0.42;

    const lfo = trackNode(ctx.createOscillator());
    lfo.type = "sine"; lfo.frequency.value = 0.11;
    const lfoF = trackNode(ctx.createGain()); lfoF.gain.value = 620;
    const lfoG = trackNode(ctx.createGain()); lfoG.gain.value = 0.24;
    lfo.connect(lfoF); lfoF.connect(lp.frequency);
    lfo.connect(lfoG); lfoG.connect(swell.gain);

    surfSrc.connect(lp); lp.connect(swell); swell.connect(out);

    const underSrc = trackNode(makeLoopSource(ctx, noises.brown, 0.76));
    const underLp = trackNode(ctx.createBiquadFilter());
    underLp.type = "lowpass"; underLp.frequency.value = 145;
    const underG = trackNode(ctx.createGain()); underG.gain.value = 0.34;
    underSrc.connect(underLp); underLp.connect(underG); underG.connect(out);

    surfSrc.start(); underSrc.start(); lfo.start();
  } else if (key === "night") {
    const breeze = trackNode(makeLoopSource(ctx, noises.pink, 0.92));
    const bp = trackNode(ctx.createBiquadFilter());
    bp.type = "bandpass"; bp.frequency.value = 880; bp.Q.value = 1.4;
    const gBreeze = trackNode(ctx.createGain()); gBreeze.gain.value = 0.24;
    const lfo = trackNode(ctx.createOscillator());
    lfo.type = "sine"; lfo.frequency.value = 0.08;
    const lfoG = trackNode(ctx.createGain()); lfoG.gain.value = 0.08;
    lfo.connect(lfoG); lfoG.connect(gBreeze.gain);
    breeze.connect(bp); bp.connect(gBreeze); gBreeze.connect(out);

    // Тонкий ночной стрекот вдалеке
    const shimmer = trackNode(makeLoopSource(ctx, noises.pink, 1.08));
    const sBp = trackNode(ctx.createBiquadFilter());
    sBp.type = "bandpass"; sBp.frequency.value = 4550; sBp.Q.value = 5.5;
    const gShim = trackNode(ctx.createGain()); gShim.gain.value = 0.06;
    const sLfo = trackNode(ctx.createOscillator());
    sLfo.type = "sine"; sLfo.frequency.value = 3.2;
    const sLfoG = trackNode(ctx.createGain()); sLfoG.gain.value = 0.025;
    sLfo.connect(sLfoG); sLfoG.connect(gShim.gain);
    shimmer.connect(sBp); sBp.connect(gShim); gShim.connect(out);
    breeze.start(); shimmer.start(); lfo.start(); sLfo.start();

    // Редкий далёкий крик совы
    scheduleEvent(8500, 19500, lvl => {
      const now = ctx.currentTime;
      const pan = makePan(ctx, (Math.random() - 0.5) * 1.4);
      const hoot = (delay, dur, fStart, fEnd) => {
        const osc = ctx.createOscillator();
        const flt = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(fStart, now + delay);
        osc.frequency.exponentialRampToValueAtTime(fEnd, now + delay + dur);
        flt.type = "lowpass"; flt.frequency.value = 620;
        g.gain.setValueAtTime(0.0001, now + delay);
        g.gain.linearRampToValueAtTime(0.042 * lvl, now + delay + dur * 0.25);
        g.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
        osc.connect(flt); flt.connect(g); g.connect(pan); pan.connect(out);
        osc.start(now + delay); osc.stop(now + delay + dur + 0.05);
      };
      hoot(0, 0.38, 395, 360);
      hoot(0.58, 0.26, 380, 350);
    });
  }

  return {
    setLevel(lvl) {
      currentLevel = clamp01(lvl);
      const t = ctx.currentTime;
      out.gain.cancelScheduledValues(t);
      out.gain.setTargetAtTime(Math.max(0.0001, currentLevel), t, 0.28);
    },
    stop() {
      alive = false;
      for (const id of timers) clearTimeout(id);
      timers.clear();
      for (const fn of stoppers) fn();
      stoppers.length = 0;
      try { out.disconnect(); } catch {}
    }
  };
}

/* -------------------------------------------------------------------------- */
/*  Серебряный звон / вибрация ведьмачьего медальона (процедурный FX)         */
/* -------------------------------------------------------------------------- */

/**
 * Короткая процедурная металлическая вибрация медальона при предчувствии.
 * Уважает настройку звуков системы и громкость интерфейса Foundry.
 */
export function playMedallionHum(threat = "monster", intensity = "med") {
  try {
    if (!soundsOn("ui-will")) return;
    const vol = foundryInterfaceVolume();
    if (vol <= 0.001) return;
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    const mult = intensity === "high" ? 1.15 : intensity === "low" ? 0.65 : 0.9;
    const dur = intensity === "high" ? 1.45 : intensity === "low" ? 0.85 : 1.15;
    const freqs = threat === "magic"
      ? [660, 990, 1480]
      : threat === "curse"
        ? [311, 466, 622]
        : threat === "danger"
          ? [520, 780, 1170]
          : [440, 659, 988];

    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, now);
    bus.gain.linearRampToValueAtTime(0.16 * vol * mult, now + 0.04);
    bus.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    // Лёгкое дрожание (тремоло цепи медальона)
    const trem = ctx.createOscillator();
    const tremG = ctx.createGain();
    trem.type = "sine";
    trem.frequency.value = intensity === "high" ? 19 : intensity === "low" ? 10 : 14;
    tremG.gain.value = 0.05 * vol * mult;
    trem.connect(tremG);
    tremG.connect(bus.gain);
    bus.connect(ctx.destination);

    freqs.forEach((f, idx) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = idx === 0 ? "triangle" : "sine";
      o.frequency.setValueAtTime(f, now);
      o.frequency.exponentialRampToValueAtTime(f * (threat === "curse" ? 0.96 : 1.01), now + dur);
      g.gain.value = idx === 0 ? 0.45 : idx === 1 ? 0.32 : 0.18;
      o.connect(g); g.connect(bus);
      o.start(now); o.stop(now + dur + 0.05);
    });
    trem.start(now); trem.stop(now + dur + 0.05);
    setTimeout(() => { try { bus.disconnect(); } catch {} }, Math.ceil((dur + 0.25) * 1000));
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
      const noises = getNoiseBuffers(ctx);
      for (const k of AMBIENT_LAYER_KEYS) {
        const lvl = cleanLayers[k];
        if (lvl > 0.005) {
          let inst = this.#layers.get(k);
          if (!inst) {
            inst = buildLayer(ctx, this.#masterGain, k, noises);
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
