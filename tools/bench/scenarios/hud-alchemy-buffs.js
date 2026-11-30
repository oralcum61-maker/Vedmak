// Худ 2.0: быстрый доступ к Алхимии (чип, попап с группами, клик списал заряд и закрыл попап)
// и полоса активных баффов, эффектов, статусов и таймеров (зелье, «Страх», Ирден, Щит, поддержание).
const { CombatHud } = await import("/systems/vedmak/module/apps/combat-hud.mjs");
const Z = await import("/systems/vedmak/module/combat/zones.mjs");
const { zoneAuraFor } = await import("/systems/vedmak/module/config/magic.mjs");

const pack = game.packs.get("vedmak.pregens");
const docs = await pack.getDocuments();
const src = name => docs.find(d => d.name.startsWith(name));
const geralt = await Actor.create({ ...src("Геральт").toObject(), folder: folder.id });
const yen = await Actor.create({ ...src("Йеннифэр").toObject(), folder: folder.id });

// Контрольный ведьмачий эликсир с точным сроком 5 раундов (без диалогов и случайных костей)
const [testElixir] = await geralt.createEmbeddedDocuments("Item", [{
  name: "Тестовая Ласточка",
  type: "alchemical",
  img: "icons/consumables/potions/potion-bottle-corked-red.webp",
  system: {
    kind: "elixir",
    quantity: 2,
    toxicity: 25,
    duration: "5 раундов",
    durationRounds: 5,
    effect: "Регенерация +3 ПЗ за ход",
    use: { action: "drink", regen: 3 }
  }
}]);

const tG = await placeToken(geralt, 1000, 1000);
const tY = await placeToken(yen, 1500, 1000);
await game.settings.set("vedmak", "combatHudCollapsed", false);

const hudEl = () => document.querySelector("#vedmak-combat-hud .hm");
const settle = async (ms = 450) => { await wait(ms); for (let i = 0; i < 20 && CombatHud.instance.rendering; i++) await wait(50); };
const click = el => el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
const waitFor = async (fn, ms = 3000) => {
  for (let i = 0; i < ms / 100; i++) {
    const v = fn();
    if (v) return v;
    await wait(100);
  }
  return fn();
};

let combat = null;
const regions = [];
try {
  // Начинаем бой, чтобы раундовые таймеры зелий, статусов и зон считались в раундах
  combat = await Combat.create({ scene: sc.id, active: true });
  await combat.createEmbeddedDocuments("Combatant", [
    { tokenId: tG.id, sceneId: sc.id, actorId: geralt.id, initiative: 20 },
    { tokenId: tY.id, sceneId: sc.id, actorId: yen.id, initiative: 10 }
  ]);
  await combat.startCombat();

  tG.object.control({ releaseOthers: true });
  await settle(700);
  const hm = hudEl();
  ok(!!hm, "HUD отображается для Геральта в бою");
  const widthBefore = Math.round(hm.getBoundingClientRect().width);

  stepName("чип «Алхимия» и попап со списком составов");
  const alcChip = hm.querySelector('.hm-chip.alc[data-action="togglePop"][data-pop="alc"]');
  ok(!!alcChip, "чип «Алхимия» присутствует в HUD");
  ok(Number(alcChip?.querySelector("sup")?.textContent.trim()) >= 2, `счётчик алхимии на чипе: ${alcChip?.querySelector("sup")?.textContent.trim()}`);

  click(alcChip);
  await settle(450);
  const pop = hudEl()?.querySelector(".hm-pop.alc");
  ok(!!pop, "попап алхимии открылся");
  ok(pop?.querySelectorAll(".hm-cap").length >= 1, "составы сгруппированы по категориям");
  const elixirBtn = pop?.querySelector(`.hm-flask[data-item-id="${testElixir.id}"]`);
  ok(!!elixirBtn, "тестовый эликсир отображается в списке алхимии");
  ok(elixirBtn?.querySelector(".q")?.textContent.trim() === "×2", `остаток на карточке: ${elixirBtn?.querySelector(".q")?.textContent.trim()}`);
  ok(/\+25/.test(elixirBtn?.querySelector(".vb")?.textContent ?? ""), "токсичность +25% показана на карточке");

  stepName("клик по зелью: списание, закрытие попапа и эффект в полосе баффов");
  click(elixirBtn);
  await settle(800);
  ok(!hudEl()?.querySelector(".hm-pop.alc"), "клик по зелью закрыл попап алхимии");
  ok(geralt.items.get(testElixir.id)?.system.quantity === 1, `количество зелья списалось: 2 → ${geralt.items.get(testElixir.id)?.system.quantity}`);
  const alchEff = geralt.effects.find(e => e.flags?.vedmak?.alchemy?.itemName === testElixir.name);
  ok(!!alchEff, "создан активный эффект эликсира");

  const tray1 = hudEl()?.querySelector(".hm-tray");
  ok(!!tray1, "появилась полоса активных эффектов HUD");
  const alchBuff = tray1?.querySelector(`.hm-buff.t-alch[data-effect-id="${alchEff?.id}"]`);
  ok(!!alchBuff, "эликсир показан в полосе баффов с изумрудным акцентом (t-alch)");
  ok(alchBuff?.querySelector(".hm-btimer")?.textContent.trim() === "5 р.", `таймер эликсира в HUD: ${alchBuff?.querySelector(".hm-btimer")?.textContent.trim()}`);
  ok(Math.abs(Math.round(hudEl().getBoundingClientRect().width) - widthBefore) <= 1, "появление полосы баффов не меняет ширину HUD");

  stepName("статус «Страх» с таймером и быстрое открытие «Состояний»");
  await G.applyStatus(geralt, "frightened", 3);
  await settle(600);
  const fearBuff = hudEl()?.querySelector('.hm-tray .hm-buff.t-bad[data-status="frightened"]');
  ok(!!fearBuff, "статус «Страх» появился в полосе баффов с красным акцентом (t-bad)");
  ok(fearBuff?.querySelector(".hm-btimer")?.textContent.trim() === "3 р.", `таймер «Страха» в HUD: ${fearBuff?.querySelector(".hm-btimer")?.textContent.trim()}`);
  ok(/Страх/.test(fearBuff?.dataset.tooltip ?? ""), "тултип «Страха» содержит название статуса");

  click(fearBuff);
  await settle(450);
  ok(!!hudEl()?.querySelector(".hm-pop.act .hm-states"), "клик по статусу в полосе баффов открыл попап «Состояния»");
  click(hudEl()?.querySelector('[data-action="togglePop"][data-pop="act"]'));
  await settle(300);

  stepName("аура Ирдена, щит Квена и поддерживаемое заклинание в полосе HUD");
  const yrden = await Z.createZone(
    { type: "circle", x: 1050, y: 1050, radius: 160 },
    { name: "Ирден", actor: yen, itemName: "Ирден", duration: { rounds: 4 },
      extra: { aura: { ...zoneAuraFor("Ирден"), value: 3 } } }
  );
  regions.push(yrden);
  const yrdenEff = await waitFor(() => geralt.effects.find(e => e.flags?.vedmak?.zoneAura === yrden.id));
  ok(!!yrdenEff, "аура Ирдена наложилась на Геральта");
  await settle(600);
  const yrdenBuff = hudEl()?.querySelector(`.hm-tray .hm-buff.t-arcane[data-effect-id="${yrdenEff?.id}"]`);
  ok(!!yrdenBuff, "Ирден показан в полосе баффов с фиолетовым акцентом (t-arcane)");
  ok(/Ирден/.test(yrdenBuff?.dataset.tooltip ?? ""), "тултип Ирдена содержит название и эффект");
  ok(yrdenBuff?.querySelector(".hm-btimer")?.textContent.trim() === "4 р.", `таймер Ирдена: ${yrdenBuff?.querySelector(".hm-btimer")?.textContent.trim()}`);

  // Щит (Квен) и поддерживаемый эффект
  await geralt.update({ "system.shield.value": 15, "system.shield.max": 15 });
  const [maintEff] = await geralt.createEmbeddedDocuments("ActiveEffect", [{
    name: "Поддержание: Активный щит",
    img: "icons/magic/defensive/shield-barrier-glowing-blue.webp",
    flags: { vedmak: { maintain: { itemId: "test-maint", cost: 2 } } }
  }]);
  await settle(600);
  const shieldMeter = hudEl()?.querySelector(".hm-tray .hm-meter.m-shield");
  ok(!!shieldMeter && shieldMeter.querySelector("b")?.textContent.trim() === "15", "компактный индикатор Щита (15) показан в HUD");
  const maintBuff = hudEl()?.querySelector(`.hm-tray .hm-buff[data-buff-kind="maintain"][data-effect-id="${maintEff?.id}"]`);
  ok(!!maintBuff && maintBuff.querySelector(".hm-btimer")?.textContent.trim() === "∞", "поддерживаемое заклинание отображается с бейджем «∞»");
} finally {
  if (combat) await combat.delete().catch(() => {});
  await Z.removeZones(regions).catch(() => {});
  canvas.tokens.releaseAll();
  await settle(300);
}
