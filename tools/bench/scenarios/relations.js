// Карты отношений (PLAN 4.307, 4.311): карты мира в настройке, правки операциями через ведущего, вкладка «Связи» листа;
// несколько карт, узлы-картинки, групповые правки и выделение.
// Права игрока (скрытое, чужие связи, закрытая карта) проверяет players.mjs — здесь ведущий и вид.
const RM = await import("/systems/vedmak/module/relations/relations.mjs");
const until = async (fn, ms) => {
  for (let t = 0; t < ms; t += 100) { if (fn()) return true; await new Promise(r => setTimeout(r, 100)); }
  return !!fn();
};
const saved = foundry.utils.deepClone(game.settings.get("vedmak", "relationMaps"));
const savedLegacy = foundry.utils.deepClone(game.settings.get("vedmak", "relationMap"));
const hero = await Actor.create({ name: "Прогон: Связи-герой", type: "character", folder: folder.id });
const beast = await Actor.create({ name: "Прогон: Связи-зверь", type: "monster", folder: folder.id,
  prototypeToken: { name: "Тень у дороги", texture: { src: "icons/svg/skull.svg" } } });
const town = await Actor.create({ name: "Прогон: Связи-город", type: "settlement", folder: folder.id });
try {
  // Мир до 4.311: одна карта в прежней настройке читается как первая карта набора
  await game.settings.set("vedmak", "relationMaps", { v: 0, maps: [] });
  await game.settings.set("vedmak", "relationMap", { v: 1, locked: true, nodes: [{ id: "old1", uuid: hero.uuid, name: "Старый", img: "", x: 5, y: 6 }], edges: [] });
  const legacy = RM.readStore();
  ok(legacy.maps.length === 1 && legacy.maps[0].nodes[0]?.name === "Старый" && legacy.maps[0].locked,
    `прежняя единственная карта читается как первая (${JSON.stringify(legacy.maps.map(m => [m.name, m.nodes.length]))})`);
  await game.settings.set("vedmak", "relationMaps", RM.emptyStore());
  const a = await RM.relationOp({ op: "addNode", uuid: hero.uuid, x: 0, y: 0 });
  const b = await RM.relationOp({ op: "addNode", uuid: beast.uuid, x: 240, y: 0 });
  const c = await RM.relationOp({ op: "addNode", uuid: town.uuid, x: 0, y: 240 });
  ok(a?.id && b?.id && c?.id, "на карту встают актёры любых типов: персонаж, чудовище, поселение");
  let map = RM.readMap();
  const nb = map.nodes.find(n => n.id === b.id);
  ok(nb.name === "Тень у дороги" && nb.img === "icons/svg/skull.svg", `узел запомнил имя и картинку жетона (${nb.name}, ${nb.img})`);
  const again = await RM.relationOp({ op: "addNode", uuid: hero.uuid, x: 500, y: 500 });
  ok(again?.existed && RM.readMap().nodes.length === 3, "второй раз тот же актёр не добавляется");

  const e1 = await RM.relationOp({ op: "addEdge", a: a.id, b: b.id, type: "hate" });
  const e2 = await RM.relationOp({ op: "addEdge", a: a.id, b: b.id, type: "envy", note: "за шкуру" });
  const dup = await RM.relationOp({ op: "addEdge", a: b.id, b: a.id, type: "hate" });
  map = RM.readMap();
  ok(e1?.id && e2?.id && dup?.existed && map.edges.length === 2, `две связи одной пары, повтор вида не множится (${map.edges.length})`);
  ok(map.edges.find(e => e.id === e1.id).dir === "ab" && RM.REL_TYPE.hate.dir, "направленная связь по умолчанию со стрелкой");
  const self = await RM.relationOp({ op: "addEdge", a: a.id, b: a.id, type: "love" });
  ok(!self, "связь сам с собой не заводится");
  await RM.relationOp({ op: "setEdge", id: e2.id, type: "family", dir: "none", note: "  сводный брат  ", hidden: true });
  const ed = RM.readMap().edges.find(e => e.id === e2.id);
  ok(ed.type === "family" && ed.dir === "none" && ed.note === "сводный брат" && ed.hidden, `правка связи ведущим: ${JSON.stringify(ed)}`);
  ok(RM.visibleMap(RM.readMap(), { isGM: false }).edges.length === 1, "игроку скрытая связь не попадает в видимую карту");

  // Своя линия: название, цвет и штрих задаёт пользователь; своих линий одной пары может быть несколько
  const own1 = await RM.relationOp({ op: "addEdge", a: a.id, b: c.id, type: "other", label: "Кровный долг", color: "#d0553a", dash: "dash" });
  const own2 = await RM.relationOp({ op: "addEdge", a: a.id, b: c.id, type: "other", label: "Тайный сговор", color: "#ff00ff", dash: "zigzag" });
  map = RM.readMap();
  const o1 = map.edges.find(e => e.id === own1?.id), o2 = map.edges.find(e => e.id === own2?.id);
  const st1 = RM.edgeStyle(o1), st2 = RM.edgeStyle(o2);
  ok(o1 && o2 && !own2.existed, "две свои линии одной пары — обе на карте");
  ok(st1.label === "Кровный долг" && st1.color === "#d0553a" && st1.dash === "10 5", `своя линия рисуется своим названием, цветом и штрихом (${JSON.stringify(st1)})`);
  ok(o2.color === "" && o2.dash === "" && st2.color === RM.REL_TYPE.other.color, "чужой цвет и штрих не из списка отбрасываются");
  await RM.relationOp({ op: "setEdge", id: own1.id, label: "  Долг чести  ", color: "#86a3c0", dash: "dot" });
  const st1b = RM.edgeStyle(RM.readMap().edges.find(e => e.id === own1.id));
  ok(st1b.label === "Долг чести" && st1b.color === "#86a3c0" && st1b.dash === "2 5", `свою линию переименовали и перекрасили (${st1b.label})`);
  // Изгиб: тянут подпись — линия гнётся; null — снова сама
  await RM.relationOp({ op: "bendEdge", id: own1.id, bend: 137.6 });
  ok(RM.readMap().edges.find(e => e.id === own1.id).bend === 138, "изгиб линии сохранился");
  await RM.relationOp({ op: "bendEdge", id: own1.id, bend: 99999 });
  ok(RM.readMap().edges.find(e => e.id === own1.id).bend === 800, "изгиб ограничен");
  await RM.relationOp({ op: "bendEdge", id: own1.id, bend: null });
  ok(RM.readMap().edges.find(e => e.id === own1.id).bend === null, "«Выпрямить» — изгиб снова подбирается сам");
  await RM.relationOp({ op: "removeEdge", id: own2.id });
  await RM.relationOp({ op: "bendEdge", id: own1.id, bend: -90 });

  // Имя и картинка следуют за актёром (обновляет activeGM с задержкой)
  await beast.update({ "prototypeToken.name": "Волколак", img: "icons/svg/mystery-man.svg" });
  await until(() => RM.readMap().nodes.find(n => n.id === b.id)?.name === "Волколак", 3000);
  ok(RM.readMap().nodes.find(n => n.id === b.id)?.name === "Волколак", "переименовали жетон — узел подхватил имя");

  // Вкладка «Связи»: карта на листе, герой выделен, перерисовка листа карту не пересоздаёт
  const sheet = hero.sheet;
  await sheet.render(true);
  await until(() => sheet.rendered, 3000);
  sheet.changeTab("ties", "primary");
  await until(() => sheet.element.querySelector(".ties-tab .rm-node.is-focus"), 4000);
  const host = sheet.element.querySelector(".ties-tab .vd-rmap");
  ok(host?.querySelectorAll(".rm-node").length === 3 && host.querySelectorAll(".rm-edge").length === 3,
    `на вкладке три узла и три связи (${host?.querySelectorAll(".rm-node").length}/${host?.querySelectorAll(".rm-edge").length})`);
  ok(host.querySelector(".rm-node.is-focus .rm-name")?.textContent === "Прогон: Связи-герой", "актёр листа выделен");
  await hero.update({ "system.details.age": "33" });
  await new Promise(r => setTimeout(r, 600));
  ok(sheet.element.querySelector(".ties-tab .vd-rmap") === host, "правка актёра не перерисовывает карту на листе");
  await RM.relationOp({ op: "addEdge", a: b.id, b: c.id, type: "fear" });
  await until(() => host.querySelectorAll(".rm-edge").length === 4, 3000);
  ok(host.querySelectorAll(".rm-edge").length === 4, "новая связь появилась на открытой вкладке сама");
  const ownLab = [...host.querySelectorAll(".rm-lab-t")].find(t => t.textContent === "ДОЛГ ЧЕСТИ");
  ok(!!ownLab && host.querySelector(".rm-legend").textContent.includes("Долг чести"), "своя линия — на карте и в легенде своим названием");
  host.querySelector('[data-rm="focus"]').click();
  ok(host.querySelectorAll(".rm-node").length === 3 && host.querySelectorAll(".rm-edge").length === 3, "«Только его связи»: герой, его связи и те, с кем он связан (без чужой связи зверя с городом)");

  // Выделение группы на вкладке: «Выделить всё» и Ctrl+A — все узлы, плашка группы со счётом
  host.querySelector('[data-rm="focus"]').click();
  host.querySelector('[data-rm="all"]').click();
  ok(host.querySelectorAll(".rm-node.is-sel").length === 3 && /Выделено: 3/.test(host.querySelector(".rm-pop")?.textContent ?? ""),
    `«Выделить всё»: выделены все узлы и открыта плашка группы (${host.querySelectorAll(".rm-node.is-sel").length})`);
  const view = [...RM.MOUNTED].find(v => v.host === host);
  view.setSelection([]);
  host.focus();
  host.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", ctrlKey: true, bubbles: true }));
  ok(view.sel.size === 3, `Ctrl+A на доске выделяет всё (${view.sel.size})`);
  host.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  ok(view.sel.size === 0 && host.querySelector(".rm-pop").hidden, "Esc снимает выделение и закрывает плашку");

  // 4.331: левой кнопкой по пустому месту — рамка без клавиш; правой — сдвиг карты; полоса кнопок — группами
  {
    const svgEl = host.querySelector(".rm-svg");
    const sr = svgEl.getBoundingClientRect();
    const ctr = id => { const r = host.querySelector(`.rm-node[data-id="${id}"] .rm-ring`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    const pts = view.shown.nodes.map(n => ctr(n.id));
    const cl = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const x0 = cl(Math.min(...pts.map(p => p.x)) - 45, sr.left + 3, sr.right - 3), y0 = cl(Math.min(...pts.map(p => p.y)) - 45, sr.top + 3, sr.bottom - 3);
    const x1 = cl(Math.max(...pts.map(p => p.x)) + 45, sr.left + 3, sr.right - 3), y1 = cl(Math.max(...pts.map(p => p.y)) + 45, sr.top + 3, sr.bottom - 3);
    const pe = (type, x, y, o = {}) => (document.elementFromPoint(x, y) ?? svgEl).dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", button: 0, buttons: type === "pointerup" ? 0 : 1, ...o }));
    const startOnNode = !!document.elementFromPoint(x0, y0)?.closest(".rm-node, [data-edge]");
    pe("pointerdown", x0, y0); pe("pointermove", (x0 + x1) / 2, (y0 + y1) / 2); pe("pointermove", x1, y1); pe("pointerup", x1, y1);
    ok(!startOnNode && view.sel.size === view.shown.nodes.length,
      `рамка левой кнопкой без клавиш выделила все узлы в ней (${view.sel.size} из ${view.shown.nodes.length})`);
    view.setSelection([], { pop: false });
    const cx0 = view.view.cx;
    pe("pointerdown", x0, y0, { button: 2, buttons: 2 }); pe("pointermove", x0 + 60, y0, { button: 2, buttons: 2 }); pe("pointerup", x0 + 60, y0, { button: 2 });
    ok(Math.abs(view.view.cx - cx0) > 10 && view.sel.size === 0, `правая кнопка двигает карту, не выделяя (${Math.round(cx0)} → ${Math.round(view.view.cx)})`);
    const grps = [...host.querySelectorAll(".rm-bar > .rm-grp")].filter(g => !g.hidden).map(g => g.dataset.grp ?? "map");
    ok(grps.includes("add") && grps.includes("view") && host.querySelector('[data-rm="zout"]').parentElement === host.querySelector('[data-rm="zin"]').parentElement,
      `полоса кнопок — группами, масштаб одной группой (${grps.join(", ")})`);
  }

  // Групповая перестановка одной записью
  await RM.relationOp({ op: "moveNodes", moves: [{ id: a.id, x: 10, y: 20 }, { id: c.id, x: 30, y: 40 }, { id: "нет", x: 1, y: 1 }] });
  map = RM.readMap();
  ok(map.nodes.find(n => n.id === a.id).x === 10 && map.nodes.find(n => n.id === c.id).y === 40, "группа переставлена одной правкой");

  // Узел-картинка: файл или ссылка, подпись по имени файла; опасные ссылки отбрасываются
  const pic = await RM.relationOp({ op: "addNode", img: "icons/svg/castle.svg", x: -200, y: 0 });
  const bad = await RM.relationOp({ op: "addNode", img: "javascript:alert(1)", x: 0, y: 0 });
  const bad2 = await RM.relationOp({ op: "addNode", img: "data:image/png;base64,AAAA", x: 0, y: 0 });
  map = RM.readMap();
  const pn = map.nodes.find(n => n.id === pic?.id);
  ok(pn && !pn.uuid && pn.img === "icons/svg/castle.svg" && RM.isImageNode(pn) && !bad && !bad2,
    `картинка встала узлом, javascript:/data: — нет (${JSON.stringify(pn)})`);
  ok(RM.imgTitle("worlds/x/stary_zamok-1.webp") === "stary zamok 1" && RM.imgTitle("https://a.b/%D0%97%D0%B0%D0%BC%D0%BE%D0%BA.png?x=1") === "Замок",
    "подпись картинки по имени файла");
  await RM.relationOp({ op: "setNode", id: pic.id, name: "Каэр Морхен", img: "icons/svg/tower.svg" });
  const pn2 = RM.readMap().nodes.find(n => n.id === pic.id);
  ok(pn2.name === "Каэр Морхен" && pn2.img === "icons/svg/tower.svg", "подпись и картинку узла-картинки поправили");
  const picEdge = await RM.relationOp({ op: "addEdge", a: a.id, b: pic.id, type: "other", label: "Родной замок" });
  ok(!!picEdge?.id, "картинку связали с актёром своей линией");
  await until(() => host.querySelector(".rm-node.is-pic image")?.getAttribute("href") === "icons/svg/tower.svg", 3000);
  ok(host.querySelector(".rm-node.is-pic .rm-name")?.textContent === "Каэр Морхен", "узел-картинка нарисован квадратом со своей подписью");

  // Несколько карт: новая, переключение на доске, свои узлы у каждой, копирование выделенного
  const first = RM.readStore().maps[0].id;
  const m2 = await RM.relationOp({ op: "createMap", name: "  Двор Нильфгаарда  " });
  let store = RM.readStore();
  ok(store.maps.length === 2 && store.maps[1].name === "Двор Нильфгаарда" && !store.maps[1].nodes.length, "новая карта заведена пустой");
  const onSecond = await RM.relationOp({ op: "addNode", map: m2.id, uuid: beast.uuid, x: 0, y: 0 });
  ok(RM.readMap(m2.id).nodes.length === 1 && RM.readMap(first).nodes.length === 4 && onSecond?.id, "узел встал только на вторую карту");
  await until(() => host.querySelectorAll(".rm-map-sel option").length === 2, 3000);
  ok(host.querySelectorAll(".rm-map-sel option").length === 2, "в списке карт на доске — обе карты");
  const sel = host.querySelector(".rm-map-sel");
  sel.value = m2.id;
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  ok(view.mapId === m2.id && host.querySelectorAll(".rm-node").length === 1, `доска переключилась на вторую карту (${host.querySelectorAll(".rm-node").length})`);
  const cp = await RM.relationOp({ op: "copyNodes", map: first, to: m2.id, ids: [a.id, b.id, pic.id] });
  store = RM.readStore();
  const m2s = store.maps.find(m => m.id === m2.id);
  ok(cp?.added === 2 && m2s.nodes.length === 3 && m2s.edges.length >= 3 && m2s.nodes.filter(n => n.uuid === beast.uuid).length === 1,
    `копирование: актёр, который там уже стоит, не двоится, связи между скопированными перенесены (${cp?.added}/${m2s.nodes.length}/${m2s.edges.length})`);
  await RM.relationOp({ op: "setMap", id: m2.id, name: "Двор", hidden: true });
  ok(RM.visibleMaps(RM.readStore(), { isGM: false }).length === 1 && RM.readStore().maps[1].name === "Двор", "скрытая карта игроку не видна");
  const delLast = await RM.relationOp({ op: "deleteMap", id: first });
  ok(!!delLast && RM.readStore().maps.length === 1, "карту удалили");
  const delOnly = await RM.relationOp({ op: "deleteMap", id: m2.id });
  ok(!delOnly && RM.readStore().maps.length === 1, "последнюю карту не удалить");
  await until(() => view.mapId === m2.id && host.querySelectorAll(".rm-map-sel option").length === 1, 3000);
  ok(view.mapId === m2.id, "удалённая карта ушла с доски — показана оставшаяся");

  // Убрать выделенное: только своё — у ведущего всё
  const rm = await RM.relationOp({ op: "removeNodes", map: m2.id, ids: RM.readMap(m2.id).nodes.slice(0, 2).map(n => n.id) });
  ok(rm?.removed === 2 && RM.readMap(m2.id).nodes.length === 1, "выделенное убрано одной правкой");
  await RM.relationOp({ op: "createMap", name: "Основная" });
  store = RM.readStore();
  const main = store.maps.find(m => m.name === "Основная");
  const a2 = await RM.relationOp({ op: "addNode", map: main.id, uuid: hero.uuid, x: 0, y: 0 });
  const b2 = await RM.relationOp({ op: "addNode", map: main.id, uuid: beast.uuid, x: 240, y: 0 });
  await RM.relationOp({ op: "addNode", map: main.id, uuid: town.uuid, x: 0, y: 240 });
  await RM.relationOp({ op: "addEdge", map: main.id, a: a2.id, b: b2.id, type: "hate" });
  sel.value = main.id;
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  await new Promise(r => setTimeout(r, 300));
  // Убрать узел — уходят и его связи
  await RM.relationOp({ op: "removeNode", map: main.id, id: b2.id });
  map = RM.readMap(main.id);
  ok(map.nodes.length === 2 && map.edges.length === 0, `убрали узел — ушли его связи (${map.nodes.length}/${map.edges.length})`);
  // Экран ведущего (4.311): в доке список карт; «Скрыть от игроков» / «Раскрыть игрокам» — у выбранной
  await game.vedmak.gmScreen.open();
  const gsEl = await until(() => document.querySelector("#vedmak-gm-screen select[name=relMap]"), 5000)
    && document.querySelector("#vedmak-gm-screen");
  const gsSel = gsEl?.querySelector("select[name=relMap]");
  ok(gsSel?.options.length === RM.readStore().maps.length, `в доке экрана ведущего — все карты (${gsSel?.options.length})`);
  gsSel.value = main.id;
  gsSel.dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => gsEl.querySelector('[data-action="relHidden"]')?.textContent.includes("Скрыть"), 3000);
  gsEl.querySelector('[data-action="relHidden"]').click();
  await until(() => RM.readStore().maps.find(m => m.id === main.id)?.hidden, 3000);
  ok(RM.readStore().maps.find(m => m.id === main.id)?.hidden, "экран ведущего: карта скрыта от игроков");
  await until(() => gsEl.querySelector('[data-action="relHidden"]')?.textContent.includes("Раскрыть"), 3000);
  ok(/скрыта/.test(gsEl.querySelector("select[name=relMap] option:checked")?.textContent ?? "")
    && gsEl.querySelector('[data-action="relHidden"]')?.textContent.includes("Раскрыть"), "док показывает: скрыта, кнопка — «Раскрыть игрокам»");
  gsEl.querySelector('[data-action="relHidden"]').click();
  await until(() => !RM.readStore().maps.find(m => m.id === main.id)?.hidden, 3000);
  ok(!RM.readStore().maps.find(m => m.id === main.id)?.hidden, "экран ведущего: карту раскрыли обратно");
  foundry.applications.instances.get("vedmak-gm-screen")?.close();

  await sheet.close();
  await until(() => !sheet.rendered, 2000);
  ok(![...RM.MOUNTED].some(v => v.host === host && v.alive), "закрытый лист не держит карту в списке обновляемых");
} finally {
  await game.settings.set("vedmak", "relationMaps", saved);
  await game.settings.set("vedmak", "relationMap", savedLegacy);
}
