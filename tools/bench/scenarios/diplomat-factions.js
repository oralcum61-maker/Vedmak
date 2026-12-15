// «Книга дипломата» (PLAN 4.314): при включённом хоумруле в мире все 32 фракции книги, а не 10 базовых.
// Старые одноимённые записи дополняются группой и преимуществами, удалённая ведущим фракция не возвращается,
// сброс возвращает все, доска заказов показывает фракции по группам.

const KEYS = ["diplomatsLedger", "factions"];
const orig = Object.fromEntries(KEYS.map(k => [k, foundry.utils.deepClone(game.settings.get("vedmak", k))]));
const contracts = game.vedmak.contracts;
const until = async (fn, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(80); } return !!fn(); };

try {
  await game.settings.set("vedmak", "diplomatsLedger", false);
  await game.settings.set("vedmak", "factions", { seeded: false, list: [] });
  await wait(150);
  ok(contracts.factions().length === 10, `Без хоумрула — 10 базовых фракций (${contracts.factions().length})`);

  await game.settings.set("vedmak", "diplomatsLedger", true);
  const full = await until(() => contracts.factions().length === 34);
  const list = contracts.factions();
  ok(full, `С хоумрулом в мире 32 фракции книги и 2 базовые сверх неё — Новиград, Туссент (${list.length})`);
  const missing = contracts.FACTIONS_CATALOG.filter(c => !list.some(f => f.id === c.id)).map(c => c.name);
  ok(!missing.length, `Нет недостающих фракций книги (${missing.join(", ") || "—"})`);
  const missingCrests = list.filter(f => !contracts.factionCrest(f)).map(f => f.id);
  ok(!missingCrests.length, `Все 34 фракции имеют путь к гербу (${missingCrests.join(", ") || "ok"})`);
  const red = list.find(f => f.id === "redania");
  ok(red?.name === "Королевство Редания" && red.group === "kingdoms" && !!red.allyPerk && !!red.championPerk,
    `Старая запись Редании сохранила имя и получила группу и преимущества (${red?.name}, ${red?.group})`);
  ok(list.find(f => f.id === "havekar")?.group === "underworld", "Гавенкары в группе «Мародёры и преступный мир»");
  ok(list.filter(f => f.id === "temeria").length === 1, "Темерия не задвоилась");

  await contracts.removeFaction("havekar");
  await wait(150);
  ok(!contracts.factions().some(f => f.id === "havekar"), "Ведущий удалил Гавенкаров");
  ok((game.settings.get("vedmak", "factions").removed ?? []).includes("havekar"), "Удаление запомнено");
  const added = await contracts.ensureCatalogFactions();
  ok(added === 0 && !contracts.factions().some(f => f.id === "havekar"), "Дополнение не вернуло удалённую фракцию");
  await contracts.saveFactions(contracts.factions().map(f => f.id === "redania" ? { ...f, gmNotes: "правка" } : f));
  ok((game.settings.get("vedmak", "factions").removed ?? []).includes("havekar"), "Обычное сохранение не забывает удалённые");

  const back = await contracts.addCatalogFaction("havekar");
  ok(back?.id === "havekar" && !(game.settings.get("vedmak", "factions").removed ?? []).includes("havekar"),
    "Добавление из каталога возвращает фракцию и снимает отметку удаления");

  const app = await contracts.open({ tab: "factions" });
  await until(() => document.querySelector("#vedmak-contracts .vd-cb-group-head"));
  const heads = [...document.querySelectorAll("#vedmak-contracts .vd-cb-group-head")].map(h => h.textContent.trim());
  ok(heads.length === 8 && heads[0] === "Королевства и гильдии" && heads.at(-1) === "Прочие фракции",
    `Доска: 7 групп книги и «Прочие фракции» (${heads.join(" / ")})`);
  const rows = document.querySelectorAll("#vedmak-contracts .vd-cb-list .vd-cb-row").length;
  ok(rows === 34, `Доска: 34 строки фракций (${rows})`);

  await game.settings.set("vedmak", "diplomatsLedger", false);
  await wait(300);
  ok(!document.querySelector("#vedmak-contracts .vd-cb-group-head"), "Без хоумрула заголовков групп нет");
  await (app ?? foundry.applications.instances.get("vedmak-contracts"))?.close?.({ animate: false });
} finally {
  for (const k of KEYS) await game.settings.set("vedmak", k, orig[k]);
  foundry.applications.instances.get("vedmak-contracts")?.close?.({ animate: false });
}
