// Окно «Расследования» («Журнал ведьмака», стр. 145–151): тайны мира, улики, участники и их Фокус.
// Ведущий правит тайну прямо в окне (сохраняется в настройку мира при каждом изменении поля); игрок видит
// открытые тайны и открытые улики, проверяет улики своим персонажем, берёт подсказку Дедукцией и спит.

import { CLUE_TYPES, MYSTERY_DIFFICULTY, OBFUSCATION, OBSTACLE_TYPES, OBSTACLES_PER_DAY, MYSTERY_PRESETS } from "../config/investigation.mjs";
import { SKILLS } from "../config/skills.mjs";
import {
  mysteries, saveMysteries, newMystery, newClue, focusOf, actingActor, evidenceCheck, deductionHint, obstacle,
  restFocus, setFocus, checkedToday, interrogationDuel, invQueued, presetMystery, deadlineLeft, joinMystery, solveMystery
} from "../investigation/investigation.mjs";
import { ensureRareCss } from "./lazy-ui.mjs";

// Срок дела считается по времени мира: открытое окно перерисовывается, когда время идёт (PLAN 4.357)
Hooks.on("updateWorldTime", () => {
  const app = foundry.applications.instances.get("vedmak-investigation");
  if (app?.rendered) app.render();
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
      solve: InvestigationApp.#onSolve
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/investigation.hbs", scrollable: [".inv-list", ".inv-body"] }
  };

  /** Открыть окно (одно на клиента). */
  static open(mysteryId = null) {
    const app = foundry.applications.instances.get("vedmak-investigation") ?? new InvestigationApp();
    if (mysteryId) app.selected = mysteryId;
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

  async _prepareContext() {
    const gm = game.user.isGM;
    const all = mysteries().filter(m => gm || m.visible);
    if (!all.some(m => m.id === this.selected)) this.selected = all[0]?.id ?? null;
    const m = all.find(x => x.id === this.selected) ?? null;
    const actor = actingActor();
    const ctx = {
      gm, actorName: actor?.name ?? "",
      list: all.map(x => ({ id: x.id, goal: x.goal, selected: x.id === this.selected, solved: x.solved, hidden: !x.visible,
        pct: x.complexity.max ? Math.round((1 - x.complexity.value / x.complexity.max) * 100) : 0 })),
      mystery: null
    };
    if (!m) return ctx;
    const clues = m.clues.filter(c => gm || c.revealed).map(c => ({
      description: "", reveal: "",
      ...c, typeLabel: CLUE_TYPES[c.type]?.label ?? c.type, example: CLUE_TYPES[c.type]?.example ?? "",
      skillsLabel: (CLUE_TYPES[c.type]?.skills ?? []).map(k => (k === "defining" ? "Магические познания" : SKILLS[k]?.label ?? k)).join(", "),
      canCheck: !c.found && !m.solved && !!actor && !checkedToday(c, actor.uuid),
      checkedToday: !c.found && !!actor && checkedToday(c, actor.uuid),
      interrogation: c.type === "interrogation" && !c.found && !m.solved
    }));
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
      ...m, clues, participants, linkedContract,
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
    ctx.difficulties = Object.fromEntries(Object.entries(MYSTERY_DIFFICULTY).map(([k, d]) => [k, `${d.label} (${d.complexity})`]));
    ctx.clueTypes = Object.fromEntries(Object.entries(CLUE_TYPES).map(([k, t]) => [k, t.label]));
    ctx.obfuscations = OBFUSCATION;
    ctx.presets = Object.entries(MYSTERY_PRESETS).map(([key, p]) => ({ key, label: p.label }));
    return ctx;
  }

  _onRender(context, options) {
    super._onRender(context, options);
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
    const id = target.closest("[data-clue-id]")?.dataset.clueId;
    const actor = actingActor();
    if (!actor) return ui.notifications.warn("Назначьте себе персонажа или выделите его токен.");
    // Проверяющий — участник расследования: помехи и Фокус считаются на него (участника добавляет ведущий)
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
    const content = `<div class="vedmak-roll-dialog">
      <div class="form-group"><label>Помеха</label><select name="kind">${Object.values(OBSTACLE_TYPES).map(t => `<option>${esc(t)}</option>`).join("")}</select></div>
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
}
