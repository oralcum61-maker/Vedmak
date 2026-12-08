// Худ (PLAN 4.318): у второго гнезда цепи — своя кнопка смены; в списке «В это гнездо» любой удар в руках (оружие,
// кулак, пинок), оружие из ножен встаёт именно в то гнездо, у которого открыт список.
const CombatHud = game.vedmak.hud;
const docs = await game.packs.get("vedmak.pregens").getDocuments();
const geralt = await Actor.create({ ...docs.find(d => d.name.startsWith("Геральт")).toObject(), folder: folder.id });
const tok = await placeToken(geralt, 1000, 1000);
await game.settings.set("vedmak", "combatHudCollapsed", false);
const hudEl = () => document.querySelector("#vedmak-combat-hud .hm");
const settle = async (ms = 450) => { await wait(ms); for (let i = 0; i < 20 && CombatHud.instance.rendering; i++) await wait(50); };
const click = el => el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
const sockKeys = () => [...(hudEl()?.querySelectorAll(".hm-sock") ?? [])].map(s => s.dataset.key ?? "");
try {
  // Одно оружие в руках, остальное — в ножнах
  const weapons = geralt.itemTypes.weapon.filter(w => w.system.category !== "natural");
  ok(weapons.length >= 2, `у Геральта ${weapons.length} оружия`);
  await geralt.updateEmbeddedDocuments("Item", weapons.map((w, i) => ({ _id: w.id, "system.equipped": i === 0, "system.stored": false })));
  await geralt.unsetFlag("vedmak", "hudSockets");
  tok.object.control({ releaseOthers: true });
  await settle(800);
  const btnR = hudEl()?.querySelector(".hm-wing.r .hm-wswap-btn.r");
  ok(!!btnR && !!hudEl()?.querySelector(".hm-wing.l .hm-wswap-btn"), "кнопка смены — у обоих гнёзд");
  const before = sockKeys();
  ok(before.length === 2 && before[1], `гнёзда до смены: ${before.join(" | ")}`);

  click(btnR); await settle();
  const pop = hudEl()?.querySelector(".hm-pop.weapons");
  ok(pop?.classList.contains("side-r") && /Второе гнездо/.test(pop.querySelector("h4")?.textContent ?? ""), "список второго гнезда открылся справа");
  const choices = [...(pop?.querySelectorAll('[data-action="socketSet"]') ?? [])];
  ok(choices.length >= 1 && choices.every(c => c.dataset.slot === "1"), `«В это гнездо»: ${choices.length} ударов`);
  const pick = choices.find(c => c.dataset.socketKey !== before[1]);
  click(pick); await settle(700);
  ok(sockKeys()[1] === pick?.dataset.socketKey, `второе гнездо сменилось на ${pick?.dataset.socketKey}`);

  // Оружие из ножен, взятое из списка второго гнезда, встаёт во второе гнездо
  click(hudEl()?.querySelector(".hm-wing.r .hm-wswap-btn.r")); await settle();
  const sheathed = hudEl()?.querySelector('.hm-pop.weapons [data-action="swapWeapon"]:not(.on)');
  const wid = sheathed?.dataset.itemId;
  ok(!!wid, "в списке есть оружие в ножнах");
  click(sheathed); await settle(900);
  ok(geralt.items.get(wid)?.system.equipped === true, "оружие из ножен взято в руки");
  ok(sockKeys()[1]?.endsWith(`:${wid}`), `оно встало во второе гнездо (${sockKeys()[1]})`);

  // Левое гнездо — свой список
  click(hudEl()?.querySelector(".hm-wing.l .hm-wswap-btn")); await settle();
  ok(/Первое гнездо/.test(hudEl()?.querySelector(".hm-pop.weapons h4")?.textContent ?? "") && hudEl()?.querySelector(".hm-pop.weapons.side-l"),
    "у первого гнезда — свой список слева");
  CombatHud.instance.setPop(null);
} finally {
  canvas.tokens.releaseAll();
  await geralt.delete();
}
