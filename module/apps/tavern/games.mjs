// Игры таверны 2.0 (PLAN 4.368): борьба на руках, выпивка, драконий клад,
// филе из пяти пальцев (с движением клинка и опциональным реальным порезом),
// метание ножей (мишень SVG, 3 броска, Ва-банк ×2, тай-брейк),
// кулачный бой (ринг в окне со ставками толпы и приёмами + классический трекер на сцене).

import { SKILLS } from "../../config/skills.mjs";
import { resolveActor } from "../../core/sockets.mjs";
import { esc } from "../../util.mjs";
import {
  HOARD_STAKE, coinStacks, isPoisonImmune, skillBase, skillCheck, plainRoll, pct,
  normalizeCurrency, currencyInfo, currencyGenitive, currencyOptions,
  formatCoins, addToBag, bagEntries, bagTotalCount, bagCrownsValue, formatBag
} from "./common.mjs";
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
  const staNotes = [];
  for (const [p, X] of [[a, A], [b, B]]) {
    const res = await drainSta(X, p.uuid, 5);
    const thr = X.system.derived?.woundThreshold ?? 0;
    if (!res.ok) staNotes.push(`${esc(p.name)}: −5 Вын вручную.`);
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

export function buildHoardContext({ players, state, seat, tableCurrency = "crowns" }) {
  const curKey = normalizeCurrency(state.currency ?? tableCurrency);
  const cur = currencyInfo(curKey);
  const seats = players.map(p => ({
    ...seat(p),
    loot: p.coins ?? 0,
    lootCurAbbr: cur.abbr,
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
    pileLabel: formatCoins(pile, curKey),
    pileOf: HOARD_STAKE * players.length,
    hoardAbbr: cur.abbr,
    heap: coinStacks(pile, 7),
    hasSnake: state.snake !== undefined && state.snake !== null,
    snake: state.snake ?? null,
    hoardRound: state.round ?? 0
  };
}

export async function playHoardRound({ players, active, state, applyStatus, currency = "crowns" }) {
  const curKey = normalizeCurrency(state.currency ?? currency);
  const cur = currencyInfo(curKey);
  if (state.pile === undefined) {
    state.pile = HOARD_STAKE * players.length;
    for (const p of players) p.coins = 0;
  }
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
      p.lastNote = `+${take} ${cur.abbr} (${r.total})`;
      lines.push(`${esc(p.name)}: Ловк. рук <b>${r.total}</b> — стащил ${take} ${cur.abbr}`);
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
    lines.push(`<b>Куча пуста. Больше всех: ${players.filter(p => p.coins === best).map(p => esc(p.name)).join(", ")} (${best} ${cur.abbr}).</b>`);
  }
  return { lines, rolls };
}

/* ---------------------------- Филе из пяти пальцев 2.0 ---------------------------- */

/** Позиции лезвия между пальцами в координатах SVG tavern-hand.hbs (исходная точка клинка — (127, 70)). */
const FILLET_GAPS = [
  { x: 36,  y: 104, dx: -91, dy: 34, rot: -16 },
  { x: 72,  y: 98,  dx: -55, dy: 28, rot: -9 },
  { x: 103, y: 74,  dx: -24, dy: 4,  rot: -4 },
  { x: 127, y: 70,  dx: 0,   dy: 0,  rot: 0 },
  { x: 151, y: 78,  dx: 24,  dy: 8,  rot: 6 },
  { x: 176, y: 88,  dx: 49,  dy: 18, rot: 12 }
];
const FILLET_CYCLE = [3, 2, 1, 0, 1, 2, 3, 4, 5, 4];

export function spectatorLimit(s, state, currency = s.currency) {
  const X = resolveActor(s.uuid);
  const base = Math.max(1, Number(s.baseLimit) || Math.max(1, skillBase(X, "gambling")));
  const crownLimit = (state.speed ?? 0) >= 2 ? base * 2 : base;
  const cur = currencyInfo(currency);
  return cur.rate === 1 ? crownLimit : Math.max(1, Math.floor(crownLimit / cur.rate + 1e-9));
}

export async function settleFillet({ players, spectators, state, pay, payBag, won }) {
  if (state.settled) return [];
  state.settled = true;
  const [p] = players;
  const bets = spectators.filter(s => s.bet > 0);
  if (!p || !bets.length) return [];

  let targetBag = {};
  for (const s of bets) targetBag = addToBag(targetBag, s.currency ?? state.currency, s.bet);
  const targetLabel = formatBag(targetBag);
  const targetTotal = bagTotalCount(targetBag);

  playSound("ui-coin");
  const manual = [];
  const debts = [];
  let creditedBag = {};

  if (won) {
    let collectedBag = {};
    const paidSpecs = [];
    for (const s of bets) {
      const sCur = normalizeCurrency(s.currency ?? state.currency);
      const sAbbr = currencyInfo(sCur).abbr;
      const rSpec = await pay(s, -s.bet, sCur);
      if (!rSpec?.ok) {
        manual.push(`${s.name} (${s.bet} ${sAbbr})`);
        continue;
      }
      const taken = Math.abs(Number(rSpec.applied) || 0);
      if (taken > 0) {
        collectedBag = addToBag(collectedBag, sCur, taken);
        paidSpecs.push({ spec: s, amount: taken, cur: sCur });
      }
      if (rSpec.debt > 0) debts.push(`${s.name} (долг ${rSpec.debt} ${sAbbr})`);
    }
    if (bagTotalCount(collectedBag) > 0) {
      const rPlayer = typeof payBag === "function"
        ? await payBag(p, collectedBag)
        : null;
      let creditedOk = !!rPlayer?.ok;
      if (creditedOk) {
        creditedBag = rPlayer.appliedBag ?? collectedBag;
      } else if (!payBag) {
        let fallbackOk = true;
        for (const e of bagEntries(collectedBag)) {
          const rCur = await pay(p, e.amount, e.key);
          if (rCur?.ok) creditedBag = addToBag(creditedBag, e.key, Math.abs(Number(rCur.applied) || 0));
          else fallbackOk = false;
        }
        creditedOk = fallbackOk;
      }
      if (!creditedOk && bagTotalCount(creditedBag) === 0) {
        manual.push(`${p.name} (+${formatBag(collectedBag, { short: true })})`);
        for (const { spec, amount, cur } of paidSpecs) await pay(spec, amount, cur);
      }
    }
  } else {
    const remainingByCur = {};
    for (const e of bagEntries(targetBag)) {
      const rPlayer = await pay(p, -e.amount, e.key);
      if (!rPlayer?.ok) {
        manual.push(`${p.name} (${e.amount} ${e.abbr})`);
      } else {
        remainingByCur[e.key] = Math.abs(Number(rPlayer.applied) || 0);
        if (rPlayer.debt > 0) debts.push(`${p.name} (долг ${rPlayer.debt} ${e.abbr})`);
      }
    }
    const uncreditedByCur = {};
    for (const s of bets) {
      const sCur = normalizeCurrency(s.currency ?? state.currency);
      const sAbbr = currencyInfo(sCur).abbr;
      const share = Math.min(s.bet, remainingByCur[sCur] ?? 0);
      if (share <= 0) continue;
      const rSpec = await pay(s, share, sCur);
      if (rSpec?.ok) {
        const given = Math.abs(Number(rSpec.applied) || 0);
        creditedBag = addToBag(creditedBag, sCur, given);
        remainingByCur[sCur] -= given;
      } else {
        manual.push(`${s.name} (+${share} ${sAbbr})`);
        uncreditedByCur[sCur] = (uncreditedByCur[sCur] ?? 0) + share;
        remainingByCur[sCur] -= share;
      }
    }
    const refundBag = {};
    for (const k of new Set([...Object.keys(uncreditedByCur), ...Object.keys(remainingByCur)])) {
      const back = (uncreditedByCur[k] ?? 0) + Math.max(0, remainingByCur[k] ?? 0);
      if (back > 0) refundBag[k] = back;
    }
    if (bagTotalCount(refundBag) > 0) {
      if (typeof payBag === "function") await payBag(p, refundBag);
      else for (const e of bagEntries(refundBag)) await pay(p, e.amount, e.key);
    }
  }

  const creditedTotal = bagTotalCount(creditedBag);
  const creditedLabel = formatBag(creditedBag);
  const allMatched = bagEntries(targetBag).every(e => (creditedBag[e.key] ?? 0) === e.amount);
  const list = bets.map(s => `${esc(s.name)} ${s.bet} ${currencyInfo(s.currency ?? state.currency).abbr}`).join(", ");
  const out = [won
    ? (allMatched && creditedTotal === targetTotal
      ? `Ставки зрителей (${list}) — <b>${targetLabel}</b> — забирает ${esc(p.name)}.`
      : creditedTotal > 0
        ? `Ставки зрителей (${list}): собрано и передано ${esc(p.name)} <b>${creditedLabel} из ${targetLabel}</b>.`
        : `Ставки зрителей (${list}) — <b>${targetLabel}</b> — рассчитать вручную (списание не выполнено).`)
    : (allMatched && creditedTotal === targetTotal
      ? `${esc(p.name)} платит зрителям их ставки (${list}) — <b>${targetLabel}</b>.`
      : creditedTotal > 0
        ? `${esc(p.name)} выплачивает зрителям (${list}) <b>${creditedLabel} из ${targetLabel}</b>.`
        : `${esc(p.name)} проиграл ставки зрителей (${list}) — <b>${targetLabel}</b> — рассчитать вручную (списание не выполнено).`)];
  if (debts.length) out.push(`Не хватило в кошельке — доплатить вручную: ${debts.map(esc).join(", ")}.`);
  if (manual.length) out.push(`Без автосписания (нет прав или кошелька) — вручную: ${manual.map(esc).join(", ")}.`);
  return out;
}

export function buildFilletContext({ players, spectators, state, seat, started, locked, spectatorChoices, realCut = false, tableCurrency = "crowns" }) {
  const speed = state.speed ?? 0;
  const hitsAt = state.hitsAtSpeed ?? 0;
  const hits = state.hits ?? 0;
  const last = Math.max(3, speed + 1);
  const gapIdx = FILLET_CYCLE[hits % FILLET_CYCLE.length];
  const gap = FILLET_GAPS[gapIdx] ?? FILLET_GAPS[3];
  const stabbedSet = new Set(state.stabbedGaps ?? []);
  const missed = !!(state.done && !state.won);
  const tensionCls = missed ? "missed" : speed >= 3 ? "t-3" : speed === 2 ? "t-2" : speed === 1 ? "t-1" : "t-0";

  let spectatorBag = {};
  for (const s of spectators) {
    if ((s.bet || 0) > 0) spectatorBag = addToBag(spectatorBag, s.currency ?? tableCurrency, s.bet);
  }
  const specCount = bagTotalCount(spectatorBag);

  return {
    steps: Array.from({ length: last + 1 }, (_, i) => ({
      dc: 12 + 3 * i, label: i ? `×${i}` : "начало",
      cls: i < speed ? "done" : i === speed ? "now" : "next"
    })).slice(-4),
    speedNote: speed >= 2
      ? (hitsAt >= 1 ? "предел ставок ×2 · можно закончить" : "предел ставок ×2 · сделайте удар, чтобы закончить")
      : `до двойного предела — ускорений: ${2 - speed}`,
    filletRealCut: !!realCut,
    filletKnife: {
      dx: gap.dx, dy: gap.dy, rot: gap.rot, x: gap.x, y: gap.y,
      speed, hits, missed, tensionCls, started: !!started
    },
    filletGaps: FILLET_GAPS.map((g, i) => ({
      x: g.x, y: g.y, active: i === gapIdx && !state.done, stabbed: stabbedSet.has(i)
    })),
    solo: players[0] ? { ...seat(players[0]), last: state.last ?? null, hits } : null,
    spectators: spectators.map(s => {
      const X = resolveActor(s.uuid);
      const sCur = normalizeCurrency(s.currency ?? tableCurrency);
      const cur = currencyInfo(sCur);
      const limit = spectatorLimit(s, state, sCur);
      const walletBalance = X?.system?.money ? Number(X.system.money[sCur] ?? 0) : null;
      return {
        ...s, limit, minBet: s.minBet ?? 0,
        currency: sCur,
        currencyAbbr: cur.abbr,
        currencyLabel: cur.label,
        currencyOptions: currencyOptions(sCur),
        canEditCurrency: !state.done && !(started && (s.minBet ?? 0) > 0),
        walletBalance, hasWallet: walletBalance !== null,
        limitRoll: s.limitRoll ?? null,
        locked: !!state.done,
        canRemove: !locked
      };
    }),
    spectatorSum: specCount,
    spectatorSumLabel: specCount ? formatBag(spectatorBag, { short: true, fallbackCurrency: tableCurrency }) : "",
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

export async function playFilletTurn({ players, spectators, state, pay, payBag, realCut = false, damageHp = null, applyStatus = null }) {
  const [p] = players;
  const X = resolveActor(p.uuid);
  const dc = 12 + 3 * (state.speed ?? 0);
  const r = await skillCheck(X, "smallBlades", p.mod, "Филе из пяти пальцев", dc);
  const rolls = [...r.rolls];
  playSound(r.success ? "swing" : "damage-lethal");
  state.last = { total: r.total, dc, ok: r.success };
  if (r.success) {
    const prevGap = FILLET_CYCLE[(state.hits ?? 0) % FILLET_CYCLE.length];
    state.stabbedGaps = [...new Set([...(state.stabbedGaps ?? []), prevGap])];
    state.hits = (state.hits ?? 0) + 1;
    state.hitsAtSpeed = (state.hitsAtSpeed ?? 0) + 1;
  }
  const lines = [r.success ? `${esc(p.name)}: <b>${r.total}</b> против СЛ ${dc} — нож мелькает между пальцами.`
    : `${esc(p.name)}: <b>${r.total}</b> против СЛ ${dc} — нож задел руку, ставки проиграны.`];
  if (!r.success) {
    state.done = true;
    state.won = false;
    if (realCut && X) {
      const cut = await new Roll("1d6").evaluate();
      rolls.push(cut);
      const dmg = cut.total;
      let hpNote = "";
      if (typeof damageHp === "function") {
        const hpRes = await damageHp(X, p.uuid, dmg);
        hpNote = hpRes?.ok ? `−${dmg} ПЗ (осталось ${hpRes.hp})` : `−${dmg} ПЗ вручную`;
      }
      if (typeof applyStatus === "function") await applyStatus(X, p.uuid, "bleeding");
      lines.push(`<b>Реальный порез:</b> клинок рассёк кисть — ${hpNote} и статус «Кровотечение»!`);
    }
    lines.push(...await settleFillet({ players, spectators, state, pay, payBag, won: false }));
  }
  return { lines, rolls };
}

export function speedUpFillet(state) {
  state.speed = (state.speed ?? 0) + 1;
  state.hitsAtSpeed = 0;
  const dc = 12 + 3 * state.speed;
  return [`Ускорение ×${state.speed}: СЛ <b>${dc}</b>${state.speed === 2 ? " — предел ставок зрителей удваивается; после удара на новом темпе можно закончить" : ""}.`];
}

export async function stopFillet({ players, spectators, state, pay, payBag }) {
  state.done = true;
  state.won = true;
  const [p] = players;
  state.winner = p?.uuid ?? null;
  return [`${esc(p?.name ?? "Игрок")} закончил: ${state.hits ?? 0} ударов без промаха.`,
    ...await settleFillet({ players, spectators, state, pay, payBag, won: true })];
}

/* ---------------------------- Метание ножей 2.0 (knives) ---------------------------- */

const KNIFE_COLORS = ["#e8c26d", "#d96852", "#7ab58c", "#98a9dc"];

export function buildKnivesContext({ players, state, seat }) {
  const curUuid = state.started && !state.done ? (state.turnQueue?.[state.turnPos ?? 0] ?? "") : "";
  const pins = [];
  const seats = players.map((p, idx) => {
    const X = resolveActor(p.uuid);
    const sbBase = X ? skillBase(X, "smallBlades") : 0;
    const athBase = X ? skillBase(X, "athletics") : 0;
    const bestLabel = sbBase >= athBase ? `Клинки ${sbBase}` : `Атлетика ${athBase}`;
    const color = KNIFE_COLORS[idx % KNIFE_COLORS.length];
    const throws = p.throws ?? [];
    const totalPts = Math.max(0, p.knifePts ?? 0);
    const isCurrent = p.uuid === curUuid;
    const canDouble = isCurrent && !state.tiebreak && throws.length === 2;
    const initial = (p.name || "?").trim().slice(0, 1).toUpperCase();

    for (const th of throws) {
      pins.push({
        cx: th.cx, cy: th.cy, color, initial,
        pts: th.pts, ring: th.ring,
        latest: th.seq === state.lastSeq,
        tip: `${p.name}: бросок ${th.num} — ${th.ringLabel} (${th.roll}, ${th.pts >= 0 ? "+" : ""}${th.pts} очк.)`
      });
    }
    const slots = [0, 1, 2].map(i => {
      const th = throws[i];
      if (!th) return { empty: true, label: "·", cls: i === throws.length && isCurrent ? "now" : "" };
      return {
        empty: false,
        label: th.busted ? "−3" : String(th.pts),
        cls: `${th.ring}${th.doubled ? " dbl" : ""}${th.busted ? " bust" : ""}`,
        tip: `${th.ringLabel}: бросок ${th.roll}${th.doubled ? " (Ва-банк ×2!)" : th.busted ? " (Ва-банк сгорел!)" : ""}`
      };
    });
    const extraThrows = throws.slice(3).map(th => ({
      label: String(th.pts),
      cls: th.ring,
      tip: `Тай-брейк · ${th.ringLabel}: ${th.roll}`
    }));

    return {
      ...seat(p),
      color,
      skill: p.skill ?? "",
      sbBase, athBase, bestLabel,
      totalPts,
      isCurrent,
      canDouble,
      doubleOn: !!p.doubleNext,
      slots,
      extraThrows,
      isWinner: state.done && state.winner === p.uuid
    };
  });

  const half = Math.ceil(seats.length / 2);
  return {
    knivesTop: seats.slice(0, half),
    knivesBottom: seats.slice(half),
    knivesPins: pins,
    knivesLast: state.lastThrow ?? null,
    knivesTiebreak: !!state.tiebreak,
    knivesCurrentName: players.find(p => p.uuid === curUuid)?.name ?? ""
  };
}

export function toggleKnivesDouble(players, state, uuid) {
  if (!state.started || state.done || state.tiebreak) return false;
  const curUuid = state.turnQueue?.[state.turnPos ?? 0];
  if (curUuid !== uuid) return false;
  const p = players.find(x => x.uuid === uuid);
  if (!p || (p.throws?.length ?? 0) !== 2) return false;
  p.doubleNext = !p.doubleNext;
  return true;
}

export async function playKnivesThrow({ players, state }) {
  if (!state.turnQueue) {
    state.turnQueue = [];
    for (let r = 0; r < 3; r++) {
      for (const p of players) state.turnQueue.push(p.uuid);
    }
    state.turnPos = 0;
    state.tiebreak = false;
    state.tieRounds = 0;
    state.lastSeq = 0;
    for (const p of players) { p.throws = []; p.knifePts = 0; p.doubleNext = false; }
  }
  const curUuid = state.turnQueue[state.turnPos];
  const p = players.find(x => x.uuid === curUuid);
  const X = p ? resolveActor(p.uuid) : null;
  if (!p || !X) return { lines: [], rolls: [] };

  const skill = p.skill || (skillBase(X, "smallBlades") >= skillBase(X, "athletics") ? "smallBlades" : "athletics");
  const r = await skillCheck(X, skill, p.mod, "Метание ножей");

  let ring = "miss", basePts = 0, ringLabel = "Промах (в доску)", rMin = 80, rMax = 96, snd = "miss";
  if (r.total >= 20) { ring = "bullseye"; basePts = 10; ringLabel = "Яблочко!"; rMin = 2; rMax = 15; snd = "ui-crit"; }
  else if (r.total >= 16) { ring = "inner"; basePts = 6; ringLabel = "Внутреннее кольцо"; rMin = 23; rMax = 44; snd = "hit"; }
  else if (r.total >= 12) { ring = "outer"; basePts = 3; ringLabel = "Внешнее кольцо"; rMin = 51; rMax = 73; snd = "swing"; }
  playSound(snd);

  const isDouble = !!p.doubleNext && !state.tiebreak && (p.throws?.length ?? 0) === 2;
  p.doubleNext = false;
  let pts = basePts;
  let doubled = false;
  let busted = false;
  if (isDouble) {
    if (r.total >= 16) {
      pts = basePts * 2;
      doubled = true;
    } else {
      pts = -3;
      busted = true;
    }
  }

  state.lastSeq = (state.lastSeq ?? 0) + 1;
  const angle = Math.random() * Math.PI * 2;
  const radius = rMin + Math.random() * (rMax - rMin);
  const cx = Math.round(110 + Math.cos(angle) * radius);
  const cy = Math.round(110 + Math.sin(angle) * radius);
  const num = (p.throws?.length ?? 0) + 1;
  p.throws = [...(p.throws ?? []), { num, roll: r.total, pts, ring, ringLabel, doubled, busted, cx, cy, seq: state.lastSeq }];
  p.knifePts = Math.max(0, (p.knifePts ?? 0) + pts);

  state.lastThrow = {
    name: p.name, roll: r.total, pts, ring, ringLabel, doubled, busted,
    skillLabel: SKILLS[skill].label
  };

  const dblNote = doubled ? " — <b>ВА-БАНК ×2!</b>" : busted ? " — <b>ВА-БАНК СГОРЕЛ (−3)!</b>" : "";
  const lines = [
    `${esc(p.name)} (${SKILLS[skill].label} <b>${r.total}</b>): ${ringLabel} → <b>${pts >= 0 ? `+${pts}` : pts} очк.</b>${dblNote} (всего ${p.knifePts}).`
  ];

  state.turnPos += 1;
  if (state.turnPos >= state.turnQueue.length) {
    const pool = state.tiebreak
      ? players.filter(x => state.tieContenders?.includes(x.uuid))
      : players;
    const best = Math.max(...pool.map(x => x.knifePts ?? 0));
    const leaders = pool.filter(x => (x.knifePts ?? 0) === best);
    if (leaders.length === 1) {
      state.done = true;
      state.winner = leaders[0].uuid;
      playSound("ui-coin", { delay: 250 });
      lines.push(`<b>Победа в метании ножей: ${esc(leaders[0].name)} (${best} очк.)!</b>`);
    } else if ((state.tieRounds ?? 0) < 3) {
      state.tiebreak = true;
      state.tieRounds = (state.tieRounds ?? 0) + 1;
      state.tieContenders = leaders.map(x => x.uuid);
      state.turnQueue = leaders.map(x => x.uuid);
      state.turnPos = 0;
      lines.push(`<b>Равный счёт (${best} очк.) у ${leaders.map(x => esc(x.name)).join(", ")} — тай-брейк (дополнительный бросок)!</b>`);
    } else {
      state.done = true;
      state.winner = null;
      lines.push(`<b>Ничья после тай-брейков (${best} очк.) — ставки возвращаются.</b>`);
    }
  }
  return { lines, rolls: r.rolls };
}

/* ---------------------------- Кулачный бой 2.0 (Ринг + Сцена) ---------------------------- */

export const BRAWL_STANCES = [
  { key: "fast",   label: "Быстрый удар", short: "Быстрый", icon: "fa-solid fa-bolt",          sta: -2,
    tip: "Борьба (−2 Вын), урон 1d6 + тело · +3 против Сильного удара" },
  { key: "strong", label: "Сильный удар", short: "Сильный", icon: "fa-solid fa-hammer",        sta: -4,
    tip: "Борьба −2 (−4 Вын), урон 2d6 + тело · пробивает Глухой блок (+2)" },
  { key: "feint",  label: "Финт / Уход",  short: "Финт",    icon: "fa-solid fa-wind",          sta: -2,
    tip: "Уклонение (−2 Вын) · избегает Сильного удара и даёт +3 к контратаке на след. раунд" },
  { key: "guard",  label: "Глухой блок",  short: "Блок",    icon: "fa-solid fa-shield-halved", sta: 3,
    tip: "Борьба (+3 Вын) · уполовинивает урон (кроме Сильного удара)" },
  { key: "dirty",  label: "Грязный приём", short: "Грязный", icon: "fa-solid fa-hand-sparkles", sta: -3,
    tip: "Скрытый вес / грязный приём (−3 Вын): Ловк. рук vs Внимание/СЛ 18 → 1d6+4+тело и ошеломление (−3); заметят — дисквалификация!" }
];

const STANCE_MAP = Object.fromEntries(BRAWL_STANCES.map(s => [s.key, s]));

function punchBodyBonus(actor) {
  const body = Number(actor?.system?.stats?.body?.effective ?? 5);
  return Math.max(0, Math.floor((body - 4) / 2));
}

export function buildBrawlContext({ players, spectators, state, seat, mode = "ring", spectatorChoices = [], tableCurrency = "crowns" }) {
  const activeMode = (state.ringActive && !state.done) ? "ring" : mode;
  if (activeMode === "scene") {
    return {
      brawlMode: "scene",
      brawlRing: false,
      fighters: players.map(seat),
      canBrawl: players.length >= 2
    };
  }

  const [f0, f1] = players;
  const ringActive = !!state.ringActive;
  const done = !!state.done;
  const bothPicked = ringActive && !done && !!f0?.stance && !!f1?.stance;

  const fighterView = (p, sideKey) => {
    if (!p) return null;
    const base = seat(p);
    const X = resolveActor(p.uuid);
    const maxHp = p.ringHpMax ?? Math.max(15, Number(X?.system?.hp?.max ?? 30));
    const curHp = p.ringHp ?? Math.min(maxHp, Math.max(10, Number(X?.system?.hp?.value ?? maxHp)));
    const stInfo = p.stance ? STANCE_MAP[p.stance] : null;
    return {
      ...base,
      sideKey,
      ringHp: { value: Math.max(0, curHp), max: maxHp, pct: pct(Math.max(0, curHp), maxHp) },
      counterBonus: p.counterBonus ?? 0,
      stunPen: p.stunPen ?? 0,
      stance: p.stance ?? "",
      stanceLabel: stInfo?.short ?? "",
      stanceIcon: stInfo?.icon ?? "",
      stanceReady: !!p.stance,
      stanceHidden: false,
      canPickStance: ringActive && !done,
      stances: BRAWL_STANCES.map(st => ({ ...st, active: p.stance === st.key })),
      isWinner: done && state.winner === p.uuid
    };
  };

  let crowdLeftBag = {};
  let crowdRightBag = {};
  for (const s of spectators) {
    if ((s.bet || 0) <= 0) continue;
    const sCur = normalizeCurrency(s.currency ?? tableCurrency);
    if ((s.side || "left") === "right") crowdRightBag = addToBag(crowdRightBag, sCur, s.bet);
    else crowdLeftBag = addToBag(crowdLeftBag, sCur, s.bet);
  }
  const crowdCombinedBag = state.crowdBag ?? (() => {
    let b = { ...crowdLeftBag };
    for (const e of bagEntries(crowdRightBag)) b = addToBag(b, e.key, e.amount);
    return b;
  })();
  const crowdPot = state.crowdPot ?? bagTotalCount(crowdCombinedBag);

  return {
    brawlMode: "ring",
    brawlRing: true,
    brawlRingActive: ringActive,
    brawlRound: state.round ?? 0,
    brawlBothPicked: bothPicked,
    brawlCanStartRing: !ringActive && players.length >= 2,
    brawlExchange: state.lastExchange ?? null,
    brawlLeft: fighterView(f0, "left"),
    brawlRight: fighterView(f1, "right"),
    brawlCrowdPot: crowdPot,
    brawlCrowdPotLabel: crowdPot ? formatBag(crowdCombinedBag, { short: true, fallbackCurrency: tableCurrency }) : "",
    brawlCrowdLeft: bagTotalCount(crowdLeftBag),
    brawlCrowdLeftLabel: formatBag(crowdLeftBag, { short: true, fallbackCurrency: tableCurrency }),
    brawlCrowdRight: bagTotalCount(crowdRightBag),
    brawlCrowdRightLabel: formatBag(crowdRightBag, { short: true, fallbackCurrency: tableCurrency }),
    spectators: spectators.map(s => {
      const X = resolveActor(s.uuid);
      const sCur = normalizeCurrency(s.currency ?? tableCurrency);
      const cur = currencyInfo(sCur);
      const walletBalance = X?.system?.money ? Number(X.system.money[sCur] ?? 0) : null;
      return {
        ...s,
        side: s.side || "left",
        currency: sCur,
        currencyAbbr: cur.abbr,
        currencyLabel: cur.label,
        currencyOptions: currencyOptions(sCur),
        walletBalance, hasWallet: walletBalance !== null,
        locked: ringActive || done,
        canRemove: !ringActive && !done
      };
    }),
    spectatorChoices: !ringActive && !done ? spectatorChoices : [],
    fighters: players.map(seat),
    canBrawl: players.length >= 2
  };
}

/** Запустить Кулачный ринг (инициализирует нелетальные ПЗ бойцов). */
export function startBrawlRing({ players, state }) {
  const [f0, f1] = players;
  if (!f0 || !f1) return null;
  playSound("ui-turn");
  for (const f of [f0, f1]) {
    const X = resolveActor(f.uuid);
    const maxHp = Math.max(15, Number(X?.system?.hp?.max ?? 30));
    f.ringHpMax = maxHp;
    f.ringHp = Math.min(maxHp, Math.max(10, Number(X?.system?.hp?.value ?? maxHp)));
    f.stance = "";
    f.counterBonus = 0;
    f.stunPen = 0;
    f.out = false;
  }
  state.ringActive = true;
  state.started = true;
  state.done = false;
  state.round = 0;
  state.lastExchange = null;
  state.endReason = "";
  return {
    lines: [
      `<b>Кулачный ринг открыт!</b> ${esc(f0.name)} (нелет. ПЗ ${f0.ringHp}) против ${esc(f1.name)} (нелет. ПЗ ${f1.ringHp}).`,
      "Оба бойца выбирают приём — затем нажимайте «Обмен ударами»."
    ],
    rolls: []
  };
}

/** Выбрать приём для бойца на текущий раунд ринга. */
export function pickBrawlStance(players, state, uuid, stanceKey) {
  if (!state.ringActive || state.done || !STANCE_MAP[stanceKey]) return false;
  const f = players.slice(0, 2).find(p => p.uuid === uuid);
  if (!f) return false;
  f.stance = stanceKey;
  return true;
}

/** Рассчитать выплаты ставок толпы после исхода кулачного боя. */
export async function settleBrawlCrowd({ players, spectators, state, pay, payBag }) {
  if (state.crowdSettled) return [];
  state.crowdSettled = true;
  const activeBets = spectators.filter(s => (s.paid ?? 0) > 0);
  if (!activeBets.length) return [];

  const winnerUuid = state.winner;
  const winSide = winnerUuid === players[0]?.uuid ? "left" : winnerUuid === players[1]?.uuid ? "right" : null;
  const winners = winSide ? activeBets.filter(s => (s.side || "left") === winSide) : [];
  const losers = winSide ? activeBets.filter(s => (s.side || "left") !== winSide) : [];

  // Ничья или все ставили в одну сторону — возвращаем ставки толпы
  if (!winSide || !winners.length || !losers.length) {
    for (const s of activeBets) await pay(s, s.paid, s.paidCurrency ?? s.currency ?? state.currency);
    return ["Ставки толпы возвращены болельщикам."];
  }

  let loseBag = {};
  for (const s of losers) loseBag = addToBag(loseBag, s.paidCurrency ?? s.currency ?? state.currency, s.paid);

  const weighted = winners.map(s => {
    const sCur = normalizeCurrency(s.paidCurrency ?? s.currency ?? state.currency);
    const val = bagCrownsValue({ [sCur]: s.paid });
    return { s, cur: sCur, weight: val > 0 ? val : s.paid, profitBag: {} };
  });
  const totalWeight = weighted.reduce((n, w) => n + w.weight, 0) || 1;
  const topWinner = [...weighted].sort((a, b) => b.weight - a.weight || b.s.paid - a.s.paid)[0];

  for (const e of bagEntries(loseBag)) {
    let distributed = 0;
    for (const w of weighted) {
      const share = Math.floor((e.amount * w.weight) / totalWeight);
      if (share > 0) {
        w.profitBag = addToBag(w.profitBag, e.key, share);
        distributed += share;
      }
    }
    const rem = e.amount - distributed;
    if (rem > 0 && topWinner) topWinner.profitBag = addToBag(topWinner.profitBag, e.key, rem);
  }

  const parts = [];
  for (const w of weighted) {
    const payout = addToBag(w.profitBag, w.cur, w.s.paid);
    if (typeof payBag === "function") await payBag(w.s, payout);
    else for (const e of bagEntries(payout)) await pay(w.s, e.amount, e.key);
    if (bagTotalCount(w.profitBag) > 0) parts.push(`${esc(w.s.name)} +${formatBag(w.profitBag, { short: true })}`);
  }
  return [`Выплаты толпе (банк проигравших ${formatBag(loseBag, { short: true })}): ${parts.join(", ")}.`];
}

/** Отыграть раунд обмена ударами в Кулачном ринге 2.0. */
export async function resolveBrawlRound({ players, spectators, state, drainSta, restoreSta, pay, payBag }) {
  if (!state.ringActive || state.done) return null;
  const [f0, f1] = players;
  if (!f0 || !f1 || !f0.stance || !f1.stance) return null;
  const [A, B] = [resolveActor(f0.uuid), resolveActor(f1.uuid)];
  if (!A || !B) return null;

  state.round = (state.round ?? 0) + 1;
  const s0 = f0.stance;
  const s1 = f1.stance;
  const info0 = STANCE_MAP[s0];
  const info1 = STANCE_MAP[s1];
  const lines = [`<b>Раунд ${state.round}:</b> ${esc(f0.name)} (${info0.label}) ⚔ ${esc(f1.name)} (${info1.label}).`];
  const rolls = [];

  // 1. Проверка грязного приёма («Скрытый вес» — Ловкость рук против Внимания / СЛ 18)
  const checkDirty = async (cheater, cheaterActor, opp, oppActor) => {
    const sr = await skillCheck(cheaterActor, "sleight", cheater.mod, "Ринг: грязный приём");
    const ar = await skillCheck(oppActor, "awareness", 0, "Ринг: заметить грязный приём");
    rolls.push(...sr.rolls, ...ar.rolls);
    const dc = Math.max(18, ar.total);
    return { caught: sr.total < dc, sleight: sr.total, dc };
  };
  const d0 = s0 === "dirty" ? await checkDirty(f0, A, f1, B) : null;
  const d1 = s1 === "dirty" ? await checkDirty(f1, B, f0, A) : null;

  if (d0?.caught || d1?.caught) {
    f0.stance = ""; f1.stance = "";
    state.done = true;
    playSound("ui-fail");
    if (d0?.caught && d1?.caught) {
      state.winner = null;
      state.endReason = "обоюдная дисквалификация";
      state.lastExchange = {
        round: state.round, leftStance: info0.short, rightStance: info1.short,
        leftDmg: 0, rightDmg: 0, headline: "Обоих поймали на грязном приёме — бой сорван!"
      };
      lines.push("<b>Скандал в круге!</b> Оба бойца попались на грязных приёмах — обоюдная дисквалификация.");
    } else {
      const fouled = d0?.caught ? f0 : f1;
      const victor = d0?.caught ? f1 : f0;
      const chk = d0?.caught ? d0 : d1;
      state.winner = victor.uuid;
      state.endReason = "дисквалификация соперника";
      state.lastExchange = {
        round: state.round, leftStance: info0.short, rightStance: info1.short,
        leftDmg: 0, rightDmg: 0, headline: `${fouled.name} пойман на грязном приёме — дисквалификация!`
      };
      lines.push(`<b>Толпа ревёт!</b> ${esc(fouled.name)} пойман на грязном приёме (${chk.sleight} против СЛ ${chk.dc}) — <b>дисквалификация! Победа: ${esc(victor.name)}.</b>`);
    }
    lines.push(...await settleBrawlCrowd({ players, spectators, state, pay, payBag }));
    return { lines, rolls };
  }

  // 2. Выносливость: трата за удары/уклонение и восстановление +3 Вын за Глухой блок
  for (const [f, X, info] of [[f0, A, info0], [f1, B, info1]]) {
    if (info.sta < 0) await drainSta(X, f.uuid, -info.sta);
    else if (info.sta > 0 && typeof restoreSta === "function") await restoreSta(X, f.uuid, info.sta);
  }

  // 3. Броски приёмов с учётом контратаки (+3) и ошеломления (−3)
  const rollStance = async (f, X, st, oppSt) => {
    const bonus = (f.mod ?? 0) + (f.counterBonus ?? 0) - (f.stunPen ?? 0);
    if (st === "fast") return skillCheck(X, "brawling", bonus + (oppSt === "strong" ? 3 : 0), "Ринг: быстрый удар");
    if (st === "strong") return skillCheck(X, "brawling", bonus - 2 + (oppSt === "guard" ? 2 : 0), "Ринг: сильный удар");
    if (st === "feint") return skillCheck(X, "dodge", bonus, "Ринг: финт и уход");
    if (st === "guard") return skillCheck(X, "brawling", bonus, "Ринг: глухой блок");
    return skillCheck(X, "brawling", bonus + 2, "Ринг: скрытый удар");
  };
  const r0 = await rollStance(f0, A, s0, s1);
  const r1 = await rollStance(f1, B, s1, s0);
  rolls.push(...r0.rolls, ...r1.rolls);

  const rollDmg = async (st, X) => {
    const formula = st === "strong" ? "2d6" : st === "dirty" ? "1d6 + 4" : "1d6";
    const dr = await new Roll(formula).evaluate();
    rolls.push(dr);
    return dr.total + punchBodyBonus(X);
  };

  let dmgTo0 = 0;
  let dmgTo1 = 0;
  let nextCounter0 = 0, nextCounter1 = 0;
  let nextStun0 = 0, nextStun1 = 0;
  let headline = "";

  const isAtk = st => st === "fast" || st === "strong" || st === "dirty";

  if (!isAtk(s0) && !isAtk(s1)) {
    headline = "Бойцы кружат в центре, выжидая момент и переводя дух.";
    playSound("miss");
  } else if (isAtk(s0) && !isAtk(s1)) {
    if (s1 === "feint") {
      if (s0 === "strong") {
        nextCounter1 = 3;
        headline = `${f1.name} ловко ныряет под размашистый удар (+3 к контратаке)!`;
        playSound("miss");
      } else if (r0.total > r1.total) {
        dmgTo1 = await rollDmg(s0, A);
        if (s0 === "dirty") nextStun1 = 3;
        headline = `${f0.name} достаёт уходящего соперника — ${dmgTo1} нелет. урона!`;
        playSound("damage-bashing");
      } else {
        nextCounter1 = 3;
        headline = `${f1.name} уходит от выпада (${r1.total} против ${r0.total}) и готовит контратаку (+3)!`;
        playSound("miss");
      }
    } else {
      // s1 === "guard"
      if (s0 === "strong") {
        if (r0.total >= r1.total) {
          dmgTo1 = await rollDmg(s0, A);
          headline = `${f0.name} пробивает глухой блок наотмашь — ${dmgTo1} урона!`;
          playSound("damage-bashing");
        } else {
          dmgTo1 = 2;
          headline = `${f1.name} гасит тяжёлый удар блоком (прошло лишь 2 урона, +3 Вын).`;
          playSound("block");
        }
      } else if (r0.total > r1.total) {
        dmgTo1 = Math.max(1, Math.floor((await rollDmg(s0, A)) / 2));
        if (s0 === "dirty") nextStun1 = 3;
        headline = `${f1.name} в блоке гасит половину удара — ${dmgTo1} урона (+3 Вын).`;
        playSound("block");
      } else {
        headline = `${f1.name} наглухо закрылся и перевёл дух (+3 Вын).`;
        playSound("block");
      }
    }
  } else if (!isAtk(s0) && isAtk(s1)) {
    if (s0 === "feint") {
      if (s1 === "strong") {
        nextCounter0 = 3;
        headline = `${f0.name} ловко уходит от тяжёлого замаха (+3 к контратаке)!`;
        playSound("miss");
      } else if (r1.total > r0.total) {
        dmgTo0 = await rollDmg(s1, B);
        if (s1 === "dirty") nextStun0 = 3;
        headline = `${f1.name} ловит на противоходе — ${dmgTo0} нелет. урона!`;
        playSound("damage-bashing");
      } else {
        nextCounter0 = 3;
        headline = `${f0.name} уклоняется (${r0.total} против ${r1.total}) и заряжает контратаку (+3)!`;
        playSound("miss");
      }
    } else {
      // s0 === "guard"
      if (s1 === "strong") {
        if (r1.total >= r0.total) {
          dmgTo0 = await rollDmg(s1, B);
          headline = `${f1.name} ломает блок тяжёлым ударом — ${dmgTo0} урона!`;
          playSound("damage-bashing");
        } else {
          dmgTo0 = 2;
          headline = `${f0.name} сдержал сильный удар в блоке (2 урона, +3 Вын).`;
          playSound("block");
        }
      } else if (r1.total > r0.total) {
        dmgTo0 = Math.max(1, Math.floor((await rollDmg(s1, B)) / 2));
        if (s1 === "dirty") nextStun0 = 3;
        headline = `${f0.name} в блоке гасит половину удара — ${dmgTo0} урона (+3 Вын).`;
        playSound("block");
      } else {
        headline = `${f0.name} наглухо принял удар на локти (+3 Вын).`;
        playSound("block");
      }
    }
  } else {
    // Оба атакуют!
    playSound("damage-bashing");
    const diff = r0.total - r1.total;
    if (diff > 0) {
      dmgTo1 = await rollDmg(s0, A);
      if (s0 === "dirty") nextStun1 = 3;
      if (diff <= 3) {
        dmgTo0 = Math.max(1, Math.floor((await rollDmg(s1, B)) / 2));
        headline = `Жёсткий размен! ${f0.name} перебивает (${dmgTo1} ур.), но ловит встречный (${dmgTo0} ур.).`;
      } else {
        headline = `${f0.name} опережает (${r0.total} против ${r1.total}) и вколачивает ${dmgTo1} урона!`;
      }
    } else if (diff < 0) {
      dmgTo0 = await rollDmg(s1, B);
      if (s1 === "dirty") nextStun0 = 3;
      if (Math.abs(diff) <= 3) {
        dmgTo1 = Math.max(1, Math.floor((await rollDmg(s0, A)) / 2));
        headline = `Жёсткий размен! ${f1.name} перебивает (${dmgTo0} ур.), но пропускает встречный (${dmgTo1} ур.).`;
      } else {
        headline = `${f1.name} опережает (${r1.total} против ${r0.total}) и вколачивает ${dmgTo0} урона!`;
      }
    } else {
      dmgTo1 = Math.max(1, Math.floor((await rollDmg(s0, A)) / 2));
      dmgTo0 = Math.max(1, Math.floor((await rollDmg(s1, B)) / 2));
      headline = `Лоб в лоб! Оба цепляют друг друга (${dmgTo0} и ${dmgTo1} урона).`;
    }
  }

  f0.ringHp = Math.max(0, (f0.ringHp ?? 20) - dmgTo0);
  f1.ringHp = Math.max(0, (f1.ringHp ?? 20) - dmgTo1);
  f0.counterBonus = nextCounter0;
  f1.counterBonus = nextCounter1;
  f0.stunPen = nextStun0;
  f1.stunPen = nextStun1;
  f0.stance = "";
  f1.stance = "";

  state.lastExchange = {
    round: state.round,
    leftStance: info0.short,
    rightStance: info1.short,
    leftRoll: r0.total,
    rightRoll: r1.total,
    leftDmg: dmgTo0,
    rightDmg: dmgTo1,
    headline
  };

  lines.push(`${esc(f0.name)} (${r0.total}) · ${esc(f1.name)} (${r1.total}) — ${esc(headline)}`);
  lines.push(`Нелетальные ПЗ: ${esc(f0.name)} <b>${f0.ringHp}/${f0.ringHpMax}</b> · ${esc(f1.name)} <b>${f1.ringHp}/${f1.ringHpMax}</b>.`);
  if (nextStun0) lines.push(`${esc(f0.name)} ошеломлён грязным приёмом (−3 на следующий раунд)!`);
  if (nextStun1) lines.push(`${esc(f1.name)} ошеломлён грязным приёмом (−3 на следующий раунд)!`);

  if (f0.ringHp <= 0 || f1.ringHp <= 0) {
    state.done = true;
    playSound("ui-coin", { delay: 250 });
    if (f0.ringHp <= 0 && f1.ringHp <= 0) {
      state.winner = null;
      state.endReason = "обоюдный нокаут";
      lines.push("<b>Оба бойца рухнули на пол — обоюдный нокаут!</b>");
    } else {
      const winner = f0.ringHp > 0 ? f0 : f1;
      const loser = f0.ringHp > 0 ? f1 : f0;
      loser.out = true;
      state.winner = winner.uuid;
      state.endReason = "нокаут";
      lines.push(`<b>Нокаут! ${esc(loser.name)} валится с ног — победа за ${esc(winner.name)}!</b>`);
    }
    lines.push(...await settleBrawlCrowd({ players, spectators, state, pay, payBag }));
  }

  return { lines, rolls };
}

/** Сдача бойца в Кулачном ринге. */
export async function yieldBrawlRing({ players, spectators, state, uuid, pay, payBag }) {
  if (!state.ringActive || state.done) return null;
  const loser = players.slice(0, 2).find(p => p.uuid === uuid);
  const winner = players.slice(0, 2).find(p => p.uuid !== uuid);
  if (!loser || !winner) return null;
  loser.out = true;
  loser.stance = "";
  winner.stance = "";
  state.done = true;
  state.winner = winner.uuid;
  state.endReason = "сдача";
  state.lastExchange = {
    round: state.round ?? 0,
    leftStance: "—", rightStance: "—", leftDmg: 0, rightDmg: 0,
    headline: `${loser.name} поднимает руки и сдаётся!`
  };
  playSound("ui-coin");
  const lines = [`<b>${esc(loser.name)} сдаётся!</b> Победа в круге присуждается <b>${esc(winner.name)}</b>.`];
  lines.push(...await settleBrawlCrowd({ players, spectators, state, pay, payBag }));
  return { lines };
}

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
