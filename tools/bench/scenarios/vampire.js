// Высший вампир, homebrew v3 (PLAN 4.269): навыки, Истинная форма (временные ПЗ сверху текущих),
// возврат разума (3 успеха СЛ 14 → выход, Шкала 5, ОК вдвое), Высасывание (предел 10 ОК/сцену + проверка Жажды),
// оплата Монарха Выносливостью 2:1, жизненный путь (2/4/6 событий), 4 ступени регенерации ранений.
const TF = await import("/systems/vedmak/module/character/true-form.mjs");
const M = await import("/systems/vedmak/module/magic/cast.mjs");
const LP = await import("/systems/vedmak/module/character/lifepath.mjs");
const races = game.packs.get("vedmak.races");
const raceDoc = await races.getDocument((await races.getIndex({ fields: ["system.key"] })).find(e => e.system?.key === "highVampire")._id);
const v = await Actor.create({ name: "Прогон: вампир", type: "character", folder: folder.id, "system.stats.will.base": 7, "system.stats.body.base": 6 });
await v.createEmbeddedDocuments("Item", [{ ...raceDoc.toObject(), _id: undefined }]);
await v.system.race.update({ "system.role": "monarch" });
await placeToken(v, 1000, 1000);
await v.update({ "system.blood.value": v.system.blood.max, "system.sta.value": v.system.sta.max });
const p = k => v.system.race.system.power(k);
stepName("навыки");
ok(p("command")?.stat === "will" && p("command")?.value === 2, `Приказ от Воли, на старте 2 (${p("command")?.stat} ${p("command")?.value})`);
ok(p("trueForm")?.dc === 14, `Превращение СЛ 14 (${p("trueForm")?.dc})`);
ok(p("thirstResist")?.value === 2, `Сопротивление Жажде крови 2 (${p("thirstResist")?.value})`);
const wantClaws = TF.naturalWeaponsFor(p("trueForm")?.value ?? 2).normal.claws.damage;
ok(v.items.some(i => i.name === "Когти высшего вампира" && i.system.damage === wantClaws) || !v.items.some(i => i.name === "Когти высшего вампира"), `когти ${wantClaws}`);

stepName("истинная форма");
await v.update({ "system.hp.value": 10 });
const max0 = v.system.hp.max;
await v.system.race.update({ "system.powers": v.system.race.system.toObject().powers.map(x => x.key === "trueForm" ? { ...x, value: 3 } : x) });
const tier3 = TF.formTier(3);
for (let i = 0; i < 8 && !TF.trueFormEffect(v); i++) {
  await v.update({ "system.blood.value": v.system.blood.max });
  await v.unsetFlag("vedmak", "trueFormBlocked"); await v.unsetFlag("vedmak", "trueFormReady");
  // 3 + d10 против СЛ 14 проходит только взрывом десятки (~10% за попытку): кость подкручена
  await surely(() => TF.transform(v, { skipDialog: true })); await wait(400);
}
ok(!!TF.trueFormEffect(v), "превращение удалось");
ok(v.system.hp.value === 10 + tier3.tempHp, `вход в форму раненым — +${tier3.tempHp} временных ПЗ сверху текущих (${v.system.hp.value}, ждали ${10 + tier3.tempHp})`);
ok(v.system.hp.max === max0 + tier3.tempHp, `максимум ПЗ в форме +${tier3.tempHp}: ${max0} → ${v.system.hp.max}`);
const inFormHp = v.system.hp.value;
await v.update({ "system.hp.value": inFormHp - 20 });
await TF.endForm(v); await wait(1200);
ok(v.system.hp.value === inFormHp - 20 && v.system.hp.max === max0, `выход после 20 урона (временные сгорели): ПЗ ${v.system.hp.value}/${v.system.hp.max} (ждали ${inFormHp - 20}/${max0})`);

stepName("возврат разума");
await v.update({ "system.blood.value": v.system.blood.max, "system.beast.value": 10 }, { vedmakBeastHandled: true });
const bloodPreFrenzy = v.system.blood.value;
await TF.transform(v, { forced: true }); await wait(500);
const eff = () => TF.trueFormEffect(v)?.flags.vedmak.trueForm;
ok(!!eff()?.frenzy, "насильная форма — звериный срыв");
ok(TF.regainDc() === 14, `СЛ возврата разума — постоянная 14 (${TF.regainDc()})`);
let tries = 0;
for (; tries < 15 && eff()?.frenzy; tries++) {
  await surely(() => TF.regainControl(v)); await wait(250);
}
ok(!TF.trueFormEffect(v) && v.system.beast.value <= 5 && v.system.blood.value === Math.floor(bloodPreFrenzy / 2),
  `разум вернулся за ${tries} попыток: выход из формы, Шкала ${v.system.beast.value}, ОК ${v.system.blood.value} (ждали ${Math.floor(bloodPreFrenzy / 2)})`);
await wait(400);

stepName("Высасывание и Шкала Зверя");
await v.unsetFlag("vedmak", "drainScene");
await v.update({ "system.blood.value": 0, "system.beast.value": 2 });
const dLines1 = await TF.drainAfterHit(v, 8, "blood");
const dLines2 = await TF.drainAfterHit(v, 8, "blood");
ok(v.system.blood.value === 10 && dLines2.some(l => /предел 10 ОК/.test(l)),
  `Высасывание: предел 10 ОК за сцену (получено ${v.system.blood.value})`);
const beastFailed = dLines1.some(l => /провалена/.test(l));
ok(v.system.beast.value === 2 + (beastFailed ? 1 : 0),
  `первое Высасывание в сцене — проверка Жажды СЛ 12 (Шкала ${v.system.beast.value})`);

stepName("оплата Выносливостью");
const magic = game.packs.get("vedmak.magic");
const sIdx = (await magic.getIndex({ fields: ["system.kind", "system.branch", "system.staCost", "system.resource"] }))
  .find(e => e.system?.kind === "vampire" && e.system?.branch === "monarch" && e.system?.staCost > 0 && e.system?.resource !== "sta");
const [spell] = await v.createEmbeddedDocuments("Item", [{ ...(await magic.getDocument(sIdx._id)).toObject(), _id: undefined }]);
await v.update({ "system.sta.value": v.system.sta.max });
const sta0 = v.system.sta.value, blood0 = v.system.blood.value;
await M.castSpell(v, spell, { skipDialog: true, payWith: "sta", targets: [] }); await wait(600);
ok(sta0 - v.system.sta.value === spell.system.staCost * 2 && v.system.blood.value === blood0,
  `«${spell.name}» за ${spell.system.staCost} ОК Выносливостью: −${sta0 - v.system.sta.value} Вын, ОК не тронуты`);

stepName("жизненный путь");
const lp = LP.buildLifepath({}, { race: "highVampire" });
// Возраст (homebrew v3, PLAN 4.269): событий — Юный 2, Молодой 4, Взрослый 6
const EXACT = { 1: 2, 3: 4, 6: 6 };
for (let i = 0; i < 12; i++) {
  const run = LP.buildLifepath({}, { race: "highVampire" });
  const age = run.sections.flatMap(s => s.entries).find(e => e.path === "vAge");
  const n = run.sections.find(s => /События/.test(s.title))?.entries.filter(e => /^vEvent\.\d+$/.test(e.path)).length;
  const want = EXACT[age?.row?.min] ?? -1;
  if (n !== want) { ok(false, `возраст «${age?.title}»: событий ${n}, ждали ${want}`); break; }
  if (i === 11) ok(true, `число событий — точно по возрасту (2/4/6, последний: «${age?.title}» — ${n})`);
}
const ageSkills = ["streetwise", "etiquette", "education"].filter(k => (lp.effects?.skills?.[k] ?? 0) > 0 && !lp.sections.some(s => s.entries.some(e => /^v(Event|Hobby)/.test(e.path) && /Этикет|Образован|Ориентир/i.test(e.text ?? ""))));
ok(!ageSkills.length, `возраст не даёт навыков (${ageSkills.join(", ") || "нет"})`);
const rp = await import("/systems/vedmak/module/character/race-powers.mjs");
const vRace = (await game.packs.get("vedmak.races").getDocuments()).find(r => r.name === "Высший вампир");
const heal = vRace.system.powers.find(p => p.key === "critHealing");
const step0 = rp.powerStep(vRace.system, { ...heal, value: 0 });
ok(heal.kind === "stages" && heal.stageCosts.join("/") === "10/20/30/40" && step0?.cost === 10 && rp.powerStep(vRace.system, { ...heal, value: 4 }) === null,
  `«Регенерация критических ранений» — 4 ступени (${heal.stageCosts.join("/")} ОК), 1-я за ${step0?.cost} ОК`);
ok(/^Пробуждается ступенями/.test(heal.description),
  "текст «Регенерации критических ранений» соответствует 4 ступеням");
