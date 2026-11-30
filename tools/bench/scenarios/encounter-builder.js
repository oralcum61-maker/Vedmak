// Конструктор столкновений (module/apps/encounter-builder.mjs): чистая оценка evaluateEncounter,
// окно подбора из бестиария, изменение количества и расстановка жетонов spawnEncounter на активной сцене.
const {
  EncounterBuilder, openEncounterBuilder, evaluateEncounter, spawnEncounter
} = await import("/systems/vedmak/module/apps/encounter-builder.mjs");
const until = async (test, ms = 5000) => { for (let t = 0; t < ms && !test(); t += 100) await wait(100); return test(); };

const scene = canvas?.scene ?? game.scenes.active;
const folderExisted = !!game.folders.find(f => f.type === "Actor" && f.name === "Столкновения");
const actorIdsBefore = new Set(game.actors.map(a => a.id));
let app = null;
let spawnedTokens = [];

try {
  stepName("оценка угрозы (evaluateEncounter)");
  const emptyEv = evaluateEncounter([], 4);
  ok(emptyEv.totalEnemies === 0 && emptyEv.level === "empty", "пустой состав: 0 врагов, level=empty");

  const easyEv = evaluateEncounter([{ count: 2, complexity: "simple", difficulty: "easy", bounty: 25, hp: 20 }], 4);
  ok(easyEv.totalEnemies === 2 && easyEv.totalBounty === 50 && easyEv.verdict === "Лёгкая стычка" && easyEv.counts.simple === 2,
    `лёгкая стычка: ${easyEv.verdict}, награда ${easyEv.totalBounty}`);

  const fairEv = evaluateEncounter([{ count: 4, complexity: "simple", difficulty: "uncommon", bounty: 50, hp: 30 }], 4);
  ok(fairEv.verdict === "Равный бой", `равный бой: ${fairEv.verdict}`);

  const hardEv = evaluateEncounter([{ count: 3, complexity: "medium", difficulty: "hard", bounty: 150, hp: 60 }], 4);
  ok(hardEv.verdict === "Опасная схватка" && hardEv.counts.medium === 3 && hardEv.totalBounty === 450,
    `опасная схватка: ${hardEv.verdict}`);

  const deadlyEv = evaluateEncounter([{ count: 3, complexity: "complex", difficulty: "hard", bounty: 500, hp: 100 }], 4);
  ok(deadlyEv.verdict === "Смертельная угроза" && deadlyEv.counts.complex === 3,
    `смертельная угроза: ${deadlyEv.verdict}`);

  stepName("окно конструктора и подбор существ");
  app = openEncounterBuilder();
  await until(() => app.rendered && app.element?.querySelectorAll(".eb-cat-row").length > 100);
  app.element.querySelector('[data-action="clearEncounter"]')?.click();
  const catRows = [...app.element.querySelectorAll(".eb-cat-row")];
  ok(catRows.length >= 100, `в каталоге конструктора ${catRows.length} существ`);

  // Добавляем 2 разных существа
  const uuid1 = catRows[0].dataset.uuid;
  const uuid2 = catRows[1].dataset.uuid;
  catRows[0].querySelector('[data-action="addCreature"]')?.click();
  catRows[1].querySelector('[data-action="addCreature"]')?.click();
  await until(() => app.roster.size === 2);
  ok(app.roster.size === 2, "в состав добавлены 2 существа");

  // Меняем количество первого существа: 1 → 2
  const incBtn = app.element.querySelector(`.eb-roster-row[data-uuid="${uuid1}"] [data-action="incCreature"]`);
  incBtn?.click();
  await until(() => app.roster.get(uuid1)?.count === 2);
  ok(app.roster.get(uuid1)?.count === 2 && app.roster.get(uuid2)?.count === 1,
    "количество первого существа увеличено до 2");
  ok(app.element.querySelector(".eb-stat-enemies")?.textContent?.trim() === "3",
    "счётчик врагов в сводке обновился до 3");

  stepName("выставление на сцену (spawnEncounter)");
  ok(!!scene, "есть активная сцена для выставления жетонов");
  spawnedTokens = await spawnEncounter(app.entries, { scene, startCombat: false });
  ok(spawnedTokens.length === 3, `создано 3 жетона на сцене (получено ${spawnedTokens.length})`);
  ok(spawnedTokens.every(t => scene.tokens.has(t.id)), "все созданные жетоны присутствуют на сцене");
  const uniquePos = new Set(spawnedTokens.map(t => `${t.x},${t.y}`));
  ok(uniquePos.size === 3, "жетоны расставлены сеткой без наложения друг на друга");
} finally {
  await app?.close();
  if (scene && spawnedTokens.length) {
    const ids = spawnedTokens.map(t => t.id).filter(id => scene.tokens.has(id));
    if (ids.length) await scene.deleteEmbeddedDocuments("Token", ids);
  }
  const createdActors = game.actors.filter(a => !actorIdsBefore.has(a.id));
  for (const a of createdActors) await a.delete();
  if (!folderExisted) {
    const f = game.folders.find(x => x.type === "Actor" && x.name === "Столкновения");
    if (f) await f.delete();
  }
}
