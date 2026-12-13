// Гвинт 2.0 в таверне (PLAN 4.368):
// 1) Классический «Быстрый Гвинт» (таблица d10, Азартные игры / Тактика, 3 раунда — 100% совместимо с прежними партиями).
// 2) «Карточный стол 2.0» — 4 фракции Континента, колоды по 12 карт (рука 7), ряды Ближний / Дальнобойный / Осадный,
//    Шпионы, Чучело, Казнь, Погода (Мороз/Мгла/Ливень/Ясное небо), Командирский рог, Медики, Прочная связь и Герои.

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

export const GWENT_ROWS = [
  { key: "melee", label: "Ближний", short: "Бл.", icon: "fa-solid fa-shield-halved" },
  { key: "ranged", label: "Дальнобойный", short: "Дл.", icon: "fa-solid fa-crosshairs" },
  { key: "siege", label: "Осадный", short: "Ос.", icon: "fa-solid fa-chess-rook" }
];

const ROW_META = Object.fromEntries(GWENT_ROWS.map(r => [r.key, r]));

const ABILITY_META = {
  spy:    { label: "Шпион",  icon: "fa-solid fa-eye",            tip: "Кладётся на сторону врага и даёт +2 карты из колоды" },
  medic:  { label: "Медик",  icon: "fa-solid fa-heart-pulse",    tip: "Воскрешает один не-геройский отряд из вашего сброса" },
  bond:   { label: "Связь",  icon: "fa-solid fa-link",           tip: "Прочная связь: одинаковые отряды в одном ряду удваивают силу" },
  horn:   { label: "Рог",    icon: "fa-solid fa-bullhorn",       tip: "Удваивает силу всех не-героев в выбранном вашем ряду" },
  decoy:  { label: "Чучело", icon: "fa-solid fa-masks-theater",  tip: "Возвращает ваш не-геройский отряд с поля обратно в руку" },
  scorch: { label: "Казнь",  icon: "fa-solid fa-fire",           tip: "Сжигает сильнейшие не-геройские отряды на всём поле" },
  frost:  { label: "Мороз",  icon: "fa-solid fa-snowflake",      tip: "Сила всех не-героев в Ближнем ряду обоих игроков становится 1" },
  fog:    { label: "Мгла",   icon: "fa-solid fa-smog",           tip: "Сила всех не-героев в Дальнобойном ряду обоих игроков становится 1" },
  rain:   { label: "Ливень", icon: "fa-solid fa-cloud-showers-heavy", tip: "Сила всех не-героев в Осадном ряду обоих игроков становится 1" },
  clear:  { label: "Ясно",   icon: "fa-solid fa-sun",            tip: "Снимает всю погоду с игрового стола" }
};

export const GWENT_FACTIONS = {
  northern: {
    key: "northern", label: "Королевства Севера", short: "Север",
    icon: "fa-solid fa-crown", perk: "+1 карта из колоды при победе в раунде",
    deck: [
      { name: "Вернон Роше", kind: "unit", row: "melee", base: 10, hero: true },
      { name: "Принц Стеннис", kind: "unit", row: "melee", base: 5, ability: "spy" },
      { name: "Талер", kind: "unit", row: "siege", base: 1, ability: "spy" },
      { name: "Лекарь Бурой Хоругви", kind: "unit", row: "siege", base: 5, ability: "medic" },
      { name: "Синие Полоски", kind: "unit", row: "melee", base: 4, ability: "bond", bondKey: "stripes" },
      { name: "Синие Полоски", kind: "unit", row: "melee", base: 4, ability: "bond", bondKey: "stripes" },
      { name: "Реданский пехотинец", kind: "unit", row: "melee", base: 5 },
      { name: "Мастер осады", kind: "unit", row: "ranged", base: 6 },
      { name: "Требушет", kind: "unit", row: "siege", base: 6 },
      { name: "Командирский рог", kind: "special", row: null, base: 0, ability: "horn" },
      { name: "Чучело", kind: "special", row: null, base: 0, ability: "decoy" },
      { name: "Трескучий мороз", kind: "weather", row: null, base: 0, ability: "frost" }
    ]
  },
  nilfgaard: {
    key: "nilfgaard", label: "Нильфгаард", short: "Нильфгаард",
    icon: "fa-solid fa-sun", perk: "Выигрывает раунд при ничьей по очкам",
    deck: [
      { name: "Лето из Гулеты", kind: "unit", row: "melee", base: 10, hero: true },
      { name: "Ватье де Ридо", kind: "unit", row: "melee", base: 4, ability: "spy" },
      { name: "Стефан Скеллен", kind: "unit", row: "melee", base: 9, ability: "spy" },
      { name: "Лучник-медик", kind: "unit", row: "ranged", base: 2, ability: "medic" },
      { name: "Бригада «Импера»", kind: "unit", row: "melee", base: 3, ability: "bond", bondKey: "impera" },
      { name: "Бригада «Импера»", kind: "unit", row: "melee", base: 3, ability: "bond", bondKey: "impera" },
      { name: "Чёрный стрелок", kind: "unit", row: "ranged", base: 6 },
      { name: "Осадный скорпион", kind: "unit", row: "siege", base: 7 },
      { name: "Казнь", kind: "special", row: null, base: 0, ability: "scorch" },
      { name: "Чучело", kind: "special", row: null, base: 0, ability: "decoy" },
      { name: "Густая мгла", kind: "weather", row: null, base: 0, ability: "fog" },
      { name: "Ясное небо", kind: "weather", row: null, base: 0, ability: "clear" }
    ]
  },
  scoiatael: {
    key: "scoiatael", label: "Скоя'таэли", short: "Скоя'таэли",
    icon: "fa-solid fa-feather-pointed", perk: "Ходят первыми в 1-м раунде",
    deck: [
      { name: "Иорвет", kind: "unit", row: "ranged", base: 10, hero: true },
      { name: "Эитнэ", kind: "unit", row: "ranged", base: 8, hero: true },
      { name: "Целительница Брокилона", kind: "unit", row: "ranged", base: 3, ability: "medic" },
      { name: "Гавенкар-разведчик", kind: "unit", row: "melee", base: 4, ability: "spy" },
      { name: "Краснолюд-застрельщик", kind: "unit", row: "melee", base: 5 },
      { name: "Махакамская стража", kind: "unit", row: "melee", base: 5 },
      { name: "Лучник Дол Блатанна", kind: "unit", row: "ranged", base: 6 },
      { name: "Бригада Врихедд", kind: "unit", row: "ranged", base: 5 },
      { name: "Командирский рог", kind: "special", row: null, base: 0, ability: "horn" },
      { name: "Казнь", kind: "special", row: null, base: 0, ability: "scorch" },
      { name: "Чучело", kind: "special", row: null, base: 0, ability: "decoy" },
      { name: "Ясное небо", kind: "weather", row: null, base: 0, ability: "clear" }
    ]
  },
  monsters: {
    key: "monsters", label: "Чудовища", short: "Чудовища",
    icon: "fa-solid fa-skull", perk: "1 случайный не-герой остаётся на поле после раунда",
    deck: [
      { name: "Эредин", kind: "unit", row: "melee", base: 10, hero: true },
      { name: "Имлерих", kind: "unit", row: "melee", base: 9, hero: true },
      { name: "Леший", kind: "unit", row: "ranged", base: 7 },
      { name: "Бес", kind: "unit", row: "melee", base: 6 },
      { name: "Водная баба", kind: "unit", row: "siege", base: 6 },
      { name: "Накер", kind: "unit", row: "melee", base: 4, ability: "bond", bondKey: "nekker" },
      { name: "Накер", kind: "unit", row: "melee", base: 4, ability: "bond", bondKey: "nekker" },
      { name: "Гарпия", kind: "unit", row: "ranged", base: 4 },
      { name: "Проливной ливень", kind: "weather", row: null, base: 0, ability: "rain" },
      { name: "Трескучий мороз", kind: "weather", row: null, base: 0, ability: "frost" },
      { name: "Командирский рог", kind: "special", row: null, base: 0, ability: "horn" },
      { name: "Казнь", kind: "special", row: null, base: 0, ability: "scorch" }
    ]
  }
};

function shuffle(arr) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function defaultFaction(index) {
  return index === 0 ? "northern" : "nilfgaard";
}

function buildDeck(factionKey, seatIdx) {
  const f = GWENT_FACTIONS[factionKey] ?? GWENT_FACTIONS.northern;
  return shuffle(f.deck.map((c, idx) => ({
    id: `g${seatIdx}_${idx}_${foundry.utils.randomID(4)}`,
    name: c.name,
    kind: c.kind,
    row: c.row ?? null,
    base: c.base ?? 0,
    hero: !!c.hero,
    ability: c.ability ?? "",
    bondKey: c.bondKey ?? ""
  })));
}

/** Эффективная сила карты на ряду с учётом погоды, Прочной связи и Командирского рога. */
function cardPower(card, rowCards, weatherOn, hornOn) {
  if (card.ability === "decoy" || card.kind !== "unit") return { power: 0, buffed: false, debuffed: false };
  if (card.hero) return { power: card.base, buffed: false, debuffed: false };
  let val = weatherOn ? Math.min(1, card.base) : card.base;
  if (card.ability === "bond" && card.bondKey) {
    const matches = rowCards.filter(c => !c.hero && c.bondKey === card.bondKey).length;
    if (matches >= 2) val *= matches;
  }
  if (hornOn) val *= 2;
  return { power: val, buffed: val > card.base, debuffed: val < card.base };
}

function rowStats(cards, weatherOn, hornOn) {
  let total = 0;
  const view = cards.map(c => {
    const p = cardPower(c, cards, weatherOn, hornOn);
    total += p.power;
    return presentCard(c, p);
  });
  return { total, cards: view };
}

function boardTotal(p, weather) {
  let sum = 0;
  for (const r of GWENT_ROWS) {
    const cards = p.board?.[r.key] ?? [];
    const wx = !!weather?.[r.key];
    const horn = !!p.horns?.[r.key];
    for (const c of cards) sum += cardPower(c, cards, wx, horn).power;
  }
  return sum;
}

function presentCard(c, powerInfo = null) {
  const ab = c.ability ? ABILITY_META[c.ability] : null;
  const rm = c.row ? ROW_META[c.row] : null;
  const power = powerInfo ? powerInfo.power : c.base;
  const tipParts = [c.name];
  if (c.kind === "unit") tipParts.push(`сила ${c.base}${c.hero ? " (Герой: иммунитет к погоде и эффектам)" : ""}`);
  if (rm) tipParts.push(`ряд: ${rm.label}`);
  if (ab) tipParts.push(`${ab.label}: ${ab.tip}`);
  return {
    id: c.id,
    name: c.name,
    kind: c.kind,
    row: c.row,
    rowIcon: rm?.icon ?? (ab?.icon ?? "fa-solid fa-sparkles"),
    rowShort: rm?.short ?? (c.kind === "weather" ? "Пог." : "Спец."),
    base: c.base,
    power,
    buffed: !!powerInfo?.buffed,
    debuffed: !!powerInfo?.debuffed,
    hero: !!c.hero,
    ability: c.ability,
    abilityLabel: ab?.label ?? (c.hero ? "Герой" : ""),
    abilityIcon: ab?.icon ?? (c.hero ? "fa-solid fa-star" : ""),
    isSpecial: c.kind !== "unit",
    tip: tipParts.join(" · ")
  };
}

/** Контекст Гвинта (оба режима: быстрый и карточный стол 2.0) для шаблона стола. */
export function buildGwentContext({ players, state, seat, mode = "quick" }) {
  const activeMode = state.started ? (state.gwentMode ?? mode) : mode;
  const factionChoices = Object.values(GWENT_FACTIONS).map(f => ({
    key: f.key, label: f.label, perk: f.perk
  }));

  if (activeMode !== "table") {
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
      gwentMode: "quick",
      gwentTable: false,
      top: gwentSeat(players[1]),
      bottom: gwentSeat(players[0]),
      rounds: ["I", "II", "III"].map((label, i) => ({
        label,
        cls: i < round ? "done" : i === round && !state.done ? "now" : "",
        note: i < round ? (state.rounds?.[i] ?? "") : i === round && !state.done ? "сейчас" : i === 2 ? "если ничья" : ""
      }))
    };
  }

  // Режим «Карточный стол 2.0»
  const weather = state.weather ?? { melee: false, ranged: false, siege: false };
  const pending = state.pendingChoice ?? null;
  const started = !!state.started;

  const tableSeat = (p, seatIdx, reverseRows = false) => {
    if (!p) return null;
    const fKey = p.faction || defaultFaction(seatIdx);
    const faction = GWENT_FACTIONS[fKey] ?? GWENT_FACTIONS.northern;
    const isTurn = started && !state.done && state.turnUuid === p.uuid;
    const isPicking = pending?.playerUuid === p.uuid;
    const rowOrder = reverseRows ? ["siege", "ranged", "melee"] : ["melee", "ranged", "siege"];
    let totalPower = 0;
    const rows = rowOrder.map(rk => {
      const rm = ROW_META[rk];
      const rawCards = p.board?.[rk] ?? [];
      const wx = !!weather[rk];
      const horn = !!p.horns?.[rk];
      const st = rowStats(rawCards, wx, horn);
      totalPower += st.total;
      const decoyTarget = isPicking && pending.type === "decoy";
      const hornTarget = isPicking && pending.type === "horn" && !horn;
      return {
        key: rk,
        label: rm.label,
        short: rm.short,
        icon: rm.icon,
        weather: wx,
        horn,
        hornTarget,
        total: st.total,
        cards: st.cards.map(c => ({
          ...c,
          decoyPickable: decoyTarget && c.kind === "unit" && !c.hero && c.ability !== "decoy"
        }))
      };
    });
    const hand = (p.hand ?? []).map(c => presentCard(c));
    const revivable = isPicking && pending.type === "medic"
      ? (p.discard ?? []).filter(c => c.kind === "unit" && !c.hero && c.ability !== "decoy").map(c => presentCard(c))
      : [];
    return {
      ...seat(p),
      showMod: false,
      factionKey: fKey,
      factionLabel: faction.label,
      factionShort: faction.short,
      factionIcon: faction.icon,
      factionPerk: faction.perk,
      factions: factionChoices.map(f => ({ ...f, selected: f.key === fKey })),
      gems: [0, 1].map(n => ({ on: (p.wins ?? 0) > n })),
      passed: !!p.passed,
      isTurn,
      canPlay: isTurn && !p.passed && !pending,
      canPass: isTurn && !p.passed && !pending,
      totalPower,
      deckCount: p.deck?.length ?? 0,
      handCount: hand.length,
      discardCount: p.discard?.length ?? 0,
      hand,
      handHidden: false,
      rows,
      pendingChoice: isPicking ? {
        type: pending.type,
        label: pending.type === "decoy" ? "Выберите свой отряд на поле (не-герой), чтобы забрать в руку"
          : pending.type === "horn" ? "Выберите ряд для Командирского рога (×2)"
            : "Медик: выберите отряд из сброса для воскрешения",
        revivable,
        canCancel: true
      } : null
    };
  };

  return {
    gwentMode: "table",
    gwentTable: true,
    gwentRound: state.round ?? 0,
    gwentWeather: {
      melee: !!weather.melee,
      ranged: !!weather.ranged,
      siege: !!weather.siege,
      any: !!(weather.melee || weather.ranged || weather.siege)
    },
    gwentRoundsLog: state.rounds ?? [],
    top: tableSeat(players[1], 1, true),
    bottom: tableSeat(players[0], 0, false)
  };
}

/* ----------------------------- Быстрый Гвинт (классика) ----------------------------- */

/** Раунд Быстрого Гвинта: таблица d10, перенос «Вынужденной жертвы», проверка Азартных игр или Тактики. */
export async function playGwentRound({ players, state }) {
  playSound("parchment");
  state.gwentMode = "quick";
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

/* ----------------------------- Карточный стол Гвинт 2.0 ----------------------------- */

/** Начать партию Гвинта 2.0: собрать колоды фракций, раздать по 7 карт, определить первый ход. */
export function startGwentTable({ players, state }) {
  playSound("parchment");
  state.gwentMode = "table";
  state.round = 1;
  state.rounds = [];
  state.weather = { melee: false, ranged: false, siege: false };
  state.pendingChoice = null;

  players.forEach((p, idx) => {
    p.faction = p.faction || defaultFaction(idx);
    const full = buildDeck(p.faction, idx);
    p.hand = full.slice(0, 7);
    p.deck = full.slice(7);
    p.board = { melee: [], ranged: [], siege: [] };
    p.horns = { melee: false, ranged: false, siege: false };
    p.discard = [];
    p.passed = false;
    p.wins = 0;
  });

  const [a, b] = players;
  let first = a;
  let initiativeNote = "";
  if (a.faction === "scoiatael" && b.faction !== "scoiatael") {
    first = a;
    initiativeNote = " (фракция Скоя'таэли)";
  } else if (b.faction === "scoiatael" && a.faction !== "scoiatael") {
    first = b;
    initiativeNote = " (фракция Скоя'таэли)";
  } else {
    first = Math.random() < 0.5 ? a : b;
  }
  state.turnUuid = first.uuid;

  const fa = GWENT_FACTIONS[a.faction]?.label ?? a.faction;
  const fb = GWENT_FACTIONS[b.faction]?.label ?? b.faction;
  return {
    lines: [
      `<b>Гвинт 2.0 — Раунд 1.</b> ${esc(a.name)} (${esc(fa)}) против ${esc(b.name)} (${esc(fb)}).`,
      `Раздано по 7 карт. Первым ходит <b>${esc(first.name)}</b>${initiativeNote}.`
    ],
    rolls: []
  };
}

/** Применить выкладку отряда (и при необходимости открыть выбор Медика). Возвращает true, если ход ещё ждёт выбора. */
function deployUnit({ card, owner, opp, state, lines, allowMedic = true }) {
  if (card.ability === "spy") {
    opp.board[card.row].push(card);
    const drawn = [];
    for (let i = 0; i < 2 && owner.deck.length; i++) drawn.push(owner.deck.shift());
    owner.hand.push(...drawn);
    lines.push(`${esc(owner.name)} играет шпиона <b>${esc(card.name)}</b> (сила ${card.base} в ряд врага) и берёт +${drawn.length} карт.`);
    return false;
  }
  owner.board[card.row].push(card);
  const tag = card.hero ? " · Герой" : card.ability === "bond" ? " · Связь" : "";
  lines.push(`${esc(owner.name)} выкладывает <b>${esc(card.name)}</b> (${card.base}, ${ROW_META[card.row].label}${tag}).`);
  if (allowMedic && card.ability === "medic") {
    const revivable = (owner.discard ?? []).filter(c => c.kind === "unit" && !c.hero && c.ability !== "decoy");
    if (revivable.length) {
      state.pendingChoice = { type: "medic", playerUuid: owner.uuid, cardId: card.id };
      return true;
    }
  }
  return false;
}

/** Передать ход или завершить раунд, если оба спасовали. */
function finishGwentTurn(players, state, actorUuid, lines) {
  const [a, b] = players;
  for (const p of [a, b]) {
    if (!p.passed && (!p.hand || !p.hand.length)) {
      p.passed = true;
      lines.push(`${esc(p.name)} выложил последнюю карту и автоматически пасует.`);
    }
  }
  if (a.passed && b.passed) {
    resolveGwentTableRound(players, state, lines);
    return;
  }
  const other = players.find(p => p.uuid !== actorUuid);
  const self = players.find(p => p.uuid === actorUuid);
  state.turnUuid = other && !other.passed ? other.uuid : self.uuid;
}

/** Подвести итог раунда Карточного стола и перейти к следующему (или завершить партию). */
function resolveGwentTableRound(players, state, lines) {
  const [a, b] = players;
  const sa = boardTotal(a, state.weather);
  const sb = boardTotal(b, state.weather);
  let winner = null;
  let tiePerk = "";
  if (sa > sb) winner = a;
  else if (sb > sa) winner = b;
  else if (a.faction === "nilfgaard" && b.faction !== "nilfgaard") { winner = a; tiePerk = " (Нильфгаард выигрывает ничью)"; }
  else if (b.faction === "nilfgaard" && a.faction !== "nilfgaard") { winner = b; tiePerk = " (Нильфгаард выигрывает ничью)"; }

  if (winner) {
    winner.wins = (winner.wins ?? 0) + 1;
    state.rounds = [...(state.rounds ?? []), `${winner.name} (${sa}:${sb})`];
    lines.push(`<b>Итог раунда ${state.round}:</b> ${esc(a.name)} ${sa} : ${sb} ${esc(b.name)} — раунд за <b>${esc(winner.name)}</b>${tiePerk}!`);
  } else {
    a.wins = (a.wins ?? 0) + 1;
    b.wins = (b.wins ?? 0) + 1;
    state.rounds = [...(state.rounds ?? []), `ничья (${sa}:${sb})`];
    lines.push(`<b>Итог раунда ${state.round}:</b> ${esc(a.name)} ${sa} : ${sb} ${esc(b.name)} — ничья (оба получают очко раунда).`);
  }

  const ended = a.wins >= 2 || b.wins >= 2 || state.round >= 3;
  if (ended) {
    state.done = true;
    state.winner = a.wins > b.wins ? a.uuid : b.wins > a.wins ? b.uuid : null;
    playSound("ui-coin", { delay: 250 });
    const champ = players.find(p => p.uuid === state.winner);
    lines.push(champ ? `<b>Партия в Гвинт за ${esc(champ.name)} (${a.wins}:${b.wins})!</b>` : `<b>Партия завершилась вничью (${a.wins}:${b.wins}).</b>`);
    return;
  }

  // Подготовка следующего раунда + способности фракций
  state.round += 1;
  state.weather = { melee: false, ranged: false, siege: false };
  state.pendingChoice = null;

  // Север: победитель раунда добирает +1 карту
  if (winner && winner.faction === "northern" && winner.deck.length) {
    winner.hand.push(winner.deck.shift());
    lines.push(`Королевства Севера: ${esc(winner.name)} берёт +1 карту за победу в раунде.`);
  }

  for (const p of [a, b]) {
    let kept = null;
    if (p.faction === "monsters") {
      const candidates = [];
      for (const rk of ["melee", "ranged", "siege"]) {
        for (const c of p.board[rk]) {
          if (c.kind === "unit" && !c.hero && c.ability !== "decoy") candidates.push({ rk, card: c });
        }
      }
      if (candidates.length) {
        kept = candidates[Math.floor(Math.random() * candidates.length)];
        lines.push(`Чудовища: <b>${esc(kept.card.name)}</b> (${kept.card.base}) остаётся на поле у ${esc(p.name)}!`);
      }
    }
    for (const rk of ["melee", "ranged", "siege"]) {
      for (const c of p.board[rk]) {
        if (kept && kept.card.id === c.id) continue;
        p.discard.push(c);
      }
      p.board[rk] = kept && kept.rk === rk ? [kept.card] : [];
      p.horns[rk] = false;
    }
    p.passed = !p.hand.length;
  }

  lines.push(`<b>Начинается раунд ${state.round}.</b>`);
  if (a.passed && b.passed) {
    resolveGwentTableRound(players, state, lines);
    return;
  }
  const starter = winner && !winner.passed ? winner : (!a.passed ? a : b);
  state.turnUuid = starter.uuid;
}

/** Сыграть карту из руки в Гвинте 2.0. */
export function playGwentCard({ players, state, uuid, cardId }) {
  if (!state.started || state.done || state.gwentMode !== "table" || state.pendingChoice) return null;
  if (state.turnUuid !== uuid) return null;
  const owner = players.find(p => p.uuid === uuid);
  const opp = players.find(p => p.uuid !== uuid);
  if (!owner || !opp || owner.passed) return null;
  const idx = (owner.hand ?? []).findIndex(c => c.id === cardId);
  if (idx < 0) return null;
  const card = owner.hand[idx];

  // Карты, требующие выбора цели ДО сброса из руки
  if (card.ability === "decoy") {
    const hasTarget = ["melee", "ranged", "siege"].some(rk =>
      owner.board[rk].some(c => c.kind === "unit" && !c.hero && c.ability !== "decoy"));
    if (!hasTarget) {
      ui.notifications.info("На вашей стороне нет отрядов (не-героев), чтобы заменить их Чучелом.");
      return null;
    }
    state.pendingChoice = { type: "decoy", playerUuid: uuid, cardId };
    return { lines: [], quiet: true };
  }
  if (card.ability === "horn") {
    const hasFreeRow = ["melee", "ranged", "siege"].some(rk => !owner.horns[rk]);
    if (!hasFreeRow) {
      ui.notifications.info("Командирский рог уже звучит во всех ваших рядах.");
      return null;
    }
    state.pendingChoice = { type: "horn", playerUuid: uuid, cardId };
    return { lines: [], quiet: true };
  }

  // Снимаем карту с руки и применяем эффект
  owner.hand.splice(idx, 1);
  const lines = [];

  if (card.kind === "weather") {
    owner.discard.push(card);
    if (card.ability === "frost") {
      state.weather.melee = true;
      lines.push(`${esc(owner.name)} насылает <b>Трескучий мороз</b> — сила не-героев в Ближнем ряду снижена до 1!`);
    } else if (card.ability === "fog") {
      state.weather.ranged = true;
      lines.push(`${esc(owner.name)} напускает <b>Густую мглу</b> — сила не-героев в Дальнобойном ряду снижена до 1!`);
    } else if (card.ability === "rain") {
      state.weather.siege = true;
      lines.push(`${esc(owner.name)} вызывает <b>Проливной ливень</b> — сила не-героев в Осадном ряду снижена до 1!`);
    } else if (card.ability === "clear") {
      state.weather = { melee: false, ranged: false, siege: false };
      lines.push(`${esc(owner.name)} играет <b>Ясное небо</b> — вся погода на столе рассеивается.`);
    }
    playSound("spell");
    finishGwentTurn(players, state, uuid, lines);
    return { lines };
  }

  if (card.ability === "scorch") {
    owner.discard.push(card);
    let maxP = 0;
    const entries = [];
    for (const pl of [owner, opp]) {
      for (const rk of ["melee", "ranged", "siege"]) {
        const list = pl.board[rk];
        for (const u of list) {
          if (u.kind !== "unit" || u.hero || u.ability === "decoy") continue;
          const pw = cardPower(u, list, !!state.weather[rk], !!pl.horns[rk]).power;
          if (pw > 0) {
            entries.push({ pl, rk, card: u, power: pw });
            if (pw > maxP) maxP = pw;
          }
        }
      }
    }
    const doomed = maxP > 0 ? entries.filter(e => e.power === maxP) : [];
    for (const d of doomed) {
      d.pl.board[d.rk] = d.pl.board[d.rk].filter(c => c.id !== d.card.id);
      d.pl.discard.push(d.card);
    }
    playSound("igni");
    lines.push(doomed.length
      ? `${esc(owner.name)} играет <b>Казнь</b>! Сгорают сильнейшие отряды (сила ${maxP}): ${doomed.map(d => esc(d.card.name)).join(", ")}.`
      : `${esc(owner.name)} играет <b>Казнь</b>, но на поле нет уязвимых отрядов.`);
    finishGwentTurn(players, state, uuid, lines);
    return { lines };
  }

  playSound("parchment");
  const waitingChoice = deployUnit({ card, owner, opp, state, lines, allowMedic: true });
  if (waitingChoice) return { lines, pending: true };
  finishGwentTurn(players, state, uuid, lines);
  return { lines };
}

/** Подтвердить выбор для Чучела, Командирского рога или Медика. */
export function pickGwentChoice({ players, state, uuid, choiceId }) {
  const pending = state.pendingChoice;
  if (!pending || pending.playerUuid !== uuid || state.done) return null;
  const owner = players.find(p => p.uuid === uuid);
  const opp = players.find(p => p.uuid !== uuid);
  if (!owner || !opp) return null;
  const lines = [];

  if (pending.type === "decoy") {
    const hIdx = owner.hand.findIndex(c => c.id === pending.cardId);
    if (hIdx < 0) { state.pendingChoice = null; return null; }
    let found = null;
    for (const rk of ["melee", "ranged", "siege"]) {
      const bIdx = owner.board[rk].findIndex(c => c.id === choiceId && c.kind === "unit" && !c.hero && c.ability !== "decoy");
      if (bIdx >= 0) { found = { rk, bIdx }; break; }
    }
    if (!found) return null;
    const [decoyCard] = owner.hand.splice(hIdx, 1);
    const [picked] = owner.board[found.rk].splice(found.bIdx, 1, decoyCard);
    owner.hand.push(picked);
    state.pendingChoice = null;
    playSound("parchment");
    lines.push(`${esc(owner.name)} меняет <b>${esc(picked.name)}</b> на Чучело и возвращает карту в руку.`);
    finishGwentTurn(players, state, uuid, lines);
    return { lines };
  }

  if (pending.type === "horn") {
    if (!ROW_META[choiceId] || owner.horns[choiceId]) return null;
    const hIdx = owner.hand.findIndex(c => c.id === pending.cardId);
    if (hIdx < 0) { state.pendingChoice = null; return null; }
    const [hornCard] = owner.hand.splice(hIdx, 1);
    owner.discard.push(hornCard);
    owner.horns[choiceId] = true;
    state.pendingChoice = null;
    playSound("ui-turn");
    lines.push(`${esc(owner.name)} трубит в <b>Командирский рог</b> (${ROW_META[choiceId].label} ряд ×2)!`);
    finishGwentTurn(players, state, uuid, lines);
    return { lines };
  }

  if (pending.type === "medic") {
    const dIdx = owner.discard.findIndex(c => c.id === choiceId && c.kind === "unit" && !c.hero && c.ability !== "decoy");
    if (dIdx < 0) return null;
    const [revived] = owner.discard.splice(dIdx, 1);
    state.pendingChoice = null;
    playSound("heal");
    lines.push(`${esc(owner.name)} воскрешает из сброса <b>${esc(revived.name)}</b>!`);
    deployUnit({ card: revived, owner, opp, state, lines, allowMedic: false });
    finishGwentTurn(players, state, uuid, lines);
    return { lines };
  }

  return null;
}

/** Отменить выбор Чучела/Рога (карта остаётся в руке) или пропустить воскрешение Медика. */
export function cancelGwentChoice({ players, state, uuid }) {
  const pending = state.pendingChoice;
  if (!pending || pending.playerUuid !== uuid || state.done) return null;
  const type = pending.type;
  state.pendingChoice = null;
  if (type === "medic") {
    const owner = players.find(p => p.uuid === uuid);
    const lines = [`${esc(owner?.name ?? "Игрок")} не стал воскрешать отряд.`];
    finishGwentTurn(players, state, uuid, lines);
    return { lines };
  }
  return { lines: [], quiet: true };
}

/** Спасовать в текущем раунде Гвинта 2.0. */
export function passGwentTurn({ players, state, uuid }) {
  if (!state.started || state.done || state.gwentMode !== "table" || state.pendingChoice) return null;
  if (state.turnUuid !== uuid) return null;
  const owner = players.find(p => p.uuid === uuid);
  if (!owner || owner.passed) return null;
  owner.passed = true;
  playSound("ui-click");
  const lines = [`${esc(owner.name)} нажимает <b>Пас</b> (сила на поле: ${boardTotal(owner, state.weather)}).`];
  finishGwentTurn(players, state, uuid, lines);
  return { lines };
}
