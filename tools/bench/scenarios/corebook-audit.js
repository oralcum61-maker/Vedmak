// Аудит корника (PLAN 4.305): быстрое выхватывание (+3 к инициативе на раунд, −3 к атаке, стр. 153), лук без быстрой
// атаки (стр. 153), атака в воде (стр. 165), освещение на Экране ведущего (стр. 58).
const CT = await import("/systems/vedmak/module/apps/combat-tracker.mjs");
const CFG = await import("/systems/vedmak/module/config/combat.mjs");

const hero = await Actor.create({ name: "Прогон: первый", type: "character", folder: folder.id });
const hTok = await placeToken(hero, 1000, 1000);
const archer = await Actor.create({ name: "Прогон: лучник", type: "character", folder: folder.id });
const weapons = await game.packs.get("vedmak.weapons").getDocuments();
const bow = weapons.find(w => w.system.isBow && !w.system.effect?.("slowReload")).toObject();
const [bowItem] = await archer.createEmbeddedDocuments("Item", [{ ...bow, _id: undefined, system: { ...bow.system, equipped: true } }]);
const aTok = await placeToken(archer, 1100, 1000);
const late = await Actor.create({ name: "Прогон: догоняющий", type: "character", folder: folder.id });
const lTok = await placeToken(late, 1200, 1000);

let combat = null;
try {
  stepName("лук");
  const src = A.attackSources(archer).find(s => s.item?.id === bowItem.id);
  ok(!!src && !src.types.fast && !!src.types.strong, `у лука «${bowItem.name}» нет быстрой атаки (стр. 153)`);
  ok(CFG.ATTACK_SITUATIONS.water?.mod === -2, "атака в воде −2 (стр. 165)");

  stepName("быстрое выхватывание");
  combat = await Combat.create({ scene: canvas.scene.id });
  await combat.createEmbeddedDocuments("Combatant", [
    { tokenId: hTok.id, actorId: hero.id, initiative: 20 },
    { tokenId: aTok.id, actorId: archer.id, initiative: 10 },
    { tokenId: lTok.id, actorId: late.id, initiative: 18 }
  ]);
  await combat.startCombat();
  await wait(600);
  const cA = combat.combatants.find(c => c.actorId === archer.id);
  const cL = combat.combatants.find(c => c.actorId === late.id);
  const cH = combat.combatants.find(c => c.actorId === hero.id);
  ok(combat.combatant?.id === cH.id, "ходит первый (инициатива 20)");
  ok(!CT.canQuickDraw(combat, cH), "тот, кто уже ходит, выхватывание не заявляет");
  ok(CT.canQuickDraw(combat, cA), "лучник до своего хода может заявить выхватывание");
  await CT.requestQuickDraw(combat, cA);
  await wait(300);
  ok(cA.initiative === 13 && cA.getFlag("vedmak", "quickDraw")?.initiative === 10, `инициатива лучника 10 → ${cA.initiative}`);
  ok(combat.combatant?.id === cH.id, "текущий боец не сменился");
  ok(!CT.canQuickDraw(combat, cA), "второй раз за раунд нельзя");
  await CT.requestQuickDraw(combat, cL);
  await wait(300);
  ok(cL.initiative > 18 && cL.initiative < 20, `догоняющий не обгоняет ходящего: 18 → ${cL.initiative}`);

  const atk = await A.attack(archer, { kind: "weapon", itemId: bowItem.id }, { skipDialog: true, attackType: "single", situations: ["aim2"], targets: [C.targetInfo(hTok)] });
  const parts = atk.flags.vedmak.attack.roll.parts;
  ok(parts.some(p => p.label === "Быстрое выхватывание" && p.value === -3), "атака лучника в этом раунде с −3");
  ok(!parts.some(p => /Прицеливание/.test(p.label)), "прицеливание при выхватывании не действует");

  await combat.nextRound();
  await wait(600);
  ok(cA.initiative === 10 && !cA.getFlag("vedmak", "quickDraw"), `в новом раунде инициатива лучника снова ${cA.initiative}`);
  ok(cL.initiative === 18, `и у догоняющего снова ${cL.initiative}`);
  const atk2 = await A.attack(archer, { kind: "weapon", itemId: bowItem.id }, { skipDialog: true, attackType: "single", targets: [C.targetInfo(hTok)] });
  ok(!atk2.flags.vedmak.attack.roll.parts.some(p => p.label === "Быстрое выхватывание"), "в следующем раунде штрафа нет");

  stepName("экран ведущего");
  const SK = await import("/systems/vedmak/module/config/skills.mjs");
  ok(SK.LIGHT_MODS.filter(m => m.value).length === 3, "освещение: яркий +2, слабый +2, темнота +5 (стр. 58)");
} finally {
  if (combat) await combat.delete().catch(() => {});
}
