// Страничная часть замера прокрутки (tools/bench/scroll-perf.mjs). Ставит в window помощники __perf*.
{
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const frame = () => new Promise(r => requestAnimationFrame(r));
  const frames = async n => { for (let i = 0; i < n; i++) await frame(); };
  const stats = (tab, deltas) => {
    const d = deltas.slice(3).sort((a, b) => a - b);
    if (!d.length) return { tab, skip: true };
    const q = p => Math.round(d[Math.min(d.length - 1, Math.floor(p * d.length))] * 10) / 10;
    const pct = lim => Math.round(d.filter(x => x > lim).length / d.length * 1000) / 10;
    return { tab, n: d.length, p50: q(0.5), p95: q(0.95), max: Math.round(d.at(-1) * 10) / 10, slow20: pct(20), slow33: pct(33) };
  };
  let actor = null, sheet = null, styleEl = null, rec = null;

  window.__perfSetup = async () => {
    const pack = game.packs.get("vedmak.pregens");
    const docs = await pack.getDocuments();
    const src = docs.find(d => /Геральт/.test(d.name)) ?? docs[0];
    let folder = game.folders.find(f => f.type === "Actor" && f.name === "Прогон scroll-perf");
    folder ??= await Folder.create({ name: "Прогон scroll-perf", type: "Actor" });
    for (const a of game.actors.filter(a => a.folder?.id === folder.id)) await a.delete();
    actor = await Actor.create({ ...src.toObject(), name: "Прогон: замер прокрутки", folder: folder.id });
    const take = async (name, n) => (await game.packs.get(`vedmak.${name}`).getDocuments()).slice(0, n)
      .map(d => ({ ...d.toObject(), _id: undefined }));
    await actor.createEmbeddedDocuments("Item", [
      ...(await take("weapons", 30)), ...(await take("armor", 15)), ...(await take("gear", 50)),
      ...(await take("magic", 40)), ...(await take("alchemy", 40)), ...(await take("components", 60))
    ]);
    // Сцена без жетонов, но с холстом (как у игрока): окно лежит поверх отрисованной сцены
    sheet = actor.sheet;
    await sheet.render({ force: true, position: { width: 1000, height: 820, left: 300, top: 60 } });
    await wait(1500);
    const el = sheet.element;
    const all = [...el.querySelectorAll("*")];
    const counts = { backdrop: 0, filter: 0, blend: 0, clipText: 0, shadow: 0, bgImage: 0, willChange: 0 };
    const willChangeEls = [];
    const sel = n => `${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ""}${[...n.classList].slice(0, 3).map(c => `.${c}`).join("")}`;
    for (const n of all) {
      const cs = getComputedStyle(n);
      if (cs.backdropFilter && cs.backdropFilter !== "none") counts.backdrop++;
      if (cs.filter !== "none") counts.filter++;
      if (cs.backgroundBlendMode && cs.backgroundBlendMode.split(",").some(v => v.trim() !== "normal")) counts.blend++;
      if (cs.backgroundClip === "text" || cs.webkitBackgroundClip === "text") counts.clipText++;
      if (cs.boxShadow !== "none") counts.shadow++;
      if (cs.backgroundImage !== "none") counts.bgImage++;
      if (cs.willChange !== "auto") { counts.willChange++; if (willChangeEls.length < 8) willChangeEls.push(`${sel(n)}=${cs.willChange}`); }
    }
    const anims = document.getAnimations().map(a => {
      const t = a.effect?.target;
      return `${a.animationName ?? a.transitionProperty ?? a.constructor.name}@${t ? sel(t) : "?"}:${a.effect?.getTiming?.().iterations}`;
    }).slice(0, 20);
    const wc = el.querySelector(".window-content");
    const wcs = getComputedStyle(wc);
    // Предки активной вкладки: что создаёт промежуточные поверхности
    const chain = [];
    for (let n = el.querySelector("section.tab.active"); n && n !== document.documentElement; n = n.parentElement) {
      const cs = getComputedStyle(n);
      const fx = [["transform", "none"], ["opacity", "1"], ["filter", "none"], ["backdropFilter", "none"], ["willChange", "auto"],
        ["isolation", "auto"], ["mixBlendMode", "normal"], ["contain", "none"], ["clipPath", "none"], ["mask", "none"], ["zoom", "1"]]
        .filter(([k, d]) => cs[k] && cs[k] !== d).map(([k]) => `${k}=${cs[k]}`);
      if (fx.length) chain.push(`${sel(n)}: ${fx.join("; ")}`);
    }
    const shadowMap = {};
    for (const n of all) {
      const s = getComputedStyle(n).boxShadow;
      if (s !== "none") shadowMap[s] = (shadowMap[s] ?? 0) + 1;
    }
    const shadows = Object.entries(shadowMap).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([s, c]) => `${c}× ${s.slice(0, 120)}`);
    // Все размытия фона на странице (вне листа тоже): каждое пересчитывается, пока под ним меняется холст
    const pageBackdrops = [...document.querySelectorAll("body *")].filter(n => {
      const v = getComputedStyle(n).backdropFilter;
      return v && v !== "none" && n.getClientRects().length;
    }).map(n => `${sel(n)}=${getComputedStyle(n).backdropFilter}`).slice(0, 15);
    return { nodes: all.length, counts, windowContent: `backdrop=${wcs.backdropFilter} bg=${wcs.backgroundColor}`, ua: navigator.userAgent, anims, willChangeEls, chain, shadows, pageBackdrops };
  };

  const scroller = async tab => {
    await sheet.changeTab(tab, "primary");
    await wait(700);
    const el = sheet.element.querySelector(`[data-application-part="${tab}"]`);
    if (!el || el.scrollHeight <= el.clientHeight + 40) return null;
    el.scrollTop = 0;
    await frames(6);
    return el;
  };

  window.__perfScroll = async (tab, n) => {
    const el = await scroller(tab);
    if (!el) return { tab, skip: true };
    const deltas = [];
    let dir = 1, last = performance.now();
    for (let i = 0; i < n; i++) {
      await frame();
      const now = performance.now();
      deltas.push(now - last);
      last = now;
      let next = el.scrollTop + dir * 9;
      if (next + el.clientHeight >= el.scrollHeight - 1) dir = -1;
      if (next <= 0) dir = 1;
      el.scrollTop = next;
    }
    return stats(tab, deltas);
  };

  window.__perfPoint = () => {
    const r = sheet.element.querySelector(".window-content").getBoundingClientRect();
    return { x: r.left + r.width * 0.6, y: r.top + r.height * 0.55 };
  };
  window.__perfRecordStart = async tab => {
    const el = await scroller(tab);
    if (!el) return false;
    rec = { tab, deltas: [], on: true, last: performance.now(), loaf: [] };
    // Долгие кадры с разбором (Chromium, Long Animation Frames): чей скрипт, сколько стилей и раскладки (PLAN 4.344)
    try {
      rec.obs = new PerformanceObserver(list => {
        for (const e of list.getEntries()) {
          if (e.duration < 40) continue;
          rec.loaf.push({
            dur: Math.round(e.duration), block: Math.round(e.blockingDuration ?? 0),
            style: Math.round(e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0),
            render: Math.round(e.renderStart ? e.startTime + e.duration - e.renderStart : 0),
            scripts: (e.scripts ?? []).map(s => ({ d: Math.round(s.duration), inv: s.invoker, fn: s.sourceFunctionName, url: (s.sourceURL ?? "").split("/").slice(-2).join("/"), pos: s.sourceCharPosition, fl: Math.round(s.forcedStyleAndLayoutDuration ?? 0) }))
          });
        }
      });
      rec.obs.observe({ type: "long-animation-frame", buffered: false });
    } catch { /* не Chromium */ }
    const loop = () => {
      if (!rec?.on) return;
      const now = performance.now();
      rec.deltas.push(now - rec.last);
      rec.last = now;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    return true;
  };
  window.__perfRecordStop = async () => {
    rec.on = false;
    await frame();
    const r = stats(rec.tab, rec.deltas);
    const total = rec.deltas.reduce((s, d) => s + d, 0);
    r.fps = total > 0 ? Math.round(rec.deltas.length / total * 10000) / 10 : 0;
    rec.obs?.disconnect();
    if (rec.loaf.length) r.loaf = rec.loaf.sort((a, b) => b.dur - a.dur).slice(0, 8);
    rec = null;
    return r;
  };

  /** Снять тени одного рода во вкладках: blur — слои с размытием, outer — внешние, inset — внутренние (через инлайн-стиль). */
  window.__perfShadow = mode => {
    for (const n of sheet.element.querySelectorAll("[data-application-part] *")) {
      if (n.dataset.perfShadow !== undefined) { n.style.boxShadow = n.dataset.perfShadow; delete n.dataset.perfShadow; }
    }
    if (!mode) return true;
    for (const n of sheet.element.querySelectorAll("[data-application-part] *")) {
      const s = getComputedStyle(n).boxShadow;
      if (s === "none") continue;
      const layers = s.split(/,(?![^(]*\))/).map(x => x.trim());
      const keep = layers.filter(l => {
        const inset = /inset/.test(l);
        const nums = l.replace(/rgba?\([^)]*\)|inset/g, "").trim().split(/\s+/).map(parseFloat);
        const blur = nums[2] || 0;
        if (mode === "blur") return blur === 0;
        if (mode === "outer") return inset;
        if (mode === "inset") return !inset;
        return true;
      });
      if (keep.length === layers.length) continue;
      n.dataset.perfShadow = n.style.boxShadow;
      n.style.boxShadow = keep.length ? keep.join(", ") : "none";
    }
    return true;
  };

  window.__perfCss = css => {
    styleEl?.remove();
    styleEl = null;
    if (css) {
      styleEl = document.createElement("style");
      styleEl.textContent = css;
      document.head.append(styleEl);
    }
    return true;
  };
  window.__perfCleanup = async () => {
    styleEl?.remove();
    await sheet?.close();
    await actor?.delete();
    return true;
  };
}
