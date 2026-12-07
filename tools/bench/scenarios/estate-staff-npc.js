// Слуги владения — неписи (PLAN 4.300): привязка выбором, перетаскиванием на строку и наймом перетаскиванием на вкладку
// «Персонал»; лист непися открывается из строки; персонажа игрока слугой сделать нельзя; удалённый непись — пометка.
const IMPL = (await import("/systems/vedmak/module/sheets/estate-sheet-impl.mjs")).EstateSheetImpl;
const estate = await Actor.create({ name: "Прогон: владение со слугами", type: "estate", folder: folder.id,
  system: { tier: "spacious", staff: [
    { id: "s1", role: "steward", name: "Управляющий" },
    { id: "s2", role: "guard", name: "Страж Вольф" }
  ] } });
const npc = await Actor.create({ name: "Прогон: дворецкий Базиль", type: "character", folder: folder.id });
const beast = await Actor.create({ name: "Прогон: сторожевой пёс", type: "monster", folder: folder.id });
const user = game.users.find(u => !u.isGM);
const pc = await Actor.create({ name: "Прогон: герой игрока", type: "character", folder: folder.id,
  ownership: user ? { [user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER } : {} });
const staff = id => estate.system.staff.find(s => s.id === id);

stepName("модель и привязка");
ok(staff("s1").actorUuid === "", "у старых слуг поля непися нет — пусто");
const sheet = estate.sheet;
await sheet.render(true); await wait(600);
sheet.estState.tab = "staff"; await sheet.render(); await wait(400);
await IMPL._setStaffNpc.call(sheet, "s1", npc); await wait(400);
ok(staff("s1").actorUuid === npc.uuid && staff("s1").name === npc.name,
  `управляющий привязан к неписю, имя по умолчанию заменено (${staff("s1").name})`);
await IMPL._setStaffNpc.call(sheet, "s2", beast); await wait(400);
ok(staff("s2").actorUuid === beast.uuid && staff("s2").name === "Страж Вольф", "своё имя слуги при привязке не теряется");

stepName("строка персонала");
const row = () => sheet.element.querySelector('[data-staff-id="s1"]');
ok(row()?.querySelector(`[data-npc-uuid="${npc.uuid}"] [data-action="openStaffNpc"]`), "в строке — значок непися с кнопкой листа");
IMPL._onOpenStaffNpc.call(sheet, null, row().querySelector('[data-action="openStaffNpc"]')); await wait(600);
ok(npc.sheet.rendered, "лист непися открывается из строки слуги");
await npc.sheet.close();
const ctx = await sheet._prepareContext({});
ok(ctx.staff.find(s => s.id === "s2")?.npc?.name === beast.name, "чудовище тоже может быть слугой (сторожевой пёс)");

stepName("перетаскивание");
await IMPL._setStaffNpc.call(sheet, "s1", null); await wait(400);
ok(staff("s1").actorUuid === "", "непися можно отвязать");
await sheet._onDropActor({ target: row() }, npc); await wait(400);
ok(staff("s1").actorUuid === npc.uuid, "непись, брошенный на строку слуги, привязан к ней");
const ownersBefore = (estate.system.owners ?? []).length;
await sheet._onDropActor({ target: row() }, pc); await wait(400);
ok(staff("s1").actorUuid === npc.uuid && (estate.system.owners ?? []).length === ownersBefore,
  "персонаж игрока на строке слуги — отказ, владельцы не меняются");

stepName("наём непися");
const hire = sheet._onDropActor({ target: sheet.element.querySelector(".vd-est-grid") }, beast);
let dlg;
for (let i = 0; i < 20 && !dlg; i++) { await wait(150); dlg = [...foundry.applications.instances.values()].find(a => a.options?.window?.title === "Нанять персонал"); }
ok(!!dlg, "непись на вкладке «Персонал» открывает окно найма");
const form = dlg?.element.querySelector("form") ?? dlg?.element;
ok(form?.querySelector("select[name='actorUuid']")?.value === beast.uuid && form?.querySelector("input[name='name']")?.value === beast.name,
  "в окне найма непись и его имя уже выбраны");
dlg?.element.querySelector('button[data-action="ok"]')?.click();
await hire; await wait(500);
const hired = estate.system.staff.find(s => s.id !== "s1" && s.id !== "s2");
ok(hired?.actorUuid === beast.uuid && hired?.name === beast.name, `нанят слуга-непись (${hired?.name})`);

stepName("удалённый непись");
await beast.delete(); await wait(500);
await sheet.render(); await wait(400);
const ctx2 = await sheet._prepareContext({});
ok(ctx2.staff.find(s => s.id === "s2")?.npcLost && !ctx2.staff.find(s => s.id === "s2")?.npc, "удалённый непись помечен, строка не ломается");
ok(sheet.element.querySelector('[data-staff-id="s2"] .vd-est-staff-lost'), "в строке надпись «непись удалён»");
await sheet.close();
