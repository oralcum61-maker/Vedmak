// Автотесты системы в настоящем Foundry: безголовый Edge входит в тестовый мир и выполняет сценарии.
//
//   node tools/bench/run.mjs                 — быстрый набор (tools/bench/scenarios, точечные проверки)
//   node tools/bench/run.mjs --parallel=2 --start — параллельный прогон в 2 изолированных песочницах Foundry
//   node tools/bench/run.mjs --reuse --start      — один браузер Edge на все сценарии (перезагрузка между ними)
//   node tools/bench/run.mjs полный          — обходы tools/bench/sweeps (каждое оружие, заклинание, рецепт и т. д.)
//   node tools/bench/run.mjs --browser=firefox — то же в Firefox (браузер автора; WebDriver BiDi, результаты — results/firefox)
//   node tools/bench/run.mjs vampire rules   — выбранные сценарии по имени файла (без .js)
//   node tools/bench/run.mjs путь/к/файлу.js — сценарий вне набора (сборщик заготовок _tools/pregens)
//   node tools/bench/run.mjs --css-usage --start — заодно отметить, какие правила стилей сработали хоть раз (Edge;
//     отчёт results/css-usage.md — неработающие стили, PLAN 4.340)
//   --low — пониженный приоритет процессора (прогон, Foundry и браузер его наследуют; рисующие процессы Edge поднимает
//     себе сам): долгие обходы меньше мешают работать — вместе с --parallel=1
//   --start — поднять тестовый Foundry самому (иначе он должен уже работать на VD_PORT)
//
// Пути — переменные среды, по умолчанию — машина автора: VD_FOUNDRY (папка app Foundry), VD_DATA (данные тестового
// Foundry; система там — копия репозитория, обновляется перед прогоном: tools/bench/lib/sync.mjs), VD_NODE, VD_EDGE,
// VD_PORT (30014), VD_WORLD (test-vedmak), VD_USER (id ведущего тестового мира, пароль пустой).
// Живой мир пользователя никогда не используется.

import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, existsSync, cpSync, symlinkSync, statSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir, setPriority, constants as osConstants } from "node:os";
import { syncSystem } from "./lib/sync.mjs";
import { launchBrowser, browserFromArgs, BROWSER_LABEL } from "./lib/browser.mjs";
import { joinWorld } from "./lib/login.mjs";
import { createCssUsage } from "./lib/css-usage.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const env = (k, d) => process.env[k] || d;
const CFG = {
  foundry: env("VD_FOUNDRY", "D:/FoundryVTT-WindowsPortable-14.365/App/resources/app"),
  data: env("VD_DATA", "D:/Witcher/_foundry_test"),
  node: env("VD_NODE", "D:/New Folder/node.exe"),
  edge: env("VD_EDGE", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"),
  port: Number(env("VD_PORT", 30014)),
  world: env("VD_WORLD", "test-vedmak"),
  user: env("VD_USER", "iRVlIbuaU0okU3Ky")
};
const RESULTS_BASE = join(HERE, "results");

/** Шум, не связанный с системой: картинки модулей, которых нет в тестовом Foundry; ошибка ядра при удалении
 * документов во время уборки сценария (была и до 2.7.0, на игру не влияет). */
const IGNORE = [/Invalid Asset/, /postNotification/, /reading 'filters'/, /property "filters", target is undefined/, /requires (usable window dimensions|a screen resolution)/,
  /Failed to load resource(?![\s\S]*systems\/vedmak\/)/];

const args = process.argv.slice(2);
const start = args.includes("--start");
const parArg = args.find(a => a.startsWith("--parallel="));
const parallel = Math.max(1, Math.min(4, Number(parArg ? parArg.split("=")[1] : 1) || 1));
const reuse = args.includes("--reuse") || parallel > 1;
// Пониженный приоритет до запуска Foundry и браузеров: в Windows дочерние процессы наследуют класс «ниже обычного»
if (args.includes("--low")) {
  try { setPriority(process.pid, osConstants.priority.PRIORITY_BELOW_NORMAL); } catch { /* нет прав — прогон как обычно */ }
}
const cssUsage = args.includes("--css-usage") ? createCssUsage(join(dirname(fileURLToPath(import.meta.url)), "../..")) : null;
const names = args.filter(a => !a.startsWith("--"));
// Браузер прогона: Edge по умолчанию, --browser=firefox (или --firefox) — Firefox; результаты Firefox — в results/firefox
const BROWSER = browserFromArgs(args);
const RESULTS = BROWSER === "edge" ? RESULTS_BASE : join(RESULTS_BASE, BROWSER);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function pickScenarios() {
  const files = names.filter(n => n.endsWith(".js") && existsSync(n));
  if (files.length) return files.map(f => ({ name: basename(f, ".js"), file: f, sweep: false }));
  const dir = names[0] === "полный" || names[0] === "full" ? "sweeps" : "scenarios";
  const all = readdirSync(join(HERE, dir)).filter(f => f.endsWith(".js")).sort();
  const wanted = dir === "sweeps" || !names.length ? all : all.filter(f => names.includes(f.replace(/\.js$/, "")));
  if (!wanted.length) throw new Error(`Сценарии не найдены: ${names.join(", ")}. Есть: ${all.map(f => f.replace(/\.js$/, "")).join(", ")}`);
  return wanted.map(f => ({ name: f.replace(/\.js$/, ""), file: join(HERE, dir, f), sweep: dir === "sweeps" }));
}

async function serverUp(port) {
  try {
    const res = await fetch(`http://localhost:${port}/join`);
    return res.ok && res.url.endsWith("/join");
  } catch { return false; }
}

/** Завершить процесс со всеми потомками (на Windows без /T остаются дочерние процессы Edge). */
function killTree(child) {
  if (!child?.pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill();
}

async function startFoundry(dataPath, port) {
  rmSync(join(dataPath, "Config/options.json.lock"), { recursive: true, force: true });
  const p = spawn(CFG.node, ["main.mjs", `--dataPath=${dataPath}`, `--port=${port}`, "--noupnp", "--noupdate", `--world=${CFG.world}`],
    { cwd: CFG.foundry, stdio: "ignore", detached: false });
  for (let i = 0; i < 120 && !(await serverUp(port)); i++) await sleep(1000);
  if (!(await serverUp(port))) throw new Error(`Тестовый Foundry не поднялся на порту ${port}`);
  return p;
}

/** Скопировать пакет с независимой копией LevelDB-папки `packs/` и junction-ссылками на остальной контент. */
function clonePackageDir(srcDir, dstDir) {
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir)) {
    const src = join(srcDir, entry);
    const dst = join(dstDir, entry);
    if (entry === "packs") {
      cpSync(src, dst, { recursive: true });
      // Сбросить возможные старые LOCK-файлы LevelDB в копии
      for (const p of readdirSync(dst)) {
        const lock = join(dst, p, "LOCK");
        if (existsSync(lock)) rmSync(lock, { force: true });
      }
    } else if (statSync(src).isDirectory()) {
      symlinkSync(src, dst, "junction");
    } else {
      cpSync(src, dst);
    }
  }
}

/**
 * Собрать лёгкую изолированную песочницу Foundry для параллельного воркера:
 * копируются Config, тестовый мир и LevelDB-компендиумы `packs/` (у LevelDB эксклюзивная блокировка LOCK на процесс),
 * а тяжёлые assets/fonts/module/styles/templates подключаются junction-ссылками (0 байт).
 */
function prepareWorkerSandbox(workerIdx) {
  const dir = join(tmpdir(), `vedmak-bench-worker-${workerIdx}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "Config"), { recursive: true });
  mkdirSync(join(dir, "Data", "worlds"), { recursive: true });
  mkdirSync(join(dir, "Logs"), { recursive: true });
  if (existsSync(join(CFG.data, "Config"))) {
    for (const f of readdirSync(join(CFG.data, "Config"))) {
      if (f.endsWith(".lock")) continue;
      cpSync(join(CFG.data, "Config", f), join(dir, "Config", f), { recursive: true });
    }
  }
  const optPath = join(dir, "Config", "options.json");
  if (existsSync(optPath)) {
    const opt = JSON.parse(readFileSync(optPath, "utf8"));
    opt.dataPath = dir.replace(/\\/g, "/");
    opt.port = CFG.port + 1 + workerIdx;
    writeFileSync(optPath, JSON.stringify(opt, null, 2));
  }
  const dstWorld = join(dir, "Data", "worlds", CFG.world);
  cpSync(join(CFG.data, "Data", "worlds", CFG.world), dstWorld, { recursive: true });
  const worldData = join(dstWorld, "data");
  if (existsSync(worldData)) {
    for (const sub of readdirSync(worldData)) {
      const lock = join(worldData, sub, "LOCK");
      if (existsSync(lock)) rmSync(lock, { force: true });
    }
  }
  const srcData = join(CFG.data, "Data");
  for (const entry of readdirSync(srcData)) {
    if (entry === "worlds") continue;
    const src = join(srcData, entry);
    const dst = join(dir, "Data", entry);
    if (entry === "systems" || entry === "modules") {
      mkdirSync(dst, { recursive: true });
      for (const pkg of readdirSync(src)) {
        const pSrc = join(src, pkg);
        const pDst = join(dst, pkg);
        if (statSync(pSrc).isDirectory() && existsSync(join(pSrc, "packs"))) clonePackageDir(pSrc, pDst);
        else if (statSync(pSrc).isDirectory()) symlinkSync(pSrc, pDst, "junction");
        else cpSync(pSrc, pDst);
      }
    } else if (statSync(src).isDirectory()) {
      symlinkSync(src, dst, "junction");
    } else {
      cpSync(src, dst);
    }
  }
  return dir;
}

/**
 * Открыть безголовый браузер (Edge или Firefox, `--browser=`), войти в мир и вернуть сессию для одного или нескольких
 * сценариев. Браузер — tools/bench/lib/browser.mjs (Edge — протокол отладки, Firefox — WebDriver BiDi), вход — login.mjs.
 */
async function openBrowserSession(baseUrl, debugPort) {
  const b = await launchBrowser({ kind: BROWSER, port: debugPort, width: 1600, height: 950, tag: `run-${BROWSER}` });
  const errors = [];
  let step = "загрузка";
  b.onError(text => errors.push(`[${step}] ${text}`));
  const cleanup = () => b.close();
  const waitReady = () => b.evalJs(`(async () => { for (let i = 0; i < 480 && !(window.game?.ready && window.canvas?.ready); i++) await new Promise(r => setTimeout(r, 250)); return !!window.game?.ready; })()`, 150000);

  try {
    await joinWorld(b, { port: Number(new URL(baseUrl).port), user: CFG.user });
    if (cssUsage) await cssUsage.attach(b);
    return {
      async run(sc, needReload = false) {
        if (needReload) {
          step = "перезагрузка";
          if (cssUsage) await cssUsage.collect(b);
          await b.reload();
          await sleep(1800);
          await waitReady();
          if (cssUsage) await cssUsage.attach(b);
          await sleep(1000);
        }
        errors.length = 0;
        step = "старт";
        const poll = setInterval(async () => {
          try { const s = await b.evalJs("window.__step ?? ''", 5000); if (s) step = s; } catch {}
        }, 400);
        const body = readFileSync(sc.file, "utf8");
        const standalone = /^const log\s*=/m.test(body.split("\n").slice(0, 3).join("\n"));
        const common = standalone ? "" : readFileSync(join(HERE, "lib/common.js"), "utf8");
        let result;
        try {
          result = await b.evalJs(`(async () => {
            const wait = ms => new Promise(r => setTimeout(r, ms));
            window.__log = []; window.__fails = []; window.__tag = ${JSON.stringify(sc.name)}; window.__step = "";
            ${common}
            ;${body}
            ;return { log: window.__log, fails: window.__fails };
          })()`);
          if (!result?.fails) throw new Error("страница не вернула итог — перезагрузилась или закрылась посреди сценария");
        } catch (e) {
          let partial = {};
          try { partial = (await b.evalJs("({ log: window.__log, fails: window.__fails, step: window.__step })", 10000)) ?? {}; } catch {}
          result = { log: [...(partial.log ?? []), `ШАГ: ${partial.step ?? step}`], fails: [...(partial.fails ?? []), `исключение: ${String(e.message).slice(0, 800)}`] };
        }
        clearInterval(poll);
        if (cssUsage) await cssUsage.collect(b);
        await sleep(600);
        const realErrors = errors.filter(e => !IGNORE.some(re => re.test(e)));
        return { ...result, errors: realErrors };
      },
      close: cleanup
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

const scenarios = pickScenarios();
mkdirSync(RESULTS, { recursive: true });
const workersCount = Math.min(parallel, Math.max(1, scenarios.length));
const up = await serverUp(CFG.port);
const synced = syncSystem(CFG.data, { packs: !up });
if (up && synced.copied && workersCount === 1) {
  console.log("Тестовый Foundry уже работал: код и стили обновлены, пакеты — нет (перезапустите сервер, если менялись компендиумы).");
}

const summary = new Array(scenarios.length);
let nextIdx = 0;

function reportResult(idx, sc, r, secs, prefix = "") {
  const failed = r.fails.length + r.errors.length;
  const tag = prefix ? `${prefix} ` : "";
  console.log(`${tag}▶ ${sc.name}: ${failed ? `УПАЛ (${r.fails.length} проверок, ${r.errors.length} ошибок) за ${secs} с` : `прошёл (${r.log.filter(l => l.startsWith("✓")).length} проверок) за ${secs} с`}`);
  for (const f of r.fails) console.log(`    ✗ ${f}`);
  for (const e of r.errors.slice(0, 5)) console.log(`    ошибка: ${e.split("\n")[0]}`);
  writeFileSync(join(RESULTS, `${sc.name}.json`), JSON.stringify(r, null, 1));
  summary[idx] = { name: sc.name, failed, secs };
}

if (workersCount === 1) {
  let foundry = null;
  if (!up) {
    if (!start) { console.error(`Тестовый Foundry не отвечает на http://localhost:${CFG.port}. Запустите его или добавьте --start.`); process.exit(2); }
    console.log("Поднимаю тестовый Foundry…");
    foundry = await startFoundry(CFG.data, CFG.port);
  }
  const baseUrl = `http://localhost:${CFG.port}`;
  let port = Number(env("VD_CDP_PORT", 9400));
  let session = null;
  try {
    for (let i = 0; i < scenarios.length; i++) {
      const sc = scenarios[i];
      const t0 = Date.now();
      let r;
      if (reuse) {
        if (!session) session = await openBrowserSession(baseUrl, port++);
        try {
          r = await session.run(sc, i > 0);
        } catch (err) {
          await session.close();
          session = await openBrowserSession(baseUrl, port++);
          r = await session.run(sc, false);
        }
      } else {
        const s = await openBrowserSession(baseUrl, port++);
        try { r = await s.run(sc, false); } finally { await s.close(); }
      }
      reportResult(i, sc, r, Math.round((Date.now() - t0) / 1000));
    }
  } finally {
    if (session) await session.close();
    if (foundry) killTree(foundry);
  }
} else {
  if (!start) {
    console.error(`Режим --parallel=${workersCount} требует --start (поднимает ${workersCount} изолированных серверов Foundry).`);
    process.exit(2);
  }
  console.log(`Запуск ${scenarios.length} сценариев в ${workersCount} параллельных песочницах Foundry…`);
  const runWorker = async w => {
    const fPort = CFG.port + 1 + w;
    const baseUrl = `http://localhost:${fPort}`;
    const sandbox = prepareWorkerSandbox(w);
    let foundry = null;
    let session = null;
    let cdpPort = Number(env("VD_CDP_PORT", 9400)) + w * 20;
    let runs = 0;
    try {
      foundry = await startFoundry(sandbox, fPort);
      session = await openBrowserSession(baseUrl, cdpPort++);
      while (nextIdx < scenarios.length) {
        const idx = nextIdx++;
        const sc = scenarios[idx];
        const t0 = Date.now();
        let r;
        try {
          r = await session.run(sc, runs > 0);
        } catch {
          await session.close();
          session = await openBrowserSession(baseUrl, cdpPort++);
          r = await session.run(sc, false);
        }
        runs++;
        reportResult(idx, sc, r, Math.round((Date.now() - t0) / 1000), `[W${w + 1}]`);
      }
    } finally {
      if (session) await session.close();
      if (foundry) killTree(foundry);
      try { rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 }); } catch {}
    }
  };
  await Promise.all(Array.from({ length: workersCount }, (_, w) => runWorker(w)));
}

const bad = summary.filter(s => s?.failed);
console.log(`\nИтог (${BROWSER_LABEL[BROWSER]}): ${summary.length - bad.length} из ${summary.length} прошли.${bad.length ? ` Упали: ${bad.map(b => b.name).join(", ")}.` : ""} Подробности — ${RESULTS}`);
if (cssUsage) {
  const u = cssUsage.report(RESULTS, summary.length);
  console.log(`Стили: правил ${u.rules}, сработали ${u.used}; не сработали — в состояниях ${u.state}, под @media/@supports ${u.cond}, прочие ${u.dead}. Отчёт — ${join(RESULTS, "css-usage.md")}`);
}
process.exit(bad.length ? 1 : 0);
