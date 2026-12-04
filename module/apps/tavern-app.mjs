// Игры в таверне («Игры в таверне», Elsewhere & Beyond; PLAN 4.100): список игр, участники с поправкой «±»
// (допинг, приёмы, поддельные карты — по решению ведущего), броски идут сами, итог хода — карточкой в чат.
// Кулачный бой — обычный бой системы, в окне подсказка и старт боя. Состояние игры живёт в окне.
// Ставки: у каждого участника своя (в «Драконьем кладе» — 10 крон, они и есть куча); с первым ходом кроны
// уходят в банк, исход игры отдаёт банк победителю, ничья или «Заново» до конца — возвращает ставки.
// Общий стол (PLAN 4.199): окно — у того, кто открыл; владельцы участников видят его у себя и жмут кнопки сами
// («Всем» — смотрят и остальные; apps/shared-view.mjs).

import { SKILLS } from "../config/skills.mjs";
import { STATS } from "../config/stats.mjs";
import { performCheck, rollD10 } from "../dice/check.mjs";
import { resolveActor, asGM, registerGMHandler } from "../combat/common.mjs";
import { statusRollMods } from "../combat/statuses.mjs";
import { postCard, esc } from "../util.mjs";
import { shareView, closeView, viewerContext, wireViewer, viewerClosed } from "./shared-view.mjs";
import { INN_TYPES, INN_SIZES, generateEstablishment, postEstablishmentToChat, saveEstablishmentJournal } from "./inn-generator.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export const TAVERN_GAMES = {
  armwrestle: { short: "Руки", label: "Борьба на руках", min: 2, max: 2, icon: "fa-solid fa-hand-fist",
    hint: "Встречные проверки Силы; победа — два выигранных раунда подряд. Каждый раунд оба теряют 5 Вын; кто опустился до порога ранения — проиграл." },
  poker: { short: "Покер", label: "Покер на костях", min: 2, max: 2, icon: "fa-solid fa-dice",
    hint: "Оба бросают пять d6, затем один раз перебрасывают выбранные кости (щёлкните по ним) или оставляют руку, и вскрываются." },
  drinking: { short: "Выпивка", label: "Соревнование по выпивке", min: 2, max: 8, icon: "fa-solid fa-beer-mug-empty",
    hint: "Стойкость СЛ 10, с каждой порцией СЛ +2. Первый провал — опьянение, второй — тошнота и выбывание." },
  hoard: { short: "Клад", label: "Драконий клад", min: 2, max: 4, icon: "fa-solid fa-coins",
    hint: "Каждый кладёт 10 кр. в кучу. Змея бросает Внимание (12 + d10); перебил Ловкостью рук — 5 кр. из кучи, нет — Уклонение против укуса (10 + d10), иначе яд." },
  fillet: { short: "Филе", label: "Филе из пяти пальцев", min: 1, max: 1, icon: "fa-solid fa-hand",
    hint: "Владение лёгкими клинками СЛ 12; после удачного удара можно ускориться (СЛ +3). После двух ускорений предел ставок удваивается, и после удара на новом темпе можно закончить." },
  gwent: { short: "Гвинт", label: "Гвинт", min: 2, max: 2, icon: "fa-solid fa-layer-group",
    hint: "До трёх раундов, побеждает выигравший два. В начале раунда d10 по таблице, поправка — к Азартным играм или Тактике. Колода даёт ±." },
  brawl: { short: "Драка", label: "Кулачный бой", min: 0, max: 0, icon: "fa-solid fa-hand-back-fist",
    hint: "Обычный бой системы: по пояс, без доспехов, кастетов и спрятанного оружия. Побеждает оставшийся в сознании или тот, кому сдались." },
  inn: { short: "Корчма", label: "Заведение («Покидая Дорогу»)", min: 0, max: 0, icon: "fa-solid fa-signs-post",
    hint: "Конструктор таверны, постоялого двора, клуба, ночлежки или борделя: комнаты, услуги по СЛ, вывеска, причуда и гость." }
};

const GWENT_TABLE = [null,
  { label: "Карта героя", mod: 3 }, { label: "Плохая рука", mod: -3 }, { label: "Карта лидера", mod: 2 },
  { label: "Плохая тасовка", mod: -2 }, { label: "Карта погоды", mod: 1 }, { label: "Карта погоды", mod: 1 },
  { label: "Вражеский шпион", mod: -1 }, { label: "Вражеский шпион", mod: -1 },
  { label: "Вынужденная жертва", mod: -2, next: 3 }, { label: "Путь к победе", reroll: true }];

/** Игры с банком: филе ставят зрители (предел — проверка Азартных игр), кулачный бой — обычный бой. */
const BANK_GAMES = ["armwrestle", "poker", "drinking", "hoard", "gwent"];
const HOARD_STAKE = 10;
const POKER_RANKS = ["ничего", "пара", "две пары", "сет", "малый стрит", "большой стрит", "фулл-хаус", "каре", "покер"];
const TAVERN_STATUSES = new Set(["intoxicated", "nauseated", "poisoned"]);

/** Доля в процентах для шкал. */
const pct = (v, max) => (max > 0 ? Math.max(0, Math.min(100, Math.round((Number(v) || 0) / max * 100))) : 0);
/** Точки грани d6 в сетке 3×3. */
const DIE_FACES = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const dieCells = v => Array.from({ length: 9 }, (_, i) => (DIE_FACES[v] ?? []).includes(i));
/** Брошенные кости лежат вразнобой — небольшой поворот. */
const DIE_ROT = [-6, 3, -2, 8, -4, 5, -8, 2];

/** Стопки монет банка: высоты по долям, всего монет — от суммы. */
function coinStacks(sum, stacks = 3) {
  const total = Math.max(sum ? 2 : 0, Math.min(stacks * 8, Math.round(stacks === 7 ? sum * 2 : sum / 3)));
  const shape = stacks === 7 ? [.1, .16, .2, .22, .16, .1, .06] : [.3, .45, .25];
  return shape.map(k => ({ coins: Array.from({ length: Math.max(sum ? 1 : 0, Math.round(total * k)) }) }));
}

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

/** Годится ли актор за игровой стол (персонаж или чудовище/НИП со статами и навыками). */
function isPlayableActor(actor) {
  return !!actor && !!actor.system?.stats && !!actor.system?.skills;
}

/**
 * Канонический ключ участника для защиты от дублей:
 * связанный токен и его Actor дают один ключ (Actor.uuid), несвязанный токен — свой Token.uuid.
 */
function actorKey(uuid) {
  if (!uuid) return "";
  const doc = fromUuidSync(uuid);
  if (!doc) return uuid;
  if (doc.documentName === "Token") return doc.actorLink === false ? doc.uuid : (doc.actor?.uuid ?? doc.uuid);
  return doc.uuid;
}

/** Иммунитет к яду (чудовища, «Иволга», «Мангуст»). */
function isPoisonImmune(actor) {
  if (!actor) return false;
  if (actor.system?.immunities?.includes?.("poisoned")) return true;
  return !!actor.effects?.some(e => e.active && (e.flags?.vedmak?.alchemy?.immune?.includes?.("poisoned")
    || /иволга|мангуст/i.test(e.name ?? "")));
}

/** Итоговая основа навыка актора с учётом ранений и статусов (как в actor.rollSkill). */
function skillBase(actor, key) {
  const def = SKILLS[key];
  const skill = actor?.system?.skills?.[key];
  if (!def || !skill) return 0;
  const statVal = actor.system.stats?.[def.stat]?.effective ?? 0;
  const sum = statVal + (skill.total ?? 0) + (skill.penalty ?? 0);
  const base = skill.base !== undefined ? skill.base : Math.max(0, sum);
  const statusMod = statusRollMods(actor, "skill", { skill: key }).reduce((s, m) => s + (m.value ?? 0), 0);
  return base + statusMod;
}

/** Проверка навыка участника без окна: параметр + навык + ранения + статусы + поправка «±». */
function skillCheck(actor, key, mod, title, dc = null) {
  const def = SKILLS[key];
  const skill = actor.system.skills?.[key];
  const statVal = actor.system.stats?.[def.stat]?.effective ?? 0;
  const skillTotal = skill?.total ?? 0;
  const penalty = skill?.penalty ?? 0;
  const parts = [
    { label: STATS[def.stat]?.label ?? def.stat, value: statVal, always: true },
    { label: def.label, value: skillTotal, always: true }
  ];
  const sum = statVal + skillTotal + penalty;
  if (penalty) parts.push({ label: "Ранения и СД", value: penalty });
  if (skill && skill.base !== undefined && skill.base !== Math.max(0, sum)) {
    parts.push({ label: "Ранения (множитель)", value: skill.base - sum });
  }
  parts.push(...statusRollMods(actor, "skill", { skill: key }));
  if (mod) parts.push({ label: "Поправка «±»", value: mod });
  return performCheck({ actor, title, parts, dc, toChat: false });
}

/** Бросок без актора (змея, укус): основа + d10 по правилам системы (провал не опускает основу ниже 0). */
async function plainRoll(base) {
  const d = await rollD10();
  const total = d.fumble ? Math.max(Math.min(base, 0), base - d.fumbleValue) : base + d.rollValue;
  return { total, rolls: d.rolls };
}

/** Открыть памятку «Игры в таверне» (правила и жульничество) на текущем клиенте. */
async function openTavernRulesJournal() {
  for (const pack of game.packs.filter(p => p.documentName === "JournalEntry")) {
    const entry = (await pack.getIndex()).find(e => e.name === "Игры в таверне");
    if (entry) return (await pack.getDocument(entry._id))?.sheet.render(true);
  }
  const local = game.journal.getName("Игры в таверне");
  if (local) return local.sheet.render(true);
  ui.notifications.info("Памятка «Игры в таверне» не найдена.");
}

export class TavernApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-tavern",
    classes: ["vedmak", "vedmak-dialog", "tavern-app"],
    window: { title: "Игры в таверне", icon: "fa-solid fa-beer-mug-empty", resizable: true },
    position: { width: 900, height: 670 },
    actions: {
      pickGame: TavernApp.#onPickGame,
      addSelected: TavernApp.#onAddSelected,
      addPlayers: TavernApp.#onAddPlayers,
      removePlayer: TavernApp.#onRemovePlayer,
      reset: TavernApp.#onReset,
      turn: TavernApp.#onTurn,
      pokerDie: TavernApp.#onPokerDie,
      pokerReroll: TavernApp.#onPokerReroll,
      pokerStand: TavernApp.#onPokerStand,
      pokerCheat: TavernApp.#onPokerCheat,
      pokerCheatFace: TavernApp.#onPokerCheatFace,
      pokerShow: TavernApp.#onPokerShow,
      drinkingCheck: TavernApp.#onDrinkingCheck,
      filletSpeed: TavernApp.#onFilletSpeed,
      filletStop: TavernApp.#onFilletStop,
      addSpectators: TavernApp.#onAddSpectators,
      removeSpectator: TavernApp.#onRemoveSpectator,
      brawlStart: TavernApp.#onBrawlStart,
      brawlNotes: TavernApp.#onOpenRules,
      openRules: TavernApp.#onOpenRules,
      innRoll: TavernApp.#onInnRoll,
      innPost: TavernApp.#onInnPost,
      innSave: TavernApp.#onInnSave,
      showAll: TavernApp.#onShowAll
    }
  };

  static PARTS = { body: { template: "systems/vedmak/templates/apps/tavern.hbs", scrollable: [".tv2-lines"] } };

  /** Окно одно на сессию: состояние игры (и банк со ставками) живёт в нём и переживает закрытие окна. */
  static #app = null;

  static open() {
    TavernApp.#app ??= new TavernApp();
    return TavernApp.#app.render(true);
  }

  /** Идёт ход: второй щелчок, пока первый не закончился, не делает ничего (иначе ставки списались бы дважды). */
  #busy = false;

  async #once(fn) {
    if (this.#busy) return;
    this.#busy = true;
    try { await fn(); } finally { this.#busy = false; }
  }

  /** Окно участника или зрителя (общий стол): снимок окна хозяина. */
  get viewer() { return !!this.options.viewer; }
  /** Сессия общего стола: новая игра — новая. */
  session = foundry.utils.randomID();
  showAll = false;

  game = "armwrestle";
  players = [];
  /** Зрители «Филе»: ставят против того, кто играет с ножом (PLAN 4.148). */
  spectators = [];
  state = {};
  log = [];
  innOpts = { typeKey: "auto", sizeKey: "medium", bigCity: false };
  innData = null;

  get cfg() { return TAVERN_GAMES[this.game]; }
  get active() { return this.players.filter(p => !p.out); }
  get locked() { return !!this.state.started && !this.state.done; }

  #fresh(p) {
    return {
      uuid: p.uuid,
      key: p.key || actorKey(p.uuid),
      name: p.name,
      img: p.img,
      mod: p.mod ?? 0,
      bet: p.bet ?? 0,
      skill: p.skill ?? ""
    };
  }

  get bank() { return BANK_GAMES.includes(this.game); }
  #stake(p) { return this.game === "hoard" ? HOARD_STAKE : Math.max(0, Math.round(Number(p.bet) || 0)); }

  /**
   * Предел ставки зрителя «Филе»: результат его проверки «Азартных игр» (в кронах), после двух ускорений — вдвое.
   * Ставки зрителей не уходят в банк: в конце кроны переходят между игроком и зрителями.
   */
  #spectatorLimit(s) {
    const X = resolveActor(s.uuid);
    const base = Math.max(1, Number(s.baseLimit) || Math.max(1, skillBase(X, "gambling")));
    return (this.state.speed ?? 0) >= 2 ? base * 2 : base;
  }

  /** Расчёт «Филе» со зрителями: won — игрок закончил без промаха, иначе порезался. */
  async #settleFillet(won) {
    const st = this.state;
    if (st.settled) return [];
    st.settled = true;
    const [p] = this.players;
    const bets = this.spectators.filter(s => s.bet > 0);
    if (!p || !bets.length) return [];
    const sum = bets.reduce((n, s) => n + s.bet, 0);
    const manual = [];
    const debts = [];
    const rPlayer = await this.#pay(p, won ? sum : -sum);
    if (!rPlayer.ok) manual.push(p.name);
    else if (rPlayer.debt > 0) debts.push(`${p.name} (долг ${rPlayer.debt} кр.)`);
    for (const s of bets) {
      const rSpec = await this.#pay(s, won ? -s.bet : s.bet);
      if (!rSpec.ok) manual.push(s.name);
      else if (rSpec.debt > 0) debts.push(`${s.name} (долг ${rSpec.debt} кр.)`);
    }
    const list = bets.map(s => `${esc(s.name)} ${s.bet}`).join(", ");
    const out = [won ? `Ставки зрителей (${list}) — <b>${sum} крон</b> — забирает ${esc(p.name)}.`
      : `${esc(p.name)} платит зрителям их ставки (${list}) — <b>${sum} крон</b>.`];
    if (debts.length) out.push(`Не хватило в кошельке — доплатить вручную: ${debts.map(esc).join(", ")}.`);
    if (manual.length) out.push(`Без кошелька на листе — вручную: ${manual.map(esc).join(", ")}.`);
    return out;
  }

  async #resetGame() {
    this.session = foundry.utils.randomID();
    // Игра брошена до конца — ставки возвращаются
    if (this.state.pot && !this.state.settled) await this.#refund("Игра прервана — ставки вернулись.");
    this.state = {};
    this.log = [];
    this.players = this.players.slice(0, this.cfg.max || this.players.length).map(p => this.#fresh(p));
    for (const s of this.spectators) {
      s.minBet = 0;
      const base = Math.max(1, Number(s.baseLimit) || 1);
      if (s.bet > base) s.bet = base;
    }
  }

  /** Справочная строка «что делать сейчас» для ясного понимания фазы игры. */
  #phaseInfo(ready) {
    const key = this.game;
    const st = this.state;
    const cfg = this.cfg;
    const count = this.players.length;
    if (key === "inn") return null;
    if (key === "brawl") {
      if (count < 2) return { cls: "wait", icon: "fa-solid fa-user-plus", text: `Посадите хотя бы 2 бойцов (сейчас ${count}), затем нажмите «Начать бой».` };
      return { cls: "ready", icon: "fa-solid fa-hand-back-fist", text: `Бойцов готово: ${count} — нажмите «Начать бой», чтобы перенести их в трекер инициативы.` };
    }
    if (st.done) {
      if (key === "hoard") {
        const best = Math.max(0, ...this.players.map(p => p.coins ?? 0));
        const champs = this.players.filter(p => (p.coins ?? 0) === best).map(p => p.name).join(", ");
        return { cls: "win", icon: "fa-solid fa-trophy", text: `Партия окончена: больше всех унёс ${champs} (${best} кр.) · нажмите «Заново» для новой партии.` };
      }
      if (key === "fillet") {
        const [p] = this.players;
        const sum = this.spectators.reduce((n, s) => n + (s.bet || 0), 0);
        if (st.won) {
          return { cls: "win", icon: "fa-solid fa-trophy", text: `${p?.name ?? "Игрок"} закончил без промаха${sum ? ` (+${sum} кр. от зрителей)` : ""} · нажмите «Заново».` };
        }
        return { cls: "draw", icon: "fa-solid fa-droplet", text: `${p?.name ?? "Игрок"} порезался${sum ? ` (−${sum} кр. зрителям)` : ""} · нажмите «Заново».` };
      }
      const winner = this.players.find(p => p.uuid === st.winner);
      if (winner) {
        return { cls: "win", icon: "fa-solid fa-trophy", text: `Победа: ${winner.name}${st.pot ? ` (банк ${st.pot} кр.)` : ""} · нажмите «Заново» для новой партии.` };
      }
      return { cls: "draw", icon: "fa-solid fa-scale-balanced", text: `Ничья${st.pot ? " — ставки возвращены" : ""} · нажмите «Заново» для новой партии.` };
    }
    if (!ready) {
      const need = cfg.min === cfg.max ? `${cfg.min}` : `${cfg.min}–${cfg.max}`;
      if (cfg.max && count > cfg.max) return { cls: "wait", icon: "fa-solid fa-triangle-exclamation", text: `Слишком много участников (${count}, нужно ${need}) — уберите лишних.` };
      return { cls: "wait", icon: "fa-solid fa-user-plus", text: `Нужно участников: ${need} (сейчас ${count}). Добавьте их сверху или выберите из списка.` };
    }
    if (key === "poker") {
      if (!st.rolled) return { cls: "ready", icon: "fa-solid fa-dice", text: "Укажите ставки (по желанию) и нажмите «Бросить кости»." };
      const waiting = this.players.filter(p => !p.acted).map(p => p.name);
      if (!waiting.length) return { cls: "ready", icon: "fa-solid fa-eye", text: "Оба игрока готовы — нажмите «Вскрыться», чтобы определить победителя." };
      return { cls: "play", icon: "fa-solid fa-hand-pointer", text: `Щёлкните по костям для переброса → «Перебросить» или «Оставить». Ждём: ${waiting.join(", ")}.` };
    }
    if (key === "fillet") {
      const speed = st.speed ?? 0;
      const dc = 12 + 3 * speed;
      const hitsAt = st.hitsAtSpeed ?? 0;
      if (!st.started) return { cls: "ready", icon: "fa-solid fa-hand", text: `Добавьте зрителей со ставками (по желанию) и нажмите «Удар ножом» (СЛ ${dc}).` };
      if (speed < 2) {
        if (!hitsAt) return { cls: "play", icon: "fa-solid fa-hand", text: `Темп ×${speed} (СЛ ${dc}): сделайте удачный удар, чтобы можно было ускориться дальше.` };
        return { cls: "play", icon: "fa-solid fa-gauge-high", text: `Удар прошёл! Нажмите «Ускорить» (до СЛ ${dc + 3}) или ударьте ещё раз на текущем темпе.` };
      }
      if (!hitsAt) return { cls: "play", icon: "fa-solid fa-fire", text: `Темп ×${speed} (СЛ ${dc}) — предел ставок удвоен! Нанесите удар на новом темпе, чтобы открыть «Закончить».` };
      return { cls: "ready", icon: "fa-solid fa-trophy", text: `Удар на ×${speed} прошёл — можно «Закончить» и забрать ставки, либо ускориться ещё (СЛ ${dc + 3}).` };
    }
    if (key === "armwrestle") {
      if (!st.started) return { cls: "ready", icon: "fa-solid fa-hand-fist", text: "Укажите ставки и поправки «±» (приёмы/допинг), затем нажмите «Раунд»." };
      return { cls: "play", icon: "fa-solid fa-hand-fist", text: "Жмите «Раунд»: победа за два выигранных раунда подряд или при истощении соперника." };
    }
    if (key === "drinking") {
      const dc = 10 + 2 * (st.round ?? 0);
      if (!st.started) return { cls: "ready", icon: "fa-solid fa-beer-mug-empty", text: `Укажите ставки и нажмите «Налить порцию» (Стойкость СЛ ${dc}).` };
      return { cls: "play", icon: "fa-solid fa-beer-mug-empty", text: `Порция ${(st.round ?? 0) + 1} (СЛ ${dc}): 1-й провал — опьянение, 2-й — тошнота и выбывание.` };
    }
    if (key === "hoard") {
      if (!st.started) return { cls: "ready", icon: "fa-solid fa-coins", text: `Каждый вносит по ${HOARD_STAKE} кр. в кучу. Нажмите «Раунд со змеёй».` };
      return { cls: "play", icon: "fa-solid fa-coins", text: `В куче осталось ${st.pile ?? 0} кр. Перебейте Внимание змеи Ловкостью рук, иначе — Уклонение от укуса.` };
    }
    if (key === "gwent") {
      if (!st.started) return { cls: "ready", icon: "fa-solid fa-layer-group", text: "Выберите навык (или оставьте «лучший») и бонус колоды в «±», затем нажмите «Раунд 1»." };
      return { cls: "play", icon: "fa-solid fa-layer-group", text: `Раунд ${Math.min(3, (st.round ?? 0) + 1)} из 3: побеждает первый с двумя выигранными раундами.` };
    }
    return null;
  }

  /** Доступные актёры мира для быстрого выбора из списка (без уже сидящих). */
  #actorChoices(excludeKeys) {
    const list = (game.actors ?? [])
      .filter(a => isPlayableActor(a) && !excludeKeys.has(a.uuid))
      .map(a => ({ uuid: a.uuid, name: a.name, pc: a.type === "character" && a.hasPlayerOwner }))
      .sort((a, b) => Number(b.pc) - Number(a.pc) || a.name.localeCompare(b.name, "ru"));
    return list;
  }

  async _prepareContext() {
    if (this.viewer) return viewerContext(this);
    const cfg = this.cfg;
    const st = this.state;
    const key = this.game;
    const ready = this.players.length >= cfg.min && (!cfg.max || this.players.length <= cfg.max);
    const started = !!st.started;
    const locked = this.locked;
    const canAddMore = !locked && key !== "inn" && (!cfg.max || this.players.length < cfg.max);
    const seatedKeys = new Set(this.players.map(p => p.key || actorKey(p.uuid)));
    const specKeys = new Set(this.spectators.map(s => s.key || actorKey(s.uuid)));
    const allUsedKeys = new Set([...seatedKeys, ...specKeys]);

    const skillHintFor = X => {
      if (!X) return "";
      if (key === "armwrestle") return `Сила ${skillBase(X, "physique")}`;
      if (key === "drinking") return `Стойкость ${skillBase(X, "endurance")}`;
      if (key === "hoard") return `Ловк. рук ${skillBase(X, "sleight")} · Укл. ${skillBase(X, "dodge")}`;
      if (key === "fillet") return `Лёгк. клинки ${skillBase(X, "smallBlades")}`;
      return "";
    };

    const status = p => [
      p.out ? "выбыл" : "",
      p.streak ? `подряд ${p.streak}` : "",
      p.carry ? `след. раунд +${p.carry}` : ""
    ].filter(Boolean).join(" · ");

    // Место за столом: портрет, ставка, «±» и то, что у участника перед ним
    const seat = p => {
      const X = resolveActor(p.uuid);
      const crowns = X?.system?.money ? (X.system.money.crowns ?? 0) : null;
      const staVal = X?.system?.sta?.value ?? 0;
      const staMax = X?.system?.sta?.max ?? 0;
      const wound = X?.system?.derived?.woundThreshold ?? 0;
      return {
        uuid: p.uuid, name: p.name, img: p.img, mod: p.mod ?? 0, bet: p.bet ?? 0, out: !!p.out,
        status: status(p), skillHint: skillHintFor(X),
        crowns, hasWallet: crowns !== null,
        stake: this.#stake(p), started, bank: this.bank, hoard: key === "hoard",
        showMod: key !== "poker" && key !== "brawl",
        canRemove: !locked,
        hp: X ? { value: X.system.hp?.value ?? 0, max: X.system.hp?.max ?? 0, pct: pct(X.system.hp?.value, X.system.hp?.max) } : null,
        sta: X ? { value: staVal, max: staMax, pct: pct(staVal, staMax), wound, woundPct: pct(wound, staMax), low: staVal <= wound } : null
      };
    };

    const pokerBothActed = key === "poker" && this.players.length >= 2 && this.players.every(p => p.acted);
    const filletSpeed = st.speed ?? 0;
    const filletHitsAt = st.hitsAtSpeed ?? 0;
    const filletCanSpeed = key === "fillet" && started && !st.done && filletHitsAt >= 1;
    const filletCanStop = key === "fillet" && started && !st.done && filletSpeed >= 2 && filletHitsAt >= 1;

    const ctx = {
      isGM: game.user.isGM,
      games: Object.entries(TAVERN_GAMES).map(([k, g]) => ({
        key: k, ...g, active: k === key,
        size: k === "inn" ? "место" : g.max ? (g.min === g.max ? `${g.min}` : `${g.min}–${g.max}`) : "бой"
      })),
      game: { key, ...cfg }, brawl: key === "brawl", innMode: key === "inn", poker: key === "poker",
      ready, done: !!st.done, started, locked, canAddMore,
      actorChoices: canAddMore ? this.#actorChoices(seatedKeys) : [],
      empty: key !== "inn" && key !== "brawl" && !this.players.length,
      need: cfg.min === cfg.max ? `${cfg.min}` : `${cfg.min}–${cfg.max}`, count: this.players.length,
      pot: st.pot ?? (this.bank ? this.players.reduce((n, p) => n + this.#stake(p), 0) : 0),
      potSettled: !!st.settled,
      phase: this.#phaseInfo(ready),
      turnLabel: this.#turnLabel(),
      turnTip: !ready ? `Нужно участников: ${cfg.min === cfg.max ? cfg.min : `${cfg.min}–${cfg.max}`}` : "",
      log: this.log.slice(-30).reverse(),
      footNote: {
        hoard: `Каждый вносит в кучу ${HOARD_STAKE} крон · ход уходит и в чат`,
        fillet: "Предел ставки — Азартные игры (×2 после ×2)",
        brawl: "Без банка: ставки — на словах",
        inn: "Таблицы дополнения «Покидая Дорогу»: вывеска и заметка правятся прямо на карточке"
      }[key] ?? "Каждый ход уходит и в чат",
      showTurn: key !== "brawl" && key !== "inn" && !(key === "poker" && st.rolled),
      showReveal: key === "poker" && !!st.rolled,
      pokerBothActed
    };
    ctx.coins = coinStacks(ctx.pot);
    const players = this.players;

    if (key === "poker") {
      const pokerSeat = p => {
        if (!p) return null;
        const fresh = p.fresh ?? [];
        const ev = p.dice ? pokerEval(p.dice) : null;
        const canReroll = !!p.dice && !p.acted && !st.shown;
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
      ctx.top = pokerSeat(players[1]);
      ctx.bottom = pokerSeat(players[0]);
      ctx.rolled = !!st.rolled;
    } else if (key === "armwrestle") {
      const [a, b] = players;
      const streakA = a?.streak ?? 0, streakB = b?.streak ?? 0;
      ctx.left = a ? { ...seat(a), last: st.last ? String(st.last[0]) : "—" } : null;
      ctx.right = b ? { ...seat(b), last: st.last ? String(st.last[1]) : "—" } : null;
      ctx.round = st.round ?? 0;
      ctx.knot = [0, 25, 50, 75, 100][Math.max(0, Math.min(4, 2 - streakA + streakB))];
      ctx.lastWinner = !st.last ? "" : st.last[0] > st.last[1] ? a?.name : st.last[1] > st.last[0] ? b?.name : "ничья";
      ctx.streakNote = st.done ? "" : streakA === 1 ? `ещё раунд за ${a.name} — и победа`
        : streakB === 1 ? `ещё раунд за ${b.name} — и победа` : "победа — два раунда подряд";
    } else if (key === "drinking") {
      const seats = players.map(p => ({
        ...seat(p),
        drunk: (p.fails ?? 0) === 1 && !p.out,
        lastRoll: p.lastRoll ?? null,
        cups: (p.cups ?? []).map(c => ({ cls: c }))
      }));
      const half = Math.ceil(seats.length / 2);
      ctx.topRow = seats.slice(0, half);
      ctx.bottomRow = seats.slice(half);
      ctx.portion = (st.round ?? 0) + 1;
      ctx.nextDc = 10 + 2 * (st.round ?? 0);
      ctx.inGame = players.filter(p => !p.out).length;
      ctx.canSuddenCheck = game.user.isGM && started && !st.done;
    } else if (key === "hoard") {
      const seats = players.map(p => ({
        ...seat(p),
        loot: p.coins ?? 0,
        poisoned: !!p.poisoned,
        lastNote: p.lastNote ?? "",
        lastBad: !!p.lastBad
      }));
      const half = Math.ceil(seats.length / 2);
      ctx.topRow = seats.slice(0, half);
      ctx.bottomRow = seats.slice(half);
      ctx.pile = st.pile ?? HOARD_STAKE * players.length;
      ctx.pileOf = HOARD_STAKE * players.length;
      ctx.heap = coinStacks(ctx.pile, 7);
      ctx.hasSnake = st.snake !== undefined && st.snake !== null;
      ctx.snake = st.snake ?? null;
      ctx.hoardRound = st.round ?? 0;
    } else if (key === "fillet") {
      const speed = filletSpeed;
      const last = Math.max(3, speed + 1);
      ctx.steps = Array.from({ length: last + 1 }, (_, i) => ({
        dc: 12 + 3 * i, label: i ? `×${i}` : "начало",
        cls: i < speed ? "done" : i === speed ? "now" : "next"
      })).slice(-4);
      ctx.speedNote = speed >= 2
        ? (filletHitsAt >= 1 ? "предел ставок ×2 · можно закончить" : "предел ставок ×2 · сделайте удар, чтобы закончить")
        : `до двойного предела — ускорений: ${2 - speed}`;
      ctx.solo = players[0] ? { ...seat(players[0]), last: st.last ?? null, hits: st.hits ?? 0 } : null;
      ctx.spectators = this.spectators.map(s => {
        const X = resolveActor(s.uuid);
        const limit = this.#spectatorLimit(s);
        const crowns = X?.system?.money ? (X.system.money.crowns ?? 0) : null;
        return {
          ...s, limit, minBet: s.minBet ?? 0, crowns,
          limitRoll: s.limitRoll ?? null,
          locked: !!st.done,
          canRemove: !locked
        };
      });
      ctx.spectatorSum = this.spectators.reduce((n, s) => n + (s.bet || 0), 0);
      ctx.spectatorChoices = !st.done ? this.#actorChoices(allUsedKeys) : [];
      ctx.canSpeed = filletCanSpeed;
      ctx.speedTip = !started ? "Сначала нанесите первый удар ножом"
        : filletHitsAt < 1 ? `Нужен хотя бы один удачный удар на текущем темпе (СЛ ${12 + 3 * speed})`
          : `Повысить темп до СЛ ${12 + 3 * (speed + 1)}`;
      ctx.canStop = filletCanStop;
      ctx.stopTip = speed < 2 ? "Закончить можно после двух ускорений и удачного удара на темпе ×2"
        : filletHitsAt < 1 ? `Нанесите хотя бы один удар на темпе ×${speed} (СЛ ${12 + 3 * speed}), затем можно закончить`
          : "Закончить без промаха и забрать ставки зрителей";
    } else if (key === "gwent") {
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
      ctx.top = gwentSeat(players[1]);
      ctx.bottom = gwentSeat(players[0]);
      const round = st.round ?? 0;
      ctx.rounds = ["I", "II", "III"].map((label, i) => ({
        label,
        cls: i < round ? "done" : i === round && !st.done ? "now" : "",
        note: i < round ? (st.rounds?.[i] ?? "") : i === round && !st.done ? "сейчас" : i === 2 ? "если ничья" : ""
      }));
    } else if (key === "brawl") {
      ctx.fighters = players.map(seat);
      ctx.canBrawl = players.length >= 2;
    } else if (key === "inn") {
      ctx.innTypes = Object.entries(INN_TYPES).map(([k, v]) => ({ key: k, label: v.label, selected: k === this.innOpts.typeKey }));
      ctx.innSizes = Object.entries(INN_SIZES).map(([k, v]) => ({ key: k, label: v.label, selected: k === this.innOpts.sizeKey }));
      ctx.innBigCity = !!this.innOpts.bigCity;
      ctx.inn = this.innData;
    }
    return ctx;
  }

  #turnLabel() {
    return {
      armwrestle: "Раунд", drinking: "Налить порцию", hoard: "Раунд со змеёй", fillet: "Удар ножом",
      gwent: `Раунд ${Math.min(3, (this.state.round ?? 0) + 1)}`, poker: "Бросить кости"
    }[this.game] ?? "";
  }

  _onRender(context, options) {
    super._onRender(context, options);
    if (this.viewer) return wireViewer(this);
    context.showAll = this.showAll;
    shareView("tavern", this, {
      context, showAll: this.showAll,
      actors: [...this.players, ...this.spectators].map(p => resolveActor(p.uuid)).filter(Boolean)
    });

    for (const el of this.element.querySelectorAll("input[data-mod]")) {
      el.addEventListener("change", () => {
        const p = this.players.find(x => x.uuid === el.dataset.mod);
        if (!p) return;
        p.mod = Math.trunc(Number(el.value) || 0);
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("input[data-spectator-bet]")) {
      el.addEventListener("change", () => {
        const s = this.spectators.find(x => x.uuid === el.dataset.spectatorBet);
        if (!s || this.state.done) return;
        const limit = this.#spectatorLimit(s);
        const minBet = this.state.started ? (s.minBet ?? 0) : 0;
        const X = resolveActor(s.uuid);
        const walletMax = X?.system?.money ? Math.max(0, Number(X.system.money.crowns ?? 0)) : Infinity;
        const raw = Math.trunc(Number(el.value) || 0);
        const cap = Math.min(limit, walletMax);
        const clamped = Math.max(minBet, Math.min(cap, raw));
        if (raw < minBet) ui.notifications.info(`${s.name}: ставка уже сделана (${minBet} кр.) — снизить нельзя.`);
        else if (raw > limit) ui.notifications.info(`${s.name}: предел ставки — ${limit} кр. (Азартные игры${(this.state.speed ?? 0) >= 2 ? " ×2" : ""}).`);
        else if (raw > walletMax) ui.notifications.info(`У ${s.name} в кошельке только ${walletMax} кр.`);
        s.bet = clamped;
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("input[data-bet]")) {
      el.addEventListener("change", () => {
        if (this.state.started) return;
        const p = this.players.find(x => x.uuid === el.dataset.bet);
        if (!p) return;
        p.bet = Math.max(0, Math.trunc(Number(el.value) || 0));
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("select[data-gwent-skill]")) {
      el.addEventListener("change", () => {
        const p = this.players.find(x => x.uuid === el.dataset.gwentSkill);
        if (!p) return;
        p.skill = el.value;
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("select[data-add-actor]")) {
      el.addEventListener("change", () => {
        const uuid = el.value;
        el.value = "";
        if (!uuid) return;
        if (this.locked) return ui.notifications.warn("Игра уже идёт — новых участников можно посадить после «Заново».");
        const actor = resolveActor(uuid);
        if (!isPlayableActor(actor)) return;
        this.#add([{ uuid: actor.uuid, name: actor.name, img: actor.img }]);
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("select[data-add-spectator]")) {
      el.addEventListener("change", async () => {
        const uuid = el.value;
        el.value = "";
        if (!uuid) return;
        const actor = resolveActor(uuid);
        if (!isPlayableActor(actor)) return;
        await this.#once(() => this.#addSpectatorEntries([{ uuid: actor.uuid, name: actor.name, img: actor.img }]));
      });
    }
    for (const el of this.element.querySelectorAll("[data-inn-opt]")) {
      el.addEventListener("change", () => {
        const k = el.dataset.innOpt;
        this.innOpts[k] = el.type === "checkbox" ? el.checked : el.value;
      });
    }
    for (const el of this.element.querySelectorAll("[data-inn-field]")) {
      el.addEventListener("input", () => {
        if (this.innData) this.innData[el.dataset.innField] = el.value;
      });
    }
  }

  _onClose(options) {
    super._onClose?.(options);
    if (this.viewer) viewerClosed(this, options);
    else closeView("tavern", this);
  }

  static #onShowAll() { this.showAll = !this.showAll; this.render(); }

  /* ------------------------------ Участники ------------------------------ */

  #add(entries) {
    const max = this.cfg.max || 0;
    const keys = new Set(this.players.map(p => p.key || actorKey(p.uuid)));
    let added = 0;
    for (const e of entries) {
      if (max && this.players.length >= max) break;
      const X = resolveActor(e.uuid);
      if (!isPlayableActor(X)) continue;
      const k = actorKey(e.uuid);
      if (keys.has(k)) continue;
      keys.add(k);
      this.players.push(this.#fresh({ ...e, key: k }));
      // Если этот же персонаж сидел зрителем в «Филе» — убрать из зрителей
      this.spectators = this.spectators.filter(s => (s.key || actorKey(s.uuid)) !== k);
      added++;
    }
    return added;
  }

  async #addSpectatorEntries(entries) {
    if (this.state.done) return ui.notifications.warn("Партия завершена — нажмите «Заново».");
    const playerKeys = new Set(this.players.map(p => p.key || actorKey(p.uuid)));
    const specKeys = new Set(this.spectators.map(s => s.key || actorKey(s.uuid)));
    let added = 0;
    for (const e of entries) {
      const X = resolveActor(e.uuid);
      if (!isPlayableActor(X)) continue;
      const k = actorKey(e.uuid);
      if (playerKeys.has(k) || specKeys.has(k)) continue;
      specKeys.add(k);
      // По правилам «Филе»: зритель делает проверку Азартных игр — её результат становится пределом ставки
      const r = await skillCheck(X, "gambling", 0, "Филе: предел ставки зрителя");
      const baseLimit = Math.max(1, r.total);
      this.spectators.push({
        uuid: e.uuid, key: k, name: e.name, img: e.img,
        bet: 0, minBet: 0, baseLimit, limitRoll: r.total
      });
      this.log.push(`Зритель ${esc(e.name)}: Азартные игры <b>${r.total}</b> → предел ставки ${baseLimit} кр.`);
      added++;
    }
    if (!added) ui.notifications.info("Новых зрителей не добавлено (игрок за столом не может ставить против себя).");
    this.render();
  }

  static async #onPickGame(event, target) {
    await this.#once(async () => {
      if (target.dataset.game === this.game) return;
      await this.#resetGame();
      this.game = target.dataset.game;
      this.players = this.players.slice(0, this.cfg.max || this.players.length);
      this.render();
    });
  }

  static #onAddSelected() {
    if (this.locked) return ui.notifications.warn("Игра уже идёт — новых участников можно посадить после «Заново».");
    const tokens = (canvas?.tokens?.controlled ?? []).filter(t => isPlayableActor(t.actor));
    if (!tokens.length) return ui.notifications.info("Выделите токены персонажей или НИП на сцене.");
    const n = this.#add(tokens.map(t => ({ uuid: t.document.uuid, name: t.document.name, img: t.document.texture?.src ?? t.actor.img })));
    if (!n) ui.notifications.info("Выделенные участники уже за столом или нет свободных мест.");
    this.render();
  }

  static #onAddPlayers() {
    if (this.locked) return ui.notifications.warn("Игра уже идёт — новых участников можно посадить после «Заново».");
    const pcs = game.actors.filter(a => a.type === "character" && a.hasPlayerOwner);
    if (!pcs.length) return ui.notifications.info("В мире нет персонажей игроков.");
    const n = this.#add(pcs.map(a => ({ uuid: a.uuid, name: a.name, img: a.img })));
    if (!n) ui.notifications.info("Персонажи игроков уже за столом или нет свободных мест.");
    this.render();
  }

  /** Зрители «Филе» — выделенные токены (кроме самого игрока). */
  static async #onAddSpectators() {
    const tokens = (canvas?.tokens?.controlled ?? []).filter(t => isPlayableActor(t.actor));
    if (!tokens.length) return ui.notifications.info("Выделите токены зрителей на сцене или выберите их из списка.");
    await this.#once(() => this.#addSpectatorEntries(tokens.map(t => ({
      uuid: t.document.uuid, name: t.document.name, img: t.document.texture?.src ?? t.actor.img
    }))));
  }

  static #onRemoveSpectator(event, target) {
    if (this.locked) return ui.notifications.warn("Игра идёт — зритель уже поставил.");
    this.spectators = this.spectators.filter(s => s.uuid !== target.dataset.uuid);
    this.render();
  }

  static #onRemovePlayer(event, target) {
    if (this.locked) return ui.notifications.warn("Игра идёт — участника не убрать, пока не нажмёте «Заново».");
    this.players = this.players.filter(p => p.uuid !== target.dataset.uuid);
    this.render();
  }

  static async #onReset() {
    await this.#once(async () => {
      await this.#resetGame();
      this.render();
    });
  }

  /* -------------------------------- Банк и ресурсы -------------------------------- */

  /** Изменить кроны участника (не опуская ниже 0); при игре от игрока — через сокет ведущего. */
  async #pay(p, delta) {
    if (!delta) return { ok: true, applied: 0, debt: 0 };
    const X = resolveActor(p.uuid);
    if (!X?.system?.money) return { ok: false, applied: 0, debt: 0 };
    const cur = Number(X.system.money.crowns ?? 0);
    let applied = delta;
    let debt = 0;
    if (delta < 0 && cur + delta < 0) {
      applied = -cur;
      debt = -(cur + delta);
    }
    if (X.isOwner) {
      await X.update({ "system.money.crowns": Math.max(0, cur + applied) });
      return { ok: true, applied, debt };
    }
    if (game.users.activeGM) {
      await asGM("tavernUpdate", { op: "crowns", uuid: p.uuid, delta: applied });
      return { ok: true, applied, debt };
    }
    return { ok: false, applied: 0, debt: 0 };
  }

  /** Снять Выносливость (при игре от игрока — через сокет ведущего). */
  async #drainSta(actor, uuid, amount) {
    const cur = Number(actor.system.sta?.value ?? 0);
    const sta = Math.max(0, cur - amount);
    if (actor.isOwner) {
      await actor.update({ "system.sta.value": sta });
      return { ok: true, sta };
    }
    if (game.users.activeGM) {
      await asGM("tavernUpdate", { op: "sta", uuid, delta: -amount });
      return { ok: true, sta };
    }
    return { ok: false, sta };
  }

  /** Повесить статус таверны (опьянение, тошнота, отравление) с поддержкой сокета ведущего. */
  async #status(actor, uuid, status) {
    if (!actor || !TAVERN_STATUSES.has(status) || actor.statuses?.has(status)) return;
    if (actor.isOwner) await actor.toggleStatusEffect(status, { active: true });
    else if (game.users.activeGM) await asGM("tavernUpdate", { op: "status", uuid, status });
  }

  /** Первый ход: ставки уходят в банк. null — кому-то не хватает крон. */
  async #collect() {
    const st = this.state;
    if (!this.bank) return [];
    for (const p of this.players) {
      const X = resolveActor(p.uuid);
      const stake = this.#stake(p);
      if (stake && X?.system?.money && (X.isOwner || game.users.activeGM) && (X.system.money.crowns ?? 0) < stake) {
        ui.notifications.warn(`У ${p.name} нет ${stake} крон на ставку (в кошельке ${X.system.money.crowns ?? 0}).`);
        return null;
      }
    }
    const lines = [];
    const manual = [];
    st.pot = 0;
    for (const p of this.players) {
      p.paid = this.#stake(p);
      if (!p.paid) continue;
      st.pot += p.paid;
      const res = await this.#pay(p, -p.paid);
      if (!res.ok) manual.push(p.name);
    }
    if (st.pot) lines.push(`Ставки в банке: <b>${st.pot} крон</b> (${this.players.filter(p => p.paid).map(p => `${esc(p.name)} ${p.paid}`).join(", ")}).`);
    if (manual.length) lines.push(`Без кошелька на листе — списать вручную: ${manual.map(esc).join(", ")}.`);
    return lines;
  }

  /** Раздать банк: победителю всё, при ничьей — вернуть ставки. Драконий клад — каждому его монеты. */
  async #settle(winner) {
    const st = this.state;
    if (!st.pot || st.settled) return [];
    st.settled = true;
    const manual = [];
    if (this.game === "hoard") {
      const lines = [];
      for (const p of this.players) {
        if (!p.coins) continue;
        const res = await this.#pay(p, p.coins);
        if (!res.ok) manual.push(`${p.name} ${p.coins}`);
        lines.push(`${esc(p.name)} уносит ${p.coins} крон.`);
      }
      if ((st.pile ?? 0) > 0) lines.push(`В куче осталось неразобранными ${st.pile} крон.`);
      if (manual.length) lines.push(`Вручную: ${manual.map(esc).join(", ")}.`);
      return lines;
    }
    if (!winner) return this.#refund("Ничья — ставки вернулись.", true);
    const res = await this.#pay(winner, st.pot);
    if (!res.ok) manual.push(winner.name);
    return [`Банк — <b>${st.pot} крон</b> — забирает ${esc(winner.name)}.${manual.length ? " Выдать вручную." : ""}`];
  }

  async #refund(note, quiet = false) {
    this.state.settled = true;
    const manual = [];
    for (const p of this.players) {
      if (!p.paid) continue;
      const res = await this.#pay(p, p.paid);
      if (!res.ok) manual.push(p.name);
    }
    const lines = [note + (manual.length ? ` Вернуть вручную: ${manual.map(esc).join(", ")}.` : "")];
    if (!quiet) await this.#post(lines);
    return lines;
  }

  /* -------------------------------- Ходы -------------------------------- */

  async #post(lines, rolls = []) {
    // Игра закончилась этим ходом — раздать банк
    if (this.state.done && this.state.pot && !this.state.settled) {
      lines.push(...(await this.#settle(this.players.find(p => p.uuid === this.state.winner) ?? null)));
    }
    this.log.push(...lines);
    const actor = resolveActor(this.players[0]?.uuid);
    await postCard(actor, `Таверна: ${this.cfg.label}`, lines.map(l => `<p>${l}</p>`).join(""),
      { icon: this.cfg.icon, rolls: rolls.length ? rolls : undefined });
    this.render();
  }

  static async #onTurn() {
    await this.#once(() => this.#turn());
  }

  async #turn() {
    if (this.state.done) return;
    const need = this.cfg;
    if (this.players.length < need.min || (need.max && this.players.length > need.max)) {
      return ui.notifications.warn(`Нужно участников: ${need.min === need.max ? need.min : `${need.min}–${need.max}`}.`);
    }
    // Проверяем, что все участники живы в мире, ДО списания ставок и старта
    const missing = this.players.filter(p => !isPlayableActor(resolveActor(p.uuid)));
    if (missing.length) {
      return ui.notifications.warn(`Не найден актёр: ${missing.map(p => p.name).join(", ")} — уберите и добавьте заново.`);
    }
    const run = {
      armwrestle: this.#armwrestle, drinking: this.#drinking, hoard: this.#hoard, fillet: this.#fillet,
      gwent: this.#gwent, poker: this.#pokerRoll
    }[this.game];
    if (!run) return;
    let opening = [];
    if (!this.state.started) {
      opening = await this.#collect();
      if (!opening) return;
      this.state.started = true;
      // В «Филе» фиксируем нижнюю границу сделанных ставок зрителей (поднять можно, снять в процессе — нельзя)
      if (this.game === "fillet") {
        for (const s of this.spectators) s.minBet = s.bet ?? 0;
      }
    }
    this.opening = opening;
    await run.call(this);
  }

  /** Строки ставок первого хода — в начало карточки хода. */
  #lead(lines) {
    if (this.opening?.length) lines.unshift(...this.opening);
    this.opening = null;
    return lines;
  }

  async #armwrestle() {
    const [a, b] = this.players;
    const [A, B] = [resolveActor(a.uuid), resolveActor(b.uuid)];
    const ra = await skillCheck(A, "physique", a.mod, "Борьба на руках");
    const rb = await skillCheck(B, "physique", b.mod, "Борьба на руках");
    this.state.round = (this.state.round ?? 0) + 1;
    this.state.last = [ra.total, rb.total];
    const lines = [`Сила: ${esc(a.name)} <b>${ra.total}</b> · ${esc(b.name)} <b>${rb.total}</b>.`];
    const win = ra.total > rb.total ? a : rb.total > ra.total ? b : null;
    for (const p of [a, b]) p.streak = p === win ? (p.streak ?? 0) + 1 : 0;
    lines.push(win ? `Раунд за ${esc(win.name)} (подряд ${win.streak}).` : "Ничья — серия сбрасывается.");
    // −5 Вын обоим; проверяем истощение (порог ранения)
    const staNotes = [];
    for (const [p, X] of [[a, A], [b, B]]) {
      const res = await this.#drainSta(X, p.uuid, 5);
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
      this.state.done = true;
      this.state.winner = champ.uuid;
      lines.push(`<b>Победа: ${esc(champ.name)}.</b>`);
    } else if (!left.length) {
      this.state.done = true;
      lines.push("<b>Выдохлись оба — ничья.</b>");
    }
    await this.#post(this.#lead(lines), [...ra.rolls, ...rb.rolls]);
  }

  async #drinking() {
    const st = this.state;
    st.round = (st.round ?? 0) + 1;
    const dc = 10 + 2 * (st.round - 1);
    const lines = [`Порция ${st.round}: Стойкость СЛ ${dc}.`];
    const rolls = [];
    for (const p of this.active) {
      const X = resolveActor(p.uuid);
      if (!X) continue;
      const r = await skillCheck(X, "endurance", p.mod, "Соревнование по выпивке", dc);
      rolls.push(...r.rolls);
      p.lastRoll = { total: r.total, dc, ok: r.success };
      p.cups = [...(p.cups ?? []), r.success ? "ok" : "bad"];
      if (r.success) { lines.push(`${esc(p.name)}: <b>${r.total}</b> — держится.`); continue; }
      p.fails = (p.fails ?? 0) + 1;
      if (p.fails === 1) {
        await this.#status(X, p.uuid, "intoxicated");
        lines.push(`${esc(p.name)}: <b>${r.total}</b> — опьянение.`);
      } else {
        p.out = true;
        await this.#status(X, p.uuid, "nauseated");
        lines.push(`${esc(p.name)}: <b>${r.total}</b> — тошнота, выбывает.`);
      }
    }
    const left = this.active;
    if (left.length <= 1) {
      st.done = true;
      st.winner = left[0]?.uuid ?? null;
      lines.push(left.length ? `<b>Победа: ${esc(left[0].name)}.</b>` : "<b>Выбыли все — ничья.</b>");
    }
    await this.#post(this.#lead(lines), rolls);
  }

  /** Внезапная проверка Стойкости СЛ 10 ведущего (по правилам: провал — сразу тошнота и выбывание). */
  static async #onDrinkingCheck() {
    if (!game.user.isGM || !this.state.started || this.state.done) return;
    await this.#once(async () => {
      const st = this.state;
      const lines = ["Внезапная проверка ведущего: Стойкость СЛ 10 (провал — тошнота и выбывание)."];
      const rolls = [];
      for (const p of this.active) {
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
          await this.#status(X, p.uuid, "nauseated");
          lines.push(`${esc(p.name)}: <b>${r.total}</b> — тошнота, выбывает.`);
        }
      }
      const left = this.active;
      if (left.length <= 1) {
        st.done = true;
        st.winner = left[0]?.uuid ?? null;
        lines.push(left.length ? `<b>Победа: ${esc(left[0].name)}.</b>` : "<b>Выбыли все — ничья.</b>");
      }
      await this.#post(lines, rolls);
    });
  }

  async #hoard() {
    const st = this.state;
    if (st.pile === undefined) {
      st.pile = HOARD_STAKE * this.players.length;
      for (const p of this.players) p.coins = 0;
    }
    // Проверка условия остановки по книге: «пока монеты не кончатся или кто-то не умрёт»
    const fallen = this.players.find(p => {
      const X = resolveActor(p.uuid);
      return X?.statuses?.has("dead") || (X?.system?.hp?.value ?? 1) < 0;
    });
    if (fallen) {
      st.done = true;
      await this.#post(this.#lead([`<b>Игра остановлена: ${esc(fallen.name)} при смерти или мёртв.</b>`]));
      return;
    }

    st.round = (st.round ?? 0) + 1;
    const snake = await plainRoll(12);
    st.snake = snake.total;
    const lines = [`Раунд ${st.round} · змея следит: Внимание <b>${snake.total}</b>.`];
    const rolls = [...snake.rolls];

    // Все активные тянутся к куче одновременно: разбирают монеты в порядке убывания Ловкости рук (ничья — сдвигом раунда)
    const attempts = [];
    for (let idx = 0; idx < this.active.length; idx++) {
      const p = this.active[idx];
      const X = resolveActor(p.uuid);
      if (!X) continue;
      const r = await skillCheck(X, "sleight", p.mod, "Драконий клад");
      rolls.push(...r.rolls);
      attempts.push({ p, X, r, order: (idx - st.round + this.active.length * 10) % this.active.length });
    }

    const winners = attempts.filter(a => a.r.total > snake.total).sort((a, b) => b.r.total - a.r.total || a.order - b.order);
    const caught = attempts.filter(a => a.r.total <= snake.total);

    for (const { p, r } of winners) {
      p.lastBad = false;
      if (st.pile > 0) {
        const take = Math.min(5, st.pile);
        st.pile -= take;
        p.coins += take;
        p.lastNote = `+${take} кр. (${r.total})`;
        lines.push(`${esc(p.name)}: Ловк. рук <b>${r.total}</b> — стащил ${take} кр.`);
      } else {
        p.lastNote = `куча пуста (${r.total})`;
        lines.push(`${esc(p.name)}: Ловк. рук <b>${r.total}</b> — перебил змею, но монет уже нет.`);
      }
    }

    for (const { p, X, r } of caught) {
      const bite = await plainRoll(10);
      const dodge = await skillCheck(X, "dodge", 0, "Укус змеи");
      rolls.push(...bite.rolls, ...dodge.rolls);
      if (bite.total > dodge.total) {
        if (isPoisonImmune(X)) {
          p.lastBad = false;
          p.lastNote = "укус · иммунитет";
          lines.push(`${esc(p.name)}: ${r.total} — укус (${bite.total} против ${dodge.total}), но иммунитет к яду.`);
        } else {
          p.poisoned = true;
          p.lastBad = true;
          p.lastNote = "укус!";
          await this.#status(X, p.uuid, "poisoned");
          lines.push(`${esc(p.name)}: ${r.total} — змея кусает (${bite.total} против ${dodge.total}): яд.`);
        }
      } else {
        p.lastBad = false;
        p.lastNote = `уклонился (${dodge.total})`;
        lines.push(`${esc(p.name)}: ${r.total} — змея бросается, но мимо (${bite.total} против ${dodge.total}).`);
      }
    }

    if (st.pile <= 0) {
      st.done = true;
      const best = Math.max(...this.players.map(p => p.coins ?? 0));
      lines.push(`<b>Куча пуста. Больше всех: ${this.players.filter(p => p.coins === best).map(p => esc(p.name)).join(", ")} (${best} кр.).</b>`);
    }
    await this.#post(this.#lead(lines), rolls);
  }

  async #fillet() {
    const st = this.state;
    const [p] = this.players;
    const X = resolveActor(p.uuid);
    const dc = 12 + 3 * (st.speed ?? 0);
    const r = await skillCheck(X, "smallBlades", p.mod, "Филе из пяти пальцев", dc);
    st.last = { total: r.total, dc, ok: r.success };
    if (r.success) {
      st.hits = (st.hits ?? 0) + 1;
      st.hitsAtSpeed = (st.hitsAtSpeed ?? 0) + 1;
    }
    const lines = [r.success ? `${esc(p.name)}: <b>${r.total}</b> против СЛ ${dc} — нож мелькает между пальцами.`
      : `${esc(p.name)}: <b>${r.total}</b> против СЛ ${dc} — нож задел руку, ставки проиграны.`];
    if (!r.success) {
      st.done = true;
      st.won = false;
      lines.push(...await this.#settleFillet(false));
    }
    await this.#post(this.#lead(lines), r.rolls);
  }

  /** Закончить «Филе» после двух ускорений и хотя бы одного удара на темпе ×2+ — ставки зрителей у игрока. */
  static async #onFilletStop() {
    if (this.#busy || this.state.done || !this.state.started || (this.state.speed ?? 0) < 2 || (this.state.hitsAtSpeed ?? 0) < 1) return;
    await this.#once(async () => {
      this.state.done = true;
      this.state.won = true;
      const [p] = this.players;
      this.state.winner = p?.uuid ?? null;
      await this.#post([`${esc(p?.name ?? "Игрок")} закончил: ${this.state.hits ?? 0} ударов без промаха.`, ...await this.#settleFillet(true)]);
    });
  }

  /** Ускориться на +3 СЛ (только после удачного удара на текущем темпе). */
  static async #onFilletSpeed() {
    if (this.#busy || this.state.done || !this.state.started || (this.state.hitsAtSpeed ?? 0) < 1) return;
    await this.#once(async () => {
      this.state.speed = (this.state.speed ?? 0) + 1;
      this.state.hitsAtSpeed = 0;
      const dc = 12 + 3 * this.state.speed;
      await this.#post([`Ускорение ×${this.state.speed}: СЛ <b>${dc}</b>${this.state.speed === 2 ? " — предел ставок зрителей удваивается; после удара на новом темпе можно закончить" : ""}.`]);
    });
  }

  async #gwent() {
    const st = this.state;
    st.round = (st.round ?? 0) + 1;
    const lines = [`Раунд ${st.round}.`];
    const rolls = [];
    const totals = [];

    const rollTable = async () => {
      let t = await new Roll("1d10").evaluate();
      rolls.push(t);
      let entry = GWENT_TABLE[t.total];
      let note = entry.label;
      let finalRoll = t.total;
      if (entry.reroll) {
        if (st.round === 1) {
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
      if (entry.next && st.round >= 3) {
        return { label: `${note} (3-й раунд — ничего)`, mod: 0, next: 0, roll: finalRoll };
      }
      return { label: note, mod: entry.mod ?? 0, next: entry.next ?? 0, roll: finalRoll };
    };

    for (const p of this.players) {
      const X = resolveActor(p.uuid);
      p.wins ??= 0;
      const drawn = await rollTable();
      const carryUsed = p.carry ?? 0;
      const cardMod = drawn.mod;
      const tableMod = cardMod + carryUsed;
      p.carry = drawn.next && st.round < 3 ? drawn.next : 0;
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
    st.rounds = [...(st.rounds ?? []), win?.name ?? "ничья"];
    lines.push(win ? `Раунд за ${esc(win.name)}.` : "Ничья в раунде.");
    const champ = [a, b].find(p => p.wins >= 2) ?? (st.round >= 3 ? (a.wins > b.wins ? a : b.wins > a.wins ? b : null) : null);
    if (champ || st.round >= 3) {
      st.done = true;
      st.winner = champ?.uuid ?? null;
      lines.push(champ ? `<b>Партия за ${esc(champ.name)}.</b>` : "<b>Партия вничью.</b>");
    }
    await this.#post(this.#lead(lines), rolls);
  }

  /* -------------------------------- Покер на костях -------------------------------- */

  async #pokerRoll() {
    const rolls = [];
    const lines = [];
    for (const p of this.players) {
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
    this.state.rolled = true;
    this.state.shown = false;
    await this.#post(this.#lead(lines), rolls);
  }

  static #onPokerDie(event, target) {
    const p = this.players.find(x => x.uuid === target.dataset.uuid);
    if (!p?.dice || p.acted || this.state.shown) return;
    const i = Number(target.dataset.i);
    if (!Number.isInteger(i) || i < 0 || i >= p.dice.length) return;
    p.sel = p.sel.includes(i) ? p.sel.filter(x => x !== i) : [...p.sel, i];
    if (p.sel.length !== 1) p.cheatOpen = false;
    this.render();
  }

  static async #onPokerReroll(event, target) {
    await this.#once(() => this.#pokerReroll(target.dataset.uuid));
  }

  async #pokerReroll(uuid) {
    const p = this.players.find(x => x.uuid === uuid);
    if (!p?.dice || p.acted || !p.sel.length || this.state.shown) return;
    const r = await new Roll(`${p.sel.length}d6`).evaluate();
    const fresh = r.dice[0].results.map(x => x.result);
    p.sel.forEach((i, k) => { p.dice[i] = fresh[k]; });
    p.fresh = [...p.sel];
    p.sel = [];
    p.cheatOpen = false;
    p.rerolled = true;
    p.acted = true;
    await this.#post([`${esc(p.name)} перебрасывает (${fresh.length}): ${p.dice.join(" ")} — ${pokerEval(p.dice).detail}.`], [r]);
  }

  static async #onPokerStand(event, target) {
    await this.#once(() => this.#pokerStand(target.dataset.uuid));
  }

  async #pokerStand(uuid) {
    const p = this.players.find(x => x.uuid === uuid);
    if (!p?.dice || p.acted || this.state.shown) return;
    p.sel = [];
    p.cheatOpen = false;
    p.stood = true;
    p.acted = true;
    await this.#post([`${esc(p.name)} оставляет кости — ${pokerEval(p.dice).detail}.`]);
  }

  /** Шулерские кости (правила: поменять одну выбранную кость на нужное значение 1–6; заметить — СЛ 16). */
  static #onPokerCheat(event, target) {
    const p = this.players.find(x => x.uuid === target.dataset.uuid);
    if (!p?.dice || p.acted || p.cheated || this.state.shown || p.sel?.length !== 1) return;
    p.cheatOpen = !p.cheatOpen;
    this.render();
  }

  static async #onPokerCheatFace(event, target) {
    await this.#once(async () => {
      const p = this.players.find(x => x.uuid === target.dataset.uuid);
      const face = Number(target.dataset.die);
      if (!p?.dice || p.acted || p.cheated || this.state.shown || p.sel?.length !== 1) return;
      if (!Number.isInteger(face) || face < 1 || face > 6) return;
      const idx = p.sel[0];
      p.dice[idx] = face;
      p.fresh = [idx];
      p.sel = [];
      p.cheated = true;
      p.cheatOpen = false;
      await this.#post([`${esc(p.name)} подкручивает кость → ${p.dice.join(" ")} — ${pokerEval(p.dice).detail} (шулерство: заметить — Внимание СЛ 16).`]);
    });
  }

  static async #onPokerShow() {
    await this.#once(() => this.#pokerShow());
  }

  async #pokerShow() {
    if (!this.state.rolled || this.state.shown) return;
    const [a, b] = this.players;
    if (!a?.dice || !b?.dice) return;
    const [ea, eb] = [pokerEval(a.dice), pokerEval(b.dice)];
    const cmp = comparePoker(ea, eb);
    const win = cmp > 0 ? a : cmp < 0 ? b : null;
    this.state.shown = true;
    this.state.done = true;
    this.state.winner = win?.uuid ?? null;
    await this.#post([
      `${esc(a.name)}: ${a.dice.join(" ")} — <b>${ea.detail}</b>.`,
      `${esc(b.name)}: ${b.dice.join(" ")} — <b>${eb.detail}</b>.`,
      win ? `<b>Победа: ${esc(win.name)}.</b>` : "<b>Ничья.</b>"
    ]);
  }

  /* -------------------------------- Кулачный бой, справка, корчма -------------------------------- */

  /** Кулачный бой — обычный бой системы: участники со стола в трекер, инициатива сама (PLAN 4.122). */
  static async #onBrawlStart() {
    if (!game.user.isGM) return ui.notifications.info("Бой начинает ведущий.");
    const scene = canvas?.scene;
    if (!scene) return ui.notifications.warn("Нет активной сцены.");
    const tokens = [];
    const seen = new Set();
    for (const p of this.players) {
      const doc = fromUuidSync(p.uuid);
      const token = doc?.documentName === "Token" ? doc
        : scene.tokens.find(t => t.actorId === (doc?.id ?? "") || t.actor?.uuid === p.uuid);
      if (token?.parent === scene && !seen.has(token.id)) {
        seen.add(token.id);
        tokens.push(token);
      }
    }
    if (tokens.length < 2) return ui.notifications.warn("На сцене нужны токены хотя бы двух участников.");
    const combat = game.combat?.scene?.id === scene.id ? game.combat : await Combat.create({ scene: scene.id, active: true });
    const have = new Set(combat.combatants.map(c => c.tokenId));
    const fresh = tokens.filter(t => !have.has(t.id)).map(t => ({ tokenId: t.id, sceneId: scene.id, actorId: t.actorId }));
    if (fresh.length) await combat.createEmbeddedDocuments("Combatant", fresh);
    await combat.rollAll();
    if (!combat.started) await combat.startCombat();
    this.log.push(`Кулачный бой начат: ${tokens.map(t => esc(t.name)).join(", ")}.`);
    this.render();
  }

  /** Памятка «Игры в таверне» — правила и жульничество (работает и у зрителей общего стола). */
  static async #onOpenRules() {
    return openTavernRulesJournal();
  }

  static async #onInnRoll() {
    await this.#once(async () => {
      this.innData = await generateEstablishment(this.innOpts);
      this.log.push(`Заведение: <b>${esc(this.innData.name)}</b> (${esc(this.innData.typeLabel)}).`);
      this.render();
    });
  }

  static async #onInnPost() {
    if (!this.innData) return;
    await this.#once(() => postEstablishmentToChat(this.innData));
  }

  static async #onInnSave() {
    if (!this.innData) return;
    await this.#once(() => saveEstablishmentJournal(this.innData));
  }
}

/** Кнопка «Игры в таверне» в разделе журналов и сокет-обработчик ведущего для игр от лица игрока. */
export function registerTavernUi() {
  registerGMHandler("tavernUpdate", async (data, userId) => {
    const user = game.users.get(userId);
    if (!user?.active || !data || typeof data !== "object") return;
    const actor = resolveActor(data.uuid);
    if (!isPlayableActor(actor)) return;
    if (data.op === "crowns") {
      const delta = Math.trunc(Number(data.delta) || 0);
      if (!delta || Math.abs(delta) > 10000 || !actor.system.money) return;
      const next = Math.max(0, Number(actor.system.money.crowns ?? 0) + delta);
      await actor.update({ "system.money.crowns": next });
    } else if (data.op === "sta") {
      const delta = Math.trunc(Number(data.delta) || 0);
      if (delta >= 0 || delta < -10 || !actor.system.sta) return;
      const next = Math.max(0, Number(actor.system.sta.value ?? 0) + delta);
      await actor.update({ "system.sta.value": next });
    } else if (data.op === "status") {
      if (!TAVERN_STATUSES.has(data.status) || actor.statuses?.has(data.status)) return;
      await actor.toggleStatusEffect(data.status, { active: true });
    }
  });

  Hooks.on("renderJournalDirectory", (app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector(".directory-header .header-actions") ?? root?.querySelector(".directory-header");
    if (!header || header.querySelector(".vd-tavern")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-tavern";
    btn.innerHTML = '<i class="fa-solid fa-beer-mug-empty"></i> Игры в таверне';
    btn.addEventListener("click", () => TavernApp.open());
    header.append(btn);
  });
}
