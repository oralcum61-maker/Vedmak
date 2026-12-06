// 4.14.0 (PLAN 4.296): биомы vedmak-map 1.7.1, Привал отряда с календарём,
// быстрые действия Экрана ведущего (ОУ/награда, статусы, встреча по биому) и разделка туши с карточки убийства.

const V = game.vedmak;
const CB = V.continent;

/* ---------------- 1. Биомы и державы (vedmak-map 1.7.1) ---------------- */
stepName("continent-bridge 1.7.1");
ok(CB.detectContinentBiome(-4.2, 5.8, "") === "brokilon", "координаты Брокилона → brokilon (не болото)");
ok(CB.detectContinentBiome(3.2, 1.5, "") === "toussaint", "координаты Туссента → toussaint (не горы)");
ok(CB.detectContinentBiome(-4.4, 8.8, "") === "swamp", "координаты Велена → swamp");
ok(CB.detectContinentBiome(9.1, -7.2, "") === "desert", "координаты Кората → desert");
ok(CB.detectContinentBiome(11.4, -1.8, "") === "jungle", "координаты Зеррикании → jungle");
ok(CB.detectContinentBiome(9.3, 8.5, "") === "steppe", "координаты Хакланда → steppe");
ok(CB.detectContinentBiome(-1.4, -16.1, "") === "desert" && CB.detectContinentBiome(-5.0, -17.0, "") === "coast", "Офир и его побережье");
ok(CB.detectContinentBiome(-8.0, 2.8, "") === "coast", "Скеллиге → coast");
ok(CB.socialRegionForRealm("velen") === "north" && CB.socialRegionForRealm("salm") === "nilfgaard" && CB.socialRegionForRealm("attre") === "nilfgaard",
  "новые державы (Велен, Сальм, Аттре) в таблице соцстатуса");
const partyLoc = CB.detectCurrentPartyBiome();
ok(!!partyLoc?.biomeKey && !!partyLoc?.biome?.label, `detectCurrentPartyBiome → ${partyLoc?.biomeKey} (${partyLoc?.biome?.label})`);

/* ---------------- 2. Привал отряда и синхронизация календаря ---------------- */
stepName("привал отряда");
const heroA = await Actor.create({
  name: "Прогон: Герой Привала А", type: "character", folder: folder.id,
  ownership: { default: 3 },
  system: {
    stats: { body: { value: 6 }, will: { value: 6 }, emp: { value: 6 }, int: { value: 6 } },
    skills: { firstAid: { value: 6 }, awareness: { value: 5 } },
    hp: { value: 12 }, sta: { value: 4 },
    toxicity: { value: 45 },
    money: { crowns: 10 },
    improvementPoints: { value: 2, total: 2 }
  }
});
const heroB = await Actor.create({
  name: "Прогон: Герой Привала Б", type: "character", folder: folder.id,
  ownership: { default: 3 },
  system: {
    stats: { body: { value: 5 }, will: { value: 5 } },
    hp: { value: 15 }, sta: { value: 6 },
    money: { crowns: 5 },
    improvementPoints: { value: 0, total: 0 }
  }
});
// Вылеченное крит. ранение с 1 оставшимся днём заживления — должно полностью зажить за ночёвку
await heroA.createEmbeddedDocuments("Item", [{
  name: "Порез плеча (тест)", type: "critWound",
  system: { wound: "crackedJaw", location: "torso", level: "simple", state: "treated", healingDays: 1 }
}]);
const tBefore = game.time.worldTime;
const campRes = await V.camp.execute({
  mode: "night",
  actorUuids: [heroA.uuid, heroB.uuid],
  advanceTime: true,
  careMode: "auto",
  watchUuid: heroA.uuid,
  clearToxicity: true,
  toChat: true
});
await wait(400);
ok(game.time.worldTime >= tBefore + 8 * 3600, `календарь сдвинулся на ≥8 ч (${tBefore} → ${game.time.worldTime})`);
ok(heroA.system.hp.value > 12 && heroA.system.sta.value === heroA.system.sta.max,
  `герой А восстановил ПЗ (${heroA.system.hp.value}) и Вын (${heroA.system.sta.value})`);
ok(heroA.system.toxicity.value === 0, "токсичность сброшена до 0");
ok((heroA.itemTypes.critWound ?? []).length === 0, "вылеченная рана с 1 дн. полностью зажила");
ok(!!campRes?.watchReport && campRes.rows.length === 2, "сводка привала с дозором и двумя героями");

/* ---------------- 3. Экран ведущего: награда/ОУ, статусы, встреча по биому ---------------- */
stepName("экран ведущего");
const rw = await V.gmScreen.grantPartyReward([heroA, heroB], { ip: 3, coins: 25, currency: "crowns", split: true, reason: "Заказ (тест)", toChat: true });
await wait(300);
ok(heroA.system.improvementPoints.value === 5 && heroB.system.improvementPoints.value === 3,
  `ОУ начислены (А: ${heroA.system.improvementPoints.value}, Б: ${heroB.system.improvementPoints.value})`);
ok(heroA.system.money.crowns === 23 && heroB.system.money.crowns === 17,
  `монеты поделены поровну (А: ${heroA.system.money.crowns}, Б: ${heroB.system.money.crowns})`);
ok(rw?.length === 2, "grantPartyReward вернул 2 строки");

const enc = await V.gmScreen.rollBiomeEncounter({ biomeKey: "toussaint", openBuilder: true });
await wait(500);
ok(enc?.entries?.length >= 1 && enc.app?.roster?.size >= 1, `встреча по биому (Туссент): ${enc?.entries?.[0]?.name} ×${enc?.entries?.[0]?.count}`);
await enc?.app?.close?.();

const gs = V.gmScreen.open();
await wait(600);
const stRow = gs.element?.querySelector(`.gs-hero[data-uuid="${heroA.uuid}"]`);
ok(!!gs.element?.querySelector('[data-action="partyCamp"]')
  && !!gs.element?.querySelector('[data-action="grantReward"]')
  && !!gs.element?.querySelector('[data-action="biomeEncounter"]'),
  "в Экране ведущего видны кнопки Привал, Награда / ОУ и Встреча");
ok(!!stRow?.querySelector('[data-action="pickStatus"]'), "у героя в Экране ведущего есть кнопка быстрых состояний");
await gs.close();

/* ---------------- 4. Разделка туши с карточки убийства ---------------- */
stepName("разделка туши с карточки урона");
const monster = await Actor.create({
  name: "Прогон: Утопец-трофей", type: "monster", folder: folder.id,
  system: {
    hp: { value: 5, max: 20 }, armor: 0,
    loot: [
      { name: "Мозг утопца", quantity: "2", uuid: "", taken: false },
      { name: "Кроны", quantity: "12", uuid: "", taken: false }
    ]
  }
});
const mTok = await placeToken(monster, 1400, 1400);
const hTok = await placeToken(heroA, 1300, 1400);
await wait(300);

// Создаём карточку урона и применяем летальный удар по чудовищу
const dmgMsg = await ChatMessage.create({
  speaker: ChatMessage.getSpeaker({ actor: heroA }),
  content: "<p>test</p>",
  flags: {
    vedmak: {
      damage: {
        kind: "damage",
        attacker: { tokenUuid: hTok.uuid, actorUuid: heroA.uuid, name: heroA.name, img: heroA.img },
        target: { tokenUuid: mTok.uuid, actorUuid: monster.uuid, name: monster.name, img: monster.img },
        attackLabel: "Серебряный меч",
        location: "torso", locationLabel: "Туловище", damageType: "slashing", damageTypeLabel: "Рубящий",
        final: 12, nonLethal: false, parts: [{ label: "Урон", value: 12 }], effectiveSp: 0, locMult: 1,
        effects: [], notes: [], applied: false
      }
    }
  }
});
await G.requestApplyDamage(dmgMsg);
await wait(700);
const updatedMsg = game.messages.get(dmgMsg.id);
ok(mTok.actor.system.hp.value <= 0, `чудовище повержено (ПЗ ${mTok.actor.system.hp.value})`);
ok(updatedMsg.flags.vedmak.damage.report?.canHarvest === true && updatedMsg.content.includes('data-vedmak="harvestMonster"'),
  "на карточке убийства появилась кнопка «Разделать / Обыскать»");

const crownsBefore = heroA.system.money.crowns;
const harvestCard = await V.tactics.harvestMonsterLoot(mTok.actor, { targetActor: heroA, noteLine: "Тест разделки" });
await wait(400);
ok(!!harvestCard, "разделка создала карточку трофеев в чате");
ok(heroA.items.some(i => i.name === "Мозг утопца" && i.system.quantity >= 2), "компонент «Мозг утопца ×2» добавлен герою");
ok(heroA.system.money.crowns === crownsBefore + 12, `монеты с туши (+12 кр.) попали в кошелёк героя (${crownsBefore} → ${heroA.system.money.crowns})`);
ok(mTok.actor.system.loot.every(l => l.taken), "вся добыча чудовища отмечена собранной");

// Уборка
await mTok.delete();
await hTok.delete();
await monster.delete();
await heroA.delete();
await heroB.delete();
