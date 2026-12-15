// Звуки системы (PLAN 4.66 + движок каменного свода + студийная коллекция CC0/CC-BY, LICENSE-sounds.txt):
// Все записи приведены к единому уровню громкости (active RMS −16 dBFS, пик ≤ −2 dBFS) без перепадов
// и проходят через мягкий мастер-компрессор и WebAudio-свёртку каменного свода (1,1 с).
// Громкость — «Интерфейс» Foundry × клиентская настройка «Громкость звуков»; каждый клиент играет у себя.

import { setting } from "../util.mjs";

const idle = () => new Promise(resolve =>
  (window.requestIdleCallback ?? (fn => setTimeout(fn, 50)))(() => resolve(), { timeout: 2000 }));

const PATH = "systems/vedmak/assets/sounds/";

let ac = null;
function closeFallbackAc() {
  if (!ac) return;
  const old = ac;
  ac = null;
  try {
    if (old.state !== "closed") old.close().catch(() => {});
  } catch {}
}
function context() {
  const existing = game.audio?.interface?.context;
  if (existing && existing.state !== "closed") {
    if (ac && ac !== existing) closeFallbackAc();
    return existing;
  }
  if (ac && ac.state !== "closed") return ac;
  ac = null;
  const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
  return Ctor ? (ac = new Ctor()) : null;
}
globalThis.addEventListener?.("beforeunload", closeFallbackAc, { once: true });
const range = (stem, n) => Array.from({ length: n }, (_, i) => `${stem}-${i + 1}`);

/** Антиповтор вариантов: пул из ≥2 записей никогда не играет один и тот же файл дважды подряд. */
const lastVariant = new Map();
function pick(list, key = list) {
  if (list.length <= 1) return list[0];
  const prev = lastVariant.get(key);
  let idx = Math.floor(Math.random() * list.length);
  if (list[idx] === prev) idx = (idx + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
  lastVariant.set(key, list[idx]);
  return list[idx];
}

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

/**
 * Мастер-компрессор / мягкий лимитер выходной шины (один на AudioContext):
 * не даёт наложившимся ударам, заклинаниям и эху свода клипповать или давать резкий скачок громкости.
 */
const buses = new WeakMap();
function masterBus(c) {
  if (buses.has(c)) return buses.get(c);
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -12;
  comp.knee.value = 10;
  comp.ratio.value = 6;
  comp.attack.value = 0.003;
  comp.release.value = 0.14;
  comp.connect(c.destination);
  buses.set(c, comp);
  return comp;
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

/** Короткий всплеск фильтрованного шума (для хруста сургуча поверх пергамента). */
function noiseBurst(c, out, { dur, gain, at = 0, attack = 0.012, type = "bandpass", freq = 1400, toFreq = 0, q = 1.4, lp = 0 } = {}) {
  const release = out._retain?.() ?? (() => {});
  try {
    const len = Math.max(64, Math.ceil(c.sampleRate * dur));
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    const atkSamples = Math.max(4, Math.floor(c.sampleRate * Math.min(attack, dur * 0.4)));
    for (let i = 0; i < len; i++) {
      const k = i / len;
      const atkEnv = i < atkSamples ? Math.sin((i / atkSamples) * Math.PI * 0.5) : 1;
      const relEnv = Math.pow(1 - k, 1.65);
      d[i] = (Math.random() * 2 - 1) * atkEnv * relEnv;
    }
    const src = c.createBufferSource();
    src.buffer = buf;
    let node = src;
    const filters = [];
    const t0 = c.currentTime + at;
    if (type) {
      const f = c.createBiquadFilter();
      f.type = type;
      f.frequency.setValueAtTime(Math.max(30, freq), t0);
      if (toFreq && toFreq !== freq) f.frequency.exponentialRampToValueAtTime(Math.max(30, toFreq), t0 + dur);
      f.Q.value = q;
      node.connect(f);
      node = f;
      filters.push(f);
    }
    if (lp) {
      const f2 = c.createBiquadFilter();
      f2.type = "lowpass";
      f2.frequency.value = lp;
      node.connect(f2);
      node = f2;
      filters.push(f2);
    }
    const g = c.createGain();
    g.gain.value = gain;
    node.connect(g);
    g.connect(out);
    src.onended = () => {
      try { src.disconnect(); } catch {}
      for (const flt of filters) { try { flt.disconnect(); } catch {} }
      try { g.disconnect(); } catch {}
      release();
    };
    src.start(t0);
  } catch {
    release();
  }
}

/** Записи: загрузка и декодирование один раз на файл с кэшем браузера и повтором при сетевом сбое. */
const buffers = new Map();
function soundUrl(file) {
  const ver = encodeURIComponent(String(game?.system?.version || "4.16.0"));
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
function sample(c, out, files, { gain = 1, at = 0, rate = 1, exact = false, poolKey = files } = {}) {
  const release = out._retain?.() ?? (() => {});
  load(c, pick(files, poolKey)).then(buf => {
    if (!buf || out._isCleaned?.() || c.state === "closed") {
      release();
      return;
    }
    try {
      const s = c.createBufferSource();
      const g = c.createGain();
      s.buffer = buf;
      s.playbackRate.value = exact ? rate : rate * (0.96 + Math.random() * 0.08);
      g.gain.value = gain;
      s.connect(g);
      g.connect(out);
      s.onended = () => {
        try { s.disconnect(); } catch {}
        try { g.disconnect(); } catch {}
        release();
      };
      s.start(c.currentTime + at);
    } catch {
      release();
    }
  }, () => release());
}

const F = {
  // Базовый набор Kenney CC0 (нормализован под общую шину)
  click:      ["click"],
  blood:      range("blood", 3),
  fail:       range("fail", 3),
  bell:       range("bell", 3),
  botch:      range("botch", 3),
  bashing:    range("bashing", 3),
  lethal:     range("lethal", 2),
  aggravated: range("aggravated", 2),
  heal:       range("heal", 3),
  will:       range("will", 2),

  // Обновлённые многовариантные боевые, магические и алхимические записи
  uiCoin:      range("ui-coin", 3),
  swing:       range("swing", 3),
  swingHeavy:  range("swing-heavy", 2),
  miss:        range("miss", 2),
  block:       range("block", 2),
  parry:       range("parry", 3),
  bow:         range("bow", 2),
  crossbow:    range("crossbow", 2),
  death:       ["death"],
  aard:        range("aard", 2),
  igni:        range("igni", 3),
  quen:        range("quen", 2),
  axii:        range("axii", 2),
  yrden:       range("yrden", 2),
  spell:       range("spell", 3),
  drink:       range("drink", 2),
  bomb:        range("bomb", 2),
  oil:         range("oil", 2),

  // Новые тематические звуки Континента
  craftForge:  range("craft-forge", 3),
  craftAlch:   range("craft-alch", 2),
  craftRune:   range("craft-rune", 2),
  hex:         range("hex", 2),
  ritual:      range("ritual", 2),
  torchOn:     ["torch-on"],
  torchOff:    ["torch-off"],
  parchment:   range("parchment", 3),
  camp:        ["camp"],
  grapple:     range("grapple", 2),
  monsterBite: range("monster-bite", 2),
  monsterClaw: range("monster-claw", 2),
  monsterRoar: range("monster-roar", 3),
  reload:      range("reload", 2),
  harvest:     range("harvest", 2),
  tavernDice:  range("tavern-dice", 3),
  tavernMug:   range("tavern-mug", 2),
  equipWeapon: range("equip-weapon", 2),
  equipArmor:  range("equip-armor", 2),
  mapMarch:    range("map-march", 2),
  swordDraw:   range("sword-draw", 2),
  armorHit:    range("armor-hit", 2),
  arrowHit:    range("arrow-hit", 2),
  warHorn:     range("war-horn", 2),
  warDrums:    ["war-drums"],
  wolfHowl:    ["wolf-howl"],
  crowCaw:     range("crow-caw", 2),
  wingsFlap:   ["wings-flap"],
  fury:        range("fury", 2),
  trapSnap:    range("trap-snap", 2),
  portal:      range("portal", 2),
  teleport:    ["teleport"],
  thunderStrike: ["thunder-strike"],
  glassShatter: range("glass-shatter", 2),
  ghostWail:   range("ghost-wail", 2),
  crowdCheer:  range("crowd-cheer", 2),
  luteChord:   range("lute-chord", 2),
  doorHeavy:   range("door-heavy", 2),
  bellAlarm:   range("bell-alarm", 2),
  chainsRattle: range("chains-rattle", 2),
  horseGallop: ["horse-gallop"],
  lockpick:    range("lockpick", 2),
  chestOpen:   ["chest-open"],
  waterSplash: range("water-splash", 2),
  windGust:    ["wind-gust"],
  coinsPouch:  range("coins-pouch", 2),
  medallionHum:["medallion-hum"],
  tomeCover:   range("tome-cover", 2),
  tomeStone:   range("tome-stone", 2),
  chapterBell: range("chapter-bell", 2),
  arrival:     range("arrival", 2),
  chapterOmen: ["chapter-omen"],
  chapterCello:["chapter-cello"]
};

const pool = (files, gain, wet = 0.16, opts = {}) => [(c, o) => sample(c, o, files, { gain, ...opts }), wet];

/**
 * Рецепты звуков: [генератор(ctx, out), доля эха каменного свода].
 * Уровни gain выравнены по классам событий (без перепадов громкости):
 *   • тихий интерфейс и пергамент: 0.42–0.48
 *   • рядовые игровые действия, ремесло, таверна, магия: 0.62–0.70
 *   • боевые удары, замахи, знаки, бомбы, рёв чудовищ: 0.72–0.80
 */
const RECIPES = {
  // Интерфейс, броски и ход
  "ui-click":   pool(F.click, 0.42, 0.04, { exact: true }),
  "ui-turn":    [(c, o) => { sample(c, o, F.bell, { gain: 0.62, rate: 0.82, poolKey: "ui-turn-1" }); sample(c, o, F.bell, { gain: 0.44, rate: 1.05, at: 0.28, poolKey: "ui-turn-2" }); }, 0.30],
  "ui-success": pool(F.bell, 0.64, 0.26),
  "ui-crit":    [(c, o) => { sample(c, o, F.bell, { gain: 0.64, poolKey: "ui-crit-1" }); sample(c, o, F.bell, { gain: 0.48, rate: 1.26, at: 0.30, poolKey: "ui-crit-2" }); }, 0.30],
  "ui-fail":    pool(F.fail, 0.64, 0.24, { rate: 0.88 }),
  "ui-fumble":  [(c, o) => { sample(c, o, F.botch, { gain: 0.64, poolKey: "ui-fumble-1" }); sample(c, o, F.fail, { gain: 0.46, rate: 0.68, at: 0.06, poolKey: "ui-fumble-2" }); }, 0.26],
  "ui-will":    pool(F.will, 0.64, 0.20),
  "ui-coin":    pool(F.uiCoin, 0.64, 0.12),

  // Урон, лечение, кровь, Удача и ярость
  fumble:              [(c, o) => { sample(c, o, F.botch, { gain: 0.66, poolKey: "fumble-1" }); sample(c, o, F.fail, { gain: 0.46, rate: 0.68, at: 0.06, poolKey: "fumble-2" }); }, 0.26],
  hit:                 pool(F.lethal, 0.76, 0.20),
  "hit-crit":          [(c, o) => { sample(c, o, F.aggravated, { gain: 0.78, poolKey: "crit-1" }); sample(c, o, F.bashing, { gain: 0.42, rate: 0.72, at: 0.04, poolKey: "crit-2" }); }, 0.24],
  "damage-bashing":    pool(F.bashing, 0.75, 0.20),
  "damage-lethal":     pool(F.lethal, 0.76, 0.20),
  "damage-aggravated": [(c, o) => { sample(c, o, F.aggravated, { gain: 0.78, poolKey: "agg-1" }); sample(c, o, F.bashing, { gain: 0.42, rate: 0.72, at: 0.04, poolKey: "agg-2" }); }, 0.24],
  heal:                pool(F.heal, 0.64, 0.16),
  blood:               [(c, o) => { sample(c, o, F.blood, { gain: 0.66, rate: 0.86, poolKey: "blood" }); sample(c, o, F.warDrums, { gain: 0.34, rate: 0.72, at: 0.14, poolKey: "blood-thud" }); }, 0.20],
  will:                pool(F.will, 0.64, 0.20),
  fury:                pool(F.fury, 0.72, 0.22),

  // Бой: оружие, защита, стрельба, борьба, чудовища, смерть
  swing:          pool(F.swing, 0.72, 0.14),
  "swing-heavy":  pool(F.swingHeavy, 0.76, 0.18),
  miss:           pool(F.miss, 0.64, 0.12),
  block:          pool(F.block, 0.76, 0.22),
  parry:          pool(F.parry, 0.76, 0.24),
  bow:            pool(F.bow, 0.74, 0.14),
  crossbow:       pool(F.crossbow, 0.74, 0.16),
  reload:         pool(F.reload, 0.66, 0.12),
  grapple:        pool(F.grapple, 0.74, 0.16),
  "monster-bite": pool(F.monsterBite, 0.76, 0.18),
  "monster-claw": pool(F.monsterClaw, 0.75, 0.16),
  "monster-roar": pool(F.monsterRoar, 0.78, 0.26),
  death:          pool(F.death, 0.78, 0.30),
  "sword-draw":   pool(F.swordDraw, 0.68, 0.18),
  "armor-hit":    pool(F.armorHit, 0.74, 0.22),
  "arrow-hit":    pool(F.arrowHit, 0.70, 0.14),
  "war-horn":     pool(F.warHorn, 0.72, 0.30),
  "war-drums":    pool(F.warDrums, 0.70, 0.24),
  "wolf-howl":    pool(F.wolfHowl, 0.70, 0.30),
  "crow-caw":     pool(F.crowCaw, 0.68, 0.22),
  "wings-flap":   pool(F.wingsFlap, 0.70, 0.20),
  "medallion-hum":pool(F.medallionHum, 0.66, 0.24),
  "trap-snap":    pool(F.trapSnap, 0.74, 0.18),

  // Магия: знаки ведьмаков, заклинания, порчи, ритуалы, порталы
  aard:   pool(F.aard, 0.78, 0.26),
  igni:   pool(F.igni, 0.78, 0.22),
  quen:   pool(F.quen, 0.70, 0.24),
  axii:   pool(F.axii, 0.68, 0.28),
  yrden:  pool(F.yrden, 0.70, 0.28),
  spell:  pool(F.spell, 0.70, 0.26),
  hex:    pool(F.hex, 0.70, 0.30),
  ritual: pool(F.ritual, 0.70, 0.32),
  portal: pool(F.portal, 0.68, 0.28),
  teleport: pool(F.teleport, 0.68, 0.26),
  "thunder-strike": pool(F.thunderStrike, 0.76, 0.30),
  "glass-shatter": pool(F.glassShatter, 0.70, 0.18),
  "ghost-wail": pool(F.ghostWail, 0.68, 0.32),

  // Алхимия, ремесло, руны, разделка
  drink:         pool(F.drink, 0.66, 0.12),
  bomb:          pool(F.bomb, 0.80, 0.28),
  oil:           pool(F.oil, 0.64, 0.12),
  "craft-forge": pool(F.craftForge, 0.70, 0.24),
  "craft-alch":  pool(F.craftAlch, 0.66, 0.16),
  "craft-rune":  pool(F.craftRune, 0.68, 0.26),
  harvest:       pool(F.harvest, 0.66, 0.12),

  // Снаряжение, свет, привал, доска заказов, таверна, город и дорога
  "torch-on":     pool(F.torchOn, 0.68, 0.16),
  "torch-off":    pool(F.torchOff, 0.62, 0.14),
  parchment:      pool(F.parchment, 0.48, 0.10),
  camp:           pool(F.camp, 0.66, 0.16),
  "tavern-dice":  pool(F.tavernDice, 0.66, 0.14),
  "tavern-mug":   pool(F.tavernMug, 0.66, 0.14),
  "crowd-cheer":  pool(F.crowdCheer, 0.64, 0.22),
  "lute-chord":   pool(F.luteChord, 0.68, 0.28, { exact: true }),
  "door-heavy":   pool(F.doorHeavy, 0.68, 0.22),
  "bell-alarm":   pool(F.bellAlarm, 0.68, 0.28),
  "chains-rattle":pool(F.chainsRattle, 0.68, 0.20),
  "horse-gallop": pool(F.horseGallop, 0.66, 0.14),
  lockpick:       pool(F.lockpick, 0.66, 0.12),
  "chest-open":   pool(F.chestOpen, 0.68, 0.16),
  "water-splash": pool(F.waterSplash, 0.68, 0.18),
  "wind-gust":    pool(F.windGust, 0.64, 0.24),
  "coins-pouch":  pool(F.coinsPouch, 0.66, 0.14),
  "equip-weapon": pool(F.equipWeapon, 0.62, 0.14),
  "equip-armor":  pool(F.equipArmor, 0.62, 0.12),
  "map-march":    pool(F.mapMarch, 0.68, 0.26, { exact: true }),
  // Кинематографичные отбивки заставок глав и прибытия в локации
  "chapter-bell":  pool(F.chapterBell, 0.72, 0.34, { exact: true }),
  arrival:         pool(F.arrival, 0.70, 0.32, { exact: true }),
  "chapter-omen":  pool(F.chapterOmen, 0.72, 0.34, { exact: true }),
  "chapter-cello": pool(F.chapterCello, 0.70, 0.32, { exact: true }),

  // Фолианты, свитки, каменные таблички и перо (PLAN 4.367)
  "tome-cover": pool(F.tomeCover, 0.60, 0.14),
  "tome-wax": [(c, o) => {
    noiseBurst(c, o, { dur: 0.055, gain: 0.46, type: "bandpass", freq: 2450, q: 2.2 });
    noiseBurst(c, o, { dur: 0.06, gain: 0.32, at: 0.045, type: "bandpass", freq: 1850, q: 1.8 });
    sample(c, o, F.parchment, { gain: 0.44, rate: 1.06, at: 0.11, poolKey: "tome-wax" });
  }, 0.14],
  "tome-stone": pool(F.tomeStone, 0.66, 0.26),
  "tome-quill": pool(F.parchment, 0.42, 0.08, { rate: 1.25 })
};

/** Ключи всех доступных звуков (для совместимости и проверок). */
export const SOUNDS = Object.fromEntries(Object.keys(RECIPES).map(k => [k, 1]));

/** Звуки включены у этого клиента (интерфейсные — отдельным переключателем). */
export function soundsOn(key) {
  if (!setting("fxSound", true)) return false;
  return !key.startsWith("ui-") || setting("fxUi", true);
}

/** Отключать шину звука только после окончания всех источников (`ended` / ошибка) + хвост реверберации. */
function attachSoundCleanup(out, dry, send, wet) {
  let pending = 0;
  let sealed = false;
  let cleaned = false;
  let tailTimer = null;
  const tailMs = wet > 0 ? 1250 : 120;

  const disconnectAll = () => {
    if (cleaned) return;
    cleaned = true;
    if (tailTimer) { clearTimeout(tailTimer); tailTimer = null; }
    clearTimeout(safetyTimer);
    try { out.disconnect(); } catch {}
    try { dry.disconnect(); } catch {}
    try { send.disconnect(); } catch {}
  };

  const checkDone = () => {
    if (cleaned || !sealed || pending > 0) return;
    if (tailTimer) clearTimeout(tailTimer);
    tailTimer = setTimeout(disconnectAll, tailMs);
  };

  const safetyTimer = setTimeout(disconnectAll, 60000);

  out._retain = () => {
    if (cleaned) return () => {};
    pending++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      pending = Math.max(0, pending - 1);
      checkDone();
    };
  };
  out._seal = () => {
    sealed = true;
    checkDone();
  };
  out._isCleaned = () => cleaned;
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
  attachSoundCleanup(out, dry, send, wet);
  try {
    make(c, out);
  } finally {
    out._seal();
  }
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
    Hooks.callAll("vedmakSound", key, v);
    try {
      const c = context();
      if (!c) return;
      if (c.state === "suspended") c.resume().catch(() => {});
      const bus = masterBus(c);
      renderSound(c, bus, key, v);
    } catch { /* без звука — не беда */ }
  };
  if (delay > 0) setTimeout(go, delay);
  else go();
}

/**
 * Прогрев звуков в простое: готовим мастер-компрессор, импульс каменного свода и щелчок интерфейса (4 КБ),
 * остальные записи подгружаются лениво по первому вызову и остаются в памяти и кэше браузера —
 * без залпа из десятков OGG-запросов на Radmin VPN при входе в мир.
 */
export async function preloadSounds() {
  if (!setting("fxSound", true)) return;
  try {
    await game.audio?.unlock;
    await idle();
    const c = context();
    if (!c) return;
    masterBus(c);
    vault(c);
    await load(c, "click");
  } catch { /* позже по первому клику */ }
}
