// Карта отношений: SVG-доска с узлами-жетонами и линиями связей (PLAN 4.307).
// Одна и та же карта монтируется во вкладку «Связи» листа персонажа и в отдельное окно.
// Данные и права — relations.mjs; здесь только вид и жесты:
//  • перетащить актёра из каталога на карту или «+ Добавить» — новый узел;
//  • тянуть узел — переставить; тянуть за кружок «+» у узла (или с Shift) к другому узлу — новая связь;
//  • щелчок по линии — правка связи, по узлу — его меню, двойной щелчок — лист актёра;
//  • колесо — масштаб, тянуть пустое место — сдвиг.

import { REL_TYPES, REL_TYPE, REL_COLORS, REL_DASHES, MOUNTED, edgeStyle, readMap, visibleMap, relationOp } from "./relations.mjs";
import { esc, compareRu } from "../util.mjs";

const NS = "http://www.w3.org/2000/svg";
const R = 30;
const MIN_K = 0.25;
const MAX_K = 2.5;
/** Сохранённый вид (центр и масштаб) по ключу карты: переживает перерисовку листа. */
const VIEWS = new Map();
let uidSeq = 0;

const svgEl = (tag, attrs = {}, parent = null) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, String(v));
  if (parent) parent.append(el);
  return el;
};

const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export class RelationMapView {
  /**
   * @param {HTMLElement} host — пустой контейнер `.vd-rmap`
   * @param {object} opts
   * @param {string} [opts.focusUuid] — актёр листа: выделен, есть кнопки «Поставить на карту» и «Только его связи»
   * @param {string} [opts.key] — ключ сохранённого вида
   * @param {boolean} [opts.inWindow] — карта в отдельном окне (без кнопки «Во весь экран»)
   */
  constructor(host, { focusUuid = "", key = "", inWindow = false } = {}) {
    this.host = host;
    this.focusUuid = focusUuid;
    this.key = key || (focusUuid ? `sheet:${focusUuid}` : "window");
    this.inWindow = inWindow;
    this.uid = `rm${++uidSeq}`;
    this.localPos = new Map();
    /** Изгиб, который тянут прямо сейчас или ещё не подтвердил ведущий. */
    this.localBend = new Map();
    this.selected = null;
    this.focusOnly = false;
    const kept = VIEWS.get(this.key);
    this.view = kept ? { cx: kept.cx, cy: kept.cy, k: kept.k } : null;
    this.autoView = kept?.auto ?? false;
    this.drag = null;
    this.linkFrom = null;
    this.build();
    MOUNTED.add(this);
    this.refresh();
  }

  get alive() { return this.host.isConnected; }

  destroy() {
    this.ro?.disconnect();
    MOUNTED.delete(this);
  }

  /* ------------------------------------------------------------- Разметка */

  build() {
    const host = this.host;
    host.classList.add("vd-rmap");
    host.innerHTML = `
      <div class="rm-bar">
        <button type="button" class="rm-btn" data-rm="add">+ Добавить</button>
        <button type="button" class="rm-btn" data-rm="place" hidden>Поставить на карту</button>
        <button type="button" class="rm-btn rm-toggle" data-rm="focus" hidden aria-pressed="false">Только его связи</button>
        <span class="rm-sp"></span>
        <span class="rm-lock-note" hidden>Ведущий закрыл карту для правки</span>
        <button type="button" class="rm-btn rm-toggle" data-rm="lock" hidden aria-pressed="false"
          data-tooltip="Игроки только смотрят: не добавляют, не двигают и не связывают">Закрыть правку игрокам</button>
        <button type="button" class="rm-btn rm-sq" data-rm="zout" data-tooltip="Мельче">−</button>
        <button type="button" class="rm-btn rm-sq" data-rm="zin" data-tooltip="Крупнее">+</button>
        <button type="button" class="rm-btn" data-rm="fit" data-tooltip="Показать всю карту">Вписать</button>
        ${this.inWindow ? "" : '<button type="button" class="rm-btn" data-rm="window" data-tooltip="Открыть карту отдельным окном">Во весь экран</button>'}
      </div>
      <div class="rm-stage">
        <svg class="rm-svg" xmlns="${NS}"></svg>
        <div class="rm-empty" hidden></div>
        <div class="rm-pop" hidden></div>
      </div>
      <div class="rm-legend"></div>`;
    this.stage = host.querySelector(".rm-stage");
    this.svg = host.querySelector(".rm-svg");
    this.pop = host.querySelector(".rm-pop");
    this.emptyEl = host.querySelector(".rm-empty");
    this.legend = host.querySelector(".rm-legend");

    const defs = svgEl("defs", {}, this.svg);
    const clip = svgEl("clipPath", { id: `${this.uid}-clip`, clipPathUnits: "objectBoundingBox" }, defs);
    svgEl("circle", { cx: 0.5, cy: 0.5, r: 0.5 }, clip);
    const glow = svgEl("radialGradient", { id: `${this.uid}-bg`, cx: "50%", cy: "45%", r: "75%" }, defs);
    svgEl("stop", { offset: "0%", "stop-color": "#24252a" }, glow);
    svgEl("stop", { offset: "100%", "stop-color": "#141518" }, glow);
    this.world = svgEl("g", { class: "rm-world" }, this.svg);
    this.gEdges = svgEl("g", { class: "rm-edges" }, this.world);
    this.gNodes = svgEl("g", { class: "rm-nodes" }, this.world);
    this.gLabels = svgEl("g", { class: "rm-labels" }, this.world);
    this.temp = svgEl("path", { class: "rm-temp", d: "" }, this.world);

    // Поля окон правки — не поля листа: их change/input/Enter не должны доходить до формы актёра
    for (const type of ["change", "input", "submit"]) host.addEventListener(type, e => e.stopPropagation());
    host.addEventListener("keydown", e => {
      if (e.key === "Escape" && (!this.pop.hidden || this.linkFrom)) {
        e.preventDefault(); e.stopPropagation();
        this.closePop(); this.cancelLink();
      }
      if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
        e.preventDefault(); e.stopPropagation();
        e.target.dispatchEvent(new Event("rm-commit", { bubbles: true }));
      }
    });

    host.querySelector(".rm-bar").addEventListener("click", e => {
      const btn = e.target.closest("button[data-rm]");
      if (btn) this.onBar(btn.dataset.rm, btn);
    });

    this.svg.addEventListener("pointerdown", e => this.onDown(e));
    this.svg.addEventListener("pointermove", e => this.onMove(e));
    this.svg.addEventListener("pointerup", e => this.onUp(e));
    this.svg.addEventListener("pointercancel", e => this.onUp(e, true));
    this.svg.addEventListener("wheel", e => this.onWheel(e), { passive: false });
    this.stage.addEventListener("pointerdown", e => {
      if (!this.pop.hidden && !this.pop.contains(e.target)) this.closePop();
    }, true);

    // Актёр из каталога, из компендиума — на карту
    this.stage.addEventListener("dragover", e => { e.preventDefault(); e.stopPropagation(); });
    this.stage.addEventListener("drop", e => this.onDrop(e));

    // Пока вид не трогали руками, при смене размера (окно раскрылось, вкладку показали) карта вписывается заново
    this.ro = new ResizeObserver(() => (this.autoView ? this.fit(this.autoView === "initial") : this.applyView()));
    this.ro.observe(this.stage);
  }

  /* ---------------------------------------------------------- Данные и права */

  get gm() { return !!game.user?.isGM; }
  get readOnly() { return !this.gm && !!this.full?.locked; }

  canEditEdge(e) { return this.gm || (!this.readOnly && e.by === game.user.id); }
  canRemoveNode(n) {
    if (this.gm) return true;
    if (this.readOnly || n.by !== game.user.id) return false;
    return this.full.edges.every(e => (e.a !== n.id && e.b !== n.id) || e.by === game.user.id);
  }
  actorOf(n) {
    const doc = fromUuidSync(n.uuid, { strict: false });
    return doc?.documentName === "Actor" ? doc : null;
  }
  nodeName(n) { return n.label || n.name || "—"; }
  pos(n) { return this.localPos.get(n.id) ?? { x: n.x, y: n.y }; }

  /** Перечитать карту из настройки и перерисовать (зовётся и по изменению настройки). */
  refresh() {
    if (!this.alive) { this.destroy(); return; }
    this.full = readMap();
    this.map = visibleMap(this.full);
    // Сервер подтвердил перестановку — локальная позиция больше не нужна
    for (const [id, p] of [...this.localPos]) {
      const n = this.full.nodes.find(x => x.id === id);
      if (!n || (n.x === p.x && n.y === p.y)) this.localPos.delete(id);
    }
    for (const [id, v] of [...this.localBend]) {
      const e = this.full.edges.find(x => x.id === id);
      if (!e || e.bend === v) this.localBend.delete(id);
    }
    if (this.selected && !this.map.nodes.some(n => n.id === this.selected)) this.selected = null;
    this.render();
    if (this.popRefresh) this.popRefresh();
  }

  render() {
    const map = this.map;
    const focusNode = this.focusUuid ? map.nodes.find(n => n.uuid === this.focusUuid) : null;
    this.focusNode = focusNode ?? null;
    const bar = this.host.querySelector(".rm-bar");
    bar.querySelector('[data-rm="add"]').hidden = this.readOnly;
    bar.querySelector('[data-rm="place"]').hidden = !this.focusUuid || !!focusNode || this.readOnly
      || this.full.nodes.some(n => n.uuid === this.focusUuid);
    const focusBtn = bar.querySelector('[data-rm="focus"]');
    focusBtn.hidden = !focusNode;
    if (!focusNode) this.focusOnly = false;
    focusBtn.setAttribute("aria-pressed", String(this.focusOnly));
    const lockBtn = bar.querySelector('[data-rm="lock"]');
    lockBtn.hidden = !this.gm;
    lockBtn.setAttribute("aria-pressed", String(!!this.full.locked));
    lockBtn.textContent = this.full.locked ? "Открыть правку игрокам" : "Закрыть правку игрокам";
    bar.querySelector(".rm-lock-note").hidden = !this.readOnly;

    // Что показывать: вся карта или только связи актёра листа
    let nodes = map.nodes, edges = map.edges;
    if (this.focusOnly && focusNode) {
      edges = edges.filter(e => e.a === focusNode.id || e.b === focusNode.id);
      const ids = new Set([focusNode.id, ...edges.flatMap(e => [e.a, e.b])]);
      nodes = nodes.filter(n => ids.has(n.id));
    }
    this.shown = { nodes, edges, byId: new Map(nodes.map(n => [n.id, n])) };

    this.emptyEl.hidden = nodes.length > 0;
    if (!nodes.length) {
      this.emptyEl.textContent = this.readOnly
        ? "На карте пока никого нет."
        : "Карта пуста. Перетащите сюда актёра из каталога или нажмите «+ Добавить».";
    }
    this.renderNodes();
    this.renderEdges();
    this.renderLegend();
    if (!this.view) this.fit(true);
    else this.applyView();
  }

  /** Соседи выделенного узла: остальное приглушается. */
  activeSet() {
    if (!this.selected) return null;
    const ids = new Set([this.selected]);
    const edges = new Set();
    for (const e of this.shown.edges) {
      if (e.a === this.selected || e.b === this.selected) { ids.add(e.a); ids.add(e.b); edges.add(e.id); }
    }
    return { ids, edges };
  }

  renderNodes() {
    this.gNodes.replaceChildren();
    const act = this.activeSet();
    for (const n of this.shown.nodes) {
      const p = this.pos(n);
      const cls = ["rm-node"];
      if (n.hidden) cls.push("is-hidden");
      if (this.focusNode?.id === n.id) cls.push("is-focus");
      if (this.selected === n.id) cls.push("is-sel");
      if (act && !act.ids.has(n.id)) cls.push("is-dim");
      const g = svgEl("g", { class: cls.join(" "), "data-id": n.id, transform: `translate(${p.x} ${p.y})` }, this.gNodes);
      svgEl("circle", { class: "rm-rim", r: R + 4 }, g);
      svgEl("image", {
        href: n.img || "icons/svg/mystery-man.svg", x: -R, y: -R, width: R * 2, height: R * 2,
        "clip-path": `url(#${this.uid}-clip)`, preserveAspectRatio: "xMidYMid slice"
      }, g);
      svgEl("circle", { class: "rm-ring", r: R }, g);
      const name = this.nodeName(n);
      const t = svgEl("text", { class: "rm-name", y: R + 18 }, g);
      t.textContent = short(name, 24);
      if (name.length > 24) g.dataset.tooltip = esc(name);
      if (n.hidden) svgEl("text", { class: "rm-sub", y: R + 31 }, g).textContent = "скрыт от игроков";
      if (!this.readOnly) {
        const h = svgEl("g", { class: "rm-handle", transform: `translate(${R * 0.74} ${-R * 0.74})`, "data-tooltip": "Тяните к другому узлу — новая связь" }, g);
        svgEl("circle", { r: 9 }, h);
        svgEl("path", { d: "M-4 0H4M0 -4V4" }, h);
      }
    }
  }

  /** Геометрия связей: несколько связей одной пары расходятся дугами. */
  edgeGeometry() {
    const groups = new Map();
    for (const e of this.shown.edges) {
      if (!this.shown.byId.has(e.a) || !this.shown.byId.has(e.b)) continue;
      const k = e.a < e.b ? `${e.a}|${e.b}` : `${e.b}|${e.a}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    }
    const out = [];
    for (const list of groups.values()) {
      list.sort((x, y) => (x.id < y.id ? -1 : 1));
      list.forEach((e, i) => {
        const lo = e.a < e.b ? e.a : e.b, hi = e.a < e.b ? e.b : e.a;
        const P = this.pos(this.shown.byId.get(lo)), Q = this.pos(this.shown.byId.get(hi));
        const dx = Q.x - P.x, dy = Q.y - P.y, len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        const bend = this.localBend.has(e.id) ? this.localBend.get(e.id) : e.bend;
        const bent = Number.isFinite(bend);
        const off = bent ? bend : (i - (list.length - 1) / 2) * 46;
        const C = { x: (P.x + Q.x) / 2 + nx * off * 2, y: (P.y + Q.y) / 2 + ny * off * 2 };
        const A = this.pos(this.shown.byId.get(e.a)), B = this.pos(this.shown.byId.get(e.b));
        const trim = (from, to, d) => {
          const vx = to.x - from.x, vy = to.y - from.y, l = Math.hypot(vx, vy) || 1;
          return { x: from.x + vx / l * d, y: from.y + vy / l * d };
        };
        const ctrl = off ? C : { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
        const a1 = trim(A, ctrl, R + 6), b1 = trim(B, ctrl, R + 6);
        const mid = { x: 0.25 * a1.x + 0.5 * ctrl.x + 0.25 * b1.x, y: 0.25 * a1.y + 0.5 * ctrl.y + 0.25 * b1.y };
        out.push({ e, a1, b1, ctrl, mid, bent, far: len < (R + 8) * 2, chord: { x: (P.x + Q.x) / 2, y: (P.y + Q.y) / 2, nx, ny } });
      });
    }
    return out;
  }

  renderEdges() {
    this.gEdges.replaceChildren();
    this.gLabels.replaceChildren();
    this.labelPos = new Map();
    const act = this.activeSet();
    // Препятствия для подписей: жетоны с именами, затем уже поставленные подписи
    const boxes = this.shown.nodes.map(n => {
      const p = this.pos(n), nw = Math.min(24, this.nodeName(n).length) * 8 + 8;
      return { x0: p.x - Math.max(R + 6, nw / 2), x1: p.x + Math.max(R + 6, nw / 2), y0: p.y - R - 6, y1: p.y + R + 24 };
    });
    const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    const at = (g, t) => ({
      x: (1 - t) * (1 - t) * g.a1.x + 2 * (1 - t) * t * g.ctrl.x + t * t * g.b1.x,
      y: (1 - t) * (1 - t) * g.a1.y + 2 * (1 - t) * t * g.ctrl.y + t * t * g.b1.y
    });
    for (const geo of this.edgeGeometry()) {
      const { e, a1, b1, ctrl, far } = geo;
      if (far) continue;
      const t = edgeStyle(e);
      const cls = ["rm-edge"];
      if (e.hidden) cls.push("is-hidden");
      if (act && !act.edges.has(e.id)) cls.push("is-dim");
      if (act && act.edges.has(e.id)) cls.push("is-hot");
      const g = svgEl("g", { class: cls.join(" "), "data-edge": e.id, style: `--rm-c:${t.color}` }, this.gEdges);
      const d = `M${a1.x} ${a1.y} Q${ctrl.x} ${ctrl.y} ${b1.x} ${b1.y}`;
      svgEl("path", { class: "rm-hit", d }, g);
      svgEl("path", { class: "rm-line", d, "stroke-dasharray": t.dash ?? null, "stroke-width": t.width }, g);
      const arrow = (tip, from) => {
        const vx = tip.x - from.x, vy = tip.y - from.y, l = Math.hypot(vx, vy) || 1;
        const ux = vx / l, uy = vy / l, s = 11;
        const bx = tip.x - ux * s, by = tip.y - uy * s;
        svgEl("path", { class: "rm-arrow", d: `M${tip.x} ${tip.y}L${bx - uy * s * 0.5} ${by + ux * s * 0.5}L${bx + uy * s * 0.5} ${by - ux * s * 0.5}Z` }, g);
      };
      if (e.dir === "ab") arrow(b1, ctrl);
      if (e.dir === "ba") arrow(a1, ctrl);

      // Подпись: вид связи плашкой, заметка — строкой под ней
      const text = e.hidden ? `${t.label} · скрыто` : t.label;
      const w = Math.round(text.length * 7.1 + 16);
      const note = e.note ? short(e.note, 34) : "";
      const lw = Math.max(w, note.length * 6.2), lh = note ? 36 : 22;
      let mid = geo.mid, best = Infinity;
      // Изогнутую руками линию подпись держит на вершине дуги — за неё и тянут
      for (const tt of geo.bent ? [0.5] : [0.5, 0.4, 0.6, 0.32, 0.68, 0.25, 0.75]) {
        const p = at(geo, tt);
        const b = { x0: p.x - lw / 2, x1: p.x + lw / 2, y0: p.y - 11, y1: p.y - 11 + lh };
        const cost = boxes.reduce((sum, o) => sum + overlap(b, o), 0) + Math.abs(tt - 0.5) * 40;
        if (cost < best) { best = cost; mid = p; }
        if (cost <= 0) break;
      }
      boxes.push({ x0: mid.x - lw / 2, x1: mid.x + lw / 2, y0: mid.y - 11, y1: mid.y - 11 + lh });
      this.labelPos.set(e.id, mid);
      const lab = svgEl("g", { class: cls.join(" ").replace("rm-edge", "rm-lab") + (this.readOnly ? "" : " is-bendable"), "data-edge": e.id, style: `--rm-c:${t.color}`, transform: `translate(${mid.x} ${mid.y})` }, this.gLabels);
      svgEl("rect", { x: -w / 2, y: -10, width: w, height: 20, rx: 3 }, lab);
      svgEl("text", { class: "rm-lab-t", y: 4 }, lab).textContent = text.toUpperCase();
      if (e.note) {
        svgEl("text", { class: "rm-note", y: 23 }, lab).textContent = note;
        if (note !== e.note) lab.dataset.tooltip = esc(e.note);
      }
    }
  }

  renderLegend() {
    const order = new Map(REL_TYPES.map((t, i) => [t.key, i]));
    const seen = new Map();
    for (const e of [...this.shown.edges].sort((x, y) => order.get(x.type) - order.get(y.type))) {
      const st = edgeStyle(e);
      const key = `${st.label}|${st.color}|${st.dash}`;
      if (!seen.has(key)) seen.set(key, st);
    }
    const chips = [...seen.values()].map(t =>
      `<span class="rm-leg" style="--rm-c:${t.color}"><svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4"
        stroke="${t.color}" stroke-width="${t.width}" ${t.dash ? `stroke-dasharray="${t.dash}"` : ""}/></svg>${esc(t.label)}</span>`);
    this.legend.innerHTML = chips.join("");
    this.legend.hidden = !chips.length;
  }

  /* --------------------------------------------------------- Вид и масштаб */

  /** Размер доски в её собственных CSS-пикселях и во сколько раз её увеличил экран (масштаб листа, проявление окна). */
  stageBox() {
    const box = this.stage.getBoundingClientRect();
    const W = this.stage.clientWidth, H = this.stage.clientHeight;
    return { box, W, H, s: W ? box.width / W : 1 };
  }

  applyView() {
    const { W, H } = this.stageBox();
    if (!W || !H) return;
    if (!this.view) { this.fit(true); return; }
    const { cx, cy, k } = this.view;
    const w = W / k, h = H / k;
    this.svg.setAttribute("viewBox", `${cx - w / 2} ${cy - h / 2} ${w} ${h}`);
    this.svg.style.setProperty("--rm-k", String(k));
  }

  setView(v, auto = false) {
    this.autoView = auto;
    this.view = { cx: v.cx, cy: v.cy, k: Math.max(MIN_K, Math.min(MAX_K, v.k)) };
    VIEWS.set(this.key, { ...this.view, auto });
    this.applyView();
  }

  /** Вписать карту в окно; при первом показе — с центром на актёре листа, если он есть. */
  fit(initial = false) {
    const { W, H } = this.stageBox();
    if (!W || !H) return;
    const nodes = this.shown?.nodes ?? [];
    const auto = initial ? "initial" : true;
    if (!nodes.length) { this.setView({ cx: 0, cy: 0, k: 1 }, auto); return; }
    if (initial && this.focusNode && nodes.length > 1) {
      const p = this.pos(this.focusNode);
      this.setView({ cx: p.x, cy: p.y, k: 1 }, auto);
      return;
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of nodes) {
      const p = this.pos(n);
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    const pad = R * 3;
    const k = Math.min(W / (x1 - x0 + pad * 2), H / (y1 - y0 + pad * 2 + 30), 1.2);
    this.setView({ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, k }, auto);
  }

  centerOn(uuid) {
    const n = this.map?.nodes.find(x => x.uuid === uuid);
    if (!n) return;
    const p = this.pos(n);
    this.setView({ cx: p.x, cy: p.y, k: this.view?.k ?? 1 });
  }

  toWorld(clientX, clientY) {
    const m = this.svg.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const pt = new globalThis.DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: pt.x, y: pt.y };
  }

  toStage(wx, wy) {
    const m = this.svg.getScreenCTM();
    const { box, W, H, s } = this.stageBox();
    if (!m) return { x: W / 2, y: H / 2 };
    const pt = new globalThis.DOMPoint(wx, wy).matrixTransform(m);
    return { x: (pt.x - box.left) / s, y: (pt.y - box.top) / s };
  }

  zoomAt(factor, clientX, clientY) {
    if (!this.view) return;
    const before = this.toWorld(clientX, clientY);
    const k = Math.max(MIN_K, Math.min(MAX_K, this.view.k * factor));
    const { box, W, H, s } = this.stageBox();
    // Точка под курсором остаётся на месте
    const sx = (clientX - box.left) / s - W / 2, sy = (clientY - box.top) / s - H / 2;
    this.setView({ cx: before.x - sx / k, cy: before.y - sy / k, k });
  }

  onWheel(e) {
    e.preventDefault();
    e.stopPropagation();
    this.closePop();
    this.zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX, e.clientY);
  }

  /* --------------------------------------------------------------- Жесты */

  onDown(e) {
    if (e.button !== 0) return;
    const nodeEl = e.target.closest?.(".rm-node");
    const edgeEl = e.target.closest?.("[data-edge]");
    const handle = e.target.closest?.(".rm-handle");
    this.svg.setPointerCapture(e.pointerId);
    const start = { x: e.clientX, y: e.clientY };
    if (this.linkFrom && nodeEl) {
      // «Связать с…» из меню узла: следующий щелчок по узлу
      this.drag = { mode: "linkpick", id: nodeEl.dataset.id, start };
      return;
    }
    if (nodeEl && !this.readOnly && (handle || e.shiftKey)) {
      this.drag = { mode: "link", from: nodeEl.dataset.id, start };
      return;
    }
    if (nodeEl) {
      const n = this.shown.byId.get(nodeEl.dataset.id);
      const p = this.pos(n);
      const w = this.toWorld(e.clientX, e.clientY);
      this.drag = { mode: "node", id: n.id, start, grab: { x: w.x - p.x, y: w.y - p.y }, moved: false, el: nodeEl };
      return;
    }
    if (edgeEl) {
      const onLabel = !!e.target.closest?.(".rm-lab");
      this.drag = { mode: "edge", id: edgeEl.dataset.edge, start, bend: onLabel && !this.readOnly, moved: false };
      return;
    }
    if (!this.view) { this.drag = null; return; }
    this.drag = { mode: "pan", start, view: { ...this.view }, moved: false, s: this.stageBox().s || 1 };
  }

  onMove(e) {
    const d = this.drag;
    if (!d) return;
    const dist = Math.hypot(e.clientX - d.start.x, e.clientY - d.start.y);
    if (d.mode === "pan") {
      if (dist < 3 && !d.moved) return;
      d.moved = true;
      this.svg.classList.add("is-panning");
      const k = d.view.k * d.s;
      this.setView({ cx: d.view.cx - (e.clientX - d.start.x) / k, cy: d.view.cy - (e.clientY - d.start.y) / k, k: d.view.k });
      return;
    }
    if (d.mode === "node") {
      if (this.readOnly || (dist < 4 && !d.moved)) return;
      if (!d.moved) { d.moved = true; this.closePop(); d.el.classList.add("is-drag"); }
      const w = this.toWorld(e.clientX, e.clientY);
      const p = { x: Math.round(w.x - d.grab.x), y: Math.round(w.y - d.grab.y) };
      this.localPos.set(d.id, p);
      // Карту могли перерисовать по чужой правке — узел тогда уже новый элемент
      if (!d.el.isConnected) d.el = this.gNodes.querySelector(`[data-id="${d.id}"]`) ?? d.el;
      d.el.classList.add("is-drag");
      d.el.setAttribute("transform", `translate(${p.x} ${p.y})`);
      if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.renderEdges(); });
      return;
    }
    if (d.mode === "edge" && d.bend) {
      if (dist < 4 && !d.moved) return;
      const geo = this.edgeGeometry().find(g => g.e.id === d.id);
      if (!geo) return;
      if (!d.moved) { d.moved = true; this.closePop(); this.svg.classList.add("is-bending"); }
      // Вершина дуги — под курсором: изгиб = расстояние от середины хорды по нормали
      const w = this.toWorld(e.clientX, e.clientY);
      const { x, y, nx, ny } = geo.chord;
      const v = Math.round((w.x - x) * nx + (w.y - y) * ny);
      this.localBend.set(d.id, Math.abs(v) < 8 ? 0 : v);
      if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.renderEdges(); });
      return;
    }
    if (d.mode === "link") {
      const from = this.pos(this.shown.byId.get(d.from));
      const w = this.toWorld(e.clientX, e.clientY);
      this.temp.setAttribute("d", `M${from.x} ${from.y}L${w.x} ${w.y}`);
      const over = this.nodeAt(e.clientX, e.clientY);
      for (const el of this.gNodes.querySelectorAll(".is-target")) el.classList.remove("is-target");
      if (over && over !== d.from) this.gNodes.querySelector(`[data-id="${over}"]`)?.classList.add("is-target");
    }
  }

  nodeAt(clientX, clientY) {
    const w = this.toWorld(clientX, clientY);
    let best = null, bd = Infinity;
    for (const n of this.shown.nodes) {
      const p = this.pos(n), dd = Math.hypot(p.x - w.x, p.y - w.y);
      if (dd <= R + 8 && dd < bd) { best = n.id; bd = dd; }
    }
    return best;
  }

  async onUp(e, cancelled = false) {
    const d = this.drag;
    this.drag = null;
    this.svg.classList.remove("is-panning");
    if (this.svg.hasPointerCapture?.(e.pointerId)) this.svg.releasePointerCapture(e.pointerId);
    if (!d || cancelled) { this.temp.setAttribute("d", ""); return; }
    const click = Math.hypot(e.clientX - d.start.x, e.clientY - d.start.y) < 4;
    if (d.mode === "pan") {
      if (!d.moved) { this.selected = null; this.cancelLink(); this.closePop(); this.renderNodes(); this.renderEdges(); }
      return;
    }
    if (d.mode === "linkpick") {
      const from = this.linkFrom;
      this.cancelLink();
      if (from && d.id !== from) this.openTypePicker(from, d.id);
      return;
    }
    if (d.mode === "link") {
      this.temp.setAttribute("d", "");
      for (const el of this.gNodes.querySelectorAll(".is-target")) el.classList.remove("is-target");
      const to = this.nodeAt(e.clientX, e.clientY);
      if (to && to !== d.from) this.openTypePicker(d.from, to);
      return;
    }
    if (d.mode === "node") {
      for (const el of this.gNodes.querySelectorAll(".is-drag")) el.classList.remove("is-drag");
      if (d.moved) {
        const p = this.localPos.get(d.id);
        const res = p ? await relationOp({ op: "moveNode", id: d.id, x: p.x, y: p.y }) : null;
        if (!res) { this.localPos.delete(d.id); this.render(); }
        return;
      }
      if (click) {
        // Двойной щелчок ловим сами: при захвате указателя dblclick приходит на сам SVG, а не на узел
        const now = performance.now();
        if (this.lastClick?.id === d.id && now - this.lastClick.t < 400) {
          this.lastClick = null;
          this.openSheet(d.id);
          return;
        }
        this.lastClick = { id: d.id, t: now };
        this.selected = this.selected === d.id ? null : d.id;
        this.renderNodes(); this.renderEdges();
        if (this.selected) this.openNodeMenu(d.id); else this.closePop();
      }
      return;
    }
    if (d.mode === "edge" && d.moved) {
      this.svg.classList.remove("is-bending");
      const v = this.localBend.get(d.id);
      // Почти прямая — значит «выпрямить»: линия снова расходится с соседями сама
      const res = await relationOp({ op: "bendEdge", id: d.id, bend: v === 0 ? null : v });
      if (!res) { this.localBend.delete(d.id); this.renderEdges(); }
      else if (v === 0) { this.localBend.set(d.id, null); this.renderEdges(); }
      return;
    }
    if (d.mode === "edge" && click) this.openEdgeEditor(d.id);
  }

  openSheet(id) {
    const n = this.shown.byId.get(id);
    const actor = n && this.actorOf(n);
    if (actor?.testUserPermission(game.user, "LIMITED")) actor.sheet?.render(true);
  }

  async onDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    if (this.readOnly) return;
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(e);
    if (data?.type !== "Actor" || !data.uuid) {
      ui.notifications.info("На карту отношений кладут актёров: перетащите его из каталога актёров.");
      return;
    }
    const w = this.toWorld(e.clientX, e.clientY);
    const res = await relationOp({ op: "addNode", uuid: data.uuid, x: w.x, y: w.y });
    if (res?.existed) {
      this.selected = res.id;
      this.render();
    }
  }

  /* ------------------------------------------------------------ Кнопки */

  async onBar(action, btn) {
    switch (action) {
      case "add": this.openAddMenu(btn); break;
      case "place": {
        const c = this.view ?? { cx: 0, cy: 0 };
        const res = await relationOp({ op: "addNode", uuid: this.focusUuid, x: c.cx, y: c.cy });
        if (res) this.selected = res.id;
        break;
      }
      case "focus":
        this.focusOnly = !this.focusOnly;
        this.render();
        this.fit();
        break;
      case "lock":
        await relationOp({ op: "setLocked", locked: !this.full.locked });
        break;
      case "zin": case "zout": {
        const { box } = this.stageBox();
        this.zoomAt(action === "zin" ? 1.2 : 1 / 1.2, box.left + box.width / 2, box.top + box.height / 2);
        break;
      }
      case "fit": this.fit(); break;
      case "window": {
        const { openRelationMap } = await import("./relations.mjs");
        openRelationMap(this.focusUuid);
        break;
      }
    }
  }

  /* ------------------------------------------------------------ Окна правки */

  /** Показать плашку у точки сцены (в пикселях сцены). */
  showPop(html, at, onBind) {
    // Каждая плашка — новый элемент: слушатели прошлой (правка связи, меню узла) не должны срабатывать в следующей
    const fresh = document.createElement("div");
    fresh.className = "rm-pop";
    this.pop.replaceWith(fresh);
    this.pop = fresh;
    this.pop.innerHTML = html;
    this.pop.hidden = false;
    this.popAt = at;
    this.placePop();
    this.pop.querySelector('.rm-x[data-act="close"]')?.addEventListener("click", ev => { ev.stopPropagation(); this.closePop(); });
    onBind?.(this.pop);
    this.pop.querySelector("input[autofocus]")?.focus();
  }

  /** Поставить плашку у её точки так, чтобы она целиком помещалась на доске (и после того, как выросла). */
  placePop(at = this.popAt) {
    if (!at || this.pop.hidden) return;
    const { W, H } = this.stageBox();
    const pw = this.pop.offsetWidth, ph = this.pop.offsetHeight;
    const x = Math.max(6, Math.min(W - pw - 6, at.x - pw / 2));
    // Снизу не влезает — над точкой (у узла — над жетоном, `at.top`), чтобы плашка его не закрывала; и не выше края
    let y = at.y + 14 + ph > H - 6 ? (at.top ?? at.y) - ph - 14 : at.y + 14;
    y = Math.max(6, Math.min(y, H - ph - 6));
    this.pop.style.left = `${x}px`;
    this.pop.style.top = `${y}px`;
  }

  closePop() {
    if (!this.pop.hidden || this.pop.childElementCount) {
      const fresh = document.createElement("div");
      fresh.className = "rm-pop";
      fresh.hidden = true;
      this.pop.replaceWith(fresh);
      this.pop = fresh;
    }
    this.popRefresh = null;
  }

  cancelLink() {
    if (!this.linkFrom) return;
    this.linkFrom = null;
    this.svg.classList.remove("is-linking");
  }

  /** Образец линии: цвет и штрих — тем, что будет на карте. */
  lineSample(color, dash, width = 2.2, w = 22) {
    return `<svg width="${w}" height="8" aria-hidden="true"><line x1="1" y1="4" x2="${w - 1}" y2="4" stroke="${color}" stroke-width="${width}"
      stroke-linecap="round" ${dash ? `stroke-dasharray="${dash}"` : ""}/></svg>`;
  }

  /** Шапка плашки: кто с кем и крестик. */
  popTop(title, sub = "") {
    return `<div class="rm-pop-top"><div class="rm-pop-h">${title}</div>
      <button type="button" class="rm-x" data-act="close" aria-label="Закрыть" data-tooltip="Закрыть (Esc)">×</button></div>${sub}`;
  }

  typeGrid(current = "") {
    return `<div class="rm-sec"><div class="rm-pop-cap">Вид связи</div><div class="rm-types">${REL_TYPES.map(t => t.custom ? `
      <button type="button" class="rm-type rm-type-own${t.key === current ? " is-on" : ""}" data-type="${t.key}" style="--rm-c:#f1ece0"
        data-tooltip="Своё название, цвет и штрих">+ Своя линия</button>` : `
      <button type="button" class="rm-type${t.key === current ? " is-on" : ""}" data-type="${t.key}" style="--rm-c:${t.color}">
        ${this.lineSample(t.color, t.dash, t.width ?? 2.2, 18)}<span>${esc(t.label)}</span></button>`).join("")}</div></div>`;
  }

  /** Поля своей линии: название, цвет, штрих. */
  customBlock(e = {}) {
    const color = REL_COLORS.includes(e.color) ? e.color : REL_TYPE.other.color;
    const dash = REL_DASHES[e.dash] ? e.dash : "dot";
    return `<div class="rm-sec rm-custom"><div class="rm-pop-cap">Своя линия</div>
      <input type="text" class="rm-in" data-f="label" maxlength="40" placeholder="Название: «Кровный долг», «Тайный сговор»…" value="${esc(e.label ?? "")}">
      <div class="rm-own-row">
        <div class="rm-swatches" role="group" aria-label="Цвет линии">${REL_COLORS.map(c =>
          `<button type="button" class="rm-sw${c === color ? " is-on" : ""}" data-color="${c}" style="--rm-c:${c}" aria-label="Цвет линии"></button>`).join("")}</div>
        <div class="rm-seg rm-dashes" role="group" aria-label="Штрих">${Object.entries(REL_DASHES).map(([k, v]) =>
          `<button type="button" data-dash="${k}" class="${k === dash ? "is-on" : ""}" data-tooltip="${v.label}" aria-label="${v.label}">${this.lineSample("currentColor", v.dash, 2, 24)}</button>`).join("")}</div>
      </div>
    </div>`;
  }

  /** После протяжки линии: выбрать вид связи — только тогда она появится. */
  openTypePicker(a, b) {
    this.popRefresh = null;
    const A = this.shown.byId.get(a), B = this.shown.byId.get(b);
    if (!A || !B) return;
    const pa = this.pos(A), pb = this.pos(B);
    const at = this.toStage((pa.x + pb.x) / 2, (pa.y + pb.y) / 2);
    this.showPop(`
      ${this.popTop(`${esc(short(this.nodeName(A), 18))} <span>→</span> ${esc(short(this.nodeName(B), 18))}`,
        '<div class="rm-pop-dim">Выберите вид — связь появится сразу.</div>')}
      ${this.typeGrid()}
      <div class="rm-own" hidden>${this.customBlock()}</div>
      <div class="rm-sec"><div class="rm-pop-cap">Заметка</div>
        <input type="text" class="rm-in" data-f="note" maxlength="200" placeholder="Необязательно: «200 крон», «с детства»"></div>
      ${this.gm ? `<div class="rm-pop-foot"><label class="rm-check"><input type="checkbox" data-f="hidden"> Скрыть от игроков</label>
        <span class="rm-sp"></span><button type="button" class="rm-btn" data-act="draw" hidden>Провести</button></div>`
      : '<div class="rm-pop-foot rm-foot-draw" hidden><span class="rm-sp"></span><button type="button" class="rm-btn" data-act="draw">Провести</button></div>'}`,
    at, pop => {
      const own = { color: REL_TYPE.other.color, dash: "dot" };
      const create = async (type, extra = {}) => {
        const note = pop.querySelector('[data-f="note"]').value;
        const hidden = !!pop.querySelector('[data-f="hidden"]')?.checked;
        this.closePop();
        await relationOp({ op: "addEdge", a, b, type, dir: REL_TYPE[type].dir ? "ab" : "none", note, hidden, ...extra });
      };
      const drawOwn = () => {
        const label = pop.querySelector('[data-f="label"]').value.trim();
        if (!label) { pop.querySelector('[data-f="label"]').focus(); return; }
        create("other", { label, color: own.color, dash: own.dash });
      };
      pop.addEventListener("click", ev => {
        const btn = ev.target.closest("[data-type]");
        if (btn && REL_TYPE[btn.dataset.type]?.custom) {
          pop.querySelector(".rm-own").hidden = false;
          pop.querySelector('[data-act="draw"]').hidden = false;
          const foot = pop.querySelector(".rm-foot-draw");
          if (foot) foot.hidden = false;
          pop.querySelector(".rm-pop-dim").textContent = "Назовите линию, выберите цвет и штрих — и «Провести».";
          this.placePop();
          btn.classList.add("is-on");
          pop.querySelector('[data-f="label"]').focus();
          return;
        }
        if (btn) return create(btn.dataset.type);
        const sw = ev.target.closest("[data-color]");
        if (sw) {
          own.color = sw.dataset.color;
          for (const x of pop.querySelectorAll("[data-color]")) x.classList.toggle("is-on", x === sw);
          return;
        }
        const ds = ev.target.closest("[data-dash]");
        if (ds) {
          own.dash = ds.dataset.dash;
          for (const x of pop.querySelectorAll("[data-dash]")) x.classList.toggle("is-on", x === ds);
          return;
        }
        if (ev.target.closest('[data-act="draw"]')) drawOwn();
      });
      pop.querySelector('[data-f="label"]').addEventListener("rm-commit", drawOwn);
    });
  }

  openEdgeEditor(id) {
    const draw = () => {
      const e = this.map.edges.find(x => x.id === id);
      if (!e) { this.closePop(); return; }
      const A = this.shown.byId.get(e.a), B = this.shown.byId.get(e.b);
      if (!A || !B) { this.closePop(); return; }
      const t = edgeStyle(e);
      const custom = !!REL_TYPE[e.type]?.custom;
      const an = esc(short(this.nodeName(A), 16)), bn = esc(short(this.nodeName(B), 16));
      const lp = this.labelPos?.get(id);
      const at = lp ? this.toStage(lp.x, lp.y) : { x: 100, y: 100 };
      const author = game.users.get(e.by);
      if (!this.canEditEdge(e)) {
        const dirTxt = e.dir === "ab" ? `${an} → ${bn}` : e.dir === "ba" ? `${bn} → ${an}` : "взаимно";
        this.showPop(`
          ${this.popTop(`${an} <span>—</span> ${bn}`, `<div class="rm-badge-row"><span class="rm-badge" style="--rm-c:${t.color}">${this.lineSample(t.color, t.dash, t.width, 20)}${esc(t.label)}</span></div>`)}
          <div class="rm-pop-row">${dirTxt === "взаимно" ? "Взаимно" : dirTxt}</div>
          ${e.note ? `<div class="rm-pop-note">${esc(e.note)}</div>` : ""}
          <div class="rm-pop-dim">Провёл: ${esc(author?.name ?? "—")}. Менять может он и ведущий.</div>`, at);
        return;
      }
      const badge = `<div class="rm-badge-row"><span class="rm-badge" style="--rm-c:${t.color}">${this.lineSample(t.color, t.dash, t.width, 20)}${esc(t.label)}</span>
        ${e.hidden ? '<span class="rm-badge-note">скрыто от игроков</span>' : ""}</div>`;
      this.showPop(`
        ${this.popTop(`${an} <span>—</span> ${bn}`, badge)}
        ${this.typeGrid(e.type)}
        ${custom ? this.customBlock(e) : ""}
        <div class="rm-sec"><div class="rm-pop-cap">Направление</div>
          <div class="rm-seg rm-dirs" role="group" aria-label="Направление">
            <button type="button" data-dir="none" class="${e.dir === "none" ? "is-on" : ""}">Взаимно</button>
            <button type="button" data-dir="ab" class="${e.dir === "ab" ? "is-on" : ""}" aria-label="${an} → ${bn}"><b>→</b></button>
            <button type="button" data-dir="ba" class="${e.dir === "ba" ? "is-on" : ""}" aria-label="${bn} → ${an}"><b>←</b></button>
          </div>
          <div class="rm-pop-dim">${e.dir === "ab" ? `${an} → ${bn}: чувство одного, не обоих` : e.dir === "ba" ? `${bn} → ${an}: чувство одного, не обоих` : "Оба относятся друг к другу одинаково"}</div></div>
        <div class="rm-sec"><div class="rm-pop-cap">Заметка</div>
          <input type="text" class="rm-in" data-f="note" maxlength="200" placeholder="«200 крон», «с детства»…" value="${esc(e.note)}"></div>
        <div class="rm-pop-foot">
          ${this.gm ? `<label class="rm-check"><input type="checkbox" data-f="hidden" ${e.hidden ? "checked" : ""}> Скрыть от игроков</label>` : ""}
          <span class="rm-pop-by">${author ? `Провёл ${esc(author.name)}` : ""}</span>
          <span class="rm-sp"></span>
          ${Number.isFinite(e.bend) && !this.readOnly ? '<button type="button" class="rm-btn rm-ghost" data-act="straight" data-tooltip="Изгиб снова подберётся сам">Выпрямить</button>' : ""}
          <button type="button" class="rm-btn rm-danger" data-act="del">Убрать</button>
        </div>`,
      at, pop => {
        pop.addEventListener("click", async ev => {
          const tb = ev.target.closest("[data-type]");
          if (tb) {
            // Своей линии сразу даём название вида, с которого её переделали, — его можно поправить
            if (REL_TYPE[tb.dataset.type]?.custom && !custom) {
              return relationOp({ op: "setEdge", id, type: "other", label: t.label, color: REL_COLORS.includes(t.color) ? t.color : "", dash: "" });
            }
            return relationOp({ op: "setEdge", id, type: tb.dataset.type });
          }
          const sw = ev.target.closest("[data-color]");
          if (sw) return relationOp({ op: "setEdge", id, color: sw.dataset.color });
          const ds = ev.target.closest("[data-dash]");
          if (ds) return relationOp({ op: "setEdge", id, dash: ds.dataset.dash });
          if (ev.target.closest('[data-act="straight"]')) return relationOp({ op: "bendEdge", id, bend: null });
          const db = ev.target.closest("[data-dir]");
          if (db) return relationOp({ op: "setEdge", id, dir: db.dataset.dir });
          if (ev.target.closest('[data-act="del"]')) {
            this.closePop();
            return relationOp({ op: "removeEdge", id });
          }
        });
        const lbl = pop.querySelector('[data-f="label"]');
        if (lbl) {
          const saveLabel = () => { if (lbl.value.trim() && lbl.value.trim() !== e.label) relationOp({ op: "setEdge", id, label: lbl.value }); };
          lbl.addEventListener("change", saveLabel);
          lbl.addEventListener("rm-commit", saveLabel);
        }
        const note = pop.querySelector('[data-f="note"]');
        const saveNote = () => { if (note.value.trim() !== e.note) relationOp({ op: "setEdge", id, note: note.value }); };
        note.addEventListener("change", saveNote);
        note.addEventListener("rm-commit", saveNote);
        pop.querySelector('[data-f="hidden"]')?.addEventListener("change", ev => relationOp({ op: "setEdge", id, hidden: ev.target.checked }));
      });
    };
    this.selected = null;
    this.renderNodes(); this.renderEdges();
    this.popRefresh = () => {
      // Правка пришла — перерисовать плашку, не теряя набранную заметку
      const typing = this.pop.querySelector('[data-f="note"], [data-f="label"]');
      if (typing && this.pop.contains(document.activeElement) && document.activeElement.matches("input[type=text]")) return;
      draw();
    };
    draw();
  }

  openNodeMenu(id) {
    const draw = () => {
      const n = this.map.nodes.find(x => x.id === id);
      if (!n) { this.closePop(); return; }
      const actor = this.actorOf(n);
      const canOpen = !!actor?.testUserPermission(game.user, "LIMITED");
      const p = this.pos(n);
      const at = { ...this.toStage(p.x, p.y + R + 22), top: this.toStage(p.x, p.y - R - 6).y };
      const count = this.map.edges.filter(e => e.a === id || e.b === id).length;
      this.showPop(`
        ${this.popTop(esc(this.nodeName(n)))}
        ${this.gm && n.label ? `<div class="rm-pop-dim">Настоящее имя: ${esc(n.name)}</div>` : ""}
        ${!actor ? '<div class="rm-pop-dim">Актёра больше нет в мире — на карте остались имя и жетон.</div>' : ""}
        <div class="rm-pop-dim">Связей: ${count}</div>
        <div class="rm-pop-acts">
          ${canOpen ? '<button type="button" class="rm-btn" data-act="open">Открыть лист</button>' : ""}
          ${this.readOnly ? "" : '<button type="button" class="rm-btn" data-act="link">Связать с…</button>'}
          ${this.canRemoveNode(n) ? '<button type="button" class="rm-btn rm-danger" data-act="remove">Убрать с карты</button>' : ""}
        </div>
        ${this.gm ? `
          <input type="text" class="rm-in" data-f="label" maxlength="60" placeholder="Подпись на карте вместо имени" value="${esc(n.label)}">
          <label class="rm-check"><input type="checkbox" data-f="hidden" ${n.hidden ? "checked" : ""}> Скрыть от игроков вместе со связями</label>` : ""}`,
      at, pop => {
        pop.addEventListener("click", async ev => {
          const act = ev.target.closest("[data-act]")?.dataset.act;
          if (act === "open") actor?.sheet?.render(true);
          if (act === "link") {
            this.closePop();
            this.linkFrom = id;
            this.svg.classList.add("is-linking");
            ui.notifications.info("Щёлкните по узлу, с которым связать. Esc — отмена.");
          }
          if (act === "remove") {
            this.closePop();
            const ok = count === 0 || await foundry.applications.api.DialogV2.confirm({
              window: { title: "Убрать с карты" },
              classes: ["vedmak", "vedmak-dialog"],
              content: `<p>Убрать «${esc(this.nodeName(n))}» с карты вместе со связями (${count})?</p>`
            });
            if (ok) relationOp({ op: "removeNode", id });
          }
        });
        const label = pop.querySelector('[data-f="label"]');
        if (label) {
          const save = () => { if (label.value.trim() !== n.label) relationOp({ op: "setNode", id, label: label.value }); };
          label.addEventListener("change", save);
          label.addEventListener("rm-commit", save);
        }
        pop.querySelector('[data-f="hidden"]')?.addEventListener("change", ev => relationOp({ op: "setNode", id, hidden: ev.target.checked }));
      });
    };
    this.popRefresh = () => {
      const typing = this.pop.querySelector('[data-f="label"]');
      if (typing && document.activeElement === typing) return;
      draw();
    };
    draw();
  }

  /** «+ Добавить»: актёры, которых видно пользователю (ведущему — все), поиском по имени. */
  openAddMenu(btn) {
    this.popRefresh = null;
    const onMap = new Set(this.full.nodes.map(n => n.uuid));
    const actors = game.actors.filter(a => this.gm || a.testUserPermission(game.user, "LIMITED"))
      .sort((x, y) => compareRu(x.name, y.name));
    const { box, s } = this.stageBox();
    const bb = btn.getBoundingClientRect();
    const list = q => {
      const s = q.trim().toLocaleLowerCase("ru");
      const rows = actors.filter(a => !s || a.name.toLocaleLowerCase("ru").includes(s)).slice(0, 80);
      if (!rows.length) return '<div class="rm-pop-dim">Никого не нашлось.</div>';
      return rows.map(a => {
        const on = onMap.has(a.uuid);
        return `<button type="button" class="rm-pick${on ? " is-on" : ""}" data-uuid="${esc(a.uuid)}" ${on ? 'disabled data-tooltip="Уже на карте"' : ""}>
          <img src="${esc(a.img || "icons/svg/mystery-man.svg")}" alt="" loading="lazy"><span>${esc(a.name)}</span></button>`;
      }).join("");
    };
    this.showPop(`
      ${this.popTop("Добавить на карту")}
      <input type="text" class="rm-in" data-f="q" placeholder="Поиск по имени" autofocus>
      <div class="rm-picks">${list("")}</div>
      <div class="rm-pop-dim">Можно и перетащить актёра из каталога прямо на карту.</div>`,
    { x: (bb.left - box.left) / s + 150, y: -8 }, pop => {
      pop.classList.add("rm-pop-add");
      const q = pop.querySelector('[data-f="q"]');
      q.addEventListener("input", () => { pop.querySelector(".rm-picks").innerHTML = list(q.value); });
      pop.querySelector(".rm-picks").addEventListener("click", async ev => {
        const b = ev.target.closest("[data-uuid]");
        if (!b || b.disabled) return;
        const c = this.view ?? { cx: 0, cy: 0 };
        // Новые узлы — по кругу у центра, чтобы не ложились друг на друга
        const k = this.full.nodes.length;
        const ang = k * 2.4, rad = 70 + (k % 5) * 18;
        b.disabled = true;
        b.classList.add("is-on");
        await relationOp({ op: "addNode", uuid: b.dataset.uuid, x: c.cx + Math.cos(ang) * rad, y: c.cy + Math.sin(ang) * rad });
      });
    });
  }
}

/** Смонтировать карту в контейнер листа или окна. Прошлую карту в этом контейнере снимает. */
export function mountRelationMap(host, opts) {
  for (const v of [...MOUNTED]) if (v.host === host || !v.alive) v.destroy();
  return new RelationMapView(host, opts);
}

/* ------------------------------------------------------------ Отдельное окно */

const { ApplicationV2 } = foundry.applications.api;

class RelationWindow extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "vedmak-relation-map",
    classes: ["vedmak", "vd-rmap-win"],
    window: { title: "Карта отношений", resizable: true },
    position: { width: 1100, height: 760 }
  };

  focusUuid = "";

  async _renderHTML() {
    const div = document.createElement("div");
    div.className = "vd-rmap";
    return div;
  }

  _replaceHTML(result, content) {
    content.replaceChildren(result);
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const host = this.element.querySelector(".vd-rmap");
    this.view = mountRelationMap(host, { focusUuid: this.focusUuid, key: "window", inWindow: true });
  }

  _onClose(options) {
    this.view?.destroy();
    super._onClose(options);
  }
}

export async function openRelationWindow(focusUuid = "") {
  let app = foundry.applications.instances.get("vedmak-relation-map");
  if (app) {
    app.focusUuid = focusUuid || app.focusUuid;
    if (!app.rendered) await app.render({ force: true });
    else {
      app.bringToFront();
      if (focusUuid && app.view) { app.view.focusUuid = focusUuid; app.view.refresh(); }
    }
    if (focusUuid) app.view?.centerOn(focusUuid);
    return app;
  }
  app = new RelationWindow();
  app.focusUuid = focusUuid;
  await app.render({ force: true });
  return app;
}
