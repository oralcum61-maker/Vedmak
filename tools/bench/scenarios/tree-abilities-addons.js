// Способности древа боевых профессий дополнений (PLAN 4.355): Мастер меча, Варвар, Кулачный боец, Браконьер, Ловчий,
// Наёмник, Тайный агент — общие формы из tree-abilities.mjs.
const T = await import("/systems/vedmak/module/combat/tree-abilities.mjs");
const AC = await import("/systems/vedmak/module/combat/attack/common.mjs");
const profs = await game.packs.get("vedmak.professions").getDocuments();
const allWeapons = await game.packs.get("vedmak.weapons").getDocuments();
const sword = allWeapons.find(w => w.system.skill === "swordsmanship" && !w.system.isRanged && (w.system.damageTypes ?? []).includes("slashing"));
const bow = allWeapons.find(w => w.system.isBow);

const hero = async (name, key, levels, stats = {}, weapons = [sword]) => {
  const a = await Actor.create({ name: `Прогон: ${name}`, type: "character", folder: folder.id });
  const p = profs.find(x => x.system.key === key).toObject();
  delete p._id;
  for (const b of p.system.branches) for (const ab of b.abilities) if (levels[ab.name] !== undefined) ab.value = levels[ab.name];
  if (levels[p.system.definingSkill.name] !== undefined) p.system.definingSkill.value = levels[p.system.definingSkill.name];
  await a.createEmbeddedDocuments("Item", [p]);
  const ws = [];
  for (const w of weapons) { const d = w.toObject(); delete d._id; d.system.equipped = true; const [it] = await a.createEmbeddedDocuments("Item", [d]); ws.push(it); }
  const upd = { "system.sta.value": 40 };
  for (const [k, v] of Object.entries(stats)) upd[`system.stats.${k}.base`] = v;
  await a.update(upd);
  return { a, w: ws[0], ws };
};
const idx = (actor, name) => {
  const br = actor.system.profession.system.branches;
  for (let b = 0; b < br.length; b++) for (let i = 0; i < br[b].abilities.length; i++) if (br[b].abilities[i].name === name) return [b, i];
  return null;
};
let row = 2200;
const foeAt = async (name, stats = {}) => {
  const a = await Actor.create({ name: `Прогон: ${name}`, type: "character", folder: folder.id });
  const upd = { "system.hp.value": 40 };
  for (const [k, v] of Object.entries(stats)) upd[`system.stats.${k}.base`] = v;
  await a.update(upd);
  const tok = await placeToken(a, 1100, row);
  await tok.update({ disposition: -1 });
  return { a: tok.actor, tok, info: C.targetInfo(tok) };
};
const pick = tok => tok?.object?.setTarget(true, { releaseOthers: true });

stepName("Мастер меча");
const sm = await hero("Мастер меча", "swordmaster", { "Оценка происходящего": 8, "Калечащий удар": 5, "Искусство тяжёлых ударов": 6, "Крыло сокола": 4 }, { int: 9, body: 8 });
await placeToken(sm.a, 1000, row);
const smFoe = await foeAt("оценка", { ref: 1, dex: 9 });
pick(smFoe.tok);
let [b, i] = idx(sm.a, "Оценка происходящего");
await sm.a.rollAbility(b, i, { skipDialog: true });
ok(T.treeAttackParts(sm.a, smFoe.a).some(p => p.label === "Оценка происходящего" && p.value === 3), "Оценка происходящего: +3 против врага с низкой Реа");
let src = AC.describeSource(sm.a, { kind: "weapon", itemId: sm.w.id });
ok(src.types.strong.mod === -1, `Искусство тяжёлых ударов 6: сильная атака −1 (${src.types.strong.mod})`);
ok(src.types.treeCripple_ref?.ability?.stat === "body", "Калечащий удар — через Тел");
ok(src.types.treeFalcon?.location === "torso" && src.types.treeFalcon.staCost === 5, "Крыло сокола: 5 Вын, всегда в туловище");

stepName("Варвар");
row += 200;
const brb = await hero("Варвар", "barbarian", { "Ярость": 6, "Рождённый для битвы": 6, "Верхний рубящий": 6, "Улучшенный метаболизм": 8 }, { body: 8, int: 5 });
const brbTok = await placeToken(brb.a, 1000, row);
const brbFoe = await foeAt("варвару", { dex: 1, ref: 1 });
const plain = await Actor.create({ name: "Прогон: без древа", type: "character", folder: folder.id });
await plain.update({ "system.stats.body.base": 8 });
ok(brb.a.system.hp.max === plain.system.hp.max + 3 && brb.a.system.sta.max === plain.system.sta.max + 3,
  `Рождённый для битвы 6: ПЗ и Вын +3 (${brb.a.system.hp.max} против ${plain.system.hp.max})`);
ok(T.ragePoints(brb.a)?.points === 3, "очков ярости в начале партии — половина уровня (3)");
await brb.a.rollDefining({ skipDialog: true });
ok(T.rageOn(brb.a) && T.ragePoints(brb.a).points === 2 && (brb.a.system.adrenaline?.tempHp ?? 0) >= 5, "Ярость: раунд ярости, 5 временных ПЗ, очков осталось 2");
pick(brbFoe.tok);
[b, i] = idx(brb.a, "Верхний рубящий");
let buff = false;
for (let k = 0; k < 4 && !buff; k++) { await brb.a.rollAbility(b, i, { skipDialog: true }); buff = brb.a.effects.some(e => e.flags?.vedmak?.nextAttack); }
ok(buff, "Верхний рубящий удался — бонус ждёт следующей атаки");
let card = await A.attack(brb.a, { kind: "weapon", itemId: brb.w.id }, { skipDialog: true, attackType: "fast", targets: [brbFoe.info] });
const f = card.flags.vedmak.attack.damageFormula;
ok(/\+ 2/.test(f) && /\+ 3d6/.test(f) && !brb.a.effects.some(e => e.flags?.vedmak?.nextAttack), `урон в ярости: +2 и +3d6 «Верхнего рубящего», бонус потрачен (${f})`);
await brb.a.toggleStatusEffect("poisoned", { active: true });
[b, i] = idx(brb.a, "Улучшенный метаболизм");
for (let k = 0; k < 4 && brb.a.statuses.has("poisoned"); k++) await brb.a.rollAbility(b, i, { skipDialog: true });
ok(!brb.a.statuses.has("poisoned"), "Улучшенный метаболизм снял отравление");

stepName("Кулачный боец");
const ff = await hero("Кулачный боец", "fistfighter", { "Крепче стали": 4 }, { body: 7 }, []);
src = AC.describeSource(ff.a, { kind: "unarmed" });
ok(/\+ 2d6/.test(src.weapon.punch) && /\+ 2d6/.test(src.weapon.kick) && src.weapon.nonLethal === false, `Крепче стали 4: +2d6 к кулакам и ногам, урон по ПЗ (${src.weapon.punch})`);

stepName("Браконьер и Ловчий");
const po = await hero("Браконьер", "poacher", { "Разделяющиеся снаряды": 5, "Орлиный взор": 6 }, { dex: 8 }, [bow]);
src = AC.describeSource(po.a, { kind: "weapon", itemId: po.w.id });
ok(src.types.treeDoubleShot?.label === "Разделяющиеся снаряды", "у лука Браконьера — «Разделяющиеся снаряды»");
ok(T.treeAttackParts(po.a, null, { isRanged: true, bandMod: -6 }).some(p => p.label === "Орлиный взор" && p.value === 3), "Орлиный взор 6: штраф дистанции меньше на 3");
row += 200;
const hu = await hero("Ловчий", "hunter", { "Мёртвый глаз": 5, "Снайперская позиция": 6 }, { dex: 8, int: 7 }, [bow]);
await placeToken(hu.a, 1000, row);
const huFoe = await foeAt("ловчему", { dex: 3, ref: 3 });
card = await A.attack(hu.a, { kind: "weapon", itemId: hu.w.id }, { skipDialog: true, attackType: "treeDeadEye", aim: "head", targets: [huFoe.info] });
const aimPart = card.flags.vedmak.attack.roll.parts.find(p => /Прицельно/.test(p.label));
ok(aimPart && aimPart.value === 0, `Мёртвый глаз: прицельно в голову без штрафа (${aimPart?.value})`);
[b, i] = idx(hu.a, "Снайперская позиция");
await hu.a.rollAbility(b, i, { skipDialog: true });
ok(T.treeAttackParts(hu.a, null, { isRanged: true }).some(p => p.label === "Снайперская позиция" && p.value === 3), "Снайперская позиция: +3 к дальним атакам");

stepName("Наёмник и Тайный агент");
const me = await hero("Наёмник", "mercenary-leo", { "Избранное оружие": 6 });
await me.a.setFlag("vedmak", "favoredWeapon", me.w.id);
ok(T.treeDamageBonuses(me.a, { itemId: me.w.id }).some(x => x.value === 3), "Избранное оружие 6: +3 к урону этим оружием");
ok(!T.treeDamageBonuses(me.a, { itemId: "другое" }).length, "другим оружием — без прибавки");
const ag = await hero("Тайный агент", "secret-agent-leo", { "Coup De Grace": 5 }, { ref: 8 });
src = AC.describeSource(ag.a, { kind: "weapon", itemId: ag.w.id });
const coup = src.types.treeCoup;
ok(coup?.damage === 3 && coup.ignoreArmor && coup.status === "bleeding" && coup.mod === -3, "Coup De Grace: −3, ×3 мимо брони, кровотечение");
pick(null);
