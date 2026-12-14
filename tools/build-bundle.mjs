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

/** Аккуратная минификация .hbs перед упаковкой: убираем Handlebars/HTML-комментарии и ведущие отступы строк (не трогая script/pre/textarea). */
function minifyTemplate(src) {
  let out = src.replace(/\{\{!--[\s\S]*?--\}\}/g, "").replace(/\{\{![\s\S]*?\}\}/g, "");
  const kept = [];
  out = out.replace(/<(script|pre|textarea)\b[^>]*>[\s\S]*?<\/\1>/gi, m => {
    const id = `\u0000VDKEEP${kept.length}\u0000`;
    kept.push(m);
    return id;
  });
  out = out
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/^[ \t]+/gm, "")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return out.replace(/\u0000VDKEEP(\d+)\u0000/g, (_, i) => kept[Number(i)]);
}

function buildTemplates() {
  const map = {};
  for (const rel of walkTemplates(path.join(ROOT, "templates"))) {
    map[`systems/vedmak/${rel}`] = minifyTemplate(fs.readFileSync(path.join(ROOT, rel), "utf8"));
  }
  const json = JSON.stringify(map);
  const hash = crypto.createHash("sha256").update(json).digest("hex").slice(0, 8);
  return { buf: zlib.gzipSync(Buffer.from(json), { level: 9 }), hash };
}

/** Тот же FNV-1a отпечаток data/text-edits/*, что считает module/migrations.mjs: избавляет ГМа от 14 fetch (~2.2 МБ) при каждом F5. */
function computeTextEditsSignature() {
  const dir = path.join(ROOT, "data", "text-edits");
  const idxPath = path.join(dir, "index.json");
  if (!fs.existsSync(idxPath)) return "";
  const index = JSON.parse(fs.readFileSync(idxPath, "utf8"));
  if (!index?.files?.length) return "";
  const map = new Map();
  for (const f of index.files) {
    const fp = path.join(dir, f);
    if (!fs.existsSync(fp)) continue;
    const data = JSON.parse(fs.readFileSync(fp, "utf8"));
    for (const e of data?.edits ?? []) if (e.from && e.to) map.set(e.from.trim(), e.to);
  }
  let hash = 2166136261;
  for (const [from, to] of map) {
    const s = `${from}\0${to}\n`;
    for (let i = 0; i < s.length; i++) {
      hash ^= s.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  }
  return `${map.size}:${(hash >>> 0).toString(36)}`;
}

const textEditsSig = computeTextEditsSignature();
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

// Полная минификация (--minify) + --splitting + объединение всех стартовых общих чанков в один core-<hash>.mjs
// (2 стартовых JS-файла вместо 17+ при сохранении всех ленивых чанков chunks/*.mjs для Radmin VPN).
const CHUNKS_DIR = path.join(ROOT, "chunks");
const stageDir = path.join(os.tmpdir(), `vedmak-bundle-stage-${process.pid}`);
const metaPath = path.join(os.tmpdir(), `vedmak-bundle-meta-${process.pid}.json`);
fs.rmSync(stageDir, { recursive: true, force: true });
fs.mkdirSync(stageDir, { recursive: true });

try {
  execFileSync(process.execPath, [esbuild, `vedmak.bundle=${NAME}/vedmak.mjs`, "--bundle", "--splitting", "--format=esm",
    "--out-extension:.js=.mjs", "--minify", "--keep-names", "--charset=utf8", "--legal-comments=none",
    `--define:__VEDMAK_TPL_HASH__=${JSON.stringify(`h${tplHash}`)}`,
    `--define:__VEDMAK_TEXT_EDITS_SIG__=${JSON.stringify(textEditsSig)}`,
    `--define:globalThis.__VEDMAK_TEXT_EDITS_SIG__=${JSON.stringify(textEditsSig)}`,
    "--banner:js=/* vedmak Radmin VPN bundle (code-split) — built from vedmak.mjs */",
    "--chunk-names=chunks/[name]-[hash]", `--outdir=${stageDir}`, `--metafile=${metaPath}`,
    "--log-level=warning"], { cwd: PARENT, stdio: "inherit" });

  // Pass 2: склеить все общие стартовые чанки (статически достижимые из vedmak.bundle.mjs) в один chunks/core-<hash>.mjs,
  // чтобы при старте мира было ровно 2 HTTP-запроса (entry + core), а редкие окна оставались отдельными ленивыми чанками.
  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  const outKeys = Object.keys(meta.outputs);
  const entryKey = outKeys.find(k => path.basename(k) === "vedmak.bundle.mjs");
  const eagerSet = new Set([entryKey]);
  let growing = true;
  while (growing) {
    growing = false;
    for (const k of [...eagerSet]) {
      for (const imp of meta.outputs[k]?.imports ?? []) {
        if (imp.kind === "import-statement" && meta.outputs[imp.path] && !eagerSet.has(imp.path)) {
          eagerSet.add(imp.path);
          growing = true;
        }
      }
    }
  }
  const eagerChunkKeys = [...eagerSet].filter(k => k !== entryKey);
  const lazyChunkKeys = outKeys.filter(k => !eagerSet.has(k)).sort();

  if (eagerChunkKeys.length > 1) {
    const eagerKeySet = new Set(eagerChunkKeys);
    const ordered = [];
    const vis = new Set();
    const visit = k => {
      if (vis.has(k)) return;
      vis.add(k);
      const deps = (meta.outputs[k]?.imports ?? [])
        .filter(i => i.kind === "import-statement" && eagerKeySet.has(i.path))
        .map(i => i.path)
        .sort();
      for (const d of deps) visit(d);
      ordered.push(k);
    };
    for (const k of [...eagerChunkKeys].sort()) visit(k);

    const stageChunksDir = path.join(stageDir, "chunks");
    const chunkInfo = new Map();
    const entryLines = [];
    ordered.forEach((k, idx) => {
      const base = path.basename(k);
      const exps = meta.outputs[k]?.exports ?? [];
      chunkInfo.set(base, { idx, exps });
      if (exps.length) {
        entryLines.push(`export{${exps.map(e => `${e} as e${idx}_${e}`).join(",")}}from"./${base}";`);
      } else {
        entryLines.push(`import"./${base}";`);
      }
    });

    const coreEntryFile = path.join(stageChunksDir, "_vedmak_core_entry.mjs");
    const coreTmpOut = path.join(stageChunksDir, "_vedmak_core_merged.mjs");
    fs.writeFileSync(coreEntryFile, entryLines.join("\n"));

    const externals = lazyChunkKeys.map(k => `--external:./${path.basename(k)}`);
    execFileSync(process.execPath, [esbuild, coreEntryFile, "--bundle", "--format=esm",
      "--minify", "--keep-names", "--charset=utf8", "--legal-comments=none",
      "--banner:js=/* vedmak shared core chunk */",
      ...externals, `--outfile=${coreTmpOut}`, "--log-level=warning"], { cwd: stageChunksDir, stdio: "inherit" });

    const coreBuf = fs.readFileSync(coreTmpOut);
    const coreHash = crypto.createHash("sha256").update(coreBuf).digest("hex").slice(0, 8).toUpperCase();
    const coreName = `core-${coreHash}.mjs`;
    fs.renameSync(coreTmpOut, path.join(stageChunksDir, coreName));
    fs.rmSync(coreEntryFile, { force: true });

    const rewriteFile = (filePath, prefix, coreSpec) => {
      const src = fs.readFileSync(filePath, "utf8");
      const escPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`import(?:\\{([^}]*)\\}from)?["']${escPrefix}([^"']+\\.mjs)["'];`, "g");
      const specs = [];
      let touched = false;
      const stripped = src.replace(re, (full, named, base) => {
        const info = chunkInfo.get(base);
        if (!info) return full;
        touched = true;
        if (named) {
          for (const part of named.split(",")) {
            const m = part.trim().match(/^([^\s]+)(?:\s+as\s+([^\s]+))?$/);
            if (!m) throw new Error(`build-bundle: unexpected import specifier "${part}" in ${filePath}`);
            const orig = m[1], local = m[2] ?? orig;
            specs.push(`e${info.idx}_${orig} as ${local}`);
          }
        }
        return "";
      });
      if (!touched) return;
      const mergedImp = specs.length ? `import{${specs.join(",")}}from"${coreSpec}";` : `import"${coreSpec}";`;
      const bannerEnd = stripped.startsWith("/*") ? stripped.indexOf("*/") + 2 : 0;
      const nl = stripped[bannerEnd] === "\n" ? 1 : 0;
      const next = stripped.slice(0, bannerEnd + nl) + mergedImp + stripped.slice(bannerEnd + nl);
      for (const base of chunkInfo.keys()) {
        if (next.includes(base)) throw new Error(`build-bundle: unrewritten reference to ${base} in ${filePath}`);
      }
      fs.writeFileSync(filePath, next);
    };

    rewriteFile(path.join(stageDir, "vedmak.bundle.mjs"), "./chunks/", `./chunks/${coreName}`);
    for (const k of lazyChunkKeys) {
      rewriteFile(path.join(stageChunksDir, path.basename(k)), "./", `./${coreName}`);
    }
    for (const k of ordered) {
      fs.rmSync(path.join(stageChunksDir, path.basename(k)), { force: true });
    }
  }
} finally {
  fs.rmSync(metaPath, { force: true });
}

const outDir = check ? stageDir : ROOT;
if (!check) {
  fs.rmSync(CHUNKS_DIR, { recursive: true, force: true });
  fs.mkdirSync(CHUNKS_DIR, { recursive: true });
  fs.copyFileSync(path.join(stageDir, "vedmak.bundle.mjs"), OUT);
  for (const f of fs.readdirSync(path.join(stageDir, "chunks"))) {
    fs.copyFileSync(path.join(stageDir, "chunks", f), path.join(CHUNKS_DIR, f));
  }
  fs.rmSync(stageDir, { recursive: true, force: true });
}

function listChunkMap(baseDir) {
  const dir = path.join(baseDir, "chunks");
  if (!fs.existsSync(dir)) return new Map();
  return new Map(fs.readdirSync(dir).filter(f => f.endsWith(".mjs")).sort().map(f => [f, fs.readFileSync(path.join(dir, f))]));
}

/* ---------------------------------------------------------------- CSS */

const CSS_DIR = path.join(ROOT, "styles");
const CSS_BUNDLES = [
  { out: "vedmak-core.min.css", files: ["vedmak.css", "sheet.css", "hud.css", "pause.css", "nexus.css", "core/calendar-clock.css"] },
  // Ленивый бандл подключается через <link> в <head> (без атрибута layer Foundry): оборачиваем в @layer system,
  // чтобы каскад совпадал с system.json и не перебивал @layer modules / @layer exceptions.
  { out: "vedmak-rare.min.css", layer: "system", files: ["rare-textures.css", "browser.css", "contracts-board.css", "storage-sheet.css", "tome-dialogs.css", "party-camp.css", "lifepath.css", "wizard.css", "investigation.css", "ofir.css", "tavern.css", "settlement.css", "army.css", "realm-sheet.css", "gm-screen.css", "calendar.css", "settings.css", "hunting.css", "chronicles.css", "estate.css", "siege.css", "relations.css", "scene-studio.css", "campaign-tools.css", "tome-sheet.css", "party-journal.css", "player-trade.css", "tome-library.css", "party-transport.css", "craft-workbench.css", "ritual-master.css", "atmosphere-director.css"] }
];

function buildCss(files, layer = null) {
  const entry = files.map(f => `@imp` + `ort "./${f}";`).join("\n");
  const raw = execFileSync(process.execPath, [
    esbuild, "--bundle", "--minify", "--loader=css",
    "--external:../fonts/*", "--external:../assets/*", "--external:assets/*"
  ], { cwd: CSS_DIR, input: entry });
  if (!layer) return raw;
  return Buffer.from(`@layer ${layer}{${raw.toString("utf8").trim()}}\n`, "utf8");
}

const cssResults = CSS_BUNDLES.map(b => {
  const outPath = path.join(CSS_DIR, b.out);
  const buf = buildCss(b.files, b.layer);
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
const coreChunkEntry = [...builtChunks.entries()].find(([k]) => /^core-[A-F0-9]+\.mjs$/i.test(k));
const eagerKb = (fs.statSync(OUT).size + (coreChunkEntry ? coreChunkEntry[1].length : 0)) / 1024;
const lazyEntries = [...builtChunks.entries()].filter(([k]) => !/^core-[A-F0-9]+\.mjs$/i.test(k));
const lazyKb = lazyEntries.reduce((s, [, b]) => s + b.length, 0) / 1024;
console.log(`Собран ${path.relative(ROOT, OUT)}${coreChunkEntry ? ` + chunks/${coreChunkEntry[0]}` : ""} (${eagerKb.toFixed(0)} КБ старт, ${coreChunkEntry ? 2 : 1} файл.) + ${lazyEntries.length} ленивых чанков (${lazyKb.toFixed(0)} КБ).`);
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
