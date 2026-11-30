// Выбор цели баффа из союзников на сцене без предварительного выделения токенов.
const M = await import("/systems/vedmak/module/magic/cast.mjs");
const B = await import("/systems/vedmak/module/magic/buffs.mjs");

const magicPack = game.packs.get("vedmak.magic");
const mIdx = await magicPack.getIndex();
const spellEntry = mIdx.find(x => x.name === "Животная сила") ?? mIdx.find(x => x.name === "Кровь горы");
const spellSrc = (await magicPack.getDocument(spellEntry._id)).toObject();

const caster = await Actor.create({
  name: "Прогон: маг (бафф)", type: "character", folder: folder.id,
  "system.stats.will.base": 8, "system.bonus.vigor": 5, "system.sta.value": 40, "system.sta.max": 40
});
const [spell] = await caster.createEmbeddedDocuments("Item", [{ ...spellSrc, _id: undefined }]);
await placeToken(caster, 900, 1000);

const ally1 = await Actor.create({ name: "Прогон: союзник 1", type: "character", folder: folder.id });
const ally2 = await Actor.create({ name: "Прогон: союзник 2", type: "character", folder: folder.id });
const deadAlly = await Actor.create({ name: "Прогон: павший союзник", type: "character", folder: folder.id });
const hiddenAlly = await Actor.create({ name: "Прогон: скрытый союзник", type: "character", folder: folder.id });
const enemy = await Actor.create({ name: "Прогон: враг", type: "monster", folder: folder.id });

const a1Tok = await placeToken(ally1, 1050, 1000);
const a2Tok = await placeToken(ally2, 1200, 1000);
const deadTok = await placeToken(deadAlly, 1350, 1000);
const hidTok = await placeToken(hiddenAlly, 1500, 1000);
const enemyTok = await placeToken(enemy, 1650, 1000);

await deadAlly.toggleStatusEffect("dead", { active: true });
await hidTok.update({ hidden: true });
await enemyTok.update({ disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE });

try {
  stepName("фильтрация списка союзников");
  const list = B.allyChoices(caster, []);
  const uuids = list.map(x => x.uuid);
  ok(uuids.includes(a1Tok.uuid) && uuids.includes(a2Tok.uuid), "видимые живые союзники попадают в список");
  ok(!uuids.includes(deadTok.uuid), "павшие союзники исключены");
  ok(!uuids.includes(hidTok.uuid), "скрытые ведущим токены исключены");
  ok(!uuids.includes(enemyTok.uuid), "враждебные токены исключены");
  ok(list.every(x => !x.checked && !!x.img), "без целей никто не отмечен, у всех есть портрет");

  const withTarget = B.allyChoices(caster, [C.targetInfo(a1Tok)]);
  ok(withTarget.find(x => x.uuid === a1Tok.uuid)?.checked === true
    && withTarget.find(x => x.uuid === a2Tok.uuid)?.checked === false,
    "уже выделенная цель предвыбрана в списке союзников");

  stepName("выбор союзника в окне без выделения токенов");
  for (const t of [...game.user.targets]) t.setTarget(false, { releaseOthers: false });
  window.__noAutoDialog = true;

  let seenDialog = null;
  const hook1 = Hooks.once("renderDialogV2", app => setTimeout(() => {
    const inputs = [...app.element.querySelectorAll('input[name="ally"]')];
    const imgs = [...app.element.querySelectorAll(".vd-ally-img")];
    const targetInput = inputs.find(i => i.value === a2Tok.uuid);
    seenDialog = { count: inputs.length, imgs: imgs.length, hasHidden: inputs.some(i => i.value === hidTok.uuid), hasDead: inputs.some(i => i.value === deadTok.uuid) };
    if (targetInput) targetInput.checked = true;
    app.element.querySelector('footer button[data-action="cast"], footer button.default, footer button')?.click();
  }, 80));

  const card1 = await M.castSpell(caster, spell);
  Hooks.off("renderDialogV2", hook1);
  ok(seenDialog?.count === 2 && seenDialog?.imgs === 2, `в окне 2 союзника с портретами (${JSON.stringify(seenDialog)})`);
  ok(!seenDialog?.hasHidden && !seenDialog?.hasDead, "в окне нет скрытых и павших токенов");
  ok(card1?.flags.vedmak?.attack?.targets?.some(t => t.tokenUuid === a2Tok.uuid)
    && card1.flags.vedmak.attack.targets.length === 1,
    "выбранный в окне союзник 2 стал целью заклинания");

  stepName("предвыбор уже выделенного токена в окне");
  a1Tok.object.setTarget(true, { releaseOthers: true });
  let prechecked = null;
  const hook2 = Hooks.once("renderDialogV2", app => setTimeout(() => {
    const inputs = [...app.element.querySelectorAll('input[name="ally"]')];
    prechecked = {
      a1: inputs.find(i => i.value === a1Tok.uuid)?.checked,
      a2: inputs.find(i => i.value === a2Tok.uuid)?.checked
    };
    app.element.querySelector('footer button[data-action="cast"], footer button.default, footer button')?.click();
  }, 80));

  const card2 = await M.castSpell(caster, spell);
  Hooks.off("renderDialogV2", hook2);
  ok(prechecked?.a1 === true && prechecked?.a2 === false, `выделенный союзник 1 предвыбран (${JSON.stringify(prechecked)})`);
  ok(card2?.flags.vedmak?.attack?.targets?.some(t => t.tokenUuid === a1Tok.uuid),
    "предвыбранный союзник 1 ушёл в цели карточки");
} finally {
  window.__noAutoDialog = false;
  for (const t of [...game.user.targets]) t.setTarget(false, { releaseOthers: false });
}
