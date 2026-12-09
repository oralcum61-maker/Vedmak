// Цена экрана паузы для прокрутки (PLAN 4.347): сколько раз в секунду основной поток пересчитывает стили и раскладку,
// пока игра на паузе, — с текущей разметкой и с опытами. Тестовый Foundry должен работать (порт 30014).
//   node tools/bench/pause-cost.mjs [--browser=electron --attach=9333]
import { launchBrowser, browserFromArgs } from "./lib/browser.mjs";
import { joinWorld } from "./lib/login.mjs";

const args = process.argv.slice(2);
const kind = browserFromArgs(args);
const attach = Number(args.find(a => a.startsWith("--attach="))?.split("=")[1] ?? 0) || null;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b = await launchBrowser({ kind: attach ? "electron" : kind, port: attach ?? 9484, attach, width: 1600, height: 950, tag: "pause-cost" });
const trace = async ms => {
  const evs = []; let done;
  const fin = new Promise(r => (done = r));
  const off = b.onRaw?.(m => { if (m.method === "Tracing.dataCollected") evs.push(...m.params.value); if (m.method === "Tracing.tracingComplete") done(); });
  await b.send("Tracing.start", { traceConfig: { includedCategories: ["devtools.timeline", "blink"] }, transferMode: "ReportEvents" });
  await sleep(ms);
  await b.send("Tracing.end");
  await Promise.race([fin, sleep(15000)]);
  off?.();
  const tn = {}; for (const e of evs) if (e.ph === "M" && e.name === "thread_name") tn[`${e.pid}:${e.tid}`] = e.args.name;
  const main = evs.filter(e => tn[`${e.pid}:${e.tid}`] === "CrRendererMain" && e.ph === "X");
  const sum = n => { const l = main.filter(e => e.name === n); return { n: l.length, ms: Math.round(l.reduce((s, e) => s + e.dur, 0) / 1000) }; };
  return { layout: sum("Layout"), style: sum("UpdateLayoutTree"), paint: sum("Paint"), frames: sum("ProxyMain::BeginMainFrame") };
};
try {
  if (!attach) await joinWorld(b);
  await b.evalJs(`(async () => { if (!game.paused) game.togglePause(true, { broadcast: false }); await new Promise(r => setTimeout(r, 1500)); return 1; })()`);
  const variants = [
    ["как есть", ""],
    ["анимации паузы замерли (прокрутка)", `(() => { document.getElementById("pause")?.classList.add("vd-hold"); return 1; })()`],
    ["без анимаций паузы", `(() => { const s = document.createElement("style"); s.id = "pc-off"; s.textContent = "#pause * { animation: none !important; }"; document.head.append(s); return 1; })()`]
  ];
  for (const [name, js] of variants) {
    if (js) await b.evalJs(js);
    await sleep(800);
    const r = await trace(3000);
    console.log(`${name.padEnd(28)} за 3 с: кадров ${r.frames.n} · раскладка ${r.layout.n}× ${r.layout.ms} мс · стили ${r.style.n}× ${r.style.ms} мс · отрисовка ${r.paint.n}× ${r.paint.ms} мс`);
  }
} finally {
  await b.evalJs(`(() => { document.getElementById("pc-off")?.remove(); document.getElementById("pause")?.classList.remove("vd-hold"); return 1; })()`).catch(() => {});
  await b.close();
}
process.exit(0);
