// Способности древа: небоевые проверки и ситуационные прибавки галочками в окне броска (PLAN 4.356).
const T = await import("/systems/vedmak/module/combat/tree-abilities.mjs");
const AP = await import("/systems/vedmak/module/combat/damage/apply.mjs");
const profs = await game.packs.get("vedmak.professions").getDocuments();

const hero = async (name, key, levels, stats = {}) => {
  const a = await Actor.create({ name: `Прогон: ${name}`, type: "character", folder: folder.id });
  const p = profs.find(x => x.system.key === key).toObject();
  delete p._id;
  for (const b of p.system.branches) for (const ab of b.abilities) if (levels[ab.name] !== undefined) ab.value = levels[ab.name];
  if (levels[p.system.definingSkill.name] !== undefined) p.system.definingSkill.value = levels[p.system.definingSkill.name];
  await a.createEmbeddedDocuments("Item", [p]);
  const upd = {};
  for (const [k, v] of Object.entries(stats)) upd[`system.stats.${k}.base`] = v;
  if (Object.keys(upd).length) await a.update(upd);
  return a;
};
const idx = (actor, name) => {
  const br = actor.system.profession.system.branches;
  for (let b = 0; b < br.length; b++) for (let i = 0; i < br[b].abilities.length; i++) if (br[b].abilities[i].name === name) return [b, i];
  return null;
};
const roll = async (actor, name, tries = 4, done = () => true) => {
  const [b, i] = idx(actor, name);
  let m = null;
  for (let k = 0; k < tries; k++) { m = await actor.rollAbility(b, i, { skipDialog: true }); if (done(m)) break; }
  return m;
};

stepName("Постоянные прибавки галочками");
const war = await hero("Ищейка", "warrior", { "Ищейка": 5 });
const opt = T.treeSkillOptions(war, "wilderness").find(o => /Ищейка/.test(o.label));
ok(opt?.value === 5 && !opt.checked, "Ищейка: +5 к Выживанию галочкой «при выслеживании» (не отмечена сама)");
const brb = await hero("Гладиатор", "barbarian", { "Честь и Слава": 6 });
const cg = T.treeSkillOptions(brb, "resistCoercion").find(o => o.label === "Честь и Слава");
ok(cg?.value === 3 && cg.checked, "Честь и Слава: +3 к Сопротивлению убеждению, отмечена сама");
const merc = await hero("Наёмник", "mercenary-leo", { "Солдатская выдержка": 4 });
const plain = await Actor.create({ name: "Прогон: просто", type: "character", folder: folder.id });
ok(merc.system.sta.max === plain.system.sta.max + 4, `Солдатская выдержка 4: Вын +4 (${merc.system.sta.max} против ${plain.system.sta.max})`);

stepName("Бард");
const bard = await hero("Бард", "bard", { "Уличное выступление": 8, "Сойти за своего": 8, "Подколка": 8, "Заворожить публику": 8 }, { emp: 10, int: 10 });
await bard.update({ "system.money.crowns": 0 });
const bardTok = await placeToken(bard, 1000, 2600);
const m1 = await bard.rollDefining({ skipDialog: true });
ok((bard.system.money.crowns ?? 0) > 0 || (m1?.flags?.vedmak?.check?.total ?? 0) < 0, `Уличное выступление: заработок в кошельке (${bard.system.money.crowns} крон)`);
await roll(bard, "Сойти за своего", 4, () => bard.effects.some(e => e.name === "Свой среди местных"));
ok(T.treeSkillOptions(bard, "charisma").some(o => /Свой: с местными/.test(o.label) && o.value === 2), "Сойти за своего: +2 к Харизме галочкой «с местными»");
const mark = await Actor.create({ name: "Прогон: зритель", type: "character", folder: folder.id });
await mark.update({ "system.stats.will.base": 1 });
const markTok = await placeToken(mark, 1100, 2600);
await markTok.update({ disposition: -1 });
markTok.object?.setTarget(true, { releaseOthers: true });
let taunt = await roll(bard, "Подколка", 4, m => m?.flags?.vedmak?.tree?.key === "taunt");
if (taunt?.flags?.vedmak?.tree) await C.asGM("treeApply", { messageId: taunt.id });
const te = markTok.actor.effects.find(e => e.name === "Подколка");
ok(te?.flags?.vedmak?.rollMods?.attack === -4 && te.flags.vedmak.rollMods.defense === -4, "Подколка 8: цель −4 к атаке и защите");
const mz = await roll(bard, "Заворожить публику", 4, () => markTok.actor.effects.some(e => e.flags?.vedmak?.mesmerized));
ok(markTok.actor.effects.some(e => e.flags?.vedmak?.mesmerized), "Заворожить публику: зритель с Волей 1 заворожён");
await AP.applyDamageToActor(markTok.actor, { final: 1, location: "torso", nonLethal: false, blockable: true, ablate: 0, penetrated: false, crit: null, effects: [], staLoss: 0, stunSave: false, wear: [] });
ok(!markTok.actor.effects.some(e => e.flags?.vedmak?.mesmerized), "атакованный перестаёт быть заворожённым");

stepName("Медик, Торговец, Куртизанка");
const med = await hero("Лекарь", "medic", { "Палатка лекаря": 4 }, { cra: 10 });
await roll(med, "Палатка лекаря", 4, () => med.effects.some(e => e.name === "Палатка лекаря"));
ok(T.treeSkillOptions(med, "firstAid").some(o => o.value === 3), "Палатка лекаря: +3 к Первой помощи галочкой");
const mer = await hero("Торговец", "merchant", { "Хорошие связи": 8 }, { will: 10 });
const repBefore = mer.system.reputation.value;
await roll(mer, "Хорошие связи", 4, () => mer.system.reputation.value > repBefore);
ok(mer.system.reputation.value > repBefore, `Хорошие связи: репутация ${repBefore} → ${mer.system.reputation.value}`);
const cou = await hero("Куртизанка", "courtesan", { "Возбуждение": 8 });
const ar = T.treeSkillOptions(cou, "seduction").find(o => o.arousal);
ok(ar?.value === 4, "Возбуждение 8: запас 4 — галочкой к Соблазнению");
await T.afterSkillRoll(cou, { parts: [{ label: ar.label, value: 4 }] });
ok(T.arousal(cou).points === 0, "отмеченное Возбуждение потрачено");
markTok.object?.setTarget(false);
