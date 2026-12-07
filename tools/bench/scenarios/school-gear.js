// Снаряжение ведьмачьих школ («Снаряжение ведьмака», PLAN 4.292): критические свойства брони в бою — «Критическая
// казнь» Медведя повышает крит, остальные предлагают бесплатный приём кнопкой на карточке защиты, — и снаряжение школы
// вместо стандартного в мастере создания (мечи, броня, оружие и медальон школы, капитал 1d6 × 10).
const until = async (test, ms = 5000) => { for (let t = 0; t < ms && !test(); t += 100) await wait(100); return test(); };
const SG = await import("/systems/vedmak/module/config/school-gear.mjs");
const SP = await import("/systems/vedmak/module/combat/school-perks.mjs");
const origCtSchool = game.settings.get("vedmak", "combatTechniques");
if (origCtSchool) {
  await game.settings.set("vedmak", "combatTechniques", false);
  await game.vedmak.combatTechniques?.whenSynced?.();
  await wait(80);
}
const weapons = await game.packs.get("vedmak.weapons").getDocuments();
const armors = await game.packs.get("vedmak.armor").getDocuments();
const doc = (list, name) => list.find(x => x.name === name);
const give = async (actor, src, equipped = true) => {
  const d = src.toObject();
  delete d._id;
  d.system.equipped = equipped;
  const [item] = await actor.createEmbeddedDocuments("Item", [d]);
  return item;
};
const mk = name => Actor.create({ name: `Прогон: ${name}`, type: "character", folder: folder.id });
const ref = (actor, item) => ({ attacker: { actorUuid: actor.uuid, tokenUuid: null, name: actor.name }, source: { kind: "weapon", itemId: item.id } });

stepName("ведьмачье оружие и броня");
ok(SG.isWitcherWeapon(doc(weapons, "Стальной меч школы Медведя")) && SG.isWitcherWeapon(doc(weapons, "Змеиный клык"))
  && SG.isWitcherWeapon(doc(weapons, "Арбалет школы Кота")), "мечи, клык и арбалет школ — ведьмачье оружие");
ok(SG.isWitcherWeapon(doc(weapons, "Серебряный ведьмачий меч")) && SG.isWitcherWeapon(doc(weapons, "Стальной меч школы Улитки")),
  "ведьмачий меч корника и меч школы Улитки — тоже");
ok(!SG.isWitcherWeapon(doc(weapons, "Кинжал")), "кинжал — не ведьмачье оружие");
for (const [key, perk] of Object.entries(SG.SCHOOL_PERKS)) ok(!!doc(armors, perk.armor), `в компендиуме есть «${perk.armor}»`);

const target = await mk("цель");
const tTok = await placeToken(target, 1100, 1000);
const tgt = C.targetInfo(tTok);

stepName("Медведь: критическая казнь");
const bear = await mk("Медведь");
const bearArmor = await give(bear, doc(armors, "Броня школы Медведя"));
const bearSword = await give(bear, doc(weapons, "Стальной меч школы Медведя"));
const dagger = await give(bear, doc(weapons, "Кинжал"), false);
await placeToken(bear, 1000, 1000);
ok(SG.schoolPerkOf(bear) === "bear", "надетая броня школы Медведя даёт «Критическую казнь»");
let o = SP.schoolPerkOutcome({ attack: ref(bear, bearSword), defender: tgt, hit: true, critLevel: "simple", margin: 8, defense: "none" });
ok(o.critLevel === "complex" && /Критическая казнь/.test(o.notes[0] ?? "") && !o.offer, `лёгкий крит → средний: «${o.notes[0]}»`);
o = SP.schoolPerkOutcome({ attack: ref(bear, bearSword), defender: tgt, hit: true, critLevel: "deadly", margin: 16, defense: "none" });
ok(o.critLevel === "deadly" && /смертельное/.test(o.notes[0] ?? ""), "смертельный остаётся смертельным, с пометкой");
o = SP.schoolPerkOutcome({ attack: ref(bear, dagger), defender: tgt, hit: true, critLevel: "simple", margin: 8, defense: "none" });
ok(o.critLevel === "simple" && !o.notes.length, "кинжалом — без казни (оружие не ведьмачье)");
o = SP.schoolPerkOutcome({ attack: ref(bear, bearSword), defender: tgt, hit: true, critLevel: null, margin: 3, defense: "none" });
ok(o.critLevel === null && !o.notes.length, "без крита — ничего");
await bearArmor.update({ "system.equipped": false });
o = SP.schoolPerkOutcome({ attack: ref(bear, bearSword), defender: tgt, hit: true, critLevel: "simple", margin: 8, defense: "none" });
ok(o.critLevel === "simple" && SG.schoolPerkOf(bear) === "", "броня снята — свойства нет");
await bearArmor.update({ "system.equipped": true });

stepName("Кот, Грифон, Волк: приём после крита");
const offers = {};
for (const [key, armor, sword] of [["cat", "Броня школы Кота", "Стальной меч школы Кота"], ["griffin", "Броня школы Грифона", "Серебряный меч школы Грифона"],
  ["wolf", "Броня школы Волка", "Стальной меч школы Волка"]]) {
  const a = await mk(key);
  await give(a, doc(armors, armor));
  const w = await give(a, doc(weapons, sword));
  offers[key] = { actor: a, weapon: w, o: SP.schoolPerkOutcome({ attack: ref(a, w), defender: tgt, hit: true, critLevel: "complex", margin: 11, defense: "dodge" }) };
  const of = offers[key].o.offer;
  ok(of?.key === key && of.actor.actorUuid === a.uuid && of.itemId === w.id && of.target.tokenUuid === tgt.tokenUuid && offers[key].o.critLevel === "complex",
    `${SG.SCHOOL_PERKS[key].label}: кнопка ${of?.buttons.map(b => b.label).join(" / ")} — у атакующего, против цели, крит не меняется`);
}
ok(offers.cat.o.offer.buttons.map(b => b.mode).join() === "disarm,trip", "у Кота — Разоружение и Подсечка");
o = SP.schoolPerkOutcome({ attack: ref(offers.wolf.actor, offers.wolf.weapon), defender: tgt, hit: true, critLevel: null, margin: 5, defense: "dodge" });
ok(!o.offer, "попадание без крита — кнопки нет");

stepName("Змея и Мантикора: защита выше атаки больше чем на 4");
const viper = await mk("Змея");
await give(viper, doc(armors, "Броня школы Змеи"));
const fang = await give(viper, doc(weapons, "Змеиный клык"));
const viperRef = { actorUuid: viper.uuid, tokenUuid: null, name: viper.name };
const atk = ref(target, fang);
o = SP.schoolPerkOutcome({ attack: atk, defender: viperRef, hit: false, critLevel: null, margin: -5, defense: "parry", defenseItemId: fang.id });
ok(o.offer?.key === "viper" && o.offer.target.actorUuid === target.uuid && o.offer.itemId === fang.id, "Змея: парирование клыком выше на 5 — ответный удар по атакующему");
o = SP.schoolPerkOutcome({ attack: atk, defender: viperRef, hit: false, critLevel: null, margin: -4, defense: "parry", defenseItemId: fang.id });
ok(!o.offer, "выше ровно на 4 — нет (нужно больше чем на 4)");
o = SP.schoolPerkOutcome({ attack: atk, defender: viperRef, hit: false, critLevel: null, margin: -8, defense: "dodge", defenseItemId: null });
ok(!o.offer, "уклонение — нет (нужно парирование)");
const manticore = await mk("Мантикора");
await give(manticore, doc(armors, "Броня школы Мантикоры"));
const shield = await give(manticore, doc(armors, "Щит школы Мантикоры"));
const mSword = await give(manticore, doc(weapons, "Стальной меч школы Мантикоры"));
const mRef = { actorUuid: manticore.uuid, tokenUuid: null, name: manticore.name };
o = SP.schoolPerkOutcome({ attack: atk, defender: mRef, hit: false, critLevel: null, margin: -6, defense: "block", defenseItemId: shield.id });
ok(o.offer?.key === "manticore" && o.offer.itemId === shield.id && o.offer.buttons[0].mode === "shield", "Мантикора: блок щитом школы выше на 6 — Атака щитом");
o = SP.schoolPerkOutcome({ attack: atk, defender: mRef, hit: false, critLevel: null, margin: -6, defense: "parry", defenseItemId: mSword.id });
ok(!o.offer, "парирование мечом — не щитом школы: нет");

// Кости: каждая d10 = 5 (d10 = ceil((1-u)·10)), без взрывов и провалов — превышение известно заранее
const orig = CONFIG.Dice.randomUniform;
CONFIG.Dice.randomUniform = () => 0.55;
try {
  /** Атака с превышением ровно на margin над СЛ 10 (цель без защиты в ближнем бою). */
  const strike = async (actor, item, margin) => {
    const probe = await A.attack(actor, { kind: "weapon", itemId: item.id }, { skipDialog: true, attackType: "fast", targets: [tgt] });
    const t0 = probe.flags.vedmak.attack.roll.total;
    const m = await A.attack(actor, { kind: "weapon", itemId: item.id }, { skipDialog: true, attackType: "fast", mod: 10 + margin - t0, targets: [tgt] });
    await D.defend(m, tgt, "none", { skipDialog: true });
    return lastMine();
  };

  stepName("Медведь в бою");
  const defBear = await strike(bear, bearSword, 8);
  const db = defBear.flags.vedmak.defense;
  ok(db.margin === 8 && db.critLevel === "complex" && db.critLabel === "Среднее" && db.notes.some(n => /Критическая казнь/.test(n)),
    `превышение ${db.margin}: лёгкий крит по таблице, по карточке — ${db.critLabel}`);
  await wait(300);
  ok(/Критическое ранение: Среднее/.test(ui.chat.element?.querySelector(`[data-message-id="${defBear.id}"]`)?.textContent ?? ""),
    "на карточке защиты — «Критическое ранение: Среднее»");

  stepName("Волк: удар кнопкой");
  const wolf = offers.wolf.actor;
  await placeToken(wolf, 1000, 1200);
  const sta0 = wolf.system.sta.value;
  const defWolf = await strike(wolf, offers.wolf.weapon, 8);
  ok(defWolf.flags.vedmak.defense.schoolPerk?.key === "wolf", "в карточке защиты — предложение «Критического ускорения»");
  await wait(400);
  const btnOf = () => ui.chat.element?.querySelector(`[data-message-id="${defWolf.id}"] [data-vedmak="schoolPerk"]`);
  ok(btnOf()?.textContent.trim() === "Удар", `кнопка на карточке: «${btnOf()?.textContent.trim()}»`);
  const before = game.messages.size;
  btnOf()?.click();
  ok(await until(() => game.messages.get(defWolf.id)?.flags.vedmak?.schoolPerkUsed), "после удара карточка отмечена: свойство использовано");
  const free = game.messages.contents.slice(before).find(m => m.flags.vedmak?.attack?.attacker?.actorUuid === wolf.uuid);
  const fa = free?.flags.vedmak.attack;
  ok(!!fa && fa.notes.some(n => /Критическое ускорение/.test(n)) && !fa.roll.parts.some(p => /Доп\. действие/.test(p.label)),
    "удар — с пометкой свойства, без «Доп. действия» (−3)");
  ok(wolf.system.sta.value === sta0, `Вын не потрачена: ${sta0} → ${wolf.system.sta.value}`);
  await wait(400);
  ok(btnOf()?.disabled === true, "кнопка погасла после перерисовки");
  const after = game.messages.size;
  btnOf()?.click(); await wait(600);
  ok(game.messages.size === after, "второй раз по той же карточке не срабатывает");

  // Даже с отмеченным доп. действием приём свойства бесплатен: ни −3, ни 3 Вын
  await wolf.update({ "system.sta.value": wolf.system.sta.max });
  const sta1 = wolf.system.sta.value;
  ok(sta1 >= 3, `у Волка ${sta1} Вын — хватает на доп. действие`);
  const forced = await A.attack(wolf, { kind: "weapon", itemId: offers.wolf.weapon.id }, { skipDialog: true, extraAction: true, targets: [tgt], perk: "wolf" });
  ok(!forced.flags.vedmak.attack.roll.parts.some(p => /Доп\. действие/.test(p.label)) && wolf.system.sta.value === sta1,
    `приём с отмеченным доп. действием — без −3 и траты Вын (${sta1} → ${wolf.system.sta.value})`);
  const plain = await A.attack(wolf, { kind: "weapon", itemId: offers.wolf.weapon.id }, { skipDialog: true, extraAction: true, targets: [tgt] });
  ok(plain.flags.vedmak.attack.roll.parts.some(p => /Доп\. действие/.test(p.label) && p.value === -3) && wolf.system.sta.value === sta1 - 3,
    "обычная атака с доп. действием — по-прежнему −3 и 3 Вын");

  stepName("Кот: подсечка кнопкой");
  const cat = offers.cat.actor;
  await placeToken(cat, 900, 1000);
  const defCat = await strike(cat, offers.cat.weapon, 8);
  await wait(400);
  const trip = ui.chat.element?.querySelector(`[data-message-id="${defCat.id}"] [data-vedmak="schoolPerk"][data-mode="trip"]`);
  ok(!!trip, "на карточке — кнопки Кота, среди них «Подсечка»");
  const beforeCat = game.messages.size;
  trip?.click();
  ok(await until(() => game.messages.get(defCat.id)?.flags.vedmak?.schoolPerkUsed), "подсечка брошена — свойство отмечено");
  const catAtk = game.messages.contents.slice(beforeCat).find(m => m.flags.vedmak?.attack?.attacker?.actorUuid === cat.uuid)?.flags.vedmak.attack;
  ok(catAtk?.attackType === "trip" && catAtk.notes.some(n => /Критический натиск/.test(n)),
    `окно атаки открылось с выбранной подсечкой: ${catAtk?.typeLabel}`);

  stepName("Грифон: Знак кнопкой");
  const griffin = offers.griffin.actor;
  const magic = await game.packs.get("vedmak.magic").getDocuments();
  const signs = magic.filter(m => m.system.kind === "sign" && ["Аард", "Игни"].includes(m.name));
  await griffin.createEmbeddedDocuments("Item", signs.map(x => { const d = x.toObject(); delete d._id; return d; }));
  // Голому персонажу без профессии Энергию даёт только бонус: с Энергией 0 магия недоступна, Знак не сотворить
  await griffin.update({ "system.bonus.vigor": 5 });
  await griffin.update({ "system.sta.value": griffin.system.sta.max });
  await placeToken(griffin, 900, 1200);
  const defGr = await strike(griffin, offers.griffin.weapon, 8);
  await wait(400);
  const beforeGr = game.messages.size;
  ui.chat.element?.querySelector(`[data-message-id="${defGr.id}"] [data-vedmak="schoolPerk"]`)?.click();
  ok(await until(() => game.messages.get(defGr.id)?.flags.vedmak?.schoolPerkUsed), "Знак сотворён (окно выбора из двух Знаков) — свойство отмечено");
  const cast = game.messages.contents.slice(beforeGr).find(m => m.speaker?.actor === griffin.id);
  ok(!!cast && signs.some(sg => (cast.flavor ?? "").includes(sg.name) || (cast.content ?? "").includes(sg.name)),
    `карточка Знака в чате: ${signs.find(sg => (cast?.content ?? "").includes(sg.name))?.name ?? "?"}`);

  stepName("Мантикора: атака щитом сбивает с ног");
  await placeToken(manticore, 1200, 1000);
  const card = await A.attack(manticore, { kind: "shield", itemId: shield.id }, { skipDialog: true, targets: [tgt], perk: "manticore" });
  const ca = card?.flags.vedmak.attack;
  ok(ca?.hitStatus === "prone" && /Отброшен на 4 м/.test(ca.hitText) && ca.notes.some(n => /Критическое блокирование/.test(n)),
    `атака щитом с «Критическим блокированием»: при попадании — сбит с ног и отброшен («${ca?.hitText}»)`);
} finally {
  CONFIG.Dice.randomUniform = orig;
}

stepName("мастер: снаряжение школы");
const { CharacterWizard } = await import("/systems/vedmak/module/character/wizard.mjs");
const { applyCharacter } = await import("/systems/vedmak/module/character/wizard-apply.mjs");
const docsOf = async type => {
  const out = [];
  for (const pack of game.packs.filter(p => p.documentName === "Item" && p.metadata.packageName === "vedmak")) {
    const idx = await pack.getIndex({ fields: ["type"] });
    if (idx.some(e => e.type === type)) out.push(...await pack.getDocuments({ type }));
  }
  return out;
};
const witcherRace = (await docsOf("race")).find(r => r.system.key === "witcher");
const witcherProf = (await docsOf("profession")).find(p => p.system.gearFixed?.includes("Стальной ведьмачий меч"));
ok(!!witcherRace && !!witcherProf, `в компендиуме есть раса и профессия ведьмака (${witcherProf?.name})`);
const hero = await mk("ведьмак школы");
const wiz = new CharacterWizard({ actor: hero });
await wiz.render({ force: true }); await wait(400);
const s = wiz.wiz;
const go = async step => { s.step = step; await wiz.render({ force: true }); await wait(300); };
const click = sel => { const b = wiz.element?.querySelector(sel); b?.click(); return !!b; };
const change = (sel, value) => {
  const el = wiz.element?.querySelector(sel);
  if (!el) return false;
  if (el.type === "checkbox") el.checked = value; else el.value = value;
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
};
try {
  click(`[data-action='pickRace'][data-uuid='${witcherRace.uuid}']`); await wait(300);
  s.lifepath = false; // без жизненного пути школу выбирают на шаге снаряжения
  await go("profession");
  click(`[data-action='pickProfession'][data-uuid='${witcherProf.uuid}']`); await wait(400);
  await go("gear");
  ok(!!wiz.element.querySelector("input[data-field='schoolKit']"), "на шаге снаряжения — панель «Снаряжение школы»");
  ok(wiz.kit.gearFixed.includes("Стальной ведьмачий меч") && !wiz.kit.moneyDice, "без галочки — обычное снаряжение ведьмака");
  change("input[data-field='schoolKit']", true); await wait(400);
  ok(s.schoolKit && wiz.kitSchool === "" && wiz.kit.gearFixed.includes("Стальной ведьмачий меч"), "галочка без школы — снаряжение пока обычное");
  ok(!!wiz.element.querySelector("select[data-field='kitSchool']"), "без жизненного пути — выбор школы");
  change("select[data-field='kitSchool']", "viper"); await wait(400);
  ok(wiz.kit.gearFixed.filter(g => g === "Змеиный клык").length === 2, "у Змеи — два змеиных клыка");
  change("select[data-field='kitSchool']", "bear"); await wait(400);
  const kit = wiz.kit;
  const want = ["Стальной меч школы Медведя", "Серебряный меч школы Медведя", "Броня школы Медведя", "Арбалет школы Медведя", "Медальон школы Медведя", "Формула отвара"];
  ok(want.every(n => kit.gearFixed.includes(n)) && !kit.gearFixed.some(n => ["Стальной ведьмачий меч", "Серебряный ведьмачий меч", "Ведьмачий медальон"].includes(n)),
    `комплект Медведя: ${kit.gearFixed.join(", ")}`);
  ok(kit.gearChoice.count === 0 && kit.startingMoney === 10 && kit.moneyDice === "1d6", "без выбора из таблицы; капитал 10 × 1d6");
  ok(wiz.element.querySelector(".money-row .formula")?.textContent.trim() === "10 × 1d6", "на панели капитала — «10 × 1d6»");
  click("[data-action='rollMoney']"); await wait(400);
  ok(s.money && s.money.total % 10 === 0 && s.money.total >= 10 && s.money.total <= 60 && s.money.dice.length === 1,
    `капитал: d6 = ${s.money?.dice} → ${s.money?.total} крон`);
  await applyCharacter(wiz, { sections: [], effects: null });
  const names = hero.items.map(i => i.name);
  log(`предметы персонажа: ${names.join(", ")}`);
  // Строки формул — названия из таблицы профессии: «Формула отвара» в компендиуме — «Формула отвара (на выбор)»
  const school = want.filter(n => !/^Формула/.test(n));
  ok(school.every(n => names.includes(n)) && names.some(n => /^Формула отвара/.test(n))
    && !names.some(n => ["Стальной ведьмачий меч", "Серебряный ведьмачий меч", "Ведьмачий медальон"].includes(n)),
    "персонаж получил снаряжение школы Медведя и формулы, а не ведьмачьи мечи и медальон");
  ok(hero.system.money.crowns === s.money.total, `кроны персонажа: ${hero.system.money.crowns}`);
} finally {
  await wiz.close();
  if (origCtSchool) {
    await game.settings.set("vedmak", "combatTechniques", origCtSchool);
    await game.vedmak.combatTechniques?.whenSynced?.();
  }
}
