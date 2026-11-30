// Защита от двойного урона и повторного применения карточек (автоматика боя и ручной режим).
const saved = {
  autoDefense: game.settings.get("vedmak", "autoDefense"),
  autoDamage: game.settings.get("vedmak", "autoDamage"),
  autoApply: game.settings.get("vedmak", "autoApply")
};

const fighter = await Actor.create({
  name: "Прогон: боец (card-once)", type: "character", folder: folder.id,
  "system.stats.ref.base": 10, "system.stats.body.base": 8, "system.skills.swordsmanship.value": 6
});
const dagger = (await game.packs.get("vedmak.weapons").getDocuments()).find(w => w.name === "Кинжал").toObject();
const [blade] = await fighter.createEmbeddedDocuments("Item", [{ ...dagger, _id: undefined, system: { ...dagger.system, equipped: true } }]);
const fTok = await placeToken(fighter, 1000, 1000);

const dummy = await Actor.create({
  name: "Прогон: мишень (card-once)", type: "monster", folder: folder.id,
  "system.hp.value": 90, "system.hp.max": 90, "system.armor": 0, "system.stats.ref.base": 3
});
const dTok = await placeToken(dummy, 1100, 1000);

const waitFor = async (fn, ms = 4000) => {
  for (let i = 0; i < ms / 100; i++) {
    const v = fn();
    if (v) return v;
    await wait(100);
  }
  return fn();
};

try {
  stepName("автоматика боя: один урон");
  await game.settings.set("vedmak", "autoDefense", true);
  await game.settings.set("vedmak", "autoDamage", true);
  await game.settings.set("vedmak", "autoApply", true);

  const hp0 = dummy.system.hp.value;
  const atk = await A.attack(fighter, { kind: "weapon", itemId: blade.id }, {
    skipDialog: true, attackType: "fast", mod: 40, targets: [C.targetInfo(dTok)]
  });
  const def = await waitFor(() => game.messages.contents.find(m => m.flags.vedmak?.defense?.attackMessageId === atk.id));
  ok(!!def?.flags.vedmak.defense.hit, "автозащита сработала и пропустила удар");

  const dmg = await waitFor(() => {
    const m = game.messages.contents.find(x => x.flags.vedmak?.damage?.defenseMessageId === def.id);
    return m?.flags.vedmak?.damage?.applied ? m : null;
  });
  ok(!!dmg, "автоматика бросила и применила карточку урона");
  const hpAfterAuto = dummy.system.hp.value;
  const dealtAuto = hp0 - hpAfterAuto;
  ok(dealtAuto > 0, `ПЗ цели снялись один раз (${hp0} → ${hpAfterAuto})`);

  // Повторный вызов применения по уже применённой карточке не наносит второй урон
  await G.requestApplyDamage(dmg);
  await C.asGM("applyDamage", { messageId: dmg.id });
  await wait(300);
  ok(dummy.system.hp.value === hpAfterAuto, `повторное применение не меняет ПЗ (${dummy.system.hp.value})`);

  // Кнопка «Урон» на карточке защиты подписана «✓ Урон применён»
  await wait(300);
  const defBtn = ui.chat.element?.querySelector(`[data-message-id="${def.id}"] [data-vedmak="damage"]`);
  ok(!defBtn || /Урон применён/.test(defBtn.textContent), `кнопка на защите погашена (${defBtn?.textContent?.trim() ?? "скрыта"})`);

  // Вторая карточка урона по той же защите не применяется автоматически при autoApply
  const dupData = foundry.utils.deepClone(dmg.flags.vedmak.damage);
  dupData.applied = false;
  delete dupData.report;
  const dup = await ChatMessage.create({
    speaker: dmg.speaker, content: dmg.content, flags: { vedmak: { damage: dupData } }
  });
  await wait(600);
  ok(!dup.flags.vedmak.damage.applied && dummy.system.hp.value === hpAfterAuto,
    "вторая карточка урона по той же защите не автоприменяется");
  ok(G.damageQuotaUsed(dup), "damageQuotaUsed видит, что квота урона по защите исчерпана");

  stepName("ручной режим: защита от двойного клика");
  await game.settings.set("vedmak", "autoDefense", false);
  await game.settings.set("vedmak", "autoDamage", false);
  await game.settings.set("vedmak", "autoApply", false);
  await dummy.update({ "system.hp.value": 90 });

  const atk2 = await A.attack(fighter, { kind: "weapon", itemId: blade.id }, {
    skipDialog: true, attackType: "fast", mod: 40, targets: [C.targetInfo(dTok)]
  });
  const def2 = await D.defend(atk2, C.targetInfo(dTok), "dodge", { skipDialog: true });
  ok(!!def2?.flags.vedmak.defense.canDamage, "ручная защита зафиксировала попадание");
  const dmg2 = await G.damageFromDefense(def2, { skipDialog: true });
  ok(!!dmg2 && !dmg2.flags.vedmak.damage.applied && dummy.system.hp.value === 90,
    "в ручном режиме урон не применяется до нажатия кнопки");

  // Два одновременных применения одной карточки — урон списывается ровно один раз
  const expectedFinal = dmg2.flags.vedmak.damage.final;
  await Promise.all([G.requestApplyDamage(dmg2), G.requestApplyDamage(dmg2)]);
  await wait(500);
  ok(dmg2.flags.vedmak.damage.applied === true, "флаг applied записан на карточку");
  ok(90 - dummy.system.hp.value === expectedFinal,
    `двойной клик по «Применить» снял ровно ${expectedFinal} ПЗ (снято ${90 - dummy.system.hp.value})`);

  // Статус от приёма («Подсечка» → «Сбит с ног»): накладывается один раз и гасит кнопку
  stepName("статус от приёма один раз");
  const atkTrip = await A.attack(fighter, { kind: "weapon", itemId: blade.id }, {
    skipDialog: true, attackType: "trip", mod: 40, targets: [C.targetInfo(dTok)]
  });
  const defTrip = await D.defend(atkTrip, C.targetInfo(dTok), "dodge", { skipDialog: true });
  await C.asGM("setStatus", { uuid: dTok.uuid, status: "prone", active: true, messageId: defTrip.id });
  await wait(300);
  ok(dummy.statuses.has("prone") && G.hitStatusDone(defTrip), "статус от приёма наложен и отмечен на карточке");
  const stBtn = ui.chat.element?.querySelector(`[data-message-id="${defTrip.id}"] [data-vedmak="applyHitStatus"]`);
  ok(!stBtn || (stBtn.disabled && stBtn.dataset.done === "1"), "кнопка статуса от приёма погашена после применения");
} finally {
  for (const [k, v] of Object.entries(saved)) await game.settings.set("vedmak", k, v);
}
