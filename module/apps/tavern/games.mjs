// Игры таверны (вынесено из tavern-app.mjs): борьба на руках, выпивка, драконий клад, филе из пяти пальцев, кулачный бой.

import { resolveActor } from "../../core/sockets.mjs";
import { esc } from "../../util.mjs";
import { HOARD_STAKE, coinStacks, isPoisonImmune, skillBase, skillCheck, plainRoll } from "./common.mjs";
import { playSound } from "../../fx/sounds.mjs";

/* -------------------------------- Борьба на руках -------------------------------- */

export function buildArmwrestleContext({ players, state, seat }) {
  const [a, b] = players;
  const streakA = a?.streak ?? 0, streakB = b?.streak ?? 0;
  return {
    left: a ? { ...seat(a), last: state.last ? String(state.last[0]) : "—" } : null,
    right: b ? { ...seat(b), last: state.last ? String(state.last[1]) : "—" } : null,
    round: state.round ?? 0,
    knot: [0, 25, 50, 75, 100][Math.max(0, Math.min(4, 2 - streakA + streakB))],
    lastWinner: !state.last ? "" : state.last[0] > state.last[1] ? a?.name : state.last[1] > state.last[0] ? b?.name : "ничья",
    streakNote: state.done ? "" : streakA === 1 ? `ещё раунд за ${a.name} — и победа`
      : streakB === 1 ? `ещё раунд за ${b.name} — и победа` : "победа — два раунда подряд"
  };
}

export async function playArmwrestleRound({ players, state, drainSta }) {
  const [a, b] = players;
  const [A, B] = [resolveActor(a.uuid), resolveActor(b.uuid)];
  const ra = await skillCheck(A, "physique", a.mod, "Борьба на руках");
  const rb = await skillCheck(B, "physique", b.mod, "Борьба на руках");
  playSound("grapple");
  state.round = (state.round ?? 0) + 1;
  state.last = [ra.total, rb.total];
  const lines = [`Сила: ${esc(a.name)} <b>${ra.total}</b> · ${esc(b.name)} <b>${rb.total}</b>.`];
  const win = ra.total > rb.total ? a : rb.total > ra.total ? b : null;
  for (const p of [a, b]) p.streak = p === win ? (p.streak ?? 0) + 1 : 0;
  lines.push(win ? `Раунд за ${esc(win.name)} (подряд ${win.streak}).` : "Ничья — серия сбрасывается.");
  // −5 Вын обоим; проверяем истощение (порог ранения)
  const staNotes = [];
  for (const [p, X] of [[a, A], [b, B]]) {
    const res = await drainSta(X, p.uuid, 5);
    const thr = X.system.derived?.woundThreshold ?? 0;
    if (!res.ok) staNotes.push(`${esc(p.name)}: −5 Вын вручную.`);
    // Если участник только что победил серией 2 подряд — он дожал руку соперника и не считается проигравшим от истощения
    else if (res.sta <= thr && !(win === p && p.streak >= 2)) {
      p.out = true;
      staNotes.push(`${esc(p.name)} выдохся: Вын ${res.sta} (порог ${thr}) — проиграл.`);
    }
  }
  lines.push(...staNotes);
  const left = [a, b].filter(p => !p.out);
  const champ = win?.streak >= 2 ? win : left.length === 1 ? left[0] : null;
  if (champ) {
    state.done = true;
    state.winner = champ.uuid;
    lines.push(`<b>Победа: ${esc(champ.name)}.</b>`);
  } else if (!left.length) {
    state.done = true;
    lines.push("<b>Выдохлись оба — ничья.</b>");
  }
  return { lines, rolls: [...ra.rolls, ...rb.rolls] };
}

/* ---------------------------- Соревнование по выпивке ---------------------------- */

export function buildDrinkingContext({ players, state, seat, started, isGM }) {
  const seats = players.map(p => ({
    ...seat(p),
    drunk: (p.fails ?? 0) === 1 && !p.out,
    lastRoll: p.lastRoll ?? null,
    cups: (p.cups ?? []).map(c => ({ cls: c }))
  }));
  const half = Math.ceil(seats.length / 2);
  return {
    topRow: seats.slice(0, half),
    bottomRow: seats.slice(half),
    portion: (state.round ?? 0) + 1,
    nextDc: 10 + 2 * (state.round ?? 0),
    inGame: players.filter(p => !p.out).length,
    canSuddenCheck: isGM && started && !state.done
  };
}

export async function playDrinkingRound({ players, active, state, applyStatus }) {
  playSound("tavern-mug");
  state.round = (state.round ?? 0) + 1;
  const dc = 10 + 2 * (state.round - 1);
  const lines = [`Порция ${state.round}: Стойкость СЛ ${dc}.`];
  const rolls = [];
  for (const p of active) {
    const X = resolveActor(p.uuid);
    if (!X) continue;
    const r = await skillCheck(X, "endurance", p.mod, "Соревнование по выпивке", dc);
    rolls.push(...r.rolls);
    p.lastRoll = { total: r.total, dc, ok: r.success };
    p.cups = [...(p.cups ?? []), r.success ? "ok" : "bad"];
    if (r.success) { lines.push(`${esc(p.name)}: <b>${r.total}</b> — держится.`); continue; }
    p.fails = (p.fails ?? 0) + 1;
    if (p.fails === 1) {
      await applyStatus(X, p.uuid, "intoxicated");
      lines.push(`${esc(p.name)}: <b>${r.total}</b> — опьянение.`);
    } else {
      p.out = true;
      await applyStatus(X, p.uuid, "nauseated");
      lines.push(`${esc(p.name)}: <b>${r.total}</b> — тошнота, выбывает.`);
    }
  }
  const left = players.filter(p => !p.out);
  if (left.length <= 1) {
    state.done = true;
    state.winner = left[0]?.uuid ?? null;
    lines.push(left.length ? `<b>Победа: ${esc(left[0].name)}.</b>` : "<b>Выбыли все — ничья.</b>");
  }
  return { lines, rolls };
}

/** Внезапная проверка Стойкости СЛ 10 ведущего (по правилам: провал — сразу тошнота и выбывание). */
export async function playDrinkingSuddenCheck({ players, active, state, applyStatus }) {
  playSound("tavern-mug");
  const lines = ["Внезапная проверка ведущего: Стойкость СЛ 10 (провал — тошнота и выбывание)."];
  const rolls = [];
  for (const p of active) {
    const X = resolveActor(p.uuid);
    if (!X) continue;
    const r = await skillCheck(X, "endurance", p.mod, "Выпивка: проверка СЛ 10", 10);
    rolls.push(...r.rolls);
    p.lastRoll = { total: r.total, dc: 10, ok: r.success };
    if (r.success) {
      lines.push(`${esc(p.name)}: <b>${r.total}</b> — держится.`);
    } else {
      p.out = true;
      p.cups = [...(p.cups ?? []), "bad"];
      await applyStatus(X, p.uuid, "nauseated");
      lines.push(`${esc(p.name)}: <b>${r.total}</b> — тошнота, выбывает.`);
    }
  }
  const left = players.filter(p => !p.out);
  if (left.length <= 1) {
    state.done = true;
    state.winner = left[0]?.uuid ?? null;
    lines.push(left.length ? `<b>Победа: ${esc(left[0].name)}.</b>` : "<b>Выбыли все — ничья.</b>");
  }
  return { lines, rolls };
}

/* -------------------------------- Драконий клад -------------------------------- */

export function buildHoardContext({ players, state, seat }) {
  const seats = players.map(p => ({
    ...seat(p),
    loot: p.coins ?? 0,
    poisoned: !!p.poisoned,
    lastNote: p.lastNote ?? "",
    lastBad: !!p.lastBad
  }));
  const half = Math.ceil(seats.length / 2);
  const pile = state.pile ?? HOARD_STAKE * players.length;
  return {
    topRow: seats.slice(0, half),
    bottomRow: seats.slice(half),
    pile,
    pileOf: HOARD_STAKE * players.length,
    heap: coinStacks(pile, 7),
    hasSnake: state.snake !== undefined && state.snake !== null,
    snake: state.snake ?? null,
    hoardRound: state.round ?? 0
  };
}

export async function playHoardRound({ players, active, state, applyStatus }) {
  if (state.pile === undefined) {
    state.pile = HOARD_STAKE * players.length;
    for (const p of players) p.coins = 0;
  }
  // Проверка условия остановки по книге: «пока монеты не кончатся или кто-то не умрёт»
  const fallen = players.find(p => {
    const X = resolveActor(p.uuid);
    return X?.statuses?.has("dead") || (X?.system?.hp?.value ?? 1) < 0;
  });
  if (fallen) {
    state.done = true;
    return { lines: [`<b>Игра остановлена: ${esc(fallen.name)} при смерти или мёртв.</b>`], rolls: [] };
  }

  state.round = (state.round ?? 0) + 1;
  const snake = await plainRoll(12);
  state.snake = snake.total;
  const lines = [`Раунд ${state.round} · змея следит: Внимание <b>${snake.total}</b>.`];
  const rolls = [...snake.rolls];

  // Все активные тянутся к куче одновременно: разбирают монеты в порядке убывания Ловкости рук (ничья — сдвигом раунда)
  const attempts = [];
  for (let idx = 0; idx < active.length; idx++) {
    const p = active[idx];
    const X = resolveActor(p.uuid);
    if (!X) continue;
    const r = await skillCheck(X, "sleight", p.mod, "Драконий клад");
    rolls.push(...r.rolls);
    attempts.push({ p, X, r, order: (idx - state.round + active.length * 10) % active.length });
  }

  const winners = attempts.filter(a => a.r.total > snake.total).sort((a, b) => b.r.total - a.r.total || a.order - b.order);
  const caught = attempts.filter(a => a.r.total <= snake.total);

  let stoleCoins = false;
  for (const { p, r } of winners) {
    p.lastBad = false;
    if (state.pile > 0) {
      const take = Math.min(5, state.pile);
      state.pile -= take;
      p.coins += take;
      stoleCoins = true;
      p.lastNote = `+${take} кр. (${r.total})`;
      lines.push(`${esc(p.name)}: Ловк. рук <b>${r.total}</b> — стащил ${take} кр.`);
    } else {
      p.lastNote = `куча пуста (${r.total})`;
      lines.push(`${esc(p.name)}: Ловк. рук <b>${r.total}</b> — перебил змею, но монет уже нет.`);
    }
  }
  if (stoleCoins) playSound("ui-coin");

  let snakeBit = false;
  for (const { p, X, r } of caught) {
    const bite = await plainRoll(10);
    const dodge = await skillCheck(X, "dodge", 0, "Укус змеи");
    rolls.push(...bite.rolls, ...dodge.rolls);
    if (bite.total > dodge.total) {
      snakeBit = true;
      if (isPoisonImmune(X)) {
        p.lastBad = false;
        p.lastNote = "укус · иммунитет";
        lines.push(`${esc(p.name)}: ${r.total} — укус (${bite.total} против ${dodge.total}), но иммунитет к яду.`);
      } else {
        p.poisoned = true;
        p.lastBad = true;
        p.lastNote = "укус!";
        await applyStatus(X, p.uuid, "poisoned");
        lines.push(`${esc(p.name)}: ${r.total} — змея кусает (${bite.total} против ${dodge.total}): яд.`);
      }
    } else {
      p.lastBad = false;
      p.lastNote = `уклонился (${dodge.total})`;
      lines.push(`${esc(p.name)}: ${r.total} — змея бросается, но мимо (${bite.total} против ${dodge.total}).`);
    }
  }
  if (snakeBit) playSound("monster-bite");

  if (state.pile <= 0) {
    state.done = true;
    const best = Math.max(...players.map(p => p.coins ?? 0));
    lines.push(`<b>Куча пуста. Больше всех: ${players.filter(p => p.coins === best).map(p => esc(p.name)).join(", ")} (${best} кр.).</b>`);
  }
  return { lines, rolls };
}

/* ---------------------------- Филе из пяти пальцев ---------------------------- */

/**
 * Предел ставки зрителя «Филе»: результат его проверки «Азартных игр» (в кронах), после двух ускорений — вдвое.
 * Ставки зрителей не уходят в банк: в конце кроны переходят между игроком и зрителями.
 */
export function spectatorLimit(s, state) {
  const X = resolveActor(s.uuid);
  const base = Math.max(1, Number(s.baseLimit) || Math.max(1, skillBase(X, "gambling")));
  return (state.speed ?? 0) >= 2 ? base * 2 : base;
}

/** Расчёт «Филе» со зрителями: won — игрок закончил без промаха, иначе порезался. Сначала собираем с проигравших, потом начисляем победителям. */
export async function settleFillet({ players, spectators, state, pay, won }) {
  if (state.settled) return [];
  state.settled = true;
  const [p] = players;
  const bets = spectators.filter(s => s.bet > 0);
  if (!p || !bets.length) return [];
  const sum = bets.reduce((n, s) => n + s.bet, 0);
  playSound("ui-coin");
  const manual = [];
  const debts = [];
  let credited = 0;

  if (won) {
    // 1. Сначала списываем ставки с проигравших зрителей
    let collected = 0;
    const paidSpecs = [];
    for (const s of bets) {
      const rSpec = await pay(s, -s.bet);
      if (!rSpec?.ok) {
        manual.push(`${s.name} (${s.bet} кр.)`);
        continue;
      }
      const taken = Math.abs(Number(rSpec.applied) || 0);
      if (taken > 0) {
        collected += taken;
        paidSpecs.push({ spec: s, amount: taken });
      }
      if (rSpec.debt > 0) debts.push(`${s.name} (долг ${rSpec.debt} кр.)`);
    }
    // 2. Победителю зачисляем только реально собранную сумму; при отказе — откатываем списания зрителей
    if (collected > 0) {
      const rPlayer = await pay(p, collected);
      if (rPlayer?.ok) {
        credited = Math.abs(Number(rPlayer.applied) || 0);
      } else {
        manual.push(`${p.name} (+${collected} кр.)`);
        for (const { spec, amount } of paidSpecs) await pay(spec, amount);
      }
    }
  } else {
    // 1. Сначала списываем проигрыш с игрока
    const rPlayer = await pay(p, -sum);
    let remaining = 0;
    if (!rPlayer?.ok) {
      manual.push(`${p.name} (${sum} кр.)`);
    } else {
      remaining = Math.abs(Number(rPlayer.applied) || 0);
      if (rPlayer.debt > 0) debts.push(`${p.name} (долг ${rPlayer.debt} кр.)`);
    }
    // 2. Выплачиваем зрителям строго из собранной суммы; незачисленное возвращаем игроку
    let uncredited = 0;
    for (const s of bets) {
      const share = Math.min(s.bet, remaining);
      if (share <= 0) continue;
      const rSpec = await pay(s, share);
      if (rSpec?.ok) {
        const given = Math.abs(Number(rSpec.applied) || 0);
        credited += given;
        remaining -= given;
      } else {
        manual.push(`${s.name} (+${share} кр.)`);
        uncredited += share;
        remaining -= share;
      }
    }
    const refund = uncredited + remaining;
    if (refund > 0) await pay(p, refund);
  }

  const list = bets.map(s => `${esc(s.name)} ${s.bet}`).join(", ");
  const out = [won
    ? (credited === sum
      ? `Ставки зрителей (${list}) — <b>${sum} крон</b> — забирает ${esc(p.name)}.`
      : credited > 0
        ? `Ставки зрителей (${list}): собрано и передано ${esc(p.name)} <b>${credited} из ${sum} крон</b>.`
        : `Ставки зрителей (${list}) — <b>${sum} крон</b> — рассчитать вручную (списание не выполнено).`)
    : (credited === sum
      ? `${esc(p.name)} платит зрителям их ставки (${list}) — <b>${sum} крон</b>.`
      : credited > 0
        ? `${esc(p.name)} выплачивает зрителям (${list}) <b>${credited} из ${sum} крон</b>.`
        : `${esc(p.name)} проиграл ставки зрителей (${list}) — <b>${sum} крон</b> — рассчитать вручную (списание не выполнено).`)];
  if (debts.length) out.push(`Не хватило в кошельке — доплатить вручную: ${debts.map(esc).join(", ")}.`);
  if (manual.length) out.push(`Без автосписания (нет прав или кошелька) — вручную: ${manual.map(esc).join(", ")}.`);
  return out;
}

export function buildFilletContext({ players, spectators, state, seat, started, locked, spectatorChoices }) {
  const speed = state.speed ?? 0;
  const hitsAt = state.hitsAtSpeed ?? 0;
  const last = Math.max(3, speed + 1);
  return {
    steps: Array.from({ length: last + 1 }, (_, i) => ({
      dc: 12 + 3 * i, label: i ? `×${i}` : "начало",
      cls: i < speed ? "done" : i === speed ? "now" : "next"
    })).slice(-4),
    speedNote: speed >= 2
      ? (hitsAt >= 1 ? "предел ставок ×2 · можно закончить" : "предел ставок ×2 · сделайте удар, чтобы закончить")
      : `до двойного предела — ускорений: ${2 - speed}`,
    solo: players[0] ? { ...seat(players[0]), last: state.last ?? null, hits: state.hits ?? 0 } : null,
    spectators: spectators.map(s => {
      const X = resolveActor(s.uuid);
      const limit = spectatorLimit(s, state);
      const crowns = X?.system?.money ? (X.system.money.crowns ?? 0) : null;
      return {
        ...s, limit, minBet: s.minBet ?? 0, crowns,
        limitRoll: s.limitRoll ?? null,
        locked: !!state.done,
        canRemove: !locked
      };
    }),
    spectatorSum: spectators.reduce((n, s) => n + (s.bet || 0), 0),
    spectatorChoices,
    canSpeed: started && !state.done && hitsAt >= 1,
    speedTip: !started ? "Сначала нанесите первый удар ножом"
      : hitsAt < 1 ? `Нужен хотя бы один удачный удар на текущем темпе (СЛ ${12 + 3 * speed})`
        : `Повысить темп до СЛ ${12 + 3 * (speed + 1)}`,
    canStop: started && !state.done && speed >= 2 && hitsAt >= 1,
    stopTip: speed < 2 ? "Закончить можно после двух ускорений и удачного удара на темпе ×2"
      : hitsAt < 1 ? `Нанесите хотя бы один удар на темпе ×${speed} (СЛ ${12 + 3 * speed}), затем можно закончить`
        : "Закончить без промаха и забрать ставки зрителей"
  };
}

export async function playFilletTurn({ players, spectators, state, pay }) {
  const [p] = players;
  const X = resolveActor(p.uuid);
  const dc = 12 + 3 * (state.speed ?? 0);
  const r = await skillCheck(X, "smallBlades", p.mod, "Филе из пяти пальцев", dc);
  playSound(r.success ? "swing" : "damage-lethal");
  state.last = { total: r.total, dc, ok: r.success };
  if (r.success) {
    state.hits = (state.hits ?? 0) + 1;
    state.hitsAtSpeed = (state.hitsAtSpeed ?? 0) + 1;
  }
  const lines = [r.success ? `${esc(p.name)}: <b>${r.total}</b> против СЛ ${dc} — нож мелькает между пальцами.`
    : `${esc(p.name)}: <b>${r.total}</b> против СЛ ${dc} — нож задел руку, ставки проиграны.`];
  if (!r.success) {
    state.done = true;
    state.won = false;
    lines.push(...await settleFillet({ players, spectators, state, pay, won: false }));
  }
  return { lines, rolls: r.rolls };
}

/** Ускориться на +3 СЛ (только после удачного удара на текущем темпе). */
export function speedUpFillet(state) {
  state.speed = (state.speed ?? 0) + 1;
  state.hitsAtSpeed = 0;
  const dc = 12 + 3 * state.speed;
  return [`Ускорение ×${state.speed}: СЛ <b>${dc}</b>${state.speed === 2 ? " — предел ставок зрителей удваивается; после удара на новом темпе можно закончить" : ""}.`];
}

/** Закончить «Филе» после двух ускорений и хотя бы одного удара на темпе ×2+ — ставки зрителей у игрока. */
export async function stopFillet({ players, spectators, state, pay }) {
  state.done = true;
  state.won = true;
  const [p] = players;
  state.winner = p?.uuid ?? null;
  return [`${esc(p?.name ?? "Игрок")} закончил: ${state.hits ?? 0} ударов без промаха.`,
    ...await settleFillet({ players, spectators, state, pay, won: true })];
}

/* -------------------------------- Кулачный бой -------------------------------- */

/** Кулачный бой — обычный бой системы: участники со стола в трекер, инициатива сама (PLAN 4.122). */
export async function startBrawl(players) {
  if (!game.user.isGM) { ui.notifications.info("Бой начинает ведущий."); return null; }
  const scene = canvas?.scene;
  if (!scene) { ui.notifications.warn("Нет активной сцены."); return null; }
  const tokens = [];
  const seen = new Set();
  for (const p of players) {
    const doc = fromUuidSync(p.uuid);
    const token = doc?.documentName === "Token" ? doc
      : scene.tokens.find(t => t.actorId === (doc?.id ?? "") || t.actor?.uuid === p.uuid);
    if (token?.parent === scene && !seen.has(token.id)) {
      seen.add(token.id);
      tokens.push(token);
    }
  }
  if (tokens.length < 2) { ui.notifications.warn("На сцене нужны токены хотя бы двух участников."); return null; }
  const combat = game.combat?.scene?.id === scene.id ? game.combat : await Combat.create({ scene: scene.id, active: true });
  const have = new Set(combat.combatants.map(c => c.tokenId));
  const fresh = tokens.filter(t => !have.has(t.id)).map(t => ({ tokenId: t.id, sceneId: scene.id, actorId: t.actorId }));
  if (fresh.length) await combat.createEmbeddedDocuments("Combatant", fresh);
  await combat.rollAll();
  if (!combat.started) await combat.startCombat();
  return `Кулачный бой начат: ${tokens.map(t => esc(t.name)).join(", ")}.`;
}
