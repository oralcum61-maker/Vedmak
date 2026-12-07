// Статические проверки системы без запуска Foundry.
// Запуск: node tools/check.mjs                 — всё (параллельный node --check)
//         node tools/check.mjs --changed       — только изменённые в git файлы и затронутые разделы (~1–2 с)
//         node tools/check.mjs packs templates — только выбранные разделы: code, templates, styles, packs
//
//  code      — синтаксис модулей (node --check), именованные импорты, настройки, кнопки data-action;
//  templates — шаблоны компилируются (handlebars берётся из Foundry по FOUNDRY_APP или из node_modules),
//              пути к шаблонам существуют, подшаблоны зарегистрированы в TEMPLATE_PATHS (module/helpers.mjs);
//  packs     — packs-src против схем TypeDataModel, ссылки Compendium.vedmak.…, картинки системы,
//              значки Foundry (если найдена папка Foundry), повторы значков.
// Ошибки дают код выхода 1, предупреждения — нет.

import { createRequire } from "node:module";
import { execFile, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runScopeLint } from "./scope-lint.mjs";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FOUNDRY_APP = process.env.FOUNDRY_APP ?? "D:/FoundryVTT-WindowsPortable-14.365/App/resources/app";
const HAS_FOUNDRY = fs.existsSync(path.join(FOUNDRY_APP, "package.json"));

const SECTIONS = { code: "код", templates: "шаблоны", styles: "стили", packs: "компендиумы" };
const cliArgs = process.argv.slice(2);
const CHANGED_ONLY = cliArgs.includes("--changed");
const explicitSelected = cliArgs.filter(a => a in SECTIONS);

/** Список изменённых и новых файлов из `git status --porcelain` (относительные пути POSIX). */
function getGitChangedFiles() {
  if (!CHANGED_ONLY) return null;
  const r = spawnSync("git", ["status", "--porcelain", "-uall"], { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0) return null;
  const set = new Set();
  for (const line of r.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let p = line.slice(3).trim();
    if (p.includes(" -> ")) p = p.split(" -> ").pop().trim();
    p = p.replace(/^"(.*)"$/, "$1").replace(/\\/g, "/");
    if (p) set.add(p);
  }
  return set;
}

const changedSet = getGitChangedFiles();
const autoSelected = (() => {
  if (explicitSelected.length) return explicitSelected;
  if (!changedSet) return [];
  if (!changedSet.size) return ["code"];
  const pick = new Set();
  for (const f of changedSet) {
    if (f.endsWith(".mjs") || f === "system.json") pick.add("code");
    if (f.endsWith(".hbs")) { pick.add("templates"); pick.add("code"); }
    if (f.endsWith(".css")) pick.add("styles");
    if (f.startsWith("packs-src/") || f.startsWith("module/data/") || /^tools\/.*-data\.mjs$/.test(f)) pick.add("packs");
  }
  return pick.size ? [...pick] : ["code"];
})();
const run = key => !autoSelected.length || autoSelected.includes(key);

const errors = new Map();   // сообщение → число повторов
const warnings = new Map();
const add = (map, section, msg) => map.set(`[${section}] ${msg}`, (map.get(`[${section}] ${msg}`) ?? 0) + 1);
const err = (section, msg) => add(errors, section, msg);
const warn = (section, msg) => add(warnings, section, msg);

const read = f => fs.readFileSync(f, "utf8");
const rel = f => path.relative(ROOT, f).split(path.sep).join("/");

/** Файлы с расширением, без служебных папок, макетов и собранных пакетов. */
function listFiles(dir, ext) {
  const skip = new Set([".git", "node_modules", "dist", "chunks", "design", "packs", "packs-src", "assets", "fonts", "graphify-out",
    // перенос облика в Claude Design (.design-sync/NOTES.md): чужие скрипты и сборка
    ".ds-sync", ".ds-src", "ds-bundle", ".design-sync"]);
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!skip.has(entry.name)) out.push(...listFiles(path.join(dir, entry.name), ext)); }
    else if (entry.name.endsWith(ext) && entry.name !== "vedmak.bundle.mjs") out.push(path.join(dir, entry.name));
  }
  return out.sort();
}

/* -------------------------------------------------------------------------- */
/*  Код                                                                       */
/* -------------------------------------------------------------------------- */

/** Действия, которые Foundry обрабатывает сам (ApplicationV2, DocumentSheetV2, ActiveEffectConfig). */
const BUILTIN_ACTIONS = new Set(["tab", "editImage", "addChange", "deleteChange", "close", "toggleControls"]);

async function checkSyntaxParallel(fileList) {
  const S = SECTIONS.code;
  const concurrency = Math.min(8, Math.max(2, os.cpus()?.length || 4));
  let idx = 0;
  const worker = async () => {
    while (idx < fileList.length) {
      const f = fileList[idx++];
      try {
        await execFileAsync(process.execPath, ["--check", f], { encoding: "utf8" });
      } catch (e) {
        const stderr = String(e.stderr ?? e.message ?? "");
        err(S, `${rel(f)}: ${stderr.split("\n").find(l => /Error/.test(l)) ?? stderr.trim()}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, fileList.length) }, worker));
}

async function checkCode() {
  const S = SECTIONS.code;
  const files = listFiles(ROOT, ".mjs");
  const syntaxTargets = changedSet
    ? files.filter(f => changedSet.has(rel(f)))
    : files;
  await checkSyntaxParallel(syntaxTargets);

  // Удаление ключа старым видом «-=имя»: в v14 устарело (_del), при строгой совместимости обновление обрывается —
  // так «не работала» кнопка удаления ресурса со склада поселения
  for (const f of files) {
    if (!/[/\\]module[/\\]|vedmak\.mjs$/.test(f)) continue;
    read(f).split("\n").forEach((line, i) => {
      if (/["'`.]-=[\w$]/.test(line) && !/^\s*\/\//.test(line)) err(S, `${rel(f)}:${i + 1}: удаление ключа «-=…» устарело — передайте значение _del`);
    });
  }

  // Именованные импорты между модулями системы
  const exportsOf = new Map();
  for (const f of files) {
    const s = read(f);
    const names = new Set();
    for (const m of s.matchAll(/export\s+(?:async\s+)?(?:function\*?|class|const|let|var)\s+([\w$]+)/g)) names.add(m[1]);
    for (const m of s.matchAll(/export\s*\{([^}]*)\}/g)) {
      for (const part of m[1].split(",")) { const n = part.trim().split(/\s+as\s+/).pop(); if (n) names.add(n); }
    }
    exportsOf.set(path.normalize(f), names);
  }
  for (const f of files) {
    const s = read(f);
    for (const m of s.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
      if (!m[2].startsWith(".")) continue;
      const names = exportsOf.get(path.normalize(path.join(path.dirname(f), m[2])));
      if (!names) { err(S, `${rel(f)}: нет модуля ${m[2]}`); continue; }
      for (const part of m[1].split(",")) {
        const n = part.trim().split(/\s+as\s+/)[0];
        if (n && !names.has(n)) err(S, `${rel(f)}: ${m[2]} не экспортирует ${n}`);
      }
    }
    for (const m of s.matchAll(/import\s+(?:\*\s+as\s+[\w$]+\s+from\s+|[\w$]+\s+from\s+)?["'](\.[^"']+)["']/g)) {
      if (!exportsOf.has(path.normalize(path.join(path.dirname(f), m[1])))) err(S, `${rel(f)}: нет модуля ${m[1]}`);
    }
  }

  // Манифест: всё, на что ссылается system.json, существует (модули, стили, языки, пакеты, картинки)
  try {
    const manifest = JSON.parse(read(path.join(ROOT, "system.json")));
    const needed = [
      ...(manifest.esmodules ?? []), ...(manifest.styles ?? []),
      ...(manifest.languages ?? []).map(l => l.path), ...(manifest.packs ?? []).map(p => p.path)
    ];
    for (const s of strings(manifest)) if (s.startsWith("systems/vedmak/")) needed.push(s.slice("systems/vedmak/".length));
    for (const p of new Set(needed)) if (p && !fs.existsSync(path.join(ROOT, p))) err(S, `system.json: нет файла ${p}`);
  } catch (e) {
    err(S, `system.json: не JSON — ${e.message}`);
  }

  // Настройки: всё, что читается, зарегистрировано
  const all = files.map(read).join("\n");
  const settingRe = verb => new RegExp(`settings\\.${verb}\\(\\s*(?:SYSTEM_ID|SYS|["']vedmak["'])\\s*,\\s*["'](\\w+)`, "g");
  const registered = new Set([...all.matchAll(settingRe("register"))].map(m => m[1]));
  for (const m of all.matchAll(settingRe("(?:get|set)"))) {
    if (!registered.has(m[1])) err(S, `настройка «${m[1]}» читается, но не зарегистрирована`);
  }

  // Кнопки data-action: у каждой есть обработчик в actions: {…} (эвристика — поэтому предупреждение)
  const templates = listFiles(path.join(ROOT, "templates"), ".hbs");
  const handled = new Set(BUILTIN_ACTIONS);
  for (const f of files) {
    const s = read(f);
    for (const m of s.matchAll(/actions\s*:\s*\{/g)) {
      let depth = 1, j = m.index + m[0].length;
      const start = j;
      while (depth && j < s.length) { if (s[j] === "{") depth++; else if (s[j] === "}") depth--; j++; }
      for (const k of s.slice(start, j - 1).matchAll(/(?:^|[,{\n])\s*([A-Za-z_]\w*)\s*(?=[:,(\n}])/g)) {
        handled.add(k[1]);
        // «tab» ядро ApplicationV2 обрабатывает само (_onClickTab → changeTab, нужна data-group): свой обработчик
        // с этим именем не вызывается, а щелчок без data-group падает (лист поселения, 3.2.0)
        if (k[1] === "tab") err(S, `${rel(f)}: своё действие «tab» в actions — имя занято ядром; назовите иначе`);
      }
    }
  }
  for (const f of [...templates, ...files]) {
    for (const m of read(f).matchAll(/data-action=\\?["']([\w-]+)/g)) {
      if (!handled.has(m[1])) warn(S, `${rel(f)}: у кнопки data-action="${m[1]}" не найден обработчик`);
    }
  }

  // Семантические проверки (звуки, ассеты, кириллический \b, ключи навыков, release BUILD_ONLY)
  const soundsFile = path.join(ROOT, "module/fx/sounds.mjs");
  if (fs.existsSync(soundsFile)) {
    const ss = read(soundsFile);
    const recM = ss.match(/const RECIPES\s*=\s*\{([\s\S]*?)\n\};/);
    const recipes = new Set();
    if (recM) {
      for (const m of recM[1].matchAll(/^\s*(?:"([^"]+)"|([a-zA-Z0-9_-]+))\s*:/gm)) recipes.add(m[1] || m[2]);
    }
    for (const f of files) {
      if (!/[/\\]module[/\\]|vedmak\.mjs$/.test(f)) continue;
      for (const m of read(f).matchAll(/playSound\(\s*["']([^"']+)["']/g)) {
        if (!recipes.has(m[1])) err(S, `${rel(f)}: неизвестный ключ звука playSound("${m[1]}") (нет в RECIPES)`);
      }
    }
    // Проверка .ogg файлов, упомянутых в sounds.mjs
    for (const m of ss.matchAll(/["']([a-z0-9_-]+\.ogg)["']/gi)) {
      if (!fs.existsSync(path.join(ROOT, "assets/sounds", m[1]))) err(S, `module/fx/sounds.mjs: нет файла assets/sounds/${m[1]}`);
    }
  }
  // Проверка курсоров, перечисленных в CURSORS (module/core/cursors.mjs или vedmak.mjs)
  const curFile = fs.existsSync(path.join(ROOT, "module/core/cursors.mjs"))
    ? path.join(ROOT, "module/core/cursors.mjs")
    : path.join(ROOT, "vedmak.mjs");
  const curM = read(curFile).match(/(?:export\s+)?const CURSORS\s*=\s*\{([\s\S]*?)\n\};/);
  if (curM) {
    for (const m of curM[1].matchAll(/:\s*\[\s*["']([^"']+)["']/g)) {
      if (!fs.existsSync(path.join(ROOT, "assets/cursors", `${m[1]}.svg`))) {
        err(S, `${rel(curFile)}: нет файла курсора assets/cursors/${m[1]}.svg`);
      }
    }
  }
  // Проверка отсутствия циклических статических JS-импортов (граф модулей должен оставаться DAG)
  {
    const modFiles = files.filter(f => /[/\\]module[/\\]|vedmak\.mjs$/.test(f));
    const adj = new Map();
    for (const f of modFiles) {
      const key = rel(f);
      const deps = [];
      for (const m of read(f).matchAll(/(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?["'](\.[^"']+\.mjs)["']/g)) {
        deps.push(rel(path.resolve(path.dirname(f), m[1])));
      }
      adj.set(key, deps);
    }
    const vis = new Set(), stack = new Set(), seenCycles = new Set();
    const dfs = (u, chain) => {
      vis.add(u); stack.add(u);
      for (const v of adj.get(u) ?? []) {
        if (!adj.has(v)) continue;
        if (stack.has(v)) {
          const cyc = chain.slice(chain.indexOf(v)).concat(v);
          const sig = [...cyc].slice(0, -1).sort().join("|");
          if (!seenCycles.has(sig)) {
            seenCycles.add(sig);
            err(S, `циклический импорт: ${cyc.join(" → ")}`);
          }
        } else if (!vis.has(v)) dfs(v, chain.concat(v));
      }
      stack.delete(u);
    };
    for (const k of adj.keys()) if (!vis.has(k)) dfs(k, [k]);
  }
  // Запрет ASCII \b рядом с кириллицей в RegExp (в JS \b не распознаёт кириллические слова)
  for (const f of files) {
    if (!/[/\\]module[/\\]|vedmak\.mjs$/.test(f)) continue;
    read(f).split("\n").forEach((line, i) => {
      if (/^\s*\/\//.test(line)) return;
      if (/\/[^/\n]*(?:\\b[а-яёА-ЯЁ]|[а-яёА-ЯЁ]\\b)[^/\n]*\//.test(line)) {
        err(S, `${rel(f)}:${i + 1}: ASCII \\b рядом с кириллицей в RegExp не работает в JS`);
      }
    });
  }
  // Значки Foundry в коде (аудит R3, DATA-1): путь «icons/…» должен существовать — иначе 404 и пустая картинка
  if (HAS_FOUNDRY) {
    for (const f of files) {
      if (!/[/\\]module[/\\]|vedmak\.mjs$/.test(f)) continue;
      read(f).split("\n").forEach((line, i) => {
        for (const m of line.matchAll(/["'`](icons\/[^"'`$]+\.(?:webp|svg|png|jpg))["'`]/g)) {
          if (!fs.existsSync(path.join(FOUNDRY_APP, "public", m[1]))) err(S, `${rel(f)}:${i + 1}: нет значка Foundry ${m[1]}`);
        }
      });
    }
  } else warn(S, `значки Foundry (icons/…) в коде не проверены: папка Foundry не найдена (FOUNDRY_APP=${FOUNDRY_APP})`);
  // Проверка release.mjs BUILD_ONLY против импортов build-packs.mjs
  const bpPath = path.join(ROOT, "tools/build-packs.mjs");
  const relPath = path.join(ROOT, "tools/release.mjs");
  if (fs.existsSync(bpPath) && fs.existsSync(relPath)) {
    const bpSrc = read(bpPath), relSrc = read(relPath);
    for (const m of bpSrc.matchAll(/from\s+["']\.\/([\w-]+\.mjs)["']/g)) {
      if (!relSrc.includes(`tools/${m[1]}`)) err(S, `tools/release.mjs: BUILD_ONLY не включает tools/${m[1]}, импортируемый build-packs.mjs`);
    }
  }
  // AST scope-линтер (no-undef, same-scope TDZ, дублирующиеся ключи объектов)
  const modOnly = files.filter(f => /[/\\]module[/\\]|vedmak\.mjs$/.test(f));
  const scopeRes = await runScopeLint(ROOT, modOnly);
  if (!scopeRes.available) warn(S, "AST scope-линтер пропущен: TypeScript не найден");
  else for (const msg of scopeRes.issues) err(S, msg);
  return `${files.length} модулей${scopeRes.available ? " + AST" : ""}`;
}

/* -------------------------------------------------------------------------- */
/*  Шаблоны                                                                   */
/* -------------------------------------------------------------------------- */

function loadHandlebars() {
  const requires = [];
  if (HAS_FOUNDRY) requires.push(createRequire(path.join(FOUNDRY_APP, "package.json")));
  requires.push(createRequire(import.meta.url));
  for (const req of requires) {
    try { return req("handlebars"); } catch { /* следующий источник */ }
  }
  return null;
}

function checkTemplates() {
  const S = SECTIONS.templates;
  const templates = listFiles(path.join(ROOT, "templates"), ".hbs");
  const Handlebars = loadHandlebars();
  if (!Handlebars) {
    warn(S, "handlebars не найден — компиляция пропущена (укажите FOUNDRY_APP или выполните npm i --no-save handlebars)");
  } else {
    for (const f of templates) {
      try { Handlebars.precompile(read(f)); }
      catch (e) { err(S, `${rel(f)}: ${e.message.split("\n")[0]}`); }
    }
  }
  // Пути к шаблонам и регистрация подшаблонов: {{> …}} работает, только если путь есть в TEMPLATE_PATHS
  const preloaded = new Set([...read(path.join(ROOT, "module/helpers.mjs"))
    .matchAll(/["']systems\/vedmak\/(templates\/[^"']+\.hbs)["']/g)].map(m => m[1]));
  for (const f of [...listFiles(ROOT, ".mjs"), ...templates]) {
    const s = read(f);
    for (const m of s.matchAll(/systems\/vedmak\/(templates\/[\w\-/]+\.hbs)/g)) {
      if (!fs.existsSync(path.join(ROOT, m[1]))) err(S, `${rel(f)}: нет файла ${m[1]}`);
    }
    // Окна поселения и войска (module/apps/realm-dialog.mjs) берут шаблон по имени: realmPrompt("recruit") → realm/recruit.hbs
    for (const m of s.matchAll(/realmPrompt\(\s*["']([\w-]+)["']/g)) {
      if (!fs.existsSync(path.join(ROOT, `templates/dialog/realm/${m[1]}.hbs`))) err(S, `${rel(f)}: нет шаблона окна templates/dialog/realm/${m[1]}.hbs`);
    }
    if (!f.endsWith(".hbs")) continue;
    for (const m of s.matchAll(/\{\{>\s*["']systems\/vedmak\/(templates\/[^"']+\.hbs)["']/g)) {
      if (!preloaded.has(m[1])) err(S, `${rel(f)}: подшаблон ${m[1]} не зарегистрирован в TEMPLATE_PATHS (module/helpers.mjs)`);
    }
  }
  return `${templates.length} шаблонов${Handlebars ? "" : " (без компиляции)"}`;
}

/* -------------------------------------------------------------------------- */
/*  Компендиумы                                                               */
/* -------------------------------------------------------------------------- */

/** Тот же id, что даёт tools/build-packs.mjs записи без _id. */
function stableId(key) {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  let n = BigInt("0x" + crypto.createHash("sha1").update(key).digest("hex"));
  let out = "";
  while (out.length < 16) { out += alphabet[Number(n % 62n)]; n /= 62n; }
  return out;
}

/** Заглушки foundry.data.fields: схемы моделей собираются как дерево полей, без Foundry. */
function stubFoundry() {
  class Field {
    constructor(a, b) {
      this.kind = this.constructor.name;
      if (this.kind === "SchemaField") { this.fields = a ?? {}; this.opts = b ?? {}; }
      else if (["ArrayField", "SetField", "TypedObjectField"].includes(this.kind)) { this.element = a; this.opts = b ?? {}; }
      else this.opts = a ?? {};
    }
  }
  const kinds = {};
  const fields = new Proxy({}, {
    get: (_, name) => typeof name === "string" ? (kinds[name] ??= ({ [name]: class extends Field {} })[name]) : undefined
  });
  globalThis.foundry ??= {
    data: { fields },
    abstract: { TypeDataModel: class { static defineSchema() { return {}; } } },
    utils: { deepClone: x => structuredClone(x), mergeObject: (a, b) => Object.assign(a, b), getProperty: () => undefined }
  };
  globalThis.CONFIG ??= { VEDMAK: {} };
  globalThis.game ??= { i18n: { localize: s => s }, settings: { get: () => undefined, settings: new Map() } };
  globalThis.Hooks ??= { on() {}, once() {} };
  return fields;
}

/** Проверить значение по полю схемы; проблемы копятся в note(вид, путь+суть). */
function checkField(field, value, p, note) {
  if (value === undefined) return;
  if (value === null) {
    if (field.opts?.nullable === false) note(`${p}: null в поле без null`);
    return;
  }
  const choice = v => {
    let ch = field.opts?.choices;
    if (typeof ch === "function") { try { ch = ch(); } catch { return; } }
    const keys = Array.isArray(ch) ? ch : Object.keys(ch ?? {});
    if (keys.length && !keys.map(String).includes(String(v))) note(`${p}: «${v}» вне списка choices`);
  };
  switch (field.kind) {
    case "SchemaField":
      if (typeof value !== "object" || Array.isArray(value)) return note(`${p}: ожидался объект`);
      for (const [k, v] of Object.entries(value)) {
        const sub = field.fields[k];
        const q = p ? `${p}.${k}` : k;
        if (!sub) note(`${q}: поля нет в схеме — Foundry его выбросит`);
        else checkField(sub, v, q, note);
      }
      return;
    case "NumberField": {
      const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
      if (typeof n !== "number" || Number.isNaN(n)) return note(`${p}: не число`);
      if (field.opts.integer && !Number.isInteger(n)) note(`${p}: дробное в целом поле`);
      if (field.opts.min !== undefined && n < field.opts.min) note(`${p}: меньше min ${field.opts.min}`);
      if (field.opts.max !== undefined && n > field.opts.max) note(`${p}: больше max ${field.opts.max}`);
      if (field.opts.choices) choice(n);
      return;
    }
    case "StringField": case "HTMLField": case "FilePathField": case "DocumentUUIDField": case "ColorField":
      if (typeof value !== "string") return note(`${p}: не строка`);
      if (field.opts.choices) choice(value);
      return;
    case "BooleanField":
      if (typeof value !== "boolean") note(`${p}: не булево`);
      return;
    case "ArrayField": case "SetField":
      if (!Array.isArray(value)) return note(`${p}: не массив`);
      for (const v of value) checkField(field.element, v, `${p}[]`, note);
      return;
    case "TypedObjectField":
      if (typeof value !== "object") return note(`${p}: не объект`);
      for (const v of Object.values(value)) checkField(field.element, v, `${p}.*`, note);
      return;
    default:
  }
}

/** Все строки внутри документа. */
function* strings(obj) {
  if (typeof obj === "string") yield obj;
  else if (Array.isArray(obj)) for (const v of obj) yield* strings(v);
  else if (obj && typeof obj === "object") for (const v of Object.values(obj)) yield* strings(v);
}

async function checkPacks() {
  const S = SECTIONS.packs;
  const dir = path.join(ROOT, "packs-src");
  const packs = {};
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".json")).sort()) {
    try { packs[file.slice(0, -5)] = JSON.parse(read(path.join(dir, file))); }
    catch (e) { err(S, `packs-src/${file}: не JSON — ${e.message}`); }
  }
  // Правки поверх генераторов: проверяется то, что попадёт в компендиумы
  const { applyOverrides } = await import(pathToFileURL(path.join(ROOT, "tools/pack-overrides.mjs")));
  const overrides = applyOverrides(packs);
  for (const s of overrides.skipped) warn(S, `tools/pack-overrides.mjs: ${s}`);

  // Схемы моделей
  const fields = stubFoundry();
  const { ACTOR_MODELS, ITEM_MODELS } = await import(pathToFileURL(path.join(ROOT, "module/data/_module.mjs")));
  const schemas = new Map();
  const schemaFor = (models, type) => {
    if (!schemas.has(type)) schemas.set(type, new fields.SchemaField(models[type].defineSchema()));
    return schemas.get(type);
  };
  const schemaIssues = new Map(); // суть → { count, examples }
  let docs = 0;
  // Внутри компендиума Foundry показывает не больше трёх уровней папок (maxFolderDepth = FOLDER_MAX_DEPTH − 1):
  // запись в папке глубже просто не видна
  const deep = new Map();
  for (const [pack, list] of Object.entries(packs)) {
    for (const d of list) if (Array.isArray(d.folder) && d.folder.length > 3) {
      const key = `${pack}: ${d.folder.slice(0, 2).join(" / ")}`;
      deep.set(key, (deep.get(key) ?? 0) + 1);
    }
  }
  for (const [key, n] of deep) err(S, `${key}: записи глубже трёх уровней папок (${n}) — Foundry их не покажет`);
  for (const [pack, list] of Object.entries(packs)) {
    for (const d of list) {
      if (pack === "macros") {
        const where = `${pack}: ${d.name ?? "(без имени)"}`;
        if (typeof d.name !== "string" || !d.name.trim()) err(S, `${where}: пустое имя макроса`);
        if (!["script", "chat"].includes(d.type)) err(S, `${where}: недопустимый тип макроса «${d.type}»`);
        if (d.scope !== undefined && !["global", "actors"].includes(d.scope)) err(S, `${where}: недопустимый scope «${d.scope}»`);
        if (typeof d.command !== "string" || !d.command.trim()) err(S, `${where}: пустая команда макроса`);
        else if (d.type === "script") {
          try { new (Object.getPrototypeOf(async function () {}).constructor)(d.command); }
          catch (e) { err(S, `${where}: синтаксическая ошибка JS — ${e.message}`); }
        }
        docs++;
        continue;
      }
      for (const [doc, where] of [[d, `${pack}: ${d.name}`], ...(d.items ?? []).map(i => [i, `${pack}: ${d.name} → ${i.name}`])]) {
        if (!doc.type || !doc.system) continue;
        const models = ITEM_MODELS[doc.type] ? ITEM_MODELS : ACTOR_MODELS[doc.type] ? ACTOR_MODELS : null;
        if (!models) { err(S, `${where}: нет модели для типа «${doc.type}»`); continue; }
        docs++;
        checkField(schemaFor(models, doc.type), doc.system, "", issue => {
          const key = `${doc.type}.${issue}`;
          const rec = schemaIssues.get(key) ?? { count: 0, examples: [] };
          rec.count++;
          if (rec.examples.length < 2) rec.examples.push(where);
          schemaIssues.set(key, rec);
        });
      }
    }
  }
  for (const [key, { count, examples }] of schemaIssues) {
    err(S, `схема ${key} — ${count}× (напр. ${examples.join("; ")})`);
  }

  // Ссылки Compendium.vedmak.<пак>.<Тип>.<id>[.<Вложенный>.<id>]
  const ids = {};
  const nested = new Map();
  for (const [pack, list] of Object.entries(packs)) {
    ids[pack] = new Set();
    for (const d of list) {
      const id = d._id ?? stableId(`${pack}:${d.type}:${d.name}`);
      ids[pack].add(id);
      for (const key of ["items", "pages", "results"]) {
        for (const [j, child] of (d[key] ?? []).entries()) {
          nested.set(`${pack}.${id}.${child._id ?? stableId(`${pack}:${id}:${key}:${j}`)}`, true);
        }
      }
    }
  }
  const uuidRe = /Compendium\.vedmak\.(\w+)\.(?:Item|Actor|RollTable|JournalEntry|Macro)\.([A-Za-z0-9]{16})(?:\.(?:Item|JournalEntryPage|TableResult)\.([A-Za-z0-9]{16}))?/g;
  const imgRe = /systems\/vedmak\/[^\s"'<>)\]]+?\.(?:webp|png|jpe?g|svg|gif)/gi;
  const coreRe = /(?<![\w/.-])icons\/[\w\-/]+\.(?:webp|png|jpe?g|svg|gif)/gi;
  let links = 0;
  const coreUnchecked = new Set();
  for (const [pack, list] of Object.entries(packs)) {
    for (const d of list) {
      const where = `${pack}: ${d.name}`;
      for (const s of strings(d)) {
        for (const m of s.matchAll(uuidRe)) {
          links++;
          const ok = ids[m[1]]?.has(m[2]) && (!m[3] || nested.has(`${m[1]}.${m[2]}.${m[3]}`));
          if (!ok) err(S, `${where}: битая ссылка ${m[0]}`);
        }
        for (const m of s.matchAll(imgRe)) {
          const file = path.join(ROOT, m[0].slice("systems/vedmak/".length));
          // Маска токена Foundry (randomImg): «token-milva*.webp» — нужен хотя бы один подходящий файл
          const found = m[0].includes("*")
            ? (() => { const re = new RegExp(`^${path.basename(file).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
                return fs.existsSync(path.dirname(file)) && fs.readdirSync(path.dirname(file)).some(f => re.test(f)); })()
            : fs.existsSync(file);
          if (!found) err(S, `${where}: нет картинки ${m[0]}`);
        }
        for (const m of s.matchAll(coreRe)) {
          if (!HAS_FOUNDRY) coreUnchecked.add(m[0]);
          else if (!fs.existsSync(path.join(FOUNDRY_APP, "public", m[0]))) err(S, `${where}: нет значка Foundry ${m[0]}`);
        }
      }
    }
  }
  if (coreUnchecked.size) {
    warn(S, `${coreUnchecked.size} значков Foundry (icons/…) не проверено: папка Foundry не найдена (FOUNDRY_APP=${FOUNDRY_APP})`);
  }

  // Повторы значков: одна картинка на разные предметы (чертежи и формулы — намеренно по роду бумаги)
  const byImg = new Map();
  for (const [pack, list] of Object.entries(packs)) {
    if (["bestiary", "pregens", "tables", "generators", "chargen", "rules", "recipes"].includes(pack)) continue;
    for (const d of list) {
      if (!d.img) continue;
      if (!byImg.has(d.img)) byImg.set(d.img, new Set());
      byImg.get(d.img).add(d.name);
    }
  }
  const dups = [...byImg].filter(([, names]) => names.size > 1).sort((a, b) => b[1].size - a[1].size);
  for (const [img, names] of dups) warn(S, `повтор значка ${names.size}× ${img}: ${[...names].slice(0, 6).join(", ")}${names.size > 6 ? "…" : ""}`);

  return `${docs} документов, ${links} ссылок, повторов значков — ${dups.length}`;
}

/**
 * Стили: селекторы, из-за которых браузер пересчитывает стили всей страницы.
 * - `:active` у body или html (PLAN 4.163): кнопка мыши, зажатая где угодно, делает body «нажатым»; правило
 *   с наследуемым свойством (курсор) пересчитывало всю страницу на каждое нажатие и отпускание — лаги при сдвиге сцены.
 * - атрибут style с потомками (`[style*=…] *`, PLAN 4.155): любое изменение style (сдвиг окна) пересчитывало поддерево.
 * - «body, затем `*`» (`body.system-vedmak *`, PLAN 4.168): предок, который есть у всего, не отбрасывается фильтром
 *   Блума — правило сопоставляется с каждым элементом; в трассе селекторов (tools/bench/freeze.mjs) — самое дорогое у системы.
 *   Нужно правило на всё — `*` без предка; вес, если нужен, — `:not(.vd-x)` (класс) и `:not(vd-x)` (тег).
 * - префикс классов раздела (худ, нексус, пауза, поселение, армия) в общих стилях листа или наоборот (PLAN 4.197):
 *   пауза описала `.vp-chain` — так же называлась колонка веток профессии в листе, и дерево навыков сплющилось.
 */
const FEATURE_STYLES = new Set(["hud.css", "nexus.css", "pause.css", "settlement.css", "army.css", "gm-screen.css"]);
function checkStyles() {
  const S = SECTIONS.styles;
  let rules = 0;
  const prefixes = new Map();
  const stylesRoot = path.join(ROOT, "styles");
  const allCssAbs = listFiles(stylesRoot, ".css").filter(f => !f.endsWith(".min.css"));
  const relCss = f => path.relative(stylesRoot, f).split(path.sep).join("/");
  for (const abs of allCssAbs) {
    const file = relCss(abs);
    const css = fs.readFileSync(abs, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.replace(/url\([^)]*\)/g, "").matchAll(/\.([a-z]{2,3})-[a-z0-9-]+/g)) {
      if (m[1] === "vd") continue; // общий префикс системы
      if (!prefixes.has(m[1])) prefixes.set(m[1], new Map());
      if (!prefixes.get(m[1]).has(file)) prefixes.get(m[1]).set(file, m[0]);
    }
    for (const m of css.matchAll(/([^{}]+)\{/g)) {
      const head = m[1].trim();
      if (!head || head.startsWith("@")) continue;
      rules++;
      for (const sel of head.split(",").map(x => x.trim())) {
        if (/^(html|body)\b[^\s>+~]*:active/.test(sel)) err(S, `${file}: «${sel}» — :active у ${sel.split(/[.:#[]/)[0]} пересчитывает всю страницу на каждый щелчок`);
        if (/\[style[*^$~|]?=[^\]]*\][^,]*[\s>+~]\S/.test(sel)) err(S, `${file}: «${sel}» — селектор по атрибуту style с потомками пересчитывает поддерево при каждом сдвиге`);
        // Предок, который есть почти у всего (body/html без условий или с классами, что висят всегда): фильтр Блума
        // по предкам такое правило не отбрасывает — оно сопоставляется с каждым элементом. `.hm *` и `body.vd-wait *` —
        // дешёвые: у большинства элементов нужного предка нет, и они отбрасываются сразу.
        if (/^(html|body)((\.(system-vedmak|vedmak-cursor|game|vd-hud))*)\s+\*(\s*$|::?[\w-]+$)/.test(sel)) err(S, `${file}: «${sel}» — «${sel.split(/\s/)[0]} *» сопоставляется с каждым элементом страницы; нужно «*» без предка или точные теги`);
      }
    }
  }
  // Выпадающий список — один шаблон (PLAN 4.303): облик <select> задан только в styles/core/select.css, в остальных
  // файлах у него лишь раскладка (width, flex, margin…) и размер переменными --vd-sel-*. Курсоры — свой раздел стилей;
  // выбор поверх карточки жизненного пути (.lp-pick select) — прозрачный слой во всю карточку, не список на вид.
  const SELECT_LOOK = /(?<![-\w])(background(?:-color|-image)?|border(?:-color|-radius|-width|-style)?|color|font(?:-size|-family|-weight)?|height|min-height|padding(?:-left|-right|-top|-bottom)?|box-shadow|appearance|text-transform|letter-spacing|line-height|outline)\s*:/;
  for (const abs of allCssAbs) {
    const file = relCss(abs);
    if (file === "core/select.css") continue;
    const css = fs.readFileSync(abs, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const head = m[1].trim();
      if (!head || head.startsWith("@")) continue;
      const sel = head.split(",").map(x => x.trim()).find(x => /(^|[\s>+~(])select(?![\w-])[^\s>+~]*$/.test(x) && !/\.lp-pick\s+select$/.test(x));
      const prop = sel && m[2].match(SELECT_LOOK)?.[1];
      if (prop) err(S, `${file}: «${sel}» — оформление списка вне шаблона (${prop}); облик <select> — только в styles/core/select.css, здесь раскладка или --vd-sel-h/--vd-sel-fs`);
    }
  }
  // Поле ввода — один шаблон (PLAN 4.304): фон и кромка поля — переменные --vd-field* из core/engraving.css или прозрачность
  // (строчные числа, подписи-поля). Особые поля — свои по смыслу: бумага заметок ширмы, кровь вампира, монета кошелька,
  // строки биографии и мастера создания (линия на коже), полоса календаря
  const FIELD_OWN = /\.gs-notes|\.pf-blood-row|\.vv-blood|\.coin-main|\.bio-tab|\.basics \.line|\.cal-rail|\.vd-est-wage-edit\.is-custom/;
  const FIELD_OK = /^(?:transparent|none|0|inherit|unset|initial|(?:\d+px\s+)?(?:solid\s+)?(?:transparent|var\(--vd-field[\w-]*\))|var\(--vd-field[\w-]*\))$/;
  for (const abs of allCssAbs) {
    const file = relCss(abs);
    if (file.endsWith(".min.css")) continue;
    const css = fs.readFileSync(abs, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const head = m[1].trim();
      if (!head || head.startsWith("@")) continue;
      // Запятые и пробелы внутри :is()/:has() — не разделители; :has(input:checked) — подсветка плашки, а не поле
      const parts = []; let depth = 0, cur = "";
      for (const ch of head) {
        if (ch === "(") depth++; else if (ch === ")") depth--;
        if (ch === "," && !depth) { parts.push(cur.trim()); cur = ""; } else cur += ch;
      }
      parts.push(cur.trim());
      const subject = x => {
        let flat = x.replace(/:has\((?:[^()]|\([^()]*\))*\)/g, ""), d = 0, last = "";
        for (const ch of flat) { if (ch === "(") d++; else if (ch === ")") d--; last = !d && /[\s>+~]/.test(ch) ? "" : last + ch; }
        return last;
      };
      const sel = parts.find(x => { const s = subject(x);
        return /(^|[(,\s])(input|textarea)(?![\w-])/.test(s) && !/checkbox|radio|range|color|file/.test(s) && !FIELD_OWN.test(x); });
      if (!sel) continue;
      for (const d of m[2].matchAll(/(?<![-\w])(background|background-color|border|border-color)\s*:\s*([^;]+)/g)) {
        const v = d[2].trim().replace(/\s*!important$/, "");
        if (!FIELD_OK.test(v)) err(S, `${file}: «${sel}» — оформление поля вне шаблона (${d[1]}: ${v}); фон и кромка поля — var(--vd-field…) или transparent`);
      }
    }
  }
  // Цветная полоска по левому краю карточки — примета шаблонного оформления (PLAN 4.304): состояние — кольцом, цветом
  // клейма или числа. Желобки между столбцами (A + B), вертикальные вкладки и сетка календаря — не полоски
  for (const abs of allCssAbs) {
    const file = relCss(abs);
    if (file.endsWith(".min.css")) continue;
    const css = fs.readFileSync(abs, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const head = m[1].trim().replace(/\s+/g, " ");
      // Рамка слева шириной 2–6 px — та же полоска; уголки-треугольники (border-block / прозрачные стороны) — не она
      const edge = /(?<![-\w])border-left\s*:\s*[2-6]px solid (?!transparent)/.test(m[2]) && !/border-block|solid transparent|::?before|::?after|nx-level/.test(head + m[2]);
      if (!(edge || /inset [2-4]px 0 0 (?:var|#|rgba?\()/.test(m[2])) || /\+ |sidebar-tab|nav\.tabs|option:checked|cal-cell/.test(head)) continue;
      err(S, `${file}: «${head.slice(-80)}» — цветная полоска по левому краю; состояние — кольцом (inset 0 0 0 1px) или цветом клейма`);
    }
  }
  // Префикс раздела — только в стилях разделов: иначе правило одного окна ложится на другое
  for (const [prefix, files] of prefixes) {
    const own = [...files.keys()].filter(f => FEATURE_STYLES.has(f)), common = [...files.keys()].filter(f => !FEATURE_STYLES.has(f));
    if (own.length && common.length) err(S, `классы «${prefix}-» есть и в ${own.join(", ")} (${files.get(own[0])}), и в ${common.join(", ")} (${files.get(common[0])}) — у раздела должен быть свой префикс`);
  }
  // Проверка: каждый исходный styles/**/*.css (кроме .min.css и подключённых через @import) должен быть в build-bundle.mjs
  const bbSrc = read(path.join(ROOT, "tools/build-bundle.mjs"));
  const importedCss = new Set();
  for (const abs of allCssAbs) {
    const raw = fs.readFileSync(abs, "utf8");
    for (const m of raw.matchAll(/@import\s+(?:url\()?["']([^"']+\.css)["']/g)) {
      const target = relCss(path.resolve(path.dirname(abs), m[1]));
      importedCss.add(target);
    }
  }
  for (const abs of allCssAbs) {
    const file = relCss(abs);
    if (!importedCss.has(file) && !bbSrc.includes(`"${file}"`)) {
      err(S, `styles/${file}: не включён в tools/build-bundle.mjs (не попадёт в CSS-бандл)`);
    }
  }
  return `${rules} правил`;
}

/* -------------------------------------------------------------------------- */

const summary = [];
if (run("code")) summary.push(`${SECTIONS.code}: ${await checkCode()}`);
if (run("templates")) summary.push(`${SECTIONS.templates}: ${checkTemplates()}`);
if (run("styles")) summary.push(`${SECTIONS.styles}: ${checkStyles()}`);
if (run("packs")) summary.push(`${SECTIONS.packs}: ${await checkPacks()}`);

const print = (title, map, limit) => {
  if (!map.size) return;
  console.log(`\n${title} (${map.size}):`);
  const lines = [...map].map(([msg, n]) => (n > 1 ? `${msg} — ${n}×` : msg));
  for (const line of lines.slice(0, limit)) console.log(`  ${line}`);
  if (lines.length > limit) console.log(`  … и ещё ${lines.length - limit}`);
};
console.log(`Проверено — ${summary.join("; ")}.`);
print("Ошибки", errors, 100);
print("Предупреждения", warnings, 25);
console.log(errors.size ? `\nИтог: ошибок ${errors.size}.` : "\nИтог: ошибок нет.");
process.exitCode = errors.size ? 1 : 0;
