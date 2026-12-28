// Игры в таверне (TavernApp): покер на костях (старшинство комбинаций, «Оставить», шулерские кости),
// борьба на руках (Вын и серия 2 подряд), выпивка (статусы + проверка СЛ 10), драконий клад (честный разбор кучи),
// филе из пяти пальцев (предел ставок Азартными играми, запрет ускорения/выхода без удара, защита от минуса крон),
// гвинт (лучший навык, 3 раунда, банк), защита от дублей и вёрстка общего стола.

const TV = await import("/systems/vedmak/module/apps/tavern-app.mjs");

stepName("покер: старшинство комбинаций");
{
  const e = d => TV.pokerEval(d);
  const cmp = (a, b) => TV.comparePoker(e(a), e(b));
  ok(cmp([6, 6, 1, 2, 3], [2, 2, 4, 5, 6]) > 0, "пара шестёрок бьёт пару двоек несмотря на меньшую сумму");
  ok(cmp([6, 6, 2, 2, 1], [5, 5, 4, 4, 6]) > 0, "две пары (6 и 2) бьют две пары (5 и 4)");
  ok(cmp([6, 6, 6, 1, 1], [5, 5, 5, 4, 4]) > 0, "фулл-хаус на шестёрках бьёт фулл-хаус на пятёрках");
  ok(cmp([6, 6, 6, 6, 1], [5, 5, 5, 5, 6]) > 0, "каре шестёрок бьёт каре пятёрок");
  ok(cmp([2, 3, 4, 5, 6], [1, 2, 3, 4, 5]) > 0, "большой стрит (2–6) бьёт малый стрит (1–5)");
  ok(cmp([1, 3, 4, 5, 6], [1, 2, 3, 4, 6]) > 0, "без комбинации: сумма 19 бьёт сумму 16");
}

// Тестовые актёры: два игрока, зритель и неподходящий актёр (добыча)
const a1 = await Actor.create({
  name: "Прогон: Геральт", type: "character", folder: folder.id,
  "system.stats.body.base": 8, "system.stats.ref.base": 9, "system.stats.dex.base": 8,
  "system.stats.int.base": 7, "system.stats.emp.base": 5, "system.stats.will.base": 8,
  "system.skills.physique.value": 6, "system.skills.endurance.value": 6,
  "system.skills.sleight.value": 5, "system.skills.dodge.value": 6,
  "system.skills.smallBlades.value": 7, "system.skills.gambling.value": 4, "system.skills.tactics.value": 7,
  "system.money.crowns": 100
});
const a2 = await Actor.create({
  name: "Прогон: Лютик", type: "character", folder: folder.id,
  "system.stats.body.base": 5, "system.stats.ref.base": 6, "system.stats.dex.base": 6,
  "system.stats.int.base": 7, "system.stats.emp.base": 9, "system.stats.will.base": 6,
  "system.skills.physique.value": 2, "system.skills.endurance.value": 3,
  "system.skills.sleight.value": 4, "system.skills.dodge.value": 4,
  "system.skills.smallBlades.value": 2, "system.skills.gambling.value": 7, "system.skills.tactics.value": 2,
  "system.money.crowns": 100
});
const a3 = await Actor.create({
  name: "Прогон: Золтан", type: "character", folder: folder.id,
  "system.stats.body.base": 8, "system.stats.emp.base": 7,
  "system.skills.gambling.value": 5,
  "system.money.crowns": 60
});
const loot = await Actor.create({ name: "Прогон: сундук", type: "loot", folder: folder.id });
await a1.update({ "system.hp.value": a1.system.hp.max, "system.sta.value": a1.system.sta.max });
await a2.update({ "system.hp.value": a2.system.hp.max, "system.sta.value": a2.system.sta.max });
const t1 = await placeToken(a1, 1000, 1000);
const t2 = await placeToken(a2, 1100, 1000);
const t3 = await placeToken(a3, 1200, 1000);

const app = await TV.TavernApp.open();
await wait(300);

const el = () => app.element;
const click = async sel => {
  const node = el()?.querySelector(sel);
  if (!node) throw new Error(`не найден элемент: ${sel}`);
  node.click();
  await wait(350);
};
const setVal = async (sel, value) => {
  const node = el()?.querySelector(sel);
  if (!node) throw new Error(`не найдено поле: ${sel}`);
  node.value = String(value);
  node.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(300);
};

// Сбросить прежнее состояние, если окно уже открывали
app.players = [];
app.spectators = [];
app.tavernState = {};
app.log = [];
await app.render(true);
await wait(250);

stepName("подбор участников и защита от дублей");
{
  const opts = [...el().querySelectorAll("select[data-add-actor] option")].map(o => o.value);
  ok(opts.includes(a1.uuid) && opts.includes(a2.uuid), "актёры мира видны в выпадающем списке");
  ok(!opts.includes(loot.uuid), "сундук (loot) не попадает в список участников");

  await setVal("select[data-add-actor]", a1.uuid);
  // Пытаемся посадить того же актёра через выделенный связанный токен
  t1.object?.control({ releaseOthers: true });
  await wait(150);
  await click('[data-action="addSelected"]');
  ok(app.players.length === 1, `связанный токен не создаёт дубль уже сидящего актёра (мест: ${app.players.length})`);

  // Добавляем второго через токен
  t2.object?.control({ releaseOthers: true });
  await wait(150);
  await click('[data-action="addSelected"]');
  ok(app.players.length === 2, `посажены 2 участника (${app.players.map(p => p.name).join(", ")})`);
}

stepName("покер на костях: живой банк, шулерство, оставить и вскрытие");
{
  await click('[data-action="pickGame"][data-game="poker"]');
  ok(!el().querySelector("input[data-mod]"), "в покере нет бессмысленного поля «±»");

  // Проверка живого обновления банка до броска
  await setVal(`input[data-bet="${app.players[0].uuid}"]`, 20);
  await setVal(`input[data-bet="${app.players[1].uuid}"]`, 20);
  ok(/40 крон/.test(el().querySelector(".tv2-pot")?.textContent ?? ""), "банк 40 крон обновляется сразу после ввода ставок");

  // Нехватка крон не должна запускать игру
  await setVal(`input[data-bet="${app.players[0].uuid}"]`, 999);
  await click('[data-action="turn"]');
  ok(!app.tavernState.started && a1.system.money.crowns === 100, "при нехватке крон партия не начинается и деньги не списываются");
  await setVal(`input[data-bet="${app.players[0].uuid}"]`, 20);

  // Бросок костей
  await click('[data-action="turn"]');
  ok(app.tavernState.rolled && app.players.every(p => p.dice?.length === 5), "оба игрока получили по 5 костей");
  ok(a1.system.money.crowns === 80 && a2.system.money.crowns === 80, `ставки ушли в банк (у обоих по ${a1.system.money.crowns}/${a2.system.money.crowns} кр.)`);

  // Шулерская кость: выбираем 1 кость и задаём 6
  const p0 = app.players[0];
  const p1 = app.players[1];
  await click(`[data-action="pokerDie"][data-uuid="${p0.uuid}"][data-i="0"]`);
  await click(`[data-action="pokerCheat"][data-uuid="${p0.uuid}"]`);
  ok(!!el().querySelector(".tv2-cheatbar"), "панель выбора грани шулерской кости открывается");
  await click(`[data-action="pokerCheatFace"][data-uuid="${p0.uuid}"][data-die="6"]`);
  ok(p0.dice[0] === 6 && p0.cheated, "шулерская кость задала грань 6 и отметила шулерство");

  // Переброс у 1-го игрока (выбираем 2 кости), «Оставить» у 2-го
  await click(`[data-action="pokerDie"][data-uuid="${p0.uuid}"][data-i="1"]`);
  await click(`[data-action="pokerDie"][data-uuid="${p0.uuid}"][data-i="2"]`);
  await click(`[data-action="pokerReroll"][data-uuid="${p0.uuid}"]`);
  ok(p0.rerolled && p0.acted, "первый игрок перебросил выбранные кости");

  await click(`[data-action="pokerStand"][data-uuid="${p1.uuid}"]`);
  ok(p1.stood && p1.acted, "второй игрок нажал «Оставить»");
  ok(el().querySelector('[data-action="pokerShow"]')?.classList.contains("tv2-go"), "кнопка «Вскрыться» подсвечена как основное действие");

  await click('[data-action="pokerShow"]');
  const sumAfter = a1.system.money.crowns + a2.system.money.crowns;
  ok(app.tavernState.done && app.tavernState.settled && sumAfter === 200,
    `покер завершён, банк распределён корректно (${a1.system.money.crowns} + ${a2.system.money.crowns} = ${sumAfter})`);
}

stepName("борьба на руках: серия и Выносливость");
{
  await a1.update({ "system.sta.value": a1.system.sta.max, "system.money.crowns": 100 });
  await a2.update({ "system.sta.value": a2.system.sta.max, "system.money.crowns": 100 });
  await click('[data-action="pickGame"][data-game="armwrestle"]');
  await setVal(`input[data-bet="${app.players[0].uuid}"]`, 15);
  await setVal(`input[data-bet="${app.players[1].uuid}"]`, 15);
  const sta1Before = a1.system.sta.value;
  for (let i = 0; i < 12 && !app.tavernState.done; i++) await click('[data-action="turn"]');
  ok(app.tavernState.done && app.tavernState.settled, `борьба на руках завершилась за ${app.tavernState.round} р.`);
  ok(a1.system.sta.value < sta1Before, `Выносливость списалась (${sta1Before} → ${a1.system.sta.value})`);
  const totalMoney = a1.system.money.crowns + a2.system.money.crowns;
  ok(totalMoney === 200, `банк в борьбе на руках сошёлся (${totalMoney})`);
  const wObj = app.players.find(p => p.uuid === app.tavernState.winner);
  ok(!wObj || !wObj.out, "победитель не помечен одновременно как «выбыл»");
}

stepName("соревнование по выпивке");
{
  await a1.update({ "system.money.crowns": 100 });
  await a2.update({ "system.money.crowns": 100 });
  await click('[data-action="pickGame"][data-game="drinking"]');
  await setVal(`input[data-bet="${app.players[0].uuid}"]`, 10);
  await setVal(`input[data-bet="${app.players[1].uuid}"]`, 10);
  await click('[data-action="turn"]');
  ok(app.players.every(p => p.lastRoll?.dc === 10), "на карточках выпивки виден последний бросок против СЛ 10");
  ok(!!el().querySelector('[data-action="drinkingCheck"]'), "у ведущего доступна внезапная проверка СЛ 10");
  for (let i = 0; i < 20 && !app.tavernState.done; i++) await click('[data-action="turn"]');
  ok(app.tavernState.done && a1.system.money.crowns + a2.system.money.crowns === 200,
    `выпивка завершилась, банк сошёлся (${a1.system.money.crowns}/${a2.system.money.crowns})`);
  // Снять статусы после выпивки
  for (const x of [a1, a2]) {
    for (const st of ["intoxicated", "nauseated"]) if (x.statuses.has(st)) await x.toggleStatusEffect(st, { active: false });
  }
}

stepName("драконий клад");
{
  await a1.update({ "system.money.crowns": 100 });
  await a2.update({ "system.money.crowns": 100 });
  await click('[data-action="pickGame"][data-game="hoard"]');
  for (let i = 0; i < 25 && !app.tavernState.done; i++) await click('[data-action="turn"]');
  const lootSum = app.players.reduce((s, p) => s + (p.coins ?? 0), 0);
  const walletSum = a1.system.money.crowns + a2.system.money.crowns;
  ok(app.tavernState.done && lootSum === 20 && walletSum === 200,
    `драконий клад разобран целиком: унесено ${lootSum}, в кошельках ${walletSum}`);
  for (const x of [a1, a2]) if (x.statuses.has("poisoned")) await x.toggleStatusEffect("poisoned", { active: false });
}

stepName("филе из пяти пальцев: защита от эксплойта ускорения и лимиты зрителей");
{
  await a1.update({ "system.money.crowns": 100 });
  await a3.update({ "system.money.crowns": 60 });
  await click('[data-action="pickGame"][data-game="fillet"]');
  ok(app.players.length === 1, "в филе оставлен ровно 1 участник");

  // Игрока нельзя добавить зрителем через выделенный токен
  t1.object?.control({ releaseOthers: true });
  await wait(100);
  await click('[data-action="addSpectators"]');
  ok(app.spectators.length === 0, "сам игрок не добавляется зрителем против себя");

  // Добавляем Золтана через список зрителей
  await setVal("select[data-add-spectator]", a3.uuid);
  await wait(300);
  ok(app.spectators.length === 1 && app.spectators[0].baseLimit >= 1,
    `зритель добавлен с пределом по Азартным играм (${app.spectators[0]?.baseLimit} кр.)`);

  const bet0 = Math.min(5, app.spectators[0].baseLimit);
  await setVal(`input[data-spectator-bet="${app.spectators[0].uuid}"]`, bet0);

  // До первого удара ускорение и «Закончить» отключены
  ok(el().querySelector('[data-action="filletSpeed"]')?.disabled === true, "«Ускорить» выключено до первого удара");
  ok(el().querySelector('[data-action="filletStop"]')?.disabled === true, "«Закончить» выключено до ×2 и удара");

  // Удар на СЛ 12 → можно ускорить до ×1 (СЛ 15), но нельзя закончить
  await surely(() => click('[data-action="turn"]'));
  ok(el().querySelector('[data-action="filletSpeed"]')?.disabled === false, "после удачного удара на СЛ 12 открылось «Ускорить»");
  ok(el().querySelector('[data-action="filletStop"]')?.disabled === true, "«Закончить» всё ещё закрыто до ×2");

  // Попытка снизить ставку зрителя в процессе игры блокируется
  await setVal(`input[data-spectator-bet="${app.spectators[0].uuid}"]`, 0);
  ok(app.spectators[0].bet === bet0, `зритель не может снять ставку во время игры (осталось ${app.spectators[0].bet})`);

  // Ускорение ×1 → пока нет удара на ×1, ускорить до ×2 нельзя!
  await click('[data-action="filletSpeed"]');
  ok(app.tavernState.speed === 1 && el().querySelector('[data-action="filletSpeed"]')?.disabled === true,
    "после ускорения ×1 нельзя ускориться снова без удара на СЛ 15");

  // Удар на СЛ 15 → ускорение ×2 (СЛ 18) → предел удвоился, но закончить без удара на ×2 ещё нельзя!
  await surely(() => click('[data-action="turn"]'));
  await click('[data-action="filletSpeed"]');
  const doubledLimit = app.spectators[0].baseLimit * 2;
  ok(app.tavernState.speed === 2 && el().querySelector('[data-action="filletStop"]')?.disabled === true,
    "на ×2 нельзя закончить без хотя бы одного удара на СЛ 18");
  const raisedBet = Math.min(doubledLimit, 10, a3.system.money.crowns);
  await setVal(`input[data-spectator-bet="${app.spectators[0].uuid}"]`, raisedBet);
  ok(app.spectators[0].bet === raisedBet, `на ×2 зритель поднял ставку до ${raisedBet} кр. (предел ${doubledLimit})`);

  // Удар на СЛ 18 → теперь «Закончить» открыто → игрок забирает ставку зрителя
  await surely(() => click('[data-action="turn"]'));
  ok(el().querySelector('[data-action="filletStop"]')?.disabled === false, "после удара на ×2 кнопка «Закончить» открылась");
  await click('[data-action="filletStop"]');
  ok(app.tavernState.done && app.tavernState.won && a1.system.money.crowns === 100 + raisedBet && a3.system.money.crowns === 60 - raisedBet,
    `филе завершено: игрок ${a1.system.money.crowns} кр., зритель ${a3.system.money.crowns} кр.`);
}

stepName("гвинт и вёрстка общего стола");
{
  await a1.update({ "system.money.crowns": 100 });
  await a2.update({ "system.money.crowns": 100 });
  await click('[data-action="pickGame"][data-game="gwent"]');
  await setVal("select[data-add-actor]", a2.uuid);
  const opt0 = el().querySelector(`select[data-gwent-skill="${app.players[0].uuid}"] option[value=""]`)?.textContent ?? "";
  ok(/Тактика/.test(opt0), `у Геральта лучший навык гвинта — Тактика (${opt0})`);
  const opt1 = el().querySelector(`select[data-gwent-skill="${app.players[1].uuid}"] option[value=""]`)?.textContent ?? "";
  ok(/Азартные/.test(opt1), `у Лютика лучший навык гвинта — Азартные игры (${opt1})`);

  await setVal(`input[data-bet="${app.players[0].uuid}"]`, 25);
  await setVal(`input[data-bet="${app.players[1].uuid}"]`, 25);
  for (let i = 0; i < 4 && !app.tavernState.done; i++) await click('[data-action="turn"]');
  ok(app.tavernState.done && a1.system.money.crowns + a2.system.money.crowns === 200,
    `гвинт завершился за ${app.tavernState.round} р., банк сошёлся (${a1.system.money.crowns}/${a2.system.money.crowns})`);

  // Проверка CSS-исправления общего стола (баннер не ломает 3 колонки)
  const tv2 = el().querySelector(".tv2");
  tv2.classList.add("has-banner");
  const fakeBanner = document.createElement("div");
  fakeBanner.className = "vd-view-banner";
  fakeBanner.textContent = "Общий стол: проверка";
  tv2.prepend(fakeBanner);
  const bRect = fakeBanner.getBoundingClientRect();
  const cRect = el().querySelector(".tv2-center").getBoundingClientRect();
  const tRect = tv2.getBoundingClientRect();
  ok(bRect.width > tRect.width * 0.9 && cRect.width > 420,
    `баннер общего стола на всю ширину (${Math.round(bRect.width)}/${Math.round(tRect.width)} px), стол не сжат (${Math.round(cRect.width)} px)`);
  fakeBanner.remove();
  tv2.classList.remove("has-banner");
}

stepName("многовалютные ставки: валюта стола, разные валюты за одним столом, филе и толпа");
{
  await a1.update({ "system.money.crowns": 100, "system.money.florens": 50, "system.money.orens": 40, "system.money.ducats": 90, "system.money.bizants": 20 });
  await a2.update({ "system.money.crowns": 100, "system.money.florens": 50, "system.money.orens": 40, "system.money.ducats": 90, "system.money.bizants": 20 });
  await a3.update({ "system.money.crowns": 60, "system.money.ducats": 90, "system.money.bizants": 20 });

  // 1. Покер полностью во флоренах (включая повышение ставки и банк)
  await click('[data-action="pickGame"][data-game="poker"]');
  await setVal("select[data-tavern-currency]", "florens");
  ok(app.currency === "florens", "валюта стола переключена на флорены");
  await setVal(`input[data-bet="${app.players[0].uuid}"]`, 10);
  await setVal(`input[data-bet="${app.players[1].uuid}"]`, 10);
  ok(/20 флоренов/.test(el().querySelector(".tv2-pot")?.textContent ?? ""), "банк отображает 20 флоренов");
  await click('[data-action="turn"]');
  ok(a1.system.money.florens === 40 && a2.system.money.florens === 40 && a1.system.money.crowns === 100,
    `ставки списаны во флоренах, кроны не тронуты (${a1.system.money.florens}/${a2.system.money.florens} фл.)`);
  await click(`[data-action="pokerRaise"][data-uuid="${app.players[0].uuid}"][data-amount="5"]`);
  await click(`[data-action="pokerCall"][data-uuid="${app.players[1].uuid}"]`);
  ok(a1.system.money.florens === 35 && a2.system.money.florens === 35, "повышение и уравнивание в покере списались во флоренах");
  await click(`[data-action="pokerStand"][data-uuid="${app.players[0].uuid}"]`);
  await click(`[data-action="pokerStand"][data-uuid="${app.players[1].uuid}"]`);
  await click('[data-action="pokerShow"]');
  ok(app.tavernState.done && (a1.system.money.florens + a2.system.money.florens === 100),
    `банк покера во флоренах сошёлся (${a1.system.money.florens} + ${a2.system.money.florens} = 100 фл.)`);

  // 2. Разные валюты за одним столом (орены + флорены) в борьбе на руках
  await click('[data-action="pickGame"][data-game="armwrestle"]');
  await setVal("select[data-tavern-currency]", "crowns");
  await setVal(`input[data-bet="${app.players[0].uuid}"]`, 12);
  await setVal(`select[data-bet-currency="${app.players[0].uuid}"]`, "orens");
  await setVal(`input[data-bet="${app.players[1].uuid}"]`, 6);
  await setVal(`select[data-bet-currency="${app.players[1].uuid}"]`, "florens");
  const potText = el().querySelector(".tv2-pot")?.textContent ?? "";
  ok(/12 ор\./.test(potText) && /6 фл\./.test(potText), `смешанный банк виден на столе («${potText.trim()}»)`);
  const orensBefore = a1.system.money.orens + a2.system.money.orens;
  const florensBefore = a1.system.money.florens + a2.system.money.florens;
  await a1.update({ "system.sta.value": a1.system.sta.max });
  await a2.update({ "system.sta.value": a2.system.sta.max });
  for (let i = 0; i < 12 && !app.tavernState.done; i++) await click('[data-action="turn"]');
  ok(app.tavernState.done && a1.system.money.orens + a2.system.money.orens === orensBefore && a1.system.money.florens + a2.system.money.florens === florensBefore,
    "при разных валютах за одним столом обе суммы полностью сохранились");

  // 3. Зритель в Филе ставит в дукатах (курс 1/3 -> предел монет масштабируется)
  for (let t = 0; t < 8 && app.game !== "fillet"; t++) await click('[data-action="pickGame"][data-game="fillet"]');
  await setVal("select[data-tavern-currency]", "crowns");
  if (!app.spectators.length) {
    await setVal("select[data-add-spectator]", a3.uuid);
  }
  const specCurSel = `select[data-spectator-currency="${app.spectators[0].uuid}"]`;
  for (let i = 0; i < 20 && !el()?.querySelector(specCurSel); i++) await wait(100);
  await setVal(specCurSel, "ducats");
  const ducatBet = Math.min(12, Math.floor((app.spectators[0].baseLimit || 4) * 3));
  await setVal(`input[data-spectator-bet="${app.spectators[0].uuid}"]`, ducatBet);
  ok(app.spectators[0].currency === "ducats" && app.spectators[0].bet === ducatBet,
    `зритель в Филе поставил ${ducatBet} дук.`);
  const a1DucBefore = a1.system.money.ducats;
  const a3DucBefore = a3.system.money.ducats;
  // Делаем ход +2 ускорения и Закончить, либо промах: сумма дукатов у обоих должна сойтись
  await click('[data-action="turn"]');
  if (!app.tavernState.done) {
    await surely(() => click('[data-action="turn"]'));
    await click('[data-action="filletSpeed"]');
    await surely(() => click('[data-action="turn"]'));
    await click('[data-action="filletSpeed"]');
    await surely(() => click('[data-action="turn"]'));
    await click('[data-action="filletStop"]');
  }
  ok(a1.system.money.ducats + a3.system.money.ducats === a1DucBefore + a3DucBefore,
    `выплата Филе в дукатах сошлась (${a1.system.money.ducats} + ${a3.system.money.ducats})`);
  for (const x of [a1, a3]) if (x.statuses.has("bleeding")) await x.toggleStatusEffect("bleeding", { active: false });

  // Сброс валюты стола обратно на кроны перед закрытием
  await setVal("select[data-tavern-currency]", "crowns");
}

await app.close();
