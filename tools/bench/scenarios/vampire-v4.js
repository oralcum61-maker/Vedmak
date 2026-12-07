// Высший вампир, homebrew v4 (PLAN 4.300): навыки за О.У., сопротивление обычному огню, возврат из нуля 2 ОК = 1 ПЗ,
// регенерация ранений по 10 ОК за раунд, «Лунная пыль», частичная оплата пробуждения, данные компендиумов.
const TF = await import("/systems/vedmak/module/character/true-form.mjs");
const IM = await import("/systems/vedmak/module/combat/immortality.mjs");
const ADV = await import("/systems/vedmak/module/character/advancement.mjs");
const RP = await import("/systems/vedmak/module/character/race-powers.mjs");
const MAN = await import("/systems/vedmak/module/combat/manual.mjs");
const races = game.packs.get("vedmak.races");
const raceDoc = await races.getDocument((await races.getIndex({ fields: ["system.key"] })).find(e => e.system?.key === "highVampire")._id);
const v = await Actor.create({ name: "Прогон: вампир v4", type: "character", folder: folder.id, "system.stats.will.base": 6, "system.stats.body.base": 6 });
await v.createEmbeddedDocuments("Item", [{ ...raceDoc.toObject(), _id: undefined }]);
await v.system.race.update({ "system.role": "monarch" });
const p = k => v.system.race.system.power(k);
const setPower = (key, value) => v.system.race.update({ "system.powers": v.system.race.system.toObject().powers.map(x => x.key === key ? { ...x, value } : x) });

stepName("данные v4");
const traits = raceDoc.system.traits.map(t => t.name);
ok(traits.includes("Сопротивление обычному огню") && !traits.includes("Невосприимчивость к обычному огню"), "черта «Сопротивление обычному огню»");
ok(traits.includes("Уязвимость: «Лунная пыль»"), "уязвимость «Лунная пыль» в чертах расы");
ok(/1d3 ОК за пинту/.test(raceDoc.system.traits.find(t => t.name === "Кровь и Очки Крови")?.effect ?? ""), "кровь животных — 1d3 ОК");
const magic = await game.packs.get("vedmak.magic").getDocuments();
const spell = name => magic.find(s => s.name.replace(/ \(вампирская\)$/, "") === name && s.system.kind === "vampire");
ok(spell("Ночь шипов")?.system.automation.damage === "5d6", `Ночь шипов 5d6 (${spell("Ночь шипов")?.system.automation.damage})`);
ok(spell("Раб крови")?.system.duration === "1d6 раундов", `Раб крови 1d6 раундов (${spell("Раб крови")?.system.duration})`);
ok(/защищаются с \+3/.test(spell("Кипящая кровь")?.system.description ?? ""), "Кипящая кровь: разумные защищаются с +3");

stepName("навыки за О.У.");
await v.update({ "system.improvementPoints.value": 20 }, { vedmakAllowIp: true });
const o1 = ADV.powerOffer(v, "thirstResist");
ok(!o1.error && o1.cost === 2 && o1.to === 3, `Сопротивление Жажде крови 2 → 3 за 2 О.У. (${o1.cost})`);
ok(ADV.powerOffer(v, "trueForm").cost === 4, `Превращение — сложный: 2 → 3 за 4 О.У. (${ADV.powerOffer(v, "trueForm").cost})`);
ok(ADV.powerOffer(v, "command").cost === 4, `навык роли — сложный: 4 О.У. (${ADV.powerOffer(v, "command").cost})`);
ok(!!ADV.powerOffer(v, "masterVoice").error, "навык древа за О.У. не растёт");
await ADV.improvePower(v, "thirstResist", { skipConfirm: true });
ok(p("thirstResist").value === 3 && v.system.improvementPoints.value === 18, `повышено: ${p("thirstResist").value}, О.У ${v.system.improvementPoints.value}`);
const ctx = RP.racePowersContext(v, { powerOffer: ADV.powerOffer });
const views = ctx.groups.flatMap(g => g.powers);
ok(views.find(x => x.key === "trueForm")?.offer?.cost === 4 && !views.find(x => x.key === "masterVoice")?.offer,
  "в режиме развития кнопка «+» — только у навыков за опыт");

stepName("обычный огонь");
await v.update({ "system.hp.value": v.system.hp.max });
const fire = await MAN.computeManual(v, { total: 20, damageType: "elemental", where: "torso", ignoreArmor: true, nonLethal: false,
  reason: "Горящее масло", status: "burning", statusChance: 100 });
ok(fire.rows[0]?.mult === 0.5, `обычный огонь — половина урона (×${fire.rows[0]?.mult})`);
ok(!fire.effects.length, "обычный огонь не поджигает вампира");
const cut = await MAN.computeManual(v, { total: 20, damageType: "slashing", where: "torso", ignoreArmor: true, nonLethal: false, reason: "Меч" });
ok(cut.rows[0]?.mult === 1, "сталь — полный урон");

stepName("возврат из нуля: 2 ОК = 1 ПЗ");
await v.update({ "system.hp.value": -7, "system.blood.value": 20 }); await wait(800);
await IM.investBlood(v, { gain: 8 });
ok(v.system.hp.value === 1 && v.system.blood.value === 4, `−7 ПЗ, 20 ОК → вложено 16: ${v.system.hp.value} ПЗ, ${v.system.blood.value} ОК`);
await wait(800);

stepName("регенерация ранений: 10 ОК за раунд");
await setPower("critHealing", 4);
await v.update({ "system.blood.value": 15 });
const cfg = (await import("/systems/vedmak/module/config/combat.mjs")).CRIT_WOUNDS.heartDamage;
const [wound] = await v.createEmbeddedDocuments("Item", [{ name: cfg.label, type: "critWound", system: { wound: "heartDamage", location: "torso", state: "fresh" } }]);
await wait(900);
ok(v.items.get(wound.id) && v.system.blood.value === 15, `вне боя 15 ОК на смертельное (40) не хватает — ждёт (${v.system.blood.value} ОК)`);
let lines = await IM.critRegenStartOfTurn(v);
ok(v.system.blood.value === 5 && v.items.get(wound.id)?.system.state === "stabilized", `раунд 1: −10 ОК, стабилизировано (${lines.join(" ")})`);
lines = await IM.critRegenStartOfTurn(v);
ok(v.system.blood.value === 5 && v.items.get(wound.id)?.getFlag("vedmak", "regen")?.done === 1, `раунд без 10 ОК пропущен (${lines.join(" ")})`);

stepName("«Лунная пыль»");
await v.update({ "system.blood.value": 30 });
const [dust] = await v.createEmbeddedDocuments("ActiveEffect", [{ name: "Лунная пыль", img: "icons/svg/aura.svg", flags: { vedmak: { noRegen: true } } }]);
lines = await IM.critRegenStartOfTurn(v);
ok(v.system.blood.value === 30 && lines.some(l => /Лунная пыль/.test(l)), `регенерация ранений стоит (${lines.join(" ")})`);
await setPower("trueForm", 3);
await TF.transform(v, { skipDialog: true }); await wait(300);
ok(!TF.trueFormEffect(v) && v.system.blood.value === 30, "превратиться под «Лунной пылью» нельзя — ОК не тратятся");
await dust.delete();
await wound.delete();

stepName("пробуждение частями");
await setPower("critHealing", 0);
await v.update({ "system.blood.value": 4 });
const heal = RP.racePowersContext(v).groups.flatMap(g => g.powers).find(x => x.key === "critHealing");
ok(heal?.unlock && !heal.unlock.short && heal.unlock.left === 10, `4 ОК при цене 10 — можно внести частично (осталось ${heal?.unlock?.left})`);
await v.setFlag("vedmak", "awakenPaid", { critHealing: 6 });
const heal2 = RP.racePowersContext(v).groups.flatMap(g => g.powers).find(x => x.key === "critHealing");
ok(heal2?.unlock?.paid === 6 && heal2.unlock.left === 4, `внесено 6 — осталось 4 (${heal2?.unlock?.left})`);
