// Чистка зависших эффектов (PLAN 4.146 + расширение): зависшее находится и снимается, нормальное — не трогается.
const CL = await import("/systems/vedmak/module/apps/cleanup.mjs");
const a = await Actor.create({ name: "Прогон: зависшее", type: "character", folder: folder.id });
const caster = await Actor.create({ name: "Прогон: заклинатель", type: "character", folder: folder.id });
const [spell] = await caster.createEmbeddedDocuments("Item", [{ name: "Проба поддержания", type: "spell" }]);
const fx = (name, flags, extra = {}) => ({ name, img: "icons/svg/aura.svg", flags: { vedmak: flags }, ...extra });
let normalZone = null;
try {
  await a.createEmbeddedDocuments("ActiveEffect", [
    fx("ЗАВИС: регенерация без срока", { regen: 3 }),
    fx("ЗАВИС: поддержание пропало", { spellLink: { maintain: true, casterUuid: caster.uuid, itemId: "nonexistent000" } }),
    fx("ЗАВИС: срок вышел", {}, { duration: { value: 6, units: "seconds" }, start: { time: game.time.worldTime - 600 } }),
    fx("ЗАВИС: раунды вне боя", { timed: { key: "buff:x", rounds: 3 } }),
    fx("ЗАВИС: свойства яда", { poisonMeta: { name: "Чёрный яд", dc: 15 } }),
    fx("ЗАВИС: штраф лешего", { leshenPenalty: true }),
    fx("ЗАВИС: токсичное отравление", { toxicPoison: true }),
    fx("НОРМА: бафф на 10 минут", { spellBuff: { name: "x" } }, { duration: { value: 10, units: "minutes" }, start: { time: game.time.worldTime } }),
    fx("НОРМА: поддерживается", { spellLink: { maintain: true, casterUuid: caster.uuid, itemId: spell.id } }),
    fx("НОРМА: обычный эффект", {})
  ]);
  await caster.createEmbeddedDocuments("ActiveEffect", [
    fx("НОРМА: Поддержание: Проба", { maintain: { itemId: spell.id, cost: 1 } }),
    fx("ЗАВИС: поддержание без заклинания", { maintain: { itemId: "nospell0000000", cost: 1 } })
  ]);
  await a.setFlag("vedmak", "duelResolve", 4);
  await a.setFlag("vedmak", "aim", { rounds: 2, combatId: "nonexistentCombat00" });
  await a.setFlag("vedmak", "ctRefSpent", 2);
  // Стеки и модификаторы словесного боя на актёре без активной дуэли (без duelResolve)
  await caster.setFlag("vedmak", "duelStacks", { testPair: { mock: 2 } });
  await caster.setFlag("vedmak", "duelMods", { selfDefMod: -2 });

  const [orphanRegion, okRegion] = await sc.createEmbeddedDocuments("Region", [
    {
      name: "ЗАВИС: осиротевшая зона",
      shapes: [{ type: "circle", x: 500, y: 500, radius: 100 }],
      flags: { vedmak: { zone: { actorUuid: "Actor.nonexistentCaster0", combatId: "nonexistentCombat00", itemName: "Игни" } } }
    },
    {
      name: "НОРМА: живая зона",
      shapes: [{ type: "circle", x: 800, y: 500, radius: 100 }],
      flags: { vedmak: { zone: { actorUuid: caster.uuid, combatId: null, itemName: "Ирден" } } }
    }
  ]);
  normalZone = okRegion;

  const found = CL.scanStuck().filter(f =>
    (f.actor && (f.actor.id === a.id || f.actor.id === caster.id))
    || (f.scene && f.scene.id === sc.id)
  );
  const kinds = new Set(found.map(f => f.kind));
  for (const k of Object.keys(CL.STUCK_KINDS)) ok(kinds.has(k), `найдено: ${CL.STUCK_KINDS[k].label}`);
  ok(!found.some(f => /НОРМА/.test(f.label)), "нормальные эффекты и живые зоны не попали в находки");

  const app = new CL.CleanupApp(); await app.render({ force: true }); await wait(600);
  ok(app.element.querySelectorAll("input[data-id]").length >= found.length, "окно показывает находки с галочками");
  await app.close();

  const n = await CL.clearStuck(found.filter(f => f.kind !== "duelResolve"));
  ok(n === 12, `снято ${n} из 12`);
  ok(a.effects.every(e => /НОРМА/.test(e.name)) && caster.effects.every(e => /НОРМА/.test(e.name)), "остались только нормальные эффекты");
  ok(a.getFlag("vedmak", "aim") === undefined && a.getFlag("vedmak", "ctRefSpent") === undefined, "зависшие aim и ctRefSpent сняты");
  ok(caster.getFlag("vedmak", "duelStacks") === undefined && caster.getFlag("vedmak", "duelMods") === undefined, "зависшие флаги словесного боя сняты");
  ok(!sc.regions.has(orphanRegion.id) && sc.regions.has(okRegion.id), "осиротевшая зона удалена, живая зона на сцене не тронута");
  ok(a.getFlag("vedmak", "duelResolve") === 4, "«Решимость» без галочки не тронута");
} finally {
  if (normalZone && sc.regions.has(normalZone.id)) await sc.deleteEmbeddedDocuments("Region", [normalZone.id]).catch(() => {});
}
