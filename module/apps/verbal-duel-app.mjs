// Общий трекер словесной дуэли (ApplicationV2, PLAN 4.366):
// шкалы Решительности участников рядом, парные модификаторы (duelMods.vs), усталость/узы,
// компактный журнал обменов из чата, быстрые кнопки атаки/защиты и кнопка ведущего «Завершить дуэль для всех».

import { esc, signed, partyActors, compareRu, refuse } from "../util.mjs";
import { displayActorName } from "../combat/common.mjs";
import { resolveActor } from "../core/sockets.mjs";
import {
  activeVerbalGroups, pairKey, currentResolve, setDuelResolve, resetDuel
} from "../combat/verbal/common.mjs";
import { activeDuelPills } from "../combat/verbal/overhaul.mjs";
import { verbalAction } from "../combat/verbal/core.mjs";
import { voEnabled } from "../config/verbal-overhaul-core.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

/** Найти читаемое имя актёра по pairKey (UUID с точками, заменёнными на «_»). */
function resolvePairName(pk, knownByPairKey, gm = Boolean(game.user?.isGM)) {
  if (knownByPairKey.has(pk)) return knownByPairKey.get(pk);
  const direct = resolveActor(pk.replaceAll("_", "."));
  if (direct?.name) return displayActorName(direct, { forGM: gm, token: direct.token });
  for (const a of game.actors ?? []) {
    if (pairKey(a) === pk) return displayActorName(a, { forGM: gm, token: a.token });
  }
  for (const t of canvas?.tokens?.placeables ?? []) {
    if (t.actor && pairKey(t.actor) === pk) return displayActorName(t.actor, { forGM: gm, token: t.document });
  }
  return "цель";
}

/** Разобрать парные модификаторы `duelMods.vs` актёра в читаемые строки. */
function collectPairMods(actor, knownByPairKey) {
  const vs = actor.getFlag("vedmak", "duelMods")?.vs ?? {};
  const out = [];
  for (const [pk, m] of Object.entries(vs)) {
    if (!m || typeof m !== "object") continue;
    const parts = [];
    if (m.friendlyAtk) parts.push(`дружел. ${signed(m.friendlyAtk)}`);
    if (m.antagAtk) parts.push(`вражд. ${signed(m.antagAtk)}`);
    if (m.dressPenalty) parts.push(`вид цели ${signed(m.dressPenalty)}`);
    if (m.study) parts.push(`изучение ${signed(m.study)}`);
    if (m.bribe) parts.push(`подкуп ${signed(m.bribe)}`);
    if (m.introMod) parts.push(`представление ${signed(m.introMod)}`);
    if (!parts.length) continue;
    out.push({ targetName: resolvePairName(pk, knownByPairKey), text: parts.join(" · ") });
  }
  return out;
}

/** Разобрать постоянные узы `verbalBonds` актёра. */
function collectBonds(actor, knownByPairKey) {
  const bonds = actor.getFlag("vedmak", "verbalBonds") ?? {};
  const out = [];
  for (const [pk, b] of Object.entries(bonds)) {
    if (!b || typeof b !== "object") continue;
    const parts = [];
    if (b.romance) parts.push(`${b.romance > 0 ? "Роман" : "Разрыв"} ${signed(b.romance)}`);
    if (b.tortureIntim) parts.push(`Пытка (Запуг.) ${signed(b.tortureIntim)}`);
    if (b.tortureEmp) parts.push(`Пытка (Эмп.) ${signed(b.tortureEmp)}`);
    if (!parts.length) continue;
    out.push({ targetName: resolvePairName(pk, knownByPairKey), text: parts.join(" · ") });
  }
  return out;
}

/** Собрать недавние записи словесных обменов из чата (`flags.vedmak.verbal`). */
function recentVerbalLog(limit = 12) {
  const msgs = game.messages?.contents ?? [];
  const entries = [];
  for (let i = msgs.length - 1; i >= 0 && entries.length < limit; i--) {
    const msg = msgs[i];
    const v = msg?.flags?.vedmak?.verbal;
    if (!v || typeof v !== "object") continue;
    if (!msg.visible) continue;
    const time = msg.timestamp
      ? new Date(msg.timestamp).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
      : "";
    if (v.kind === "outcome") {
      const atkName = v.attacker?.name || msg.speaker?.alias || "—";
      const defName = v.defender?.name || "—";
      let tone = "muted";
      let result = "Ничья";
      if (v.allySupport) {
        tone = v.hit ? "ok" : "muted";
        result = v.hit ? `Поддержка +${v.heal?.amount ?? 0} Реш.` : "Поддержка не удалась";
      } else if (v.stalemate) {
        tone = "amber";
        result = "Пат";
      } else if (v.hit) {
        tone = "danger";
        const lossAmt = v.loss?.amount ? ` (−${v.loss.amount} Реш.)` : "";
        result = `Успех${lossAmt}`;
      } else {
        tone = "ok";
        const lossAmt = v.loss?.amount ? ` (−${v.loss.amount} Реш.)` : "";
        result = `Отражено${lossAmt}`;
      }
      entries.push({
        id: msg.id,
        time,
        who: `${atkName} → ${defName}`,
        action: v.attack?.label || v.label || "Словесный обмен",
        score: `${v.attack?.total ?? "?"} / ${v.total ?? "?"}`,
        result,
        tone
      });
    } else if (v.kind === "attack") {
      const atkName = v.attacker?.name || msg.speaker?.alias || "—";
      const tgtNames = Array.isArray(v.targets) && v.targets.length
        ? ` → ${v.targets.map(t => t.name).filter(Boolean).join(", ")}`
        : "";
      entries.push({
        id: msg.id,
        time,
        who: `${atkName}${tgtNames}`,
        action: v.label || "Словесное действие",
        score: String(v.total ?? "—"),
        result: v.isTool ? "Приём" : (v.inCombat ? "В бою" : "Атака"),
        tone: "gold"
      });
    }
  }
  return entries;
}

/** Проверить, есть ли у актёра активные флаги словесной дуэли. */
function hasActiveDuelState(actor) {
  if (!actor) return false;
  if (actor.getFlag("vedmak", "duelResolve") !== undefined) return true;
  const mods = actor.getFlag("vedmak", "duelMods");
  if (mods && Object.keys(mods).length) return true;
  const stacks = actor.getFlag("vedmak", "duelStacks");
  if (stacks && Object.keys(stacks).length) return true;
  return false;
}

export class VerbalDuelApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-verbal-duel",
    classes: ["vedmak", "vd-vduel-win"],
    window: { title: "Словесная дуэль", icon: "fa-solid fa-comments", resizable: true },
    position: { width: 880, height: 640 },
    actions: {
      addSelected: VerbalDuelApp.#onAddSelected,
      addParty: VerbalDuelApp.#onAddParty,
      addFromChat: VerbalDuelApp.#onAddFromChat,
      addActor: VerbalDuelApp.#onAddActor,
      removeParticipant: VerbalDuelApp.#onRemoveParticipant,
      openSheet: VerbalDuelApp.#onOpenSheet,
      adjustResolve: VerbalDuelApp.#onAdjustResolve,
      resetOne: VerbalDuelApp.#onResetOne,
      quickVerbal: VerbalDuelApp.#onQuickVerbal,
      resetAll: VerbalDuelApp.#onResetAll
    }
  };

  static PARTS = {
    body: {
      template: "systems/vedmak/templates/apps/verbal-duel.hbs",
      scrollable: [".vd-vduel-grid", ".vd-vduel-log"]
    }
  };

  /** Отслеживаемые UUID актёров (или Actor синтетических токенов). */
  participantUuids = new Set();
  #initialized = false;
  #hookIds = [];
  #refreshTimer = null;

  /** Автоматически собрать начальный состав участников (выделенные → активные в дуэли/чате → отряд). */
  seedParticipants(actors = []) {
    for (const a of actors) {
      if (a?.uuid) this.participantUuids.add(a.uuid);
    }
    if (this.participantUuids.size > 0) return;

    // 1. Выделенные токены сцены
    for (const t of canvas?.tokens?.controlled ?? []) {
      if (t.actor?.uuid && t.actor.system?.derived) this.participantUuids.add(t.actor.uuid);
    }
    // 2. Актёры на сцене или в активном бою с активными флагами дуэли
    for (const cb of game.combats?.active?.combatants ?? []) {
      if (cb.actor?.uuid && hasActiveDuelState(cb.actor)) this.participantUuids.add(cb.actor.uuid);
    }
    for (const t of canvas?.tokens?.placeables ?? []) {
      if (t.actor?.uuid && hasActiveDuelState(t.actor)) this.participantUuids.add(t.actor.uuid);
    }
    for (const a of game.actors ?? []) {
      if (a.type === "character" && hasActiveDuelState(a)) this.participantUuids.add(a.uuid);
    }
    // 3. Недавние участники из словесных карточек чата
    this.#importFromChat(15);
    // 4. Если всё ещё меньше 2 участников — добавить героев отряда
    if (this.participantUuids.size < 2) {
      for (const h of partyActors()) {
        if (h?.uuid) this.participantUuids.add(h.uuid);
      }
    }
  }

  #importFromChat(limit = 20) {
    const msgs = game.messages?.contents ?? [];
    let added = 0;
    for (let i = msgs.length - 1; i >= 0 && i >= msgs.length - limit; i--) {
      const v = msgs[i]?.flags?.vedmak?.verbal;
      if (!v) continue;
      const refs = [v.attacker, v.defender, ...(Array.isArray(v.targets) ? v.targets : [])].filter(Boolean);
      for (const r of refs) {
        const a = resolveActor(r.tokenUuid) ?? resolveActor(r.actorUuid);
        if (a?.uuid && !this.participantUuids.has(a.uuid)) {
          this.participantUuids.add(a.uuid);
          added++;
        }
      }
    }
    return added;
  }

  #resolveParticipants() {
    const actors = [];
    const seen = new Set();
    for (const uuid of [...this.participantUuids]) {
      const a = resolveActor(uuid);
      if (!a || !a.system?.derived) {
        this.participantUuids.delete(uuid);
        continue;
      }
      if (!game.user?.isGM && !a.testUserPermission(game.user, "OBSERVER")) continue;
      if (seen.has(a.uuid)) continue;
      seen.add(a.uuid);
      actors.push(a);
    }
    return actors;
  }

  #bindLiveHooks() {
    if (this.#hookIds.length || typeof Hooks?.on !== "function") return;
    const schedule = () => {
      if (!this.rendered) return;
      clearTimeout(this.#refreshTimer);
      this.#refreshTimer = setTimeout(() => {
        this.#refreshTimer = null;
        if (this.rendered) this.render();
      }, 60);
    };
    const onActor = actor => {
      if (actor?.uuid && this.participantUuids.has(actor.uuid)) schedule();
    };
    const onChat = msg => {
      if (!msg?.visible) return;
      const v = msg?.flags?.vedmak?.verbal;
      if (!v) return;
      const gm = Boolean(game.user?.isGM);
      // Автоматически подхватываем новых участников свежей словесной карточки
      for (const r of [v.attacker, v.defender].filter(Boolean)) {
        const a = resolveActor(r.tokenUuid) ?? resolveActor(r.actorUuid);
        if (a?.uuid && (gm || a.testUserPermission(game.user, "OBSERVER"))) this.participantUuids.add(a.uuid);
      }
      schedule();
    };
    this.#hookIds = [
      ["updateActor", Hooks.on("updateActor", onActor)],
      ["createChatMessage", Hooks.on("createChatMessage", onChat)],
      ["updateChatMessage", Hooks.on("updateChatMessage", onChat)]
    ];
  }

  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    this.#bindLiveHooks();
  }

  _onClose(options) {
    clearTimeout(this.#refreshTimer);
    this.#refreshTimer = null;
    for (const [ev, id] of this.#hookIds) Hooks.off(ev, id);
    this.#hookIds = [];
    return super._onClose?.(options);
  }

  async _prepareContext() {
    if (!this.#initialized) {
      this.#initialized = true;
      this.seedParticipants();
    }
    const gm = Boolean(game.user?.isGM);
    const voOn = voEnabled();
    const actors = this.#resolveParticipants();
    const knownByPairKey = new Map(actors.map(a => [pairKey(a), displayActorName(a, { forGM: gm, token: a.token })]));

    // Быстрые кнопки атак и защит из активного набора (Корник или Переработка)
    const groups = activeVerbalGroups();
    const attackActions = groups
      .filter(g => ["empathic", "friendly", "antagonistic"].includes(g.key))
      .flatMap(g => g.actions.slice(0, 3).map(a => ({ key: a.key, label: a.label, hostile: g.key === "antagonistic" })));
    const defenseActions = (groups.find(g => g.key === "defense")?.actions ?? [])
      .map(a => ({ key: a.key, label: a.label }));

    const participants = actors.map(actor => {
      const res = currentResolve(actor);
      const pct = res.max ? Math.round(Math.max(0, Math.min(1, res.value / res.max)) * 100) : 0;
      const canAct = gm || actor.isOwner;
      return {
        uuid: actor.uuid,
        name: displayActorName(actor, { forGM: gm, token: actor.token }),
        img: actor.img || "icons/svg/mystery-man.svg",
        isCharacter: actor.type === "character",
        canAct,
        canRemove: gm || actor.isOwner,
        resolve: { ...res, pct, broken: res.value <= 0 },
        pills: activeDuelPills(actor),
        pairMods: collectPairMods(actor, knownByPairKey),
        bonds: collectBonds(actor, knownByPairKey),
        attacks: canAct ? attackActions : [],
        defenses: canAct ? defenseActions : []
      };
    });

    return {
      gm,
      voOn,
      participants,
      hasParticipants: participants.length > 0,
      log: recentVerbalLog(12)
    };
  }

  static #onAddSelected() {
    const tokens = canvas?.tokens?.controlled ?? [];
    if (!tokens.length) return ui.notifications.warn("Выделите один или несколько токенов на сцене.");
    const gm = Boolean(game.user?.isGM);
    let added = 0;
    for (const t of tokens) {
      const a = t.actor;
      if (a?.uuid && a.system?.derived && (gm || a.testUserPermission(game.user, "OBSERVER")) && !this.participantUuids.has(a.uuid)) {
        this.participantUuids.add(a.uuid);
        added++;
      }
    }
    if (!added) ui.notifications.info("Все доступные выделенные токены уже в трекере.");
    this.render();
  }

  static #onAddParty() {
    let added = 0;
    for (const h of partyActors()) {
      if (h?.uuid && !this.participantUuids.has(h.uuid)) {
        this.participantUuids.add(h.uuid);
        added++;
      }
    }
    if (!added) ui.notifications.info("Все герои отряда уже добавлены.");
    this.render();
  }

  static #onAddFromChat() {
    const added = this.#importFromChat(25);
    if (!added) ui.notifications.info("Новых участников в недавних словесных карточках чата не найдено.");
    this.render();
  }

  static async #onAddActor() {
    const gm = Boolean(game.user?.isGM);
    const pool = [];
    const seen = new Set(this.participantUuids);
    for (const t of canvas?.tokens?.placeables ?? []) {
      const a = t.actor;
      if (!a?.uuid || !a.system?.derived || seen.has(a.uuid)) continue;
      if (!gm && !a.testUserPermission(game.user, "OBSERVER")) continue;
      seen.add(a.uuid);
      pool.push({ uuid: a.uuid, label: `${displayActorName(a, { forGM: gm, token: t.document })} (сцена)` });
    }
    for (const a of game.actors ?? []) {
      if (!a.system?.derived || seen.has(a.uuid)) continue;
      if (!["character", "monster"].includes(a.type)) continue;
      if (!gm && !a.testUserPermission(game.user, "OBSERVER")) continue;
      seen.add(a.uuid);
      pool.push({ uuid: a.uuid, label: displayActorName(a, { forGM: gm, token: a.token }) });
    }
    pool.sort((a, b) => compareRu(a.label, b.label));
    if (!pool.length) return ui.notifications.info("Нет доступных актёров для добавления.");
    const opts = pool.map(p => `<option value="${esc(p.uuid)}">${esc(p.label)}</option>`).join("");
    const picked = await DialogV2.wait({
      window: { title: "Добавить участника дуэли", icon: "fa-solid fa-user-plus" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 400 },
      content: `<div class="form-group"><label>Участник</label><select name="uuid">${opts}</select></div>`,
      buttons: [
        { action: "add", label: "Добавить", default: true, callback: (_e, btn) => btn.form?.elements?.uuid?.value || "" },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (picked && picked !== "cancel") {
      this.participantUuids.add(picked);
      this.render();
    }
  }

  static #onRemoveParticipant(_ev, target) {
    const uuid = target.closest("[data-actor-uuid]")?.dataset.actorUuid;
    if (uuid) {
      this.participantUuids.delete(uuid);
      this.render();
    }
  }

  static #onOpenSheet(_ev, target) {
    const uuid = target.closest("[data-actor-uuid]")?.dataset.actorUuid;
    const actor = uuid ? resolveActor(uuid) : null;
    actor?.sheet?.render(true);
  }

  static async #onAdjustResolve(_ev, target) {
    const uuid = target.closest("[data-actor-uuid]")?.dataset.actorUuid;
    const actor = uuid ? resolveActor(uuid) : null;
    if (!actor || (!actor.isOwner && !game.user?.isGM)) return;
    const delta = Number(target.dataset.delta) || 0;
    const cur = currentResolve(actor);
    await setDuelResolve(actor, Math.max(0, Math.min(cur.max, cur.value + delta)));
    this.render();
  }

  static async #onResetOne(event, target) {
    const uuid = target.closest("[data-actor-uuid]")?.dataset.actorUuid;
    const actor = uuid ? resolveActor(uuid) : null;
    if (!actor || (!actor.isOwner && !game.user?.isGM)) return;
    await resetDuel(actor, { hard: event.shiftKey });
    ui.notifications.info(`${actor.name}: состояние словесной дуэли сброшено.`);
    this.render();
  }

  static async #onQuickVerbal(event, target) {
    const uuid = target.closest("[data-actor-uuid]")?.dataset.actorUuid;
    const key = target.dataset.key;
    const actor = uuid ? resolveActor(uuid) : null;
    if (!actor || !key) return;
    if (!actor.isOwner && !game.user?.isGM) return refuse("Действовать за этого участника может его владелец или ведущий.");
    await verbalAction(actor, key, { skipDialog: event.shiftKey });
  }

  static async #onResetAll(event) {
    if (!game.user?.isGM) return refuse("Завершить дуэль для всех может только ведущий.");
    const actors = this.#resolveParticipants();
    if (!actors.length) return ui.notifications.info("В трекере нет участников.");
    const hard = Boolean(event.shiftKey);
    const ok = await DialogV2.confirm({
      window: { title: "Завершить словесную дуэль" },
      classes: ["vedmak", "vedmak-dialog"],
      content: `<p>Сбросить Решительность, накопления и модификаторы дуэли у всех участников (${actors.length})?</p>`
        + (hard ? `<p class="hint">Удержан Shift: также будут очищены усталость Решительности и постоянные узы.</p>` : ""),
      rejectClose: false
    });
    if (!ok) return;
    for (const a of actors) await resetDuel(a, { hard });
    ui.notifications.info(`Словесная дуэль завершена для всех участников (${actors.length}).`);
    this.render();
  }
}

/** Открыть (или вывести на передний план) общий трекер словесной дуэли. */
export function openVerbalDuelTracker({ actors = [], actor = null } = {}) {
  const existing = foundry.applications.instances.get(VerbalDuelApp.DEFAULT_OPTIONS.id);
  const app = existing ?? new VerbalDuelApp();
  const list = [...(Array.isArray(actors) ? actors : []), ...(actor ? [actor] : [])];
  if (list.length) app.seedParticipants(list);
  app.render({ force: true });
  if (app.rendered) app.bringToFront?.();
  return app;
}
