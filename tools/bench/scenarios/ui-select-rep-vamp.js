// PLAN 4.303: один шаблон выпадающих списков, новый блок «Репутация и розыск», свои регионы Дурной славы и фракции
// ведущего с листа, текст навыков высшего вампира сутью и пунктами.
// Список регионов и доска заказов — из бандла (game.vedmak): исходный модуль, импортированный отдельно, — другой экземпляр
const W = game.vedmak.wanted;
const CR = await import("/systems/vedmak/module/apps/custom-regions.mjs");
const RP = await import("/systems/vedmak/module/character/race-powers.mjs");

const KEYS = ["wantedHeat", "diplomatsLedger", "factions", "customWantedRegions"];
const orig = Object.fromEntries(KEYS.map(k => [k, foundry.utils.deepClone(game.settings.get("vedmak", k))]));
const sheets = [];
const shown = async (doc, tab) => {
  const sh = doc.sheet; await sh.render(true); await wait(700);
  if (tab) { sh.changeTab(tab, "primary"); await wait(500); }
  sheets.push(sh); return sh;
};
const look = el => { const cs = getComputedStyle(el); return `${cs.backgroundColor}|${cs.borderTopColor}|${cs.borderTopWidth}|${cs.fontFamily.split(",")[0]}|${cs.appearance}`; };

try {
  await game.settings.set("vedmak", "wantedHeat", true);
  await game.settings.set("vedmak", "diplomatsLedger", true);
  await game.settings.set("vedmak", "customWantedRegions", { list: [] });

  const hero = await Actor.create({ name: "Прогон: списки и репутация", type: "character", folder: folder.id });

  stepName("шаблон списков");
  const sh = await shown(hero, "stats");
  const sels = [...sh.element.querySelectorAll(".vd-rep-panel select")];
  ok(sels.length === 2, `в блоке репутации два списка (${sels.length})`);
  const sigs = new Set(sels.map(look));
  ok(sigs.size === 1, `оба списка одного облика (${[...sigs].join(" ; ")})`);
  ok(sels.every(s => getComputedStyle(s).height === "28px"), "высота списка — 28 px по шаблону");
  ok(/svg/.test(getComputedStyle(sels[0]).backgroundImage), "стрелка списка — своя, из шаблона");
  // Списки других окон — тот же фон и рамка (размер — по месту)
  const est = await Actor.create({ name: "Прогон: владение для списков", type: "estate", folder: folder.id });
  const esh = await shown(est);
  const other = [...esh.element.querySelectorAll("select")].filter(s => s.offsetParent);
  const bgOf = el => { const cs = getComputedStyle(el); return `${cs.backgroundColor}|${cs.borderTopColor}`; };
  ok(other.length > 0 && other.every(s => bgOf(s) === bgOf(sels[0])), `списки листа владения — того же облика (${other.length})`);
  if (CSS.supports("appearance", "base-select") && CSS.supports("selector(::picker(select))")) {
    const s = sels[1];
    const w0 = s.getBoundingClientRect().width;
    s.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    ok(s.classList.contains("vd-bs") && getComputedStyle(s).appearance === "base-select", "при фокусе список получает свою плашку (base-select)");
    const pickerCs = getComputedStyle(s, "::picker(select)");
    ok(pickerCs.appearance === "base-select" && pickerCs.backgroundColor === "rgb(23, 24, 27)",
      `::picker(select) оформлен в стиле «Гравюры» (${pickerCs.appearance} | ${pickerCs.backgroundColor})`);
    const old = s.selectedIndex; s.selectedIndex = (old + 1) % s.options.length;
    const w1 = s.getBoundingClientRect().width; s.selectedIndex = old;
    ok(Math.abs(w1 - w0) < 1, `ширина списка не прыгает при выборе (${Math.round(w0)} → ${Math.round(w1)})`);
  }
  // Запасная Top-Layer плашка (.vd-sel-pop) для браузеров без base-select (Firefox, Safari, Яндекс и др.)
  {
    const SU = await import("/systems/vedmak/module/core/select-ui.mjs");
    const probe = document.createElement("select");
    probe.innerHTML = `<optgroup label="Север"><option value="a">Новиград</option><option value="b">Оксенфурт</option></optgroup><option value="c" disabled>Закрыто</option>`;
    sh.element.querySelector(".window-content").appendChild(probe);
    let inputs = 0, changes = 0;
    probe.addEventListener("input", () => inputs++);
    probe.addEventListener("change", () => changes++);
    const opened = SU.openFallbackSelect(probe);
    const pop = document.querySelector(".vd-sel-pop");
    ok(opened && pop?.querySelectorAll(".vd-sel-opt").length === 3 && pop?.querySelectorAll(".vd-sel-grp").length === 1,
      `запасная плашка открывается с группами и пунктами (${pop?.querySelectorAll(".vd-sel-opt").length ?? 0})`);
    ok(pop && getComputedStyle(pop).backgroundColor === "rgb(23, 24, 27)", "запасная плашка окрашена в цвет «Гравюры»");
    pop?.querySelectorAll(".vd-sel-opt")[1]?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    ok(probe.value === "b" && inputs === 1 && changes === 1, `клик по пункту меняет значение и шлёт input+change (${probe.value}, ${inputs}/${changes})`);
    // Внутри модального <dialog> плашка монтируется внутрь диалога, чтобы не стать inert
    const md = document.createElement("dialog");
    const ms = document.createElement("select");
    ms.innerHTML = `<option value="1">Один</option><option value="2">Два</option>`;
    md.appendChild(ms);
    document.body.appendChild(md);
    md.showModal();
    ok(SU.openFallbackSelect(ms) && Boolean(md.querySelector(".vd-sel-pop")), "в модальном <dialog> плашка открывается внутри диалога");
    SU.closeFallbackSelect();
    md.close(); md.remove();
    probe.remove();
  }

  // Сброс порогов испытаний устойчивости и смерти по умолчанию
  stepName("сброс порогов испытаний");
  sh.changeTab("combat", "primary"); await wait(350);
  ok(!sh.element.querySelector('[data-action="resetSaves"]'), "по умолчанию кнопка сброса порогов скрыта");
  await hero.update({ "system.deathSaves.penalty": 2, "system.bonus.stun": -1 });
  await wait(350);
  const resetBtn = sh.element.querySelector('[data-action="resetSaves"]');
  ok(Boolean(resetBtn), "при сдвинутых порогах показана кнопка «По умолчанию»");
  resetBtn?.click();
  await wait(450);
  ok(hero.system.deathSaves.penalty === 0 && (hero._source.system.bonus?.stun ?? 0) === 0,
    `пороги сброшены по умолчанию (penalty=${hero.system.deathSaves.penalty}, stun=${hero._source.system.bonus?.stun})`);
  ok(!sh.element.querySelector('[data-action="resetSaves"]'), "после сброса кнопка снова скрыта");
  sh.changeTab("stats", "primary"); await wait(350);

  stepName("блок репутации");
  ok(!sh.element.querySelector(".vd-rep-row .vd-rep-cap i"), "у подписей «Дурная слава» и «Фракции» нет значков");
  ok(getComputedStyle(sh.element.querySelector(".vd-rep-row")).boxShadow.split("inset").length <= 2, "кромки слева у строк нет");
  ok(sh.element.querySelectorAll(".vd-rep-dip-zone").length === 5, "у шкалы «Книги дипломата» пять поясов");
  ok(sh.element.querySelector(".vd-rep-dip-mark"), "стрелка на значении положения во фракции");
  ok(/^0\s*\/\s*5$/.test(sh.element.querySelector(".vd-rep-wanted .vd-rep-val")?.textContent.trim()), "клеймо Дурной славы — «0 / 5»");

  stepName("свои регионы");
  const before = W.WANTED_REGIONS.length;
  await game.settings.set("vedmak", "customWantedRegions", { list: [{ key: "cr_test1", label: "Прогон: баронство" }, { key: "novigrad", label: "Повтор" }, { key: "cr_x", label: "" }] });
  await wait(400);
  ok(W.WANTED_REGIONS.length === before + 1 && W.WANTED_REGIONS.at(-1).key === "cr_test1", "свой регион дописан, повтор ключа и пустое название пропущены");
  ok(W.regionWanted("cr_test1", hero).label === "Прогон: баронство", `название своего региона находится по ключу (${W.regionWanted("cr_test1", hero).label})`);
  ok(CR.customWantedRegions().length === 2, "customWantedRegions отдаёт записи с ключом и названием");
  await wait(500);
  const regionSel = () => sh.element.querySelector("select[data-rep-region]");
  ok([...regionSel().options].some(o => o.value === "cr_test1"), "свой регион — в списке на листе после правки настройки");
  ok(sh.element.querySelector('[data-action="editWantedRegions"]'), "у ведущего на листе есть «+ регион»");
  sh.selectedWantedRegion = "cr_test1";
  await W.adjustHeat("cr_test1", 1, "Прогон", { actor: hero, silent: true });
  await wait(300);
  await sh.render({ parts: ["stats"] }); await wait(500);
  ok(Number(hero.system.wanted?.cr_test1?.heat) > 0, "Дурная слава в своём регионе хранится у персонажа");
  ok(sh.element.querySelectorAll(".vd-rep-wanted .vd-heat-seg.is-full").length >= 1, "шкала своего региона заполнена");
  await game.settings.set("vedmak", "customWantedRegions", { list: [] });
  await wait(400);
  ok(W.WANTED_REGIONS.length === before && !W.WANTED_REGIONS.some(r => r.custom), "убранный регион ушёл из общего списка");

  stepName("фракция с листа");
  const addBtn = sh.element.querySelector('[data-action="addRepFaction"]');
  ok(addBtn, "у ведущего на листе есть «+ фракция»");
  const facsBefore = game.vedmak.contracts.factions().length;
  const dialogsBefore = new Set(document.querySelectorAll(".application.dialog"));
  window.__noAutoDialog = true; // окно заполняет сам сценарий (common.js иначе нажмёт «Сохранить» сразу)
  addBtn.click();
  let dlg = null;
  for (let i = 0; i < 40 && !dlg; i++) { await wait(150); dlg = [...document.querySelectorAll(".application.dialog")].find(d => !dialogsBefore.has(d)); }
  ok(dlg?.querySelector('input[name="name"]'), `кнопка открыла окно новой фракции (${dlg?.querySelector(".window-title")?.textContent ?? "нет окна"})`);
  if (dlg) {
    dlg.querySelector('input[name="name"]').value = "Прогон: Орден";
    dlg.querySelector('button[data-action="save"]').click();
    let fac = null;
    for (let i = 0; i < 40 && !fac; i++) { await wait(150); fac = game.vedmak.contracts.factions().find(f => f.name === "Прогон: Орден"); }
    ok(fac && game.vedmak.contracts.factions().length === facsBefore + 1, "новая фракция сохранена в мире");
    await wait(500);
    window.__noAutoDialog = false;
    ok(sh.selectedFactionId === fac?.id && sh.element.querySelector("select[data-rep-faction]")?.value === fac?.id, "новая фракция сразу выбрана на листе");
  }

  stepName("навыки вампира");
  const races = game.packs.get("vedmak.races");
  const raceDoc = await races.getDocument((await races.getIndex({ fields: ["system.key"] })).find(e => e.system?.key === "highVampire")._id);
  const v = await Actor.create({ name: "Прогон: вампир для карточек", type: "character", folder: folder.id });
  await v.createEmbeddedDocuments("Item", [{ ...raceDoc.toObject(), _id: undefined }]);
  await v.system.race.update({ "system.role": "monarch" });
  const ctx = RP.racePowersContext(v);
  const all = ctx.groups.flatMap(g => g.powers);
  const regen = all.find(p => p.kind === "stages");
  ok(regen && !/Пробуждается ступенями/.test(regen.summaryHtml), "у регенерации нет зачина, повторяющего плашки ступеней");
  ok(regen?.stages?.length === 4 && regen.stages[1].need, `у ступеней — цена и требование (${regen?.stages?.[1]?.need})`);
  ok(regen?.stages?.[0]?.next === true, "следующая ступень помечена");
  ok(all.every(p => !p.summaryHtml || !/</.test(p.summaryHtml.replace(/<\/?b>/g, ""))), "в тексте карточек нет разметки, кроме выделения чисел");
  ok(all.some(p => /<b>\d+ ОК<\/b>/.test([p.summaryHtml, ...p.rulesHtml].join(" "))), "цены в ОК выделены");
  ok(all.filter(p => p.rulesHtml.length).length >= 5, "длинные описания разбиты на пункты");
  ok(all.every(p => Array.isArray(p.meta) && p.meta.every(m => m.k && m.v)), "свойства навыка — метками «ключ: значение»");
  const vs = await shown(v, "skills");
  vs.element.querySelector('.skills-tab nav.pane-switch > a[data-tab="race"]')?.click(); await wait(600);
  const card = vs.element.querySelector(".pf-vamp .pf-step .pf-lead")?.closest(".pf-step");
  ok(card, "на вкладке вампира карточки с сутью навыка");
  ok(vs.element.querySelectorAll(".pf-vamp details.pf-more[data-fold-key]").length >= 5, "правила свёрнуты под «Правила» и запоминаются");
  ok(!vs.element.querySelector(".pf-vamp .pf-desc"), "сплошного текста навыка больше нет");
  ok(vs.element.querySelectorAll(".pf-vamp .pf-stage").length === 4, "ступени регенерации — четыре плашки");

  // PLAN 4.304: шаблон полей ввода, без полосок по левому краю, текст способностей персонажа мастера
  stepName("шаблон полей");
  const fields = [...sh.element.querySelectorAll('input[type="text"], input[type="number"], textarea')].filter(el => el.offsetParent
    && getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)");
  const fieldLook = el => { const cs = getComputedStyle(el); return `${cs.backgroundColor}|${cs.borderTopColor}`; };
  ok(fields.length > 0 && fields.every(el => fieldLook(el) === "rgb(10, 11, 12)|rgb(4, 4, 5)"),
    `поля листа — одного облика (${[...new Set(fields.map(fieldLook))].join(" ; ")})`);
  const tokens = getComputedStyle(sh.element);
  ok(tokens.getPropertyValue("--vd-field").trim() === "#0a0b0c" && tokens.getPropertyValue("--vd-field-focus").trim() === "#6f6b62", "переменные шаблона полей заданы");
  const striped = [...document.querySelectorAll(".application *")].filter(el => el.offsetParent && /inset [2-4]px 0px 0px/.test(getComputedStyle(el).boxShadow)
    && parseFloat(getComputedStyle(el).borderLeftWidth) < 2).length;
  ok(striped === 0, `в открытых окнах нет цветных полосок по левому краю (${striped})`);

  stepName("персонаж мастера");
  ok(game.i18n.localize("TYPES.Actor.monster") === "Персонаж мастера", `тип актёра называется «Персонаж мастера» (${game.i18n.localize("TYPES.Actor.monster")})`);
  const mon = await Actor.create({ name: "Прогон: персонаж мастера", type: "monster", folder: folder.id, system: { abilities: [
    { name: "Длинная", kind: "ability", description: "<p>Первая фраза о сути. Вторая фраза наносит 2d6 урона. Третья фраза про СЛ 15. Четвёртая фраза для объёма текста способности, чтобы он был длиннее порога. Пятая фраза — ещё немного текста. Шестая фраза добавляет объём, чтобы текст точно перешёл порог свёртки.</p>" },
    { name: "Вторая", kind: "ability", description: "<p>Коротко.</p>" }] } });
  const ms = await shown(mon);
  ok(ms.element.querySelector(".ability-group h4")?.textContent.trim() === "Способности", "заголовок группы — «Способности»");
  ok(ms.element.querySelector(".ability-text .ab-lead") && ms.element.querySelector("details.ab-more[data-fold-key]"), "длинная способность — суть и свёрнутые подробности");
  ok(/<b>2d6<\/b>/.test(ms.element.querySelector(".ab-rules")?.innerHTML ?? ""), "числа в подробностях выделены");
  ok(![...ms.element.querySelectorAll(".atk-row .cap, .item-stats .cap")].some(c => /надёжность\s*·?\s*0\s*\/\s*0/i.test(c.textContent)), "пустой надёжности 0 / 0 нет");
} finally {
  window.__noAutoDialog = false;
  for (const s of sheets) await s.close().catch(() => {});
  for (const k of KEYS) await game.settings.set("vedmak", k, orig[k]);
}
