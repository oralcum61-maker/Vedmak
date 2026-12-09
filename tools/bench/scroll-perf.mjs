// Замер плавности прокрутки листа персонажа (PLAN 4.330): безголовый Edge и Firefox входят в тестовый мир, открывают
// тяжёлый лист (заготовка + 235 предметов) и прокручивают каждую вкладку покадрово. Итог — время кадра: медиана, p95,
// худший, доля кадров дольше 20 мс и 33 мс. Режим опытов (--exp) по очереди отключает дорогие свойства CSS, чтобы
// узнать, что именно тормозит.
//
//   node tools/bench/scroll-perf.mjs --start                     — Edge и Firefox, все вкладки
//   node tools/bench/scroll-perf.mjs --start --browser=firefox   — один браузер
//   node tools/bench/scroll-perf.mjs --start --exp               — с опытами по свойствам CSS
//   node tools/bench/scroll-perf.mjs --browser=electron --attach=9333 --wheel — в самом приложении Foundry, запущенном
//     с «--remote-debugging-port=9333 --dataPath=D:/Witcher/_foundry_test --port=30014 --world=test-vedmak»
//   --tabs=gear,craft  --frames=240  --wheel (прокрутка колесом через протокол браузера, с наведением)
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "./lib/browser.mjs";
import { joinWorld } from "./lib/login.mjs";
import { syncSystem } from "./lib/sync.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const env = (k, d) => process.env[k] || d;
const CFG = {
  foundry: env("VD_FOUNDRY", "D:/FoundryVTT-WindowsPortable-14.365/App/resources/app"),
  data: env("VD_DATA", "D:/Witcher/_foundry_test"),
  node: env("VD_NODE", "D:/New Folder/node.exe"),
  port: Number(env("VD_PORT", 30014)),
  world: env("VD_WORLD", "test-vedmak"),
  user: env("VD_USER", "iRVlIbuaU0okU3Ky")
};
const args = process.argv.slice(2);
const arg = (k, d) => { const a = args.find(x => x.startsWith(`--${k}=`)); return a ? a.split("=")[1] : d; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browsers = (arg("browser", "both") === "both" ? ["edge", "firefox"] : [arg("browser")]);
const TABS = arg("tabs", "gear,magic,craft,skills,combat,stats,bio").split(",");
const FRAMES = Number(arg("frames", 240));
const EXP = args.some(a => a === "--exp" || a.startsWith("--exp="));
const WHEEL = args.includes("--wheel");

/** Опыты: селектор → свойства, которые снимаются !important. Облик меняется — это только замер причины. */
const ALL_EXPERIMENTS = [
  ["re-backdrop", ".application.vedmak .window-content { backdrop-filter: blur(4px) !important; }"],
  ["no-backdrop", "* { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }"],
  ["bd-opacity", ".application.vedmak .window-content { backdrop-filter: opacity(1) !important; }"],
  ["canvas-off", "", "canvas.app.ticker.stop()", "canvas.app.ticker.start()"],
  ["no-anim", "* { animation: none !important; }"],
  ["no-transition", "* { transition: none !important; }"],
  ["no-will-change", "* { will-change: auto !important; }"],
  ["no-filter", "* { filter: none !important; }"],
  ["no-blend", "* { background-blend-mode: normal !important; mix-blend-mode: normal !important; }"],
  ["no-shadow", "* { box-shadow: none !important; text-shadow: none !important; }"],
  ["no-inset-shadow", ".application.vedmak [data-application-part] * { box-shadow: none !important; }"],
  ["no-text-shadow", "* { text-shadow: none !important; }"],
  ["no-bg-image", ".application.vedmak * { background-image: none !important; }"],
  ["no-clip-text", "* { -webkit-background-clip: border-box !important; background-clip: border-box !important; }"],
  ["contain-paint", ".application.vedmak .tab, .application.vedmak [data-application-part] > * { contain: paint; }"],
  ["wc-scroll", ".application.vedmak section.tab { will-change: scroll-position !important; }"],
  ["wc-transform-content", ".application.vedmak section.tab > * { will-change: transform !important; }"],
  ["wc-transform-tab", ".application.vedmak section.tab { will-change: transform !important; }"],
  ["no-blur-shadow", "", "window.__perfShadow('blur')", "window.__perfShadow('')"],
  ["no-outer-shadow", "", "window.__perfShadow('outer')", "window.__perfShadow('')"],
  ["no-inset-only", "", "window.__perfShadow('inset')", "window.__perfShadow('')"],
  ["no-win-shadow", ".application.vedmak { box-shadow: none !important; }"],
  ["no-swing", ".gp-swing { animation: none !important; }"],
  ["no-dial", ".gp-dial { animation: none !important; }"],
  ["no-tremble", ".gp-sign { animation: none !important; }"],
  ["no-pause", "#pause { display: none !important; }"],
  // Раскладка и картинки (PLAN 4.344)
  ["no-multicol", ".application.vedmak .gear-tab .gear-rack .gear-groups { columns: auto !important; }"],
  ["no-img", ".application.vedmak [data-application-part] img { visibility: hidden !important; }"],
  ["no-sign-shadow", ".application.vedmak .magic-tab :is(.medal, .sign-medal, .alt-form) { box-shadow: none !important; }"],
  ["no-grain", ".application.vedmak * { --vd-grain: none !important; --vd-t-plate: none !important; }"],
  ["no-hover", ".application.vedmak section.tab > * { pointer-events: none !important; }"],
  ["wc-hover", ".application.vedmak section.tab > * { pointer-events: none !important; will-change: transform !important; }"],
  // Тихая прокрутка листа в Chromium: тот же класс vd-scrolling, что лист ставит в Firefox (PLAN 4.345)
  ["quiet-js", ".application.vedmak section.tab.vd-scrolling > * { pointer-events: none !important; }",
    "window.__q = e => { const el = e.target; if (!el.classList?.contains('tab')) return; el.classList.add('vd-scrolling'); clearTimeout(el.__qt); el.__qt = setTimeout(() => el.classList.remove('vd-scrolling'), 150); }; document.addEventListener('scroll', window.__q, { capture: true, passive: true })",
    "document.removeEventListener('scroll', window.__q, { capture: true })"],
  ["no-layer", ".application.vedmak section.tab > * { will-change: auto !important; }"],
  ["content-vis", ".application.vedmak [data-application-part] .vd-panel { content-visibility: auto; contain-intrinsic-size: auto 300px; }"]
];
const EXP_PICK = arg("exp", "");
const EXPERIMENTS = EXP_PICK ? ALL_EXPERIMENTS.filter(e => EXP_PICK.split(",").includes(e[0])) : ALL_EXPERIMENTS;
/** База замера: стили опытов, всегда включённые (--base=no-backdrop,canvas-off) */
const BASE = arg("base", "").split(",").filter(Boolean).map(n => ALL_EXPERIMENTS.find(e => e[0] === n)).filter(Boolean);

async function serverUp(port) {
  try { const r = await fetch(`http://localhost:${port}/join`); return r.ok && r.url.endsWith("/join"); } catch { return false; }
}

async function startFoundry() {
  rmSync(join(CFG.data, "Config/options.json.lock"), { recursive: true, force: true });
  const p = spawn(CFG.node, ["main.mjs", `--dataPath=${CFG.data}`, `--port=${CFG.port}`, "--noupnp", "--noupdate", `--world=${CFG.world}`],
    { cwd: CFG.foundry, stdio: "ignore" });
  for (let i = 0; i < 120 && !(await serverUp(CFG.port)); i++) await sleep(1000);
  if (!(await serverUp(CFG.port))) throw new Error("Тестовый Foundry не поднялся");
  return p;
}

async function login(b) {
  await joinWorld(b, { port: CFG.port, user: CFG.user });
}

const probe = readFileSync(join(HERE, "perf/scroll-probe.js"), "utf8");

async function wheelScroll(b, frames) {
  // Колесо над серединой листа: шаг 60 px каждые 16 мс вниз, потом вверх
  const pt = await b.evalJs(`window.__perfPoint()`);
  const n = Math.round(frames / 2);
  for (const dir of [1, -1]) {
    for (let i = 0; i < n; i++) {
      if (b.kind === "edge" || b.kind === "electron") {
        await b.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: pt.x, y: pt.y, deltaX: 0, deltaY: dir * 60 });
      } else {
        await b.send("input.performActions", { context: b.ctx, actions: [{ type: "wheel", id: "w", actions: [{ type: "scroll", x: Math.round(pt.x), y: Math.round(pt.y), deltaX: 0, deltaY: dir * 60, duration: 0 }] }] });
      }
      await sleep(16);
    }
  }
}

async function runBrowser(kind) {
  // electron — уже запущенное приложение Foundry с `--remote-debugging-port` (--attach=9333, PLAN 4.345)
  const b = await launchBrowser({ kind, port: kind === "electron" ? Number(arg("attach", 9333)) : kind === "edge" ? 9480 : 9490, width: 1600, height: 950, tag: `perf-${kind}` });
  if (kind === "firefox") b.ctx = (await b.send("browsingContext.getTree", {})).result.contexts[0].context;
  const errors = [];
  b.onError(t => errors.push(t));
  const out = { kind, tabs: {}, experiments: {}, diag: null };
  try {
    const t0 = Date.now();
    const step = s => console.log(`  [${kind} ${Math.round((Date.now() - t0) / 1000)} с] ${s}`);
    step("вход");
    await login(b);
    step("помощники");
    await b.evalJs(`(async () => { ${probe}; return true; })()`, 30000);
    step("лист");
    out.diag = await b.evalJs(`window.__perfSetup()`, 240000);
    step("замер");
    const baseCss = BASE.map(e => e[1]).join("\n");
    for (const e of BASE) if (e[2]) await b.evalJs(`(() => { ${e[2]}; return 1; })()`);
    await b.evalJs(`window.__perfCss(${JSON.stringify(baseCss)})`);
    if (BASE.length) step(`база: ${BASE.map(e => e[0]).join(", ")}`);
    const measure = async tab => {
      if (!WHEEL) return b.evalJs(`window.__perfScroll(${JSON.stringify(tab)}, ${FRAMES})`, 120000);
      const ok = await b.evalJs(`window.__perfRecordStart(${JSON.stringify(tab)})`);
      if (!ok) return { tab, skip: true };
      await wheelScroll(b, FRAMES);
      return b.evalJs(`window.__perfRecordStop()`);
    };
    for (const tab of TABS) { out.tabs[tab] = await measure(tab); step(`${tab}: ${fmt(out.tabs[tab])}`); }
    if (EXP) {
      const expTabs = TABS.filter(t => !out.tabs[t]?.skip);
      for (const [name, css, js, undo] of EXPERIMENTS) {
        await b.evalJs(`window.__perfCss(${JSON.stringify(`${baseCss}\n${css}`)})`);
        if (js) await b.evalJs(`(() => { ${js}; return 1; })()`);
        out.experiments[name] = {};
        for (const tab of expTabs) { out.experiments[name][tab] = await measure(tab); step(`опыт ${name} / ${tab}: ${fmt(out.experiments[name][tab])}`); }
        if (undo) await b.evalJs(`(() => { ${undo}; return 1; })()`);
        await b.evalJs(`window.__perfCss(${JSON.stringify(baseCss)})`);
      }
    }
    out.errors = errors.slice(0, 10);
  } finally {
    try { await b.evalJs(`window.__perfCleanup?.()`, 30000); } catch { /* закрыт */ }
    await b.close();
  }
  return out;
}

const fmt = r => r?.skip ? "нет прокрутки" : `${r.fps !== undefined ? `${r.fps} к/с · ` : ""}медиана ${r.p50} · p95 ${r.p95} · худший ${r.max} мс · >20 мс ${r.slow20}% · >33 мс ${r.slow33}% (${r.n} кадров)`;

let foundry = null;
const up = await serverUp(CFG.port);
syncSystem(CFG.data, { packs: !up });
if (!up) {
  if (!args.includes("--start")) { console.error(`Тестовый Foundry не отвечает на ${CFG.port}: добавьте --start`); process.exit(2); }
  console.log("Поднимаю тестовый Foundry…");
  foundry = await startFoundry();
}
const results = [];
try {
  for (const kind of browsers) {
    console.log(`\n=== ${kind} ${WHEEL ? "(колесо)" : "(scrollTop)"} ===`);
    const r = await runBrowser(kind);
    results.push(r);
    if (r.diag) {
      console.log(`лист: ${r.diag.nodes} узлов; ${JSON.stringify(r.diag.counts)}; window-content: ${r.diag.windowContent}`);
      console.log(`анимации страницы: ${JSON.stringify(r.diag.anims)}`);
      console.log(`will-change: ${JSON.stringify(r.diag.willChangeEls)}`);
      console.log(`предки вкладки: ${JSON.stringify(r.diag.chain)}`);
      console.log(`тени (частые): ${JSON.stringify(r.diag.shadows)}`);
      console.log(`размытия фона на странице: ${JSON.stringify(r.diag.pageBackdrops)}`);
    }
    for (const [tab, m] of Object.entries(r.tabs)) console.log(`  ${tab.padEnd(7)} ${fmt(m)}`);
    for (const [name, tabs] of Object.entries(r.experiments)) {
      console.log(`  -- опыт ${name}`);
      for (const [tab, m] of Object.entries(tabs)) {
        const base = r.tabs[tab];
        console.log(`     ${tab.padEnd(7)} ${fmt(m)}${base && !base.skip ? `  (p95 ${base.p95} → ${m.p95})` : ""}`);
      }
    }
    if (r.errors?.length) console.log(`  ошибки: ${r.errors.join(" | ").slice(0, 400)}`);
  }
} finally {
  if (foundry) {
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(foundry.pid), "/T", "/F"], { stdio: "ignore" });
    else foundry.kill();
  }
}
mkdirSync(join(HERE, "results"), { recursive: true });
const file = join(HERE, "results", `scroll-perf${WHEEL ? "-wheel" : ""}${EXP ? "-exp" : ""}.json`);
writeFileSync(file, JSON.stringify(results, null, 1));
console.log(`\nПодробности — ${file}`);
process.exit(0);
