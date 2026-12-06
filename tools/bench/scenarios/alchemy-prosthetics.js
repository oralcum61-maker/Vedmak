// Автоматизация алхимии и протезов: зелье берсерка, безопасный откат ПЗ («Храбрость Фрейи» и
// «Анаболические стероиды»), составы недугов BS / «Бессонник» / «Косатка» / отвар волколака / клей /
// утилитарные составы, «Протез из дерева Древнего Лешего» (фокус) и «Масштабируемый протез» (огонь).

const AL = await import("/systems/vedmak/module/crafting/alchemy.mjs");
const TM = await import("/systems/vedmak/module/magic/timed.mjs");
const B = await import("/systems/vedmak/module/magic/buffs.mjs");
const { SPELL_AUTO } = await import("/systems/vedmak/module/config/spell-auto.mjs");
const PR = await import("/systems/vedmak/module/combat/prosthetics.mjs");

const docOf = async (pack, name) => {
  const p = game.packs.get(`vedmak.${pack}`);
  const e = (await p.getIndex()).find(x => x.name === name);
  return e ? (await p.getDocument(e._id)).toObject() : null;
};

const give = async (actor, pack, name, extra = {}) => {
  const src = await docOf(pack, name);
  ok(!!src, `компендиум ${pack}: найден «${name}»`);
  if (!src) return null;
  const [created] = await actor.createEmbeddedDocuments("Item", [{
    ...src, _id: undefined,
    system: { ...src.system, ...extra }
  }]);
  return created;
};

// Наверняка провал d10 (выпадает 2, без взрыва и крит. провала)
const surelyFail = async fn => {
  const orig = CONFIG.Dice.randomUniform;
  let left = 2;
  CONFIG.Dice.randomUniform = () => (left-- > 0 ? 0.85 : orig());
  try { return await fn(); } finally { CONFIG.Dice.randomUniform = orig; }
};

/* ------------------------- 1. Зелье берсерка ------------------------- */
stepName("зелье берсерка: Стойкость");
const bers = await Actor.create({
  name: "Прогон: берсерк-зелье", type: "character", folder: folder.id,
  "system.stats.body.base": 5, "system.skills.endurance.value": 2
});
const bersItem = await give(bers, "alchemy", "Зелье берсерка", { quantity: 2 });
await surelyFail(() => AL.drink(bers, bersItem));
await wait(400);
const bersEff = bers.effects.find(e => e.active && e.flags?.vedmak?.berserk);
ok(!!bersEff && bersEff.flags.vedmak.berserk.dc === 16, "зелье берсерка создало активный эффект со СЛ 16");
ok(bersEff?.flags.vedmak.berserk.frenzied === true, "провал Стойкости при приёме выставил исступление (frenzied)");
const bersCard = lastMine();
ok(bersCard?.content?.includes('data-vedmak="berserkSave"'), "на карточке зелья берсерка есть кнопка Стойкости");

// Успех Стойкости утихомиривает до следующего хода, не удаляя сам эффект
await surely(async () => {
  const btn = ui.chat.element?.querySelector(`[data-message-id="${bersCard.id}"] [data-vedmak="berserkSave"]`);
  btn?.click();
  await wait(600);
});
const bersAfterOk = bers.effects.find(e => e.active && e.flags?.vedmak?.berserk);
ok(!!bersAfterOk, "успех Стойкости не удаляет эффект зелья берсерка (длится 1d10 раундов)");
ok(bersAfterOk?.flags.vedmak.berserk.frenzied === false, "успех Стойкости снял исступление на этот ход");

// Повторный провал возвращает исступление
await surelyFail(async () => {
  const btn = ui.chat.element?.querySelector(`[data-message-id="${bersCard.id}"] [data-vedmak="berserkSave"]`);
  btn?.click();
  await wait(600);
});
ok(bers.effects.find(e => e.active && e.flags?.vedmak?.berserk)?.flags.vedmak.berserk.frenzied === true,
  "повторный провал Стойкости снова вводит в исступление");

/* ---- 2. Храбрость Фрейи и Анаболические стероиды: ПЗ и безопасный откат ---- */
stepName("ПЗ: Фрейя и стероиды");
for (const [hp, max, bonus, base, want, what] of [
  [30, 30, 25, 5, 5, "раненый 5/30 +25 без урона"],
  [20, 30, 25, 5, 5, "раненый 5/30 +25, урон 10"],
  [0, 30, 25, 5, 0, "уже 0 ПЗ остаётся 0"],
  [10, 25, 25, -5, 1, "живой (10 ПЗ) после баффа из при смерти (−5) не падает ниже 1"],
  [5, 25, 10, 0, 1, "живой (5 ПЗ) при базе 0 не падает ниже 1"]
]) ok(TM.safeHpAfterBonus(hp, max, bonus, base) === want, `safeHpAfterBonus (${what}): ${TM.safeHpAfterBonus(hp, max, bonus, base)} === ${want}`);

const buffed = await Actor.create({ name: "Прогон: бафф ПЗ", type: "character", folder: folder.id });
const max0 = buffed.system.hp.max;
await buffed.update({ "system.hp.value": max0 });

// Анаболические стероиды: +10 к максимуму и текущим, выключение/включение/удаление
const ster = await give(buffed, "alchemy", "Анаболические стероиды", { quantity: 2 });
await AL.drink(buffed, ster);
await wait(400);
ok(buffed.system.hp.max === max0 + 10 && buffed.system.hp.value === max0 + 10,
  `Анаболические стероиды: ПЗ ${buffed.system.hp.value}/${buffed.system.hp.max} (ждём ${max0 + 10}/${max0 + 10})`);
const sterEff = buffed.effects.find(e => e.name === "Анаболические стероиды");
await sterEff.update({ disabled: true });
await wait(500);
ok(buffed.system.hp.max === max0 && buffed.system.hp.value === max0,
  `отключение стероидов: ПЗ ${buffed.system.hp.value}/${buffed.system.hp.max} (ждём ${max0}/${max0})`);
await sterEff.update({ disabled: false });
await wait(500);
ok(buffed.system.hp.max === max0 + 10 && buffed.system.hp.value === max0 + 10,
  `повторное включение стероидов: ПЗ ${buffed.system.hp.value}/${buffed.system.hp.max}`);
await sterEff.delete();
await wait(600);
ok(buffed.system.hp.max === max0 && buffed.system.hp.value === max0,
  `удаление стероидов: ПЗ ${buffed.system.hp.value}/${buffed.system.hp.max}`);

// Храбрость Фрейи: бафф на при смерти (−5 → +20), урон до 10 > 0, снятие не убивает (остаётся 1)
await buffed.update({ "system.hp.value": -5 });
const freyaEff = await B.applyBuff(buffed, {
  name: "Храбрость Фрейи", img: "icons/magic/defensive/barrier-shield-dome-pink.webp",
  changes: foundry.utils.deepClone(SPELL_AUTO["храбрость фрейи"].self.changes)
});
ok(buffed.system.hp.max === max0 + 25 && buffed.system.hp.value === 20,
  `Храбрость Фрейи на −5: ПЗ ${buffed.system.hp.value}/${buffed.system.hp.max} (ждём 20/${max0 + 25})`);
await buffed.update({ "system.hp.value": 10 });
await freyaEff.delete();
await wait(600);
ok(buffed.system.hp.max === max0 && buffed.system.hp.value === 1,
  `снятие Храбрости Фрейи с живого (10 ПЗ): ПЗ ${buffed.system.hp.value}/${buffed.system.hp.max} (не ниже 1)`);

// Отключение затем удаление Храбрости Фрейи — без двойного вычета
await buffed.update({ "system.hp.value": 5 });
const freya2 = await B.applyBuff(buffed, {
  name: "Храбрость Фрейи", img: "icons/magic/defensive/barrier-shield-dome-pink.webp",
  changes: foundry.utils.deepClone(SPELL_AUTO["храбрость фрейи"].self.changes)
});
await freya2.update({ disabled: true });
await wait(500);
ok(buffed.system.hp.value === 5 && buffed.system.hp.max === max0, `отключение Фрейи: ${buffed.system.hp.value}/${buffed.system.hp.max}`);
await buffed.update({ "system.hp.value": 15 });
await freya2.delete();
await wait(500);
ok(buffed.system.hp.value === 15, `удаление уже отключённой Фрейи не вычло повторно (${buffed.system.hp.value})`);

/* ----------- 3. Алхимия из PLAN 4.104 (BS, Косатка, клей и др.) ----------- */
stepName("алхимия: недуги BS, Косатка, клей");
const witcher = await Actor.create({ name: "Прогон: алхимия", type: "character", folder: folder.id });
await give(witcher, "races", "Ведьмак");

const orca = await give(witcher, "alchemy", "«Косатка»");
await AL.drink(witcher, orca);
ok(witcher.effects.some(e => e.flags?.vedmak?.underwater?.breathMult === 1.5), "«Косатка»: эффект подводного зрения и задержки дыхания ×1.5");

const wolf = await give(witcher, "alchemy", "Отвар из волколака");
await AL.drink(witcher, wolf);
ok(witcher.effects.some(e => e.flags?.vedmak?.freeRun === true), "«Отвар из волколака»: эффект бесплатного долгого бега");

const sleepless = await give(witcher, "alchemy", "Бессонник (Аер + Гидраген)");
await AL.drink(witcher, sleepless);
ok(witcher.effects.some(e => e.flags?.vedmak?.sleepless === true), "«Бессонник»: активный эффект на 8 ч");

// Травяной чай снимает тошноту и ставит эффект облегчения
await witcher.toggleStatusEffect("nauseated", { active: true });
const tea = await give(witcher, "alchemy", "Травяной чай");
await AL.drink(witcher, tea);
ok(!witcher.statuses.has("nauseated") && witcher.effects.some(e => e.flags?.vedmak?.ailmentRelief),
  "«Травяной чай»: снята тошнота, эффект облегчения на день");

// Горячий суп: −2 к СЛ недугов, не суммируется
const soup = await give(witcher, "alchemy", "Горячий суп", { quantity: 2 });
await AL.drink(witcher, soup);
await AL.drink(witcher, soup);
const soups = witcher.effects.filter(e => e.flags?.vedmak?.ailmentDcMod === -2);
ok(soups.length === 1, `«Горячий суп»: ровно 1 несуммируемый эффект (−2 СЛ недуга, найдено ${soups.length})`);

// Цитрусовая и Летняя мази, Мытые коренья, Безоар, Слёзы суккуба, Дыхание суккуба
const citrus = await give(witcher, "alchemy", "Цитрусовая мазь");
await AL.applyPreparation(witcher, citrus);
ok(witcher.effects.some(e => e.name === "Цитрусовая мазь"), "«Цитрусовая мазь»: эффект на 1d6 дн.");

const summer = await give(witcher, "alchemy", "Летняя мазь");
await AL.applyPreparation(witcher, summer);
ok(witcher.effects.some(e => e.flags?.vedmak?.weatherProtect === true), "«Летняя мазь»: защита от холода и жары");

const roots = await give(witcher, "alchemy", "Мытые коренья");
await AL.drink(witcher, roots);
ok(witcher.effects.some(e => e.name === "Мытые коренья"), "«Мытые коренья»: эффект на 1–2 дн.");

// Пиявки: первый раз — ok, второй раз в течение 2 дней — overuse
const leeches = await give(witcher, "alchemy", "Пиявки", { quantity: 2 });
await AL.applyPreparation(witcher, leeches);
ok(witcher.effects.find(e => e.flags?.vedmak?.leeches)?.flags.vedmak.leeches.overuse === false, "«Пиявки» (1-й раз): сепсис обработан, без истощения");
await AL.applyPreparation(witcher, leeches);
ok(witcher.effects.find(e => e.flags?.vedmak?.leeches)?.flags.vedmak.leeches.overuse === true, "«Пиявки» (повторно < 2 дн.): отмечено истощение");

await witcher.toggleStatusEffect("nauseated", { active: true });
const bezoar = await give(witcher, "alchemy", "Безоар из черта");
await AL.drink(witcher, bezoar);
ok(!witcher.statuses.has("nauseated"), "«Безоар из черта»: сняты внутренние симптомы");

const tears = await give(witcher, "alchemy", "Слезы суккуба");
const tearsMsg = await AL.drink(witcher, tears);
ok(tearsMsg?.content?.includes('data-vedmak="succubusMadness"'), "«Слёзы суккуба»: кнопка помутнения для здорового");

const sed0 = witcher.system.skills.seduction.mod;
const breath = await give(witcher, "alchemy", "Дыхание суккуба");
await AL.applyPreparation(witcher, breath);
ok(witcher.system.skills.seduction.mod === sed0 + 2, `«Дыхание суккуба» на себя: +2 Соблазнение (${sed0} → ${witcher.system.skills.seduction.mod})`);

// Утилитарные составы: получили кнопку apply, списывают порцию, без лишнего эффекта
for (const name of ["Могила Адды", "Невидимые чернила", "Друг отравителя", "Помощник сыщика"]) {
  const it = await give(witcher, "alchemy", name, { quantity: 2 });
  ok(it.system.use.action === "apply", `«${name}»: действие apply из справочника`);
  await AL.useAlchemical(witcher, it);
  ok(it.system.quantity === 1, `«${name}»: списана 1 порция (осталось ${it.system.quantity})`);
}

// Алхимический клей: бросок на цель → обездвижен → вырваться Силой СЛ 16
const stuck = await Actor.create({
  name: "Прогон: в клее", type: "character", folder: folder.id,
  "system.stats.body.base": 7, "system.skills.physique.value": 4
});
const stuckTok = await placeToken(stuck, 1200, 1200);
await wait(400);
stuckTok.object.setTarget(true, { releaseOthers: true });
const glue = await give(witcher, "alchemy", "Алхимический клей", { quantity: 2 });
const glueMsg = await surely(() => AL.throwItem(witcher, glue));
await wait(500);
ok(stuck.statuses.has("immobilized") && stuck.effects.some(e => e.flags?.vedmak?.glue?.dc === 16),
  "«Алхимический клей»: цель обездвижена до проверки Силы СЛ 16");
ok(glueMsg?.content?.includes('data-vedmak="glueBreak"'), "в карточке клея есть кнопка «Вырваться»");
await surely(async () => {
  const btn = ui.chat.element?.querySelector(`[data-message-id="${glueMsg.id}"] [data-vedmak="glueBreak"]`);
  btn?.click();
  await wait(600);
});
ok(!stuck.statuses.has("immobilized") && !stuck.effects.some(e => e.flags?.vedmak?.glue),
  "успех Силы СЛ 16 снял алхимический клей и обездвиживание");
stuckTok.object.setTarget(false, { releaseOthers: true });

/* -------- 4. Протез Лешего (фокус) и Масштабируемый протез (огонь) -------- */
stepName("протезы: Леший и Масштабируемый");
const mage = await Actor.create({ name: "Прогон: маг с протезом", type: "character", folder: folder.id });
const leshen = await give(mage, "gear", "Протез из дерева Древнего Лешего", { equipped: false });
ok(mage.system.derived.focus === 0, "снятый протез Лешего не даёт фокуса");
await leshen.update({ "system.equipped": true });
ok(mage.system.derived.focus === 1 && mage.system.derived.focusItem === "Протез из дерева Древнего Лешего",
  `надетый протез Лешего: фокус ${mage.system.derived.focus} («${mage.system.derived.focusItem}»)`);
const spikes = await give(mage, "gear", "Серебряные шипы на кулаках/икрах", { equipped: true });
ok(PR.prostheticStats(mage, leshen).noMods === true && !PR.prostheticStats(mage, leshen).silver,
  "протез Лешего нельзя модифицировать (noMods)");
await spikes.delete();

const scaled = await give(mage, "gear", "Масштабируемый протез", { equipped: true });
ok(mage.system.derived.fireProsthesis === "Масштабируемый протез"
  && mage.system.derived.prostheticResist.includes("fire"),
  `«Масштабируемый протез»: fireProsthesis=«${mage.system.derived.fireProsthesis}», resist=${mage.system.derived.prostheticResist.join(",")}`);
ok(PR.hasFireProsthesis(mage) && PR.prostheticFireDefense(mage).canBlockFire,
  "«Масштабируемый протез»: готов блокировать огненные атаки и заклинания");
ok(PR.prostheticFireResistReason(mage, { attack: { spell: { element: "fire" } }, damageType: "elemental" }) === "Масштабируемый протез",
  "хук сопротивления срабатывает на заклинание огня");
ok(PR.prostheticFireResistReason(mage, { attack: { spell: { element: "water" } }, damageType: "elemental" }) === "",
  "хук сопротивления НЕ срабатывает на чисто водное/ледяное заклинание");
await scaled.setFlag("vedmak", "reliability", 0);
ok(!PR.hasFireProsthesis(mage) && mage.system.derived.fireProsthesis === "",
  "сломанный (Надёжность 0) масштабируемый протез не защищает от огня");
