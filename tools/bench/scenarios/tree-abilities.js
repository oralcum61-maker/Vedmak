// Способности древа: боевая автоматика основной книги (PLAN 4.353) — виды атаки «Двуручник», «Прямо в глаз»,
// «Калечащая рана», «Вихрь»; проверки «Быстрый удар», «Крепче стали», «Тактическое преимущество», «Кровавая рана»,
// «Практическая резня»; постоянные «Ярость» и «Максимальная дистанция».
const T = await import("/systems/vedmak/module/combat/tree-abilities.mjs");
const AC = await import("/systems/vedmak/module/combat/attack/common.mjs");
const AP = await import("/systems/vedmak/module/combat/damage/apply.mjs");
const CM = await import("/systems/vedmak/module/combat/damage/compute.mjs");
const profs = await game.packs.get("vedmak.professions").getDocuments();
const swords = (await game.packs.get("vedmak.weapons").getDocuments()).filter(w => w.system.skill === "swordsmanship" && !w.system.isRanged);
const plainSword = swords.find(w => !(w.system.effects ?? []).some(e => ["armorPiercing", "improvedAP"].includes(e.key))) ?? swords[0];

/** Персонаж с профессией (ключ), способностями нужных уровней и мечом в руках. */
const hero = async (name, key, levels, stats = {}) => {
  const a = await Actor.create({ name: `Прогон: ${name}`, type: "character", folder: folder.id });
  const p = profs.find(x => x.system.key === key).toObject();
  delete p._id;
  for (const b of p.system.branches) for (const ab of b.abilities) if (levels[ab.name] !== undefined) ab.value = levels[ab.name];
  if (levels[p.system.definingSkill.name] !== undefined) p.system.definingSkill.value = levels[p.system.definingSkill.name];
  await a.createEmbeddedDocuments("Item", [p]);
  const s = plainSword.toObject();
  delete s._id;
  s.system.equipped = true;
  const [w] = await a.createEmbeddedDocuments("Item", [s]);
  const upd = { "system.skills.swordsmanship.base": 6, "system.sta.value": 40 };
  for (const [k, v] of Object.entries(stats)) upd[`system.stats.${k}.base`] = v;
  await a.update(upd);
  return { a, w };
};
const abilityIndex = (actor, name) => {
  const br = actor.system.profession.system.branches;
  for (let b = 0; b < br.length; b++) for (let i = 0; i < br[b].abilities.length; i++) if (br[b].abilities[i].name === name) return [b, i];
  return null;
};
const target = async (name, x, stats = {}) => {
  const a = await Actor.create({ name: `Прогон: ${name}`, type: "character", folder: folder.id });
  const upd = { "system.hp.value": 40 };
  for (const [k, v] of Object.entries(stats)) upd[`system.stats.${k}.base`] = v;
  await a.update(upd);
  const tok = await placeToken(a, x, 1000);
  // Враг — другой стороны: союзников способности по площади не задевают
  await tok.update({ disposition: -1 });
  return { a, tok, info: C.targetInfo(tok) };
};
const pickTarget = tok => { for (const t of [...game.user.targets]) t.setTarget(false, { releaseOthers: false }); tok?.object?.setTarget(true, { releaseOthers: true }); };

stepName("Двуручник");
const war = await hero("Воин", "warrior", { "Двуручник": 5, "Тактическое преимущество": 8, "Максимальная дистанция": 5, "Крепче стали": 6 }, { body: 8, int: 9 });
const warTok = await placeToken(war.a, 1000, 1000);
const foe = await target("противник", 1100, { dex: 1, ref: 1, body: 2 });
let src = AC.describeSource(war.a, { kind: "weapon", itemId: war.w.id });
ok(!!src.types.treeTwoHand && src.types.treeTwoHand.damage === 2 && src.types.treeTwoHand.staCost === 10,
  "у Воина в окне атаки — вид «Двуручник» (×2, 10 Вын)");
let sta = war.a.system.sta.value;
let card = await A.attack(war.a, { kind: "weapon", itemId: war.w.id }, { skipDialog: true, attackType: "treeTwoHand", targets: [foe.info] });
let atk = card.flags.vedmak.attack;
ok(war.a.system.sta.value === sta - 10, `Двуручник тратит 10 Вын (${sta} → ${war.a.system.sta.value})`);
ok(atk.damageMult === 2 && (atk.weapon.effects ?? []).some(e => e.key === "armorPiercing"), "урон ×2, атака пробивает броню");
ok(atk.roll.parts.some(p => p.label === "Двуручник" && p.value === 5) && atk.roll.parts.some(p => p.label === "Телосложение"),
  "бросок — Тел + Двуручник, не навык оружия");
const sm = await hero("Мастер меча", "swordmaster", { "Двуручник": 4 });
src = AC.describeSource(sm.a, { kind: "weapon", itemId: sm.w.id });
ok(src.types.treeTwoHand?.damage === 3, "у Мастера меча «Двуручник» — сильная атака ×3");

stepName("Тактическое преимущество и Максимальная дистанция");
pickTarget(foe.tok);
let [b, i] = abilityIndex(war.a, "Тактическое преимущество");
card = await war.a.rollAbility(b, i, { skipDialog: true });
const tac = war.a.effects.find(e => e.flags?.vedmak?.tactical);
ok(!!tac && tac.flags.vedmak.tactical.ids.includes(foe.tok.actor.uuid), "Тактическое преимущество: противник с Лвк 1 — в списке");
ok(T.treeAttackParts(war.a, foe.tok.actor).some(p => p.value === 3) && T.treeDefenseParts(war.a, foe.tok.actor).some(p => p.value === 3),
  "+3 к атаке и к защите против него");
ok(T.treeAttackParts(war.a, null, { isRanged: true, bandMod: -4 }).some(p => p.label === "Максимальная дистанция" && p.value === 2),
  "Максимальная дистанция 5: штраф дистанции −4 меньше на 2");

stepName("Крепче стали");
await war.a.update({ "system.hp.value": 5 });
let rep = await AP.applyDamageToActor(war.a, { final: 9, location: "torso", nonLethal: false, blockable: true, ablate: 0, penetrated: false, crit: null, effects: [], staLoss: 0, stunSave: false, wear: [] });
ok(rep.steelSave?.dc === 8 && !rep.deathSave, `ПЗ −4: вместо испытания против смерти — Крепче стали СЛ ${rep.steelSave?.dc}`);
let steelOk = false;
for (let k = 0; k < 4 && !steelOk; k++) {
  await war.a.rollDefining({ skipDialog: true });
  steelOk = war.a.system.fx.steelWill > 0;
}
ok(steelOk && !war.a.system.derived.dying && war.a.system.derived.wounded, "успех: не при смерти, а ниже порога ранения");
rep = await AP.applyDamageToActor(war.a, { final: 2, location: "torso", nonLethal: false, blockable: true, ablate: 0, penetrated: false, crit: null, effects: [], staLoss: 0, stunSave: false, wear: [] });
ok(rep.steelSave?.dc === 12 && !(war.a.system.fx.steelWill > 0), "новый урон — снова проверка (СЛ 12), прежний успех снят");

stepName("Прямо в глаз");
const crim = await hero("Преступник", "criminal", { "Прямо в глаз": 4 }, { dex: 9 });
await placeToken(crim.a, 1000, 1200);
const eyeT = await target("глаз", 1100, { dex: 1, ref: 1 });
await eyeT.tok.update({ y: 1200 });
card = await A.attack(crim.a, { kind: "weapon", itemId: crim.w.id }, { skipDialog: true, attackType: "treeEye", mod: 30, targets: [eyeT.info] });
atk = card.flags.vedmak.attack;
ok(atk.damageFormula === "2d6" && atk.hitStatus === "blind" && atk.hitStatusRounds === 4 && atk.tree?.plain, "2d6, ослепление на 4 р., без модификаторов");
await D.defend(card, eyeT.info, "dodge", { skipDialog: true });
let def = lastMine();
ok(def.flags.vedmak.defense.hit, "попадание");
await C.asGM("setStatus", { uuid: eyeT.info.tokenUuid ?? eyeT.info.actorUuid, status: "blind", active: true, messageId: def.id });
const blind = eyeT.tok.actor.effects.find(e => e.statuses.has("blind"));
// Вне боя раунды становятся временем мира (magic/timed.mjs): 4 раунда — 4 × CONFIG.time.roundTime секунд
const blindSec = 4 * (CONFIG.time.roundTime || 3);
ok(blind?.flags?.vedmak?.statusRounds === 4 || blind?.duration?.value === blindSec,
  `ослеплён на 4 раунда (раундов ${blind?.flags?.vedmak?.statusRounds}, срок ${blind?.duration?.value} с)`);
const dm = await CM.computeDamage({ attack: { ...def.flags.vedmak.defense.attack, damageFormula: "6", damageMult: 1, damageMod: 0 }, target: eyeT.tok.actor, location: "head" });
ok(dm.final === 6, `в голову — без множителя ×3 (${dm.final})`);

stepName("Калечащая рана");
const med = await hero("Медик", "medic", { "Калечащая рана": 6, "Кровавая рана": 8, "Практическая резня": 8 }, { int: 10 });
await placeToken(med.a, 1000, 1400);
const cripT = await target("калека", 1100, { dex: 1, ref: 6, body: 2 });
await cripT.tok.update({ y: 1400 });
card = await A.attack(med.a, { kind: "weapon", itemId: med.w.id }, { skipDialog: true, attackType: "treeCripple_ref", mod: 30, targets: [cripT.info] });
ok(card.flags.vedmak.attack.roll.parts.some(p => p.label === "Калечащая рана" && p.value === 6), "бросок — Инт + Калечащая рана −6");
await D.defend(card, cripT.info, "dodge", { skipDialog: true });
def = lastMine();
const cr = def.flags.vedmak.defense.treeCripple;
ok(cr?.stat === "ref" && cr.amount === Math.floor(def.flags.vedmak.defense.margin / 3) && cr.amount > 0, `Реа −${cr?.amount} (сверх защиты ${def.flags.vedmak.defense.margin})`);
const refBefore = cripT.tok.actor.system.stats.ref.effective;
await C.asGM("treeCripple", { messageId: def.id });
ok(cripT.tok.actor.system.stats.ref.effective === Math.max(0, refBefore - cr.amount), `Реа цели ${refBefore} → ${cripT.tok.actor.system.stats.ref.effective}`);

stepName("Кровавая рана и Практическая резня");
pickTarget(cripT.tok);
[b, i] = abilityIndex(med.a, "Кровавая рана");
let bloodyMsg = null;
for (let k = 0; k < 4 && !bloodyMsg; k++) {
  const m = await med.a.rollAbility(b, i, { skipDialog: true });
  if (m?.flags?.vedmak?.tree?.key === "bloody") bloodyMsg = m;
}
ok(!!bloodyMsg, "успешная Кровавая рана — кнопка кровотечения");
if (bloodyMsg) {
  const tr = bloodyMsg.flags.vedmak.tree;
  await C.asGM("treeApply", { messageId: bloodyMsg.id });
  const ta = cripT.tok.actor;
  ok(ta.statuses.has("bleeding") && T.bleedPerTurn(ta) === tr.rate && T.bleedStopDc(ta, 15) === Math.max(15, tr.dc),
    `кровотечение ${tr.rate} за раунд, остановить — СЛ ${tr.dc}`);
}
[b, i] = abilityIndex(med.a, "Практическая резня");
let butch = null;
for (let k = 0; k < 4 && !butch; k++) {
  const m = await med.a.rollAbility(b, i, { skipDialog: true });
  if (m?.flags?.vedmak?.tree?.key === "butchery") butch = m;
}
if (butch) await C.asGM("treeApply", { messageId: butch.id });
ok(cripT.tok.actor.effects.some(e => e.flags?.vedmak?.slowHealing?.mult === 2), "Практическая резня: раны цели заживают вдвое медленнее");

stepName("Быстрый удар, Вихрь, Ярость");
const wit = await hero("Ведьмак", "witcher", { "Быстрый удар": 8, "Вихрь": 7, "Ярость": 3 }, { ref: 10 });
await placeToken(wit.a, 1000, 1600);
const wT = await target("вихрь", 1100, { ref: 1, dex: 1 });
await wT.tok.update({ y: 1600 });
pickTarget(wT.tok);
[b, i] = abilityIndex(wit.a, "Быстрый удар");
sta = wit.a.system.sta.value;
let quick = null;
for (let k = 0; k < 4 && !quick; k++) {
  const m = await wit.a.rollAbility(b, i, { skipDialog: true });
  if (m?.flags?.vedmak?.tree?.key === "quickStrike") quick = m;
}
ok(!!quick && wit.a.system.sta.value <= sta - 5, "Быстрый удар: 5 Вын, успех — кнопка ещё одной атаки");
[b, i] = abilityIndex(wit.a, "Вихрь");
card = await wit.a.rollAbility(b, i, { skipDialog: true });
ok(!!T.whirlEffect(wit.a), "Вихрь идёт — эффект на ведьмаке");
ok(card?.flags?.vedmak?.attack?.attackType === "treeWhirl" && card.flags.vedmak.attack.targets.some(t => t.actorUuid === wT.tok.actor.uuid),
  "проверка Вихря — атака по противнику в досягаемости");
const lines = T.treeStartOfTurn(wit.a, []);
ok(lines.some(l => /Вихрь/.test(l)), "в начале хода — строка и кнопки Вихря");
await AP.applyDamageToActor(wit.a, { final: 3, location: "torso", nonLethal: false, blockable: true, ablate: 0, penetrated: false, crit: null, effects: [], staLoss: 0, stunSave: false, wear: [] });
ok(!T.whirlEffect(wit.a), "полученный удар прерывает Вихрь");
await wit.a.toggleStatusEffect("poisoned", { active: true });
card = await A.attack(wit.a, { kind: "weapon", itemId: wit.w.id }, { skipDialog: true, attackType: "fast", targets: [wT.info] });
ok(/\+ 3$/.test(card.flags.vedmak.attack.damageFormula), `Ярость: отравленный ведьмак +3 к урону (${card.flags.vedmak.attack.damageFormula})`);
pickTarget(null);
