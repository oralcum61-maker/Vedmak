// Рисунки календаря (PLAN 4.266): луна по фазе и небесный медальон часов — SVG строкой, без картинок.

/**
 * Луна по фазе: 0 — новолуние, 0.5 — полнолуние. Освещённая часть — серп или горб из двух дуг.
 * @param {number} phase
 * @param {number} [size=18]
 */
export function moonSvg(phase, size = 18) {
  return `<svg class="cal-moon" viewBox="0 0 20 20" width="${size}" height="${size}" aria-hidden="true">${moonShape(phase, 10, 10, 8)}</svg>`;
}

/** Луна внутри другого рисунка: тёмный диск и освещённая часть. */
function moonShape(phase, c, cy, r) {
  const lit = Math.cos(phase * 2 * Math.PI);           // 1 — новолуние, −1 — полнолуние
  const waxing = phase < 0.5;
  const rx = Math.abs(lit) * r;
  const outer = waxing ? 1 : 0;                         // освещённая сторона: справа — растущая
  const inner = lit > 0 ? (waxing ? 0 : 1) : (waxing ? 1 : 0);
  const d = `M ${c} ${cy - r} A ${r} ${r} 0 0 ${outer} ${c} ${cy + r} A ${rx} ${r} 0 0 ${inner} ${c} ${cy - r} Z`;
  return `<circle cx="${c}" cy="${cy}" r="${r}" class="cal-moon-dark"/>`
    + (phase > 0.02 && phase < 0.98 ? `<path d="${d}" class="cal-moon-lit"/>` : "");
}

/* ------------------------------ Колесо суток ------------------------------ */

/** Угол часа на колесе (градусы по часовой от верха): полдень сверху, полночь снизу, рассвет слева — как путь солнца. */
const hourDeg = h => ((h / 24) * 360 + 180) % 360;
const polar = (r, deg) => {
  const a = deg * Math.PI / 180;
  return [50 + r * Math.sin(a), 50 - r * Math.cos(a)];
};
/** Дуга по кольцу от часа к часу (по ходу часов). */
function arc(r, h1, h2) {
  const d1 = hourDeg(h1);
  let span = ((h2 - h1 + 24) % 24) / 24 * 360;
  if (span <= 0) span = 0.01;
  const [x1, y1] = polar(r, d1), [x2, y2] = polar(r, d1 + span);
  return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${r} ${r} 0 ${span > 180 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

/**
 * Кольцо суток вокруг неба: ночь — синью, зори — медью, день — латунью; риски часов, стрелка — нынешний час.
 * @param {number} hourFloat
 * @param {{rise:number,set:number}} sun
 * @param {number} twilight — часов зари до восхода и после заката
 */
export function dialSvg(hourFloat, sun, twilight = 0.75) {
  const R = 44.5;
  const ticks = Array.from({ length: 24 }, (_, h) => {
    const major = h % 6 === 0, deg = hourDeg(h);
    const [x1, y1] = polar(major ? 39.2 : 40.4, deg), [x2, y2] = polar(41.6, deg);
    return `<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" class="cal-dial-tick${major ? " major" : ""}"/>`;
  }).join("");
  return `<svg class="cal-dial-svg" viewBox="0 0 100 100" aria-hidden="true">`
    + `<circle cx="50" cy="50" r="${R}" class="cal-dial-night"/>`
    + `<path d="${arc(R, sun.rise - twilight, sun.set + twilight)}" class="cal-dial-dusk"/>`
    + `<path d="${arc(R, sun.rise, sun.set)}" class="cal-dial-day"/>`
    + ticks
    + `<g transform="rotate(${hourDeg(hourFloat).toFixed(2)} 50 50)" class="cal-dial-hand">`
    + `<path d="M50 0.8 L53.4 5.6 L50 10.2 L46.6 5.6 Z"/><circle cx="50" cy="5.6" r="1.1" class="cal-dial-pin"/></g>`
    + `</svg>`;
}

/* ------------------------------ Небо ------------------------------ */

const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
const rgb = c => `rgb(${c[0]},${c[1]},${c[2]})`;
// Верх и низ неба: ночь, заря, день
const SKY = {
  night: [[8, 12, 26], [24, 34, 62]],
  dawn: [[52, 46, 84], [222, 138, 88]],
  day: [[86, 132, 178], [196, 216, 226]]
};
// Звёзды: x, y, размер — разбросаны вручную, чтобы небо не было «сеткой»
const STARS = [[9, 12, .7], [15, 7, .5], [22, 10, .8], [29, 6, .55], [33, 13, .6], [12, 19, .45], [26, 17, .5], [19, 14, .4], [31, 20, .4]];
let uid = 0;

/**
 * Небесный медальон: небо по часу (ночь — синь со звёздами, сумерки — заря, день — голубизна), светило на дуге
 * и силуэт холмов с лесом на горизонте. Солнце днём, луна с фазой ночью.
 * @param {number} hourFloat — часы с долями
 * @param {{rise:number,set:number}} sun
 * @param {number} light — дневной свет 0…1
 * @param {number} moonPhase
 */
export function skySvg(hourFloat, sun, light, moonPhase) {
  const id = `calsky${++uid}`;
  const day = hourFloat >= sun.rise && hourFloat <= sun.set;
  // Заря сильнее всего на середине сумерек
  const glow = Math.max(0, 1 - Math.abs(light - 0.5) * 2.2);
  const base = light < 0.5 ? [mix(SKY.night[0], SKY.dawn[0], glow), mix(SKY.night[1], SKY.dawn[1], glow)]
    : [mix(SKY.day[0], SKY.dawn[0], glow), mix(SKY.day[1], SKY.dawn[1], glow)];
  // Доля пути светила по небу: днём — солнце от восхода к закату, ночью — луна от заката к восходу
  let k;
  if (day) k = (hourFloat - sun.rise) / (sun.set - sun.rise);
  else {
    const nightLen = 24 - (sun.set - sun.rise);
    const since = hourFloat > sun.set ? hourFloat - sun.set : hourFloat + 24 - sun.set;
    k = since / nightLen;
  }
  const a = Math.PI * (1 - k);
  const x = 20 + Math.cos(a) * 14, y = 29 - Math.sin(a) * 17;
  const stars = STARS.map(([sx, sy, r]) => `<circle cx="${sx}" cy="${sy}" r="${r}" fill="#fff" opacity="${(Math.max(0, 1 - light * 1.6) * (0.55 + r * 0.5)).toFixed(2)}"/>`).join("");
  const body = day
    ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="url(#${id}g)"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.6" class="cal-sky-sun"/>`
    : `<g class="cal-sky-moon">${moonShape(moonPhase, +x.toFixed(1), +y.toFixed(1), 3.6)}</g>`;
  // Земля чуть подсвечена зарёй и днём
  const land = rgb(mix([10, 11, 13], [38, 40, 34], Math.min(1, light * 0.9)));
  const ridge = rgb(mix([6, 7, 9], [26, 28, 24], Math.min(1, light * 0.9)));
  return `<svg class="cal-sky" viewBox="0 0 40 40" aria-hidden="true">`
    + `<defs><clipPath id="${id}c"><circle cx="20" cy="20" r="20"/></clipPath>`
    + `<linearGradient id="${id}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${rgb(base[0])}"/><stop offset="1" stop-color="${rgb(base[1])}"/></linearGradient>`
    + `<radialGradient id="${id}g"><stop offset="0" stop-color="#fff3c4" stop-opacity=".75"/><stop offset="1" stop-color="#f0d68f" stop-opacity="0"/></radialGradient></defs>`
    + `<g clip-path="url(#${id}c)">`
    + `<rect width="40" height="40" fill="url(#${id}s)"/>`
    + stars + body
    // дальний гребень и ближние холмы с лесом
    + `<path d="M0 29 Q6 25 11 27.5 T22 26.5 T33 27 T40 26 V40 H0Z" fill="${ridge}"/>`
    + `<path d="M0 32 L3 30.5 L4 28.6 L5 30.2 L7 29.6 L8 27.8 L9.2 29.8 L12 30.6 Q18 29.4 24 31 L26 29.6 L27 28 L28.2 29.8 L30 29.4 L31 27.6 L32.2 29.6 L36 30.4 L40 29.8 V40 H0Z" fill="${land}"/>`
    + `</g></svg>`;
}
