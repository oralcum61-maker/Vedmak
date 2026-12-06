// Гвинт в таверне (вынесено из tavern-app.mjs): таблица d10, контекст раундов и отыгрыш раунда.

import { SKILLS } from "../../config/skills.mjs";
import { resolveActor } from "../../core/sockets.mjs";
import { esc } from "../../util.mjs";
import { skillBase, skillCheck } from "./common.mjs";
import { playSound } from "../../fx/sounds.mjs";

export const GWENT_TABLE = [null,
  { label: "Карта героя", mod: 3 }, { label: "Плохая рука", mod: -3 }, { label: "Карта лидера", mod: 2 },
  { label: "Плохая тасовка", mod: -2 }, { label: "Карта погоды", mod: 1 }, { label: "Карта погоды", mod: 1 },
  { label: "Вражеский шпион", mod: -1 }, { label: "Вражеский шпион", mod: -1 },
  { label: "Вынужденная жертва", mod: -2, next: 3 }, { label: "Путь к победе", reroll: true }];

/** Контекст Гвинта для шаблона стола. */
export function buildGwentContext({ players, state, seat }) {
  const gwentSeat = p => {
    if (!p) return null;
    const X = resolveActor(p.uuid);
    const gBase = X ? skillBase(X, "gambling") : 0;
    const tBase = X ? skillBase(X, "tactics") : 0;
    const bestLabel = gBase >= tBase ? `Азартные ${gBase}` : `Тактика ${tBase}`;
    return {
      ...seat(p),
      skill: p.skill ?? "",
      gBase, tBase, bestLabel,
      usedSkill: p.usedSkill ?? "",
      card: p.card ?? null,
      hasTotal: p.total !== undefined && p.total !== null,
      total: p.total,
      cardPlus: (p.card?.mod ?? 0) >= 0,
      gems: [0, 1].map(n => ({ on: (p.wins ?? 0) > n }))
    };
  };
  const round = state.round ?? 0;
  return {
    top: gwentSeat(players[1]),
    bottom: gwentSeat(players[0]),
    rounds: ["I", "II", "III"].map((label, i) => ({
      label,
      cls: i < round ? "done" : i === round && !state.done ? "now" : "",
      note: i < round ? (state.rounds?.[i] ?? "") : i === round && !state.done ? "сейчас" : i === 2 ? "если ничья" : ""
    }))
  };
}

/** Раунд Гвинта: таблица d10, перенос «Вынужденной жертвы», проверка Азартных игр или Тактики. */
export async function playGwentRound({ players, state }) {
  playSound("parchment");
  state.round = (state.round ?? 0) + 1;
  const lines = [`Раунд ${state.round}.`];
  const rolls = [];
  const totals = [];

  const rollTable = async () => {
    let t = await new Roll("1d10").evaluate();
    rolls.push(t);
    let entry = GWENT_TABLE[t.total];
    let note = entry.label;
    let finalRoll = t.total;
    if (entry.reroll) {
      if (state.round === 1) {
        return { label: "Путь к победе (1-й раунд — ничего)", mod: 0, next: 0, roll: finalRoll };
      }
      for (let tries = 0; tries < 5; tries++) {
        t = await new Roll("1d10").evaluate();
        rolls.push(t);
        finalRoll = t.total;
        entry = GWENT_TABLE[t.total];
        if (!entry.reroll) { note = `Путь к победе → ${entry.label}`; break; }
      }
      if (entry.reroll) return { label: "Путь к победе → ничего", mod: 0, next: 0, roll: finalRoll };
    }
    // По правилам: «9 — вынужденная жертва: −2 сейчас, +3 в следующем раунде (в последнем — ничего)»
    if (entry.next && state.round >= 3) {
      return { label: `${note} (3-й раунд — ничего)`, mod: 0, next: 0, roll: finalRoll };
    }
    return { label: note, mod: entry.mod ?? 0, next: entry.next ?? 0, roll: finalRoll };
  };

  for (const p of players) {
    const X = resolveActor(p.uuid);
    p.wins ??= 0;
    const drawn = await rollTable();
    const carryUsed = p.carry ?? 0;
    const cardMod = drawn.mod;
    const tableMod = cardMod + carryUsed;
    p.carry = drawn.next && state.round < 3 ? drawn.next : 0;
    const skill = p.skill || (skillBase(X, "gambling") >= skillBase(X, "tactics") ? "gambling" : "tactics");
    const r = await skillCheck(X, skill, (p.mod ?? 0) + tableMod, "Гвинт");
    rolls.push(...r.rolls);
    totals.push([p, r.total]);
    p.card = { label: drawn.label, mod: cardMod, carryUsed, totalMod: tableMod, roll: drawn.roll };
    p.usedSkill = SKILLS[skill].label;
    p.total = r.total;
    const carryText = carryUsed ? ` +${carryUsed} с прошлого` : "";
    lines.push(`${esc(p.name)}: ${drawn.label} (${cardMod >= 0 ? "+" : ""}${cardMod}${carryText}), ${SKILLS[skill].label} — <b>${r.total}</b>.`);
  }

  const [[a, ta], [b, tb]] = totals;
  const win = ta > tb ? a : tb > ta ? b : null;
  if (win) win.wins += 1;
  state.rounds = [...(state.rounds ?? []), win?.name ?? "ничья"];
  lines.push(win ? `Раунд за ${esc(win.name)}.` : "Ничья в раунде.");
  const champ = [a, b].find(p => p.wins >= 2) ?? (state.round >= 3 ? (a.wins > b.wins ? a : b.wins > a.wins ? b : null) : null);
  if (champ || state.round >= 3) {
    state.done = true;
    state.winner = champ?.uuid ?? null;
    playSound("ui-coin", { delay: 300 });
    lines.push(champ ? `<b>Партия за ${esc(champ.name)}.</b>` : "<b>Партия вничью.</b>");
  }
  return { lines, rolls };
}
