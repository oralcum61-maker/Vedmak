// Игры в таверне («Игры в таверне», Elsewhere & Beyond; PLAN 4.100): список игр, участники с поправкой «±»
// (допинг, приёмы, поддельные карты — по решению ведущего), броски идут сами, итог хода — карточкой в чат.
// Кулачный бой — обычный бой системы, в окне подсказка и старт боя. Состояние игры живёт в окне.
// Ставки: у каждого участника своя (в «Драконьем кладе» — 10 крон, они и есть куча); с первым ходом кроны
// уходят в банк, исход игры отдаёт банк победителю, ничья или «Заново» до конца — возвращает ставки.
// Общий стол (PLAN 4.199): окно — у того, кто открыл; владельцы участников видят его у себя и жмут кнопки сами
// («Всем» — смотрят и остальные; apps/shared-view.mjs).
// Правила отдельных игр вынесены в module/apps/tavern/{common,poker,gwent,games}.mjs.

import { resolveActor, asGM, userOwnsAny } from "../core/sockets.mjs";
import { postCard, esc } from "../util.mjs";
import { shareView, closeView, viewerContext, wireViewer, viewerClosed } from "./shared-view.mjs";
import { INN_TYPES, INN_SIZES, generateEstablishment, postEstablishmentToChat, saveEstablishmentJournal } from "./inn-generator.mjs";
import {
  TAVERN_GAMES, BANK_GAMES, HOARD_STAKE, TAVERN_STATUSES, coinStacks,
  isPlayableActor, actorKey, skillCheck, openTavernRulesJournal, turnLabel, phaseInfo, buildSeat
} from "./tavern/common.mjs";
import {
  pokerEval, comparePoker, buildPokerContext, rollPoker, togglePokerDie,
  rerollPoker, standPoker, togglePokerCheat, applyPokerCheatFace, showPoker
} from "./tavern/poker.mjs";
import { buildGwentContext, playGwentRound } from "./tavern/gwent.mjs";
import {
  buildArmwrestleContext, playArmwrestleRound,
  buildDrinkingContext, playDrinkingRound, playDrinkingSuddenCheck,
  buildHoardContext, playHoardRound,
  spectatorLimit, buildFilletContext, playFilletTurn, speedUpFillet, stopFillet,
  startBrawl
} from "./tavern/games.mjs";

export { TAVERN_GAMES, pokerEval, comparePoker };

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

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
  // Не `state`: в v14 это геттер ApplicationV2 (RENDER_STATES) — аудит R3 (V14-1)
  tavernState = {};
  log = [];
  innOpts = { typeKey: "auto", sizeKey: "medium", bigCity: false };
  innData = null;

  get cfg() { return TAVERN_GAMES[this.game]; }
  get active() { return this.players.filter(p => !p.out); }
  get locked() { return !!this.tavernState.started && !this.tavernState.done; }
  get bank() { return BANK_GAMES.includes(this.game); }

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

  #stake(p) { return this.game === "hoard" ? HOARD_STAKE : Math.max(0, Math.round(Number(p.bet) || 0)); }

  async #resetGame() {
    // Игра брошена до конца — ставки возвращаются ДО смены ID сессии, чтобы не разослать старое состояние под новой сессией
    if (this.tavernState.pot && !this.tavernState.settled) await this.#refund("Игра прервана — ставки вернулись.");
    this.session = foundry.utils.randomID();
    this.tavernState = {};
    this.log = [];
    this.players = this.players.slice(0, this.cfg.max || this.players.length).map(p => this.#fresh(p));
    for (const s of this.spectators) {
      s.minBet = 0;
      const base = Math.max(1, Number(s.baseLimit) || 1);
      if (s.bet > base) s.bet = base;
    }
  }

  /** Доступные актёры мира для быстрого выбора из списка (без уже сидящих). */
  #actorChoices(excludeKeys) {
    return (game.actors ?? [])
      .filter(a => isPlayableActor(a) && !excludeKeys.has(a.uuid))
      .map(a => ({ uuid: a.uuid, name: a.name, pc: a.type === "character" && a.hasPlayerOwner }))
      .sort((a, b) => Number(b.pc) - Number(a.pc) || a.name.localeCompare(b.name, "ru"));
  }

  async _prepareContext() {
    if (this.viewer) {
      const ctx = viewerContext(this);
      const canOwn = uuid => !!ctx.viewCanAct && (game.user.isGM || !!resolveActor(uuid)?.isOwner);
      const markSeat = s => {
        if (!s || typeof s !== "object") return s;
        const own = canOwn(s.uuid);
        const out = { ...s, canEditSeat: own };
        if (!own && Array.isArray(out.dice)) {
          out.canReroll = false;
          out.cheatOpen = false;
          out.dice = out.dice.map(d => ({ ...d, cls: String(d.cls ?? "").includes("idle") ? d.cls : `${d.cls ?? ""} idle`.trim() }));
        }
        return out;
      };
      for (const k of ["top", "bottom", "left", "right", "solo"]) {
        if (ctx[k]) ctx[k] = markSeat(ctx[k]);
      }
      for (const k of ["topRow", "bottomRow", "spectators", "fighters"]) {
        if (Array.isArray(ctx[k])) ctx[k] = ctx[k].map(markSeat);
      }
      return ctx;
    }
    const cfg = this.cfg;
    const st = this.tavernState;
    const key = this.game;
    const ready = this.players.length >= cfg.min && (!cfg.max || this.players.length <= cfg.max);
    const started = !!st.started;
    const locked = this.locked;
    const canAddMore = !locked && key !== "inn" && (!cfg.max || this.players.length < cfg.max);
    const seatedKeys = new Set(this.players.map(p => p.key || actorKey(p.uuid)));
    const specKeys = new Set(this.spectators.map(s => s.key || actorKey(s.uuid)));
    const allUsedKeys = new Set([...seatedKeys, ...specKeys]);

    const seat = p => ({
      ...buildSeat(p, { game: key, started, bank: this.bank, locked, stake: this.#stake(p) }),
      canEditSeat: true
    });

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
      phase: phaseInfo({ game: key, cfg, state: st, players: this.players, spectators: this.spectators, ready }),
      turnLabel: turnLabel(key, st),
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
      pokerBothActed: key === "poker" && this.active.length >= 2 && this.active.every(p => p.acted)
    };
    ctx.coins = coinStacks(ctx.pot);
    const players = this.players;

    if (key === "poker") Object.assign(ctx, buildPokerContext({ players, state: st, seat }));
    else if (key === "armwrestle") Object.assign(ctx, buildArmwrestleContext({ players, state: st, seat }));
    else if (key === "drinking") Object.assign(ctx, buildDrinkingContext({ players, state: st, seat, started, isGM: game.user.isGM }));
    else if (key === "hoard") Object.assign(ctx, buildHoardContext({ players, state: st, seat }));
    else if (key === "fillet") {
      Object.assign(ctx, buildFilletContext({
        players, spectators: this.spectators, state: st, seat, started, locked,
        spectatorChoices: !st.done ? this.#actorChoices(allUsedKeys) : []
      }));
      if (Array.isArray(ctx.spectators)) ctx.spectators = ctx.spectators.map(s => ({ ...s, canEditSeat: true }));
    } else if (key === "gwent") Object.assign(ctx, buildGwentContext({ players, state: st, seat }));
    else if (key === "brawl") {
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

  _onRender(context, options) {
    super._onRender(context, options);
    if (this.viewer) return wireViewer(this);
    context.showAll = this.showAll;
    shareView("tavern", this, {
      context: { ...context, isGM: false, canSuddenCheck: false }, showAll: this.showAll,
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
        if (!s || this.tavernState.done) return;
        const limit = spectatorLimit(s, this.tavernState);
        const minBet = this.tavernState.started ? (s.minBet ?? 0) : 0;
        const X = resolveActor(s.uuid);
        const walletMax = X?.system?.money ? Math.max(0, Number(X.system.money.crowns ?? 0)) : Infinity;
        const raw = Math.trunc(Number(el.value) || 0);
        const cap = Math.min(limit, walletMax);
        const clamped = Math.max(minBet, Math.min(cap, raw));
        if (raw < minBet) ui.notifications.info(`${s.name}: ставка уже сделана (${minBet} кр.) — снизить нельзя.`);
        else if (raw > limit) ui.notifications.info(`${s.name}: предел ставки — ${limit} кр. (Азартные игры${(this.tavernState.speed ?? 0) >= 2 ? " ×2" : ""}).`);
        else if (raw > walletMax) ui.notifications.info(`У ${s.name} в кошельке только ${walletMax} кр.`);
        s.bet = clamped;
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
    if (this.tavernState.done) return ui.notifications.warn("Партия завершена — нажмите «Заново».");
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
      const res = await asGM("tavernUpdate", { op: "crowns", uuid: p.uuid, delta: applied });
      return res?.ok ? { ok: true, applied, debt } : { ok: false, applied: 0, debt: 0 };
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
      const res = await asGM("tavernUpdate", { op: "sta", uuid, delta: -amount });
      return res?.ok ? { ok: true, sta } : { ok: false, sta };
    }
    return { ok: false, sta };
  }

  /** Повесить статус таверны (опьянение, тошнота, отравление) с поддержкой сокета ведущего. */
  async #status(actor, uuid, status) {
    if (!actor || !TAVERN_STATUSES.has(status) || actor.statuses?.has(status)) return;
    if (actor.isOwner) await actor.toggleStatusEffect(status, { active: true });
    else if (game.users.activeGM) await asGM("tavernUpdate", { op: "status", uuid, status });
  }

  /** Первый ход: ставки уходят в банк. null — нет прав, кошелька или не хватает крон (при сбое всё откатывается). */
  async #collect() {
    const st = this.tavernState;
    if (!this.bank) return [];
    for (const p of this.players) {
      const stake = this.#stake(p);
      if (!stake) continue;
      const X = resolveActor(p.uuid);
      if (!canRunTavernUpdate(game.user, game.user?.id, X)) {
        ui.notifications.warn(`Нет прав списать ставку у ${p.name} — партию со ставками должен вести ведущий или владелец всех участников.`);
        return null;
      }
      if (!X?.system?.money) {
        ui.notifications.warn(`У ${p.name} нет кошелька для ставки (${stake} крон).`);
        return null;
      }
      if ((X.system.money.crowns ?? 0) < stake) {
        ui.notifications.warn(`У ${p.name} нет ${stake} крон на ставку (в кошельке ${X.system.money.crowns ?? 0}).`);
        return null;
      }
    }
    const charged = [];
    st.pot = 0;
    let failedNote = "";
    for (const p of this.players) {
      const stake = this.#stake(p);
      p.paid = 0;
      if (!stake) continue;
      const res = await this.#pay(p, -stake);
      const actuallyPaid = res?.ok ? Math.abs(Number(res.applied) || 0) : 0;
      if (actuallyPaid > 0) charged.push({ player: p, amount: actuallyPaid });
      if (!res?.ok || res.debt > 0 || actuallyPaid < stake) {
        failedNote = res?.debt > 0 ? `${p.name} (не хватило ${res.debt} кр.)` : p.name;
        break;
      }
      p.paid = actuallyPaid;
      st.pot += actuallyPaid;
    }
    if (failedNote) {
      for (const { player, amount } of charged) {
        await this.#pay(player, amount);
        player.paid = 0;
      }
      st.pot = 0;
      ui.notifications.warn(`Ставку не удалось списать у ${failedNote} — списанные кроны возвращены, раунд не начат.`);
      return null;
    }
    const lines = [];
    if (st.pot) lines.push(`Ставки в банке: <b>${st.pot} крон</b> (${this.players.filter(p => p.paid).map(p => `${esc(p.name)} ${p.paid}`).join(", ")}).`);
    return lines;
  }

  /** Раздать банк: победителю всё, при ничьей — вернуть ставки. Драконий клад — каждому его монеты. */
  async #settle(winner) {
    const st = this.tavernState;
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
    this.tavernState.settled = true;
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
    if (this.tavernState.done && this.tavernState.pot && !this.tavernState.settled) {
      lines.push(...(await this.#settle(this.players.find(p => p.uuid === this.tavernState.winner) ?? null)));
    }
    this.log.push(...lines);
    const actor = resolveActor(this.players[0]?.uuid);
    await postCard(actor, `Таверна: ${this.cfg.label}`, lines.map(l => `<p>${l}</p>`).join(""),
      { icon: this.cfg.icon, rolls: rolls.length ? rolls : undefined });
    this.render();
  }

  /** Строки ставок первого хода — в начало карточки хода. */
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
    // Проверяем, что все участники живы в мире, ДО списания ставок и старта
    const missing = this.players.filter(p => !isPlayableActor(resolveActor(p.uuid)));
    if (missing.length) {
      return ui.notifications.warn(`Не найден актёр: ${missing.map(p => p.name).join(", ")} — уберите и добавьте заново.`);
    }
    const pay = (p, delta) => this.#pay(p, delta);
    const drainSta = (actor, uuid, amount) => this.#drainSta(actor, uuid, amount);
    const applyStatus = (actor, uuid, status) => this.#status(actor, uuid, status);

    const runners = {
      armwrestle: () => playArmwrestleRound({ players: this.players, state: this.tavernState, drainSta }),
      drinking: () => playDrinkingRound({ players: this.players, active: this.active, state: this.tavernState, applyStatus }),
      hoard: () => playHoardRound({ players: this.players, active: this.active, state: this.tavernState, applyStatus }),
      fillet: () => playFilletTurn({ players: this.players, spectators: this.spectators, state: this.tavernState, pay }),
      gwent: () => playGwentRound({ players: this.players, state: this.tavernState }),
      poker: () => rollPoker({ players: this.players, state: this.tavernState })
    };
    const run = runners[this.game];
    if (!run) return;
    let opening = [];
    if (!this.tavernState.started) {
      opening = await this.#collect();
      if (!opening) return;
      this.tavernState.started = true;
      // В «Драконьем кладе» куча всегда равна реально собранному банку (исключает выдачу несписанных крон)
      if (this.game === "hoard") {
        this.tavernState.pile = this.tavernState.pot ?? 0;
        for (const p of this.players) p.coins = 0;
      }
      // В «Филе» фиксируем нижнюю границу сделанных ставок зрителей (поднять можно, снять в процессе — нельзя)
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
        pay: (p, delta) => this.#pay(p, delta)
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

  static #onPokerCheat(event, target) {
    if (togglePokerCheat(this.players, this.tavernState, target.dataset.uuid)) this.render();
  }

  static async #onPokerCheatFace(event, target) {
    await this.#once(async () => {
      const res = applyPokerCheatFace(this.players, this.tavernState, target.dataset.uuid, target.dataset.die);
      if (res) await this.#post(res.lines);
    });
  }

  static async #onPokerShow() {
    const active = this.active;
    if (!game.user.isGM && !(active.length >= 2 && active.every(p => p.acted))) {
      return ui.notifications.warn("Дождитесь, пока все активные игроки перебросят или оставят кости.");
    }
    await this.#once(async () => {
      const res = showPoker(this.players, this.tavernState);
      if (res) await this.#post(res.lines);
    });
  }

  /* -------------------------------- Кулачный бой, справка, корчма -------------------------------- */

  static async #onBrawlStart() {
    const line = await startBrawl(this.players);
    if (!line) return;
    this.log.push(line);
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

function canRunTavernUpdate(user, userId, targetActor) {
  if (!user?.active || !targetActor) return false;
  if (user.isGM) return true;
  // Не-ГМ может менять кроны/Вын/статусы таверны ТОЛЬКО у актёра, которым сам владеет
  // (хост-окно ведущего выполняет все обновления локально как GM; подсунутый viewer не является доверенным хостом)
  return userOwnsAny(userId, targetActor);
}

/** Обработчик сокета `tavernUpdate` (вызывается из lazy-ui.mjs при code-splitting). */
export async function handleTavernUpdate(data, userId) {
  const user = game.users.get(userId);
  if (!user?.active || !data || typeof data !== "object") return null;
  const actor = resolveActor(data.uuid);
  if (!canRunTavernUpdate(user, userId, actor)) return null;
  if (!isPlayableActor(actor)) return null;
  if (data.op === "crowns") {
    const delta = Math.trunc(Number(data.delta) || 0);
    const maxDelta = user.isGM ? 10000 : 1000;
    if (!Number.isFinite(delta) || !delta || Math.abs(delta) > maxDelta || !actor.system.money) return null;
    const next = Math.max(0, Number(actor.system.money.crowns ?? 0) + delta);
    await actor.update({ "system.money.crowns": next });
    return { ok: true };
  }
  if (data.op === "sta") {
    const delta = Math.trunc(Number(data.delta) || 0);
    const maxDrain = user.isGM ? 10 : 5;
    if (!Number.isFinite(delta) || delta >= 0 || delta < -maxDrain || !actor.system.sta) return null;
    const next = Math.max(0, Number(actor.system.sta.value ?? 0) + delta);
    await actor.update({ "system.sta.value": next });
    return { ok: true };
  }
  if (data.op === "status") {
    if (!TAVERN_STATUSES.has(data.status) || actor.statuses?.has(data.status)) return null;
    await actor.toggleStatusEffect(data.status, { active: true });
    return { ok: true };
  }
  return null;
}
