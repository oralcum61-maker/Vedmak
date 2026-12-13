// Карта отношений: SVG-доска с узлами-жетонами, картинками и линиями связей (PLAN 4.307, 4.311).
// Одна и та же доска монтируется во вкладку «Связи» листа персонажа и в отдельное окно; карт в мире может быть
// несколько — доска показывает одну, выбранную в списке. Данные и права — relations.mjs; здесь только вид и жесты:
//  • перетащить актёра из каталога на карту или «+ Актёр» — новый узел; картинку — «+ Картинка» или перетащить файл
//    из обозревателя файлов, предмет из каталога, файл с компьютера;
//  • тянуть узел — переставить; тянуть за кружок «+» у узла (или с Shift) к другому узлу — новая связь;
//  • щелчок по линии — правка связи, по узлу — его меню, двойной щелчок — лист актёра или картинка целиком;
//  • выделение группы: левой кнопкой по пустому месту — рамка (с Shift или Ctrl — добавить к выделенному),
//    Ctrl+щелчок по узлу, «Выделить всё» или Ctrl+A; выделенное тянут вместе, Delete убирает, плашка группы копирует
//    на другую карту (PLAN 4.331);
//  • сдвиг карты — правой или средней кнопкой, пробел + левая, пальцем; колесо — масштаб.

import {
  REL_TYPES, REL_TYPE, REL_COLORS, REL_DASHES, MOUNTED, edgeStyle, readStore, visibleMaps, visibleMap, relationOp,
  isImageNode, imgTitle, safeImg
} from "./relations.mjs";
import { esc, compareRu } from "../util.mjs";

const NS = "http://www.w3.org/2000/svg";
const R = 30;
const MIN_K = 0.25;
const MAX_K = 2.5;

/**
 * Тень готовой картинкой (PLAN 4.351): `filter: drop-shadow` у каждого кружка и плашки Chromium размывал заново на
 * каждом кадре сдвига, масштаба и перетаскивания — половина растра доски. Здесь та же тень (Skia, то же σ, что у CSS)
 * рисуется холстом один раз на размер; на доске это `<image>` под фигурой. Фигура непрозрачна, поэтому тень
 * отдельно от неё выглядит как прежний drop-shadow.
 */
const SHADES = new Map();
function shade(w, h, rx, { dy, blur, alpha }) {
  const key = `${w}|${h}|${rx}|${dy}|${blur}|${alpha}`;
  let s = SHADES.get(key);
  if (s) return s;
  const S = 3, pad = Math.ceil(blur * 1.5 + Math.abs(dy) + 1);
  const W = w + pad * 2, H = h + pad * 2;
  const cv = document.createElement("canvas");
  cv.width = Math.ceil(W * S); cv.height = Math.ceil(H * S);
  const ctx = cv.getContext("2d");
  // Фигура уходит за край холста, на холсте остаётся только её тень
  const far = W * S + 100;
  ctx.shadowColor = `rgba(0, 0, 0, ${alpha})`;
  // Blink переводит радиус размытия в σ как r·0,2887 + 0,5 (BlurRadiusToStdDev) и для CSS, и для холста; холст увеличен
  // в S раз — подбираем радиус, при котором σ на доске та же, что была у drop-shadow
  ctx.shadowBlur = blur * S + (S - 1) * 0.5 / 0.288675;
  ctx.shadowOffsetX = far;
  ctx.shadowOffsetY = dy * S;
  ctx.fillStyle = "#000";
  ctx.beginPath();
  ctx.roundRect(pad * S - far, pad * S, w * S, h * S, Math.min(rx, w / 2, h / 2) * S);
  ctx.fill();
  s = { href: cv.toDataURL("image/png"), x: -w / 2 - pad, y: -h / 2 - pad, width: W, height: H };
  SHADES.set(key, s);
  return s;
}
/** Поставить тень: центр фигуры — (cx, cy) в координатах родителя. */
function shadeEl(parent, w, h, rx, look, cx = 0, cy = 0) {
  const s = shade(w, h, rx, look);
  return svgEl("image", { class: "rm-shade", href: s.href, x: s.x + cx, y: s.y + cy, width: s.width, height: s.height, preserveAspectRatio: "none" }, parent);
}
const NODE_SHADE = { dy: 3, blur: 4, alpha: 0.8 };
const LAB_SHADE = { dy: 2, blur: 3, alpha: 0.7 };
/** Сохранённый вид (центр и масштаб) по ключу доски и карты: переживает перерисовку листа. */
const VIEWS = new Map();
/** Какая карта открыта на доске (по ключу доски): переживает перерисовку листа и повторное открытие окна. */
const CURRENT = new Map();
let uidSeq = 0;

const svgEl = (tag, attrs = {}, parent = null) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, String(v));
  if (parent) parent.append(el);
  return el;
};

const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plural = (n, one, few, many) => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
};
const isTyping = el => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
  || !!el?.isContentEditable;
const FilePickerCls = () => foundry.applications.apps.FilePicker.implementation;

export class RelationMapView {
  /**
   * @param {HTMLElement} host — пустой контейнер `.vd-rmap`
   * @param {object} opts
   * @param {string} [opts.focusUuid] — актёр листа: выделен, есть кнопки «Поставить на карту» и «Только его связи»
   * @param {string} [opts.key] — ключ сохранённого вида и выбранной карты
   * @param {string} [opts.mapId] — какую карту показать (иначе — прошлую выбранную на этой доске)
   * @param {boolean} [opts.inWindow] — карта в отдельном окне (без кнопки «Во весь экран»)
   */
  constructor(host, { focusUuid = "", key = "", mapId = "", inWindow = false } = {}) {
    this.host = host;
    this.focusUuid = focusUuid;
    this.key = key || (focusUuid ? `sheet:${focusUuid}` : "window");
    this.inWindow = inWindow;
    this.uid = `rm${++uidSeq}`;
    this.mapId = mapId || CURRENT.get(this.key) || "";
    this.localPos = new Map();
    /** Изгиб, который тянут прямо сейчас или ещё не подтвердил ведущий. */
    this.localBend = new Map();
    /** Выделенные узлы: один — его меню и соседи, несколько — плашка группы. */
    this.sel = new Set();
    this.focusOnly = false;
    this.view = null;
    this.autoView = false;
    this.drag = null;
    this.linkFrom = null;
    this.raf = 0;
    /** Пул SVG-элементов связей (`edgeId -> { g, hit, line, arrow, lab, shade, t, e, index, total }`) для обновления без перестройки DOM. */
    this.edgeRefs = new Map();
    /** Индекс смежности (`nodeId -> Set<edgeId>`, включая параллельные связи той же пары узлов). */
    this.nodeEdges = new Map();
    this.farEdges = new Set();
    this.build();
    MOUNTED.add(this);
    this.refresh();
  }

  get alive() { return this.host.isConnected; }

  destroy() {
    if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
    this.ro?.disconnect();
    MOUNTED.delete(this);
  }

  /** Правка текущей карты от лица пользователя. */
  op(data) { return relationOp({ map: this.mapId, ...data }); }

  get viewKey() { return `${this.key}|${this.mapId}`; }

  /* ------------------------------------------------------------- Разметка */

  build() {
    const host = this.host;
    host.classList.add("vd-rmap");
    // Фокус на доске — чтобы ловить Ctrl+A, Delete и Esc, не мешая полям листа
    host.tabIndex = -1;
    host.innerHTML = `
      <div class="rm-bar">
        <div class="rm-grp rm-grp-map">
          <select class="rm-map-sel" aria-label="Карта" data-tooltip="Какую карту показать"></select>
          <button type="button" class="rm-btn rm-ico" data-rm="maps" hidden aria-label="Карты"
            data-tooltip="Карты: новая, название, скрыть от игроков, удалить"><i class="fa-solid fa-layer-group" aria-hidden="true"></i></button>
        </div>
        <div class="rm-grp rm-btnset" data-grp="add">
          <button type="button" class="rm-btn" data-rm="add" data-tooltip="Поставить актёра — или перетащить его из каталога">+ Актёр</button>
          <button type="button" class="rm-btn" data-rm="image" data-tooltip="Любая картинка с подписью: файл, ссылка или перетащить">+ Картинка</button>
        </div>
        <div class="rm-grp" data-grp="focus">
          <button type="button" class="rm-btn" data-rm="place" hidden>Поставить на карту</button>
          <button type="button" class="rm-btn rm-toggle" data-rm="focus" hidden aria-pressed="false"
            data-tooltip="Только его связи: герой листа, его связи и те, с кем он связан">Его связи</button>
        </div>
        <span class="rm-sp"></span>
        <span class="rm-lock-note" hidden>Ведущий закрыл карту для правки</span>
        <div class="rm-grp rm-btnset" data-grp="view">
          <button type="button" class="rm-btn rm-ico" data-rm="lock" hidden aria-pressed="false" aria-label="Правка игрокам"
            data-tooltip="Закрыть правку игрокам: они только смотрят"><i class="fa-solid fa-lock-open" aria-hidden="true"></i></button>
          <button type="button" class="rm-btn rm-ico" data-rm="all" aria-label="Выделить всё"
            data-tooltip="Выделить всё (Ctrl+A)"><i class="fa-solid fa-object-group" aria-hidden="true"></i></button>
          <button type="button" class="rm-btn rm-ico" data-rm="zout" aria-label="Мельче" data-tooltip="Мельче (колесо мыши)">−</button>
          <button type="button" class="rm-btn rm-ico" data-rm="fit" aria-label="Вписать" data-tooltip="Вписать: показать всю карту"><i class="fa-solid fa-expand" aria-hidden="true"></i></button>
          <button type="button" class="rm-btn rm-ico" data-rm="zin" aria-label="Крупнее" data-tooltip="Крупнее (колесо мыши)">+</button>
          ${this.inWindow ? "" : `<button type="button" class="rm-btn rm-ico" data-rm="window" aria-label="Во весь экран"
            data-tooltip="Открыть карту отдельным окном"><i class="fa-solid fa-up-right-and-down-left-from-center" aria-hidden="true"></i></button>`}
        </div>
      </div>
      <div class="rm-stage">
        <svg class="rm-svg" xmlns="${NS}"></svg>
        <div class="rm-empty" hidden></div>
        <div class="rm-pop" hidden></div>
      </div>
      <div class="rm-foot"><div class="rm-legend"></div>
        <span class="rm-help">Левой по пустому — рамка выделения · правой или средней — сдвиг · колесо — масштаб</span></div>`;
    this.stage = host.querySelector(".rm-stage");
    this.svg = host.querySelector(".rm-svg");
    this.pop = host.querySelector(".rm-pop");
    this.emptyEl = host.querySelector(".rm-empty");
    this.legend = host.querySelector(".rm-legend");
    this.mapSel = host.querySelector(".rm-map-sel");

    const defs = svgEl("defs", {}, this.svg);
    const clip = svgEl("clipPath", { id: `${this.uid}-clip`, clipPathUnits: "objectBoundingBox" }, defs);
    svgEl("circle", { cx: 0.5, cy: 0.5, r: 0.5 }, clip);
    const sq = svgEl("clipPath", { id: `${this.uid}-sq`, clipPathUnits: "objectBoundingBox" }, defs);
    svgEl("rect", { x: 0, y: 0, width: 1, height: 1, rx: 0.12, ry: 0.12 }, sq);
    this.world = svgEl("g", { class: "rm-world" }, this.svg);
    this.gEdges = svgEl("g", { class: "rm-edges" }, this.world);
    this.gNodes = svgEl("g", { class: "rm-nodes" }, this.world);
    this.gLabels = svgEl("g", { class: "rm-labels" }, this.world);
    this.temp = svgEl("path", { class: "rm-temp", d: "" }, this.world);
    this.boxEl = svgEl("rect", { class: "rm-box", width: 0, height: 0, visibility: "hidden" }, this.world);

    // Поля окон правки — не поля листа: их change/input/Enter не должны доходить до формы актёра
    this.mapSel.addEventListener("change", () => this.switchMap(this.mapSel.value));
    for (const type of ["change", "input", "submit"]) host.addEventListener(type, e => e.stopPropagation());
    host.addEventListener("keydown", e => this.onKey(e));

    host.querySelector(".rm-bar").addEventListener("click", e => {
      const btn = e.target.closest("button[data-rm]");
      if (btn) this.onBar(btn.dataset.rm, btn);
    });

    this.svg.addEventListener("pointerdown", e => this.onDown(e));
    this.svg.addEventListener("pointermove", e => this.onMove(e));
    this.svg.addEventListener("pointerup", e => this.onUp(e));
    this.svg.addEventListener("pointercancel", e => this.onUp(e, true));
    this.svg.addEventListener("wheel", e => this.onWheel(e), { passive: false });
    // Правая кнопка двигает карту — своё меню браузера не нужно; средняя не включает автопрокрутку
    this.svg.addEventListener("contextmenu", e => e.preventDefault());
    this.svg.addEventListener("mousedown", e => { if (e.button === 1) e.preventDefault(); });
    // Пробел зажат — левая кнопка двигает карту (как в графических редакторах)
    host.addEventListener("keyup", e => { if (e.code === "Space") this.setSpace(false); });
    host.addEventListener("focusout", () => this.setSpace(false));
    this.stage.addEventListener("pointerdown", e => {
      if (!this.pop.hidden && !this.pop.contains(e.target)) this.closePop();
    }, true);

    // Актёр из каталога, картинка из обозревателя файлов, предмет, файл с компьютера — на карту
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
  /** Подпись и картинку узла-картинки правят ведущий и тот, кто её поставил. */
  canEditImage(n) { return isImageNode(n) && (this.gm || (!this.readOnly && n.by === game.user.id)); }
  actorOf(n) {
    if (isImageNode(n)) return null;
    const doc = fromUuidSync(n.uuid, { strict: false });
    return doc?.documentName === "Actor" ? doc : null;
  }
  nodeName(n) { return n.label || n.name || (isImageNode(n) ? "" : "—"); }
  pos(n) { return this.localPos.get(n.id) ?? { x: n.x, y: n.y }; }

  /** Какую карту показать: заданную, прошлую на этой доске, ту, где стоит актёр листа, или первую. */
  pickMap(maps) {
    if (maps.some(m => m.id === this.mapId)) return this.mapId;
    const kept = CURRENT.get(this.key);
    if (kept && maps.some(m => m.id === kept)) return kept;
    if (this.focusUuid) {
      const withFocus = maps.find(m => visibleMap(m).nodes.some(n => n.uuid === this.focusUuid));
      if (withFocus) return withFocus.id;
    }
    return maps[0]?.id ?? "";
  }

  /** Перейти на другую карту: своё выделение, свой вид. */
  switchMap(id) {
    if (!id || id === this.mapId) return;
    this.mapId = id;
    CURRENT.set(this.key, id);
    this.sel.clear();
    this.localPos.clear();
    this.localBend.clear();
    this.focusOnly = false;
    this.closePop();
    this.cancelLink();
    const kept = VIEWS.get(this.viewKey);
    this.view = kept ? { cx: kept.cx, cy: kept.cy, k: kept.k } : null;
    this.autoView = kept?.auto ?? false;
    this.refresh();
  }

  /** Перечитать карты из настройки и перерисовать (зовётся и по изменению настройки). */
  refresh() {
    if (!this.alive) { this.destroy(); return; }
    const maps = visibleMaps(readStore());
    this.maps = maps;
    const id = this.pickMap(maps);
    if (id !== this.mapId) {
      const first = !this.mapId;
      this.mapId = id;
      if (!first) { this.sel.clear(); this.closePop(); }
      const kept = VIEWS.get(this.viewKey);
      this.view = kept ? { cx: kept.cx, cy: kept.cy, k: kept.k } : null;
      this.autoView = kept?.auto ?? false;
    }
    if (id) CURRENT.set(this.key, id);
    this.full = maps.find(m => m.id === id) ?? { id: "", name: "", locked: true, hidden: false, nodes: [], edges: [] };
    this.map = visibleMap(this.full);
    // Сервер подтвердил перестановку — локальная позиция больше не нужна
    for (const [nid, p] of [...this.localPos]) {
      const n = this.full.nodes.find(x => x.id === nid);
      if (!n || (n.x === p.x && n.y === p.y)) this.localPos.delete(nid);
    }
    for (const [eid, v] of [...this.localBend]) {
      const e = this.full.edges.find(x => x.id === eid);
      if (!e || e.bend === v) this.localBend.delete(eid);
    }
    for (const nid of [...this.sel]) if (!this.map.nodes.some(n => n.id === nid)) this.sel.delete(nid);
    this.render();
    if (this.popRefresh) this.popRefresh();
  }

  renderMapBar() {
    const opts = this.maps.map(m => `<option value="${esc(m.id)}"${m.id === this.mapId ? " selected" : ""}>${esc(m.name)}${m.hidden ? " · скрыта" : ""}</option>`);
    const html = opts.join("");
    if (this.mapSel.dataset.sig !== html) {
      this.mapSel.innerHTML = html;
      this.mapSel.dataset.sig = html;
    }
    this.mapSel.value = this.mapId;
    // Игроку с одной картой выбирать нечего
    this.mapSel.hidden = !this.gm && this.maps.length < 2;
    this.host.querySelector('[data-rm="maps"]').hidden = !this.gm;
    this.host.querySelector(".rm-grp-map").hidden = this.mapSel.hidden && !this.gm;
  }

  render() {
    const map = this.map;
    this.renderMapBar();
    const focusNode = this.focusUuid ? map.nodes.find(n => n.uuid === this.focusUuid) : null;
    this.focusNode = focusNode ?? null;
    const bar = this.host.querySelector(".rm-bar");
    const noMap = !this.full.id;
    bar.querySelector('[data-rm="add"]').hidden = this.readOnly || noMap;
    bar.querySelector('[data-rm="image"]').hidden = this.readOnly || noMap;
    bar.querySelector('[data-rm="place"]').hidden = !this.focusUuid || !!focusNode || this.readOnly || noMap
      || this.map.nodes.some(n => n.uuid === this.focusUuid);
    const focusBtn = bar.querySelector('[data-rm="focus"]');
    focusBtn.hidden = !focusNode;
    if (!focusNode) this.focusOnly = false;
    focusBtn.setAttribute("aria-pressed", String(this.focusOnly));
    bar.querySelector('[data-rm="all"]').hidden = map.nodes.length < 2;
    const lockBtn = bar.querySelector('[data-rm="lock"]');
    lockBtn.hidden = !this.gm || noMap;
    lockBtn.setAttribute("aria-pressed", String(!!this.full.locked));
    lockBtn.dataset.tooltip = this.full.locked ? "Правка игрокам закрыта — открыть" : "Закрыть правку игрокам: они только смотрят";
    lockBtn.querySelector("i").className = `fa-solid ${this.full.locked ? "fa-lock" : "fa-lock-open"}`;
    bar.querySelector(".rm-lock-note").hidden = !this.readOnly || noMap;
    // Пустые группы прячутся целиком, чтобы не оставлять дыр в полосе
    for (const grp of bar.querySelectorAll(".rm-grp[data-grp]")) grp.hidden = ![...grp.children].some(b => !b.hidden);

    // Что показывать: вся карта или только связи актёра листа
    let nodes = map.nodes, edges = map.edges;
    if (this.focusOnly && focusNode) {
      edges = edges.filter(e => e.a === focusNode.id || e.b === focusNode.id);
      const ids = new Set([focusNode.id, ...edges.flatMap(e => [e.a, e.b])]);
      nodes = nodes.filter(n => ids.has(n.id));
    }
    this.shown = { nodes, edges, byId: new Map(nodes.map(n => [n.id, n])) };
    for (const nid of [...this.sel]) if (!this.shown.byId.has(nid)) this.sel.delete(nid);

    this.emptyEl.hidden = nodes.length > 0;
    if (!nodes.length) {
      this.emptyEl.textContent = noMap ? "Карт пока нет."
        : this.readOnly ? "На карте пока никого нет."
          : "Карта пуста. Перетащите сюда актёра из каталога или картинку — или нажмите «+ Актёр», «+ Картинка».";
    }
    this.renderNodes();
    this.renderEdges();
    this.renderLegend();
    if (!this.view) this.fit(true);
    else this.applyView();
  }

  /** Подсветка: один выделенный — он и соседи (остальное приглушено), группа — связи внутри неё. */
  activeSet() {
    if (!this.sel.size) return null;
    const ids = new Set(this.sel);
    const edges = new Set();
    if (this.sel.size === 1) {
      const [one] = this.sel;
      for (const e of this.shown.edges) {
        if (e.a === one || e.b === one) { ids.add(e.a); ids.add(e.b); edges.add(e.id); }
      }
      return { ids, edges, dim: true };
    }
    for (const e of this.shown.edges) if (this.sel.has(e.a) && this.sel.has(e.b)) edges.add(e.id);
    return { ids, edges, dim: false };
  }

  renderNodes() {
    this.gNodes.replaceChildren();
    const act = this.activeSet();
    for (const n of this.shown.nodes) {
      const p = this.pos(n);
      const pic = isImageNode(n);
      const cls = ["rm-node"];
      if (pic) cls.push("is-pic");
      if (n.hidden) cls.push("is-hidden");
      if (this.focusNode?.id === n.id) cls.push("is-focus");
      if (this.sel.has(n.id)) cls.push("is-sel");
      if (act?.dim && !act.ids.has(n.id)) cls.push("is-dim");
      const g = svgEl("g", { class: cls.join(" "), "data-id": n.id, transform: `translate(${p.x} ${p.y})` }, this.gNodes);
      if (pic) {
        // Картинка — квадрат со скруглением, чтобы не резать её кругом
        // Тень — по внешнему краю обводки (1,5 px): так её считал drop-shadow
        shadeEl(g, (R + 4.75) * 2, (R + 4.75) * 2, 9.75, NODE_SHADE);
        svgEl("rect", { class: "rm-rim", x: -R - 4, y: -R - 4, width: (R + 4) * 2, height: (R + 4) * 2, rx: 9 }, g);
        svgEl("image", {
          href: n.img, x: -R, y: -R, width: R * 2, height: R * 2,
          "clip-path": `url(#${this.uid}-sq)`, preserveAspectRatio: "xMidYMid slice"
        }, g);
        svgEl("rect", { class: "rm-ring", x: -R, y: -R, width: R * 2, height: R * 2, rx: 7 }, g);
      } else {
        shadeEl(g, (R + 4.75) * 2, (R + 4.75) * 2, R + 4.75, NODE_SHADE);
        svgEl("circle", { class: "rm-rim", r: R + 4 }, g);
        svgEl("image", {
          href: n.img || "icons/svg/mystery-man.svg", x: -R, y: -R, width: R * 2, height: R * 2,
          "clip-path": `url(#${this.uid}-clip)`, preserveAspectRatio: "xMidYMid slice"
        }, g);
        svgEl("circle", { class: "rm-ring", r: R }, g);
      }
      const name = this.nodeName(n);
      if (name) {
        const t = svgEl("text", { class: "rm-name", y: R + 18 }, g);
        t.textContent = short(name, 24);
        if (name.length > 24) g.dataset.tooltip = esc(name);
      }
      if (n.hidden) svgEl("text", { class: "rm-sub", y: R + (name ? 31 : 16) }, g).textContent = "скрыт от игроков";
      if (!this.readOnly) {
        const h = svgEl("g", { class: "rm-handle", transform: `translate(${R * 0.74} ${-R * 0.74})`, "data-tooltip": "Тяните к другому узлу — новая связь" }, g);
        svgEl("circle", { r: 9 }, h);
        svgEl("path", { d: "M-4 0H4M0 -4V4" }, h);
      }
    }
  }

  /** Расчёт геометрии одной связи по её индексу в паре узлов. */
  _calcEdgeGeo(e, index, total) {
    const lo = e.a < e.b ? e.a : e.b, hi = e.a < e.b ? e.b : e.a;
    const P = this.pos(this.shown.byId.get(lo)), Q = this.pos(this.shown.byId.get(hi));
    const dx = Q.x - P.x, dy = Q.y - P.y, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const bend = this.localBend.has(e.id) ? this.localBend.get(e.id) : e.bend;
    const bent = Number.isFinite(bend);
    const off = bent ? bend : (index - (total - 1) / 2) * 46;
    const C = { x: (P.x + Q.x) / 2 + nx * off * 2, y: (P.y + Q.y) / 2 + ny * off * 2 };
    const A = this.pos(this.shown.byId.get(e.a)), B = this.pos(this.shown.byId.get(e.b));
    const trim = (from, to, d) => {
      const vx = to.x - from.x, vy = to.y - from.y, l = Math.hypot(vx, vy) || 1;
      return { x: from.x + vx / l * d, y: from.y + vy / l * d };
    };
    const ctrl = off ? C : { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
    const a1 = trim(A, ctrl, R + 6), b1 = trim(B, ctrl, R + 6);
    const mid = { x: 0.25 * a1.x + 0.5 * ctrl.x + 0.25 * b1.x, y: 0.25 * a1.y + 0.5 * ctrl.y + 0.25 * b1.y };
    return { e, a1, b1, ctrl, mid, bent, far: len < (R + 8) * 2, index, total, chord: { x: (P.x + Q.x) / 2, y: (P.y + Q.y) / 2, nx, ny } };
  }

  _arrowPath(tip, from) {
    const vx = tip.x - from.x, vy = tip.y - from.y, l = Math.hypot(vx, vy) || 1;
    const ux = vx / l, uy = vy / l, s = 11;
    const bx = tip.x - ux * s, by = tip.y - uy * s;
    return `M${tip.x} ${tip.y}L${bx - uy * s * 0.5} ${by + ux * s * 0.5}L${bx + uy * s * 0.5} ${by - ux * s * 0.5}Z`;
  }

  _pointOnEdge(g, t) {
    const mt = 1 - t;
    return {
      x: mt * mt * g.a1.x + 2 * mt * t * g.ctrl.x + t * t * g.b1.x,
      y: mt * mt * g.a1.y + 2 * mt * t * g.ctrl.y + t * t * g.b1.y
    };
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
      list.forEach((e, i) => out.push(this._calcEdgeGeo(e, i, list.length)));
    }
    return out;
  }

  renderEdges() {
    this.gEdges.replaceChildren();
    this.gLabels.replaceChildren();
    this.labelPos = new Map();
    this.edgeRefs = new Map();
    this.nodeEdges = new Map();
    this.farEdges = new Set();
    const act = this.activeSet();
    const addAdj = (nid, eid) => {
      let set = this.nodeEdges.get(nid);
      if (!set) { set = new Set(); this.nodeEdges.set(nid, set); }
      set.add(eid);
    };
    // Препятствия для подписей: жетоны с именами, затем уже поставленные подписи
    const boxes = this.shown.nodes.map(n => {
      const p = this.pos(n), nw = Math.min(24, this.nodeName(n).length) * 8 + 8;
      return { x0: p.x - Math.max(R + 6, nw / 2), x1: p.x + Math.max(R + 6, nw / 2), y0: p.y - R - 6, y1: p.y + R + 24 };
    });
    const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    for (const geo of this.edgeGeometry()) {
      const { e, a1, b1, ctrl, far } = geo;
      addAdj(e.a, e.id);
      addAdj(e.b, e.id);
      if (far) { this.farEdges.add(e.id); continue; }
      const t = edgeStyle(e);
      const cls = ["rm-edge"];
      if (e.hidden) cls.push("is-hidden");
      if (act?.dim && !act.edges.has(e.id)) cls.push("is-dim");
      if (act && act.edges.has(e.id)) cls.push("is-hot");
      const g = svgEl("g", { class: cls.join(" "), "data-edge": e.id, style: `--rm-c:${t.color}` }, this.gEdges);
      const d = `M${a1.x} ${a1.y} Q${ctrl.x} ${ctrl.y} ${b1.x} ${b1.y}`;
      const hit = svgEl("path", { class: "rm-hit", d }, g);
      const line = svgEl("path", { class: "rm-line", d, "stroke-dasharray": t.dash ?? null, "stroke-width": t.width }, g);
      let arrow = null;
      if (e.dir === "ab") arrow = svgEl("path", { class: "rm-arrow", d: this._arrowPath(b1, ctrl) }, g);
      else if (e.dir === "ba") arrow = svgEl("path", { class: "rm-arrow", d: this._arrowPath(a1, ctrl) }, g);

      // Подпись: вид связи плашкой, заметка — строкой под ней
      const text = e.hidden ? `${t.label} · скрыто` : t.label;
      const w = Math.round(text.length * 7.1 + 16);
      const note = e.note ? short(e.note, 34) : "";
      const lw = Math.max(w, note.length * 6.2), lh = note ? 36 : 22;
      let mid = geo.mid, best = Infinity, bestT = 0.5;
      // Изогнутую руками линию подпись держит на вершине дуги — за неё и тянут
      for (const tt of geo.bent ? [0.5] : [0.5, 0.4, 0.6, 0.32, 0.68, 0.25, 0.75]) {
        const p = this._pointOnEdge(geo, tt);
        const b = { x0: p.x - lw / 2, x1: p.x + lw / 2, y0: p.y - 11, y1: p.y - 11 + lh };
        const cost = boxes.reduce((sum, o) => sum + overlap(b, o), 0) + Math.abs(tt - 0.5) * 40;
        if (cost < best) { best = cost; mid = p; bestT = tt; }
        if (cost <= 0) break;
      }
      boxes.push({ x0: mid.x - lw / 2, x1: mid.x + lw / 2, y0: mid.y - 11, y1: mid.y - 11 + lh });
      this.labelPos.set(e.id, mid);
      const lab = svgEl("g", { class: cls.join(" ").replace("rm-edge", "rm-lab") + (this.readOnly ? "" : " is-bendable"), "data-edge": e.id, style: `--rm-c:${t.color}`, transform: `translate(${mid.x} ${mid.y})` }, this.gLabels);
      const shade = shadeEl(lab, w + 1, 21, 3.5, LAB_SHADE, 0, 0);
      svgEl("rect", { x: -w / 2, y: -10, width: w, height: 20, rx: 3 }, lab);
      svgEl("text", { class: "rm-lab-t", y: 4 }, lab).textContent = text.toUpperCase();
      if (e.note) {
        svgEl("text", { class: "rm-note", y: 23 }, lab).textContent = note;
        if (note !== e.note) lab.dataset.tooltip = esc(e.note);
      }
      this.edgeRefs.set(e.id, { g, hit, line, arrow, lab, shade, t: bestT, e, index: geo.index, total: geo.total });
    }
  }

  /** Быстрое обновление затронутых связей на месте во время перетаскивания (без перестройки SVG и поиска коллизий). */
  updateEdgesInPlace(edgeIds) {
    if (!edgeIds) return;
    for (const id of edgeIds) {
      const ref = this.edgeRefs.get(id);
      if (!ref) {
        if (this.farEdges?.has(id)) {
          const e = this.shown?.edges.find(x => x.id === id);
          if (e && this.shown.byId.has(e.a) && this.shown.byId.has(e.b)) {
            const A = this.pos(this.shown.byId.get(e.a)), B = this.pos(this.shown.byId.get(e.b));
            if (Math.hypot(B.x - A.x, B.y - A.y) >= (R + 8) * 2) {
              this.renderEdges();
              return;
            }
          }
        }
        continue;
      }
      const { e, index, total } = ref;
      if (!this.shown?.byId.has(e.a) || !this.shown.byId.has(e.b)) continue;
      const geo = this._calcEdgeGeo(e, index, total);
      if (geo.far) {
        ref.g.style.display = "none";
        ref.lab.style.display = "none";
        continue;
      }
      if (ref.g.style.display) ref.g.style.display = "";
      if (ref.lab.style.display) ref.lab.style.display = "";
      const { a1, b1, ctrl } = geo;
      const d = `M${a1.x} ${a1.y} Q${ctrl.x} ${ctrl.y} ${b1.x} ${b1.y}`;
      ref.hit.setAttribute("d", d);
      ref.line.setAttribute("d", d);
      if (ref.arrow) {
        ref.arrow.setAttribute("d", e.dir === "ab" ? this._arrowPath(b1, ctrl) : this._arrowPath(a1, ctrl));
      }
      const mid = this._pointOnEdge(geo, geo.bent ? 0.5 : (ref.t ?? 0.5));
      ref.lab.setAttribute("transform", `translate(${mid.x} ${mid.y})`);
      this.labelPos?.set(id, mid);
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
    // Масштаб нужен только рамке выделения: на всей доске наследуемая переменная пересчитывала стили всех узлов и
    // связей на каждом шаге колеса (PLAN 4.351)
    this.boxEl?.style.setProperty("--rm-k", String(k));
  }

  setView(v, auto = false) {
    this.autoView = auto;
    this.view = { cx: v.cx, cy: v.cy, k: Math.max(MIN_K, Math.min(MAX_K, v.k)) };
    VIEWS.set(this.viewKey, { ...this.view, auto });
    this.applyView();
  }

  /** Вписать в окно узлы (по умолчанию все видимые); при первом показе — с центром на актёре листа, если он есть. */
  fit(initial = false, only = null) {
    const { W, H } = this.stageBox();
    if (!W || !H) return;
    const nodes = only ?? this.shown?.nodes ?? [];
    const auto = only ? false : initial ? "initial" : true;
    if (!nodes.length) { this.setView({ cx: 0, cy: 0, k: 1 }, auto); return; }
    if (initial && !only && this.focusNode && nodes.length > 1) {
      const p = this.pos(this.focusNode);
      this.setView({ cx: p.x, cy: p.y, k: 1 }, auto);
      return;
    }
    const bb = this.bbox(nodes);
    const pad = R * 3;
    const k = Math.min(W / (bb.x1 - bb.x0 + pad * 2), H / (bb.y1 - bb.y0 + pad * 2 + 30), 1.2);
    this.setView({ cx: (bb.x0 + bb.x1) / 2, cy: (bb.y0 + bb.y1) / 2, k }, auto);
  }

  bbox(nodes) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of nodes) {
      const p = this.pos(n);
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    return { x0, y0, x1, y1 };
  }

  centerOn(uuid) {
    const n = this.map?.nodes.find(x => x.uuid === uuid);
    if (!n) return;
    const p = this.pos(n);
    this.setView({ cx: p.x, cy: p.y, k: this.view?.k ?? 1 });
  }

  toWorld(a, b, invCtm = null) {
    let clientX, clientY, inv;
    if (typeof a === "object" && a !== null) {
      clientX = a.clientX; clientY = a.clientY; inv = b ?? null;
    } else {
      clientX = a; clientY = b; inv = invCtm;
    }
    if (!inv) {
      const m = this.svg.getScreenCTM();
      if (!m) return { x: 0, y: 0 };
      inv = m.inverse();
    }
    const pt = new globalThis.DOMPoint(clientX, clientY).matrixTransform(inv);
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

  /* ------------------------------------------------------------ Выделение */

  /** Поставить выделение и показать его плашку: один узел — меню узла, несколько — плашка группы. */
  setSelection(ids, { pop = true } = {}) {
    this.sel = new Set([...ids].filter(id => this.shown.byId.has(id)));
    this.renderNodes();
    this.renderEdges();
    if (!pop) return;
    if (this.sel.size > 1) this.openGroupMenu();
    else if (this.sel.size === 1) this.openNodeMenu([...this.sel][0]);
    else this.closePop();
  }

  selectAll() {
    if (!this.shown.nodes.length) return;
    this.setSelection(this.shown.nodes.map(n => n.id));
  }

  /** Убрать выделенное (то, что можно), с подтверждением. */
  async removeSelection() {
    const list = [...this.sel].map(id => this.shown.byId.get(id)).filter(Boolean);
    const can = list.filter(n => this.canRemoveNode(n));
    if (!can.length) {
      if (list.length) ui.notifications.info("Из выделенного вам нечего убрать: только своё и без чужих связей.");
      return;
    }
    const ids = new Set(can.map(n => n.id));
    const edges = this.full.edges.filter(e => ids.has(e.a) || ids.has(e.b)).length;
    const what = can.length === 1 ? `«${esc(this.nodeName(can[0]) || "Картинка")}»` : `${can.length} ${plural(can.length, "узел", "узла", "узлов")}`;
    const ok = (can.length === 1 && !edges) || await foundry.applications.api.DialogV2.confirm({
      window: { title: "Убрать с карты" },
      classes: ["vedmak", "vedmak-dialog"],
      content: `<p>Убрать с карты ${what}${edges ? ` вместе со связями (${edges})` : ""}?${can.length < list.length ? ` Остальное выделенное (${list.length - can.length}) убрать может только ведущий или тот, кто поставил.` : ""}</p>`
    });
    if (!ok) return;
    this.closePop();
    const res = can.length === 1 ? await this.op({ op: "removeNode", id: can[0].id }) : await this.op({ op: "removeNodes", ids: [...ids] });
    if (res) { this.sel.clear(); this.render(); }
  }

  /** Пробел зажат: левая кнопка двигает карту, курсор — ладонь. */
  setSpace(on) {
    if (this.spaceDown === on) return;
    this.spaceDown = on;
    this.svg.classList.toggle("is-space", on);
  }

  onKey(e) {
    const typing = isTyping(e.target);
    if (e.key === "Escape" && (!this.pop.hidden || this.linkFrom || this.sel.size)) {
      e.preventDefault(); e.stopPropagation();
      this.closePop(); this.cancelLink();
      if (this.sel.size && !typing) { this.sel.clear(); this.renderNodes(); this.renderEdges(); }
      return;
    }
    if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
      e.preventDefault(); e.stopPropagation();
      e.target.dispatchEvent(new Event("rm-commit", { bubbles: true }));
      return;
    }
    if (typing) return;
    if (e.code === "Space" && (e.target === this.host || this.svg.contains(e.target))) {
      e.preventDefault();
      this.setSpace(true);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.code === "KeyA" || e.key?.toLowerCase() === "a")) {
      e.preventDefault(); e.stopPropagation();
      this.selectAll();
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && this.sel.size && !this.readOnly) {
      e.preventDefault(); e.stopPropagation();
      this.removeSelection();
    }
  }

  /** Захватить указатель, чтобы протяжка не терялась за краем доски; Firefox бросает на неактивном id — тогда без захвата. */
  capture(e) {
    try { this.svg.setPointerCapture(e.pointerId); } catch { /* указатель не активен (синтетика, перо) — жест и так дойдёт */ }
  }

  /* --------------------------------------------------------------- Жесты */

  onDown(e) {
    // Сдвиг карты — правой или средней кнопкой, пробел + левая или пальцем; левая по пустому месту — рамка выделения
    const pan = e.button === 1 || e.button === 2 || (e.button === 0 && (this.spaceDown || e.pointerType === "touch"));
    if (e.button !== 0 && !pan) return;
    if (pan) {
      e.preventDefault();
      if (!this.view) { this.drag = null; return; }
      this.capture(e);
      this.drag = { mode: "pan", start: { x: e.clientX, y: e.clientY }, view: { ...this.view }, moved: false, s: this.stageBox().s || 1 };
      return;
    }
    // Фокус — на доску (горячие клавиши), если пользователь не печатает в плашке
    if (!this.host.contains(document.activeElement) || document.activeElement === document.body || !isTyping(document.activeElement)) {
      this.host.focus({ preventScroll: true });
    }
    const nodeEl = e.target.closest?.(".rm-node");
    const edgeEl = e.target.closest?.("[data-edge]");
    const handle = e.target.closest?.(".rm-handle");
    const multi = e.ctrlKey || e.metaKey;
    this.capture(e);
    const start = { x: e.clientX, y: e.clientY };
    const invCtm = this.svg.getScreenCTM()?.inverse() ?? null;
    if (this.linkFrom && nodeEl) {
      // «Связать с…» из меню узла: следующий щелчок по узлу
      this.drag = { mode: "linkpick", id: nodeEl.dataset.id, start };
      return;
    }
    if (nodeEl && multi) {
      // Ctrl+щелчок — добавить к выделению или убрать из него
      this.drag = { mode: "toggle", id: nodeEl.dataset.id, start };
      return;
    }
    if (nodeEl && !this.readOnly && (handle || e.shiftKey)) {
      this.drag = { mode: "link", from: nodeEl.dataset.id, start, invCtm };
      return;
    }
    if (nodeEl) {
      const n = this.shown.byId.get(nodeEl.dataset.id);
      const w = this.toWorld(e, invCtm);
      // Узел из выделенной группы тянет за собой всю группу
      if (this.sel.size > 1 && this.sel.has(n.id) && !this.readOnly) {
        const ids = [...this.sel];
        const from = new Map(ids.map(id => [id, { ...this.pos(this.shown.byId.get(id)) }]));
        const els = new Map(ids.map(id => [id, this.gNodes.querySelector(`[data-id="${id}"]`)]));
        const edges = new Set();
        for (const id of ids) {
          const adj = this.nodeEdges.get(id);
          if (adj) for (const eid of adj) edges.add(eid);
        }
        this.drag = { mode: "group", id: n.id, start, w0: w, from, els, edges, invCtm, moved: false };
        return;
      }
      const p = this.pos(n);
      this.drag = { mode: "node", id: n.id, start, grab: { x: w.x - p.x, y: w.y - p.y }, moved: false, el: nodeEl, invCtm };
      return;
    }
    if (edgeEl) {
      const onLabel = !!e.target.closest?.(".rm-lab");
      const bend = onLabel && !this.readOnly;
      let chord = null;
      if (bend) {
        const edge = this.shown.edges.find(x => x.id === edgeEl.dataset.edge);
        if (edge && this.shown.byId.has(edge.a) && this.shown.byId.has(edge.b)) {
          const lo = edge.a < edge.b ? edge.a : edge.b, hi = edge.a < edge.b ? edge.b : edge.a;
          const P = this.pos(this.shown.byId.get(lo)), Q = this.pos(this.shown.byId.get(hi));
          const dx = Q.x - P.x, dy = Q.y - P.y, len = Math.hypot(dx, dy) || 1;
          chord = { x: (P.x + Q.x) / 2, y: (P.y + Q.y) / 2, nx: -dy / len, ny: dx / len };
        }
      }
      this.drag = { mode: "edge", id: edgeEl.dataset.edge, start, bend, chord, invCtm, moved: false };
      return;
    }
    // Пустое место: рамка выделения; с Shift или Ctrl — добавить к выделенному; щелчок без протяжки — снять выделение
    this.drag = { mode: "box", start, w0: this.toWorld(e, invCtm), invCtm, add: multi || e.shiftKey, moved: false };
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
    if (d.mode === "box") {
      if (dist < 4 && !d.moved) return;
      d.moved = true;
      const w = this.toWorld(e, d.invCtm);
      d.w1 = w;
      this.boxEl.setAttribute("x", Math.min(d.w0.x, w.x));
      this.boxEl.setAttribute("y", Math.min(d.w0.y, w.y));
      this.boxEl.setAttribute("width", Math.abs(w.x - d.w0.x));
      this.boxEl.setAttribute("height", Math.abs(w.y - d.w0.y));
      this.boxEl.setAttribute("visibility", "visible");
      return;
    }
    if (d.mode === "group") {
      if (dist < 4 && !d.moved) return;
      if (!d.moved) {
        d.moved = true;
        this.closePop();
        for (const el of d.els.values()) el?.classList.add("is-drag");
      }
      const w = this.toWorld(e, d.invCtm);
      const dx = Math.round(w.x - d.w0.x), dy = Math.round(w.y - d.w0.y);
      for (const [id, p] of d.from) {
        const np = { x: p.x + dx, y: p.y + dy };
        this.localPos.set(id, np);
        let el = d.els.get(id);
        if (!el?.isConnected) {
          el = this.gNodes.querySelector(`[data-id="${id}"]`);
          if (el) { d.els.set(id, el); el.classList.add("is-drag"); }
        }
        el?.setAttribute("transform", `translate(${np.x} ${np.y})`);
      }
      if (!this.raf && d.edges.size) {
        const edgeIds = d.edges;
        this.raf = requestAnimationFrame(() => { this.raf = 0; this.updateEdgesInPlace(edgeIds); });
      }
      return;
    }
    if (d.mode === "node") {
      if (this.readOnly || (dist < 4 && !d.moved)) return;
      if (!d.moved) { d.moved = true; this.closePop(); d.el.classList.add("is-drag"); }
      const w = this.toWorld(e, d.invCtm);
      const p = { x: Math.round(w.x - d.grab.x), y: Math.round(w.y - d.grab.y) };
      this.localPos.set(d.id, p);
      // Карту могли перерисовать по чужой правке — узел тогда уже новый элемент
      if (!d.el.isConnected) {
        d.el = this.gNodes.querySelector(`[data-id="${d.id}"]`) ?? d.el;
        d.el?.classList.add("is-drag");
      }
      d.el.setAttribute("transform", `translate(${p.x} ${p.y})`);
      if (!this.raf) {
        const edgeIds = this.nodeEdges.get(d.id);
        if (edgeIds?.size) this.raf = requestAnimationFrame(() => { this.raf = 0; this.updateEdgesInPlace(edgeIds); });
      }
      return;
    }
    if (d.mode === "edge" && d.bend) {
      if (dist < 4 && !d.moved) return;
      if (!d.chord) return;
      if (!d.moved) { d.moved = true; this.closePop(); this.svg.classList.add("is-bending"); }
      // Вершина дуги — под курсором: изгиб = расстояние от середины хорды по нормали
      const w = this.toWorld(e, d.invCtm);
      const { x, y, nx, ny } = d.chord;
      const v = Math.round((w.x - x) * nx + (w.y - y) * ny);
      this.localBend.set(d.id, Math.abs(v) < 8 ? 0 : v);
      if (!this.raf) {
        const edgeId = d.id;
        this.raf = requestAnimationFrame(() => { this.raf = 0; this.updateEdgesInPlace([edgeId]); });
      }
      return;
    }
    if (d.mode === "link") {
      const from = this.pos(this.shown.byId.get(d.from));
      const w = this.toWorld(e, d.invCtm);
      this.temp.setAttribute("d", `M${from.x} ${from.y}L${w.x} ${w.y}`);
      const over = this.nodeAt(e.clientX, e.clientY, d.invCtm);
      for (const el of this.gNodes.querySelectorAll(".is-target")) el.classList.remove("is-target");
      if (over && over !== d.from) this.gNodes.querySelector(`[data-id="${over}"]`)?.classList.add("is-target");
    }
  }

  nodeAt(clientX, clientY, invCtm = null) {
    const w = this.toWorld(clientX, clientY, invCtm);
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
    if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
    this.svg.classList.remove("is-panning", "is-bending");
    if (this.svg.hasPointerCapture?.(e.pointerId)) this.svg.releasePointerCapture(e.pointerId);
    this.boxEl.setAttribute("visibility", "hidden");
    if (!d || cancelled) {
      this.temp.setAttribute("d", "");
      if (d?.moved && (d.mode === "node" || d.mode === "group" || d.mode === "edge")) {
        for (const el of this.gNodes.querySelectorAll(".is-drag")) el.classList.remove("is-drag");
        this.renderEdges();
      }
      return;
    }
    const click = Math.hypot(e.clientX - d.start.x, e.clientY - d.start.y) < 4;
    if (d.mode === "pan") return;
    if (d.mode === "box") {
      if (!d.moved || !d.w1) {
        this.cancelLink();
        if (!d.add) { this.sel.clear(); this.closePop(); this.renderNodes(); this.renderEdges(); }
        return;
      }
      const x0 = Math.min(d.w0.x, d.w1.x), x1 = Math.max(d.w0.x, d.w1.x);
      const y0 = Math.min(d.w0.y, d.w1.y), y1 = Math.max(d.w0.y, d.w1.y);
      const inside = this.shown.nodes.filter(n => { const p = this.pos(n); return p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1; })
        .map(n => n.id);
      this.setSelection(d.add ? [...this.sel, ...inside] : inside);
      return;
    }
    if (d.mode === "toggle") {
      const next = new Set(this.sel);
      if (next.has(d.id)) next.delete(d.id); else next.add(d.id);
      this.setSelection(next);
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
      const to = this.nodeAt(e.clientX, e.clientY, d.invCtm);
      if (to && to !== d.from) this.openTypePicker(d.from, to);
      return;
    }
    if (d.mode === "group") {
      for (const el of this.gNodes.querySelectorAll(".is-drag")) el.classList.remove("is-drag");
      if (d.moved) {
        this.renderEdges();
        const moves = [...d.from.keys()].map(id => ({ id, ...this.localPos.get(id) })).filter(m => Number.isFinite(m.x));
        const res = moves.length ? await this.op({ op: "moveNodes", moves }) : null;
        if (!res) { for (const id of d.from.keys()) this.localPos.delete(id); this.render(); }
        else this.openGroupMenu();
        return;
      }
      // Щелчок по узлу группы без протяжки — выделить только его
      if (click) this.clickNode(d.id);
      return;
    }
    if (d.mode === "node") {
      for (const el of this.gNodes.querySelectorAll(".is-drag")) el.classList.remove("is-drag");
      if (d.moved) {
        this.renderEdges();
        const p = this.localPos.get(d.id);
        const res = p ? await this.op({ op: "moveNode", id: d.id, x: p.x, y: p.y }) : null;
        if (!res) { this.localPos.delete(d.id); this.render(); }
        return;
      }
      if (click) this.clickNode(d.id);
      return;
    }
    if (d.mode === "edge" && d.moved) {
      this.renderEdges();
      const v = this.localBend.get(d.id);
      // Почти прямая — значит «выпрямить»: линия снова расходится с соседями сама
      const res = await this.op({ op: "bendEdge", id: d.id, bend: v === 0 ? null : v });
      if (!res) { this.localBend.delete(d.id); this.renderEdges(); }
      else if (v === 0) { this.localBend.set(d.id, null); this.renderEdges(); }
      return;
    }
    if (d.mode === "edge" && click) this.openEdgeEditor(d.id);
  }

  /** Щелчок по узлу: двойной — лист или картинка целиком, одиночный — выделить его одного (повторный — снять). */
  clickNode(id) {
    // Двойной щелчок ловим сами: при захвате указателя dblclick приходит на сам SVG, а не на узел
    const now = performance.now();
    if (this.lastClick?.id === id && now - this.lastClick.t < 400) {
      this.lastClick = null;
      this.openSheet(id);
      return;
    }
    this.lastClick = { id, t: now };
    const only = this.sel.size === 1 && this.sel.has(id);
    this.setSelection(only ? [] : [id]);
  }

  openSheet(id) {
    const n = this.shown.byId.get(id);
    if (!n) return;
    if (isImageNode(n)) { this.openImage(n); return; }
    const actor = this.actorOf(n);
    if (actor?.testUserPermission(game.user, "LIMITED")) actor.sheet?.render(true);
  }

  openImage(n) {
    new foundry.applications.apps.ImagePopout({ src: n.img, window: { title: n.name || "Картинка" } }).render({ force: true });
  }

  /** Где поставить новый узел: по кругу у центра вида, чтобы новые не ложились друг на друга. */
  freeSpot() {
    const c = this.view ?? { cx: 0, cy: 0 };
    const k = this.full.nodes.length;
    const ang = k * 2.4, rad = 70 + (k % 5) * 18;
    return { x: c.cx + Math.cos(ang) * rad, y: c.cy + Math.sin(ang) * rad };
  }

  async addImage(img, name, at = this.freeSpot()) {
    const src = safeImg(img);
    if (!src) { ui.notifications.warn("Карта отношений: нужна картинка — путь к файлу или ссылка."); return null; }
    const res = await this.op({ op: "addNode", img: src, name: name ?? imgTitle(src), x: at.x, y: at.y });
    if (res?.id) { this.sel = new Set([res.id]); this.render(); }
    return res;
  }

  /** Файлы с компьютера: загрузить в папку мира (нужно право загрузки) и поставить картинками. */
  async uploadAndPlace(files, at) {
    if (!game.user.can("FILES_UPLOAD")) {
      ui.notifications.warn("Карта отношений: у вас нет права загружать файлы. Попросите ведущего или вставьте ссылку в «+ Картинка».");
      return;
    }
    const FP = FilePickerCls();
    const dir = `worlds/${game.world.id}/relation-map`;
    try { await FP.createDirectory("data", dir, {}); } catch { /* папка уже есть */ }
    let i = 0;
    for (const file of files.slice(0, 12)) {
      const res = await FP.upload("data", dir, file, {}, { notify: false });
      if (!res?.path) continue;
      await this.addImage(res.path, imgTitle(file.name), { x: at.x + i * 90, y: at.y });
      i++;
    }
  }

  async onDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    if (this.readOnly || !this.full.id) return;
    const w = this.toWorld(e.clientX, e.clientY);
    const files = [...(e.dataTransfer?.files ?? [])].filter(f => f.type?.startsWith("image/"));
    if (files.length) return this.uploadAndPlace(files, w);
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(e);
    if (data?.type === "Actor" && data.uuid) {
      const res = await this.op({ op: "addNode", uuid: data.uuid, x: w.x, y: w.y });
      if (res?.existed) this.setSelection([res.id], { pop: false });
      return;
    }
    // Картинка из обозревателя файлов Foundry
    if (data?.type === "Tile" && data.texture?.src) return this.addImage(data.texture.src, imgTitle(data.texture.src), w);
    // Предмет, сцена, журнал, таблица… — их картинка с их названием
    if (data?.uuid) {
      const doc = await fromUuid(data.uuid).catch(() => null);
      const img = doc?.img ?? doc?.thumb ?? doc?.background?.src ?? doc?.src;
      if (img) return this.addImage(img, doc.name ?? "", w);
    }
    ui.notifications.info("На карту отношений кладут актёров и картинки: перетащите актёра из каталога, файл из обозревателя файлов или картинку с компьютера.");
  }

  /* ------------------------------------------------------------ Кнопки */

  async onBar(action, btn) {
    switch (action) {
      case "add": this.openAddMenu(btn); break;
      case "image": this.openImageMenu(btn); break;
      case "maps": this.openMapsMenu(btn); break;
      case "all": this.selectAll(); break;
      case "place": {
        const c = this.view ?? { cx: 0, cy: 0 };
        const res = await this.op({ op: "addNode", uuid: this.focusUuid, x: c.cx, y: c.cy });
        if (res) this.sel = new Set([res.id]);
        break;
      }
      case "focus":
        this.focusOnly = !this.focusOnly;
        this.render();
        this.fit();
        break;
      case "lock":
        await this.op({ op: "setLocked", locked: !this.full.locked });
        break;
      case "zin": case "zout": {
        const { box } = this.stageBox();
        this.zoomAt(action === "zin" ? 1.2 : 1 / 1.2, box.left + box.width / 2, box.top + box.height / 2);
        break;
      }
      case "fit": this.fit(); break;
      case "window": {
        const { openRelationMap } = await import("./relations.mjs");
        openRelationMap(this.focusUuid, this.mapId);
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

  /** Поле картинки: путь или ссылка, кнопка обозревателя файлов (если он пользователю открыт) и превью. */
  imageField(value = "") {
    const browse = game.user.can("FILES_BROWSE");
    return `<div class="rm-sec"><div class="rm-pop-cap">Картинка — файл или ссылка</div>
      <div class="rm-img-row">
        <div class="rm-img-prev"${value ? "" : " hidden"}><img src="${esc(value)}" alt=""></div>
        <div class="rm-img-col">
          <input type="text" class="rm-in" data-f="img" maxlength="500" placeholder="worlds/…/замок.webp или https://…" value="${esc(value)}">
          ${browse ? '<button type="button" class="rm-btn rm-ghost" data-act="browse">Выбрать файл…</button>' : ""}
        </div>
      </div></div>`;
  }

  /** Оживить поле картинки: превью по вводу и выбор файла; `onPick` — когда путь выбран в обозревателе. */
  bindImageField(pop, onPick = null) {
    const input = pop.querySelector('[data-f="img"]');
    const prev = pop.querySelector(".rm-img-prev");
    const show = () => {
      const src = safeImg(input.value);
      prev.hidden = !src;
      if (src) prev.querySelector("img").src = src;
    };
    input.addEventListener("input", show);
    pop.querySelector('[data-act="browse"]')?.addEventListener("click", ev => {
      ev.stopPropagation();
      new (FilePickerCls())({
        type: "image", current: safeImg(input.value),
        callback: path => { input.value = path; show(); onPick?.(path); }
      }).browse();
    });
    return input;
  }

  /** После протяжки линии: выбрать вид связи — только тогда она появится. */
  openTypePicker(a, b) {
    this.popRefresh = null;
    const A = this.shown.byId.get(a), B = this.shown.byId.get(b);
    if (!A || !B) return;
    const pa = this.pos(A), pb = this.pos(B);
    const at = this.toStage((pa.x + pb.x) / 2, (pa.y + pb.y) / 2);
    const nm = n => esc(short(this.nodeName(n) || "Картинка", 18));
    this.showPop(`
      ${this.popTop(`${nm(A)} <span>→</span> ${nm(B)}`,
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
        await this.op({ op: "addEdge", a, b, type, dir: REL_TYPE[type].dir ? "ab" : "none", note, hidden, ...extra });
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
      const an = esc(short(this.nodeName(A) || "Картинка", 16)), bn = esc(short(this.nodeName(B) || "Картинка", 16));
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
              return this.op({ op: "setEdge", id, type: "other", label: t.label, color: REL_COLORS.includes(t.color) ? t.color : "", dash: "" });
            }
            return this.op({ op: "setEdge", id, type: tb.dataset.type });
          }
          const sw = ev.target.closest("[data-color]");
          if (sw) return this.op({ op: "setEdge", id, color: sw.dataset.color });
          const ds = ev.target.closest("[data-dash]");
          if (ds) return this.op({ op: "setEdge", id, dash: ds.dataset.dash });
          if (ev.target.closest('[data-act="straight"]')) return this.op({ op: "bendEdge", id, bend: null });
          const db = ev.target.closest("[data-dir]");
          if (db) return this.op({ op: "setEdge", id, dir: db.dataset.dir });
          if (ev.target.closest('[data-act="del"]')) {
            this.closePop();
            return this.op({ op: "removeEdge", id });
          }
        });
        const lbl = pop.querySelector('[data-f="label"]');
        if (lbl) {
          const saveLabel = () => { if (lbl.value.trim() && lbl.value.trim() !== e.label) this.op({ op: "setEdge", id, label: lbl.value }); };
          lbl.addEventListener("change", saveLabel);
          lbl.addEventListener("rm-commit", saveLabel);
        }
        const note = pop.querySelector('[data-f="note"]');
        const saveNote = () => { if (note.value.trim() !== e.note) this.op({ op: "setEdge", id, note: note.value }); };
        note.addEventListener("change", saveNote);
        note.addEventListener("rm-commit", saveNote);
        pop.querySelector('[data-f="hidden"]')?.addEventListener("change", ev => this.op({ op: "setEdge", id, hidden: ev.target.checked }));
      });
    };
    this.sel.clear();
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
      const pic = isImageNode(n);
      const actor = this.actorOf(n);
      const canOpen = !!actor?.testUserPermission(game.user, "LIMITED");
      const editPic = this.canEditImage(n);
      const p = this.pos(n);
      const at = { ...this.toStage(p.x, p.y + R + 22), top: this.toStage(p.x, p.y - R - 6).y };
      const count = this.map.edges.filter(e => e.a === id || e.b === id).length;
      const author = pic ? game.users.get(n.by) : null;
      this.showPop(`
        ${this.popTop(esc(this.nodeName(n) || "Картинка"))}
        ${this.gm && n.label ? `<div class="rm-pop-dim">Настоящее имя: ${esc(n.name)}</div>` : ""}
        ${!pic && !actor ? '<div class="rm-pop-dim">Актёра больше нет в мире — на карте остались имя и жетон.</div>' : ""}
        <div class="rm-pop-dim">Связей: ${count}${author ? ` · Поставил ${esc(author.name)}` : ""}</div>
        <div class="rm-pop-acts">
          ${canOpen ? '<button type="button" class="rm-btn" data-act="open">Открыть лист</button>' : ""}
          ${pic ? '<button type="button" class="rm-btn" data-act="view">Картинка целиком</button>' : ""}
          ${this.readOnly ? "" : '<button type="button" class="rm-btn" data-act="link">Связать с…</button>'}
          ${this.canRemoveNode(n) ? '<button type="button" class="rm-btn rm-danger" data-act="remove">Убрать с карты</button>' : ""}
        </div>
        ${editPic ? `
          <div class="rm-sec"><div class="rm-pop-cap">Подпись</div>
            <input type="text" class="rm-in" data-f="name" maxlength="60" placeholder="Подпись под картинкой (можно пусто)" value="${esc(n.name)}"></div>
          ${this.imageField(n.img)}` : ""}
        ${this.gm && !pic ? `
          <input type="text" class="rm-in" data-f="label" maxlength="60" placeholder="Подпись на карте вместо имени" value="${esc(n.label)}">` : ""}
        ${this.gm ? `<label class="rm-check"><input type="checkbox" data-f="hidden" ${n.hidden ? "checked" : ""}> Скрыть от игроков вместе со связями</label>` : ""}`,
      at, pop => {
        pop.addEventListener("click", async ev => {
          const act = ev.target.closest("[data-act]")?.dataset.act;
          if (act === "open") actor?.sheet?.render(true);
          if (act === "view") this.openImage(n);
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
              content: `<p>Убрать «${esc(this.nodeName(n) || "Картинка")}» с карты вместе со связями (${count})?</p>`
            });
            if (ok) { this.sel.delete(id); this.op({ op: "removeNode", id }); }
          }
        });
        const label = pop.querySelector('[data-f="label"]');
        if (label) {
          const save = () => { if (label.value.trim() !== n.label) this.op({ op: "setNode", id, label: label.value }); };
          label.addEventListener("change", save);
          label.addEventListener("rm-commit", save);
        }
        const name = pop.querySelector('[data-f="name"]');
        if (name) {
          const save = () => { if (name.value.trim() !== n.name) this.op({ op: "setNode", id, name: name.value }); };
          name.addEventListener("change", save);
          name.addEventListener("rm-commit", save);
        }
        if (pop.querySelector('[data-f="img"]')) {
          const saveImg = v => { const src = safeImg(v); if (src && src !== n.img) this.op({ op: "setNode", id, img: src }); };
          const img = this.bindImageField(pop, saveImg);
          img.addEventListener("change", () => saveImg(img.value));
          img.addEventListener("rm-commit", () => saveImg(img.value));
        }
        pop.querySelector('[data-f="hidden"]')?.addEventListener("change", ev => this.op({ op: "setNode", id, hidden: ev.target.checked }));
      });
    };
    this.popRefresh = () => {
      if (this.pop.contains(document.activeElement) && document.activeElement.matches("input[type=text]")) return;
      if (!(this.sel.size === 1 && this.sel.has(id))) { this.closePop(); return; }
      draw();
    };
    draw();
  }

  /** Плашка выделенной группы: сколько выделено, вписать, скрыть, убрать, скопировать на другую карту. */
  openGroupMenu() {
    const draw = () => {
      const nodes = [...this.sel].map(id => this.shown.byId.get(id)).filter(Boolean);
      if (nodes.length < 2) { this.closePop(); return; }
      const ids = new Set(nodes.map(n => n.id));
      const inner = this.shown.edges.filter(e => ids.has(e.a) && ids.has(e.b)).length;
      const removable = nodes.filter(n => this.canRemoveNode(n)).length;
      const anyShown = nodes.some(n => !n.hidden), anyHidden = nodes.some(n => n.hidden);
      const others = this.maps.filter(m => m.id !== this.mapId && (this.gm || !m.locked));
      const bb = this.bbox(nodes);
      const at = { ...this.toStage((bb.x0 + bb.x1) / 2, bb.y1 + R + 22), top: this.toStage((bb.x0 + bb.x1) / 2, bb.y0 - R - 6).y };
      this.showPop(`
        ${this.popTop(`Выделено: ${nodes.length}`)}
        <div class="rm-pop-dim">${inner ? `Связей между ними: ${inner}` : "Между ними связей нет"}. Тяните любой из выделенных — поедут все; Delete — убрать.</div>
        <div class="rm-pop-acts">
          <button type="button" class="rm-btn" data-act="fit">Вписать выделенное</button>
          ${this.gm && anyShown ? '<button type="button" class="rm-btn" data-act="hide">Скрыть от игроков</button>' : ""}
          ${this.gm && anyHidden ? '<button type="button" class="rm-btn" data-act="show">Показать игрокам</button>' : ""}
          ${removable && !this.readOnly ? `<button type="button" class="rm-btn rm-danger" data-act="remove">Убрать с карты${removable < nodes.length ? ` (${removable})` : ""}</button>` : ""}
        </div>
        ${others.length && !this.readOnly ? `
          <div class="rm-sec"><div class="rm-pop-cap">Скопировать на другую карту</div>
            <div class="rm-copy-row">
              <select class="rm-copy-sel" data-f="to" aria-label="Карта">${others.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("")}</select>
              <button type="button" class="rm-btn" data-act="copy">Скопировать</button>
            </div>
            <div class="rm-pop-dim">Узлы и связи между ними; актёр, который там уже стоит, не двоится.</div></div>` : ""}
        <div class="rm-pop-foot"><span class="rm-sp"></span><button type="button" class="rm-btn rm-ghost" data-act="clear">Снять выделение</button></div>`,
      at, pop => {
        pop.addEventListener("click", async ev => {
          const act = ev.target.closest("[data-act]")?.dataset.act;
          if (act === "fit") this.fit(false, nodes);
          if (act === "hide" || act === "show") this.op({ op: "setNodes", ids: [...ids], hidden: act === "hide" });
          if (act === "remove") this.removeSelection();
          if (act === "clear") this.setSelection([]);
          if (act === "copy") {
            const to = pop.querySelector('[data-f="to"]').value;
            const res = await this.op({ op: "copyNodes", to, ids: [...ids] });
            if (res) {
              const name = this.maps.find(m => m.id === to)?.name ?? "";
              ui.notifications.info(`Карта отношений: на «${name}» скопировано узлов — ${res.added}, связей — ${res.edges}.`);
            }
          }
        });
      });
    };
    this.popRefresh = () => {
      if (this.sel.size < 2) { this.closePop(); return; }
      draw();
    };
    draw();
  }

  /** «+ Актёр»: актёры, которых видно пользователю (ведущему — все), поиском по имени. */
  openAddMenu(btn) {
    this.popRefresh = null;
    const onMap = new Set(this.map.nodes.map(n => n.uuid).filter(Boolean));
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
      ${this.popTop("Актёр на карту")}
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
        const at = this.freeSpot();
        b.disabled = true;
        b.classList.add("is-on");
        await this.op({ op: "addNode", uuid: b.dataset.uuid, x: at.x, y: at.y });
      });
    });
  }

  /** «+ Картинка»: любой файл Foundry или ссылка, с подписью. */
  openImageMenu(btn) {
    this.popRefresh = null;
    const { box, s } = this.stageBox();
    const bb = btn.getBoundingClientRect();
    this.showPop(`
      ${this.popTop("Картинка на карту")}
      ${this.imageField("")}
      <div class="rm-sec"><div class="rm-pop-cap">Подпись</div>
        <input type="text" class="rm-in" data-f="name" maxlength="60" placeholder="Необязательно: «Каэр Морхен», «Перстень с ониксом»"></div>
      <div class="rm-pop-dim">Можно и перетащить на карту файл из обозревателя файлов, предмет из каталога или картинку с компьютера${game.user.can("FILES_UPLOAD") ? "" : " (с компьютера — если ведущий разрешил загрузку)"}.</div>
      <div class="rm-pop-foot"><span class="rm-sp"></span><button type="button" class="rm-btn" data-act="put">Поставить</button></div>`,
    { x: (bb.left - box.left) / s + 170, y: -8 }, pop => {
      pop.classList.add("rm-pop-add", "rm-pop-img");
      const name = pop.querySelector('[data-f="name"]');
      let named = false;
      name.addEventListener("input", () => { named = !!name.value.trim(); });
      const img = this.bindImageField(pop, path => { if (!named) name.value = imgTitle(path); });
      img.addEventListener("change", () => { if (!named && safeImg(img.value)) name.value = imgTitle(img.value); });
      img.focus();
      const put = async () => {
        if (!safeImg(img.value)) { img.focus(); ui.notifications.warn("Карта отношений: укажите файл или ссылку на картинку."); return; }
        const res = await this.addImage(img.value, name.value.trim());
        if (res) this.closePop();
      };
      pop.querySelector('[data-act="put"]').addEventListener("click", put);
      img.addEventListener("rm-commit", put);
      name.addEventListener("rm-commit", put);
    });
  }

  /** «Карты…» (ведущий): новая карта, название текущей, скрыть от игроков, удалить. */
  openMapsMenu(btn) {
    const draw = () => {
      const m = this.full;
      const { box, s } = this.stageBox();
      const bb = btn.getBoundingClientRect();
      this.showPop(`
        ${this.popTop("Карты отношений", `<div class="rm-pop-dim">Карт в мире: ${this.maps.length}. У каждой — свои узлы, связи и замок правки.</div>`)}
        <div class="rm-sec"><div class="rm-pop-cap">Эта карта</div>
          <input type="text" class="rm-in" data-f="mapname" maxlength="60" placeholder="Название карты" value="${esc(m.name)}">
          <label class="rm-check"><input type="checkbox" data-f="maphidden" ${m.hidden ? "checked" : ""}> Скрыть карту от игроков целиком</label></div>
        <div class="rm-sec"><div class="rm-pop-cap">Новая карта</div>
          <div class="rm-copy-row">
            <input type="text" class="rm-in" data-f="newname" maxlength="60" placeholder="«Двор Нильфгаарда», «Банда Ворона»…">
            <button type="button" class="rm-btn" data-act="new">Завести</button>
          </div></div>
        <div class="rm-pop-foot"><span class="rm-sp"></span>
          ${this.maps.length > 1 ? '<button type="button" class="rm-btn rm-danger" data-act="delmap">Удалить эту карту</button>' : '<span class="rm-pop-by">Последнюю карту не удалить</span>'}</div>`,
      { x: (bb.left - box.left) / s + 170, y: -8 }, pop => {
        pop.classList.add("rm-pop-add", "rm-pop-maps");
        const nm = pop.querySelector('[data-f="mapname"]');
        const saveName = () => { if (nm.value.trim() && nm.value.trim() !== m.name) this.op({ op: "setMap", id: m.id, name: nm.value }); };
        nm.addEventListener("change", saveName);
        nm.addEventListener("rm-commit", saveName);
        pop.querySelector('[data-f="maphidden"]').addEventListener("change", ev => this.op({ op: "setMap", id: m.id, hidden: ev.target.checked }));
        const nn = pop.querySelector('[data-f="newname"]');
        const create = async () => {
          const res = await relationOp({ op: "createMap", name: nn.value });
          if (res?.id) { this.closePop(); this.switchMap(res.id); }
        };
        nn.addEventListener("rm-commit", create);
        pop.addEventListener("click", async ev => {
          const act = ev.target.closest("[data-act]")?.dataset.act;
          if (act === "new") create();
          if (act === "delmap") {
            const ok = await foundry.applications.api.DialogV2.confirm({
              window: { title: "Удалить карту" },
              classes: ["vedmak", "vedmak-dialog"],
              content: `<p>Удалить карту «${esc(m.name)}» со всеми узлами (${m.nodes.length}) и связями (${m.edges.length})? Это не отменить.</p>`
            });
            if (ok && await relationOp({ op: "deleteMap", id: m.id })) this.closePop();
          }
        });
      });
    };
    this.popRefresh = () => {
      if (this.pop.contains(document.activeElement) && document.activeElement.matches("input[type=text]")) return;
      draw();
    };
    draw();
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
  mapId = "";

  async _renderHTML() {
    const div = document.createElement("div");
    div.className = "vd-rmap";
    return div;
  }

  _replaceHTML(result, content) {
    content.replaceChildren(result);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const host = this.element.querySelector(".vd-rmap");
    this.view = mountRelationMap(host, { focusUuid: this.focusUuid, mapId: this.mapId, key: "window", inWindow: true });
  }

  _onClose(options) {
    this.view?.destroy();
    super._onClose(options);
  }
}

export async function openRelationWindow(focusUuid = "", mapId = "") {
  let app = foundry.applications.instances.get("vedmak-relation-map");
  if (app) {
    app.focusUuid = focusUuid || app.focusUuid;
    if (mapId) app.mapId = mapId;
    if (!app.rendered) await app.render({ force: true });
    else {
      app.bringToFront();
      if (app.view) {
        if (focusUuid) app.view.focusUuid = focusUuid;
        if (mapId) app.view.switchMap(mapId);
        else app.view.refresh();
      }
    }
    if (focusUuid) app.view?.centerOn(focusUuid);
    return app;
  }
  app = new RelationWindow();
  app.focusUuid = focusUuid;
  app.mapId = mapId;
  await app.render({ force: true });
  return app;
}
