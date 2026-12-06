// Пересобрать бандлы, которые грузит Foundry с выпуска 4.12.1 (ускорение по Radmin VPN):
// - vedmak.bundle.mjs — единый JS (system.json → esmodules) из vedmak.mjs и module/**;
// - templates/templates-bundle.json.gz — все шаблоны .hbs одним сжатым JSON (module/helpers.mjs → preloadTemplates).
// После любой правки кода или шаблона бандлы нужно пересобрать, иначе Foundry и автотесты увидят старое.
// Шаблоны браузер ещё и держит в IndexedDB по ключу «версия системы + TPL_REV» (helpers.mjs): правка шаблона без
// нового выпуска требует поднять TPL_REV — скрипт об этом напомнит.
//
//   node tools/build-bundle.mjs          — собрать оба
//   node tools/build-bundle.mjs --check  — только сравнить с собранными сейчас (код выхода 1, если какой-то устарел)
//
// Нужен esbuild: путь в переменной ESBUILD или локальный .ds-sync/node_modules/esbuild (в репозиторий не входит).
// JS собирается из родительской папки репозитория: так в бандле пути модулей «vedmak/module/…», как в выпуске 4.12.1.
// Шаблоны — в порядке обхода папок, компактный JSON, gzip 9: так прежний бандл воспроизводится байт в байт.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARENT = path.dirname(ROOT);
const NAME = path.basename(ROOT);
const OUT = path.join(ROOT, "vedmak.bundle.mjs");
const TPL_OUT = path.join(ROOT, "templates", "templates-bundle.json.gz");
const check = process.argv.includes("--check");

/* ---------------------------------------------------------------- шаблоны */

/** Все .hbs в порядке обхода папок (как в выпуске 4.12.1), пути от корня системы. */
function walkTemplates(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walkTemplates(p);
    return e.name.endsWith(".hbs") ? [path.relative(ROOT, p).split(path.sep).join("/")] : [];
  });
}

function buildTemplates() {
  const map = {};
  for (const rel of walkTemplates(path.join(ROOT, "templates"))) map[`systems/vedmak/${rel}`] = fs.readFileSync(path.join(ROOT, rel), "utf8");
  const json = JSON.stringify(map);
  const hash = crypto.createHash("sha256").update(json).digest("hex").slice(0, 8);
  return { buf: zlib.gzipSync(Buffer.from(json), { level: 9 }), hash };
}

const { buf: tplBuf, hash: tplHash } = buildTemplates();
const tplOld = fs.existsSync(TPL_OUT) ? fs.readFileSync(TPL_OUT) : null;
const tplSame = !!tplOld && tplBuf.equals(tplOld);

/* ---------------------------------------------------------------- JS */

const candidates = [process.env.ESBUILD, path.join(ROOT, ".ds-sync/node_modules/esbuild/bin/esbuild")].filter(Boolean);
const esbuild = candidates.find(p => fs.existsSync(p));
if (!esbuild) {
  console.error(`esbuild не найден: ${candidates.join(", ")}. Укажите путь в переменной ESBUILD.`);
  process.exit(2);
}

// Полная минификация (--minify) + --splitting (ленивые чанки chunks/*.mjs для Radmin VPN) + --charset=utf8 + --keep-names для Foundry v14.
const CHUNKS_DIR = path.join(ROOT, "chunks");
const outDir = check ? path.join(os.tmpdir(), `vedmak-bundle-check-${process.pid}`) : ROOT;
if (check) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
} else {
  fs.rmSync(CHUNKS_DIR, { recursive: true, force: true });
}
execFileSync(process.execPath, [esbuild, `vedmak.bundle=${NAME}/vedmak.mjs`, "--bundle", "--splitting", "--format=esm",
  "--out-extension:.js=.mjs", "--minify", "--keep-names", "--charset=utf8", "--legal-comments=none",
  `--define:__VEDMAK_TPL_HASH__=${JSON.stringify(`h${tplHash}`)}`,
  "--banner:js=/* vedmak Radmin VPN bundle (code-split) — built from vedmak.mjs */",
  "--chunk-names=chunks/[name]-[hash]", `--outdir=${outDir}`,
  "--log-level=warning"], { cwd: PARENT, stdio: "inherit" });

function listChunkMap(baseDir) {
  const dir = path.join(baseDir, "chunks");
  if (!fs.existsSync(dir)) return new Map();
  return new Map(fs.readdirSync(dir).filter(f => f.endsWith(".mjs")).sort().map(f => [f, fs.readFileSync(path.join(dir, f))]));
}

/* ---------------------------------------------------------------- CSS */

const CSS_DIR = path.join(ROOT, "styles");
const CSS_BUNDLES = [
  { out: "vedmak-core.min.css", files: ["vedmak.css", "sheet.css", "hud.css", "pause.css", "browser.css"] },
  { out: "vedmak-rare.min.css", files: ["wizard.css", "investigation.css", "ofir.css", "tavern.css", "nexus.css", "settlement.css", "army.css", "realm-sheet.css", "gm-screen.css", "calendar.css", "settings.css", "hunting.css", "chronicles.css", "estate.css", "siege.css"] }
];

function buildCss(files) {
  const entry = files.map(f => `@imp` + `ort "./${f}";`).join("\n");
  return execFileSync(process.execPath, [
    esbuild, "--bundle", "--minify", "--loader=css",
    "--external:../fonts/*", "--external:../assets/*", "--external:assets/*"
  ], { cwd: CSS_DIR, input: entry });
}

const cssResults = CSS_BUNDLES.map(b => {
  const outPath = path.join(CSS_DIR, b.out);
  const buf = buildCss(b.files);
  const old = fs.existsSync(outPath) ? fs.readFileSync(outPath) : null;
  const same = !!old && buf.toString("utf8").trim() === old.toString("utf8").trim();
  return { ...b, outPath, buf, same };
});

if (check) {
  const targetEntry = path.join(outDir, "vedmak.bundle.mjs");
  const entrySame = fs.existsSync(OUT) && fs.readFileSync(targetEntry).equals(fs.readFileSync(OUT));
  const nextChunks = listChunkMap(outDir);
  const curChunks = listChunkMap(ROOT);
  const chunksSame = nextChunks.size === curChunks.size
    && [...nextChunks.entries()].every(([k, v]) => curChunks.has(k) && curChunks.get(k).equals(v));
  const same = entrySame && chunksSame;
  fs.rmSync(outDir, { recursive: true, force: true });
  console.log(same
    ? `vedmak.bundle.mjs + chunks/ (${curChunks.size} шт.) совпадают с исходниками.`
    : "vedmak.bundle.mjs / chunks/ устарели: node tools/build-bundle.mjs");
  console.log(tplSame ? "templates-bundle.json.gz совпадает с шаблонами." : "templates-bundle.json.gz устарел: node tools/build-bundle.mjs");
  for (const c of cssResults) {
    console.log(c.same ? `styles/${c.out} совпадает со стилями.` : `styles/${c.out} устарел: node tools/build-bundle.mjs`);
  }
  process.exit(same && tplSame && cssResults.every(c => c.same) ? 0 : 1);
}

const builtChunks = listChunkMap(ROOT);
const chunksKb = [...builtChunks.values()].reduce((s, b) => s + b.length, 0) / 1024;
console.log(`Собран ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} КБ старт) + chunks/ (${builtChunks.size} шт., ${chunksKb.toFixed(0)} КБ лениво).`);
if (tplSame) {
  console.log("Шаблоны не менялись: templates-bundle.json.gz прежний.");
} else {
  fs.writeFileSync(TPL_OUT, tplBuf);
  console.log(`Собран templates/templates-bundle.json.gz (${(tplBuf.length / 1024).toFixed(0)} КБ, авто-хэш кэша h${tplHash}).`);
}
for (const c of cssResults) {
  if (c.same) {
    console.log(`Стили не менялись: styles/${c.out} прежний.`);
  } else {
    fs.writeFileSync(c.outPath, c.buf);
    console.log(`Собран styles/${c.out} (${(c.buf.length / 1024).toFixed(0)} КБ).`);
  }
}
