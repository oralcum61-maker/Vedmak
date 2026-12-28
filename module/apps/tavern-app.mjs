// Игры в таверне 2.0 (PLAN 4.100, 4.199, 4.368):
// - Покер на костях 2.0 (подсветка комбинаций, матч до 2 побед, повышение/уравнивание/пас, скрытое шулерство → драка)
// - Гвинт 2.0 («Быстрый Гвинт» по навыкам + «Карточный стол» с 4 фракциями, рядами, шпионами, погодой и скрытыми руками)
// - Кулачный бой 2.0 («Кулачный ринг» в окне с приёмами, нелетальными ПЗ и ставками толпы + классический бой на сцене)
// - Филе из пяти пальцев 2.0 (движение лезвия между пальцами, пульс темпа, опция реального пореза)
// - Метание ножей 2.0 (2–4 игрока, 3 броска, мишень SVG, Ва-банк ×2, тай-брейк)
// - Конструктор заведений «Покидая Дорогу» + быстрый переход «Ночлег в корчме» (Привал)
// Правила отдельных игр вынесены в module/apps/tavern/{common,poker,gwent,games}.mjs.

import { resolveActor, asGM, userOwnsAny } from "../core/sockets.mjs";
import { displayActorName } from "../combat/common.mjs";
import { CURRENCY_KEYS } from "../config/money.mjs";
import { postCard, esc } from "../util.mjs";
import { shareView, closeView, viewerContext, wireViewer, viewerClosed } from "./shared-view.mjs";
import { INN_TYPES, INN_SIZES, generateEstablishment, postEstablishmentToChat, saveEstablishmentJournal } from "./inn-generator.mjs";
import {
  TAVERN_GAMES, BANK_GAMES, HOARD_STAKE, TAVERN_STATUSES, coinStacks,
  isPlayableActor, actorKey, skillCheck, openTavernRulesJournal, turnLabel, phaseInfo, buildSeat,
  normalizeCurrency, currencyInfo, currencyOptions, formatCoins,
  addToBag, bagEntries, bagTotalCount, bagCrownsValue, formatBag, playersPotBag
} from "./tavern/common.mjs";
import {
  pokerEval, comparePoker, buildPokerContext, rollPoker, togglePokerDie,
  rerollPoker, standPoker, raisePoker, callPoker, foldPoker,
  togglePokerCheat, applyPokerCheatFace, exposePokerCheat, showPoker, nextPokerHand
} from "./tavern/poker.mjs";
import {
  GWENT_FACTIONS, buildGwentContext, playGwentRound,
  startGwentTable, playGwentCard, passGwentTurn, pickGwentChoice, cancelGwentChoice
} from "./tavern/gwent.mjs";
import {
  buildArmwrestleContext, playArmwrestleRound,
  buildDrinkingContext, playDrinkingRound, playDrinkingSuddenCheck,
  buildHoardContext, playHoardRound,
  spectatorLimit, buildFilletContext, playFilletTurn, speedUpFillet, stopFillet,
  buildKnivesContext, playKnivesThrow, toggleKnivesDouble,
  buildBrawlContext, startBrawlRing, pickBrawlStance, resolveBrawlRound, yieldBrawlRing, startBrawl
} from "./tavern/games.mjs";

export { TAVERN_GAMES, GWENT_FACTIONS, pokerEval, comparePoker };

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class TavernApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-tavern",
    classes: ["vedmak", "vedmak-dialog", "tavern-app"],
    window: { title: "Игры в таверне", icon: "fa-solid fa-beer-mug-empty", resizable: true },
    position: { width: 980, height: 760 },
    actions: {
      pickGame: TavernApp.#onPickGame,
      addSelected: TavernApp.#onAddSelected,
      addPlayers: TavernApp.#onAddPlayers,
      removePlayer: TavernApp.#onRemovePlayer,
      reset: TavernApp.#onReset,
      turn: TavernApp.#onTurn,
      pokerMatchToggle: TavernApp.#onPokerMatchToggle,
      pokerDie: TavernApp.#onPokerDie,
      pokerReroll: TavernApp.#onPokerReroll,
      pokerStand: TavernApp.#onPokerStand,
      pokerRaise: TavernApp.#onPokerRaise,
      pokerCall: TavernApp.#onPokerCall,
      pokerFold: TavernApp.#onPokerFold,
      pokerCheat: TavernApp.#onPokerCheat,
      pokerCheatFace: TavernApp.#onPokerCheatFace,
      pokerExposeCheat: TavernApp.#onPokerExposeCheat,
      pokerShow: TavernApp.#onPokerShow,
      pokerNextHand: TavernApp.#onPokerNextHand,
      pokerToBrawl: TavernApp.#onPokerToBrawl,
      gwentMode: TavernApp.#onGwentMode,
      gwentPlayCard: TavernApp.#onGwentPlayCard,
      gwentPass: TavernApp.#onGwentPass,
      gwentPickChoice: TavernApp.#onGwentPickChoice,
      gwentCancelChoice: TavernApp.#onGwentCancelChoice,
      drinkingCheck: TavernApp.#onDrinkingCheck,
      filletSpeed: TavernApp.#onFilletSpeed,
      filletStop: TavernApp.#onFilletStop,
      filletRealCut: TavernApp.#onFilletRealCut,
      knivesDouble: TavernApp.#onKnivesDouble,
      addSpectators: TavernApp.#onAddSpectators,
      removeSpectator: TavernApp.#onRemoveSpectator,
      brawlMode: TavernApp.#onBrawlMode,
      brawlRingStart: TavernApp.#onBrawlRingStart,
      brawlStance: TavernApp.#onBrawlStance,
      brawlResolve: TavernApp.#onBrawlResolve,
      brawlYield: TavernApp.#onBrawlYield,
      brawlStart: TavernApp.#onBrawlStart,
      brawlNotes: TavernApp.#onOpenRules,
      openRules: TavernApp.#onOpenRules,
      innRoll: TavernApp.#onInnRoll,
      innPost: TavernApp.#onInnPost,
      innSave: TavernApp.#onInnSave,
      innCamp: TavernApp.#onInnCamp,
      showAll: TavernApp.#onShowAll
    }
  };

  static PARTS = { body: { template: "systems/vedmak/templates/apps/tavern.hbs", scrollable: [".tv2-lines", ".tv2-felt"] } };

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
  currency = "crowns";
  pokerMatchMode = false;
  gwentMode = "quick";
  brawlMode = "ring";
  filletRealCut = false;

  players = [];
  /** Зрители «Филе» и болельщики «Кулачного ринга». */
  spectators = [];
  // Не `state`: в v14 это геттер ApplicationV2 (RENDER_STATES) — аудит R3 (V14-1)
  tavernState = {};
  log = [];
  innOpts = { typeKey: "auto", sizeKey: "medium", bigCity: false };
  innData = null;

  get cfg() { return TAVERN_GAMES[this.game]; }
  get active() { return this.players.filter(p => !p.out); }
  get locked() { return !!this.tavernState.started && !this.tavernState.done; }
  get bank() { return BANK_GAMES.includes(this.game) || (this.game === "brawl" && this.brawlMode === "ring"); }

  #fresh(p) {
    return {
      uuid: p.uuid,
      key: p.key || actorKey(p.uuid),
      name: p.name,
      img: p.img,
      mod: p.mod ?? 0,
      bet: p.bet ?? 0,
      currency: normalizeCurrency(p.currency ?? this.currency),
      skill: p.skill ?? "",
      faction: p.faction ?? ""
    };
  }

  #stake(p) { return this.game === "hoard" ? HOARD_STAKE : Math.max(0, Math.round(Number(p.bet) || 0)); }

  async #resetGame() {
    if (this.tavernState.pot && !this.tavernState.settled) await this.#refund("Игра прервана — ставки вернулись.");
    if (this.tavernState.crowdPot && !this.tavernState.crowdSettled) {
      this.tavernState.crowdSettled = true;
      for (const s of this.spectators) {
        if (s.paid > 0) await this.#pay(s, s.paid, s.paidCurrency ?? s.currency ?? this.currency);
      }
    }
    this.session = foundry.utils.randomID();
    this.tavernState = {};
    this.log = [];
    const maxSeat = this.game === "brawl" && this.brawlMode === "ring" ? 2 : (this.cfg.max || this.players.length);
    this.players = this.players.slice(0, maxSeat).map(p => this.#fresh(p));
    for (const s of this.spectators) {
      s.minBet = 0;
      s.paid = 0;
      s.currency = normalizeCurrency(s.currency ?? this.currency);
      const limit = spectatorLimit(s, this.tavernState, s.currency);
      if (this.game === "fillet" && s.bet > limit) s.bet = limit;
    }
  }

  #canAccessActor(actor) {
    if (!isPlayableActor(actor)) return false;
    if (game.user?.isGM) return true;
    return Boolean(actor.visible || actor.testUserPermission?.(game.user, "LIMITED"));
  }

  #actorDisplayName(actor, token = null) {
    return displayActorName(actor, { forGM: Boolean(game.user?.isGM), token });
  }

  /** Доступные актёры мира для быстрого выбора из списка (без уже сидящих). */
  #actorChoices(excludeKeys) {
    const isGM = Boolean(game.user?.isGM);
    return (game.actors ?? [])
      .filter(a => this.#canAccessActor(a) && !excludeKeys.has(a.uuid))
      .map(a => ({
        uuid: a.uuid,
        name: displayActorName(a, { forGM: isGM }),
        pc: a.type === "character" && a.hasPlayerOwner
      }))
      .sort((a, b) => Number(b.pc) - Number(a.pc) || a.name.localeCompare(b.name, "ru"));
  }

  /** Проекция контекста для конкретного зрителя общего стола: скрываем чужие карты Гвинта, тайное шулерство и приём ринга. */
  #projectViewerContext(rawCtx, viewerUserId) {
    const user = game.users.get(viewerUserId);
    const ownsSeat = uuid => !!user?.isGM || (!!uuid && !!resolveActor(uuid)?.testUserPermission?.(user, "OWNER"));
    const maskSeatName = s => {
      if (!s?.uuid || user?.isGM) return s;
      const act = resolveActor(s.uuid);
      if (!act) return s;
      const pubName = displayActorName(act, { forGM: false });
      return pubName && pubName !== s.name ? { ...s, name: pubName } : s;
    };
    const out = { ...rawCtx, isGM: false, canSuddenCheck: false };

    if (rawCtx.poker) {
      const stripPokerSeat = s => {
        if (!s) return s;
        const own = ownsSeat(s.uuid);
        const copy = { ...s, cheatNotice: null };
        if (!own) {
          copy.canReroll = false;
          copy.canRaise = false;
          copy.mustAnswerRaise = false;
          copy.canCallRaise = false;
          copy.canCheat = false;
          copy.cheatOpen = false;
          copy.canExposeCheat = false;
          if (!rawCtx.done && !rawCtx.pokerScandal) copy.cheated = false;
        }
        return copy;
      };
      out.top = stripPokerSeat(rawCtx.top);
      out.bottom = stripPokerSeat(rawCtx.bottom);
    }

    if (rawCtx.gwentTable) {
      const stripGwentSeat = s => {
        if (!s) return s;
        const own = ownsSeat(s.uuid);
        if (own) return { ...s };
        return {
          ...s,
          canPlay: false,
          canPass: false,
          handHidden: true,
          hand: Array.from({ length: s.handCount ?? 0 }, (_, idx) => ({ id: `back_${idx}`, hidden: true })),
          pendingChoice: s.pendingChoice ? { hidden: true, label: "Соперник делает выбор…" } : null
        };
      };
      out.top = stripGwentSeat(rawCtx.top);
      out.bottom = stripGwentSeat(rawCtx.bottom);
    }

    if (rawCtx.brawlRing) {
      const stripBrawlFighter = f => {
        if (!f) return f;
        const own = ownsSeat(f.uuid);
        if (own || rawCtx.done) return { ...f };
        return {
          ...f,
          canPickStance: false,
          stances: [],
          stance: "",
          stanceLabel: f.stanceReady ? "выбран" : "",
          stanceIcon: f.stanceReady ? "fa-solid fa-check" : "",
          stanceHidden: true
        };
      };
      out.brawlLeft = stripBrawlFighter(rawCtx.brawlLeft);
      out.brawlRight = stripBrawlFighter(rawCtx.brawlRight);
    }

    for (const k of ["top", "bottom", "left", "right", "solo", "brawlLeft", "brawlRight"]) {
      if (out[k]) out[k] = maskSeatName(out[k]);
    }
    for (const k of ["topRow", "bottomRow", "knivesTop", "knivesBottom", "spectators", "fighters"]) {
      if (Array.isArray(out[k])) out[k] = out[k].map(maskSeatName);
    }

    return out;
  }

  async _prepareContext() {
    if (this.viewer) {
      const ctx = viewerContext(this);
      const canOwn = uuid => !!ctx.viewCanAct && (game.user.isGM || !!resolveActor(uuid)?.isOwner);
      const markSeat = s => {
        if (!s || typeof s !== "object") return s;
        const own = canOwn(s.uuid);
        const out = { ...s, canEditSeat: own };
        if (!own) {
          if (Array.isArray(out.dice)) {
            out.canReroll = false;
            out.canRaise = false;
            out.mustAnswerRaise = false;
            out.canCallRaise = false;
            out.canCheat = false;
            out.cheatOpen = false;
            out.canExposeCheat = false;
            out.dice = out.dice.map(d => ({ ...d, cls: String(d.cls ?? "").includes("idle") ? d.cls : `${d.cls ?? ""} idle`.trim() }));
          }
          if (out.canPlay) out.canPlay = false;
          if (out.canPass) out.canPass = false;
          if (out.canPickStance) out.canPickStance = false;
          if (out.canDouble) out.canDouble = false;
        }
        return out;
      };
      for (const k of ["top", "bottom", "left", "right", "solo", "brawlLeft", "brawlRight"]) {
        if (ctx[k]) ctx[k] = markSeat(ctx[k]);
      }
      for (const k of ["topRow", "bottomRow", "knivesTop", "knivesBottom", "spectators", "fighters"]) {
        if (Array.isArray(ctx[k])) ctx[k] = ctx[k].map(markSeat);
      }
      return ctx;
    }

    const cfg = this.cfg;
    const st = this.tavernState;
    const key = this.game;
    const brawlRing = key === "brawl" && ((st.ringActive && !st.done) || this.brawlMode === "ring");
    const gwentTable = key === "gwent" && (st.started ? st.gwentMode === "table" : this.gwentMode === "table");
    const maxSeats = brawlRing ? 2 : (cfg.max || 0);
    const ready = this.players.length >= cfg.min && (!maxSeats || this.players.length <= maxSeats);
    const started = !!st.started;
    const locked = this.locked;
    const canAddMore = !locked && key !== "inn" && (!maxSeats || this.players.length < maxSeats);
    const seatedKeys = new Set(this.players.map(p => p.key || actorKey(p.uuid)));
    const specKeys = new Set(this.spectators.map(s => s.key || actorKey(s.uuid)));
    const allUsedKeys = new Set([...seatedKeys, ...specKeys]);

    const tableCur = normalizeCurrency(st.currency ?? this.currency);
    const potBag = st.potBag ?? (this.bank ? playersPotBag(this.players, { game: key, stakeFn: p => this.#stake(p), tableCurrency: tableCur }) : {});
    const potCount = st.pot ?? bagTotalCount(potBag);

    const seat = p => ({
      ...buildSeat(p, { game: key, started, bank: this.bank, locked, stake: this.#stake(p), brawlRing, tableCurrency: tableCur }),
      canEditSeat: true
    });

    const showTurn = key !== "brawl" && key !== "inn"
      && !(key === "poker" && (st.rolled || st.handDone))
      && !(gwentTable && started);

    const ctx = {
      isGM: game.user.isGM,
      games: Object.entries(TAVERN_GAMES).map(([k, g]) => ({
        key: k, ...g, active: k === key,
        size: k === "inn" ? "место" : g.max ? (g.min === g.max ? `${g.min}` : `${g.min}–${g.max}`) : "бой"
      })),
      game: { key, ...cfg }, brawl: key === "brawl", innMode: key === "inn", poker: key === "poker",
      knives: key === "knives",
      ready, done: !!st.done, started, locked, canAddMore,
      actorChoices: canAddMore ? this.#actorChoices(seatedKeys) : [],
      tableCurrency: tableCur,
      tableCurrencies: currencyOptions(tableCur, { full: true }),
      empty: key !== "inn" && key !== "brawl" && !this.players.length,
      need: cfg.min === cfg.max ? `${cfg.min}` : `${cfg.min}–${cfg.max}`, count: this.players.length,
      pot: potCount,
      potLabel: potCount ? formatBag(potBag, { fallbackCurrency: tableCur }) : "",
      potShort: potCount ? formatBag(potBag, { short: true, fallbackCurrency: tableCur }) : "",
      potCrownsTip: bagEntries(potBag).length > 1 ? `Суммарно по курсу: ~${bagCrownsValue(potBag)} кр.` : "",
      potSettled: !!st.settled,
      phase: phaseInfo({
        game: key, cfg, state: st, players: this.players, spectators: this.spectators, ready,
        brawlMode: brawlRing ? "ring" : "scene", gwentMode: gwentTable ? "table" : "quick", tableCurrency: tableCur
      }),
      turnLabel: turnLabel(key, st, { gwentMode: gwentTable ? "table" : "quick" }),
      turnTip: !ready ? `Нужно участников: ${cfg.min === cfg.max ? cfg.min : `${cfg.min}–${cfg.max}`}` : "",
      log: this.log.slice(-30).reverse(),
      footNote: {
        hoard: `Каждый вносит в кучу ${formatCoins(HOARD_STAKE, tableCur)} · ход уходит и в чат`,
        fillet: "Предел ставки — Азартные игры (по курсу к кроне; ×2 после ×2)",
        knives: "Яблочко 10 (20+) · кольцо 6 (16+) · край 3 (12+)",
        brawl: brawlRing ? "Нелетальные ПЗ в окне · Вын списывается с листа · ставки толпы делятся между победителями" : "Классический бой на сцене в трекере инициативы",
        gwent: gwentTable ? "Карточный стол 2.0: рука каждого скрыта от соперника в общем окне" : "Каждый ход уходит и в чат",
        inn: "Таблицы «Покидая Дорогу»: можно сразу открыть ночлег в корчме"
      }[key] ?? "Каждый ход уходит и в чат",
      showTurn,
      showReveal: key === "poker" && !!st.rolled && !st.handDone,
      pokerBothActed: key === "poker" && !st.pendingRaise && this.active.length >= 2 && this.active.every(p => p.acted)
    };
    ctx.coins = coinStacks(ctx.pot);
    const players = this.players;

    if (key === "poker") Object.assign(ctx, buildPokerContext({ players, state: st, seat, matchMode: this.pokerMatchMode, tableCurrency: tableCur }));
    else if (key === "armwrestle") Object.assign(ctx, buildArmwrestleContext({ players, state: st, seat }));
    else if (key === "drinking") Object.assign(ctx, buildDrinkingContext({ players, state: st, seat, started, isGM: game.user.isGM }));
    else if (key === "hoard") Object.assign(ctx, buildHoardContext({ players, state: st, seat, tableCurrency: tableCur }));
    else if (key === "fillet") {
      Object.assign(ctx, buildFilletContext({
        players, spectators: this.spectators, state: st, seat, started, locked,
        spectatorChoices: !st.done ? this.#actorChoices(allUsedKeys) : [],
        realCut: this.filletRealCut, tableCurrency: tableCur
      }));
      if (Array.isArray(ctx.spectators)) ctx.spectators = ctx.spectators.map(s => ({ ...s, canEditSeat: true }));
    } else if (key === "knives") {
      Object.assign(ctx, buildKnivesContext({ players, state: st, seat }));
    } else if (key === "gwent") {
      Object.assign(ctx, buildGwentContext({ players, state: st, seat, mode: this.gwentMode }));
    } else if (key === "brawl") {
      Object.assign(ctx, buildBrawlContext({
        players, spectators: this.spectators, state: st, seat,
        mode: this.brawlMode,
        spectatorChoices: !st.ringActive && !st.done ? this.#actorChoices(allUsedKeys) : [],
        tableCurrency: tableCur
      }));
      if (Array.isArray(ctx.spectators)) ctx.spectators = ctx.spectators.map(s => ({ ...s, canEditSeat: true }));
    } else if (key === "inn") {
      ctx.innTypes = Object.entries(INN_TYPES).map(([k, v]) => ({ key: k, label: v.label, selected: k === this.innOpts.typeKey }));
      ctx.innSizes = Object.entries(INN_SIZES).map(([k, v]) => ({ key: k, label: v.label, selected: k === this.innOpts.sizeKey }));
      ctx.innBigCity = !!this.innOpts.bigCity;
      ctx.inn = this.innData;
    }
    return ctx;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    if (this.viewer) return wireViewer(this);
    context.showAll = this.showAll;
    shareView("tavern", this, {
      context,
      showAll: this.showAll,
      actors: [...this.players, ...this.spectators].map(p => resolveActor(p.uuid)).filter(Boolean),
      projectContext: (raw, uid) => this.#projectViewerContext(raw, uid)
    });

    for (const el of this.element.querySelectorAll("input[data-mod]")) {
      el.addEventListener("change", () => {
        const p = this.players.find(x => x.uuid === el.dataset.mod);
        if (!p) return;
        p.mod = Math.trunc(Number(el.value) || 0);
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("select[data-tavern-currency]")) {
      el.addEventListener("change", () => {
        if (this.locked) return;
        const nextCur = normalizeCurrency(el.value);
        this.currency = nextCur;
        if (!this.tavernState.started) {
          for (const p of this.players) p.currency = nextCur;
          for (const s of this.spectators) {
            s.currency = nextCur;
            const limit = spectatorLimit(s, this.tavernState, nextCur);
            if (this.game === "fillet" && s.bet > limit) s.bet = limit;
          }
        }
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("input[data-spectator-bet]")) {
      el.addEventListener("change", () => {
        const s = this.spectators.find(x => x.uuid === el.dataset.spectatorBet);
        if (!s || this.tavernState.done) return;
        const sCur = normalizeCurrency(s.currency ?? this.currency);
        const abbr = currencyInfo(sCur).abbr;
        const limit = spectatorLimit(s, this.tavernState, sCur);
        const minBet = this.tavernState.started ? (s.minBet ?? 0) : 0;
        const X = resolveActor(s.uuid);
        const walletMax = X?.system?.money ? Math.max(0, Number(X.system.money[sCur] ?? 0)) : Infinity;
        const raw = Math.trunc(Number(el.value) || 0);
        const cap = Math.min(limit, walletMax);
        const clamped = Math.max(minBet, Math.min(cap, raw));
        if (raw < minBet) ui.notifications.info(`${s.name}: ставка уже сделана (${minBet} ${abbr}) — снизить нельзя.`);
        else if (raw > limit) ui.notifications.info(`${s.name}: предел ставки — ${limit} ${abbr} (Азартные игры${(this.tavernState.speed ?? 0) >= 2 ? " ×2" : ""}).`);
        else if (raw > walletMax) ui.notifications.info(`У ${s.name} в кошельке только ${walletMax} ${abbr}.`);
        s.bet = clamped;
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("select[data-spectator-currency]")) {
      el.addEventListener("change", () => {
        const s = this.spectators.find(x => x.uuid === el.dataset.spectatorCurrency);
        if (!s || this.tavernState.done || (this.tavernState.started && (s.minBet ?? 0) > 0)) return;
        const nextCur = normalizeCurrency(el.value);
        s.currency = nextCur;
        const limit = spectatorLimit(s, this.tavernState, nextCur);
        const X = resolveActor(s.uuid);
        const walletMax = X?.system?.money ? Math.max(0, Number(X.system.money[nextCur] ?? 0)) : Infinity;
        s.bet = Math.max(0, Math.min(limit, walletMax, s.bet ?? 0));
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("input[data-brawl-bet]")) {
      el.addEventListener("change", () => {
        if (this.tavernState.ringActive || this.tavernState.done) return;
        const s = this.spectators.find(x => x.uuid === el.dataset.brawlBet);
        if (!s) return;
        const sCur = normalizeCurrency(s.currency ?? this.currency);
        const X = resolveActor(s.uuid);
        const walletMax = X?.system?.money ? Math.max(0, Number(X.system.money[sCur] ?? 0)) : 10000;
        const raw = Math.trunc(Number(el.value) || 0);
        s.bet = Math.max(0, Math.min(walletMax, 10000, raw));
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("select[data-brawl-currency]")) {
      el.addEventListener("change", () => {
        if (this.tavernState.ringActive || this.tavernState.done) return;
        const s = this.spectators.find(x => x.uuid === el.dataset.brawlCurrency);
        if (!s) return;
        const nextCur = normalizeCurrency(el.value);
        s.currency = nextCur;
        const X = resolveActor(s.uuid);
        const walletMax = X?.system?.money ? Math.max(0, Number(X.system.money[nextCur] ?? 0)) : 10000;
        s.bet = Math.max(0, Math.min(walletMax, 10000, s.bet ?? 0));
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("select[data-brawl-bet-side]")) {
      el.addEventListener("change", () => {
        if (this.tavernState.ringActive || this.tavernState.done) return;
        const s = this.spectators.find(x => x.uuid === el.dataset.brawlBetSide);
        if (!s) return;
        s.side = el.value === "right" ? "right" : "left";
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("input[data-bet]")) {
      el.addEventListener("change", () => {
        if (this.tavernState.started) return;
        const p = this.players.find(x => x.uuid === el.dataset.bet);
        if (!p) return;
        p.bet = Math.max(0, Math.min(10000, Math.trunc(Number(el.value) || 0)));
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("select[data-bet-currency]")) {
      el.addEventListener("change", () => {
        if (this.tavernState.started) return;
        const p = this.players.find(x => x.uuid === el.dataset.betCurrency);
        if (!p) return;
        p.currency = normalizeCurrency(el.value);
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
    for (const el of this.element.querySelectorAll("select[data-gwent-faction]")) {
      el.addEventListener("change", () => {
        if (this.tavernState.started) return;
        const p = this.players.find(x => x.uuid === el.dataset.gwentFaction);
        if (!p || !GWENT_FACTIONS[el.value]) return;
        p.faction = el.value;
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("select[data-knives-skill]")) {
      el.addEventListener("change", () => {
        const p = this.players.find(x => x.uuid === el.dataset.knivesSkill);
        if (!p) return;
        p.skill = ["", "smallBlades", "athletics"].includes(el.value) ? el.value : "";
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
        if (!this.#canAccessActor(actor)) return;
        this.#add([{ uuid: actor.uuid, name: this.#actorDisplayName(actor), img: actor.img }]);
        this.render();
      });
    }
    for (const el of this.element.querySelectorAll("select[data-add-spectator]")) {
      el.addEventListener("change", async () => {
        const uuid = el.value;
        el.value = "";
        if (!uuid) return;
        const actor = resolveActor(uuid);
        if (!this.#canAccessActor(actor)) return;
        await this.#once(() => this.#addSpectatorEntries([{ uuid: actor.uuid, name: this.#actorDisplayName(actor), img: actor.img }]));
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
    const max = this.game === "brawl" && this.brawlMode === "ring" ? 2 : (this.cfg.max || 0);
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
      this.spectators = this.spectators.filter(s => (s.key || actorKey(s.uuid)) !== k);
      added++;
    }
    return added;
  }

  async #addSpectatorEntries(entries) {
    if (this.tavernState.done) return ui.notifications.warn("Партия завершена — нажмите «Заново».");
    if (this.game === "brawl" && this.tavernState.ringActive) return ui.notifications.warn("Бой уже идёт — ставки толпы закрыты.");
    const playerKeys = new Set(this.players.map(p => p.key || actorKey(p.uuid)));
    const specKeys = new Set(this.spectators.map(s => s.key || actorKey(s.uuid)));
    let added = 0;
    for (const e of entries) {
      const X = resolveActor(e.uuid);
      if (!isPlayableActor(X)) continue;
      const k = actorKey(e.uuid);
      if (playerKeys.has(k) || specKeys.has(k)) continue;
      specKeys.add(k);
      if (this.game === "fillet") {
        const r = await skillCheck(X, "gambling", 0, "Филе: предел ставки зрителя");
        const baseLimit = Math.max(1, r.total);
        this.spectators.push({
          uuid: e.uuid, key: k, name: e.name, img: e.img,
          bet: 0, minBet: 0, baseLimit, limitRoll: r.total, side: "left", paid: 0,
          currency: normalizeCurrency(this.currency)
        });
        this.log.push(`Зритель ${esc(e.name)}: Азартные игры <b>${r.total}</b> → предел ставки ${baseLimit} кр.`);
      } else {
        this.spectators.push({
          uuid: e.uuid, key: k, name: e.name, img: e.img,
          bet: 10, minBet: 0, baseLimit: 10000, side: "left", paid: 0,
          currency: normalizeCurrency(this.currency)
        });
        this.log.push(`Болельщик ${esc(e.name)} подошёл к кругу сделать ставку.`);
      }
      added++;
    }
    if (!added) ui.notifications.info("Новых зрителей не добавлено (участник не может ставить как зритель).");
    this.render();
  }

  static async #onPickGame(event, target) {
    await this.#once(async () => {
      if (target.dataset.game === this.game) return;
      await this.#resetGame();
      this.game = target.dataset.game;
      const maxSeat = this.game === "brawl" && this.brawlMode === "ring" ? 2 : (this.cfg.max || this.players.length);
      this.players = this.players.slice(0, maxSeat);
      this.render();
    });
  }

  static #onAddSelected() {
    if (this.locked) return ui.notifications.warn("Игра уже идёт — новых участников можно посадить после «Заново».");
    const tokens = (canvas?.tokens?.controlled ?? []).filter(t => this.#canAccessActor(t.actor));
    if (!tokens.length) return ui.notifications.info("Выделите токены персонажей или НИП на сцене.");
    const n = this.#add(tokens.map(t => ({
      uuid: t.document.uuid,
      name: this.#actorDisplayName(t.actor, t.document),
      img: t.document.texture?.src ?? t.actor.img
    })));
    if (!n) ui.notifications.info("Выделенные участники уже за столом или нет свободных мест.");
    this.render();
  }

  static #onAddPlayers() {
    if (this.locked) return ui.notifications.warn("Игра уже идёт — новых участников можно посадить после «Заново».");
    const pcs = game.actors.filter(a => a.type === "character" && a.hasPlayerOwner && this.#canAccessActor(a));
    if (!pcs.length) return ui.notifications.info("В мире нет персонажей игроков.");
    const n = this.#add(pcs.map(a => ({ uuid: a.uuid, name: this.#actorDisplayName(a), img: a.img })));
    if (!n) ui.notifications.info("Персонажи игроков уже за столом или нет свободных мест.");
    this.render();
  }

  static async #onAddSpectators() {
    const tokens = (canvas?.tokens?.controlled ?? []).filter(t => this.#canAccessActor(t.actor));
    if (!tokens.length) return ui.notifications.info("Выделите токены зрителей на сцене или выберите их из списка.");
    await this.#once(() => this.#addSpectatorEntries(tokens.map(t => ({
      uuid: t.document.uuid,
      name: this.#actorDisplayName(t.actor, t.document),
      img: t.document.texture?.src ?? t.actor.img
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

  async #pay(p, delta, currency = p?.currency ?? this.currency) {
    if (!delta) return { ok: true, applied: 0, debt: 0 };
    const X = resolveActor(p.uuid);
    if (!X?.system?.money) return { ok: false, applied: 0, debt: 0 };
    const curKey = normalizeCurrency(currency);
    const cur = Number(X.system.money[curKey] ?? 0);
    let applied = delta;
    let debt = 0;
    if (delta < 0 && cur + delta < 0) {
      applied = -cur;
      debt = -(cur + delta);
    }
    if (X.isOwner) {
      await X.update({ [`system.money.${curKey}`]: Math.max(0, cur + applied) });
      return { ok: true, applied, debt };
    }
    if (game.users.activeGM) {
      const res = await asGM("tavernUpdate", { op: "money", currency: curKey, uuid: p.uuid, delta: applied });
      return res?.ok ? { ok: true, applied, debt } : { ok: false, applied: 0, debt: 0 };
    }
    return { ok: false, applied: 0, debt: 0 };
  }

  async #payBag(p, bag) {
    const entries = bagEntries(bag);
    if (!entries.length) return { ok: true, appliedBag: {} };
    const X = resolveActor(p.uuid);
    if (!X?.system?.money) return { ok: false, appliedBag: {} };
    const updates = {};
    const deltas = {};
    const appliedBag = {};
    for (const e of entries) {
      const cur = Number(X.system.money[e.key] ?? 0);
      updates[`system.money.${e.key}`] = Math.max(0, cur + e.amount);
      deltas[e.key] = e.amount;
      appliedBag[e.key] = e.amount;
    }
    if (X.isOwner) {
      await X.update(updates);
      return { ok: true, appliedBag };
    }
    if (game.users.activeGM) {
      const res = await asGM("tavernUpdate", { op: "moneyBag", uuid: p.uuid, deltas });
      return res?.ok ? { ok: true, appliedBag } : { ok: false, appliedBag: {} };
    }
    return { ok: false, appliedBag: {} };
  }

  async #drainSta(actor, uuid, amount) {
    const cur = Number(actor.system.sta?.value ?? 0);
    const sta = Math.max(0, cur - amount);
    if (actor.isOwner) {
      await actor.update({ "system.sta.value": sta });
      return { ok: true, sta };
    }
    if (game.users.activeGM) {
      const res = await asGM("tavernUpdate", { op: "sta", uuid, delta: -amount });
      return res?.ok ? { ok: true, sta } : { ok: false, sta };
    }
    return { ok: false, sta };
  }

  async #restoreSta(actor, uuid, amount) {
    const cur = Number(actor.system.sta?.value ?? 0);
    const max = Number(actor.system.sta?.max ?? cur);
    const sta = Math.min(max, cur + amount);
    const delta = sta - cur;
    if (delta <= 0) return { ok: true, sta };
    if (actor.isOwner) {
      await actor.update({ "system.sta.value": sta });
      return { ok: true, sta };
    }
    if (game.users.activeGM) {
      const res = await asGM("tavernUpdate", { op: "sta", uuid, delta });
      return res?.ok ? { ok: true, sta } : { ok: false, sta };
    }
    return { ok: false, sta };
  }

  async #damageHp(actor, uuid, amount) {
    const cur = Number(actor.system.hp?.value ?? 0);
    const hp = Math.max(0, cur - amount);
    if (actor.isOwner) {
      await actor.update({ "system.hp.value": hp });
      return { ok: true, hp };
    }
    if (game.users.activeGM) {
      const res = await asGM("tavernUpdate", { op: "hp", uuid, delta: -amount });
      return res?.ok ? { ok: true, hp } : { ok: false, hp };
    }
    return { ok: false, hp };
  }

  async #status(actor, uuid, status) {
    if (!actor || !TAVERN_STATUSES.has(status) || actor.statuses?.has(status)) return;
    if (actor.isOwner) await actor.toggleStatusEffect(status, { active: true });
    else if (game.users.activeGM) await asGM("tavernUpdate", { op: "status", uuid, status });
  }

  async #collect() {
    const st = this.tavernState;
    const tableCur = normalizeCurrency(this.currency);
    st.currency = tableCur;
    if (!this.bank) return [];
    const seatCur = p => (this.game === "hoard" ? tableCur : normalizeCurrency(p.currency ?? tableCur));
    for (const p of this.players) {
      const stake = this.#stake(p);
      if (!stake) continue;
      const curKey = seatCur(p);
      const curInfo = currencyInfo(curKey);
      const X = resolveActor(p.uuid);
      if (!canRunTavernUpdate(game.user, game.user?.id, X)) {
        ui.notifications.warn(`Нет прав списать ставку у ${p.name} — партию со ставками должен вести ведущий или владелец всех участников.`);
        return null;
      }
      if (!X?.system?.money) {
        ui.notifications.warn(`У ${p.name} нет кошелька для ставки (${formatCoins(stake, curKey)}).`);
        return null;
      }
      if ((X.system.money[curKey] ?? 0) < stake) {
        ui.notifications.warn(`У ${p.name} нет ${formatCoins(stake, curKey)} на ставку (в кошельке ${X.system.money[curKey] ?? 0} ${curInfo.abbr}).`);
        return null;
      }
    }
    const charged = [];
    st.potBag = {};
    st.pot = 0;
    let failedNote = "";
    for (const p of this.players) {
      const stake = this.#stake(p);
      const curKey = seatCur(p);
      p.paid = 0;
      p.paidCurrency = curKey;
      p.paidBag = {};
      if (!stake) continue;
      const res = await this.#pay(p, -stake, curKey);
      const actuallyPaid = res?.ok ? Math.abs(Number(res.applied) || 0) : 0;
      if (actuallyPaid > 0) charged.push({ player: p, amount: actuallyPaid, currency: curKey });
      if (!res?.ok || res.debt > 0 || actuallyPaid < stake) {
        failedNote = res?.debt > 0 ? `${p.name} (не хватило ${res.debt} ${currencyInfo(curKey).abbr})` : p.name;
        break;
      }
      p.paid = actuallyPaid;
      p.paidBag = addToBag({}, curKey, actuallyPaid);
      st.potBag = addToBag(st.potBag, curKey, actuallyPaid);
      st.pot = bagTotalCount(st.potBag);
    }
    if (failedNote) {
      for (const { player, amount, currency } of charged) {
        await this.#pay(player, amount, currency);
        player.paid = 0;
        player.paidBag = {};
      }
      st.potBag = {};
      st.pot = 0;
      ui.notifications.warn(`Ставку не удалось списать у ${failedNote} — списанные монеты возвращены, раунд не начат.`);
      return null;
    }
    const lines = [];
    if (st.pot) {
      const multi = bagEntries(st.potBag).length > 1;
      const desc = this.players
        .filter(p => p.paid)
        .map(p => `${esc(p.name)} ${p.paid}${multi || p.paidCurrency !== tableCur ? ` ${currencyInfo(p.paidCurrency).abbr}` : ""}`)
        .join(", ");
      lines.push(`Ставки в банке: <b>${formatBag(st.potBag)}</b> (${desc}).`);
    }
    return lines;
  }

  /** Списать ставки толпы перед началом Кулачного ринга (с откатом при сбое). */
  async #collectCrowdBets() {
    const st = this.tavernState;
    const bettors = this.spectators.filter(s => (s.bet ?? 0) > 0);
    st.crowdPot = 0;
    st.crowdBag = {};
    if (!bettors.length) return [];
    for (const s of bettors) {
      const sCur = normalizeCurrency(s.currency ?? this.currency);
      const X = resolveActor(s.uuid);
      if (!canRunTavernUpdate(game.user, game.user?.id, X) || !X?.system?.money || (X.system.money[sCur] ?? 0) < s.bet) {
        ui.notifications.warn(`У болельщика ${s.name} не хватает ${s.bet} ${currencyInfo(sCur).abbr} (или нет прав на списание).`);
        return null;
      }
    }
    const charged = [];
    let failed = "";
    for (const s of bettors) {
      const sCur = normalizeCurrency(s.currency ?? this.currency);
      const res = await this.#pay(s, -s.bet, sCur);
      const paid = res?.ok ? Math.abs(Number(res.applied) || 0) : 0;
      if (paid > 0) charged.push({ s, paid, cur: sCur });
      if (!res?.ok || res.debt > 0 || paid < s.bet) { failed = s.name; break; }
      s.paid = paid;
      s.paidCurrency = sCur;
      st.crowdBag = addToBag(st.crowdBag, sCur, paid);
      st.crowdPot = bagTotalCount(st.crowdBag);
    }
    if (failed) {
      for (const { s, paid, cur } of charged) { await this.#pay(s, paid, cur); s.paid = 0; }
      st.crowdBag = {};
      st.crowdPot = 0;
      ui.notifications.warn(`Не удалось списать ставку болельщика ${failed} — монеты возвращены.`);
      return null;
    }
    const leftName = this.players[0]?.name ?? "Левый";
    const rightName = this.players[1]?.name ?? "Правый";
    const desc = bettors.map(s => `${esc(s.name)} ${s.paid} ${currencyInfo(s.paidCurrency).abbr} на ${esc(s.side === "right" ? rightName : leftName)}`).join(", ");
    return [`Ставки толпы (${formatBag(st.crowdBag, { short: true })}): ${desc}.`];
  }

  async #settle(winner) {
    const st = this.tavernState;
    if (!st.pot || st.settled) return [];
    st.settled = true;
    const manual = [];
    const tableCur = normalizeCurrency(st.currency ?? this.currency);
    if (this.game === "hoard") {
      const lines = [];
      for (const p of this.players) {
        if (!p.coins) continue;
        const res = await this.#pay(p, p.coins, tableCur);
        if (!res.ok) manual.push(`${p.name} ${p.coins} ${currencyInfo(tableCur).abbr}`);
        lines.push(`${esc(p.name)} уносит ${formatCoins(p.coins, tableCur)}.`);
      }
      if ((st.pile ?? 0) > 0) lines.push(`В куче осталось неразобранными ${formatCoins(st.pile, tableCur)}.`);
      if (manual.length) lines.push(`Вручную: ${manual.map(esc).join(", ")}.`);
      return lines;
    }
    if (!winner) return this.#refund("Ничья — ставки вернулись.", true);
    const potBag = st.potBag ?? { [tableCur]: st.pot };
    const res = await this.#payBag(winner, potBag);
    if (!res.ok) manual.push(winner.name);
    return [`Банк — <b>${formatBag(potBag)}</b> — забирает ${esc(winner.name)}.${manual.length ? " Выдать вручную." : ""}`];
  }

  async #refund(note, quiet = false) {
    this.tavernState.settled = true;
    const manual = [];
    const fallbackCur = normalizeCurrency(this.tavernState.currency ?? this.currency);
    for (const p of this.players) {
      const bag = p.paidBag && bagTotalCount(p.paidBag) > 0
        ? p.paidBag
        : (p.paid ? { [normalizeCurrency(p.paidCurrency ?? fallbackCur)]: p.paid } : null);
      if (!bag) continue;
      const res = await this.#payBag(p, bag);
      if (res.ok) { p.paid = 0; p.paidBag = {}; }
      else manual.push(p.name);
    }
    const lines = [note + (manual.length ? ` Вернуть вручную: ${manual.map(esc).join(", ")}.` : "")];
    if (!quiet) await this.#post(lines);
    return lines;
  }

  /* -------------------------------- Ходы -------------------------------- */

  static #classifyLine(raw) {
    const plain = String(raw ?? "").replace(/<[^>]*>/g, "").toLowerCase();
    if (/задел\s+руку|проигра|выбыва|сда[ёе]тся|рухнул|упал|свалил|перебрал|провал|уста[ёе]т|пойма|ошиб|сорвал/.test(plain)) {
      return { tone: "loss", icon: "fa-solid fa-xmark" };
    }
    if (/побед|выигр|забирает\s+банк|чист|чемпион|получа[ею]т\s+\d|устоял|сорвал\s+куш|триумф/.test(plain)) {
      return { tone: "win", icon: "fa-solid fa-trophy" };
    }
    if (/ускорен|сложност|сл\s*\d|штраф|ставк|банк|раунд|парти|повыше|ва-банк|шулер/.test(plain)) {
      return { tone: "warn", icon: "fa-solid fa-bolt" };
    }
    return { tone: "info", icon: "fa-solid fa-beer-mug-empty" };
  }

  #formatChatBody(lines, { secret = false } = {}) {
    const pot = Number(this.tavernState?.pot) || 0;
    const potText = this.tavernState?.potBag && bagTotalCount(this.tavernState.potBag) > 0
      ? formatBag(this.tavernState.potBag, { short: true })
      : (pot > 0 ? formatCoins(pot, this.tavernState?.currency ?? this.currency, { short: true }) : "");
    const round = Number(this.tavernState?.round) || 0;
    const kicker = secret ? "Таверна · Тайный сговор" : "Корчма · Застольная игра";
    const metaBadges = [
      round > 0 && !secret ? `<span class="vd-tav-pill"><i class="fa-regular fa-flag" aria-hidden="true"></i> Раунд ${round}</span>` : "",
      potText && !secret ? `<span class="vd-tav-pill gold"><i class="fa-solid fa-coins" aria-hidden="true"></i> Банк: ${potText}</span>` : ""
    ].filter(Boolean).join("");
    const rows = lines.map(l => {
      const { tone, icon } = TavernApp.#classifyLine(l);
      return `<div class="vd-tav-row is-${tone}"><i class="${icon}" aria-hidden="true"></i><span>${l}</span></div>`;
    }).join("");
    return `<div class="vd-tav-meta"><span class="vd-tav-kicker">${kicker}</span>${metaBadges ? `<span class="vd-tav-pills">${metaBadges}</span>` : ""}</div>`
      + `<div class="vd-tav-lines">${rows}</div>`;
  }

  async #post(lines, rolls = []) {
    if (this.tavernState.done && this.tavernState.pot && !this.tavernState.settled) {
      lines.push(...(await this.#settle(this.players.find(p => p.uuid === this.tavernState.winner) ?? null)));
    }
    if (lines.length) {
      this.log.push(...lines);
      const actor = resolveActor(this.players[0]?.uuid);
      await postCard(actor, this.cfg.label, this.#formatChatBody(lines),
        { icon: this.cfg.icon, cls: "vd-tavern-card", subtitle: actor?.name ?? "", rolls: rolls.length ? rolls : undefined });
    }
    this.render();
  }

  #lead(lines) {
    if (this.opening?.length) lines.unshift(...this.opening);
    this.opening = null;
    return lines;
  }

  static async #onTurn() {
    await this.#once(() => this.#turn());
  }

  async #turn() {
    if (this.tavernState.done) return;
    const need = this.cfg;
    if (this.players.length < need.min || (need.max && this.players.length > need.max)) {
      return ui.notifications.warn(`Нужно участников: ${need.min === need.max ? need.min : `${need.min}–${need.max}`}.`);
    }
    const missing = this.players.filter(p => !isPlayableActor(resolveActor(p.uuid)));
    if (missing.length) {
      return ui.notifications.warn(`Не найден актёр: ${missing.map(p => p.name).join(", ")} — уберите и добавьте заново.`);
    }
    const pay = (p, delta, cur) => this.#pay(p, delta, cur);
    const payBag = (p, bag) => this.#payBag(p, bag);
    const drainSta = (actor, uuid, amount) => this.#drainSta(actor, uuid, amount);
    const damageHp = (actor, uuid, amount) => this.#damageHp(actor, uuid, amount);
    const applyStatus = (actor, uuid, status) => this.#status(actor, uuid, status);

    const runners = {
      armwrestle: () => playArmwrestleRound({ players: this.players, state: this.tavernState, drainSta }),
      drinking: () => playDrinkingRound({ players: this.players, active: this.active, state: this.tavernState, applyStatus }),
      hoard: () => playHoardRound({ players: this.players, active: this.active, state: this.tavernState, applyStatus, currency: this.currency }),
      fillet: () => playFilletTurn({
        players: this.players, spectators: this.spectators, state: this.tavernState, pay, payBag,
        realCut: this.filletRealCut, damageHp, applyStatus
      }),
      knives: () => playKnivesThrow({ players: this.players, state: this.tavernState }),
      gwent: () => (this.gwentMode === "table"
        ? startGwentTable({ players: this.players, state: this.tavernState })
        : playGwentRound({ players: this.players, state: this.tavernState })),
      poker: () => rollPoker({ players: this.players, state: this.tavernState, matchMode: this.pokerMatchMode })
    };
    const run = runners[this.game];
    if (!run) return;
    let opening = [];
    if (!this.tavernState.started) {
      opening = await this.#collect();
      if (!opening) return;
      this.tavernState.started = true;
      if (this.game === "hoard") {
        this.tavernState.pile = this.tavernState.pot ?? 0;
        for (const p of this.players) p.coins = 0;
      }
      if (this.game === "fillet") {
        for (const s of this.spectators) s.minBet = s.bet ?? 0;
      }
    }
    this.opening = opening;
    const res = await run();
    await this.#post(this.#lead(res.lines), res.rolls);
  }

  /* ---------------------------- Действия отдельных игр ---------------------------- */

  static async #onDrinkingCheck() {
    if (!game.user.isGM || !this.tavernState.started || this.tavernState.done) return;
    await this.#once(async () => {
      const res = await playDrinkingSuddenCheck({
        players: this.players, active: this.active, state: this.tavernState,
        applyStatus: (actor, uuid, status) => this.#status(actor, uuid, status)
      });
      await this.#post(res.lines, res.rolls);
    });
  }

  static async #onFilletStop() {
    if (this.#busy || this.tavernState.done || !this.tavernState.started || (this.tavernState.speed ?? 0) < 2 || (this.tavernState.hitsAtSpeed ?? 0) < 1) return;
    await this.#once(async () => {
      const lines = await stopFillet({
        players: this.players, spectators: this.spectators, state: this.tavernState,
        pay: (p, delta, cur) => this.#pay(p, delta, cur),
        payBag: (p, bag) => this.#payBag(p, bag)
      });
      await this.#post(lines);
    });
  }

  static async #onFilletSpeed() {
    if (this.#busy || this.tavernState.done || !this.tavernState.started || (this.tavernState.hitsAtSpeed ?? 0) < 1) return;
    await this.#once(async () => {
      await this.#post(speedUpFillet(this.tavernState));
    });
  }

  static #onFilletRealCut() {
    if (!game.user.isGM || this.locked) return;
    this.filletRealCut = !this.filletRealCut;
    this.render();
  }

  static #onKnivesDouble(event, target) {
    if (toggleKnivesDouble(this.players, this.tavernState, target.dataset.uuid)) this.render();
  }

  /* ---------------------------- Покер 2.0 ---------------------------- */

  static #onPokerMatchToggle(event, target) {
    if (this.locked) return;
    const next = target.dataset.mode ? target.dataset.mode === "match" : !this.pokerMatchMode;
    if (next === this.pokerMatchMode) return;
    this.pokerMatchMode = next;
    this.render();
  }

  static #onPokerDie(event, target) {
    if (togglePokerDie(this.players, this.tavernState, target.dataset.uuid, target.dataset.i)) this.render();
  }

  static async #onPokerReroll(event, target) {
    await this.#once(async () => {
      const res = await rerollPoker(this.players, this.tavernState, target.dataset.uuid);
      if (res) await this.#post(res.lines, res.rolls);
    });
  }

  static async #onPokerStand(event, target) {
    await this.#once(async () => {
      const res = standPoker(this.players, this.tavernState, target.dataset.uuid);
      if (res) await this.#post(res.lines);
    });
  }

  static async #onPokerRaise(event, target) {
    await this.#once(async () => {
      const res = await raisePoker({
        players: this.players, state: this.tavernState,
        uuid: target.dataset.uuid, amount: target.dataset.amount,
        currency: this.currency,
        pay: (p, delta, cur) => this.#pay(p, delta, cur)
      });
      if (res) await this.#post(res.lines);
    });
  }

  static async #onPokerCall(event, target) {
    await this.#once(async () => {
      const res = await callPoker({
        players: this.players, state: this.tavernState,
        uuid: target.dataset.uuid,
        pay: (p, delta, cur) => this.#pay(p, delta, cur)
      });
      if (res) await this.#post(res.lines);
    });
  }

  static async #onPokerFold(event, target) {
    await this.#once(async () => {
      const res = foldPoker(this.players, this.tavernState, target.dataset.uuid);
      if (res) await this.#post(res.lines);
    });
  }

  static #onPokerCheat(event, target) {
    if (togglePokerCheat(this.players, this.tavernState, target.dataset.uuid)) this.render();
  }

  static async #onPokerCheatFace(event, target) {
    await this.#once(async () => {
      const res = await applyPokerCheatFace(this.players, this.tavernState, target.dataset.uuid, target.dataset.die);
      if (!res) return;
      if (res.gmNote && game.user.isGM) ui.notifications.info(res.gmNote);
      if (res.caught) {
        await this.#post(res.lines, res.rolls);
        return;
      }
      // Незамеченное шулерство — только шёпотом ГМ и владельцу шулера, без записи в общий лог стола
      const cheaterActor = resolveActor(res.cheaterUuid);
      const gmIds = ChatMessage.getWhisperRecipients("GM").map(u => u.id);
      const ownerIds = cheaterActor
        ? (game.users?.contents ?? []).filter(u => !u.isGM && cheaterActor.testUserPermission?.(u, "OWNER")).map(u => u.id)
        : [];
      const whisper = [...new Set([...gmIds, ...ownerIds])];
      const secretLines = [
        ...(res.whisperLines ?? []),
        ...(res.gmNote ? [esc(res.gmNote)] : [])
      ];
      if (secretLines.length) {
        await ChatMessage.create({
          speaker: cheaterActor ? ChatMessage.getSpeaker({ actor: cheaterActor }) : ChatMessage.getSpeaker(),
          whisper,
          rolls: res.rolls?.length ? res.rolls : undefined,
          content: `<div class="vedmak-card vd-tavern-card is-secret"><header class="card-head"><span class="card-glyph" aria-hidden="true"><i class="${this.cfg.icon}"></i></span><div class="card-ident"><span class="card-name">Тайное шулерство</span><span class="card-sub">${esc(cheaterActor?.name ?? this.cfg.label)}</span></div></header><div class="card-body">${this.#formatChatBody(secretLines, { secret: true })}</div></div>`
        });
      }
      this.render();
    });
  }

  static async #onPokerExposeCheat(event, target) {
    await this.#once(async () => {
      const res = exposePokerCheat(this.players, this.tavernState, target.dataset.cheater);
      if (res) await this.#post(res.lines);
    });
  }

  static async #onPokerShow() {
    const active = this.active;
    if (this.tavernState.pendingRaise) {
      return ui.notifications.warn("Сначала нужно уравнять повышение или спасовать.");
    }
    if (!game.user.isGM && !(active.length >= 2 && active.every(p => p.acted))) {
      return ui.notifications.warn("Дождитесь, пока все активные игроки перебросят или оставят кости.");
    }
    await this.#once(async () => {
      const res = showPoker(this.players, this.tavernState);
      if (res) await this.#post(res.lines);
    });
  }

  static async #onPokerNextHand() {
    await this.#once(async () => {
      const res = await nextPokerHand({ players: this.players, state: this.tavernState });
      if (res) await this.#post(res.lines, res.rolls);
    });
  }

  static async #onPokerToBrawl() {
    await this.#once(async () => {
      const fighters = this.players.slice(0, 2).map(p => this.#fresh({ ...p, bet: 0 }));
      await this.#resetGame();
      this.game = "brawl";
      this.brawlMode = "ring";
      this.players = fighters;
      this.log.push("<b>Разборка после скандала за покером!</b> Противники выходят в кулачный круг.");
      this.render();
    });
  }

  /* ---------------------------- Гвинт 2.0 ---------------------------- */

  static #onGwentMode(event, target) {
    if (this.locked) return ui.notifications.warn("Нельзя менять режим во время партии — нажмите «Заново».");
    const mode = target.dataset.mode === "table" ? "table" : "quick";
    if (mode === this.gwentMode) return;
    this.gwentMode = mode;
    this.render();
  }

  static async #onGwentPlayCard(event, target) {
    await this.#once(async () => {
      const res = playGwentCard({
        players: this.players, state: this.tavernState,
        uuid: target.dataset.uuid, cardId: target.dataset.cardId
      });
      if (!res) return;
      if (res.quiet) this.render();
      else await this.#post(res.lines);
    });
  }

  static async #onGwentPickChoice(event, target) {
    await this.#once(async () => {
      const res = pickGwentChoice({
        players: this.players, state: this.tavernState,
        uuid: target.dataset.uuid, choiceId: target.dataset.choiceId
      });
      if (res) await this.#post(res.lines);
    });
  }

  static async #onGwentCancelChoice(event, target) {
    await this.#once(async () => {
      const res = cancelGwentChoice({
        players: this.players, state: this.tavernState,
        uuid: target.dataset.uuid
      });
      if (!res) return;
      if (res.quiet) this.render();
      else await this.#post(res.lines);
    });
  }

  static async #onGwentPass(event, target) {
    await this.#once(async () => {
      const res = passGwentTurn({
        players: this.players, state: this.tavernState,
        uuid: target.dataset.uuid
      });
      if (res) await this.#post(res.lines);
    });
  }

  /* ---------------------------- Кулачный бой 2.0 ---------------------------- */

  static async #onBrawlMode(event, target) {
    if (this.tavernState.ringActive && !this.tavernState.done) {
      return ui.notifications.warn("Ринг уже идёт — завершите бой или нажмите «Заново».");
    }
    const mode = target.dataset.mode === "scene" ? "scene" : "ring";
    if (mode === this.brawlMode && !this.tavernState.done && !this.tavernState.ringActive) return;
    await this.#once(async () => {
      this.brawlMode = mode;
      if (this.tavernState.ringActive || this.tavernState.done) {
        await this.#resetGame();
      } else if (mode === "ring") {
        this.players = this.players.slice(0, 2);
      }
      this.render();
    });
  }

  static async #onBrawlRingStart() {
    if (this.tavernState.ringActive && !this.tavernState.done) return;
    await this.#once(async () => {
      if (this.tavernState.done || this.tavernState.ringActive) await this.#resetGame();
      if (this.players.length < 2) return ui.notifications.warn("Посадите 2 бойцов в круг.");
      const missing = this.players.slice(0, 2).filter(p => !isPlayableActor(resolveActor(p.uuid)));
      if (missing.length) return ui.notifications.warn(`Не найден актёр: ${missing.map(p => p.name).join(", ")}.`);
      const fighterOpening = await this.#collect();
      if (!fighterOpening) return;
      const crowdOpening = await this.#collectCrowdBets();
      if (!crowdOpening) {
        if (this.tavernState.pot) await this.#refund("Ставки бойцов возвращены.", true);
        this.tavernState = {};
        return;
      }
      const res = startBrawlRing({ players: this.players, state: this.tavernState });
      if (!res) {
        if (this.tavernState.pot) await this.#refund("Ставки бойцов возвращены.", true);
        if (this.tavernState.crowdPot && !this.tavernState.crowdSettled) {
          this.tavernState.crowdSettled = true;
          for (const s of this.spectators) {
            if (s.paid > 0) {
              const r = await this.#pay(s, s.paid, s.paidCurrency ?? s.currency ?? this.currency);
              if (r.ok) s.paid = 0;
            }
          }
        }
        this.tavernState = {};
        return;
      }
      await this.#post([...fighterOpening, ...crowdOpening, ...res.lines]);
    });
  }

  static #onBrawlStance(event, target) {
    if (pickBrawlStance(this.players, this.tavernState, target.dataset.uuid, target.dataset.stance)) {
      this.render();
    }
  }

  static async #onBrawlResolve() {
    await this.#once(async () => {
      const [f0, f1] = this.players;
      if (!f0?.stance || !f1?.stance) {
        return ui.notifications.warn("Оба бойца должны выбрать приём перед обменом ударами.");
      }
      const res = await resolveBrawlRound({
        players: this.players,
        spectators: this.spectators,
        state: this.tavernState,
        drainSta: (actor, uuid, amount) => this.#drainSta(actor, uuid, amount),
        restoreSta: (actor, uuid, amount) => this.#restoreSta(actor, uuid, amount),
        pay: (p, delta, cur) => this.#pay(p, delta, cur),
        payBag: (p, bag) => this.#payBag(p, bag)
      });
      if (res) await this.#post(res.lines, res.rolls);
    });
  }

  static async #onBrawlYield(event, target) {
    await this.#once(async () => {
      const res = await yieldBrawlRing({
        players: this.players,
        spectators: this.spectators,
        state: this.tavernState,
        uuid: target.dataset.uuid,
        pay: (p, delta, cur) => this.#pay(p, delta, cur),
        payBag: (p, bag) => this.#payBag(p, bag)
      });
      if (res) await this.#post(res.lines);
    });
  }

  static async #onBrawlStart() {
    const line = await startBrawl(this.players);
    if (!line) return;
    this.log.push(line);
    this.render();
  }

  /* -------------------------------- Справка и корчма -------------------------------- */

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

  static async #onInnCamp() {
    const campApi = game.vedmak?.camp;
    if (typeof campApi?.open !== "function") {
      return ui.notifications.warn("Модуль привала не найден.");
    }
    const innName = this.innData?.name ?? "";
    const roomCost = this.innData?.defaultRoomCost ?? 10;
    return campApi.open({ mode: "tavern", roomCost, innName });
  }
}

function canRunTavernUpdate(user, userId, targetActor) {
  if (!user?.active || !targetActor) return false;
  if (user.isGM) return true;
  return userOwnsAny(userId, targetActor);
}

/** Обработчик сокета `tavernUpdate` (вызывается из lazy-ui.mjs при code-splitting). */
export async function handleTavernUpdate(data, userId) {
  const user = game.users.get(userId);
  if (!user?.active || !data || typeof data !== "object") return null;
  const actor = resolveActor(data.uuid);
  if (!canRunTavernUpdate(user, userId, actor)) return null;
  if (!isPlayableActor(actor)) return null;
  if (data.op === "crowns" || data.op === "money") {
    const curKey = normalizeCurrency(data.currency);
    const delta = Math.trunc(Number(data.delta) || 0);
    const maxDelta = user.isGM ? 10000 : 1000;
    if (!Number.isFinite(delta) || !delta || Math.abs(delta) > maxDelta || !actor.system.money) return null;
    const next = Math.max(0, Number(actor.system.money[curKey] ?? 0) + delta);
    await actor.update({ [`system.money.${curKey}`]: next });
    return { ok: true };
  }
  if (data.op === "moneyBag") {
    if (!data.deltas || typeof data.deltas !== "object" || !actor.system.money) return null;
    const maxDelta = user.isGM ? 10000 : 1000;
    const updates = {};
    for (const [k, raw] of Object.entries(data.deltas)) {
      if (!CURRENCY_KEYS.includes(k)) continue;
      const delta = Math.trunc(Number(raw) || 0);
      if (!Number.isFinite(delta) || !delta || Math.abs(delta) > maxDelta) return null;
      updates[`system.money.${k}`] = Math.max(0, Number(actor.system.money[k] ?? 0) + delta);
    }
    if (!Object.keys(updates).length) return null;
    await actor.update(updates);
    return { ok: true };
  }
  if (data.op === "sta") {
    const delta = Math.trunc(Number(data.delta) || 0);
    const maxDrain = user.isGM ? 10 : 5;
    if (!Number.isFinite(delta) || !delta || delta < -maxDrain || delta > 5 || !actor.system.sta) return null;
    const maxSta = Number(actor.system.sta.max ?? 99);
    const next = Math.max(0, Math.min(maxSta, Number(actor.system.sta.value ?? 0) + delta));
    await actor.update({ "system.sta.value": next });
    return { ok: true };
  }
  if (data.op === "hp") {
    const delta = Math.trunc(Number(data.delta) || 0);
    if (!Number.isFinite(delta) || delta >= 0 || delta < -10 || !actor.system.hp) return null;
    const next = Math.max(0, Number(actor.system.hp.value ?? 0) + delta);
    await actor.update({ "system.hp.value": next });
    return { ok: true };
  }
  if (data.op === "status") {
    if (!TAVERN_STATUSES.has(data.status) || actor.statuses?.has(data.status)) return null;
    await actor.toggleStatusEffect(data.status, { active: true });
    return { ok: true };
  }
  return null;
}
