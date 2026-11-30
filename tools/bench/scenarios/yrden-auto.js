// Ирден (замедление, материализация бесплотных, ослабление «Покрова») и вход в опасную зону посреди раунда.
const Z = await import("/systems/vedmak/module/combat/zones.mjs");
const MT = await import("/systems/vedmak/module/combat/monster-traits.mjs");
const ST = await import("/systems/vedmak/module/combat/statuses.mjs");
const M = await import("/systems/vedmak/module/magic/cast.mjs");
const B = await import("/systems/vedmak/module/magic/buffs.mjs");
const SA = await import("/systems/vedmak/module/config/spell-auto.mjs");
const { zoneAuraFor } = await import("/systems/vedmak/module/config/magic.mjs");

const magicPack = game.packs.get("vedmak.magic");
const mIdx = await magicPack.getIndex();
const magicDoc = async name => {
  const e = mIdx.find(x => x.name === name);
  return e ? (await magicPack.getDocument(e._id)).toObject() : null;
};
const bestiary = game.packs.get("vedmak.bestiary");
const bIdx = await bestiary.getIndex();
const fromBestiary = async re => {
  const e = bIdx.find(x => re.test(x.name));
  return e ? (await bestiary.getDocument(e._id)).toObject() : null;
};
const sum = parts => parts.reduce((s, p) => s + p.value, 0);
const waitFor = async (fn, ms = 3000) => {
  for (let i = 0; i < ms / 100; i++) {
    const v = fn();
    if (v) return v;
    await wait(100);
  }
  return fn();
};

const witcher = await Actor.create({
  name: "Прогон: ведьмак (Ирден)", type: "character", folder: folder.id,
  "system.stats.will.base": 8, "system.bonus.vigor": 5, "system.sta.value": 40, "system.sta.max": 40
});
const trapSrc = await magicDoc("Магическая ловушка");
const [trapItem] = await witcher.createEmbeddedDocuments("Item", [{ ...trapSrc, _id: undefined }]);
const wTok = await placeToken(witcher, 800, 1000);

const wraith = await Actor.create({ ...(await fromBestiary(/^Полуденница/)), folder: folder.id });
const rTok = await placeToken(wraith, 1000, 1000);

const mage = await Actor.create({
  name: "Прогон: маг в Покрове", type: "character", folder: folder.id,
  "system.stats.ref.base": 6, "system.stats.spd.base": 6
});
const mTok = await placeToken(mage, 1800, 1000);

let combat = null;
const regions = [];
try {
  stepName("Ирден: замедление и материализация при входе (updateToken)");
  const spd0 = wraith.system.stats.spd.effective;
  const ref0 = wraith.system.stats.ref.effective;
  ok(MT.isIncorporeal(wraith), "полуденница вне Ирдена бесплотна");

  const yrden = await Z.createZone(
    { type: "circle", x: 1400, y: 1000, radius: 150 },
    { name: "Ирден", actor: witcher, itemName: "Ирден", duration: { rounds: 5 },
      extra: { aura: { ...zoneAuraFor("Ирден"), value: 3 } } }
  );
  regions.push(yrden);
  await wait(300);
  ok(!wraith.effects.some(e => e.flags?.vedmak?.zoneAura === yrden.id), "вне круга ауры Ирдена нет");

  // Перемещение внутрь круга через updateToken
  await rTok.update({ x: 1350, y: 950 });
  const inYrden = await waitFor(() => wraith.effects.some(e => e.flags?.vedmak?.zoneAura === yrden.id));
  ok(inYrden, "при входе токена в Ирден накладывается активный эффект ауры");
  ok(wraith.system.stats.spd.effective === spd0 - 3 && wraith.system.stats.ref.effective === ref0 - 3,
    `Ирден (3 Вын) снизил Скор ${spd0}→${wraith.system.stats.spd.effective} и Реа ${ref0}→${wraith.system.stats.ref.effective}`);
  ok(!MT.isIncorporeal(wraith), "в круге Ирдена бесплотная полуденница материальна");

  // Выход из круга — эффект снимается сам
  await rTok.update({ x: 1000, y: 1000 });
  const leftYrden = await waitFor(() => !wraith.effects.some(e => e.flags?.vedmak?.zoneAura === yrden.id));
  ok(leftYrden && wraith.system.stats.spd.effective === spd0 && wraith.system.stats.ref.effective === ref0,
    "при выходе из круга штраф Ирдена снимается");
  ok(MT.isIncorporeal(wraith), "вне круга полуденница снова бесплотна");

  // Удаление зоны снимает эффект с тех, кто внутри
  await rTok.update({ x: 1350, y: 950 });
  await waitFor(() => wraith.effects.some(e => e.flags?.vedmak?.zoneAura === yrden.id));
  await Z.removeZones([yrden]);
  const clearedOnDelete = await waitFor(() => !wraith.effects.some(e => e.flags?.vedmak?.zoneAura === yrden.id));
  ok(clearedOnDelete && wraith.system.stats.spd.effective === spd0, "удаление зоны Ирдена снимает замедление");

  stepName("Покров слабеет в круге Ирдена");
  await B.applyBuff(mage, B.buffData({ name: "Покров", img: "", id: "shroud" }, mage, SA.spellAuto("Покров").self, {}));
  ok(sum(ST.statusRollMods(mage, "attack").filter(p => /Покров/.test(p.label))) === 5, "вне Ирдена «Покров» даёт +5 к атаке");
  ok(sum(ST.statusRollMods(mage, "defense").filter(p => /Покров/.test(p.label))) === 5, "вне Ирдена «Покров» даёт +5 к защите");

  const yrden2 = await Z.createZone(
    { type: "circle", x: 1850, y: 1050, radius: 150 },
    { name: "Ирден", actor: witcher, itemName: "Ирден", duration: { rounds: 5 },
      extra: { aura: { ...zoneAuraFor("Ирден"), value: 2 } } }
  );
  regions.push(yrden2);
  await waitFor(() => mage.effects.some(e => e.flags?.vedmak?.zoneAura === yrden2.id));
  ok(sum(ST.statusRollMods(mage, "attack").filter(p => /Покров/.test(p.label))) === 3, "в Ирдене «Покров» даёт +3 к атаке");
  ok(sum(ST.statusRollMods(mage, "defense").filter(p => /Покров/.test(p.label))) === 3, "в Ирдене «Покров» даёт +3 к защите");
  ok(sum(ST.statusRollMods(mage, "skill", { skill: "stealth" }).filter(p => /Покров/.test(p.label))) === -5,
    "в Ирдене «Покров» урезает Скрытность на −5");
  await Z.removeZones([yrden2]);
  await waitFor(() => !mage.effects.some(e => e.flags?.vedmak?.zoneAura === yrden2.id));

  stepName("вход в опасную зону посреди раунда (раз за раунд)");
  combat = await Combat.create({ scene: sc.id });
  await combat.createEmbeddedDocuments("Combatant", [
    { tokenId: wTok.id, actorId: witcher.id, initiative: 15 },
    { tokenId: rTok.id, actorId: wraith.id, initiative: 10 }
  ]);
  await combat.startCombat();
  await M.castSpell(witcher, trapItem, { skipDialog: true, cost: 3, targets: [] });
  await wait(300);

  const trapZone = await Z.createZone(
    { type: "circle", x: 1400, y: 1400, radius: 150 },
    { name: trapItem.name, actor: witcher, itemName: trapItem.name, duration: { rounds: 3 },
      extra: { itemId: trapItem.id, repeat: true } }
  );
  regions.push(trapZone);

  const repeatCards = () => game.messages.contents.filter(m => mine(m) && m.flags.vedmak?.cast?.repeat && m.flags.vedmak.cast.itemId === trapItem.id);
  const beforeCount = repeatCards().length;
  await rTok.update({ x: 1350, y: 1350 });
  await waitFor(() => repeatCards().length > beforeCount);
  ok(repeatCards().length === beforeCount + 1, "вход в «Магическую ловушку» посреди раунда создаёт карточку удара зоны");

  // Вышел и снова вошёл в том же раунде — повтора нет
  await rTok.update({ x: 1000, y: 1000 });
  await wait(250);
  await rTok.update({ x: 1350, y: 1350 });
  await wait(500);
  ok(repeatCards().length === beforeCount + 1, "повторный вход в том же раунде не бьёт второй раз");
} finally {
  if (combat) await combat.delete().catch(() => {});
  await Z.removeZones(regions).catch(() => {});
}
