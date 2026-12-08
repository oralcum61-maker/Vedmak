// Значки вместо стандартных SVG Foundry (icons/svg/*): медальоны в духе значков состояний (assets/fan/status) —
// тонированный диск с насечками по кромке и светлый рисунок внутри. Рисунки — game-icons.net (CC BY 3.0, авторы —
// в assets/icons/ИСТОЧНИКИ.txt), исходники лежат в assets/icons/src: белый контур на чёрном квадрате 512×512.
// Запуск: node tools/make-icons.mjs
import { readFileSync, writeFileSync } from "node:fs";

const DIR = new URL("../assets/icons/", import.meta.url);

/** Тона медальонов: светлая и тёмная сторона диска, кромка, цвет рисунка. */
const TONES = {
  // Как значки состояний из игры: киноварь с оранжевым светом
  status: { hi: "#d8604a", lo: "#781a11", rim: "#320905", ink: "#ffe6dc" },
  gold:   { hi: "#cfa65a", lo: "#6a4512", rim: "#2a1a05", ink: "#fff4dc" },
  alch:   { hi: "#82ad5e", lo: "#2c4d1d", rim: "#121f0a", ink: "#eefbe2" },
  bad:    { hi: "#d8604a", lo: "#781a11", rim: "#320905", ink: "#ffe6dc" },
  arcane: { hi: "#9479c9", lo: "#3d2768", rim: "#170d2b", ink: "#f1eaff" },
  steel:  { hi: "#bdb8ad", lo: "#46443f", rim: "#141414", ink: "#fbf8f1" }
};

/** Что собрать: файл → [исходник, тон]. */
const ICONS = {
  "status-frightened": ["lorc_terror", "status"],
  "status-flying":     ["lorc_feathered-wing", "status"],
  "status-incorporeal": ["lorc_ghost", "status"],
  "fx-shield":  ["lorc_checked-shield", "gold"],
  "fx-alchemy": ["lorc_bubbling-flask", "alch"],
  "fx-hazard":  ["lorc_hazard-sign", "bad"],
  "fx-aura":    ["lorc_magic-swirl", "arcane"],
  "fx-zone":    ["lorc_targeting", "arcane"],
  "beast-elephant": ["delapouite_elephant", "steel"]
};

/** Белые контуры исходника (без чёрного квадрата-фона). */
function glyphPaths(name) {
  const svg = readFileSync(new URL(`src/${name}.svg`, DIR), "utf8");
  const ds = [...svg.matchAll(/<path\b([^>]*)\/>/g)].map(m => m[1])
    .filter(attrs => /fill="#fff"/.test(attrs))
    .map(attrs => attrs.match(/\bd="([^"]+)"/)?.[1]).filter(Boolean);
  if (!ds.length) throw new Error(`В ${name}.svg нет белого контура`);
  return ds;
}

/** Насечки по кромке — 24 риски, как на медальонах значков состояний. */
function notches(t) {
  const out = [];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const r1 = 226, r2 = 246;
    const x1 = 256 + Math.cos(a) * r1, y1 = 256 + Math.sin(a) * r1;
    const x2 = 256 + Math.cos(a) * r2, y2 = 256 + Math.sin(a) * r2;
    out.push(`M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`);
  }
  return `<path d="${out.join("")}" stroke="${t.rim}" stroke-width="7" stroke-linecap="round" opacity=".55"/>`;
}

function medallion(src, toneKey) {
  const t = TONES[toneKey];
  const d = glyphPaths(src).join(" ");
  // Рисунок — 52 % диска по центру; тень на 6 px ниже даёт гравировку
  const g = "translate(122.9 122.9) scale(.52)";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">`
    + `<defs><radialGradient id="d" cx=".38" cy=".3" r=".8"><stop offset="0" stop-color="${t.hi}"/><stop offset="1" stop-color="${t.lo}"/></radialGradient>`
    + `<linearGradient id="r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.hi}" stop-opacity=".9"/><stop offset="1" stop-color="${t.rim}"/></linearGradient></defs>`
    + `<circle cx="256" cy="256" r="250" fill="${t.rim}"/>`
    + `<circle cx="256" cy="256" r="240" fill="url(#r)"/>`
    + `<circle cx="256" cy="256" r="244" fill="none" stroke="${t.ink}" stroke-width="2.5" opacity=".28"/>`
    + `<circle cx="256" cy="256" r="222" fill="url(#d)"/>`
    + notches(t)
    + `<circle cx="256" cy="256" r="198" fill="none" stroke="${t.rim}" stroke-width="4" opacity=".45"/>`
    + `<g transform="translate(0 6)"><path transform="${g}" fill="${t.rim}" opacity=".55" d="${d}"/></g>`
    + `<path transform="${g}" fill="${t.ink}" d="${d}"/>`
    + `</svg>\n`;
}

for (const [file, [src, tone]] of Object.entries(ICONS)) {
  writeFileSync(new URL(`${file}.svg`, DIR), medallion(src, tone));
  console.log(`assets/icons/${file}.svg`);
}
