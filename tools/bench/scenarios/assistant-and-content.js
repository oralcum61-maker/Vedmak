// Сценарий 4.288: раса «Низушек» + 6 обывателей («Лорды и земли»), «Чертёж: Клевец», стихия воздуха
// («Книга сказок»), инвалидные коляски, генератор заведений («Покидая Дорогу»), боевой помощник чудовищ
// (HUD «Тактика», бросок знаний с открытием заметок, разделка туши) и мост карты Континента.

const AL = await import("/systems/vedmak/module/crafting/alchemy.mjs");
const INN = await import("/systems/vedmak/module/apps/inn-generator.mjs");
const { TavernApp } = await import("/systems/vedmak/module/apps/tavern-app.mjs");
const TAC = await import("/systems/vedmak/module/combat/tactics.mjs");
const CB = await import("/systems/vedmak/module/map/continent-bridge.mjs");
const INV = await import("/systems/vedmak/module/investigation/investigation.mjs");

const docOf = async (pack, name) => {
  const p = game.packs.get(`vedmak.${pack}`);
  const e = (await p.getIndex()).find(x => x.name === name);
  return e ? (await p.getDocument(e._id)).toObject() : null;
};

/* ---------------- 1. Компендиумы: Низушек, 6 обывателей, Клевец, воздух ---------------- */
stepName("компендиумы: Низушек, обыватели, Клевец, воздух");
const halflingRace = await docOf("races", "Низушек");
ok(!!halflingRace && halflingRace.system.key === "halfling", "в компендиуме рас есть «Низушек» (halfling)");

for (const npcName of [
  "Обыватель: Разбойник",
  "Обыватель: Ремесленник",
  "Обыватель: Преступник",
  "Обыватель: Работник",
  "Обыватель: Чародей",
  "Обыватель: Купец"
]) {
  const npc = await docOf("bestiary", npcName);
  ok(!!npc && npc.items?.length >= 1, `в бестиарии есть «${npcName}» со снаряжением`);
}

const klevec = await docOf("recipes", "Чертёж: Клевец");
ok(!!klevec && klevec.system.result?.name === "Клевец", "восстановлен туссентский «Чертёж: Клевец»");

for (const spellName of ["Акхан Далл", "Шторм Ван Аделаиды"]) {
  const sp = await docOf("magic", spellName);
  ok(sp?.system?.element === "air", `заклинание «${spellName}» имеет стихию air (${sp?.system?.element})`);
}

/* ---------------- 2. Правила расы «Низушек» и инвалидных колясок ---------------- */
stepName("правила: Низушек (алхимия) и инвалидная коляска (криты)");
const hobbit = await Actor.create({ name: "Прогон: Низушек", type: "character", folder: folder.id });
await hobbit.createEmbeddedDocuments("Item", [{ ...halflingRace, _id: undefined }]);
ok(hobbit.system.skills.resistMagic.mod === 5, `Низушек: +5 к Сопротивлению магии (${hobbit.system.skills.resistMagic.mod})`);
ok(hobbit.system.skills.athletics.mod === 1 && hobbit.system.skills.wilderness.mod === 2,
  "Низушек: +1 Атлетика и +2 Выживание в дикой природе");
ok(!!hobbit.system.derived?.social?.level, `Низушек: определён социальный статус (${hobbit.system.derived?.social?.label})`);

const [swallow] = await hobbit.createEmbeddedDocuments("Item", [{
  name: "Тестовая Ласточка Низушка",
  type: "alchemical",
  system: {
    kind: "elixir",
    quantity: 2,
    toxicity: 25,
    durationRounds: 5,
    effect: "Регенерация +3 ПЗ",
    use: { action: "drink", regen: 3 }
  }
}]);
await AL.drink(hobbit, swallow);
await wait(300);
const hobbitBuff = hobbit.effects.find(e => e.flags?.vedmak?.alchemy?.itemName === swallow.name);
ok(!hobbitBuff, "Низушек: ведьмачий эликсир по RAW не создаёт положительного эффекта");
ok(hobbit.items.get(swallow.id)?.system.quantity === 1, "Низушек: порция выпитого эликсира списалась");

// Инвалидная коляска: обнуляет мультипликативные (×¼ от потери ноги) и аддитивные штрафы к Скор, Уклонению и Атлетике
const rider = await Actor.create({
  name: "Прогон: Коляска", type: "character", folder: folder.id,
  "system.stats.spd.base": 8, "system.stats.ref.base": 6, "system.stats.dex.base": 6,
  "system.skills.dodge.value": 4, "system.skills.athletics.value": 4
});
const spd0 = rider.system.stats.spd.effective;
const dodgeBase0 = rider.system.skills.dodge.base;
const athBase0 = rider.system.skills.athletics.base;

await rider.createEmbeddedDocuments("Item", [{
  name: "Потеря ноги",
  type: "critWound",
  system: { wound: "dismemberedLeg", location: "legLeft", state: "treated" }
}]);
ok(rider.system.stats.spd.effective === Math.floor(spd0 * 0.25)
  && rider.system.skills.dodge.base === Math.floor(dodgeBase0 * 0.25)
  && rider.system.skills.athletics.base === Math.floor(athBase0 * 0.25),
  `без коляски потеря ноги даёт ×¼ к Скор/Уклонению/Атлетике (${rider.system.stats.spd.effective}/${rider.system.skills.dodge.base}/${rider.system.skills.athletics.base})`);

const chairSrc = await docOf("gear", "Качественная инвалидная коляска");
const [chair] = await rider.createEmbeddedDocuments("Item", [
  chairSrc
    ? { ...chairSrc, _id: undefined, system: { ...chairSrc.system, equipped: true } }
    : { name: "Качественная инвалидная коляска", type: "gear", system: { equipped: true, quantity: 1 } }
]);
ok(rider.system.stats.spd.effective === spd0
  && rider.system.skills.dodge.base === dodgeBase0
  && rider.system.skills.athletics.base === athBase0,
  `с надетой коляской штрафы ранения к Скор/Уклонению/Атлетике обнулены (${rider.system.stats.spd.effective}/${rider.system.skills.dodge.base}/${rider.system.skills.athletics.base})`);
await chair.update({ "system.equipped": false });

/* ---------------- 3. Генератор заведений («Покидая Дорогу») ---------------- */
stepName("генератор заведений («Покидая Дорогу»)");
const est = await INN.generateEstablishment({ typeKey: "tavern", sizeKey: "medium", bigCity: true });
ok(est.services.length === 6 && !!est.name && !!est.quirk && !!est.visitor,
  `сгенерирована ${est.name} (${est.typeLabel}): 6 служб, причуда и гость`);
const tavernApp = await TavernApp.open();
await wait(300);
tavernApp.element?.querySelector('[data-action="pickGame"][data-game="inn"]')?.click();
await wait(350);
ok(!!tavernApp.element?.querySelector('[data-action="innRoll"]'), "вкладка «Корчма» отображается в окне «Игры в таверне»");
await tavernApp.close();

/* ---------------- 4. Боевой помощник чудовищ (HUD «Тактика», знания, разделка) ---------------- */
stepName("боевой помощник чудовищ: HUD «Тактика», знания и разделка туши");
const griffinSrc = await docOf("bestiary", "Грифон");
const monster = await Actor.create(griffinSrc
  ? { ...griffinSrc, folder: folder.id }
  : {
      name: "Тестовый Грифон", type: "monster", folder: folder.id,
      system: {
        monsterClass: "hybrid",
        hp: { value: 65, max: 65 },
        commonKnowledge: "<p>Крылатый хищник с орлиным клювом.</p>",
        witcherKnowledge: "<p>Сбивается на землю знаком Аард и арбалетом.</p>",
        knowledge: { commonDC: 10, witcherDC: 12 },
        abilities: [{ name: "Размашистый взмах крыльев", description: "Наносит 3d6 урона и сбивает с ног (СЛ 15)." }],
        loot: [{ name: "Перья грифона", quantity: "2d6", taken: false }, { name: "Мутаген из грифона", quantity: "1", taken: false }]
      }
    });
if (!monster.system.abilities?.length || !monster.system.loot?.length) {
  await monster.update({
    "system.abilities": [{ name: "Размашистый взмах крыльев", description: "Наносит 3d6 урона и сбивает с ног (СЛ 15)." }],
    "system.loot": [{ name: "Перья грифона", quantity: "2", taken: false }],
    "system.commonKnowledge": "<p>Опасный гибрид.</p>",
    "system.witcherKnowledge": "<p>Уязвим к маслу против гибридов.</p>",
    "system.knowledge": { commonDC: 10, witcherDC: 12 }
  });
}

const hunter = await Actor.create({
  name: "Прогон: Охотник", type: "character", folder: folder.id,
  "system.stats.int.base": 9, "system.skills.monsterLore.value": 8
});
const prevChar = game.user.character;
await game.user.update({ character: hunter.id });

const tM = await placeToken(monster, 1100, 1100);
const tH = await placeToken(hunter, 1250, 1100);
await game.settings.set("vedmak", "combatHudCollapsed", false);
tM.object.control({ releaseOthers: true });
await wait(650);

const hudRoot = document.querySelector("#vedmak-combat-hud .hm");
const tacChip = hudRoot?.querySelector('.hm-chip.tac[data-action="togglePop"][data-pop="tactics"]');
ok(!!tacChip, "чип «Тактика» отображается в боевом HUD чудовища");
tacChip?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
await wait(450);
const tacPop = document.querySelector("#vedmak-combat-hud .hm-pop.tac");
ok(!!tacPop, "попап боевого помощника «Тактика» открылся");
ok(!!tacPop?.querySelector('[data-action="askMonsterLore"]') && !!tacPop?.querySelector('[data-action="harvestMonster"]'),
  "в попапе «Тактика» есть кнопки «Знания игроков» и «Разделать тушу»");

const abilMsg = await TAC.triggerMonsterAbility(monster, 0);
await wait(300);
ok(!!abilMsg?.flags?.vedmak?.monsterAbility && /vedmak-card ability/.test(abilMsg?.content ?? ""),
  "способность чудовища отправляет тактическую карточку в чат");

// Для проверки знаний выделяем токен охотника, чтобы pickLearnerActor() взял его
tH.object.control({ releaseOthers: true });
const loreMsg = await TAC.promptMonsterKnowledge(monster);
await wait(300);
ok(loreMsg?.content?.includes('data-vedmak="rollMonsterLoreWitcher"'), "запрос знаний отправляет карточку с кнопкой броска");
await surely(async () => {
  const btn = ui.chat.element?.querySelector(`[data-message-id="${loreMsg.id}"] [data-vedmak="rollMonsterLoreWitcher"]`);
  btn?.click();
  await wait(800);
});
ok((monster.system.playerNotes ?? "").includes('data-lore-unlocked="witcher"'),
  "успешная проверка знаний открыла сведения бестиария в playerNotes");

// Разделка туши: гарантируем ненулевой бросок формул добычи и проверяем созданный актёр «Добыча»
const harvestMsg = await surely(() => TAC.harvestMonsterLoot(monster));
await wait(350);
const lootUuid = harvestMsg?.flags?.vedmak?.harvest?.containerUuid;
const lootActor = lootUuid ? await fromUuid(lootUuid) : null;
ok(!!lootActor && lootActor.type === "loot" && lootActor.items.size >= 1,
  `разделка туши создала тайник «${lootActor?.name}» с трофеями (${lootActor?.items.size})`);
ok((monster.system.loot ?? []).every(r => r.taken), "вся добыча чудовища отмечена собранной");
await lootActor?.delete();
await game.user.update({ character: prevChar?.id ?? null });

/* ---------------- 5. Мост карты Континента (continent-bridge.mjs) ---------------- */
stepName("связка с картой Континента (continent-bridge)");
ok(CB.socialRegionForRealm("toussaint") === "nilfgaard"
  && CB.socialRegionForRealm("dol_blathanna") === "dolBlathanna"
  && CB.socialRegionForRealm("skellige") === "skellige"
  && CB.socialRegionForRealm("temeria") === "north",
  "socialRegionForRealm сопоставляет державы Континента территориям социального статуса");

ok(CB.detectContinentBiome(-6.0, 2.2, "brokilon") === "brokilon"
  && CB.detectContinentBiome(10.0, -8.0, "") === "desert",
  "detectContinentBiome определяет биомы Брокилона и пустыни Корат");

const beforeMysteries = INV.mysteries().length;
const createdMystery = await CB.createMysteryFromContract({
  id: "hz_test",
  name: "Прогон: Бес у мельницы",
  skulls: 4,
  client: "Мельник Якуб",
  desc: "Скот гибнет по ночам у старой запруды.",
  gmNotes: "В овраге логово беса.",
  gmOnly: true
});
ok(!!createdMystery && createdMystery.clues.length === 3 && INV.mysteries().length === beforeMysteries + 1,
  "createMysteryFromContract создал расследование с 3 уликами");
await INV.saveMysteries(INV.mysteries().filter(m => m.id !== createdMystery.id));
foundry.applications.instances.get("vedmak-investigation")?.close();

const testTown = await Actor.create({
  name: "Прогон: Поселение на карте",
  type: "settlement",
  folder: folder.id,
  "system.families": 14,
  "system.approval": 7,
  "system.wealth": 12.5
});
const townSum = CB.getSettlementMapSummary(testTown);
ok(townSum?.families === 14 && townSum?.approval === 7 && townSum?.wealth === 12.5,
  "getSettlementMapSummary возвращает живую сводку поселения для карты Континента");
