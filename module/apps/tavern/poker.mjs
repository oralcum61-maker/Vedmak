// Покер на костях 2.0 (PLAN 4.368): оценка рук с подсветкой комбинации, матч до 2 побед,
// стадия повышения ставок (Raise / Call / Fold), скрытое шулерство (Ловкость рук vs Внимание / СЛ 16)
// со скандалом и переходом в кулачный бой, вскрытие и раздача банка.

import { resolveActor } from "../../core/sockets.mjs";
import { esc } from "../../util.mjs";
import { playSound } from "../../fx/sounds.mjs";
import {
  skillCheck, normalizeCurrency, currencyInfo, currencyGenitive,
  formatCoins, addToBag, bagTotalCount, formatBag
} from "./common.mjs";

const POKER_RANKS = ["ничего", "пара", "две пары", "сет", "малый стрит", "большой стрит", "фулл-хаус", "каре", "покер"];
/** Точки грани d6 в сетке 3×3. */
const DIE_FACES = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const dieCells = v => Array.from({ length: 9 }, (_, i) => (DIE_FACES[v] ?? []).includes(i));
/** Брошенные кости лежат вразнобой — небольшой поворот. */
const DIE_ROT = [-6, 3, -2, 8, -4, 5, -8, 2];
const RAISE_STEPS = [5, 10, 25];

/**
 * Оценка руки покера на костях: ранг (0..8), подпись с уточнением номиналов, ключ сравнения и индексы играющих костей.
 * По правилам: покер > каре > фулл-хаус > большой стрит (2–6) > малый стрит (1–5) > сет > две пары > пара;
 * при равной комбинации — по старшинству граней самой комбинации (затем старшие свободные); без комбинации — по сумме.
 */
export function pokerEval(dice) {
  const freq = new Map();
  for (const d of dice) freq.set(d, (freq.get(d) ?? 0) + 1);
  const groups = [...freq.entries()]
    .map(([face, count]) => ({ face, count }))
    .sort((a, b) => b.count - a.count || b.face - a.face);
  const sum = dice.reduce((s, x) => s + x, 0);
  const line = [...dice].sort((a, b) => a - b).join("");
  let rank = 0;
  let detail = `ничего (сумма ${sum})`;
  let scoringFaces = null;
  let allScore = false;
  if (groups[0].count === 5) { rank = 8; detail = `покер (${groups[0].face})`; allScore = true; }
  else if (groups[0].count === 4) { rank = 7; detail = `каре (${groups[0].face})`; scoringFaces = new Set([groups[0].face]); }
  else if (groups[0].count === 3 && groups[1]?.count === 2) { rank = 6; detail = `фулл-хаус (${groups[0].face} и ${groups[1].face})`; allScore = true; }
  else if (line === "23456") { rank = 5; detail = "большой стрит (2–6)"; allScore = true; }
  else if (line === "12345") { rank = 4; detail = "малый стрит (1–5)"; allScore = true; }
  else if (groups[0].count === 3) { rank = 3; detail = `сет (${groups[0].face})`; scoringFaces = new Set([groups[0].face]); }
  else if (groups[0].count === 2 && groups[1]?.count === 2) { rank = 2; detail = `две пары (${groups[0].face} и ${groups[1].face})`; scoringFaces = new Set([groups[0].face, groups[1].face]); }
  else if (groups[0].count === 2) { rank = 1; detail = `пара (${groups[0].face})`; scoringFaces = new Set([groups[0].face]); }
  const scoringIndices = allScore
    ? dice.map((_, idx) => idx)
    : (scoringFaces ? dice.reduce((acc, v, idx) => (scoringFaces.has(v) ? [...acc, idx] : acc), []) : []);
  const key = rank === 0 ? [0, sum] : (rank === 4 || rank === 5 ? [rank] : [rank, ...groups.map(g => g.face)]);
  return { rank, label: POKER_RANKS[rank], detail, key, sum, scoringIndices };
}

/** Сравнить две оценки покера: >0 — сильнее первая, <0 — вторая, 0 — полная ничья. */
export function comparePoker(a, b) {
  const len = Math.max(a.key.length, b.key.length);
  for (let i = 0; i < len; i++) {
    const d = (a.key[i] ?? 0) - (b.key[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Контекст покера 2.0 для шаблона стола. */
export function buildPokerContext({ players, state, seat, matchMode = false, tableCurrency = "crowns" }) {
  const pending = state.pendingRaise ?? null;
  const isMatch = !!(state.started ? state.matchMode : matchMode);
  const raiseCur = normalizeCurrency(state.currency ?? tableCurrency);
  const raiseInfo = currencyInfo(raiseCur);
  const callCur = normalizeCurrency(pending?.currency ?? raiseCur);
  const callInfo = currencyInfo(callCur);
  const pokerSeat = (p, opp) => {
    if (!p) return null;
    const base = seat(p);
    const actorMoney = resolveActor(p.uuid)?.system?.money ?? null;
    const raiseWallet = actorMoney ? Number(actorMoney[raiseCur] ?? 0) : 0;
    const callWallet = actorMoney ? Number(actorMoney[callCur] ?? 0) : 0;
    const fresh = p.fresh ?? [];
    const ev = p.dice ? pokerEval(p.dice) : null;
    const scoreSet = new Set(ev?.scoringIndices ?? []);
    const hasCombo = (ev?.rank ?? 0) > 0;
    const canReroll = !!p.dice && !p.acted && !state.shown && !pending && !state.done;
    const selCount = p.sel?.length ?? 0;
    const raisesDone = p.raises ?? 0;
    const canRaise = canReroll && !!actorMoney && raiseWallet >= RAISE_STEPS[0] && raisesDone < 2 && !!opp;
    const mustAnswerRaise = !!pending && pending.toUuid === p.uuid && !state.shown && !state.done;
    const canCallRaise = mustAnswerRaise && !!actorMoney && callWallet >= pending.amount;
    const oppCaught = !!(opp?.cheatCheck?.caught && !opp?.cheatCheck?.exposed && !state.shown && !state.done);
    const rollAnimAll = state.justRolled && !p.acted;

    return {
      ...base,
      rank: ev ? ev.detail : "",
      hasCombo,
      canReroll,
      rerolled: !!p.rerolled,
      stood: !!p.stood,
      acted: !!p.acted,
      folded: !!p.folded,
      cheated: !!p.cheated,
      cheatNotice: p.cheatCheck
        ? { caught: !!p.cheatCheck.caught, sleight: p.cheatCheck.sleight, notice: p.cheatCheck.notice }
        : null,
      canExposeCheat: oppCaught,
      exposeTargetUuid: oppCaught ? opp.uuid : "",
      exposeTargetName: oppCaught ? opp.name : "",
      canCheat: canReroll && !p.cheated && selCount === 1,
      cheatOpen: canReroll && !p.cheated && selCount === 1 && !!p.cheatOpen,
      cheatFaces: [1, 2, 3, 4, 5, 6],
      selCount,
      canRaise,
      raiseSteps: canRaise
        ? RAISE_STEPS.map(amt => ({ amt, abbr: raiseInfo.abbr, disabled: raiseWallet < amt }))
        : [],
      raiseCurrencyAbbr: raiseInfo.abbr,
      raiseCurrencyLabel: currencyGenitive(raiseCur),
      mustAnswerRaise,
      canCallRaise,
      callCurrencyAbbr: callInfo.abbr,
      callCurrencyLabel: currencyGenitive(callCur),
      raiseAmount: pending?.amount ?? 0,
      raiseByName: pending?.byName ?? "",
      matchGems: isMatch ? [0, 1].map(n => ({ on: (p.matchWins ?? 0) > n })) : [],
      dice: (p.dice ?? []).map((v, i) => {
        const isSel = p.sel?.includes(i);
        const isFresh = fresh.includes(i);
        const isScore = hasCombo && scoreSet.has(i);
        const isKicker = hasCombo && !isScore;
        const anim = isFresh || rollAnimAll;
        const cls = [
          "tv2-die",
          isSel ? "sel" : "",
          isFresh ? "new" : "",
          isScore ? "score" : "",
          isKicker ? "kicker" : "",
          anim ? "roll-anim" : "",
          !canReroll ? "idle" : ""
        ].filter(Boolean).join(" ");
        return { v, i, cells: dieCells(v), rot: DIE_ROT[(i + v) % DIE_ROT.length], cls };
      })
    };
  };
  return {
    top: pokerSeat(players[1], players[0]),
    bottom: pokerSeat(players[0], players[1]),
    rolled: !!state.rolled,
    pokerMatchMode: isMatch,
    pokerHandNo: state.handNo ?? 1,
    pokerHandDone: !!state.handDone && !state.done,
    pokerPendingRaise: pending,
    pokerScandal: state.scandal ?? null
  };
}

/** Первый бросок (или следующая раздача матча) покера: каждому участнику по 5d6. */
export async function rollPoker({ players, state, matchMode = false }) {
  playSound("tavern-dice");
  if (!state.handNo) {
    state.matchMode = !!matchMode;
    state.handNo = 1;
    for (const p of players) p.matchWins = 0;
  }
  const rolls = [];
  const lines = state.matchMode ? [`<b>Раздача ${state.handNo} (матч до 2 побед).</b>`] : [];
  for (const p of players) {
    const r = await new Roll("5d6").evaluate();
    rolls.push(r);
    p.dice = r.dice[0].results.map(x => x.result);
    p.sel = [];
    p.fresh = [];
    p.rerolled = false;
    p.stood = false;
    p.acted = false;
    p.folded = false;
    p.raises = 0;
    p.cheated = false;
    p.cheatOpen = false;
    p.cheatCheck = null;
    lines.push(`${esc(p.name)}: ${p.dice.join(" ")} — ${pokerEval(p.dice).detail}.`);
  }
  state.rolled = true;
  state.shown = false;
  state.handDone = false;
  state.handWinner = null;
  state.pendingRaise = null;
  state.justRolled = true;
  return { lines, rolls };
}

/** Отметить или снять кость для переброса / шулерства. */
export function togglePokerDie(players, state, uuid, index) {
  if (state.pendingRaise || state.shown || state.done) return false;
  const p = players.find(x => x.uuid === uuid);
  if (!p?.dice || p.acted) return false;
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= p.dice.length) return false;
  state.justRolled = false;
  p.sel = p.sel.includes(i) ? p.sel.filter(x => x !== i) : [...p.sel, i];
  if (p.sel.length !== 1) p.cheatOpen = false;
  return true;
}

/** Перебросить выбранные кости игрока. */
export async function rerollPoker(players, state, uuid) {
  if (state.pendingRaise || state.shown || state.done) return null;
  const p = players.find(x => x.uuid === uuid);
  if (!p?.dice || p.acted || !p.sel.length) return null;
  playSound("tavern-dice");
  state.justRolled = false;
  const r = await new Roll(`${p.sel.length}d6`).evaluate();
  const fresh = r.dice[0].results.map(x => x.result);
  p.sel.forEach((i, k) => { p.dice[i] = fresh[k]; });
  p.fresh = [...p.sel];
  p.sel = [];
  p.cheatOpen = false;
  p.rerolled = true;
  p.acted = true;
  return {
    lines: [`${esc(p.name)} перебрасывает (${fresh.length}): ${p.dice.join(" ")} — ${pokerEval(p.dice).detail}.`],
    rolls: [r]
  };
}

/** Оставить руку без переброса. */
export function standPoker(players, state, uuid) {
  if (state.pendingRaise || state.shown || state.done) return null;
  const p = players.find(x => x.uuid === uuid);
  if (!p?.dice || p.acted) return null;
  state.justRolled = false;
  p.sel = [];
  p.cheatOpen = false;
  p.stood = true;
  p.acted = true;
  return { lines: [`${esc(p.name)} оставляет кости — ${pokerEval(p.dice).detail}.`] };
}

/** Повысить ставку между первым броском и перебросом. */
export async function raisePoker({ players, state, uuid, amount, pay, currency = "crowns" }) {
  if (!state.rolled || state.shown || state.done || state.pendingRaise) return null;
  const p = players.find(x => x.uuid === uuid);
  const opp = players.find(x => x.uuid !== uuid);
  const amt = Math.trunc(Number(amount) || 0);
  if (!p || !opp || p.acted || (p.raises ?? 0) >= 2 || amt <= 0 || amt > 500) return null;
  const raiseCur = normalizeCurrency(state.currency ?? currency);
  const rInfo = currencyInfo(raiseCur);
  const X = resolveActor(p.uuid);
  if (!X?.system?.money || (X.system.money[raiseCur] ?? 0) < amt) {
    ui.notifications.warn(`У ${p.name} не хватает ${currencyGenitive(raiseCur)} для повышения на ${amt} ${rInfo.abbr}`);
    return null;
  }
  const res = await pay(p, -amt, raiseCur);
  const taken = res?.ok ? Math.abs(Number(res.applied) || 0) : 0;
  if (!res?.ok || res.debt > 0 || taken < amt) {
    if (taken > 0) await pay(p, taken, raiseCur);
    ui.notifications.warn(`Не удалось списать повышение ${amt} ${rInfo.abbr} у ${p.name}.`);
    return null;
  }
  playSound("ui-coin");
  state.justRolled = false;
  p.paidBag = addToBag(p.paidBag, raiseCur, taken);
  p.paid = (p.paid ?? 0) + taken;
  p.raises = (p.raises ?? 0) + 1;
  state.potBag = addToBag(state.potBag, raiseCur, taken);
  state.pot = bagTotalCount(state.potBag);
  state.pendingRaise = { by: p.uuid, byName: p.name, amount: taken, currency: raiseCur, toUuid: opp.uuid };
  return {
    lines: [`${esc(p.name)} повышает ставку на <b>+${formatCoins(taken, raiseCur)}</b> (в банке ${formatBag(state.potBag, { short: true })}). Ход за ${esc(opp.name)}: уравнять или пас.`]
  };
}

/** Уравнять повышение соперника. */
export async function callPoker({ players, state, uuid, pay }) {
  const pending = state.pendingRaise;
  if (!pending || pending.toUuid !== uuid || state.shown || state.done) return null;
  const opp = players.find(x => x.uuid === uuid);
  if (!opp) return null;
  const amt = pending.amount;
  const callCur = normalizeCurrency(pending.currency ?? state.currency);
  const cInfo = currencyInfo(callCur);
  const X = resolveActor(opp.uuid);
  if (!X?.system?.money || (X.system.money[callCur] ?? 0) < amt) {
    ui.notifications.warn(`У ${opp.name} не хватает ${amt} ${cInfo.abbr}, чтобы уравнять — придётся нажать «Пас».`);
    return null;
  }
  const res = await pay(opp, -amt, callCur);
  const taken = res?.ok ? Math.abs(Number(res.applied) || 0) : 0;
  if (!res?.ok || res.debt > 0 || taken < amt) {
    if (taken > 0) await pay(opp, taken, callCur);
    ui.notifications.warn(`Не удалось списать ${amt} ${cInfo.abbr} у ${opp.name}.`);
    return null;
  }
  playSound("ui-coin");
  state.justRolled = false;
  opp.paidBag = addToBag(opp.paidBag, callCur, taken);
  opp.paid = (opp.paid ?? 0) + taken;
  state.potBag = addToBag(state.potBag, callCur, taken);
  state.pot = bagTotalCount(state.potBag);
  state.pendingRaise = null;
  return {
    lines: [`${esc(opp.name)} уравнивает ставку (<b>+${formatCoins(taken, callCur)}</b>, банк — <b>${formatBag(state.potBag)}</b>).`]
  };
}

/** Сбросить руку (Пас) — соперник забирает раздачу / банк. */
export function foldPoker(players, state, uuid) {
  if (!state.rolled || state.shown || state.done) return null;
  const folder = players.find(x => x.uuid === uuid);
  const winner = players.find(x => x.uuid !== uuid);
  if (!folder || !winner) return null;
  state.justRolled = false;
  state.pendingRaise = null;
  folder.folded = true;
  state.shown = true;
  playSound("ui-coin");
  const lines = [`${esc(folder.name)} пасует — раздача уходит <b>${esc(winner.name)}</b>.`];
  if (state.matchMode) {
    winner.matchWins = (winner.matchWins ?? 0) + 1;
    lines.push(`Счёт матча: ${esc(players[0].name)} ${players[0].matchWins ?? 0} : ${players[1].matchWins ?? 0} ${esc(players[1].name)}.`);
    if (winner.matchWins >= 2) {
      state.done = true;
      state.winner = winner.uuid;
      lines.push(`<b>Победа в матче: ${esc(winner.name)}.</b>`);
    } else {
      state.handDone = true;
      state.handWinner = winner.uuid;
    }
  } else {
    state.done = true;
    state.winner = winner.uuid;
    lines.push(`<b>Победа: ${esc(winner.name)}.</b>`);
  }
  return { lines };
}

/** Открыть или закрыть панель выбора грани шулерской кости. */
export function togglePokerCheat(players, state, uuid) {
  if (state.pendingRaise || state.shown || state.done) return false;
  const p = players.find(x => x.uuid === uuid);
  if (!p?.dice || p.acted || p.cheated || p.sel?.length !== 1) return false;
  state.justRolled = false;
  p.cheatOpen = !p.cheatOpen;
  return true;
}

/**
 * Шулерство 2.0: поменять одну выбранную кость на грань 1–6 + тайная проверка Ловкости рук против Внимания соперника (мин. СЛ 16).
 * Если провалено — соперник (и ведущий) получает возможность поймать шулера за руку сразу или на вскрытии!
 */
export async function applyPokerCheatFace(players, state, uuid, rawFace) {
  if (state.pendingRaise || state.shown || state.done) return null;
  const p = players.find(x => x.uuid === uuid);
  const opp = players.find(x => x.uuid !== uuid);
  const face = Number(rawFace);
  if (!p?.dice || p.acted || p.cheated || p.sel?.length !== 1) return null;
  if (!Number.isInteger(face) || face < 1 || face > 6) return null;
  const idx = p.sel[0];
  p.dice[idx] = face;
  p.fresh = [idx];
  p.sel = [];
  p.cheated = true;
  p.cheatOpen = false;
  state.justRolled = false;

  const cheaterActor = resolveActor(p.uuid);
  const oppActor = opp ? resolveActor(opp.uuid) : null;
  const rolls = [];
  let sleightTotal = 0;
  let noticeDc = 16;
  if (cheaterActor) {
    const sr = await skillCheck(cheaterActor, "sleight", 0, "Покер: шулерство");
    sleightTotal = sr.total;
    rolls.push(...sr.rolls);
  }
  if (oppActor) {
    const ar = await skillCheck(oppActor, "awareness", 0, "Покер: заметить шулерство");
    noticeDc = Math.max(16, ar.total);
    rolls.push(...ar.rolls);
  }
  const caught = sleightTotal < noticeDc;
  p.cheatCheck = { sleight: sleightTotal, notice: noticeDc, caught, exposed: false };

  return {
    caught,
    cheaterUuid: p.uuid,
    lines: caught
      ? [`${esc(p.name)} пытается подправить кость, но допускает оплошность → ${p.dice.join(" ")} — ${pokerEval(p.dice).detail}.`]
      : [],
    whisperLines: caught
      ? []
      : [`${esc(p.name)} незаметно подправляет кость → ${p.dice.join(" ")} — ${pokerEval(p.dice).detail}.`],
    gmNote: caught
      ? `Тайная проверка шулерства: Ловк. рук ${sleightTotal} против Внимания ${noticeDc} — ${p.name} замечен!`
      : `Тайная проверка шулерства: Ловк. рук ${sleightTotal} против Внимания ${noticeDc} — подлог прошёл незамеченным.`,
    rolls
  };
}

/** Разоблачить пойманного шулера: скандал, конфискация банка в пользу соперника и предложение драки! */
export function exposePokerCheat(players, state, cheaterUuid) {
  if (!state.rolled || state.done) return null;
  const cheater = players.find(x => x.uuid === cheaterUuid);
  const victim = players.find(x => x.uuid !== cheaterUuid);
  if (!cheater?.cheatCheck?.caught || !victim) return null;
  cheater.cheatCheck.exposed = true;
  state.pendingRaise = null;
  state.shown = true;
  state.done = true;
  state.winner = victim.uuid;
  state.scandal = {
    cheaterUuid: cheater.uuid,
    cheaterName: cheater.name,
    victimUuid: victim.uuid,
    victimName: victim.name,
    detail: `Ловк. рук ${cheater.cheatCheck.sleight} против Внимания ${cheater.cheatCheck.notice}`
  };
  playSound("ui-fail");
  return {
    lines: [
      `<b>Скандал за столом!</b> ${esc(victim.name)} ловит ${esc(cheater.name)} за руку на шулерских костях (${cheater.cheatCheck.sleight} против ${cheater.cheatCheck.notice})!`,
      `<b>Шулер теряет ставку и партию — победа присуждается ${esc(victim.name)}.</b>`
    ]
  };
}

/** Вскрытие рук и определение победителя раздачи/партии (с проверкой пойманного шулерства). */
export function showPoker(players, state) {
  if (!state.rolled || state.shown || state.pendingRaise) return null;
  const [a, b] = players;
  if (!a?.dice || !b?.dice) return null;
  state.justRolled = false;

  // Если шулер был замечен и ещё не разоблачён — подлог вскрывается на показе костей!
  const aCaught = !!a.cheatCheck?.caught;
  const bCaught = !!b.cheatCheck?.caught;
  if (aCaught && !bCaught) return exposePokerCheat(players, state, a.uuid);
  if (bCaught && !aCaught) return exposePokerCheat(players, state, b.uuid);
  if (aCaught && bCaught) {
    a.cheatCheck.exposed = true;
    b.cheatCheck.exposed = true;
    state.shown = true;
    state.done = true;
    state.winner = null;
    state.scandal = {
      cheaterUuid: a.uuid, cheaterName: `${a.name} и ${b.name}`,
      victimUuid: b.uuid, victimName: "никто",
      detail: "оба пытались подкрутить кости"
    };
    playSound("ui-fail");
    return {
      lines: [
        `<b>Двойной скандал!</b> И ${esc(a.name)}, и ${esc(b.name)} попались на шулерских костях — партия сорвана, ставки возвращены.`
      ]
    };
  }

  const [ea, eb] = [pokerEval(a.dice), pokerEval(b.dice)];
  const cmp = comparePoker(ea, eb);
  const win = cmp > 0 ? a : cmp < 0 ? b : null;
  state.shown = true;
  playSound("ui-coin");
  const lines = [
    `${esc(a.name)}: ${a.dice.join(" ")} — <b>${ea.detail}</b>.`,
    `${esc(b.name)}: ${b.dice.join(" ")} — <b>${eb.detail}</b>.`
  ];
  if (state.matchMode) {
    if (win) win.matchWins = (win.matchWins ?? 0) + 1;
    lines.push(win ? `Раздача за <b>${esc(win.name)}</b>.` : "Ничья в раздаче.");
    lines.push(`Счёт матча: ${esc(a.name)} <b>${a.matchWins ?? 0}</b> : <b>${b.matchWins ?? 0}</b> ${esc(b.name)}.`);
    const champ = [a, b].find(p => (p.matchWins ?? 0) >= 2) ?? null;
    if (champ) {
      state.done = true;
      state.winner = champ.uuid;
      lines.push(`<b>Победа в матче: ${esc(champ.name)}.</b>`);
    } else {
      state.handDone = true;
      state.handWinner = win?.uuid ?? null;
    }
  } else {
    state.done = true;
    state.winner = win?.uuid ?? null;
    lines.push(win ? `<b>Победа: ${esc(win.name)}.</b>` : "<b>Ничья.</b>");
  }
  return { lines };
}

/** Запустить следующую раздачу в матче до 2 побед. */
export async function nextPokerHand({ players, state }) {
  if (!state.matchMode || !state.handDone || state.done) return null;
  state.handNo = (state.handNo ?? 1) + 1;
  return rollPoker({ players, state, matchMode: true });
}
