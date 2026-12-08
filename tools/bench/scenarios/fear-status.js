// Состояние «Страх» (Ужас): регистрация статуса, −3 к атакам против источника, проверка Храбрости в начале хода и иммунитет.
const ST = await import("/systems/vedmak/module/combat/statuses.mjs");
const SAVES = await import("/systems/vedmak/module/combat/saves.mjs");
const B = await import("/systems/vedmak/module/magic/buffs.mjs");
const SA = await import("/systems/vedmak/module/config/spell-auto.mjs");
const { immuneStatuses } = await import("/systems/vedmak/module/crafting/alchemy-triggers.mjs");

const hero = await Actor.create({
  name: "Прогон: герой (страх)", type: "character", folder: folder.id,
  "system.stats.ref.base": 7, "system.stats.will.base": 6, "system.skills.swordsmanship.value": 5, "system.skills.courage.value": 4
});
const dagger = (await game.packs.get("vedmak.weapons").getDocuments()).find(w => w.name === "Кинжал").toObject();
const [blade] = await hero.createEmbeddedDocuments("Item", [{ ...dagger, _id: undefined, system: { ...dagger.system, equipped: true } }]);
const hTok = await placeToken(hero, 1000, 1000);

const monster = await Actor.create({ name: "Прогон: чудовище (источник страха)", type: "monster", folder: folder.id });
const mTok = await placeToken(monster, 1100, 1000);

const other = await Actor.create({ name: "Прогон: другой враг", type: "monster", folder: folder.id });
const oTok = await placeToken(other, 1200, 1000);

let combat = null;
try {
  stepName("статус в CONFIG.statusEffects");
  const entry = CONFIG.statusEffects.find(s => s.id === "frightened");
  ok(!!entry && entry.img === "systems/vedmak/assets/icons/status-frightened.svg", `статус frightened зарегистрирован (${entry?.name}, ${entry?.img})`);
  ok(!!ST.STATUS_HINTS.frightened, "у статуса есть подсказка STATUS_HINTS.frightened");

  stepName("штраф −3 к атаке против источника страха");
  await G.applyStatus(hero, "frightened", 3);
  const fearEff = ST.fearEffect(hero);
  ok(!!fearEff, "статус «Страх» наложен на героя");
  await fearEff.update({ "flags.vedmak.fearSource": monster.uuid, "flags.vedmak.fearDc": 16 });
  ok(ST.isFrightenedOf(hero, monster) && !ST.isFrightenedOf(hero, other),
    "isFrightenedOf различает источник страха и другую цель");

  const atkSource = await A.attack(hero, { kind: "weapon", itemId: blade.id }, {
    skipDialog: true, attackType: "fast", targets: [C.targetInfo(mTok)]
  });
  ok(atkSource.flags.vedmak.attack.roll.parts.some(p => /Страх/.test(p.label) && p.value === -3),
    "атака по источнику страха при skipDialog идёт со штрафом −3");

  const atkOther = await A.attack(hero, { kind: "weapon", itemId: blade.id }, {
    skipDialog: true, attackType: "fast", targets: [C.targetInfo(oTok)]
  });
  ok(!atkOther.flags.vedmak.attack.roll.parts.some(p => /Страх/.test(p.label)),
    "атака по другой цели не получает штрафа от страха перед чудовищем");

  stepName("начало хода и снятие проверкой Храбрости");
  combat = await Combat.create({ scene: sc.id });
  await combat.createEmbeddedDocuments("Combatant", [
    { tokenId: hTok.id, actorId: hero.id, initiative: 20 },
    { tokenId: mTok.id, actorId: monster.id, initiative: 10 }
  ]);
  await combat.startCombat();
  await wait(800);

  const turnCard = game.messages.contents.findLast(m => m.flags.vedmak?.turn?.actorUuid === hero.uuid);
  ok(!!turnCard && /Страх/.test(turnCard.content), "карточка начала хода напоминает о Страхе");
  ok(!!turnCard && /data-vedmak="fearSave"/.test(turnCard.content) && /Храбрость СЛ 16/.test(turnCard.content),
    "в карточке начала хода есть кнопка проверки Храбрости с нужной СЛ");

  const saveRes = await surely(() => SAVES.rollFearSave(hero, { skipDialog: true }));
  ok(saveRes?.success === true && !hero.statuses.has("frightened"),
    "успешная проверка Храбрости снимает статус «Страх»");

  stepName("иммунитет от «Храбрости Фрейи»");
  await B.applyBuff(hero, B.buffData({ name: "Храбрость Фрейи", img: "", id: "freya" }, hero, SA.spellAuto("Храбрость Фрейи").self, {}));
  ok(immuneStatuses(hero).has("frightened"), "«Храбрость Фрейи» даёт иммунитет к статусу frightened");
} finally {
  if (combat) await combat.delete().catch(() => {});
}
