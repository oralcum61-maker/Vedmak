// Расследования (PLAN 4.357): заготовки дел, описание и «что открывает» улики, ход дела, заготовленные подсказки,
// срок по времени мира, игрок присоединяется сам, раскрытие ведущим, окно проверки улики.
const I = await import("/systems/vedmak/module/investigation/investigation.mjs");
const saved = foundry.utils.deepClone(game.settings.get("vedmak", "mysteries"));
try {
  stepName("заготовки");
  const m = I.presetMystery("murder");
  ok(m.clues.length === 5 && m.clues.every(c => c.description && c.id) && m.goal && m.complexity.max === 50,
    `«Убийство»: 5 улик с описанием, Сложность 50 (${m.clues.length})`);
  ok(Array.isArray(m.hints) && Array.isArray(m.log) && m.deadlineAt === null, "у нового дела — подсказки, ход дела и срок");

  stepName("срок");
  m.deadlineAt = game.time.worldTime + 2 * 86400 + 5 * 3600;
  ok(I.deadlineLeft(m)?.label === "осталось 2 дн. 5 ч." && !I.deadlineLeft(m).over, `срок: ${I.deadlineLeft(m)?.label}`);
  m.deadlineAt = game.time.worldTime - 10;
  ok(I.deadlineLeft(m)?.over && I.deadlineLeft(m).label === "срок вышел", "прошедший срок — «срок вышел»");
  m.deadlineAt = null;

  stepName("улика и ход дела");
  const a = await Actor.create({ name: "Прогон: сыщик", type: "character", folder: folder.id });
  await a.update({ "system.stats.int.base": 10, "system.stats.will.base": 10, "system.stats.cra.base": 10,
    "system.skills.firstAid.base": 10, "system.skills.deduction.base": 10 });
  m.visible = true;
  m.clues[0].revealed = true;
  m.clues[0].dc = 1;
  m.clues[0].reveal = "Удар снизу, левой рукой — убийца левша.";
  m.hints = [{ id: "h1", text: "Кровь на ноже — не жертвы.", revealed: false }];
  await I.saveMysteries([m]);
  await I.handleInvJoin({ mysteryId: m.id, actorUuid: a.uuid }, game.user.id);
  let mm = I.mysteries()[0];
  ok(mm.participants.includes(a.uuid) && mm.log.some(e => /Присоединился/.test(e.text)), "присоединение — участник и запись в ходе дела");
  const before = game.messages.contents.length;
  await I.handleInvEvidence({ mysteryId: m.id, clueId: m.clues[0].id, actorUuid: a.uuid, skill: "firstAid", time: 0 }, game.user.id);
  mm = I.mysteries()[0];
  const card = game.messages.contents.slice(before).find(x => /Улика разгадана/.test(x.content));
  ok(mm.clues[0].found && mm.log.some(e => /разгадана/.test(e.text) && e.kind === "ok"), "улика разгадана, запись «разгадана» в ходе дела");
  ok(card && /убийца левша/.test(card.content), "в карточке — что открывает разгадка");

  stepName("подсказка");
  let hintCard = null;
  for (let k = 0; k < 4 && !I.mysteries()[0].hints[0].revealed; k++) {
    const n = game.messages.contents.length;
    await I.handleInvHint({ mysteryId: m.id, actorUuid: a.uuid }, game.user.id);
    hintCard = game.messages.contents.slice(n).find(x => /не жертвы/.test(x.content)) ?? hintCard;
    await a.update({ "system.focus.lost": 0 });
  }
  ok(I.mysteries()[0].hints[0].revealed && /не жертвы/.test(hintCard?.content ?? ""), "удачная Дедукция открыла заготовленную подсказку и показала её в карточке");

  stepName("раскрытие");
  await I.solveMystery(m.id);
  mm = I.mysteries()[0];
  ok(mm.solved && mm.log.some(e => /раскрыта/.test(e.text)), "ведущий раскрыл тайну — отметка и запись");

  stepName("окно");
  const { ensureRareCss } = await import("/systems/vedmak/module/apps/lazy-ui.mjs");
  await ensureRareCss();
  const { InvestigationApp } = await import("/systems/vedmak/module/apps/investigation-app.mjs");
  const app = InvestigationApp.open(m.id);
  for (let k = 0; k < 40 && !app.rendered; k++) await wait(100);
  await wait(300);
  const el = app.element;
  ok(!!el.querySelector(".inv-presets [data-preset=murder]") && !!el.querySelector(".clue-texts textarea[data-field=reveal]")
    && !!el.querySelector(".inv-hints") && !!el.querySelector(".inv-log"), "в окне ведущего: заготовки, «что открывает», подсказки, ход дела");
  ok(getComputedStyle(el.querySelector(".investigation")).display === "grid", "окно оформлено (стили подгружены)");
  await app.close();
} finally {
  await game.settings.set("vedmak", "mysteries", saved);
}
