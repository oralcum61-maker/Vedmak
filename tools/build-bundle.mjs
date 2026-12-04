// Пересобрать vedmak.bundle.mjs — единый JS-файл, который грузит Foundry (system.json → esmodules, выпуск 4.12.1:
// один запрос вместо полутора сотен модулей ускоряет загрузку по Radmin VPN). Исходники — vedmak.mjs и module/**;
// после любой правки кода бандл нужно пересобрать, иначе Foundry и автотесты увидят старый код.
//
//   node tools/build-bundle.mjs          — собрать
//   node tools/build-bundle.mjs --check  — только сравнить с собранным сейчас (код выхода 1, если бандл устарел)
//
// Нужен esbuild: путь в переменной ESBUILD или локальный .ds-sync/node_modules/esbuild (в репозиторий не входит).
// Сборка идёт из родительской папки репозитория: так в бандле пути модулей вида «vedmak/module/…», как в выпуске 4.12.1.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARENT = path.dirname(ROOT);
const NAME = path.basename(ROOT);
const OUT = path.join(ROOT, "vedmak.bundle.mjs");
const check = process.argv.includes("--check");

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

if (check) {
  const same = fs.readFileSync(target).equals(fs.readFileSync(OUT));
  fs.rmSync(target);
  console.log(same ? "vedmak.bundle.mjs совпадает с исходниками." : "vedmak.bundle.mjs устарел: node tools/build-bundle.mjs");
  process.exit(same ? 0 : 1);
}
console.log(`Собран ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} КБ).`);
