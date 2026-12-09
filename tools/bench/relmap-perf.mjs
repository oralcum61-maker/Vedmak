// Плавность карты отношений во вкладке «Связи» (PLAN 4.351): сдвиг правой кнопкой, перетаскивание узла, масштаб колесом —
// кадры и трассировка Chromium (перерисовка, растр, стили, раскладка). Приложение Foundry с портом отладки 9333 на тестовом
// мире (как skills-scroll.mjs); карта мира подменяется на время замера и возвращается.
//   node tools/bench/relmap-perf.mjs [--attach=9333] [--nodes=18]
import { readFileSync, writeFileSync } from "node:fs";
import { launchBrowser } from "./lib/browser.mjs";
import { joinWorld } from "./lib/login.mjs";

const args = process.argv.slice(2);
const arg = (k, d) => args.find(a => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
const NODES = Number(arg("nodes", 18));
// Опыт: --css="правило" подмешивает стиль на время замера (сравнение вариантов без правки системы)
const CSS = arg("css", "");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b = await launchBrowser({ kind: "electron", attach: Number(arg("attach", 9333)) });
await b.send("Page.bringToFront");

const trace = async run => {
  const evs = []; let done; const fin = new Promise(r => (done = r));
  const off = b.onRaw(m => { if (m.method === "Tracing.dataCollected") evs.push(...m.params.value); if (m.method === "Tracing.tracingComplete") done(); });
  await b.send("Tracing.start", { traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "cc", "gpu", "blink"] }, transferMode: "ReportEvents" });
  await b.evalJs(`(() => { window.__d = []; window.__on = true; let last = performance.now(); const loop = () => { if (!window.__on) return; const n = performance.now(); window.__d.push(n - last); last = n; requestAnimationFrame(loop); }; requestAnimationFrame(loop); return 1; })()`);
  await run();
  const f = await b.evalJs(`(() => { window.__on = false; const d = window.__d.slice(2); const s = [...d].sort((a, b) => a - b); const q = p => Math.round(s[Math.floor(s.length * p)] * 10) / 10;
    return { n: d.length, p50: q(.5), p95: q(.95), max: Math.round(s.at(-1) ?? 0), slow20: Math.round(d.filter(x => x > 20).length / Math.max(1, d.length) * 1000) / 10 }; })()`);
  await b.send("Tracing.end");
  await Promise.race([fin, sleep(20000)]);
  off();
  const tn = {}; for (const e of evs) if (e.ph === "M" && e.name === "thread_name") tn[`${e.pid}:${e.tid}`] = e.args.name;
  const ms = (thread, name) => Math.round(evs.filter(e => e.ph === "X" && (!thread || tn[`${e.pid}:${e.tid}`] === thread) && e.name === name).reduce((s, e) => s + e.dur, 0) / 1000);
  return `${f.n} кадров · медиана ${f.p50} · p95 ${f.p95} · худший ${f.max} · >20 мс ${f.slow20}% | Paint ${ms("CrRendererMain", "Paint")} мс · растр ${ms(null, "RasterDecoderImpl::DoRasterCHROMIUM")} мс · стили ${ms("CrRendererMain", "UpdateLayoutTree")} мс · раскладка ${ms("CrRendererMain", "Layout")} мс · скрипты ${ms("CrRendererMain", "FunctionCall")} мс`;
};

const mouse = (type, x, y, button = "none", buttons = 0) => b.send("Input.dispatchMouseEvent", { type, x, y, button, buttons, clickCount: type === "mouseMoved" ? 0 : 1 });

try {
  await joinWorld(b, { port: 30014 });
  await b.evalJs(`(async () => {
    window.__rmSaved = foundry.utils.deepClone(game.settings.get("vedmak", "relationMaps"));
    for (const a of game.actors.filter(a => a.name === "Прогон: карта связей")) await a.delete();
    const docs = await game.packs.get("vedmak.pregens").getDocuments(); const src = docs.find(d => /Геральт/.test(d.name)).toObject(); src.name = "Прогон: карта связей";
    const hero = await Actor.create(src);
    const actors = [hero, ...game.actors.filter(a => a.id !== hero.id).slice(0, ${NODES} - 1)];
    const nodes = actors.map((a, i) => { const ang = i / actors.length * Math.PI * 2, r = i ? 420 : 0; return { id: "n" + i, uuid: a.uuid, name: a.name, img: a.prototypeToken?.texture?.src || a.img, label: "", x: Math.round(Math.cos(ang) * r), y: Math.round(Math.sin(ang) * r), hidden: false, by: game.user.id }; });
    const types = ["family", "love", "friend", "ally", "mentor", "respect", "debt", "employer", "rival", "distrust", "envy", "fear", "enemy", "hate"];
    const edges = [];
    for (let i = 1; i < nodes.length; i++) edges.push({ id: "e" + i, a: "n0", b: "n" + i, type: types[i % types.length], dir: i % 3 ? "none" : "ab", note: i % 2 ? "Давняя история, о которой не принято вспоминать" : "", hidden: false, by: game.user.id, label: "", color: "", dash: "", bend: null });
    for (let i = 1; i < nodes.length; i++) edges.push({ id: "r" + i, a: "n" + i, b: "n" + (i % (nodes.length - 1) + 1), type: types[(i + 5) % types.length], dir: "none", note: "", hidden: false, by: game.user.id, label: "", color: "", dash: "", bend: null });
    await game.settings.set("vedmak", "relationMaps", { v: 1, maps: [{ id: "main", name: "Замер", locked: false, hidden: false, nodes, edges }] });
    await hero.sheet.render({ force: true, position: { width: 1100, height: 900, left: 150, top: 30 } });
    await new Promise(r => setTimeout(r, 1500)); hero.sheet.changeTab("ties", "primary"); await new Promise(r => setTimeout(r, 2500)); return nodes.length; })()`, 180000);
  const st = await b.evalJs(`(() => { const s = game.actors.getName("Прогон: карта связей").sheet.element.querySelector(".rm-stage").getBoundingClientRect();
    const n = [...game.actors.getName("Прогон: карта связей").sheet.element.querySelectorAll(".rm-node")].map(g => g.querySelector(".rm-rim").getBoundingClientRect()).find(r => r.width && r.left > s.left + 40 && r.right < s.right - 40 && r.top > s.top + 40 && r.bottom < s.bottom - 40);
    document.getElementById("rp-exp")?.remove(); if (${JSON.stringify(CSS)}) { const st = document.createElement("style"); st.id = "rp-exp"; st.textContent = ${JSON.stringify(CSS)}; document.head.append(st); }
    return { x: s.left + s.width / 2, y: s.top + s.height / 2, nx: n ? n.left + n.width / 2 : null, ny: n ? n.top + n.height / 2 : null }; })()`);
  if (args.includes("--look")) {
    // Облик: прежние тени фильтром (картинки спрятаны) против картинок — снимки доски при трёх масштабах
    const OLD = `.vd-rmap .rm-shade { display: none !important; }
      .vd-rmap .rm-node .rm-rim { filter: drop-shadow(0 3px 4px rgba(0, 0, 0, .8)); }
      .vd-rmap .rm-lab rect { filter: drop-shadow(0 2px 3px rgba(0, 0, 0, .7)); }`;
    const dir = "D:/ClaudeData/tmp/claude/s/007630622870/scratchpad";
    const box = await b.evalJs(`(() => { const r = game.actors.getName("Прогон: карта связей").sheet.element.querySelector(".rm-stage").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    const shoot = async (name, css) => {
      await b.evalJs(`(() => { document.getElementById("rp-exp")?.remove(); if (${JSON.stringify(css)}) { const s = document.createElement("style"); s.id = "rp-exp"; s.textContent = ${JSON.stringify(css)}; document.head.append(s); } return 1; })()`);
      await sleep(700);
      const r = await b.send("Page.captureScreenshot", { format: "png", clip: { ...box, scale: 1 } });
      return r.result.data;
    };
    const diff = (a, c) => b.evalJs(`(async () => {
      const load = src => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = src; });
      const [ia, ib] = await Promise.all([load("data:image/png;base64," + ${JSON.stringify(a)}), load("data:image/png;base64," + ${JSON.stringify(c)})]);
      const px = img => { const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height; const x = cv.getContext("2d"); x.drawImage(img, 0, 0); return x.getImageData(0, 0, img.width, img.height).data; };
      const da = px(ia), db = px(ib); let n = 0, n3 = 0, max = 0; const hot = [];
      for (let i = 0; i < da.length; i += 4) { const d = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2])); if (d) { n++; if (d > 3) n3++; max = Math.max(max, d); if (d > 6 && hot.length < 400) hot.push([(i / 4) % ia.width, Math.floor(i / 4 / ia.width), da[i] + da[i+1] + da[i+2] - db[i] - db[i+1] - db[i+2]]); } }
      return { n, n3, max, all: da.length / 4, hot }; })()`, 60000);
    for (const [k, steps] of [["вписано", 0], ["крупно", -8], ["мелко", 14]]) {
      for (let i = 0; i < Math.abs(steps); i++) { await b.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: box.x + box.width / 2, y: box.y + box.height / 2, deltaX: 0, deltaY: Math.sign(steps) * 100 }); await sleep(30); }
      const view = "колесом";
      const o1 = await shoot("old", OLD), o2 = await shoot("old", OLD), nw = await shoot("new", "");
      const st = await diff(o1, o2), r = await diff(nw, o1);
      writeFileSync(`${dir}/rm-old-${k}.png`, Buffer.from(o1, "base64")); writeFileSync(`${dir}/rm-new-${k}.png`, Buffer.from(nw, "base64"));
      if (k === "вписано") console.log(JSON.stringify(r.hot.filter((_, i) => i % 10 === 0)));
      console.log(`масштаб ${k} (${view}): картинки против фильтра — отличных точек ${r.n} из ${r.all} (заметнее 3 из 255: ${r.n3}), наибольшее ${r.max}; фильтр сам с собой — ${st.n}`);
    }
    throw "done";
  }
  // Сдвиг правой кнопкой туда-обратно
  console.log("сдвиг   ", await trace(async () => {
    await mouse("mouseMoved", st.x, st.y); await mouse("mousePressed", st.x, st.y, "right", 2);
    for (let k = 0; k < 2; k++) for (let i = 0; i <= 60; i++) { const t = k ? 1 - i / 60 : i / 60; await mouse("mouseMoved", st.x + 260 * t, st.y + 120 * Math.sin(t * Math.PI), "right", 2); await sleep(8); }
    await mouse("mouseReleased", st.x, st.y, "right", 0);
  }));
  await sleep(500);
  if (st.nx) console.log("узел    ", await trace(async () => {
    await mouse("mouseMoved", st.nx, st.ny); await mouse("mousePressed", st.nx, st.ny, "left", 1);
    for (let k = 0; k < 2; k++) for (let i = 0; i <= 60; i++) { const t = k ? 1 - i / 60 : i / 60; await mouse("mouseMoved", st.nx + 180 * t, st.ny + 90 * t, "left", 1); await sleep(8); }
    await mouse("mouseReleased", st.nx, st.ny, "left", 0);
  }));
  await sleep(800);
  console.log("масштаб ", await trace(async () => {
    for (let i = 0; i < 24; i++) { await b.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: st.x, y: st.y, deltaX: 0, deltaY: i < 12 ? -100 : 100 }); await sleep(40); }
  }));
} catch (e) { if (e !== "done") throw e; } finally {
  await b.evalJs(`(async () => { document.getElementById("rp-exp")?.remove(); if (window.__rmSaved) await game.settings.set("vedmak", "relationMaps", window.__rmSaved); for (const a of game.actors.filter(a => a.name === "Прогон: карта связей")) await a.delete(); return 1; })()`).catch(() => {});
  await b.close();
}
process.exit(0);
