// Уровни (Scene Levels v14) и слои на сценах («Полная Студия», PLAN 4.359):
// 3D-геометрия, полёт/падение, изоляция зон и двимерита, укрытия стен и перекрытий, укрытие от погоды,
// «Этажерка» и многоэтажный перенос SceneNexus, хоткеи/бейджи/перенос слоёв, трекер боя и Студия с PIXI «Калькой».

const L = game.vedmak.levels;
const SL = game.vedmak.sceneLayers;
const { SceneNexus } = await import("/systems/vedmak/module/apps/scene-nexus.mjs");
const { pointInZone, zoneTokensInScene } = await import("/systems/vedmak/module/combat/zones.mjs");
const { tokenDistance } = await import("/systems/vedmak/module/combat/common.mjs");
const { wallCover } = await import("/systems/vedmak/module/combat/cover.mjs");

const waitCanvas = async (sceneId, levelId = null, tries = 40) => {
  for (let i = 0; i < tries; i++) {
    if (canvas?.ready && canvas.scene?.id === sceneId && (!levelId || canvas.level?.id === levelId)) return true;
    await wait(200);
  }
  return false;
};

const startScene = canvas.scene;
const startActive = game.scenes.active;
const origFollow = game.settings.get("vedmak", "combatFollowLevel");
const origBadges = game.settings.get("vedmak", "sceneLayerBadges");
const origNexusOpen = game.settings.get("vedmak", "sceneNexusOpen");

const lv = {
  cellar: foundry.utils.randomID(),
  ground: foundry.utils.randomID(),
  upper: foundry.utils.randomID()
};

const tower = await Scene.create({
  name: "Прогон: уровни - башня",
  width: 1600,
  height: 1200,
  padding: 0,
  grid: { size: 100, distance: 2, units: "м" },
  initialLevel: lv.ground,
  levels: [
    { _id: lv.cellar, name: "Подвал", elevation: { bottom: -10, top: 0 }, sort: 100000 },
    { _id: lv.ground, name: "Первый этаж", elevation: { bottom: 0, top: 10 }, sort: 200000 },
    { _id: lv.upper, name: "Второй этаж", elevation: { bottom: 10, top: 20 }, sort: 300000, visibility: { levels: [lv.ground] } }
  ]
});
const originScene = await Scene.create({
  name: "Прогон: уровни - старт",
  width: 1400,
  height: 1000,
  padding: 0,
  grid: { size: 100, distance: 2, units: "м" }
});

const heroA = await Actor.create({ name: "Прогон: ведьмак 3D", type: "character", folder: folder.id });
const heroB = await Actor.create({ name: "Прогон: разбойник 3D", type: "monster", folder: folder.id });
const flyer = await Actor.create({
  name: "Прогон: грифон 3D",
  type: "monster",
  folder: folder.id,
  system: { abilities: [{ name: "Полёт", description: "Способно летать; можно сбить, нанеся более 10 урона одной атакой (СЛ 16)." }] }
});

let combat = null;
try {
  await tower.view({ level: lv.ground });
  ok(await waitCanvas(tower.id, lv.ground), "многоуровневая сцена открылась на первом этаже");

  /* ----------------------- 1. 3D-геометрия, полёт, стены и перекрытия ----------------------- */
  stepName("3D-геометрия, полёт и укрытия");
  const mkTok = async (actor, opts) => {
    const td = await actor.getTokenDocument({ actorLink: true, ...opts });
    const [created] = await tower.createEmbeddedDocuments("Token", [td.toObject()]);
    return created;
  };
  const tokGround = await mkTok(heroA, { x: 400, y: 400, level: lv.ground, elevation: 0 });
  const tokUpper = await mkTok(heroB, { x: 400, y: 400, level: lv.upper, elevation: 10 });
  const tokCellar = await mkTok(heroB, { x: 400, y: 400, level: lv.cellar, elevation: -10, name: "Подвальный" });
  const tokFlyer = await mkTok(flyer, { x: 700, y: 400, level: lv.upper, elevation: 10 });
  await wait(400);

  ok(L.tokenHeightAboveFloor(tokUpper) === 0, "на 2 этаже (elev=10) высота над полом равна 0");
  ok(!flyer.statuses.has("flying"), "летучее существо на полу 2 этажа (elev=10) НЕ считается летящим");
  await tokFlyer.update({ elevation: 16 });
  await wait(400);
  ok(L.tokenHeightAboveFloor(tokFlyer) === 6 && flyer.statuses.has("flying"), "подъём на 16 м (6 м над полом 2 этажа) включает статус «Полёт»");
  await tokFlyer.update({ elevation: 10 });
  await wait(300);

  const distVert = tokenDistance(tokGround, tokUpper);
  ok(distVert !== null && Math.abs(distVert - 10) < 0.2, `3D-дистанция между 1 и 2 этажом в одной точке ≈ 10 м (получено ${distVert})`);

  // Стена только в подвале НЕ даёт укрытия между токенами на 1 этаже
  const tokGround2 = await mkTok(heroB, { x: 800, y: 400, level: lv.ground, elevation: 0, name: "Противник 1 эт." });
  const [cellarWall] = await tower.createEmbeddedDocuments("Wall", [{ c: [600, 200, 600, 700], levels: [lv.cellar] }]);
  await wait(250);
  ok(wallCover(tokGround.uuid, tokGround2.uuid) === null, "стена в подвале не перекрывает выстрел на 1 этаже");

  const [groundWall] = await tower.createEmbeddedDocuments("Wall", [{ c: [600, 200, 600, 700], levels: [lv.ground] }]);
  await wait(250);
  ok(!!wallCover(tokGround.uuid, tokGround2.uuid), "стена на 1 этаже даёт укрытие между токенами на 1 этаже");
  await cellarWall.delete();

  // Перекрытие (defineSurface) на полу 2 этажа блокирует движение/зрение между 1 и 2 этажами
  const [floorSurf] = await tower.createEmbeddedDocuments("Region", [{
    name: "Пол 2 этажа",
    levels: [lv.upper],
    elevation: { bottom: 10, top: 20 },
    shapes: [{ type: "rectangle", x: 0, y: 0, width: 1600, height: 1200 }],
    behaviors: [{ name: "Пол", type: "defineSurface", disabled: false, system: { placement: "bottom", move: true, sight: true, light: true, sound: true, occlusion: true } }]
  }]);
  await wait(300);
  ok(L.hasSurfaceBetween(tokGround, tokUpper, "move", tower), "hasSurfaceBetween обнаруживает сплошной пол 2 этажа между этажами");
  ok(!!wallCover(tokGround.uuid, tokUpper.uuid), "wallCover учитывает сплошное перекрытие между этажами");
  await floorSurf.delete();

  /* ----------------------- 2. Зоны, погода и спавн ----------------------- */
  stepName("изоляция зон, укрытие от погоды и спавн");
  const [yrden] = await tower.createEmbeddedDocuments("Region", [{
    name: "Ирден (1 эт.)",
    levels: [lv.ground],
    elevation: { bottom: 0, top: 10 },
    shapes: [{ type: "circle", x: 450, y: 450, radius: 220 }],
    flags: { vedmak: { zone: { actorUuid: heroA.uuid, noMagic: true } } }
  }]);
  await wait(250);
  ok(pointInZone(yrden, L.tokenCenter3D(tokGround), lv.ground), "pointInZone: токен на 1 этаже внутри зоны");
  ok(!pointInZone(yrden, L.tokenCenter3D(tokUpper), lv.upper), "pointInZone: токен на 2 этаже НЕ попадает в зону 1 этажа");
  ok(!pointInZone(yrden, L.tokenCenter3D(tokCellar), lv.cellar), "pointInZone: токен в подвале НЕ попадает в зону 1 этажа");

  // Переходим камерой в подвал — zoneTokensInScene всё равно видит жертв на 1 этаже!
  await tower.view({ level: lv.cellar });
  await waitCanvas(tower.id, lv.cellar);
  const victimsOffView = zoneTokensInScene(tower, yrden);
  ok(victimsOffView.some(t => t.id === tokGround.id) && !victimsOffView.some(t => t.id === tokUpper.id),
    "zoneTokensInScene находит цели на 1 этаже, даже когда ведущий смотрит подвал");

  // Укрытие этажа от погоды
  await L.setLevelIndoor(tower.levels.get(lv.cellar), true, { withRegion: true });
  await wait(250);
  const shelterCnt = tower.regions.filter(r => r.getFlag("vedmak", "weatherShelter") === lv.cellar).length;
  ok(L.isIndoorLevel(tower, lv.cellar) && !L.isIndoorLevel(tower, lv.ground) && shelterCnt === 1,
    `Подвал помечен как помещение (ровно 1 регион suppressWeather, получено ${shelterCnt}), 1 этаж — нет`);

  // spawnPlacementFor наследует этаж опорного токена
  const sp = L.spawnPlacementFor(tokUpper, tower);
  ok(sp.level === lv.upper && sp.elevation === 10, `spawnPlacementFor наследует 2 этаж (level=${sp.level}, elev=${sp.elevation})`);

  /* ----------------------- 3. SceneNexus «Этажерка» и перенос ----------------------- */
  stepName("SceneNexus: «Этажерка», swapLevels и многоэтажный перенос");
  // Многоуровневый регион «Вход» — раньше падал в v14 с Error("Region is in multiple levels.")
  await tower.createEmbeddedDocuments("Region", [{
    name: "Вход",
    levels: [lv.cellar, lv.ground, lv.upper],
    shapes: [{ type: "rectangle", x: 100, y: 100, width: 300, height: 300 }]
  }]);
  await originScene.view();
  await waitCanvas(originScene.id);
  const [travelTok] = await originScene.createEmbeddedDocuments("Token", [
    (await heroA.getTokenDocument({ x: 300, y: 300, actorLink: true })).toObject()
  ]);
  await wait(300);
  await game.settings.set("vedmak", "sceneNexusOpen", true);
  await wait(400);
  document.querySelector(`#vedmak-nexus .nx-place[data-scene-id="${tower.id}"]`)?.click();
  await wait(350);
  canvas.tokens.releaseAll();
  travelTok.object?.control({ releaseOthers: true });
  await wait(450);
  const lvlSelect = document.querySelector('#vedmak-nexus .nx-pop select[name="targetLevel"]');
  ok(!!lvlSelect && lvlSelect.options.length === 3, "в окне сцены Нексуса есть выбор целевого этажа (3 этажа)");
  lvlSelect.value = lv.upper;
  lvlSelect.dispatchEvent(new Event("change", { bubbles: true }));
  document.querySelector('#vedmak-nexus .nx-pop [data-action="travel"]')?.click();
  ok(await waitCanvas(tower.id, lv.upper, 45), "перенос через многоуровневый «Вход» без ошибки привёл на выбранный 2 этаж");
  await wait(500);
  ok(!originScene.tokens.has(travelTok.id) && tower.tokens.some(t => t.actorId === heroA.id && t.level === lv.upper),
    "жетон перенесён именно на 2 этаж башни");
  await game.settings.set("vedmak", "sceneNexusOpen", false);
  await wait(350);

  // Проверка «Этажерки» и панели этажа
  ok(!!document.querySelector("#vedmak-nexus .nx-lvl-tools [data-action=addLevel]")
    && !!document.querySelector("#vedmak-nexus .nx-lvl-tools [data-action=openStudio]"),
    "под этажами отображаются кнопки ведущего «+ Этаж» и «Студия»");
  const groundRow = document.querySelector(`#vedmak-nexus .nx-level[data-level-id="${lv.ground}"]`);
  ok(!!groundRow?.querySelector(".nx-level-range") && !!groundRow?.querySelector(".nx-lvl-cnt"),
    "ступень этажа показывает диапазон высот и счётчик жетонов");
  groundRow.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await wait(350);
  ok(document.body.classList.contains("vd-nexus-lvl-open") && !!document.querySelector("#vedmak-nexus .nx-lvlmenu"),
    "ПКМ по этажу открывает расширенную панель и поднимает z-index #ui-left");
  // Быстрый шаг высоты +5
  document.querySelector('#vedmak-nexus .nx-lvlmenu [data-action="levelStep"][data-step="5"]')?.click();
  await wait(450);
  ok(tower.levels.get(lv.ground).elevation.top === 5, "кнопка быстрого шага +5 изменила верх 1 этажа на 5");
  await tower.levels.get(lv.ground).update({ elevation: { bottom: 0, top: 10 } });
  document.querySelector('#vedmak-nexus .nx-lvlmenu [data-action="closeLevelMenu"]')?.click();
  await wait(300);

  // swapLevels двигает и свет, и токены
  const [lampGround] = await tower.createEmbeddedDocuments("AmbientLight", [{
    x: 500, y: 500, elevation: 2, levels: [lv.ground], config: { dim: 6, bright: 3 }
  }]);
  await wait(250);
  await SceneNexus.swapLevels(tower, lv.ground, 1);
  await wait(400);
  ok(tower.lights.get(lampGround.id).elevation === 12, `swapLevels сдвинул высоту света с 2 на 12 (получено ${tower.lights.get(lampGround.id).elevation})`);
  await SceneNexus.swapLevels(tower, lv.ground, -1);
  await wait(400);
  ok(tower.lights.get(lampGround.id).elevation === 2, "обратный swapLevels вернул высоту света на 2");

  // Клонирование этажа со слоями
  const cloned = await L.cloneLevelWithLayers(tower, tower.levels.get(lv.ground), {
    name: "Клон 1 этажа", dir: 1, seeBelow: true, layers: ["walls", "lighting"]
  });
  await wait(400);
  ok(!!cloned && cloned.elevation.bottom === 20 && cloned.elevation.top === 30, "cloneLevelWithLayers создал этаж 20–30 м");
  const clonedLights = tower.lights.filter(l => l.levels.has(cloned.id));
  const clonedWalls = tower.walls.filter(w => w.levels.has(cloned.id));
  ok(clonedLights.length === 1 && clonedLights[0].elevation === 22 && clonedWalls.length === 1,
    `клонирование перенесло стену и свет со сдвигом высоты (свет elev=${clonedLights[0]?.elevation})`);
  await tower.deleteEmbeddedDocuments("Level", [cloned.id]);
  const remLights = clonedLights.map(l => l.id).filter(id => tower.lights.has(id));
  const remWalls = clonedWalls.map(w => w.id).filter(id => tower.walls.has(id));
  if (remLights.length) await tower.deleteEmbeddedDocuments("AmbientLight", remLights);
  if (remWalls.length) await tower.deleteEmbeddedDocuments("Wall", remWalls);
  await wait(350);

  /* ----------------------- 4. Хоткеи, бейджи, перенос и Трекер боя ----------------------- */
  stepName("слои, хоткеи, бейджи и многоэтажный Трекер боя");
  await tower.view({ level: lv.ground });
  await waitCanvas(tower.id, lv.ground);

  ok(await SL.cycleLevel(1) && await waitCanvas(tower.id, lv.upper), "cycleLevel(+1) переключил на 2 этаж");
  ok(await SL.cycleLevel(-1) && await waitCanvas(tower.id, lv.ground), "cycleLevel(-1) вернул на 1 этаж");

  await ui.controls.activate({ control: "walls" });
  await wait(250);
  await ui.controls.activate({ control: "tokens" });
  await wait(250);
  ok(await SL.toggleLastLayer() && ui.controls.control?.name === "walls", "toggleLastLayer переключил на предыдущий слой (walls)");
  await ui.controls.activate({ control: "tokens" });
  await wait(250);

  await game.settings.set("vedmak", "sceneLayerBadges", true);
  SL.refreshLayerBadges();
  const tokBadge = document.querySelector('#scene-controls [data-control="tokens"] .vd-layer-cnt');
  ok(!!tokBadge && Number(tokBadge.textContent) >= 2, `бейдж счётчика на кнопке слоя токенов показан (${tokBadge?.textContent})`);

  // moveDocumentsToLevel переносит свет со сдвигом высоты
  await L.moveDocumentsToLevel(tower, "AmbientLight", [lampGround], lv.upper, { mode: "move" });
  await wait(250);
  const movedLamp = tower.lights.get(lampGround.id);
  ok(movedLamp.levels.has(lv.upper) && movedLamp.levels.size === 1 && movedLamp.elevation === 12,
    "moveDocumentsToLevel перенёс источник света на 2 этаж и сдвинул высоту 2 → 12");

  // Многоэтажный Трекер боя + автоследование за этажом хода
  await game.settings.set("vedmak", "combatFollowLevel", true);
  combat = await Combat.create({ scene: tower.id, active: true });
  await combat.createEmbeddedDocuments("Combatant", [
    { tokenId: tokGround.id, sceneId: tower.id, actorId: heroA.id, initiative: 20 },
    { tokenId: tokUpper.id, sceneId: tower.id, actorId: heroB.id, initiative: 10 }
  ]);
  await combat.startCombat();
  await wait(600);
  await ui.combat.render({ force: true });
  await wait(350);
  ok(!!document.querySelector("#combat .vd-ct-follow.on"), "в шапке трекера боя есть активная кнопка «Следовать за этажом хода»");
  ok(document.querySelectorAll("#combat .vd-ct-lvl").length >= 2, "в строках бойцов показаны пометки этажей");

  await combat.nextTurn();
  ok(await waitCanvas(tower.id, lv.upper, 35), "переход хода к бойцу на 2 этаже автоматически переключил этаж сцены");

  /* ----------------------- 5. Студия этажей/слоёв + PIXI «Калька» ----------------------- */
  stepName("Студия этажей и слоёв + PIXI «Калька»");
  const studio = await game.vedmak.sceneStudio.open();
  await wait(500);
  const stEl = () => document.getElementById("vedmak-scene-studio");
  ok(!!stEl() && stEl().querySelectorAll(".vd-st-card").length === 3, "Студия открылась и показала все 3 этажа в «Разрезе»");

  // Клик по чипу слоя другого этажа переключает и этаж, и слой
  stEl().querySelector(`.vd-st-lchip[data-level-id="${lv.ground}"][data-layer="walls"]`)?.click();
  ok(await waitCanvas(tower.id, lv.ground, 35), "щелчок по чипу слоя в Студии переключил этаж на 1 этаж");
  await wait(250);
  ok(ui.controls.control?.name === "walls", "щелчок по чипу слоя также активировал слой «Стены»");

  // Вкладка «Конструкторы»: лестница + перекрытие + проём
  stEl().querySelector('.vd-st-tab[data-tab="builders"]')?.click();
  await wait(300);
  const regionsBefore = tower.regions.size;
  stEl().querySelector('[data-action="buildStairs"]')?.click();
  await wait(600);
  const stairReg = tower.regions.find(r => r.behaviors.some(b => b.type === "changeLevel"));
  ok(!!stairReg && stairReg.levels.size >= 2, "конструктор «Лестница» создал changeLevel-область на 2+ этажах");

  stEl().querySelector('[data-action="buildSurface"]')?.click();
  await wait(500);
  const surfReg = tower.regions.find(r => r.behaviors.some(b => b.type === "defineSurface"));
  ok(!!surfReg && surfReg.behaviors.some(b => b.system?.placement === "bottom"), "конструктор «Перекрытие» создал defineSurface-область");
  ok(tower.regions.size >= regionsBefore + 2, "новые регионы-конструкторы появились на сцене");

  stEl().querySelector('[data-action="cutHole"]')?.click();
  await wait(500);
  ok(tower.regions.get(surfReg.id).shapes.some(s => s.hole === true), "«Вырезать проём» добавил фигуру с hole: true");

  // Вкладка «Калька»: PIXI-оверлей
  stEl().querySelector('.vd-st-tab[data-tab="onion"]')?.click();
  await wait(300);
  const onionChk = stEl().querySelector('input[name="onionEnabled"]');
  onionChk.checked = true;
  onionChk.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(400);
  const onionNode = canvas.interface?.children?.find(c => c.name === "vedmak-scene-onion");
  ok(!!onionNode && onionNode.eventMode === "none", "PIXI «Калька» отрисовалась на canvas.interface (eventMode = none)");
  stEl().querySelector('[data-action="onionReset"]')?.click();
  await wait(300);
  ok(!canvas.interface?.children?.some(c => c.name === "vedmak-scene-onion"), "сброс «Кальки» чисто удалил PIXI-контейнер");

  // Вкладка «Диагностика»: обнаружение и автопочинка в 1 клик
  await tokGround.update({ elevation: 88 }, { animate: false });
  const [emptyReg] = await tower.createEmbeddedDocuments("Region", [{ name: "Пустая область", levels: [lv.ground], shapes: [] }]);
  await wait(300);
  stEl().querySelector('.vd-st-tab[data-tab="audit"]')?.click();
  await wait(400);
  ok(!!stEl().querySelector('[data-action="fixIssue"][data-issue-id="outOfBand"]'), "диагностика обнаружила токен с высотой вне этажа");
  ok(!!stEl().querySelector('[data-action="fixIssue"][data-issue-id="emptyRegions"]'), "диагностика обнаружила пустую область без фигур");

  stEl().querySelector('[data-action="fixIssue"][data-issue-id="outOfBand"]')?.click();
  await wait(450);
  ok(tower.tokens.get(tokGround.id).elevation === 0, "автопочинка вернула высоту токена в базу этажа (0 м)");

  stEl().querySelector('[data-action="fixIssue"][data-issue-id="emptyRegions"]')?.click();
  await wait(450);
  ok(!tower.regions.has(emptyReg.id), "автопочинка удалила пустую область");

  /* ----------------------- 6. Студия 2.0: SVG-разрез, тьма, пульт, Инспектор, Конструкторы, Подгонка, 3D-луч, Падение, Аудит 2.0, Импорт ----------------------- */
  stepName("Студия 2.0: SVG-разрез, тьма, пульт этажа, Инспектор");
  stEl().querySelector('.vd-st-tab[data-tab="stack"]')?.click();
  await wait(350);
  ok(!!stEl().querySelector(".vd-st-cutaway .vd-st-svg") && stEl().querySelectorAll(".vd-svg-floor").length === 3,
    "в шапке «Разреза» отрисован интерактивный SVG-разрез на 3 этажа");
  ok(stEl().querySelectorAll(".vd-svg-link.stair").length >= 1, "SVG-разрез показывает вертикальную стрелку лестницы");

  // Локальная тьма этажа (adjustDarknessLevel)
  await L.setLevelDarkness(tower.levels.get(lv.cellar), { mode: 0, modifier: 0.9 });
  await wait(300);
  const darkInfo = L.getLevelDarkness(tower, lv.cellar);
  ok(!!darkInfo && Math.abs(darkInfo.modifier - 0.9) < 0.02, "setLevelDarkness создал управляемый регион adjustDarknessLevel для подвала");
  await L.setLevelDarkness(tower.levels.get(lv.cellar), null);
  await wait(250);
  ok(L.getLevelDarkness(tower, lv.cellar) === null, "сброс темноты этажа чисто удалил регион");

  // Пульт этажа: блокировка плиток, выключение света, двери, скрытие НИП
  const [testTile] = await tower.createEmbeddedDocuments("Tile", [{
    texture: { src: "icons/svg/chest.svg" }, x: 200, y: 200, width: 100, height: 100, elevation: 0, levels: [lv.ground], locked: false
  }]);
  const [testDoor] = await tower.createEmbeddedDocuments("Wall", [{
    c: [300, 200, 300, 300], levels: [lv.ground], door: 1, ds: 0
  }]);
  await wait(250);
  ok(await L.bulkFloorControl(tower, lv.ground, "lockTiles") >= 1 && tower.tiles.get(testTile.id).locked === true,
    "Пульт этажа: lockTiles заблокировал плитку на 1 этаже");
  ok(await L.bulkFloorControl(tower, lv.ground, "doorsLock") >= 1 && tower.walls.get(testDoor.id).ds === 2,
    "Пульт этажа: doorsLock запер дверь на замок");
  ok(await L.bulkFloorControl(tower, lv.ground, "hideNpcs") >= 1 && tower.tokens.get(tokGround2.id).hidden === true,
    "Пульт этажа: hideNpcs скрыл НИП на 1 этаже (не задев персонажа игрока)");
  ok(tower.tokens.get(tokGround.id).hidden === false, "hideNpcs не скрыл жетон персонажа игрока");
  await L.bulkFloorControl(tower, lv.ground, "revealNpcs");
  await L.bulkFloorControl(tower, lv.ground, "unlockTiles");

  // Вкладка «Инспектор»
  stEl().querySelector('.vd-st-tab[data-tab="inspector"]')?.click();
  await wait(350);
  ok(stEl().querySelectorAll(".vd-st-insp-row").length >= 3, "вкладка «Инспектор» выводит объекты разных слоёв в единой таблице");

  stepName("Студия 2.0: парный телепорт, рельеф, засада, крыша, свои пресеты");
  stEl().querySelector('.vd-st-tab[data-tab="builders"]')?.click();
  await wait(350);
  stEl().querySelector('[data-action="buildTeleport"]')?.click();
  await wait(550);
  const tpRegs = tower.regions.filter(r => r.behaviors.some(b => b.type === "teleportToken"));
  ok(tpRegs.length >= 2, `конструктор «Парный телепорт» создал 2 связанных региона (${tpRegs.length})`);

  stEl().querySelector('[data-action="buildTerrain"]')?.click();
  await wait(400);
  ok(tower.regions.some(r => r.behaviors.some(b => b.type === "modifyMovementCost")),
    "конструктор «Сложная местность» создал регион modifyMovementCost");

  stEl().querySelector('[data-action="buildAmbush"]')?.click();
  await wait(400);
  ok(tower.regions.some(r => r.behaviors.some(b => b.type === "pauseGame") && r.behaviors.some(b => b.type === "displayScrollingText")),
    "конструктор «Триггер засады» создал регион с pauseGame + displayScrollingText");

  const roofIn = stEl().querySelector('input[name="roofImg"]');
  if (roofIn) roofIn.value = "icons/svg/house.svg";
  stEl().querySelector('[data-action="buildRoof"]')?.click();
  await wait(400);
  ok(tower.tiles.some(t => t.occlusion?.modes?.size > 0 && t.restrictions?.weather === true),
    "конструктор «Крыша» создал тайл с нативной окклюзией v14 и restrictions.weather");

  // Свой пресет здания
  const preIn = stEl().querySelector('input[name="customPresetName"]');
  if (preIn) preIn.value = "Тест-башня";
  stEl().querySelector('[data-action="saveCustomPreset"]')?.click();
  await wait(400);
  const savedPre = (game.settings.get("vedmak", "customScenePresets")?.list ?? []).find(p => p.name === "Тест-башня");
  ok(!!savedPre && savedPre.levels.length === 3, "структура текущей сцены сохранена как пользовательский шаблон мира");
  if (savedPre) {
    stEl().querySelector(`[data-action="deleteCustomPreset"][data-preset-id="${savedPre.id}"]`)?.click();
    await wait(350);
    ok(!(game.settings.get("vedmak", "customScenePresets")?.list ?? []).some(p => p.id === savedPre.id),
      "пользовательский шаблон чисто удалён");
  }

  stepName("Студия 2.0: Подгонка фонов, 3D-луч прострела и Падение");
  stEl().querySelector('.vd-st-tab[data-tab="onion"]')?.click();
  await wait(350);
  stEl().querySelector('[data-action="alignNudge"][data-dir="right"]')?.click();
  await wait(350);
  ok(canvas.level.textures.offsetX === 10, `Alignment Mode сдвинул offsetX этажа на +10 px (получено ${canvas.level.textures.offsetX})`);
  stEl().querySelector('[data-action="alignNudge"][data-dir="reset"]')?.click();
  await wait(350);
  ok(canvas.level.textures.offsetX === 0, "сброс Alignment Mode вернул offsetX = 0");

  // 3D-луч прострела
  const losInfo = await game.vedmak.sceneStudio.los.draw(tokGround, tokUpper);
  await wait(250);
  ok(!!losInfo && Math.abs(losInfo.deltaZ - 10) < 0.2 && !!canvas.interface?.children?.some(c => c.name === "vedmak-los-3d"),
    "3D-линейка прострела рассчитала перепад +10 м и отрисовала луч на canvas.interface");
  await game.vedmak.sceneStudio.los.clear();
  ok(!canvas.interface?.children?.some(c => c.name === "vedmak-los-3d"), "очистка 3D-луча удалила PIXI-контейнер");

  // Падение токена на этаж ниже
  const dropRes = await L.dropTokenToLowerLevel(tokUpper, { applyDamage: false });
  await wait(350);
  ok(!!dropRes?.moved && dropRes.height === 10 && tower.tokens.get(tokUpper.id).level === lv.ground && tower.tokens.get(tokUpper.id).elevation === 0,
    "dropTokenToLowerLevel перенёс токен со 2 на 1 этаж с высотой падения 10 м");

  stepName("Студия 2.0: Диагностика 2.0 (11 проверок) + .dd2vtt и миграция Levels");
  // Создадим дубликат стены, зазор высот и уберём проёмы для проверки Диагностики 2.0
  const [dupW1, dupW2] = await tower.createEmbeddedDocuments("Wall", [
    { c: [100, 100, 200, 100], levels: [lv.ground] },
    { c: [200, 100, 100, 100], levels: [lv.ground] }
  ]);
  await tower.levels.get(lv.upper).update({ elevation: { bottom: 14, top: 24 } });
  await wait(300);
  const issues2 = L.auditSceneLevels(tower);
  ok(issues2.some(i => i.id === "duplicateWalls"), "Диагностика 2.0 обнаружила дубликат стены (включая обратное направление)");
  ok(issues2.some(i => i.id === "elevationGaps"), "Диагностика 2.0 обнаружила зазор высот между 1 и 2 этажом");
  const fixedAll = await L.fixAllSafeSceneIssues(tower);
  await wait(400);
  ok(fixedAll > 0 && !L.auditSceneLevels(tower).some(i => i.id === "duplicateWalls" || i.id === "elevationGaps"),
    "fixAllSafeSceneIssues в 1 клик устранила дубликаты стен и зазор высот");

  // Парсер .dd2vtt и мигратор старого Levels
  const { parseDd2vtt, dd2vttToDocuments, detectLegacyLevelsData, migrateLegacyLevels } =
    await import("/systems/vedmak/module/apps/scene-studio-import.mjs");
  const parsedVtt = parseDd2vtt(JSON.stringify({
    resolution: { pixels_per_grid: 100, map_size: { x: 10, y: 10 }, map_origin: { x: 0, y: 0 } },
    line_of_sight: [[{ x: 1, y: 1 }, { x: 5, y: 1 }]],
    portals: [{ bounds: [{ x: 2, y: 1 }, { x: 3, y: 1 }], closed: true }],
    lights: [{ position: { x: 4, y: 4 }, range: 3, intensity: 1, color: "ffffaa44" }]
  }));
  const converted = dd2vttToDocuments(parsedVtt, tower, tower.levels.get(lv.ground));
  ok(converted.walls.length === 2 && converted.lights.length === 1 && converted.walls[1].door === 1,
    "парсер .dd2vtt корректно преобразовал стены, дверь и свет под этаж v14");

  // Проверка обнаружения и миграции старых флагов Levels (имитация мира, обновлённого с v13 без активного модуля levels)
  await tower.update({ "flags.levels.sceneLevels": [["20", "26", "Чердак (Legacy)"]] });
  const [legacyWall] = await tower.createEmbeddedDocuments("Wall", [{
    c: [150, 150, 250, 150], levels: [], flags: { levels: { rangeBottom: 20, rangeTop: 26 } }
  }]);
  await wait(200);
  const legScan = detectLegacyLevelsData(tower);
  ok(legScan.found && legScan.bands.some(b => b.name === "Чердак (Legacy)"),
    "мигратор обнаружил старые флаги модуля Levels на сцене");
  const migRes = await migrateLegacyLevels(tower, { cleanFlags: true });
  await wait(350);
  const migratedAttic = tower.levels.find(l => l.name === "Чердак (Legacy)");
  ok(migRes.levelsCreated >= 1 && !!migratedAttic && tower.walls.get(legacyWall.id)?.levels?.has(migratedAttic.id),
    "migrateLegacyLevels создал нативный этаж v14 и перенёс на него стену из флагов Levels");
  ok(!tower.flags?.levels && !tower.walls.get(legacyWall.id)?.flags?.levels,
    "migrateLegacyLevels очистил устаревшие flags.levels после конвертации");

  /* ----------------------- 7. Мастерская сцен 3.0 (Фазы 1–4): 3D-поверхности, Undo/Redo, Калибровка, Пресеты, Режиссёр, Склейка ----------------------- */
  stepName("Мастерская 3.0: 3-этажные перекрытия, Undo/Redo, баттлмапа, пресеты, режиссёр и склейка");

  // B1: SCENE_LAYERS имеет явный ключ layer для lighting
  ok(L.LAYER_BY_NAME.lighting?.layer === "lighting" && L.LAYER_BY_NAME.tokens?.layer === "tokens",
    "SCENE_LAYERS содержит явное имя слоя canvas (lighting, tokens, …)");

  // G3: hasSurfaceBetween видит промежуточный пол 1 этажа между Подвалом и 2 этажом, а cover:'none' не отменяет перекрытие
  await tokUpper.update({ level: lv.upper, elevation: 10 }, { animate: false });
  const [midSurf] = await tower.createEmbeddedDocuments("Region", [{
    name: "Промежуточный пол 1 эт.",
    levels: [lv.ground],
    elevation: { bottom: 0, top: 10 },
    shapes: [{ type: "rectangle", x: 0, y: 0, width: 1600, height: 1200 }],
    behaviors: [{ name: "Пол", type: "defineSurface", disabled: false, system: { placement: "bottom", move: true, sight: true, light: true, sound: true, occlusion: true } }]
  }]);
  await wait(250);
  ok(L.hasSurfaceBetween(tokCellar, tokUpper, "move", tower),
    "hasSurfaceBetween ловит промежуточное перекрытие 1 этажа на луче Подвал → 2 этаж");
  await midSurf.delete();

  // Undo/Redo для пакетных операций Мастерской
  const { runWithSceneUndo, undoSceneAction, redoSceneAction, getUndoState } =
    await import("/systems/vedmak/module/apps/scene-workshop-undo.mjs");
  const wallsPreUndo = tower.walls.size;
  await runWithSceneUndo(tower, "Тест-стена Undo", ["Wall"], async () => {
    await tower.createEmbeddedDocuments("Wall", [{ c: [50, 50, 150, 50], levels: [lv.ground] }]);
  });
  ok(tower.walls.size === wallsPreUndo + 1 && getUndoState(tower).canUndo, "runWithSceneUndo записал шаг в стек Undo");
  await undoSceneAction(tower);
  await wait(200);
  ok(tower.walls.size === wallsPreUndo && getUndoState(tower).canRedo, "undoSceneAction откатил создание стены");
  await redoSceneAction(tower);
  await wait(200);
  ok(tower.walls.size === wallsPreUndo + 1, "redoSceneAction вернул стену обратно");

  // Фаза 2: парсер W×H из имени файла, калибровка сетки, стандарт Ведьмака, врезка двери 1→3, мини-префаб, щели стен
  const { parseGridFromFilename, applyGridByCells, applyWitcherBattlemapStandard } =
    await import("/systems/vedmak/module/apps/scene-workshop-grid.mjs");
  const { cutOpeningInWall } = await import("/systems/vedmak/module/apps/scene-workshop-presets.mjs");
  const { BUILTIN_MINI_PREFABS, stampMiniPrefab } = await import("/systems/vedmak/module/apps/scene-workshop-brush.mjs");

  const parsedName = parseGridFromFilename("maps/kaer_morhen_30x20.webp");
  ok(parsedName?.cols === 30 && parsedName?.rows === 20, "parseGridFromFilename извлёк 30×20 из имени файла");
  const gridRes = await applyGridByCells(tower, { cols: 16, rows: 12, gridSize: 100 });
  ok(gridRes?.width === 1600 && gridRes?.height === 1200 && tower.grid.size === 100, "applyGridByCells пересчитал сцену 16×12");
  ok(await applyWitcherBattlemapStandard(tower, { fitTexture: false }) && tower.grid.distance === 2 && tower.tokenVision === true,
    "applyWitcherBattlemapStandard применил стандарт Ведьмака (2 м/кл, tokenVision)");

  // Врезка двери в стену (1 сегмент → 3 сегмента с дверью и ПБ укрытия)
  const [longWall] = await tower.createEmbeddedDocuments("Wall", [{ c: [200, 900, 700, 900], levels: [lv.ground] }]);
  const wBeforeCut = tower.walls.size;
  ok(await cutOpeningInWall(tower, longWall, 450, 900, { kind: "door", openingPx: 100 }), "cutOpeningInWall разрезал стену");
  await wait(250);
  ok(!tower.walls.has(longWall.id) && tower.walls.size === wBeforeCut + 2
    && tower.walls.some(w => w.door === 1 && w.getFlag("vedmak", "cover") === "woodWall"),
    "врезка превратила 1 стену в 3 сегмента с дверью и flags.vedmak.cover");

  // Мини-префаб «Костёр» создаёт плитку + источник света
  const tBeforePre = tower.tiles.size, lBeforePre = tower.lights.size;
  await stampMiniPrefab(tower, BUILTIN_MINI_PREFABS[0], 900, 700);
  await wait(250);
  ok(tower.tiles.size === tBeforePre + 1 && tower.lights.size === lBeforePre + 1,
    "stampMiniPrefab «Костёр» одним шагом создал тайл и источник света");

  // Диагностика щелей стен (wallGaps 1–8 px) и авто-сшивание
  const [gapW1, gapW2] = await tower.createEmbeddedDocuments("Wall", [
    { c: [1100, 800, 1200, 800], levels: [lv.ground] },
    { c: [1204, 802, 1300, 800], levels: [lv.ground] }
  ]);
  await wait(200);
  ok(L.auditSceneLevels(tower).some(i => i.id === "wallGaps"), "Диагностика 3.0 обнаружила щель 4.5 px между стенами");
  await L.fixSceneLevelIssue(tower, "wallGaps");
  await wait(250);
  const gw2After = tower.walls.get(gapW2.id);
  ok(gw2After && gw2After.c[0] === 1200 && gw2After.c[1] === 800, "автопочинка wallGaps сшила угол стены (1204,802 → 1200,800)");

  // Фаза 3: Состояния сцены (слепки + пауза календаря), Закладки камеры, Волны подкреплений, Компактный пульт
  const { captureSceneState, applySceneState, isSceneCalendarSynced, deleteSceneState } =
    await import("/systems/vedmak/module/apps/scene-workshop-states.mjs");
  const { saveCameraBookmark, deleteCameraBookmark, getCameraBookmarks, createWaveFromControlled, triggerSceneWave, deleteSceneWave } =
    await import("/systems/vedmak/module/apps/scene-workshop-director.mjs");

  const snapState = await captureSceneState(tower, "Спокойная ночь", { includeObjects: true });
  ok(!!snapState?.id && !!snapState.objects, "captureSceneState снял слепок сцены с объектами");
  await applySceneState(tower, "storm", { pauseCalendar: true, animateMs: 0 });
  await wait(250);
  ok(!isSceneCalendarSynced(tower) && tower.environment.darknessLevel > 0.6,
    "applySceneState применил пресет «Ливень и гроза» и поставил календарь на паузу");
  await deleteSceneState(tower, snapState.id);

  const bm = await saveCameraBookmark(tower, "Главный вход");
  ok(!!bm?.id && getCameraBookmarks(tower).some(b => b.id === bm.id), "saveCameraBookmark сохранил закладку камеры");
  await deleteCameraBookmark(tower, bm.id);

  // Волна засады из выделенного токена
  await tower.view({ level: lv.ground });
  await waitCanvas(tower.id, lv.ground);
  await ui.controls.activate({ control: "tokens" });
  await wait(200);
  canvas.tokens.releaseAll();
  tokGround2.object?.control({ releaseOthers: true });
  await wait(200);
  const wave = await createWaveFromControlled(tower, "Засада тест", { hideNow: true });
  await wait(200);
  ok(!!wave?.id && tower.tokens.get(tokGround2.id).hidden === true, "createWaveFromControlled скрыл врага и записал волну");
  await triggerSceneWave(tower, wave.id, { startCombat: false, pan: false, roar: false });
  await wait(250);
  ok(tower.tokens.get(tokGround2.id).hidden === false, "triggerSceneWave раскрыл врагов волны");
  await deleteSceneWave(tower, wave.id);

  // Компактный пульт режиссёра и новые вкладки в UI Мастерской
  stEl().querySelector('.vd-st-tab[data-tab="map"]')?.click();
  await wait(300);
  ok(!!stEl().querySelector('[data-action="applyStandard"]'), "вкладка «Баттлмапа» отрендерилась без ошибок");
  stEl().querySelector('.vd-st-tab[data-tab="presets"]')?.click();
  await wait(300);
  ok(stEl().querySelectorAll('[data-action="startLightBrush"]').length === 11, "вкладка «Кисть и пресеты» показывает все 11 пресетов света");
  stEl().querySelector('[data-action="toggleCompact"]')?.click();
  await wait(300);
  ok(!!stEl().querySelector(".vd-st-root.vd-st-compact") && !!stEl().querySelector(".vd-st-compact-body"),
    "переключение в «Компактный пульт режиссёра» сработало");
  stEl().querySelector('[data-action="toggleCompact"]')?.click();
  await wait(250);

  // Фаза 4: Опасная зона Двимерита, Рычаг toggleBehavior, Склейка сцен в этажи, .dd2vtt objectWalls + упрощение
  const { buildWitcherHazardRegion, buildLeverTriggerRegion } =
    await import("/systems/vedmak/module/apps/scene-studio-builders.mjs");
  const { mergeScenesIntoLevels } = await import("/systems/vedmak/module/apps/scene-studio-import.mjs");

  const dimReg = await buildWitcherHazardRegion(tower, { presetKey: "dimeritium", levelId: lv.ground });
  ok(!!dimReg && dimReg.flags?.vedmak?.zone?.noMagic === true, "buildWitcherHazardRegion создал зону двимерита (noMagic: true)");
  const targetBeh = dimReg.behaviors?.contents?.[0];
  if (targetBeh) {
    const leverReg = await buildLeverTriggerRegion(tower, { name: "Рычаг двимерита", levelId: lv.ground, targetBehaviorUuid: targetBeh.uuid, action: "disable" });
    ok(!!leverReg && leverReg.behaviors.some(b => b.type === "toggleBehavior"),
      "buildLeverTriggerRegion создал нажимную плиту toggleBehavior");
  }

  const parsedPoly = parseDd2vtt(JSON.stringify({
    resolution: { pixels_per_grid: 100, map_size: { x: 10, y: 10 }, map_origin: { x: 0, y: 0 } },
    line_of_sight: [[{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 5, y: 1 }]],
    objects_line_of_sight: [[{ x: 6, y: 6 }, { x: 7, y: 6 }, { x: 7, y: 7 }, { x: 6, y: 7 }]],
    portals: [],
    lights: []
  }));
  const convPoly = dd2vttToDocuments(parsedPoly, tower, tower.levels.get(lv.ground));
  const limitedWalls = convPoly.walls.filter(w => w.sight === (CONST.EDGE_SENSE_TYPES?.LIMITED ?? 10));
  ok(convPoly.walls.length === 5 && limitedWalls.length === 4,
    `dd2vtt упростил коллинеарную стену 3→1 и замкнул objects_line_of_sight в 4 LIMITED-стены (всего ${convPoly.walls.length})`);

  const lvBeforeMerge = tower.levels.size;
  const mergeRes = await mergeScenesIntoLevels(tower, [originScene.id], { createSurfaces: false });
  await wait(300);
  ok(mergeRes.levels === 1 && tower.levels.size === lvBeforeMerge + 1,
    "mergeScenesIntoLevels склеил отдельную сцену в новый этаж текущей сцены");

  await studio?.close?.();
} finally {
  await game.vedmak.sceneStudio.onion.reset().catch(() => {});
  await foundry.applications.instances.get("vedmak-scene-studio")?.close().catch(() => {});
  if (combat && game.combats.has(combat.id)) await combat.delete().catch(() => {});
  await game.settings.set("vedmak", "combatFollowLevel", origFollow);
  await game.settings.set("vedmak", "sceneLayerBadges", origBadges);
  await game.settings.set("vedmak", "sceneNexusOpen", origNexusOpen);
  if (startViewOrActive(startScene, startActive)) {
    await startViewOrActive(startScene, startActive).view().catch(() => {});
    await wait(600);
  }
  if (startActive && game.scenes.has(startActive.id) && !startActive.active) {
    await startActive.activate().catch(() => {});
  }
  for (const s of [tower, originScene]) if (game.scenes.has(s.id)) await s.delete().catch(() => {});
  for (const a of [heroA, heroB, flyer]) if (game.actors.has(a.id)) await a.delete().catch(() => {});
}

function startViewOrActive(s1, s2) {
  if (s1 && game.scenes.has(s1.id)) return s1;
  if (s2 && game.scenes.has(s2.id)) return s2;
  return null;
}
