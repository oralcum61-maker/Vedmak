// «Ход» и «Приёмы захвата» на вкладке «Бой» сворачиваются (PLAN 4.335); свёрнутость помнит браузер
// (details[data-fold-key] → localStorage, actor-sheet-base) — переживает перерисовку и повторное открытие листа.
const until = async (fn, ms = 3000) => { for (let t = 0; t < ms; t += 80) { if (fn()) return true; await wait(80); } return !!fn(); };
const KEYS = ["combat-turn", "combat-grapple"];
const saved = KEYS.map(k => localStorage.getItem(`vedmak.fold.${k}`));
const hero = await Actor.create({ name: "Прогон: Свёртка боя", type: "character", folder: folder.id });
try {
  for (const k of KEYS) localStorage.removeItem(`vedmak.fold.${k}`);
  const sheet = hero.sheet;
  await sheet.render(true);
  await until(() => sheet.rendered);
  sheet.changeTab("combat", "primary");
  await until(() => sheet.element.querySelector('details[data-fold-key="combat-turn"]'), 4000);
  const det = k => sheet.element.querySelector(`details[data-fold-key="${k}"]`);
  ok(det("combat-turn")?.open && det("combat-grapple")?.open, "по умолчанию «Ход» и «Приёмы захвата» раскрыты");
  ok(!!det("combat-turn").querySelector('[data-action="restTurn"]') && !!det("combat-grapple").querySelector('[data-action="escapeGrapple"]'),
    "кнопки хода и захвата — внутри своих сворачиваемых блоков");
  det("combat-turn").querySelector("summary").click();
  await until(() => localStorage.getItem("vedmak.fold.combat-turn") === "0");
  ok(!det("combat-turn").open && localStorage.getItem("vedmak.fold.combat-turn") === "0", "щелчок по заголовку сворачивает «Ход» и запоминает это");
  await sheet.render({ parts: ["combat"] });
  await until(() => det("combat-turn"));
  ok(det("combat-turn") && !det("combat-turn").open && det("combat-grapple").open, "после перерисовки «Ход» свёрнут, захват раскрыт");
  await sheet.close();
  await until(() => !sheet.rendered);
  await sheet.render(true);
  await until(() => sheet.rendered);
  sheet.changeTab("combat", "primary");
  await until(() => det("combat-turn"), 4000);
  ok(!det("combat-turn").open, "после повторного открытия листа «Ход» всё ещё свёрнут");
  det("combat-turn").querySelector("summary").click();
  await until(() => localStorage.getItem("vedmak.fold.combat-turn") === "1");
  ok(det("combat-turn").open, "повторный щелчок раскрывает");
  await sheet.close();
} finally {
  KEYS.forEach((k, i) => (saved[i] === null ? localStorage.removeItem(`vedmak.fold.${k}`) : localStorage.setItem(`vedmak.fold.${k}`, saved[i])));
  await hero.delete();
}
