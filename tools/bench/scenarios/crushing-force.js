// «Сокрушающая сила» чудовищ (стр. 299, 305): удар кулаками не парируют, износ щита и оружия ×2, разрушающий урон
// броне ×2 (аудит корника, PLAN 4.305).
const MT = await import("/systems/vedmak/module/combat/monster-traits.mjs");
const DEF = await import("/systems/vedmak/module/combat/defense.mjs");
const bestiary = game.packs.get("vedmak.bestiary");
const bIdx = await bestiary.getIndex();
const fromBestiary = async re => { const e = bIdx.find(x => re.test(x.name)); return e ? (await bestiary.getDocument(e._id)).toObject() : null; };

stepName("признак");
const troll = await Actor.create({ ...(await fromBestiary(/^Ледяной тролль$/)), folder: folder.id });
const tr = MT.monsterTraits(troll).crushing;
ok(tr?.fists === true && tr.noBlock === false, "у ледяного тролля — сокрушающая сила кулаками");
const fists = A.attackSources(troll).find(s => /кулак/i.test(s.item?.name ?? s.label ?? ""));
ok(!!fists, "у тролля есть «Кулаки»");
ok(MT.crushingAttack(troll, fists)?.noParry === true, "удар кулаками — сокрушающий");
const sylvan = await Actor.create({ ...(await fromBestiary(/^Сильван$/)), folder: folder.id });
ok(MT.monsterTraits(sylvan).crushing?.noBlock === true, "у сильвана — нельзя блокировать, а не парировать");

stepName("защита");
const fighter = await Actor.create({ name: "Прогон: мечник", type: "character", folder: folder.id });
await fighter.update({ "system.skills.swordsmanship.base": 6, "system.stats.ref.base": 6, "system.stats.dex.base": 6 });
const sword = (await game.packs.get("vedmak.weapons").getDocuments()).find(w => w.system.skill === "swordsmanship" && (w.system.reliability?.max ?? 0) >= 5).toObject();
const [blade] = await fighter.createEmbeddedDocuments("Item", [{ ...sword, _id: undefined, system: { ...sword.system, equipped: true } }]);
const fTok = await placeToken(fighter, 1000, 1000);
await placeToken(troll, 1100, 1000);
const src = { kind: "weapon", itemId: fists.item.id };
const atk = await A.attack(troll, src, { skipDialog: true, attackType: "single", mod: 6, targets: [C.targetInfo(fTok)] });
ok(atk.flags.vedmak.attack.crushing?.noParry === true, "признак сокрушающей силы — в данных атаки");
ok(DEF.bestDefense(fighter, atk.flags.vedmak.attack) !== "parry", "автозащита не выбирает парирование");
const before = game.messages.contents.length;
await D.defend(atk, C.targetInfo(fTok), "parry", { skipDialog: true });
ok(game.messages.contents.length === before, "парирование сокрушающего удара не бросается");

stepName("износ");
const relBefore = blade._source.system.reliability.value;
let blocked = false;
for (let i = 0; i < 6 && !blocked; i++) {
  const a = await A.attack(troll, src, { skipDialog: true, attackType: "single", mod: -30, targets: [C.targetInfo(fTok)] });
  await D.defend(a, C.targetInfo(fTok), "block", { skipDialog: true });
  const d = lastMine().flags.vedmak?.defense;
  if (d && !d.canDamage) blocked = true;
}
ok(blocked, "блок слабого удара тролля удался");
ok(blade._source.system.reliability.value === relBefore - 2, `блок сокрушающего удара снял 2 надёжности (${relBefore} → ${blade._source.system.reliability.value})`);
ok(/Сокрушающая сила: двойной износ/.test(lastMine().content), "в карточке защиты — строка о двойном износе");

stepName("броня");
const dmg = await import("/systems/vedmak/module/combat/damage/compute.mjs");
const fake = { ...atk.flags.vedmak.attack, damageFormula: "1", damageMult: 1, damageMod: 0 };
const res = await dmg.computeDamage({ attack: fake, target: fighter, location: "torso" });
ok(res.ablate % 2 === 0, `разрушающий урон броне удвоен (${res.ablate})`);
