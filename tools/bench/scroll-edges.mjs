// Рывки в начале и в конце прокрутки вкладки (PLAN 4.349): серии колесом, самый долгий кадр в первые 200 мс серии и в
// 500 мс после последнего шага. Приложение Foundry с портом отладки 9333 на тестовом мире (как skills-scroll.mjs).
//   node tools/bench/scroll-edges.mjs [--tab=skills] [--attach=9333]
import { launchBrowser } from "./lib/browser.mjs";
import { joinWorld } from "./lib/login.mjs";

const args = process.argv.slice(2);
const arg = (k, d) => args.find(a => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
const TAB = arg("tab", "skills");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b = await launchBrowser({ kind: "electron", attach: Number(arg("attach", 9333)) });
await b.send("Page.bringToFront");
const VARIANTS = (arg("runs", "") ? arg("runs").split(",") : ["0", "1", "0", "1"]).map(i => [
  ["как есть", ""],
  ["без смены наведения (класс без эффекта)", ".application.vedmak section.tab.vd-scrolling > * { pointer-events: auto !important; }"],
  ["без наведения вовсе", ".application.vedmak section.tab > * { pointer-events: none !important; }"],
  ["пауза не замирает", "#pause.vd-hold :is(.gp-swing, .gp-dial, .gp-sign) { animation-play-state: running !important; }"]
][Number(i)]);
try {
  await joinWorld(b, { port: 30014 });
  await b.evalJs(`(async () => {
    for (const a of game.actors.filter(a => a.name === "Прогон: края прокрутки")) await a.delete();
    const docs = await game.packs.get("vedmak.pregens").getDocuments(); const src = docs.find(d => /Геральт/.test(d.name)).toObject(); src.name = "Прогон: края прокрутки";
    const a = await Actor.create(src); await a.sheet.render({ force: true, position: { width: 1000, height: 900, left: 200, top: 40 } });
    await new Promise(r => setTimeout(r, 1500)); a.sheet.changeTab(${JSON.stringify(TAB)}, "primary"); await new Promise(r => setTimeout(r, 1200));
    window.__frames = []; let last = performance.now(); const loop = () => { const n = performance.now(); window.__frames.push([n, n - last]); last = n; if (window.__frames.length > 20000) window.__frames.splice(0, 10000); requestAnimationFrame(loop); }; requestAnimationFrame(loop);
    return 1; })()`, 120000);
  for (const [name, css] of VARIANTS) {
    await b.evalJs(`(() => { document.getElementById("se-exp")?.remove(); if (${JSON.stringify(css)}) { const s = document.createElement("style"); s.id = "se-exp"; s.textContent = ${JSON.stringify(css)}; document.head.append(s); } return 1; })()`);
    const pt = await b.evalJs(`(() => { const el = game.actors.getName("Прогон: края прокрутки").sheet.element.querySelector("section.tab.active"); el.scrollTop = 0; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 220 }; })()`);
    await sleep(700);
    const starts = [], ends = [];
    for (let k = 0; k < 6; k++) {
      const dir = k % 2 ? -1 : 1;
      const t0 = await b.evalJs("performance.now()");
      for (let i = 0; i < 25; i++) { await b.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: pt.x + (i % 4) * 15, y: pt.y + (i % 3) * 25, deltaX: 0, deltaY: dir * 50 }); await sleep(16); }
      const t1 = await b.evalJs("performance.now()");
      await sleep(600);
      const r = await b.evalJs(`(() => { const f = window.__frames; const mx = (a, z) => Math.round(Math.max(0, ...f.filter(([t]) => t >= a && t <= z).map(([, d]) => d)));
        return { start: mx(${t0}, ${t0} + 200), end: mx(${t1}, ${t1} + 500) }; })()`);
      starts.push(r.start); ends.push(r.end);
    }
    const avg = l => Math.round(l.reduce((s, x) => s + x, 0) / l.length);
    console.log(`${name.padEnd(42)} начало: худший кадр ${starts.join("/")} мс (ср. ${avg(starts)}) · конец: ${ends.join("/")} мс (ср. ${avg(ends)})`);
  }
} finally {
  await b.evalJs(`(async () => { document.getElementById("se-exp")?.remove(); for (const a of game.actors.filter(a => a.name === "Прогон: края прокрутки")) await a.delete(); return 1; })()`).catch(() => {});
  await b.close();
}
process.exit(0);
