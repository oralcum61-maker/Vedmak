// Дрожание при прокрутке (PLAN 4.300): лист с длинными списками прокручивается шагами вниз и вверх; после каждого шага
// содержимое должно сдвинуться ровно на шаг — без скачков высоты прокрутки и без рывков видимых строк. Так же —
// списки браузера компендиумов и конструктора столкновений (строки с content-visibility держат высоту 52 px).
const pack = game.packs.get("vedmak.pregens");
const src = (await pack.getDocuments()).find(d => /Геральт/.test(d.name)) ?? (await pack.getDocuments())[0];
const a = await Actor.create({ ...src.toObject(), name: "Прогон: прокрутка", folder: folder.id });
const take = async (name, n, filter = () => true) => {
  const docs = (await game.packs.get(`vedmak.${name}`).getDocuments()).filter(filter).slice(0, n);
  return docs.map(d => ({ ...d.toObject(), _id: undefined }));
};
await a.createEmbeddedDocuments("Item", [
  ...(await take("weapons", 30)), ...(await take("armor", 15)), ...(await take("gear", 50)),
  ...(await take("magic", 40)), ...(await take("alchemy", 40)), ...(await take("components", 60))
]);
const sheet = a.sheet;
await sheet.render({ force: true }); await wait(1200);
const frames = n => new Promise(r => { const f = () => (--n ? requestAnimationFrame(f) : r()); requestAnimationFrame(f); });
const report = [];
const probe = async tab => {
  await sheet.changeTab(tab, "primary"); await wait(900);
  const el = sheet.element.querySelector(`[data-application-part="${tab}"]`);
  if (!el || el.scrollHeight <= el.clientHeight + 10) return { tab, skip: true };
  el.scrollTop = 0; await frames(3);
  const STEP = 60;
  let heightJumps = 0, rowJumps = 0, worst = 0, steps = 0;
  const visibleRow = () => {
    const box = el.getBoundingClientRect();
    return [...el.querySelectorAll("li, .gear-item, .gear-tile, .spell-card, .alch-card, .recipe-card, .enh-card, tr")]
      .find(x => { const r = x.getBoundingClientRect(); return r.height > 0 && r.top >= box.top + 40 && r.bottom <= box.bottom - 40; });
  };
  for (const dir of [1, -1]) {
    for (let i = 0; i < 200; i++) {
      const before = el.scrollTop, h0 = el.scrollHeight;
      if ((dir > 0 && before + el.clientHeight >= h0 - 1) || (dir < 0 && before <= 0)) break;
      const row = visibleRow(); const y0 = row?.getBoundingClientRect().top;
      el.scrollBy(0, dir * STEP); await frames(3);
      const moved = el.scrollTop - before;
      if (el.scrollHeight !== h0) heightJumps++;
      if (row && row.isConnected) {
        const dy = (y0 - row.getBoundingClientRect().top) - moved;
        if (Math.abs(dy) > 0.5) { rowJumps++; worst = Math.max(worst, Math.abs(dy)); }
      }
      steps++;
    }
  }
  return { tab, steps, heightJumps, rowJumps, worst: Math.round(worst) };
};
for (const tab of ["gear", "magic", "craft", "skills", "bio", "combat", "stats"]) {
  stepName(`вкладка ${tab}`);
  const r = await probe(tab);
  report.push(r);
  if (r.skip) { ok(true, `${tab}: прокрутки нет`); continue; }
  ok(r.rowJumps === 0 && r.heightJumps === 0, `${tab}: строки двигаются ровно на шаг (${r.steps} шагов, рывков ${r.rowJumps}, худший ${r.worst} px, скачков высоты ${r.heightJumps})`);
}
await sheet.close();

stepName("браузер компендиумов");
const { openCompendiumBrowser } = await import("/systems/vedmak/module/apps/compendium-browser.mjs");
const until = async (test, ms = 8000) => { for (let t = 0; t < ms && !test(); t += 100) await wait(100); return test(); };
const app = await openCompendiumBrowser({ tab: "gear" });
await until(() => app?.rendered && app.element?.querySelectorAll(".cb-row").length > 0); await wait(800);
const list = app.element.querySelector(".cb-row")?.parentElement;
let jumps = 0, steps = 0;
if (list) {
  list.scrollTop = 0; await frames(3);
  for (let i = 0; i < 150 && list.scrollTop + list.clientHeight < list.scrollHeight - 1; i++) {
    const h0 = list.scrollHeight; list.scrollBy(0, 120); await frames(3);
    if (list.scrollHeight !== h0) jumps++; steps++;
  }
}
const hs = [...(list?.querySelectorAll(".cb-row") ?? [])].map(x => x.getBoundingClientRect().height).filter(Boolean);
ok(jumps === 0, `браузер: высота списка не скачет (${steps} шагов, скачков ${jumps}; строки ${Math.min(...hs)}–${Math.max(...hs)} px)`);
await app.close();

stepName("конструктор столкновений");
const EB = await import("/systems/vedmak/module/apps/encounter-builder.mjs");
const eb = await EB.openEncounterBuilder();
await until(() => eb?.rendered && eb.element?.querySelectorAll(".eb-cat-row").length > 0); await wait(800);
const ebList = eb?.element?.querySelector(".eb-cat-row")?.parentElement;
let ebJumps = 0, ebSteps = 0;
if (ebList) {
  ebList.scrollTop = 0; await frames(3);
  for (let i = 0; i < 150 && ebList.scrollTop + ebList.clientHeight < ebList.scrollHeight - 1; i++) {
    const h0 = ebList.scrollHeight; ebList.scrollBy(0, 120); await frames(3);
    if (ebList.scrollHeight !== h0) ebJumps++; ebSteps++;
  }
}
const ebH = {}; for (const x of ebList?.querySelectorAll(".eb-cat-row") ?? []) { const h = Math.round(x.getBoundingClientRect().height * 100) / 100; ebH[h] = (ebH[h] ?? 0) + 1; }
ok(ebJumps === 0, `столкновения: высота списка не скачет (${ebSteps} шагов, скачков ${ebJumps}; строки ${JSON.stringify(ebH)})`);
await eb?.close();
