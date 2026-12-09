// Прокрутка вкладки листа в приложении Foundry с трассировкой (PLAN 4.348): перерисовывает ли Chromium содержимое
// на каждом кадре (Paint на основном потоке, растр на видеокарте) и что меняют опыты. Нужен запущенный
// «Foundry Virtual Tabletop.exe --remote-debugging-port=9333 --dataPath=D:/Witcher/_foundry_test --port=30014 --world=test-vedmak».
//   node tools/bench/skills-scroll.mjs [--tab=skills] [--attach=9333]
import { launchBrowser } from "./lib/browser.mjs";
import { joinWorld } from "./lib/login.mjs";

const args = process.argv.slice(2);
const arg = (k, d) => args.find(a => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
const TAB = arg("tab", "skills");
const attach = Number(arg("attach", 9333));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b = await launchBrowser({ kind: "electron", attach });
await b.send("Page.bringToFront");

const ORDER = arg("order", "");
const VARIANTS0 = [
  ["как есть", ""],
  ["прокрутка слоем (will-change: scroll-position)", ".vedmak.sheet section.tab { will-change: scroll-position; }"],
  ["содержимое слоем (will-change: transform)", ".vedmak.sheet section.tab > * { will-change: transform; }"],
  ["без теней (для масштаба)", ".application.vedmak * { box-shadow: none !important; }"]
];
// --order=1,0,1,0 — свои порядок и повторы опытов (номера в списке выше)
const VARIANTS = ORDER ? ORDER.split(",").map(i => VARIANTS0[Number(i)]) : VARIANTS0;

const trace = async run => {
  const evs = []; let done; const fin = new Promise(r => (done = r));
  const off = b.onRaw(m => { if (m.method === "Tracing.dataCollected") evs.push(...m.params.value); if (m.method === "Tracing.tracingComplete") done(); });
  await b.send("Tracing.start", { traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "cc", "gpu", "viz", "blink"] }, transferMode: "ReportEvents" });
  await run();
  await b.send("Tracing.end");
  await Promise.race([fin, sleep(20000)]);
  off();
  const tn = {}; for (const e of evs) if (e.ph === "M" && e.name === "thread_name") tn[`${e.pid}:${e.tid}`] = e.args.name;
  const on = (thread, name) => evs.filter(e => e.ph === "X" && tn[`${e.pid}:${e.tid}`] === thread && e.name === name);
  const ms = l => Math.round(l.reduce((s, e) => s + e.dur, 0) / 1000);
  const anyThread = name => evs.filter(e => e.ph === "X" && e.name === name);
  return {
    paint: on("CrRendererMain", "Paint"), layout: on("CrRendererMain", "Layout"), style: on("CrRendererMain", "UpdateLayoutTree"),
    raster: anyThread("RasterDecoderImpl::DoRasterCHROMIUM"), ms
  };
};

try {
  await joinWorld(b, { port: 30014 });
  await b.evalJs(`(async () => {
    for (const a of game.actors.filter(a => a.name === "Прогон: прокрутка навыков")) await a.delete();
    const docs = await game.packs.get("vedmak.pregens").getDocuments();
    const src = docs.find(d => /Геральт/.test(d.name)).toObject(); src.name = "Прогон: прокрутка навыков";
    const a = await Actor.create(src); await a.sheet.render({ force: true, position: { width: 1000, height: 900, left: 200, top: 40 } });
    await new Promise(r => setTimeout(r, 1500)); a.sheet.changeTab(${JSON.stringify(TAB)}, "primary"); await new Promise(r => setTimeout(r, 1200)); return 1; })()`, 120000);
  for (const [name, css] of VARIANTS) {
    await b.evalJs(`(() => { document.getElementById("ss-exp")?.remove(); if (${JSON.stringify(css)}) { const s = document.createElement("style"); s.id = "ss-exp"; s.textContent = ${JSON.stringify(css)}; document.head.append(s); } return 1; })()`);
    await sleep(600);
    const pt = await b.evalJs(`(() => { const s = game.actors.getName("Прогон: прокрутка навыков").sheet; const el = s.element.querySelector("section.tab.active"); el.scrollTop = 0;
      const r = el.getBoundingClientRect(); window.__d = []; window.__on = true; let last = performance.now();
      const loop = () => { if (!window.__on) return; const n = performance.now(); window.__d.push(n - last); last = n; requestAnimationFrame(loop); }; requestAnimationFrame(loop);
      return { x: r.x + r.width / 2, y: r.y + 200 }; })()`);
    const t = await trace(async () => {
      for (const dir of [1, -1]) for (let i = 0; i < 70; i++) { await b.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: pt.x + (i % 5) * 12, y: pt.y + (i % 3) * 20, deltaX: 0, deltaY: dir * 40 }); await sleep(12); }
    });
    const f = await b.evalJs(`(() => { window.__on = false; const d = window.__d.slice(2); const s = [...d].sort((a, b) => a - b); const q = p => Math.round(s[Math.floor(s.length * p)] * 10) / 10;
      return { n: d.length, p50: q(.5), p95: q(.95), slow20: Math.round(d.filter(x => x > 20).length / d.length * 1000) / 10 }; })()`);
    console.log(`${name.padEnd(48)} кадров ${f.n} · медиана ${f.p50} · p95 ${f.p95} · >20 мс ${f.slow20}% | Paint ${t.paint.length}× ${t.ms(t.paint)} мс · растр ${t.raster.length}× ${t.ms(t.raster)} мс · раскладка ${t.ms(t.layout)} мс · стили ${t.ms(t.style)} мс`);
  }
} finally {
  await b.evalJs(`(async () => { document.getElementById("ss-exp")?.remove(); for (const a of game.actors.filter(a => a.name === "Прогон: прокрутка навыков")) await a.delete(); return 1; })()`).catch(() => {});
  await b.close();
}
process.exit(0);
