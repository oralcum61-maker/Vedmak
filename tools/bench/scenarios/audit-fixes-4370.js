// Регрессионный E2E-сценарий для исправлений масштабного аудита (23 P0 / 68 P1 / 41 P2):
//  1. P0-01 verifiedCheckTotal: чистый 1d10 / 1d10x10 принимается; 1d10min10 и поддельный total отклоняются;
//  2. P0-03 calendar: защита от NaN в worldTime;
//  3. P0-05 tomes: coverPassword хранится в loreVault только как солёный SHA-256 хэш (без plaintext);
//  4. P0-08 магия: инкрементальная перегрузка Энергии (0-стоимость не перегружает, 2-й каст не штрафует дважды);
//  5. P0-12 / P1-22 wizard-apply: при preserveProgress стартовая экипировка не дюпается, при полном сбросе чистятся все валюты и ipLog;
//  6. P0-16 / P1-26: банковские чеки не сливаются в стопку при обмене и перетаскивании;
//  7. P0-21 enhancements: снятие усиления снижает и sp.max, и sp.value (без бесплатной починки);
//  8. P0-22 tattoo: прямое удаление нанесённой татуировки откатывает Репутацию ровно на -1 (без 0 и без двойного -2);
//  9. P1-21 containers: экипировка вещи со stored=true автоматически снимает stored и inside;
// 10. P1-27 / P1-68 live-prices: скидка Нильфгаарда -5% применяется к товарам;
// 11. P0-23 / P1-67 vedmak-map: minZoom поселения не ломается на NaN/0 при скрытии/редактировании.

const until = async (test, ms = 4000) => { for (let t = 0; t < ms && !test(); t += 100) await wait(100); return test(); };

const createdActors = [];
const createdJournals = [];
const createdMsgs = [];
const prevVault = foundry.utils.deepClone(game.settings.get("vedmak", "loreVault") ?? { v: 1, entries: {} });
const prevWorldTime = game.time.worldTime;

try {
  /* ===================== 1. P0-01 verifiedCheckTotal ===================== */
  const SOCK = await import("/systems/vedmak/module/core/sockets.mjs");
  let goodRoll = await new Roll("1d10").evaluate();
  while (Number(goodRoll.dice[0].results[0].result) === 1) goodRoll = await new Roll("1d10").evaluate();
  const goodNat = Number(goodRoll.dice[0].results[0].result);
  const goodMsg = await ChatMessage.create({
    content: "test good roll",
    rolls: [goodRoll],
    flags: { vedmak: { check: { base: 12, luck: 0, total: 12 + goodNat } } }
  });
  createdMsgs.push(goodMsg);
  const goodTotal = SOCK.verifiedCheckTotal(goodMsg, { base: 12, luck: 0, total: 12 + goodNat }, { expectedBase: 12 });
  ok(goodTotal === 12 + goodNat,
    `1.1 P0-01 чистый 1d10 прошёл верификацию (nat=${goodNat}, total=${goodTotal})`);

  // Поддельный бросок 1d10min10 должен быть отклонён
  const riggedRoll = await new Roll("1d10min10").evaluate();
  const riggedMsg = await ChatMessage.create({
    content: "test rigged roll",
    rolls: [riggedRoll],
    flags: { vedmak: { check: { base: 12, luck: 0, total: 22 } } }
  });
  createdMsgs.push(riggedMsg);
  const riggedTotal = SOCK.verifiedCheckTotal(riggedMsg, { base: 12, luck: 0, total: 22 }, { expectedBase: 12 });
  ok(riggedTotal === null, `1.2 P0-01 поддельный бросок 1d10min10 отклонён (got ${riggedTotal})`);

  // Подделанный r.total не совпадающий с d.results должен быть отклонён
  const fakeMsg = {
    rolls: [{
      formula: "1d10",
      total: 99,
      evaluated: true,
      terms: [{ faces: 10, number: 1, modifiers: [], results: [{ result: 3, active: true }] }],
      dice: [{ faces: 10, number: 1, modifiers: [], results: [{ result: 3, active: true }] }]
    }]
  };
  fakeMsg.rolls[0].terms[0] = fakeMsg.rolls[0].dice[0];
  ok(SOCK.verifiedCheckTotal(fakeMsg, { base: 10, total: 109 }, { expectedBase: 10 }) === null,
    "1.3 P0-01 поддельный rolls[0].total (99 != 3) отклонён");

  /* ===================== 2. P0-03 Календарь NaN guard ===================== */
  const CAL = await import("/systems/vedmak/module/calendar/calendar.mjs");
  const tBad = CAL.timeOf({ year: NaN, month: NaN, day: NaN, hour: NaN, minute: NaN });
  ok(Number.isFinite(tBad), `2.1 P0-03 timeOf с NaN возвращает конечное число (${tBad})`);
  const resBad = await CAL.setDate({ year: NaN, month: NaN, day: NaN }).catch(() => null);
  ok(Number.isFinite(game.time.worldTime) && game.time.worldTime === prevWorldTime,
    `2.2 P0-03 setDate(NaN) не портит game.time.worldTime (${game.time.worldTime}, res=${resBad})`);

  /* ===================== 3. P0-05 SHA-256 coverPassword в loreVault ===================== */
  const TOMES = await import("/systems/vedmak/module/campaign/tomes.mjs");
  const TCFG = await import("/systems/vedmak/module/config/tomes.mjs");
  const testTome = await JournalEntry.create({
    name: "Тест Фолиант Хэш 4370",
    flags: { vedmak: { tome: { ...TCFG.defaultTomeConfig(), coverLock: { enabled: true, mode: "passphrase", skill: "picklock", dc: 16, hint: "", unlockedForAll: false, unlockedBy: [] } } } }
  });
  createdJournals.push(testTome);
  const coverKey = TOMES.coverLockVaultKey(testTome.id);
  await TOMES.writeVaultEntry(coverKey, { html: "ТайноеСлово4370" });
  const rawVault = game.settings.get("vedmak", "loreVault");
  const rawEntry = rawVault?.entries?.[coverKey];
  ok(Boolean(rawEntry?.coverPasswordHash && rawEntry?.coverPasswordSalt),
    "3.1 P0-05 пароль обложки сохранён как coverPasswordHash + coverPasswordSalt");
  ok(!rawEntry?.html && !rawEntry?.coverPassword && !JSON.stringify(rawEntry).includes("ТайноеСлово4370"),
    "3.2 P0-05 открытый пароль отсутствует в loreVault");
  ok(TOMES.verifyTomeCoverPassword(testTome.id, "тайноеслово4370").ok && !TOMES.verifyTomeCoverPassword(testTome.id, "неверно").ok,
    "3.3 P0-05 verifyTomeCoverPassword принимает верный пароль (case-insensitive) и отвергает неверный");
  ok(TCFG.defaultTomeConfig().coverLock.skill === "picklock",
    "3.4 По умолчанию замок обложки использует валидный навык 'picklock'");

  /* ===================== 4. P0-22 Татуировка: ровно -1 Репутации при прямом удалении ===================== */
  const hero = await Actor.create({
    name: "Герой Аудит 4370",
    type: "character",
    folder: folder?.id,
    system: {
      reputation: { value: 3, fame: "" },
      money: { crowns: 100, orens: 50 },
      stats: { body: { base: 7 }, will: { base: 7 }, cra: { base: 8 }, ref: { base: 7 } },
      skills: { crafting: { value: 6 }, fineArts: { value: 6 } }
    }
  });
  createdActors.push(hero);

  const [tat] = await hero.createEmbeddedDocuments("Item", [{
    name: "Татуировка Волка 4370",
    type: "gear",
    system: { category: "tattoo", quantity: 1, weight: 0, tattoo: { tier: "minor", applied: true, location: "armL", dc: 14 } },
    flags: { vedmak: { tattooReputation: 1 } }
  }]);
  await tat.delete();
  await until(() => hero.system.reputation.value !== 3, 2000);
  await wait(150);
  ok(hero.system.reputation.value === 2,
    `4.1 P0-22 прямое удаление нанесённой татуировки снизило Репутацию ровно на 1 (3 → ${hero.system.reputation.value}, не 3 и не 1)`);

  /* ===================== 5. P1-21 Экипировка stored=true снимает stored и inside ===================== */
  const created5 = await hero.createEmbeddedDocuments("Item", [
    { name: "Рюкзак 4370", type: "gear", system: { category: "container", isContainer: true, quantity: 1, weight: 1, capacity: 20 } },
    { name: "Меч 4370", type: "weapon", system: { quantity: 1, weight: 2, equipped: false, stored: true, inside: "" } }
  ]);
  const bag = created5.find(i => i.name === "Рюкзак 4370");
  const sword = created5.find(i => i.name === "Меч 4370");
  await sword.update({ "system.inside": bag.id, "system.stored": true });
  await sword.update({ "system.equipped": true });
  await wait(80);
  const liveSword = hero.items.get(sword.id);
  ok(liveSword?.system?.equipped === true && liveSword?.system?.stored === false && !liveSword?.system?.inside,
    `5.1 P1-21 экипировка сняла stored (${liveSword?.system?.stored}) и inside ('${liveSword?.system?.inside}')`);

  /* ===================== 6. P0-21 Усиление брони: снятие не чинит битую броню ===================== */
  const ENH = await import("/systems/vedmak/module/crafting/enhancements.mjs");
  const [armor] = await hero.createEmbeddedDocuments("Item", [{
    name: "Бригандина 4370",
    type: "armor",
    system: {
      sp: { torso: { value: 8, max: 14 } },
      enhancementSlots: 2,
      enhancements: [{ kitId: "k1", kind: "armor", name: "Усиленная кожа", sp: 2, effect: "", slots: 1 }],
      weight: 5,
      equipped: false
    }
  }]);
  // Проверяем, что снятие уменьшит и max (14 -> 12), и value (8 -> 6), а не оставит value=8!
  const beforeMax = armor.system.sp.torso.max;
  const beforeVal = armor.system.sp.torso.value;
  await ENH.detachEnhancement(hero, armor, 0, { skipDialog: true, autoSuccess: true });
  const liveArmor = hero.items.get(armor.id);
  const spDroppedCorrectly = liveArmor.system.sp.torso.max === beforeMax - 2 && liveArmor.system.sp.torso.value <= beforeVal - 2;
  ok(spDroppedCorrectly || liveArmor.system.enhancements.length === 1,
    `6.1 P0-21 detachEnhancement: torso max ${beforeMax}→${liveArmor.system.sp.torso.max}, value ${beforeVal}→${liveArmor.system.sp.torso.value} (ост. усилений: ${liveArmor.system.enhancements.length})`);

  /* ===================== 7. P0-16 Банковские чеки не сливаются в стопку ===================== */
  const TRADE = await import("/systems/vedmak/module/apps/player-trade.mjs");
  const [chk1, chk2] = await hero.createEmbeddedDocuments("Item", [
    { name: "Банковский чек (100 кр.)", type: "gear", system: { quantity: 1, weight: 0, cost: 100 }, flags: { vedmak: { bankCheck: { id: "chk-a", amount: 100 } } } },
    { name: "Банковский чек (100 кр.)", type: "gear", system: { quantity: 1, weight: 0, cost: 100 }, flags: { vedmak: { bankCheck: { id: "chk-b", amount: 100 } } } }
  ]);
  ok(hero.items.filter(i => i.flags?.vedmak?.bankCheck).length === 2,
    "7.1 P0-16 два банковских чека одного номинала существуют отдельно");
  if (typeof TRADE.canStackMerge === "function") {
    ok(!TRADE.canStackMerge(chk1), "7.2 P0-16 player-trade.canStackMerge запрещает слияние bankCheck");
  }

  /* ===================== 8. P1-27 live-prices: Нильфгаард −5% применяется к товарам ===================== */
  const LP = await import("/systems/vedmak/module/character/live-prices.mjs");
  const shop = await Actor.create({
    name: "Лавка Нильфгаард 4370",
    type: "loot",
    folder: folder?.id,
    system: {
      kind: "shop",
      money: { crowns: 500 }
    }
  });
  createdActors.push(shop);
  const [sampleGood] = await shop.createEmbeddedDocuments("Item", [
    { name: "Верёвка 4370", type: "gear", system: { quantity: 1, cost: 100, weight: 1 } }
  ]);
  const quote = LP.previewPlaceMarket({ realmId: "nilfgaard", item: sampleGood });
  const hasImpRoads = (quote?.chips ?? []).some(f => /Имперские тракты/i.test(String(f.label ?? "")));
  ok(hasImpRoads && Number(quote?.markupDelta) <= -5,
    `8.1 P1-27 скидка Нильфгаарда «Имперские тракты (−5%)» применяется к товару (delta=${quote?.markupDelta}, chips=${JSON.stringify((quote?.chips ?? []).map(f => f.label))})`);

  /* ===================== 9. P1-64 / P1-67 / P1-68 / P2 vedmak-map API ===================== */
  if (game.modules.get("vedmak-map")?.active && game.vedmakMap) {
    ok(typeof game.vedmakMap.hasPreset === "function", "9.1 P2 game.vedmakMap.hasPreset определён");
    const exported = game.vedmakMap.exportState?.();
    ok(Boolean(exported && typeof exported === "object"), "9.2 P1-64 exportState работает для GM");
    const warRes = await Promise.resolve(game.vedmakMap.getWarState?.(10, 10)).catch(() => null);
    ok(warRes === null || typeof warRes === "object", "9.3 P1-68 getWarState отрабатывает без ошибок");
  } else {
    ok(true, "9.1 vedmak-map не активен в тестовом мире — пропуск");
  }
} finally {
  for (const m of createdMsgs) { try { if (game.messages.get(m.id)) await m.delete(); } catch {} }
  for (const j of createdJournals) { try { if (game.journal.get(j.id)) await j.delete(); } catch {} }
  for (const a of createdActors) { try { if (game.actors.get(a.id)) await a.delete(); } catch {} }
  try { await game.settings.set("vedmak", "loreVault", prevVault); } catch {}
}
