// Покер на костях (вынесено из tavern-app.mjs): оценка рук, контекст стола, перебросы, «Оставить», шулерство и вскрытие.

import { esc } from "../../util.mjs";
import { playSound } from "../../fx/sounds.mjs";

const POKER_RANKS = ["ничего", "пара", "две пары", "сет", "малый стрит", "большой стрит", "фулл-хаус", "каре", "покер"];
/** Точки грани d6 в сетке 3×3. */
const DIE_FACES = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const dieCells = v => Array.from({ length: 9 }, (_, i) => (DIE_FACES[v] ?? []).includes(i));
/** Брошенные кости лежат вразнобой — небольшой поворот. */
const DIE_ROT = [-6, 3, -2, 8, -4, 5, -8, 2];

/**
 * Оценка руки покера на костях: ранг (0..8), подпись с уточнением номиналов и ключ сравнения.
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
  if (groups[0].count === 5) { rank = 8; detail = `покер (${groups[0].face})`; }
  else if (groups[0].count === 4) { rank = 7; detail = `каре (${groups[0].face})`; }
  else if (groups[0].count === 3 && groups[1]?.count === 2) { rank = 6; detail = `фулл-хаус (${groups[0].face} и ${groups[1].face})`; }
  else if (line === "23456") { rank = 5; detail = "большой стрит (2–6)"; }
  else if (line === "12345") { rank = 4; detail = "малый стрит (1–5)"; }
  else if (groups[0].count === 3) { rank = 3; detail = `сет (${groups[0].face})`; }
  else if (groups[0].count === 2 && groups[1]?.count === 2) { rank = 2; detail = `две пары (${groups[0].face} и ${groups[1].face})`; }
  else if (groups[0].count === 2) { rank = 1; detail = `пара (${groups[0].face})`; }
  const key = rank === 0 ? [0, sum] : (rank === 4 || rank === 5 ? [rank] : [rank, ...groups.map(g => g.face)]);
  return { rank, label: POKER_RANKS[rank], detail, key, sum };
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

/** Контекст покера для шаблона стола. */
export function buildPokerContext({ players, state, seat }) {
  const pokerSeat = p => {
    if (!p) return null;
    const fresh = p.fresh ?? [];
    const ev = p.dice ? pokerEval(p.dice) : null;
    const canReroll = !!p.dice && !p.acted && !state.shown;
    const selCount = p.sel?.length ?? 0;
    return {
      ...seat(p),
      rank: ev ? ev.detail : "",
      canReroll,
      rerolled: !!p.rerolled,
      stood: !!p.stood,
      acted: !!p.acted,
      cheated: !!p.cheated,
      canCheat: canReroll && !p.cheated && selCount === 1,
      cheatOpen: canReroll && !p.cheated && selCount === 1 && !!p.cheatOpen,
      cheatFaces: [1, 2, 3, 4, 5, 6],
      selCount,
      dice: (p.dice ?? []).map((v, i) => ({
        v, i, cells: dieCells(v), rot: DIE_ROT[(i + v) % DIE_ROT.length],
        cls: `tv2-die${p.sel?.includes(i) ? " sel" : ""}${fresh.includes(i) ? " new" : ""}${!canReroll ? " idle" : ""}`
      }))
    };
  };
  return {
    top: pokerSeat(players[1]),
    bottom: pokerSeat(players[0]),
    rolled: !!state.rolled
  };
}

/** Первый бросок покера: каждому участнику по 5d6. */
export async function rollPoker({ players, state }) {
  playSound("tavern-dice");
  const rolls = [];
  const lines = [];
  for (const p of players) {
    const r = await new Roll("5d6").evaluate();
    rolls.push(r);
    p.dice = r.dice[0].results.map(x => x.result);
    p.sel = [];
    p.fresh = [];
    p.rerolled = false;
    p.stood = false;
    p.acted = false;
    p.cheated = false;
    p.cheatOpen = false;
    lines.push(`${esc(p.name)}: ${p.dice.join(" ")} — ${pokerEval(p.dice).detail}.`);
  }
  state.rolled = true;
  state.shown = false;
  return { lines, rolls };
}

/** Отметить или снять кость для переброса / шулерства. */
export function togglePokerDie(players, state, uuid, index) {
  const p = players.find(x => x.uuid === uuid);
  if (!p?.dice || p.acted || state.shown) return false;
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= p.dice.length) return false;
  p.sel = p.sel.includes(i) ? p.sel.filter(x => x !== i) : [...p.sel, i];
  if (p.sel.length !== 1) p.cheatOpen = false;
  return true;
}

/** Перебросить выбранные кости игрока. */
export async function rerollPoker(players, state, uuid) {
  const p = players.find(x => x.uuid === uuid);
  if (!p?.dice || p.acted || !p.sel.length || state.shown) return null;
  playSound("tavern-dice");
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
  const p = players.find(x => x.uuid === uuid);
  if (!p?.dice || p.acted || state.shown) return null;
  p.sel = [];
  p.cheatOpen = false;
  p.stood = true;
  p.acted = true;
  return { lines: [`${esc(p.name)} оставляет кости — ${pokerEval(p.dice).detail}.`] };
}

/** Открыть или закрыть панель выбора грани шулерской кости. */
export function togglePokerCheat(players, state, uuid) {
  const p = players.find(x => x.uuid === uuid);
  if (!p?.dice || p.acted || p.cheated || state.shown || p.sel?.length !== 1) return false;
  p.cheatOpen = !p.cheatOpen;
  return true;
}

/** Шулерские кости (правила: поменять одну выбранную кость на нужное значение 1–6; заметить — СЛ 16). */
export function applyPokerCheatFace(players, state, uuid, rawFace) {
  const p = players.find(x => x.uuid === uuid);
  const face = Number(rawFace);
  if (!p?.dice || p.acted || p.cheated || state.shown || p.sel?.length !== 1) return null;
  if (!Number.isInteger(face) || face < 1 || face > 6) return null;
  const idx = p.sel[0];
  p.dice[idx] = face;
  p.fresh = [idx];
  p.sel = [];
  p.cheated = true;
  p.cheatOpen = false;
  return {
    lines: [`${esc(p.name)} подкручивает кость → ${p.dice.join(" ")} — ${pokerEval(p.dice).detail} (шулерство: заметить — Внимание СЛ 16).`]
  };
}

/** Вскрытие рук и определение победителя партии. */
export function showPoker(players, state) {
  if (!state.rolled || state.shown) return null;
  const [a, b] = players;
  if (!a?.dice || !b?.dice) return null;
  const [ea, eb] = [pokerEval(a.dice), pokerEval(b.dice)];
  const cmp = comparePoker(ea, eb);
  const win = cmp > 0 ? a : cmp < 0 ? b : null;
  state.shown = true;
  state.done = true;
  state.winner = win?.uuid ?? null;
  playSound("ui-coin");
  return {
    lines: [
      `${esc(a.name)}: ${a.dice.join(" ")} — <b>${ea.detail}</b>.`,
      `${esc(b.name)}: ${b.dice.join(" ")} — <b>${eb.detail}</b>.`,
      win ? `<b>Победа: ${esc(win.name)}.</b>` : "<b>Ничья.</b>"
    ]
  };
}
