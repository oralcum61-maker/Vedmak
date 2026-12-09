// Облик не изменился (PLAN 4.330): снимок листа с подсказкой при старом размытии фона ядра (эталон) и при каждом
// варианте замены сравниваются попиксельно в одном и том же браузере. Цель — 0 отличающихся точек.
//   node tools/bench/look-same.mjs [--firefox]
//   --layer — слой содержимого вкладок (PLAN 4.344): эталон без слоя, сравнение по вкладкам «Параметры», «Снаряжение»,
//   «Магия», «Бой»
import { readFileSync, writeFileSync } from "node:fs";
import { launchBrowser } from "./lib/browser.mjs";
import { joinWorld } from "./lib/login.mjs";

const sleep = ms => new Promise(r => setTimeout(r, ms));
const kind = process.argv.includes("--firefox") ? "firefox" : "edge";
const dir = process.env.TEMP ?? ".";
const WC = ".application.vedmak:not(.vedmak-hud) .window-content";
/** Эталон — как было до правки: размытие ядра на окне и подсказке. Варианты — поверх текущих стилей системы. */
const REF = `${WC}, #tooltip { backdrop-filter: blur(4px) !important; -webkit-backdrop-filter: blur(4px) !important; }`;
const VARIANTS = [
  ["сейчас (none)", ""],
  ["will-change: transform", `${WC} { will-change: transform; }`],
  ["translateZ(0)", `${WC} { transform: translateZ(0); }`],
  ["contain: paint", `${WC} { contain: paint; }`],
  ["backdrop opacity(1)", `${WC} { backdrop-filter: opacity(1) !important; }`],
  ["без слоя окна", `.application.vedmak.vd-win-layer { will-change: auto !important; }`],
  ["will-change: transform + без слоя окна", `${WC} { will-change: transform; } .application.vedmak.vd-win-layer { will-change: auto !important; }`]
];
const only = process.argv.find(a => a.startsWith("--only="))?.split("=")[1];
const LAYER = process.argv.includes("--layer");
const LAYER_REF = ".application.vedmak section.tab > * { will-change: auto !important; }";

const b = await launchBrowser({ kind, port: kind === "edge" ? 9482 : 9492, width: 1600, height: 950, tag: `shot-${kind}` });
try {
  await joinWorld(b);
  // Без движения: пауза снята, холст и анимации стоят, уведомления и счётчик кадров скрыты
  await b.evalJs(`(async () => {
    if (game.paused) game.togglePause(false, { broadcast: false });
    canvas.app.ticker.stop();
    const st = document.createElement("style"); st.id = "shot-still";
    st.textContent = "* { animation: none !important; transition: none !important; caret-color: transparent !important; } #notifications, #fps { display: none !important; }";
    document.head.append(st);
    const pack = game.packs.get("vedmak.pregens"); const docs = await pack.getDocuments();
    const src = docs.find(d => /Геральт/.test(d.name)) ?? docs[0];
    window.__shotActor = await Actor.create({ ...src.toObject(), name: "Прогон: снимок облика" });
    await window.__shotActor.sheet.render({ force: true, position: { width: 1000, height: 820, left: 300, top: 60 } });
    await new Promise(r => setTimeout(r, 2500));
    game.tooltip.activate(window.__shotActor.sheet.element.querySelector(".window-title") ?? document.body, { text: "Проверка подсказки: пластина непрозрачная", direction: "DOWN" });
    await new Promise(r => setTimeout(r, 600));
    return 1; })()`, 120000);

  const shoot = async (name, css) => {
    await b.evalJs(`(() => { document.getElementById("shot-exp")?.remove(); if (${JSON.stringify(css)}) { const s = document.createElement("style"); s.id = "shot-exp"; s.textContent = ${JSON.stringify(css)}; document.head.append(s); } return 1; })()`);
    await sleep(900);
    const f = `${dir}/vedmak-shot-${kind}-${name.replace(/[^\wа-яё]+/gi, "_")}.png`;
    await b.shot(f);
    return f;
  };
  const diff = async (a, c) => b.evalJs(`(async () => {
    const load = src => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = src; });
    const [ia, ib] = await Promise.all([load("data:image/png;base64," + ${JSON.stringify(readFileSync(a).toString("base64"))}),
      load("data:image/png;base64," + ${JSON.stringify(readFileSync(c).toString("base64"))})]);
    const px = img => { const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height; const x = cv.getContext("2d"); x.drawImage(img, 0, 0); return x.getImageData(0, 0, img.width, img.height).data; };
    const da = px(ia), db = px(ib); let n = 0, max = 0;
    for (let i = 0; i < da.length; i += 4) {
      const d = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2]));
      if (d) { n++; max = Math.max(max, d); }
    }
    // Цветность краёв букв подписи «Телосложение»: у субпиксельного (LCD) сглаживания края цветные
    const t = document.createElement("canvas"); t.width = 120; t.height = 30; const tx = t.getContext("2d"); tx.drawImage(ia, 650, 244, 120, 30, 0, 0, 120, 30);
    const d = tx.getImageData(0, 0, 120, 30).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
    return { n, max, chroma: Math.round(s / 3600 * 10) / 10 };
  })()`, 60000);

  if (LAYER) {
    for (const tab of ["stats", "gear", "magic", "combat"]) {
      await b.evalJs(`(async () => { window.__shotActor.sheet.changeTab(${JSON.stringify(tab)}, "primary"); await new Promise(r => setTimeout(r, 900)); return 1; })()`);
      const a = await shoot(`слой-эталон-${tab}`, LAYER_REF);
      const a2 = await shoot(`слой-эталон2-${tab}`, LAYER_REF);
      const c = await shoot(`слой-${tab}`, "");
      const st = await diff(a, a2); const r = await diff(c, a);
      console.log(`${r.n === 0 ? "✓" : "✗"} ${tab}: со слоем против без слоя — отличий ${r.n} (наибольшее ${r.max}); эталон сам с собой — ${st.n}`);
    }
    throw "done";
  }
  const ref = await shoot("эталон", REF);
  const ref2 = await shoot("эталон2", REF);
  const same = await diff(ref, ref2);
  console.log(`эталон ↔ эталон: ${same.n} точек (снимки ${same.n ? "НЕ" : ""}стабильны); цветность краёв букв ${same.chroma}`);
  for (const [name, css] of VARIANTS) {
    if (only && !name.includes(only)) continue;
    const f = await shoot(name, css);
    const r = await diff(f, ref);
    console.log(`${r.n === 0 ? "✓" : "✗"} ${name}: отличий ${r.n} (наибольшее ${r.max}); цветность краёв букв ${r.chroma}`);
  }
} catch (e) { if (e !== "done") throw e; } finally {
  try { await b.evalJs(`(async () => { game.tooltip.deactivate(); await window.__shotActor?.sheet.close(); await window.__shotActor?.delete(); document.getElementById("shot-still")?.remove(); document.getElementById("shot-exp")?.remove(); canvas.app.ticker.start(); return 1; })()`, 30000); } catch { /* закрыт */ }
  await b.close();
}
process.exit(0);
