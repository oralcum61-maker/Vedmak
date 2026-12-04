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

/* ---------------------------------------------------------------- JS */

const candidates = [process.env.ESBUILD, path.join(ROOT, ".ds-sync/node_modules/esbuild/bin/esbuild")].filter(Boolean);
const esbuild = candidates.find(p => fs.existsSync(p));
if (!esbuild) {
  console.error(`esbuild не найден: ${candidates.join(", ")}. Укажите путь в переменной ESBUILD.`);
  process.exit(2);
}

const target = check ? path.join(os.tmpdir(), `vedmak-bundle-check-${process.pid}.mjs`) : OUT;
execFileSync(process.execPath, [esbuild, `${NAME}/vedmak.mjs`, "--bundle", "--format=esm", "--minify-whitespace", "--minify-syntax",
  "--keep-names", "--banner:js=/* vedmak unified Radmin VPN bundle — built from vedmak.mjs */", `--outfile=${target}`,
  "--log-level=warning"], { cwd: PARENT, stdio: "inherit" });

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
  return zlib.gzipSync(Buffer.from(JSON.stringify(map)), { level: 9 });
}

const tplBuf = buildTemplates();
const tplOld = fs.existsSync(TPL_OUT) ? fs.readFileSync(TPL_OUT) : null;
const tplSame = !!tplOld && tplBuf.equals(tplOld);

if (check) {
  const same = fs.readFileSync(target).equals(fs.readFileSync(OUT));
  fs.rmSync(target);
  console.log(same ? "vedmak.bundle.mjs совпадает с исходниками." : "vedmak.bundle.mjs устарел: node tools/build-bundle.mjs");
  console.log(tplSame ? "templates-bundle.json.gz совпадает с шаблонами." : "templates-bundle.json.gz устарел: node tools/build-bundle.mjs");
  process.exit(same && tplSame ? 0 : 1);
}

console.log(`Собран ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} КБ).`);
if (tplSame) {
  console.log("Шаблоны не менялись: templates-bundle.json.gz прежний.");
} else {
  fs.writeFileSync(TPL_OUT, tplBuf);
  console.log(`Собран templates/templates-bundle.json.gz (${(tplBuf.length / 1024).toFixed(0)} КБ). Шаблоны изменились — `
    + "если версия системы та же, поднимите TPL_REV в module/helpers.mjs, иначе браузеры возьмут старые из IndexedDB.");
}
