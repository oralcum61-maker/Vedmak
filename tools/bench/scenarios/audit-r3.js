// Аудит R3: ручная правка показателей владения (плитки в шапке листа).
const until = async (test, ms = 4000) => { for (let t = 0; t < ms && !test(); t += 100) await wait(100); return test(); };

stepName("владение: ручная правка показателей");
const est = await Actor.create({ name: "Прогон: Хутор", type: "estate", folder: folder.id });
const d0 = est.system.derived;
ok(!d0.manual.sr && !d0.manual.upkeep, "по умолчанию все показатели считаются автоматически");
const autoUpkeep = d0.monthlyUpkeep;
await est.update({ "system.overrides.sr": 7, "system.overrides.upkeep": 123, "system.overrides.trapsMax": 9,
  "system.overrides.slotsMax": 11, "system.overrides.renown": 40 });
const d1 = est.system.derived;
ok(d1.sr === 7 && d1.manual.sr, "РБ обороны задан вручную: 7");
ok(d1.monthlyUpkeep === 123 && d1.auto.upkeep === autoUpkeep, "содержание вручную 123, расчёт сохранён отдельно");
ok(d1.trapsMax === 9 && d1.slotsMax === 11 && d1.slotsFree === 11, "лимиты ловушек и ячеек — ручные, свободные ячейки пересчитаны");
ok(d1.renownTotal === 40 && d1.renownLevel?.label, "известность вручную, уровень известности пересчитан");
await est.sheet.render({ force: true });
await until(() => est.sheet.element?.querySelector('[data-kpi="upkeep"]'));
const tiles = [...est.sheet.element.querySelectorAll('.vd-est-kpi[data-action="editKpi"]')];
ok(tiles.length === 5, `у ведущего пять плиток можно править (${tiles.length})`);
ok(est.sheet.element.querySelector('[data-kpi="upkeep"] .vd-est-kpi-val')?.textContent.includes("123"), "плитка «Содержание» показывает ручное значение");
ok(est.sheet.element.querySelector('[data-kpi="sr"]')?.classList.contains("is-manual"), "правленая плитка помечена");
await est.update({ "system.overrides.upkeep": null });
ok(est.system.derived.monthlyUpkeep === autoUpkeep && !est.system.derived.manual.upkeep, "пустое значение возвращает расчёт");
await est.sheet.close();
