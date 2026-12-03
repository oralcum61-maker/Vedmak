// Звуки системы (PLAN 4.66 + движок каменного свода из VtM20e):
// Интерфейс, итоги бросков, ход, урон, лечение, кровь, Удача и ярость — живые записи Kenney CC0
// (assets/sounds/, LICENSE-kenney.txt) через WebAudio-свёртку каменного свода (1,1 с) и синтез стука сердца.
// Боевые и магические звуки «Ведьмака» (знаки, луки, замахи, алхимия) идут через тот же движок и кэш.
// Громкость — «Интерфейс» Foundry × клиентская настройка «Громкость звуков»; каждый клиент играет у себя.

import { setting } from "../util.mjs";
import { idle } from "../apps/warmup.mjs";

const PATH = "systems/vedmak/assets/sounds/";

let ac = null;
const context = () => game.audio?.interface?.context ?? (ac ??= new AudioContext());
const pick = list => list[Math.floor(Math.random() * list.length)];
const range = (stem, n) => Array.from({ length: n }, (_, i) => `${stem}-${i + 1}`);

/** Итоговая громкость 0…1; 0 — молчим. */
function masterVolume(key) {
  if (!soundsOn(key)) return 0;
  try {
    const iface = Number(game.settings.get("core", "globalInterfaceVolume") ?? 0.5);
    const own = Number(setting("fxVolume", 0.7));
    return Math.max(0, iface * own);
  } catch {
    return 0;
  }
}

/** Эхо каменного свода: короткий (1,1 с) тёмный хвост — частые щелчки не наслаиваются. Один на контекст. */
const vaults = new WeakMap();
function vault(c) {
  if (vaults.has(c)) return vaults.get(c);
  const len = Math.ceil(c.sampleRate * 1.1);
  const ir = c.createBuffer(2, len, c.sampleRate);
  const fade = c.sampleRate * 0.012;
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const k = i / len;
      const e = 1 - k;
      lp += (Math.random() * 2 - 1 - lp) * (0.5 - 0.42 * k);
      d[i] = lp * e * e * e * (i < fade ? i / fade : 1);
    }
  }
  const conv = c.createConvolver();
  conv.buffer = ir;
  vaults.set(c, conv);
  return conv;
}

/** Тон для стука сердца: частота from → to, огибающая, фильтр нижних частот. */
function tone(c, out, { from, to = from, dur, gain, at = 0, lp = 0 }) {
  const t0 = c.currentTime + at;
  const o = c.createOscillator();
  const g = c.createGain();
  o.frequency.setValueAtTime(from, t0);
  if (to !== from) o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  let node = o;
  if (lp) {
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = lp;
    node.connect(f);
    node = f;
  }
  node.connect(g);
  g.connect(out);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

/** Удар сердца: два глухих толчка «тук-тук». */
function heart(c, out, gain, at = 0) {
  tone(c, out, { from: 62, to: 38, dur: 0.16, gain, at, lp: 160 });
  tone(c, out, { from: 54, to: 34, dur: 0.18, gain: gain * 0.75, at: at + 0.19, lp: 140 });
}

/** Записи: загрузка и декодирование один раз на файл с кэшем браузера и повтором при сетевом сбое. */
const buffers = new Map();
function soundUrl(file) {
  const ver = encodeURIComponent(String(game?.system?.version || "4.12.2"));
  const rel = `${PATH}${file}.ogg?v=${ver}`;
  return globalThis.foundry?.utils?.getRoute ? foundry.utils.getRoute(rel) : `/${rel}`;
}

async function fetchBuffer(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(url, { cache: "force-cache" });
      if (r.ok) return await r.arrayBuffer();
    } catch { /* повтор при кратковременном обрыве Radmin */ }
  }
  return null;
}

function load(c, file) {
  if (!buffers.has(file)) {
    const url = soundUrl(file);
    const p = fetchBuffer(url)
      .then(a => (a ? c.decodeAudioData(a) : null))
      .catch(() => null)
      .then(buf => { if (!buf) buffers.delete(file); return buf; });
    buffers.set(file, p);
  }
  return buffers.get(file);
}

/** Сыграть одну из записей files: громкость gain, задержка at (с), скорость rate, лёгкий разброс высоты. */
function sample(c, out, files, { gain = 1, at = 0, rate = 1, exact = false } = {}) {
  load(c, pick(files)).then(buf => {
    if (!buf) return;
    const s = c.createBufferSource();
    const g = c.createGain();
    s.buffer = buf;
    s.playbackRate.value = exact ? rate : rate * (0.96 + Math.random() * 0.08);
    g.gain.value = gain;
    s.connect(g);
    g.connect(out);
    s.start(c.currentTime + at);
  });
}

const F = {
  click: ["click"],
  blood: range("blood", 3),
  fail: range("fail", 3),
  bell: range("bell", 3),
  botch: range("botch", 3),
  bashing: range("bashing", 3),
  lethal: range("lethal", 2),
  aggravated: range("aggravated", 2),
  heal: range("heal", 3),
  will: range("will", 2)
};

const single = (file, gain, wet = 0.16) => [(c, o) => sample(c, o, [file], { gain }), wet];

/** Рецепты звуков: [генератор(ctx, out), доля эха каменного свода]. */
const RECIPES = {
  // Интерфейс, броски и ход — 1 в 1 из VtM20e (Kenney CC0 + эхо свода)
  "ui-click":   [(c, o) => sample(c, o, F.click, { gain: 0.32, exact: true }), 0.05],
  "ui-turn":    [(c, o) => { sample(c, o, F.bell, { gain: 0.5, rate: 0.8 }); sample(c, o, F.bell, { gain: 0.32, rate: 1.05, at: 0.28 }); }, 0.35],
  "ui-success": [(c, o) => sample(c, o, F.bell, { gain: 0.55 }), 0.30],
  "ui-crit":    [(c, o) => { sample(c, o, F.bell, { gain: 0.55 }); sample(c, o, F.bell, { gain: 0.4, rate: 1.26, at: 0.32 }); }, 0.35],
  "ui-fail":    [(c, o) => sample(c, o, F.fail, { gain: 0.8, rate: 0.85 }), 0.30],
  "ui-fumble":  [(c, o) => { sample(c, o, F.botch, { gain: 0.75 }); sample(c, o, F.fail, { gain: 0.6, rate: 0.65, at: 0.05 }); }, 0.30],
  "ui-will":    [(c, o) => sample(c, o, F.will, { gain: 0.6 }), 0.20],
  "ui-coin":    single("ui-coin", 0.5, 0.12),

  // Действия, урон, лечение, кровь, Воля/Удача и ярость — из VtM20e
  fumble:              [(c, o) => { sample(c, o, F.botch, { gain: 0.75 }); sample(c, o, F.fail, { gain: 0.6, rate: 0.65, at: 0.05 }); }, 0.30],
  hit:                 [(c, o) => sample(c, o, F.lethal, { gain: 0.85 }), 0.22],
  "hit-crit":          [(c, o) => { sample(c, o, F.aggravated, { gain: 0.9 }); sample(c, o, F.bashing, { gain: 0.45, rate: 0.7, at: 0.04 }); }, 0.25],
  "damage-bashing":    [(c, o) => sample(c, o, F.bashing, { gain: 0.85 }), 0.22],
  "damage-lethal":     [(c, o) => sample(c, o, F.lethal, { gain: 0.85 }), 0.22],
  "damage-aggravated": [(c, o) => { sample(c, o, F.aggravated, { gain: 0.9 }); sample(c, o, F.bashing, { gain: 0.45, rate: 0.7, at: 0.04 }); }, 0.25],
  heal:                [(c, o) => sample(c, o, F.heal, { gain: 0.55 }), 0.15],
  blood:               [(c, o) => { sample(c, o, F.blood, { gain: 0.7, rate: 0.85 }); heart(c, o, 0.45, 0.14); }, 0.20],
  will:                [(c, o) => sample(c, o, F.will, { gain: 0.6 }), 0.20],
  fury:                [(c, o) => { heart(c, o, 0.6); heart(c, o, 0.6, 0.5); heart(c, o, 0.55, 1.0); }, 0.20],

  // Ведьмачьи боевые, магические и алхимические звуки (в том же пространстве свода)
  swing:         single("swing", 0.7, 0.14),
  "swing-heavy": single("swing-heavy", 0.75, 0.18),
  miss:          single("miss", 0.6, 0.12),
  block:         single("block", 0.8, 0.22),
  parry:         single("parry", 0.8, 0.24),
  bow:           single("bow", 0.75, 0.14),
  crossbow:      single("crossbow", 0.75, 0.16),
  death:         single("death", 0.8, 0.30),
  aard:          single("aard", 0.85, 0.26),
  igni:          single("igni", 0.85, 0.22),
  quen:          single("quen", 0.7, 0.24),
  axii:          single("axii", 0.7, 0.28),
  yrden:         single("yrden", 0.7, 0.28),
  spell:         single("spell", 0.7, 0.26),
  drink:         single("drink", 0.7, 0.14),
  bomb:          single("bomb", 0.9, 0.28),
  oil:           single("oil", 0.65, 0.14)
};

/** Ключи всех доступных звуков (для совместимости и проверок). */
export const SOUNDS = Object.fromEntries(Object.keys(RECIPES).map(k => [k, 1]));

/** Звуки включены у этого клиента (интерфейсные — отдельным переключателем). */
export function soundsOn(key) {
  if (!setting("fxSound", true)) return false;
  return !key.startsWith("ui-") || setting("fxUi", true);
}

function renderSound(c, dest, key, v = 1) {
  const [make, wet] = RECIPES[key];
  const out = c.createGain();
  const dry = c.createGain();
  const send = c.createGain();
  out.gain.value = v;
  dry.gain.value = 1;
  send.gain.value = wet;
  out.connect(dry);
  dry.connect(dest);
  const rv = vault(c);
  out.connect(send);
  send.connect(rv);
  if (!rv._wired?.has?.(dest)) {
    rv.connect(dest);
    (rv._wired ??= new Set()).add(dest);
  }
  make(c, out);
  return out;
}

const last = new Map();

/**
 * Сыграть звук у себя. Одинаковый звук чаще раза в 60 мс глушится: пачка событий не гремит хором.
 * @param {string} key
 * @param {{volume?: number, delay?: number}} [opts]
 */
export function playSound(key, { volume = 1, delay = 0 } = {}) {
  if (!(key in RECIPES)) return;
  const v = masterVolume(key) * volume;
  if (v <= 0) return;
  const now = performance.now();
  if (now - (last.get(key) ?? 0) < 60) return;
  last.set(key, now);
  const go = () => {
    try {
      const c = context();
      if (c.state === "suspended") c.resume();
      const out = renderSound(c, c.destination, key, v);
      setTimeout(() => { try { out.disconnect(); } catch {} }, 5000);
    } catch { /* без звука — не беда */ }
  };
  if (delay > 0) setTimeout(go, delay);
  else go();
}

/**
 * Прогрев звуков в простое: готовим импульс каменного свода и щелчок интерфейса (4 КБ),
 * остальные записи подгружаются лениво по первому вызову и остаются в памяти и кэше браузера —
 * без залпа из десятков OGG-запросов на Radmin VPN при входе в мир.
 */
export async function preloadSounds() {
  if (!setting("fxSound", true)) return;
  try {
    await game.audio?.unlock;
    await idle();
    const c = context();
    vault(c);
    await load(c, "click");
  } catch { /* позже по первому клику */ }
}
