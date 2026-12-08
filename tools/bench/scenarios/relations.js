// Карта отношений (PLAN 4.307): общая карта мира в настройке, правки операциями через ведущего, вкладка «Связи» листа.
// Права игрока (скрытое, чужие связи, закрытая карта) проверяет players.mjs — здесь ведущий и вид.
const RM = await import("/systems/vedmak/module/relations/relations.mjs");
const until = async (fn, ms) => {
  for (let t = 0; t < ms; t += 100) { if (fn()) return true; await new Promise(r => setTimeout(r, 100)); }
  return !!fn();
};
const saved = foundry.utils.deepClone(game.settings.get("vedmak", "relationMap"));
const hero = await Actor.create({ name: "Прогон: Связи-герой", type: "character", folder: folder.id });
const beast = await Actor.create({ name: "Прогон: Связи-зверь", type: "monster", folder: folder.id,
  prototypeToken: { name: "Тень у дороги", texture: { src: "icons/svg/skull.svg" } } });
const town = await Actor.create({ name: "Прогон: Связи-город", type: "settlement", folder: folder.id });
try {
  await game.settings.set("vedmak", "relationMap", RM.emptyMap());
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

  // Убрать узел — уходят и его связи
  await RM.relationOp({ op: "removeNode", id: b.id });
  map = RM.readMap();
  ok(map.nodes.length === 2 && map.edges.length === 1, `убрали узел — ушли его связи (${map.nodes.length}/${map.edges.length})`);
  await sheet.close();
  await until(() => !sheet.rendered, 2000);
  ok(![...RM.MOUNTED].some(v => v.host === host && v.alive), "закрытый лист не держит карту в списке обновляемых");
} finally {
  await game.settings.set("vedmak", "relationMap", saved);
}
