// Окно «Расследования» («Журнал ведьмака», стр. 145–151): тайны мира, улики, участники и их Фокус.
// Ведущий правит тайну прямо в окне (сохраняется в настройку мира при каждом изменении поля); игрок видит
// открытые тайны и открытые улики, проверяет улики своим персонажем, берёт подсказку Дедукцией и спит.

import { CLUE_TYPES, MYSTERY_DIFFICULTY, OBFUSCATION, OBSTACLE_TYPES, OBSTACLES_PER_DAY, MYSTERY_PRESETS } from "../config/investigation.mjs";
import { SKILLS } from "../config/skills.mjs";
import {
  mysteries, saveMysteries, newMystery, newClue, newSuspect, focusOf, actingActor, evidenceCheck, deductionHint, obstacle,
  restFocus, setFocus, checkedToday, interrogationDuel, invQueued, presetMystery, deadlineLeft, joinMystery, solveMystery,
  resetDailyTries, placeCluePin
} from "../investigation/investigation.mjs";
import { ensureRareCss } from "./lazy-ui.mjs";
import { normName, partyActors } from "../util.mjs";

// Срок дела считается по времени мира: открытое окно перерисовывается, когда время идёт (PLAN 4.357)
Hooks.on("updateWorldTime", () => {
  const app = foundry.applications.instances.get("vedmak-investigation");
  if (!app?.rendered) return;
  const active = document.activeElement;
  if (active && app.element?.contains(active) && active.matches?.("input, textarea, select")) return;
  app.render();
});
import { resolveActor } from "../core/sockets.mjs";
import { compareRu, esc } from "../util.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class InvestigationApp extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-investigation",
    classes: ["vedmak", "vedmak-dialog", "investigation-app"],
    window: { title: "Расследования", icon: "fa-solid fa-magnifying-glass", resizable: true },
    position: { width: 880, height: 720 },
    actions: {
      select: InvestigationApp.#onSelect,
      addMystery: InvestigationApp.#onAddMystery,
      deleteMystery: InvestigationApp.#onDeleteMystery,
      addClue: InvestigationApp.#onAddClue,
      deleteClue: InvestigationApp.#onDeleteClue,
      check: InvestigationApp.#onCheck,
      duel: InvestigationApp.#onDuel,
      hint: InvestigationApp.#onHint,
      obstacle: InvestigationApp.#onObstacle,
      addPlayers: InvestigationApp.#onAddPlayers,
      removeParticipant: InvestigationApp.#onRemoveParticipant,
      sleep: InvestigationApp.#onSleep,
      openContract: InvestigationApp.#onOpenContract,
      completeLinkedContract: InvestigationApp.#onCompleteLinkedContract,
      addHint: InvestigationApp.#onAddHint,
      deleteHint: InvestigationApp.#onDeleteHint,
      join: InvestigationApp.#onJoin,
      solve: InvestigationApp.#onSolve,
      setViewMode: InvestigationApp.#onSetViewMode,
      addSuspect: InvestigationApp.#onAddSuspect,
      deleteSuspect: InvestigationApp.#onDeleteSuspect,
      openSuspectActor: InvestigationApp.#onOpenSuspectActor,
      placePin: InvestigationApp.#onPlacePin,
      resetTries: InvestigationApp.#onResetTries,
      openBestiary: InvestigationApp.#onOpenBestiary,
      awardMystery: InvestigationApp.#onAwardMystery
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/investigation.hbs", scrollable: [".inv-list", ".inv-body"] }
  };

  /** Открыть окно (одно на клиента). Принимает id тайны или `{ mysteryId }`. */
  static open(mysteryId = null) {
    const app = foundry.applications.instances.get("vedmak-investigation") ?? new InvestigationApp();
    const id = typeof mysteryId === "object" && mysteryId !== null ? mysteryId.mysteryId : mysteryId;
    if (id) app.selected = id;
    // Стили окна — в редких (vedmak-rare.min.css): из Доски заказов окно открывалось без них (PLAN 4.357)
    ensureRareCss().then(() => app.render({ force: true }));
    return app;
  }

  /** Перерисовать открытое окно (настройка тайн изменилась, Фокус участника изменился). */
  static refresh() {
    const app = foundry.applications.instances.get("vedmak-investigation");
    if (app?.rendered) app.render();
  }

  selected = null;
  /** Режим отображения дела: "list" (список) | "board" (визуальная Доска расследования с красными нитями). */
  viewMode = "list";

  /** Построить интерактивную SVG-доску расследования с красными и золотыми нитями (PLAN 4.363). */
  #buildEvidenceBoard(m, visibleClues, visibleSuspects, gm) {
    const W = 800, H = 430;
    const cx = W / 2, cy = 195;
    const clueNodes = [];
    const cluePos = new Map();
    const nC = visibleClues.length;
    for (let i = 0; i < nC; i++) {
      const c = visibleClues[i];
      // Распределяем улики полукругом/дугой сверху и по бокам от центральной цели
      const angle = nC === 1 ? -Math.PI / 2 : (-Math.PI * 0.92 + (i / Math.max(1, nC - 1)) * (Math.PI * 0.84));
      const rx = 305, ry = 148;
      const x = Math.round(cx + rx * Math.cos(angle));
      const y = Math.round(cy + ry * Math.sin(angle));
      cluePos.set(c.id, { x, y });
      clueNodes.push({
        id: c.id,
        name: c.name.length > 22 ? `${c.name.slice(0, 21)}…` : c.name,
        fullName: c.name,
        x, y,
        found: !!c.found,
        damaged: !!c.damaged,
        keyClue: !!c.keyClue && (gm || !!c.found),
        redHerring: !!c.redHerring && (gm || !!c.found),
        hidden: !c.revealed,
        typeLabel: c.typeLabel,
        canCheck: c.canCheck || (gm && !c.found && !m.solved)
      });
    }
    const suspectNodes = [];
    const suspPos = new Map();
    const nS = visibleSuspects.length;
    for (let i = 0; i < nS; i++) {
      const s = visibleSuspects[i];
      const step = W / (nS + 1);
      const x = Math.round(step * (i + 1));
      const y = 374;
      suspPos.set(s.id, { x, y });
      suspectNodes.push({
        id: s.id,
        name: s.name.length > 20 ? `${s.name.slice(0, 19)}…` : s.name,
        fullName: s.name,
        x, y,
        status: s.status || "suspect",
        statusLabel: { prime: "Главный", suspect: "Версия", cleared: "Вне подозрений" }[s.status] ?? "Версия",
        hidden: !s.visible
      });
    }
    const threads = [];
    for (const c of visibleClues) {
      const p = cluePos.get(c.id);
      if (!p) continue;
      // Нить от разгаданной (не ложной) улики к Цели дела
      if (c.found && !c.redHerring) {
        threads.push({ x1: p.x, y1: p.y, x2: cx, y2: cy, kind: c.keyClue ? "gold" : "red" });
      }
      // Золотая пунктирная нить цепочки улик (A -> B)
      if (c.unlocksClueId && cluePos.has(c.unlocksClueId)) {
        const q = cluePos.get(c.unlocksClueId);
        threads.push({ x1: p.x, y1: p.y, x2: q.x, y2: q.y, kind: "chain" });
      }
      // Багровая нить связи улики с подозреваемым
      if (c.suspectId && suspPos.has(c.suspectId)) {
        const q = suspPos.get(c.suspectId);
        threads.push({ x1: p.x, y1: p.y, x2: q.x, y2: q.y, kind: "suspect" });
      }
    }
    return { width: W, height: H, cx, cy, goalShort: m.goal.length > 26 ? `${m.goal.slice(0, 25)}…` : m.goal, clueNodes, suspectNodes, threads };
  }

  async _prepareContext() {
    const gm = game.user.isGM;
    const all = mysteries().filter(m => gm || m.visible);
    if (!all.some(m => m.id === this.selected)) this.selected = all[0]?.id ?? null;
    const m = all.find(x => x.id === this.selected) ?? null;
    const actor = actingActor();
    const ctx = {
      gm, actorName: actor?.name ?? "",
      list: all.map(x => ({ id: x.id, goal: x.goal, selected: x.id === this.selected, solved: x.solved, hidden: !x.visible,
        pct: x.complexity?.max ? Math.round((1 - (x.complexity?.value ?? 0) / x.complexity.max) * 100) : 0 })),
      mystery: null
    };
    if (!m) return ctx;
    const suspectsAll = Array.isArray(m.suspects) ? m.suspects : [];
    const suspects = suspectsAll
      .map((s, idx) => ({
        ...s, idx,
        statusLabel: { prime: "Главный подозреваемый", suspect: "Подозреваемый", cleared: "Вне подозрений" }[s.status] ?? "Подозреваемый"
      }))
      .filter(s => gm || s.visible);
    const clueSelectOpts = m.clues.map(x => ({ id: x.id, name: x.name }));
    const suspectSelectOpts = suspectsAll.map(s => ({ id: s.id, name: s.name }));
    const clues = m.clues.filter(c => gm || c.revealed).map(c => ({
      description: "", unlocksClueId: "", suspectId: "",
      ...c,
      keyClue: Boolean(c.keyClue && (gm || c.found)),
      redHerring: Boolean(c.redHerring && (gm || c.found)),
      reveal: (gm || c.found) ? (c.reveal ?? "") : "",
      typeLabel: CLUE_TYPES[c.type]?.label ?? c.type, example: CLUE_TYPES[c.type]?.example ?? "",
      skillsLabel: (CLUE_TYPES[c.type]?.skills ?? []).map(k => (k === "defining" ? "Магические познания" : SKILLS[k]?.label ?? k)).join(", "),
      canCheck: !c.found && !m.solved && (gm || (!!actor && !checkedToday(c, actor.uuid))),
      checkedToday: !gm && !c.found && !!actor && checkedToday(c, actor.uuid),
      interrogation: c.type === "interrogation" && !c.found && !m.solved,
      unlockOptions: clueSelectOpts.filter(x => x.id !== c.id).map(x => ({ ...x, selected: x.id === c.unlocksClueId })),
      suspectOptions: suspectSelectOpts.map(s => ({ ...s, selected: s.id === c.suspectId })),
      showHerring: Boolean(c.redHerring && (gm || c.found))
    }));
    const board = this.#buildEvidenceBoard(m, clues, suspects, gm);
    const participants = m.participants.map(uuid => {
      const a = resolveActor(uuid);
      const f = focusOf(a);
      return a && f ? { uuid, name: a.name, img: a.img, value: f.value, max: f.max, pct: f.max ? Math.round(f.value / f.max * 100) : 0,
        owner: a.isOwner, empty: f.value <= 0 } : null;
    }).filter(Boolean);
    const rawContracts = (() => {
      try { return game.settings.get("vedmak", "contracts")?.list ?? []; } catch { return []; }
    })();
    const linkedRaw = rawContracts.find(c => (m.contractId && c.id === m.contractId) || c.mysteryId === m.id) ?? null;
    const linkedContract = linkedRaw && (gm || linkedRaw.visible) ? {
      id: linkedRaw.id,
      title: linkedRaw.title,
      status: linkedRaw.status,
      canComplete: gm && linkedRaw.status !== "done" && linkedRaw.status !== "failed"
    } : null;

    const startedAt = m.startedAt ?? m.log?.[0]?.t ?? 0;
    const day = t => Math.max(1, Math.floor((t - startedAt) / 86400) + 1);
    const deadline = deadlineLeft(m);
    ctx.mystery = {
      ...m, clues, suspects, board, participants, linkedContract,
      isBoardView: this.viewMode === "board",
      hasMonster: Boolean(m.monsterUuid || m.monsterName),
      // Подсказки: ведущему — все с правкой, игрокам — открытые; ход дела — свежие сверху
      hints: (m.hints ?? []).map((h, i) => ({ ...h, i })).filter(h => gm || h.revealed),
      log: [...(m.log ?? [])].reverse().slice(0, 40).map(e => ({ ...e, day: day(e.t) })),
      deadlineInfo: deadline, deadlineDays: deadline && !deadline.over ? Math.ceil(deadline.left / 86400) : "",
      ready: !m.solved && m.complexity.value <= 0,
      canJoin: !gm && !!actor && !m.solved && !m.participants.includes(actor.uuid) && !!focusOf(actor),
      complexityPct: m.complexity.max ? Math.round(m.complexity.value / m.complexity.max * 100) : 0,
      difficultyLabel: MYSTERY_DIFFICULTY[m.difficulty]?.label ?? "",
      obstaclesHint: OBSTACLES_PER_DAY[m.difficulty] ?? "",
      found: m.clues.filter(c => c.found).length
    };
    ctx.suspectStatuses = { suspect: "Подозреваемый", prime: "Главный подозреваемый", cleared: "Вне подозрений" };
    ctx.difficulties = Object.fromEntries(Object.entries(MYSTERY_DIFFICULTY).map(([k, d]) => [k, `${d.label} (${d.complexity})`]));
    ctx.clueTypes = Object.fromEntries(Object.entries(CLUE_TYPES).map(([k, t]) => [k, t.label]));
    ctx.obfuscations = OBFUSCATION;
    ctx.presets = Object.entries(MYSTERY_PRESETS).map(([key, p]) => ({ key, label: p.label }));
    return ctx;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    if (!game.user.isGM) return;
    // Правка ведущего — поле за полем: путь в тайне (data-field) или в улике (data-clue + data-field)
    for (const el of this.element.querySelectorAll("[data-field]")) {
      el.addEventListener("change", () => this.#saveField(el));
    }
    for (const el of this.element.querySelectorAll("input.focus-input")) {
      el.addEventListener("change", () => InvestigationApp.focusInput(el));
    }
    // Срок в днях от сегодняшнего дня мира
    this.element.querySelector("input[data-deadline-days]")?.addEventListener("change", ev => {
      const days = Number(ev.currentTarget.value);
      this.#mutate(m => { m.deadlineAt = days > 0 ? (game.time?.worldTime ?? 0) + days * 86400 : null; });
    });
  }

  async #saveField(el) {
    if (!game.user.isGM) return;
    const selectedId = this.selected;
    const clueId = el.dataset.clue;
    const field = el.dataset.field;
    let value = el.type === "checkbox" ? el.checked : el.value;
    if (el.dataset.number !== undefined) value = Math.max(0, Number(value) || 0);
    let solvedLinkedContract = null;
    let solvedGoal = "";
    await invQueued(async () => {
      const list = mysteries();
      const m = list.find(x => x.id === selectedId);
      if (!m) return;
      const wasSolved = Boolean(m.solved);
      const target = clueId ? m.clues.find(c => c.id === clueId) : m;
      if (!target) return;
      foundry.utils.setProperty(target, field, value);
      // Смена сложности — новая Сложность (пока тайну не начали разгадывать)
      if (field === "difficulty" && m.complexity.value === m.complexity.max) {
        const c = MYSTERY_DIFFICULTY[value]?.complexity ?? m.complexity.max;
        m.complexity = { value: c, max: c };
      }
      if (field === "complexity.max") m.complexity.value = Math.min(m.complexity.value, m.complexity.max);
      await saveMysteries(list);
      if (!clueId && field === "solved" && value === true && !wasSolved) {
        const rawContracts = (() => {
          try { return game.settings.get("vedmak", "contracts")?.list ?? []; } catch { return []; }
        })();
        const linked = rawContracts.find(c => (m.contractId && c.id === m.contractId) || c.mysteryId === m.id) ?? null;
        if (linked && linked.status !== "done" && linked.status !== "failed") {
          solvedLinkedContract = linked;
          solvedGoal = m.goal;
        }
      }
    });
    if (solvedLinkedContract) await InvestigationApp.linkedContractNotice(solvedGoal, solvedLinkedContract);
  }

  /** Тайна раскрыта, а связанный заказ на Доске ещё открыт — шёпот ведущему с кнопками сдачи. */
  static async linkedContractNotice(solvedGoal, solvedLinkedContract) {
    ui.notifications?.info?.(`Тайна «${solvedGoal}» раскрыта! Связанный заказ «${solvedLinkedContract.title}» готов к сдаче.`);
    await ChatMessage.create({
      speaker: { alias: "Расследования" },
      whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
      content: `<div class="vedmak-card vd-pulse-card">
        <header class="card-head">
          <span class="card-glyph"><i class="fa-solid fa-magnifying-glass"></i></span>
          <div class="card-ident">
            <span class="card-name">Тайна раскрыта</span>
            <span class="card-sub">${esc(solvedGoal)}</span>
          </div>
        </header>
        <div class="card-body">
          <p>Связанный заказ «<b>${esc(solvedLinkedContract.title)}</b>» ещё открыт на Доске заказов.</p>
          <div class="vd-chat-acts">
            <button type="button" class="vd-chat-btn" data-vedmak="completeLinkedContract" data-contract-id="${esc(solvedLinkedContract.id)}">Сдать заказ и выдать награду</button>
            <button type="button" class="vd-chat-btn" data-vedmak="pulseOpenContract" data-contract-id="${esc(solvedLinkedContract.id)}">Открыть заказ</button>
          </div>
        </div>
      </div>`
    });
  }

  async #mutate(fn) {
    if (!game.user.isGM) return;
    const selectedId = this.selected;
    await invQueued(async () => {
      const list = mysteries();
      const m = list.find(x => x.id === selectedId);
      if (!m) return;
      fn(m, list);
      await saveMysteries(list);
    });
  }

  static #onSelect(event, target) {
    this.selected = target.dataset.id;
    this.render();
  }

  static async #onAddMystery(event, target) {
    if (!game.user.isGM) return;
    // Заготовка — кнопкой рядом с «Новой тайной» (data-preset); без неё — пустое дело
    const preset = target?.dataset?.preset ?? "";
    await invQueued(async () => {
      const list = mysteries();
      const m = preset ? presetMystery(preset) : newMystery();
      list.push(m);
      this.selected = m.id;
      await saveMysteries(list);
    });
  }

  static async #onDeleteMystery() {
    if (!game.user.isGM) return;
    const m = mysteries().find(x => x.id === this.selected);
    if (!m) return;
    const ok = await foundry.applications.api.DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: "Удалить тайну" }, content: `<p>Удалить «${esc(m.goal)}» со всеми уликами?</p>`, rejectClose: false
    });
    if (!ok) return;
    const delId = m.id;
    await invQueued(async () => {
      await saveMysteries(mysteries().filter(x => x.id !== delId));
    });
    if (this.selected === delId) this.selected = null;
  }

  static async #onAddClue() {
    if (!game.user.isGM) return;
    await this.#mutate(m => m.clues.push(newClue()));
  }

  static async #onDeleteClue(event, target) {
    if (!game.user.isGM) return;
    const id = target.closest("[data-clue-id]")?.dataset.clueId;
    await this.#mutate(m => { m.clues = m.clues.filter(c => c.id !== id); });
  }

  static async #onCheck(event, target) {
    const id = target.dataset.clueId || target.closest("[data-clue-id]")?.dataset.clueId;
    if (!id) return;
    let actor = actingActor();
    // Ведущий может проверить улику за любого участника расследования или героя партии!
    if (!actor && game.user.isGM) {
      const m = mysteries().find(x => x.id === this.selected);
      const pool = (m?.participants ?? []).map(u => resolveActor(u)).filter(a => a?.type === "character");
      const candidates = pool.length ? pool : partyActors();
      if (candidates.length === 1) {
        actor = candidates[0];
      } else if (candidates.length > 1) {
        const pickedUuid = await foundry.applications.api.DialogV2.prompt({
          window: { title: "Кто проверяет улику?", icon: "fa-solid fa-magnifying-glass" },
          classes: ["vedmak", "vedmak-dialog"],
          content: `<div class="form-group"><label>Персонаж</label><select name="actorUuid">${candidates.map(a => `<option value="${esc(a.uuid)}">${esc(a.name)}</option>`).join("")}</select></div>`,
          ok: { label: "Выбрать", callback: (_e, b) => b.form.elements.actorUuid?.value },
          rejectClose: false
        });
        if (!pickedUuid) return;
        actor = resolveActor(pickedUuid);
      }
    }
    if (!actor) return ui.notifications.warn("Назначьте себе персонажа или выделите его токен.");
    await evidenceCheck(actor, this.selected, id);
  }

  static async #onDuel(event, target) {
    if (!game.user.isGM) return;
    await interrogationDuel(this.selected, target.closest("[data-clue-id]")?.dataset.clueId);
  }

  static async #onHint() {
    const actor = actingActor();
    if (!actor) return ui.notifications.warn("Назначьте себе персонажа или выделите его токен.");
    await deductionHint(actor, this.selected);
  }

  static async #onObstacle() {
    if (!game.user.isGM) return;
    const m = mysteries().find(x => x.id === this.selected);
    if (!m?.participants.length) return ui.notifications.warn("Сначала добавьте участников расследования.");
    const people = m.participants.map(u => resolveActor(u)).filter(Boolean);
    const skills = Object.entries(SKILLS).sort((a, b) => compareRu(a[1].label, b[1].label));
    const obsList = Object.values(OBSTACLE_TYPES);
    const rndObs = obsList[Math.floor(Math.random() * obsList.length)];
    const content = `<div class="vedmak-roll-dialog">
      <div class="form-group"><label>Помеха (выбрана случайно — можно сменить)</label><select name="kind">${obsList.map(t => `<option${t === rndObs ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></div>
      <div class="form-group"><label>Кто справляется</label><select name="actor">${people.map(a => `<option value="${a.uuid}">${esc(a.name)}</option>`).join("")}</select></div>
      <div class="form-group"><label>Навык</label><select name="skill">${skills.map(([k, s]) => `<option value="${k}" ${k === "deduction" ? "selected" : ""}>${esc(s.label)}</option>`).join("")}</select></div>
      <div class="form-group"><label>СЛ</label><input type="number" name="dc" value="14" min="1"></div>
      <p class="hint">Успех — все участники −2 Фокуса, провал — −(1d6 + 2), критический провал — бросавший ещё −3. За день: ${esc(OBSTACLES_PER_DAY[m.difficulty] ?? "")}.</p>
    </div>`;
    const cfg = await foundry.applications.api.DialogV2.wait({
      window: { title: "Помеха расследованию" }, classes: ["vedmak", "vedmak-dialog"], content,
      buttons: [{ action: "ok", label: "Бросить", default: true, callback: (e, b) => {
        const f = b.form.elements;
        return { kind: f.kind.value.split(":")[0], actor: resolveActor(f.actor.value), skill: f.skill.value, dc: Number(f.dc.value) || 14 };
      } }, { action: "cancel", label: "Отмена" }],
      rejectClose: false
    });
    if (!cfg || cfg === "cancel") return;
    await obstacle(this.selected, cfg);
  }

  static async #onAddPlayers() {
    if (!game.user.isGM) return;
    const chars = game.users.filter(u => !u.isGM && u.character).map(u => u.character.uuid);
    const tokens = (canvas?.tokens?.controlled ?? []).map(t => t.actor).filter(a => a?.type === "character").map(a => a.uuid);
    await this.#mutate(m => { m.participants = [...new Set([...m.participants, ...chars, ...tokens])]; });
  }

  static async #onRemoveParticipant(event, target) {
    if (!game.user.isGM) return;
    const uuid = target.closest("[data-uuid]")?.dataset.uuid;
    await this.#mutate(m => { m.participants = m.participants.filter(u => u !== uuid); });
  }

  static async #onSleep(event, target) {
    const actor = resolveActor(target.closest("[data-uuid]")?.dataset.uuid);
    if (actor?.isOwner) await restFocus(actor);
  }

  static #onOpenContract(event, target) {
    const id = target.dataset.contractId;
    if (id) game.vedmak?.contracts?.open?.({ contractId: id });
  }

  static async #onCompleteLinkedContract(event, target) {
    if (!game.user.isGM) return;
    const id = target.dataset.contractId;
    if (!id) return;
    const { ContractBoardApp } = await import("./contract-board.mjs");
    await ContractBoardApp.promptComplete(id);
    this.render();
  }

  static async #onAddHint() {
    await this.#mutate(m => { m.hints = [...(m.hints ?? []), { id: foundry.utils.randomID(), text: "", revealed: false }]; });
  }

  static async #onDeleteHint(event, target) {
    const id = target.closest("[data-hint-id]")?.dataset.hintId;
    await this.#mutate(m => { m.hints = (m.hints ?? []).filter(h => h.id !== id); });
  }

  static async #onJoin() {
    await joinMystery(actingActor(), this.selected);
  }

  static async #onSolve() {
    const id = this.selected;
    const card = await solveMystery(id);
    if (!card) return;
    const m = mysteries().find(x => x.id === id);
    const raw = (() => { try { return game.settings.get("vedmak", "contracts")?.list ?? []; } catch { return []; } })();
    const linked = m && raw.find(c => (m.contractId && c.id === m.contractId) || c.mysteryId === m.id);
    if (linked && linked.status !== "done" && linked.status !== "failed") await InvestigationApp.linkedContractNotice(m.goal, linked);
  }

  /** Ведущий правит Фокус участника числом. */
  static async focusInput(el) {
    const actor = resolveActor(el.closest("[data-uuid]")?.dataset.uuid);
    if (actor && game.user.isGM) await setFocus(actor, el.value);
  }

  static #onSetViewMode(_ev, target) {
    const mode = target.dataset.mode === "board" ? "board" : "list";
    if (this.viewMode === mode) return;
    this.viewMode = mode;
    this.render();
  }

  static async #onAddSuspect() {
    if (!game.user.isGM) return;
    const tok = canvas?.tokens?.controlled?.[0]?.actor ?? null;
    await this.#mutate(m => {
      m.suspects = [...(m.suspects ?? []), newSuspect(tok ? { name: tok.name, actorUuid: tok.uuid, img: tok.img } : {})];
    });
  }

  static async #onDeleteSuspect(_ev, target) {
    if (!game.user.isGM) return;
    const sid = target.dataset.suspectId || target.closest("[data-suspect-id]")?.dataset.suspectId;
    await this.#mutate(m => {
      m.suspects = (m.suspects ?? []).filter(s => s.id !== sid);
      for (const c of m.clues ?? []) if (c.suspectId === sid) c.suspectId = "";
    });
  }

  static async #onOpenSuspectActor(_ev, target) {
    const uuid = target.dataset.uuid;
    if (!uuid) return;
    (await fromUuid(uuid).catch(() => null))?.sheet?.render(true);
  }

  static async #onPlacePin(_ev, target) {
    const clueId = target.dataset.clueId || target.closest("[data-clue-id]")?.dataset.clueId;
    if (clueId) await placeCluePin(this.selected, clueId);
  }

  static async #onResetTries() {
    if (!game.user.isGM || !this.selected) return;
    await resetDailyTries(this.selected);
    ui.notifications.info("Суточные попытки проверки улик сброшены.");
  }

  static async #onOpenBestiary() {
    const m = mysteries().find(x => x.id === this.selected);
    if (!m) return;
    if (game.user.isGM && m.monsterUuid) {
      const doc = await fromUuid(m.monsterUuid).catch(() => null);
      if (doc?.type === "monster") await game.vedmak?.bestiary?.unlock?.(doc, "witcher");
    }
    game.vedmak?.bestiary?.open?.({ key: m.monsterName || "" });
  }

  static async #onAwardMystery() {
    if (!game.user.isGM) return;
    const m = mysteries().find(x => x.id === this.selected);
    if (!m) return;
    const heroes = (m.participants ?? []).map(u => resolveActor(u)).filter(a => a?.type === "character");
    const targets = heroes.length ? heroes : partyActors();
    if (!targets.length) return ui.notifications.warn("Нет героев для выдачи О.У.");
    const ip = await foundry.applications.api.DialogV2.prompt({
      window: { title: `О.У. за дело: ${m.goal}`, icon: "fa-solid fa-star" },
      classes: ["vedmak", "vedmak-dialog"],
      content: `<div class="form-group"><label>Очков улучшений каждому (${targets.length} гер.)</label><input type="number" name="ip" value="2" min="1" max="20" autofocus></div>`,
      ok: { label: "Выдать", callback: (_e, b) => Math.max(1, Math.floor(Number(b.form.elements.ip?.value) || 2)) },
      rejectClose: false
    });
    if (!ip) return;
    await game.vedmak?.gmScreen?.grantPartyReward?.(targets, { ip, reason: `Расследование: ${m.goal}` });
  }
}

/** Открыть дело и (опционально) запустить проверку конкретной улики по названию/ID (для инлайн-тега `[[/clue]]`). */
export async function openClueByRef(mysteryRef, clueRef = "") {
  const all = mysteries().filter(m => game.user.isGM || m.visible);
  const mq = normName(mysteryRef);
  const m = all.find(x => x.id === mysteryRef || normName(x.goal) === mq)
    ?? all.find(x => normName(x.goal).includes(mq));
  if (!m) {
    ui.notifications.warn(`Дело «${mysteryRef}» не найдено.`);
    return InvestigationApp.open();
  }
  const app = InvestigationApp.open(m.id);
  if (clueRef) {
    const cq = normName(clueRef);
    const clue = (m.clues ?? []).find(c => (game.user.isGM || c.revealed) && (c.id === clueRef || normName(c.name) === cq || normName(c.name).includes(cq)));
    if (clue && !clue.found) {
      const actor = actingActor();
      if (actor) await evidenceCheck(actor, m.id, clue.id);
    }
  }
  return app;
}
