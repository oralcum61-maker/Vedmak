// Бой: начало хода участника — эффекты урона за ход, конец ошеломления, испытания (стр. 161–162).

import { locationsForActor } from "../config/combat.mjs";
import { postCard, defaultMessageMode, proxyMessageMode, resolveActor, combatantFor } from "./common.mjs";
import { registerLazyGMHandler } from "../core/sockets.mjs";
import { registerChatAction, registerLazyChatAction } from "../core/chat-actions.mjs";
import { esc, partyActors, plural, renderTemplate, ringHtml } from "../util.mjs";
import { wearArmor } from "./damage.mjs";
import { fearEffect } from "./statuses.mjs";
import { FEAR_DEFAULT_DC } from "./saves.mjs";
import { magicStartOfTurn, expirePendingOptionalSpells } from "../magic/effects.mjs";
import { inTrueForm, inBearForm } from "../character/forms-state.mjs";
import { expireAlchemy } from "../crafting/alchemy.mjs";
import { succubusTurnTick, antivenomMatches, underwaterBonuses, nearestBerserkTarget } from "../crafting/alchemy-triggers.mjs";
import { expireZonesForTurn } from "./zones.mjs";
import { repeatZonesForTurn } from "../magic/cast.mjs";
import { regenStartOfTurn } from "./monster-traits.mjs";
import { critRegenStartOfTurnLazy as critRegenStartOfTurn, isImmortalPC, immortalFloor } from "./immortality-core.mjs";
import { combatTechniquesStartOfTurn } from "./combat-techniques.mjs";
import { treeStartOfTurn, bleedPerTurn, bleedStopDc } from "./tree-abilities-core.mjs";

/** Индекс бойца из снимка `current` в нынешнем порядке ходов (или последний, если его нет). */
function turnIndexOf(combat, snapshot) {
  const idx = snapshot?.combatantId ? combat.turns.findIndex(c => c.id === snapshot.combatantId) : -1;
  return idx >= 0 ? idx : combat.turns.length - 1;
}

/**
 * Трекинг уже запущенных в текущем раунде начал ходов (в памяти + sessionStorage без лишних записей Combatant.update на каждом ходу).
 * Снижает сетевой трафик и перерисовки трекера боя вдвое на каждом переключении хода.
 */
const startedTurnsCache = new WeakMap();
const turnStorageKey = combat => (game.world?.id && combat?.id ? `vedmak.turnStarted.${game.world.id}.${combat.id}` : "");

function getStartedTurnsSet(combat, round) {
  if (!combat) return new Set();
  let rec = startedTurnsCache.get(combat);
  if (!rec || rec.round !== round) {
    let ids = [];
    const sk = turnStorageKey(combat);
    if (sk) {
      try {
        const parsed = JSON.parse(sessionStorage.getItem(sk) || "null");
        if (parsed && parsed.round === round && Array.isArray(parsed.ids)) ids = parsed.ids;
      } catch { /* хранилище недоступно */ }
    }
    rec = { round, ids: new Set(ids) };
    startedTurnsCache.set(combat, rec);
  }
  return rec.ids;
}

function hasTurnStarted(combat, combatant, round) {
  if (!combat || !combatant) return false;
  if (combatant.getFlag("vedmak", "turnStarted") === round) return true;
  return getStartedTurnsSet(combat, round).has(combatant.id);
}

function markTurnStarted(combat, combatant, round) {
  if (!combat || !combatant) return;
  const set = getStartedTurnsSet(combat, round);
  if (set.has(combatant.id)) return;
  set.add(combatant.id);
  const sk = turnStorageKey(combat);
  if (sk) {
    try { sessionStorage.setItem(sk, JSON.stringify({ round, ids: [...set] })); } catch { /* ignore */ }
  }
}

export function clearTurnStartedCache(combat) {
  if (!combat) return;
  startedTurnsCache.delete(combat);
  const sk = turnStorageKey(combat);
  if (sk) {
    try { sessionStorage.removeItem(sk); } catch { /* ignore */ }
  }
}

export class VedmakCombat extends Combat {

  /**
   * Бросок инициативы — карточкой системы (медальон с итогом, кость и основа), а не сообщением броска ядра;
   * в остальном как у ядра: формула участника, скрытый участник — только ведущему, один звук на весь бросок.
   * Групповая инициатива (настройка мира): НИП одного вида без игрока-владельца бросают один раз на группу —
   * остальные берут тот же итог, а если кто-то из группы уже бросал, новые берут его число. Вид — источник
   * в компендиуме, иначе имя актора: чудовище из бестиария, перетащенное дважды, — это два актора, но одна группа.
   */
  async rollInitiative(ids, { formula = null, updateTurn = true, messageMode, messageOptions = {} } = {}) {
    ids = typeof ids === "string" ? [ids] : Array.from(ids ?? []);
    const grouped = game.settings.get("vedmak", "groupInitiative");
    const groupOf = c => {
      if (!grouped) return null;
      if (!c?.actor || c.hasPlayerOwner) return null;
      const base = game.actors.get(c.actorId) ?? c.actor;
      return base._stats?.compendiumSource || `name:${base.name}`;
    };
    const leaders = new Map();
    const followers = [];
    const rollIds = [];
    for (const id of ids) {
      const c = this.combatants.get(id);
      const key = groupOf(c);
      if (!key) { rollIds.push(id); continue; }
      const rolled = this.combatants.find(o => !ids.includes(o.id) && groupOf(o) === key && o.initiative !== null);
      if (rolled) followers.push([id, rolled.id]);
      else if (leaders.has(key)) followers.push([id, leaders.get(key)]);
      else { leaders.set(key, id); rollIds.push(id); }
    }
    const updates = [];
    const messages = [];
    for (const id of rollIds) {
      const combatant = this.combatants.get(id);
      if (!combatant?.isOwner) continue;
      const roll = combatant.getInitiativeRoll(formula);
      await roll.evaluate();
      updates.push({ _id: id, initiative: roll.total });
      const group = followers.filter(([, src]) => src === id).length;
      messages.push(await initiativeMessage(combatant, roll, { group, messageOptions, sound: !messages.length }));
      // Скрытый участник — только ведущему, как у ядра
      messages.at(-1).mode = messageMode ?? (combatant.hidden ? "gm" : defaultMessageMode());
    }
    for (const [id, src] of followers) {
      const value = updates.find(u => u._id === src)?.initiative ?? this.combatants.get(src)?.initiative ?? null;
      if (value !== null && this.combatants.get(id)?.isOwner) updates.push({ _id: id, initiative: value });
    }
    if (!updates.length) return this;
    const updateOptions = { turnEvents: false };
    if (!updateTurn) updateOptions.combatTurn = this.turn;
    await this.updateEmbeddedDocuments("Combatant", updates, updateOptions);
    if (messages.length === 1) {
      await ChatMessage.implementation.create(messages[0].data, { messageMode: messages[0].mode });
    } else if (messages.length > 1) {
      const byMode = new Map();
      for (const { data, mode } of messages) {
        let list = byMode.get(mode);
        if (!list) byMode.set(mode, list = []);
        list.push(data);
      }
      for (const [mode, batch] of byMode) {
        await ChatMessage.implementation.createDocuments(batch, { messageMode: mode });
      }
    }
    return this;
  }

  /** Кто не бросил инициативу к началу боя, бросает её сейчас: иначе он стоит в конце очереди без числа. */
  async startCombat() {
    clearTurnStartedCache(this);
    if (this.combatants.some(c => c.getFlag("vedmak", "turnStarted") !== undefined)) {
      await clearCombatRoundTimers(this, { clearTurnStarted: true, clearActorTimers: false });
    }
    const missing = this.combatants.filter(c => c.initiative === null && !c.isDefeated).map(c => c.id);
    if (missing.length) await this.rollInitiative(missing, { updateTurn: false });
    return super.startCombat();
  }

  /** Новый раунд: вернуть исходную инициативу бойцам, отложившим ход в прошлом раунде, не теряя завершающего бойца. */
  async nextRound() {
    const priorCurrent = this.started && this.current ? foundry.utils.deepClone(this.current) : null;
    const restored = await restoreHeldInitiatives(this);
    if (restored && priorCurrent) {
      // Аудит R3 (MECH-3): место текущего бойца в новом порядке — тогда оставшиеся после него получат
      // «пропущенные» тики начала хода (горение, кровотечение, регенерация); не нашли — конец очереди
      if (priorCurrent.turn !== null && this.turns.length) priorCurrent.turn = turnIndexOf(this, priorCurrent);
      this.current = priorCurrent;
    }
    return super.nextRound();
  }

  /** Поддержка точного priorState при переносе хода через поверженных («Отложить ход»). */
  _onUpdate(changed, options, userId) {
    if (options?.vedmakPriorState) {
      this.current = foundry.utils.deepClone(options.vedmakPriorState);
    }
    super._onUpdate(changed, options, userId);
  }

  /** Не перезаписываем this.current на чужого бойца при восстановлении инициатив перед сменой раунда. */
  _onUpdateDescendantDocuments(parent, collection, documents, changes, options, userId) {
    const keepCurrent = collection === "combatants" && options?.vedmakPreserveCurrent && this.current
      ? foundry.utils.deepClone(this.current)
      : null;
    super._onUpdateDescendantDocuments(parent, collection, documents, changes, options, userId);
    if (keepCurrent) {
      if (this.started && keepCurrent.turn !== null && this.turns.length) {
        keepCurrent.turn = turnIndexOf(this, keepCurrent);
      }
      this.current = keepCurrent;
    }
  }

  /** Сброс боя: очищаем turnStarted участников и раундовые таймеры (nextStunRound, nextSpasm) их акторов. */
  async resetAll() {
    const res = await super.resetAll();
    await clearCombatRoundTimers(this, { clearTurnStarted: true, clearActorTimers: true });
    return res;
  }

  /** Выполняется только у одного ведущего. */
  async _onStartTurn(combatant, context) {
    await super._onStartTurn(combatant, context);
    const actor = combatant.actor;
    if (!actor || combatant.defeated || actor.statuses.has("dead")) return;
    // Один старт хода на раунд: v14 зовёт его снова при смене порядка инициативы и при проходе вперёд после
    // отката хода — кровотечение и горение иначе списались бы дважды. Храним в памяти + sessionStorage без лишнего сокета Combatant.update
    if (hasTurnStarted(this, combatant, context.round)) return;
    markTurnStarted(this, combatant, context.round);

    try {
      await startOfTurn(actor, this, { ...context, combatant });
    } catch (err) {
      console.error("vedmak | ошибка начала хода", err);
    }
  }

  /** Сохраняем промис текущего цикла событий хода, чтобы `holdTurn` мог дождаться завершения _onStartTurn/_onEndTurn. */
  _manageTurnEvents() {
    const p = super._manageTurnEvents();
    this._turnEventsPromise = p;
    return p;
  }

  /** Конец хода (выполняется у активного ведущего): завершаем непродлённые maintainOptional-эффекты без лишнего раунда. */
  async _onEndTurn(combatant, context) {
    await super._onEndTurn(combatant, context);
    const actor = combatant?.actor;
    if (!actor) return;
    try {
      await expirePendingOptionalSpells(actor, this);
    } catch (err) {
      console.error("vedmak | ошибка конца хода", err);
    }
  }
}

/** Вернуть исходную инициативу участникам, которые отложили ход («Отложить ход») или заявили быстрое выхватывание в завершающемся раунде. */
async function restoreHeldInitiatives(combat) {
  if (!combat?.combatants?.size) return false;
  const updates = [];
  for (const c of combat.combatants) {
    const held = c.getFlag("vedmak", "heldFrom");
    const heldRound = c.getFlag("vedmak", "heldRound");
    // «Быстрое выхватывание» (стр. 153): +3 к инициативе только на заявленный раунд
    const quick = c.getFlag("vedmak", "quickDraw");
    if (!held && heldRound === undefined && !quick) continue;
    const u = { _id: c.id };
    // Исходная инициатива — до быстрого выхватывания, даже если потом боец ещё и отложил ход
    const orig = [quick?.initiative, held?.initiative].map(Number).find(Number.isFinite);
    if (orig !== undefined) u.initiative = orig;
    if (held) u["flags.vedmak.heldFrom"] = _del;
    if (heldRound !== undefined) u["flags.vedmak.heldRound"] = _del;
    if (quick) u["flags.vedmak.quickDraw"] = _del;
    updates.push(u);
  }
  if (!updates.length) return false;
  try {
    await combat.updateEmbeddedDocuments("Combatant", updates, { turnEvents: false, vedmakPreserveCurrent: true });
    return true;
  } catch {
    return false;
  }
}

/** Очистить флаги раундовых таймеров боя (turnStarted, heldFrom, heldRound, turnEcon, nextStunRound у крит-ран, nextSpasm у двимерита). */
async function clearCombatRoundTimers(combat, { clearTurnStarted = true, clearActorTimers = true, clearCombatEnd = false } = {}) {
  if (!combat) return;
  if (clearTurnStarted) clearTurnStartedCache(combat);
  if (clearTurnStarted && combat.combatants?.size) {
    const cbUpdates = combat.combatants
      .filter(c => c.getFlag("vedmak", "turnStarted") !== undefined
        || c.getFlag("vedmak", "heldFrom") !== undefined
        || c.getFlag("vedmak", "heldRound") !== undefined
        || c.getFlag("vedmak", "quickDraw") !== undefined)
      .map(c => {
        const u = { _id: c.id };
        if (c.getFlag("vedmak", "turnStarted") !== undefined) u["flags.vedmak.turnStarted"] = _del;
        if (c.getFlag("vedmak", "heldFrom") !== undefined) u["flags.vedmak.heldFrom"] = _del;
        if (c.getFlag("vedmak", "heldRound") !== undefined) u["flags.vedmak.heldRound"] = _del;
        if (c.getFlag("vedmak", "quickDraw") !== undefined) u["flags.vedmak.quickDraw"] = _del;
        return u;
      });
    if (cbUpdates.length) await combat.updateEmbeddedDocuments("Combatant", cbUpdates).catch(() => {});
  }
  if (!clearActorTimers) return;
  const actors = new Set([...(combat.combatants ?? [])].map(c => c.actor).filter(Boolean));
  const worldActorUpdates = [];
  const tasks = [];
  for (const actor of actors) {
    const patch = {};
    if (actor.getFlag("vedmak", "turnEcon") !== undefined) patch["flags.vedmak.turnEcon"] = _del;
    if (clearCombatEnd) {
      if (actor.getFlag("vedmak", "ctRefSpent") !== undefined) patch["flags.vedmak.ctRefSpent"] = _del;
      if (actor.system?.adrenaline?.value) patch["system.adrenaline.value"] = 0;
      if (actor.system?.adrenaline?.tempHp) patch["system.adrenaline.tempHp"] = 0;
    }
    if (Object.keys(patch).length) {
      if (!actor.isToken) worldActorUpdates.push({ _id: actor.id, ...patch });
      else tasks.push(actor.update(patch).catch(() => {}));
    }
    const woundUpdates = (actor.itemTypes?.critWound ?? [])
      .filter(w => (w.system.nextStunRound ?? 0) > 0)
      .map(w => ({ _id: w.id, "system.nextStunRound": 0 }));
    if (woundUpdates.length) tasks.push(actor.updateEmbeddedDocuments("Item", woundUpdates).catch(() => {}));
    const effUpdates = (actor.effects ?? [])
      .filter(e => (e.flags?.vedmak?.dimeritium?.nextSpasm ?? 0) > 0)
      .map(e => ({ _id: e.id, "flags.vedmak.dimeritium.nextSpasm": 0 }));
    if (effUpdates.length) tasks.push(actor.updateEmbeddedDocuments("ActiveEffect", effUpdates).catch(() => {}));
  }
  if (worldActorUpdates.length) {
    tasks.push(Actor.implementation.updateDocuments(worldActorUpdates).catch(() => {}));
  }
  if (tasks.length) await Promise.all(tasks);
}

/** Свежая структура экономики хода для актёра. */
function freshTurnEcon(combat, round = combat?.round ?? 1) {
  return {
    combatId: combat?.id ?? null,
    round,
    move: false,
    action: false,
    extra: false,
    strikes: 0,
    strikesMax: 0,
    strikeLabel: ""
  };
}

/** Проверить равенство двух состояний экономики хода (избегаем повторных записей в БД). */
function sameTurnEcon(a, b) {
  if (!a || !b) return false;
  return a.combatId === b.combatId && a.round === b.round
    && Boolean(a.move) === Boolean(b.move)
    && Boolean(a.action) === Boolean(b.action)
    && Boolean(a.extra) === Boolean(b.extra)
    && (Number(a.strikes) || 0) === (Number(b.strikes) || 0)
    && (Number(a.strikesMax) || 0) === (Number(b.strikesMax) || 0)
    && String(a.strikeLabel ?? "") === String(b.strikeLabel ?? "");
}

/** Рассчитать следующее состояние экономики хода без записи в БД. */
export function computeNextTurnEcon(actor, combat, { markAction = false, markExtra = false, seriesMax = 0, seriesLabel = "" } = {}) {
  if (!actor || !combat?.started) return null;
  const cur = actor.getFlag("vedmak", "turnEcon");
  const sameRound = cur && cur.combatId === combat.id && cur.round === combat.round;
  const next = sameRound ? { ...freshTurnEcon(combat), ...cur } : freshTurnEcon(combat);
  if (markAction) next.action = true;
  if (markExtra) next.extra = true;
  if (seriesMax > 1) {
    if (markExtra) {
      next.strikes = 1;
      next.strikesMax = seriesMax;
      next.strikeLabel = seriesLabel;
    } else if (next.strikesMax === seriesMax && next.strikes > 0 && next.strikes < next.strikesMax) {
      next.strikes += 1;
    } else {
      next.strikes = 1;
      next.strikesMax = seriesMax;
      next.strikeLabel = seriesLabel;
    }
  }
  return next;
}

/** Авто-отметка экономики хода (Действие, Доп. действие, серия ударов) по карточкам чата. */
async function recordTurnEconFromMessage(message) {
  const combat = game.combat?.started ? game.combat : null;
  if (!combat) return;
  const vf = message?.flags?.vedmak;

  let actor = null;
  let markAction = false;
  let markExtra = false;
  let seriesMax = 0;
  let seriesLabel = "";

  if (vf?.attack?.kind === "attack" && !vf.defensePrompt && !vf.cast?.repeat) {
    const atk = vf.attack;
    actor = resolveActor(atk.attacker?.tokenUuid) ?? resolveActor(atk.attacker?.actorUuid);
    if (!actor) return;
    const isFreePerk = !!atk.config?.perk || !!atk.config?.reactionLabel;
    if (!isFreePerk) {
      if (atk.config?.extraAction) markExtra = true;
      else markAction = true;
    }
    if (!atk.spell && !isFreePerk) {
      const aspd = Number(atk.attackSpeed) || 0;
      if (aspd > 1) {
        seriesMax = aspd;
        seriesLabel = `СА ${aspd}`;
      } else if (["fast", "dual", "beatStrike"].includes(atk.attackType)) {
        seriesMax = 2;
        seriesLabel = atk.attackType === "dual" ? "Парное оружие" : "Быстрая атака";
      } else if (atk.source?.kind === "unarmed" && (atk.attackType === "punch" || atk.attackType === "kick")) {
        seriesMax = 2;
        seriesLabel = "Быстрая атака";
      }
    }
  } else if (vf?.reload) {
    actor = message.speaker?.token
      ? (canvas?.scene?.tokens?.get(message.speaker.token)?.actor ?? null)
      : (message.speaker?.actor ? game.actors.get(message.speaker.actor) : null);
    markAction = true;
  } else if (!vf && typeof message.content === "string" && message.content.includes("vedmak-card turn")) {
    if (message.content.includes('<span class="card-name">Отдых</span>')
      || message.content.includes('<span class="card-name">Прицеливание</span>')) {
      actor = message.speaker?.token
        ? (canvas?.scene?.tokens?.get(message.speaker.token)?.actor ?? null)
        : (message.speaker?.actor ? game.actors.get(message.speaker.actor) : null);
      markAction = true;
    }
  }

  if (!actor || !combatantFor(actor)) return;
  // Записывает ровно один клиент: автор сообщения (если владеет актёром), иначе активный ведущий
  const authorIsSelf = message.author?.id === game.user?.id;
  const authorCanWrite = !!message.author && actor.testUserPermission(message.author, "OWNER");
  if (authorCanWrite ? !authorIsSelf : !game.users.activeGM?.isSelf) return;
  if (!actor.isOwner) return;

  const cur = actor.getFlag("vedmak", "turnEcon");
  const next = computeNextTurnEcon(actor, combat, { markAction, markExtra, seriesMax, seriesLabel });
  if (!next || sameTurnEcon(cur, next)) return;
  await actor.setFlag("vedmak", "turnEcon", next).catch(() => {});
}

Hooks.on("createChatMessage", message => {
  recordTurnEconFromMessage(message).catch(err => console.warn("vedmak | экономика хода", err));
});

const SHORT_LOC_RU = {
  head: "гол.",
  torso: "тул.",
  rightArm: "п.р.",
  leftArm: "л.р.",
  rightLeg: "п.н.",
  leftLeg: "л.н."
};

/** Собрать и отправить ведущему шёпот-сводку «Итог боя» при завершении начатого боя. */
async function postCombatSummary(combat) {
  if (!combat?.started || !(combat.round >= 1) || !combat.combatants?.size) return;
  const gmIds = ChatMessage.getWhisperRecipients("GM").map(u => u.id);
  if (!gmIds.length) return;

  const seenMonsters = new Set();
  const monsters = [];
  const lootables = [];
  const slainMonsterActors = [];
  const seenHeroes = new Set();
  const heroActors = [];
  const damagedGear = [];

  for (const c of combat.combatants) {
    const actor = c.actor;
    if (!actor) continue;

    if (actor.type === "monster") {
      const mKey = c.token?.uuid ?? actor.uuid;
      if (seenMonsters.has(mKey)) continue;
      seenMonsters.add(mKey);
      const isDown = c.defeated || actor.statuses?.has("dead") || (actor.system.hp?.value ?? 1) <= 0;
      if (!isDown) continue;
      slainMonsterActors.push(actor);
      const unharvested = (actor.system.loot ?? []).filter(l => !l.taken && l.name);
      const carriedCount = !actor.getFlag("vedmak", "combatLooted")
        ? actor.items.filter(i => ["weapon", "armor", "gear", "alchemical", "component", "enhancement", "recipe"].includes(i.type) && !(i.type === "weapon" && i.system?.category === "natural")).length
        : 0;
      const coinSum = actor.system?.isHumanoid && !actor.getFlag("vedmak", "combatLooted")
        ? Object.values(actor.system.money ?? {}).reduce((s, v) => s + (Number(v) || 0), 0)
        : 0;
      const targetRef = c.token?.uuid ?? actor.token?.uuid ?? actor.uuid;
      if (unharvested.length || carriedCount || coinSum > 0) {
        lootables.push({
          name: c.name || actor.name,
          ref: targetRef,
          lootCount: unharvested.length,
          carriedCount,
          coinSum
        });
      }
      if (!unharvested.length) continue;
      monsters.push({
        name: c.name || actor.name,
        count: unharvested.length,
        tokenUuid: c.token?.uuid ?? actor.token?.uuid ?? "",
        actorUuid: actor.uuid
      });
      continue;
    }

    if (actor.type === "character") {
      if (seenHeroes.has(actor.uuid)) continue;
      const disp = c.token?.disposition;
      const isParty = actor.hasPlayerOwner || (disp !== undefined && disp !== CONST.TOKEN_DISPOSITIONS.HOSTILE);
      if (!isParty) continue;
      seenHeroes.add(actor.uuid);
      heroActors.push(actor);

      const items = [];
      for (const a of actor.itemTypes?.armor ?? []) {
        if (!a.system?.equipped) continue;
        if (a.system.isShield) {
          const rel = a.system.reliability;
          if (rel?.max > 0 && rel.value < rel.max) {
            items.push(`${a.name} (надёжн. ${rel.value}/${rel.max}${rel.value <= 0 ? ", сломан" : ""})`);
          }
          continue;
        }
        const worn = [];
        for (const [locKey, sp] of Object.entries(a.system.sp ?? {})) {
          if (sp?.max > 0 && sp.value < sp.max) {
            worn.push(`${SHORT_LOC_RU[locKey] ?? locKey} ${sp.value}/${sp.max}`);
          }
        }
        if (worn.length) items.push(`${a.name} (${worn.join(", ")})`);
      }
      for (const w of actor.itemTypes?.weapon ?? []) {
        if (!w.system?.equipped) continue;
        const rel = w.system.reliability;
        if (rel?.max > 0 && rel.value < rel.max) {
          items.push(`${w.name} (надёжн. ${rel.value}/${rel.max}${rel.value <= 0 ? ", сломано" : ""})`);
        }
      }
      if (items.length) damagedGear.push({ name: actor.name, items });
    }
  }

  const sections = [];
  if (monsters.length) {
    const rows = monsters.map(m => {
      const targetRef = m.tokenUuid || m.actorUuid;
      return `<li class="vd-pc-row">`
        + `<span class="vd-pc-lbl"><b>${esc(m.name)}</b> <small>(${m.count} поз.)</small></span>`
        + `<button type="button" class="vd-pc-btn" data-vedmak="harvestMonster" data-actor="${esc(targetRef)}" data-fallback="${esc(m.actorUuid)}" data-pulse-key="${esc(targetRef)}"><i class="fa-solid fa-box-open" aria-hidden="true"></i> Разделать</button>`
        + `</li>`;
    }).join("");
    sections.push(`<div class="vd-pc-sec"><div class="vd-pc-cap">Неразделанные чудовища</div><ul class="vd-pc-list">${rows}</ul></div>`);
  }
  const humanoidLoot = lootables.filter(x => x.carriedCount > 0 || x.coinSum > 0);
  if (humanoidLoot.length) {
    const rows = humanoidLoot.map(h =>
      `<li class="vd-pc-gear"><b>${esc(h.name)}:</b> ${[h.carriedCount ? `вещей ${h.carriedCount}` : "", h.coinSum ? `монет ${h.coinSum}` : ""].filter(Boolean).join(", ")}</li>`
    ).join("");
    sections.push(`<div class="vd-pc-sec"><div class="vd-pc-cap">Снаряжение поверженных НИП</div><ul class="vd-pc-list">${rows}</ul></div>`);
  }
  if (damagedGear.length) {
    const rows = damagedGear.map(g =>
      `<li class="vd-pc-gear"><b>${esc(g.name)}:</b> ${esc(g.items.join("; "))}</li>`
    ).join("");
    sections.push(`<div class="vd-pc-sec"><div class="vd-pc-cap">Повреждённое снаряжение</div><ul class="vd-pc-list">${rows}</ul></div>`);
  }
  if (!sections.length) {
    sections.push(`<p class="note dim">Несобранной добычи нет; экипированное снаряжение отряда не повреждено.</p>`);
  }

  const content = `<div class="vedmak-card turn vd-post-combat">`
    + `<header class="card-head">`
    + `<span class="card-glyph"><i class="fa-solid fa-scroll" aria-hidden="true"></i></span>`
    + `<div class="card-ident"><span class="card-name">Итог боя</span>`
    + `<span class="card-sub">Раундов: ${combat.round} · участников: ${combat.combatants.size}</span></div>`
    + `<div class="card-value">${ringHtml()}<b>${combat.round}</b><span class="cap">${plural(combat.round, "раунд", "раунда", "раундов")}</span></div>`
    + `</header>`
    + `<div class="card-body">${sections.join("")}</div>`
    + `<div class="card-buttons">`
    + (lootables.length ? `<button type="button" data-vedmak="collectAllCombatLoot"><i class="fa-solid fa-sack-dollar" aria-hidden="true"></i> Собрать всю добычу в один мешок (${lootables.length})</button>` : "")
    + `<button type="button" class="primary" data-vedmak="postCombatAward"><i class="fa-solid fa-coins" aria-hidden="true"></i> Выдать ОУ за бой</button>`
    + `</div></div>`;

  if (slainMonsterActors.length) {
    import("../campaign/party-bestiary.mjs")
      .then(m => m.recordBestiarySlain(slainMonsterActors))
      .catch(err => console.warn("vedmak | partyBestiary slain", err));
  }

  await ChatMessage.create({
    speaker: { alias: "Итог боя" },
    whisper: gmIds,
    content,
    flags: {
      vedmak: {
        postCombat: {
          round: combat.round,
          heroUuids: heroActors.map(a => a.uuid),
          lootActorUuids: lootables.map(x => x.ref),
          monsterCount: monsters.length,
          damagedCount: damagedGear.length
        }
      }
    }
  });
}

/** Собрать всю добычу боя (чудовища + НИП-гуманоиды) в один общий мешок на сцене. */
registerChatAction("collectAllCombatLoot", async message => {
  if (!game.user.isGM) return ui.notifications.warn("Собирать добычу боя может только ведущий.");
  const uuids = message?.flags?.vedmak?.postCombat?.lootActorUuids ?? [];
  const { collectAllCombatLoot } = await import("./tactics.mjs");
  return collectAllCombatLoot(uuids);
});

/** Диалог награды ОУ/монет из карточки «Итог боя» (использует grantPartyReward из Экрана ведущего). */
registerChatAction("postCombatAward", async message => {
  if (!game.user.isGM) return ui.notifications.warn("Выдавать ОУ и награды может только ведущий.");
  const pc = message?.flags?.vedmak?.postCombat ?? {};
  let targets = partyActors();
  if (!targets.length && Array.isArray(pc.heroUuids)) {
    targets = pc.heroUuids.map(u => resolveActor(u)).filter(a => a?.type === "character");
  }
  if (!targets.length) return ui.notifications.warn("Нет героев для награждения.");

  await game.vedmak?.ensureRareCss?.();
  const { currencies, worldCurrency } = await import("../config/money.mjs");
  const curList = currencies();
  const worldCur = worldCurrency();
  const curOpts = curList.map(c => `<option value="${esc(c.key)}"${c.key === worldCur.key ? " selected" : ""}>${esc(c.label)} (${esc(c.abbr)})</option>`).join("");
  const names = targets.map(a => esc(a.name)).join(", ");
  const defaultReason = pc.round ? `За бой (${pc.round} р.)` : "За бой";
  const content = `<div class="vedmak-roll-dialog gs-reward-dlg">
    <header class="dlg-head">
      <div class="dlg-ident">
        <span class="dlg-title">Награда за бой</span>
        <span class="dlg-sub">Получат (${targets.length}): ${names}</span>
      </div>
    </header>
    <div class="dlg-body">
      <div class="gs-rw-grid">
        <label class="gs-rw-field"><span class="cap">Очки улучшений (ОУ) каждому</span><input type="number" name="ip" value="1" min="0" step="1"></label>
        <label class="gs-rw-field"><span class="cap">Монеты</span><input type="number" name="coins" value="0" min="0" step="1"></label>
        <label class="gs-rw-field"><span class="cap">Валюта</span><select name="currency">${curOpts}</select></label>
      </div>
      <label class="plate"><input type="checkbox" name="split" checked><span class="plate-text">Разделить монеты поровну между героями</span><b class="plate-value">÷ ${targets.length}</b></label>
      <label class="gs-rw-field"><span class="cap">За что (необязательно)</span><input type="text" name="reason" value="${esc(defaultReason)}"></label>
    </div>
  </div>`;

  const cfg = await foundry.applications.api.DialogV2.wait({
    window: { title: "Награда за бой", icon: "fa-solid fa-coins" },
    classes: ["vedmak", "vedmak-dialog", "check-dialog"],
    position: { width: 470 },
    content,
    buttons: [
      {
        action: "grant",
        label: "Выдать",
        default: true,
        callback: (_event, btn) => {
          const f = btn.form.elements;
          return {
            ip: Math.max(0, Math.floor(Number(f.ip?.value) || 0)),
            coins: Math.max(0, Math.floor(Number(f.coins?.value) || 0)),
            currency: f.currency?.value || worldCur.key,
            split: !!f.split?.checked,
            reason: String(f.reason?.value ?? "").trim()
          };
        }
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!cfg || cfg === "cancel" || (!cfg.ip && !cfg.coins)) return null;
  return game.vedmak?.gmScreen?.grantPartyReward?.(targets, cfg);
});

// Сброс раундовых флагов и отправка «Итога боя» при удалении боя на клиенте активного ведущего
Hooks.on("deleteCombat", combat => {
  clearTurnStartedCache(combat);
  if (!game.users.activeGM?.isSelf) return;
  clearCombatRoundTimers(combat, { clearTurnStarted: false, clearActorTimers: true, clearCombatEnd: true })
    .catch(err => console.error("vedmak | сброс таймеров боя", err));
  if (combat?.started && combat.round >= 1) {
    postCombatSummary(combat).catch(err => console.error("vedmak | послебоевой итог", err));
  }
});
Hooks.on("updateCombat", (combat, changes) => {
  if (!game.users.activeGM?.isSelf || changes.round !== 0) return;
  clearCombatRoundTimers(combat, { clearTurnStarted: true, clearActorTimers: true })
    .catch(err => console.error("vedmak | сброс таймеров боя", err));
});

// Ленивая регистрация кнопки/сокета отката ручного урона (работает и после перезагрузки страницы)
registerLazyChatAction("undoManualDamage", () => import("./manual.mjs"));
registerLazyGMHandler("undoManualDamage", () => import("./manual.mjs"));

/**
 * Сообщение броска инициативы: карточка системы с броском (Dice So Nice покажет кость).
 * group — сколько ещё участников группы взяли этот итог (групповая инициатива).
 * @returns {Promise<{data: object, mode?: string}>}
 */
async function initiativeMessage(combatant, roll, { group = 0, messageOptions = {}, sound = true } = {}) {
  const dice = roll.dice.flatMap(d => d.results.filter(r => r.active !== false).map(r => r.result));
  const die = dice.reduce((s, v) => s + v, 0);
  const content = await renderTemplate("systems/vedmak/templates/chat/initiative.hbs", {
    name: combatant.name, total: roll.total, dice, die, base: roll.total - die, group: group ? group + 1 : 0
  });
  const data = foundry.utils.mergeObject({
    speaker: ChatMessage.implementation.getSpeaker({ actor: combatant.actor, token: combatant.token, alias: combatant.name }),
    content, rolls: [roll],
    flags: { core: { initiativeRoll: true }, vedmak: { initiative: { combatant: combatant.id, total: roll.total } } }
  }, messageOptions);
  if (!sound) data.sound = null;
  return { data };
}

/** Множитель урона эффекта с учётом сопротивления брони/чудовища, невосприимчивости и восприимчивости. */
function effectMult(actor, key, { armorResist = false } = {}) {
  const sys = actor.system;
  if (sys.immunities?.includes?.(key)) return 0;
  let mult = 1;
  if (sys.resistances?.includes?.(key) || armorResist) mult *= 0.5;
  if (sys.susceptibilities?.includes?.(key)) mult *= 2;
  return mult;
}

/** Есть ли у надетой брони, комплекта (Мантикора) или протеза сопротивление (кровотечению, отравлению, огню). */
function armorResists(actor, key) {
  const d = actor.system.derived;
  if (d?.prostheticResist?.includes?.(key)) return true;
  if (Object.values(d?.armor ?? {}).some(loc => loc?.resist?.includes?.(key))) return true;
  return (actor.itemTypes.armor ?? []).some(i => i.system.equipped && !i.system.isShield
    && i.system.allResistances.includes(key) && Object.values(i.system.sp).some(s => s.value > 0));
}

export async function startOfTurn(actor, combat, context) {
  const needsEconReset = !!combat && actor.getFlag("vedmak", "turnEcon") !== undefined;
  const sys = actor.system;
  const d = sys.derived;
  const lines = [];
  const buttons = [];
  const has = id => actor.statuses.has(id);

  // Эффекты «до начала следующего хода» (дробящие/стихийные усложнённые криты держат ошеломление до стабилизации):
  // при снятии обоих статусов сразу удаляем пачкой в один запрос
  const clearStatuses = [];
  if (has("staggered")) {
    if (d.crit?.ctStaggered) {
      lines.push("Ошеломление держится до стабилизации критического ранения (усложнённый крит).");
    } else {
      clearStatuses.push("staggered");
      lines.push("Ошеломление прошло.");
    }
  }
  if (has("activeDodge")) clearStatuses.push("activeDodge");
  if (clearStatuses.length) {
    const clearSet = new Set(clearStatuses);
    const delIds = actor.effects
      .filter(e => e.statuses?.size === 1 && [...e.statuses].some(s => clearSet.has(s)))
      .map(e => e.id);
    if (delIds.length) await actor.deleteEmbeddedDocuments("ActiveEffect", delIds).catch(() => {});
    for (const st of clearStatuses) {
      if (actor.statuses.has(st)) await actor.toggleStatusEffect(st, { active: false }).catch(() => {});
    }
  }

  // Эликсиры и масла, истёкшие по времени; магия: поддержание, регенерация, щиты, статусы с длительностью
  // Каждая подсистема — отдельно: ошибка одной не должна отменять урон за ход и карточку хода
  const step = async (name, fn) => {
    try { lines.push(...(await fn() ?? [])); } catch (err) { console.error(`vedmak | начало хода: ${name}`, err); }
  };
  await step("боевые приёмы", () => combatTechniquesStartOfTurn(actor, combat, context.combatant));
  // Магия идёт ДО алхимии, чтобы продлеваемые заклинания (maintainOptional) успели перейти в pendingExpire до expireAlchemy
  await step("магия", () => magicStartOfTurn(actor));
  await step("алхимия", () => expireAlchemy(actor));
  await step("отвар из суккуба", () => succubusTurnTick(actor));
  if (inTrueForm(actor)) await step("Истинная форма", () => import("../character/true-form.mjs").then(m => m.trueFormStartOfTurn(actor)));
  if (inBearForm(actor)) await step("медвежья форма", () => import("../character/bear-form.mjs").then(m => m.bearFormStartOfTurn(actor)));
  if (actor.type === "monster") await step("регенерация", () => regenStartOfTurn(actor));
  await step("регенерация ранений", () => critRegenStartOfTurn(actor));
  await step("зоны", () => expireZonesForTurn(actor, combat));
  await step("повтор зон", () => repeatZonesForTurn(actor, combat));
  await step("способности древа", () => treeStartOfTurn(actor, buttons));

  // Урон за ход
  let loss = 0;
  const armorWear = [];
  if (has("burning")) {
    const elemDec = actor.effects.some(e => e.active && e.flags?.vedmak?.elementalResist);
    const prosFire = !!(d.prostheticResist?.includes?.("fire") || d.prostheticResist?.includes?.("elemental"));
    const noLegs = !!actor.system.lacksLegs;
    const table = locationsForActor(actor);
    let burn = 0;
    for (const [key, cfg] of Object.entries(table)) {
      if (noLegs && (key === "rightLeg" || key === "leftLeg")) continue;
      const loc = d.armor?.[key] ?? (key === "wing" ? d.armor?.tail : null);
      const through = Math.max(0, 5 - (loc?.sp ?? 0));
      const locFireResist = !!(loc?.resist?.includes?.("fire") || loc?.resist?.includes?.("elemental") || prosFire || elemDec);
      const mult = effectMult(actor, "fire", { armorResist: locFireResist });
      const locMult = key === "head" ? Math.max(cfg.mult, d.headMult ?? 3) : cfg.mult;
      burn += Math.floor(through * mult * locMult);
      if (loc?.outer && !armorWear.includes(loc)) armorWear.push(loc);
    }
    loss += burn;
    lines.push(`Горение: ${burn} урона (5 по каждой части тела через броню; броня −1 ПБ).`);
  }
  const dotPaused = actor.effects.some(e => e.active && e.flags?.vedmak?.blackSeagull);
  if (has("bleeding")) {
    if (dotPaused) {
      lines.push("Кровотечение приостановлено («Чёрная чайка»).");
    } else {
      const bleedVuln = actor.effects.some(e => e.active && e.flags?.vedmak?.poisonMeta?.bleedVuln) ? 2 : 1;
      // Обычное кровотечение — 2 (+ от ранений); «Кровавая рана» Медика — своя скорость (PLAN 4.353)
      const n = Math.floor(bleedPerTurn(actor, d.crit?.bleedExtra ?? 0) * bleedVuln * effectMult(actor, "bleeding", { armorResist: armorResists(actor, "bleeding") }));
      loss += n;
      lines.push(n ? `Кровотечение: ${n} урона${bleedVuln > 1 ? " (×2 Бурое масло)" : ""}.` : "Кровотечение: невосприимчив — урона нет.");
    }
  }
  if (has("poisoned")) {
    const meta = actor.effects.find(e => e.active && e.flags?.vedmak?.poisonMeta)?.flags?.vedmak?.poisonMeta ?? null;
    const poisonEffs = actor.effects.filter(e => e.active && e.statuses?.has("poisoned"));
    const toxicOnly = poisonEffs.length > 0 && poisonEffs.every(e => e.flags?.vedmak?.toxicPoison);
    const hasToxic = poisonEffs.some(e => e.flags?.vedmak?.toxicPoison);
    const suppressed = hasToxic ? null : actor.effects.find(e => {
      const sup = e.active && e.flags?.vedmak?.poisonSuppressed;
      return sup && antivenomMatches(sup, meta, { toxicOnly, allowGeneral: !toxicOnly });
    });
    if (dotPaused) {
      lines.push("Отравление приостановлено («Чёрная чайка»).");
    } else if (suppressed) {
      lines.push(`Отравление подавлено (${suppressed.name}) — урона нет.`);
    } else {
      const n = Math.floor(3 * effectMult(actor, "poison", { armorResist: armorResists(actor, "poison") }));
      loss += n;
      lines.push(n ? `Отравление: ${n} урона мимо брони.` : "Отравление: невосприимчив — урона нет.");
    }
  }
  if (has("suffocating")) {
    loss += 3;
    const uw = underwaterBonuses(actor);
    lines.push(uw.active
      ? `Удушье: 3 урона (${uw.sources.join(", ")}: под водой задержка дыхания ×${uw.breathMult}).`
      : "Удушье: 3 урона.");
  }
  if (d.crit?.acid) {
    if (actor.effects.some(e => e.active && e.flags?.vedmak?.immuneAcid)) {
      lines.push("«Вьюнок»: иммунитет к кислоте — урона от «Раны в живот» нет.");
    } else {
      loss += d.crit.acid;
      lines.push(`Рана в живот: ${d.crit.acid} урона кислотой.`);
    }
  }
  // Отвар из игоши (Трансмутация): 1d6 урона в туловище цели в захвате + регенерация ПЗ
  if (actor.statuses.has("grappled") && actor.effects.some(e => e.active && e.flags?.vedmak?.botchlingGrapple)) {
    lines.push("Отвар из игоши (Трансм.): нанесите 1d6 урона по туловищу цели в захвате и восстановите ПЗ на прошедший урон.");
  }
  // Отвар из феникса (Трансмутация): аура жара 2 м при ПЗ ≤ ½ макс.
  if (actor.effects.some(e => e.active && e.flags?.vedmak?.phoenixHeatAura) && sys.hp.value <= sys.hp.max / 2) {
    const tier = sys.hp.value < 0 ? "3d6 в туловище и 75% поджога"
      : sys.hp.value < d.woundThreshold ? "2d6 в туловище и 50% поджога"
      : "1d6 в туловище и 25% поджога";
    lines.push(`Отвар из феникса (аура жара, 2 м): всем вокруг — ${tier}.`);
  }
  // Касание двимерита: последствия строки таблицы (стр. 167; ленивый импорт, если эффект реально висит)
  if (actor.effects?.some(e => e.flags?.vedmak?.dimeritium)) {
    try {
      const { dimeritiumTurn } = await import("../magic/dimeritium.mjs");
      const dim = await dimeritiumTurn(actor, context.round);
      loss += dim.loss;
      lines.push(...dim.lines);
      if (dim.stun) buttons.push({ action: "stunSave", label: "Испытание Уст", reason: "Двимерит" });
    } catch (err) { console.error("vedmak | начало хода: двимерит", err); }
  }

  // Горение портит броню каждой части тела
  if (armorWear.length) lines.push(...await wearArmor(actor, armorWear.map(loc => ({ location: loc.key, amount: 1 }))));

  const hpBefore = actor.system.hp.value;
  const wasDying = hpBefore < 0;
  const actorPatch = {};
  if (needsEconReset) actorPatch["flags.vedmak.turnEcon"] = freshTurnEcon(combat, context.round);
  if (loss > 0) {
    let remaining = loss;
    const tempHp = Number(actor.system.adrenaline?.tempHp ?? 0);
    if (tempHp > 0 && remaining > 0) {
      const absorbed = Math.min(remaining, tempHp);
      remaining -= absorbed;
      const leftTemp = tempHp - absorbed;
      actorPatch["system.adrenaline.tempHp"] = leftTemp;
      lines.push(`Временные ПЗ (адреналин) поглотили ${absorbed} (осталось ${leftTemp}).`);
    }
    const hp = hpBefore - remaining;
    if (remaining > 0) {
      actorPatch["system.hp.value"] = hp;
      if (wasDying && hp < 0 && !isImmortalPC(actor)) {
        actorPatch["system.deathSaves.penalty"] = (actor.system.deathSaves?.penalty ?? 0) + 1;
        lines.push("Урон за ход при смерти: порог испытания против смерти −1.");
      }
      lines.push(`ПЗ: ${hpBefore} → ${hp}.`);
    }
  }
  if (Object.keys(actorPatch).length) await actor.update(actorPatch);

  // Периодические испытания Уст от ранений
  for (const wound of actor.itemTypes.critWound ?? []) {
    const every = wound.system.mods.stunEvery;
    if (!every) continue;
    let due = false;
    if (every === "1d6") {
      const next = wound.system.nextStunRound;
      if (!next || context.round >= next) {
        due = !!next;
        const r = await new Roll("1d6").evaluate();
        await wound.update({ "system.nextStunRound": context.round + r.total });
      }
    } else if (context.round > 0 && context.round % every === 0) {
      due = true;
    }
    if (due) {
      lines.push(`${wound.name}: испытание Устойчивости.`);
      buttons.push({ action: "stunSave", label: "Испытание Уст", reason: wound.name });
    }
  }

  // Свежая «Потеря хвоста»: испытание Лвк после перемещения или атаки (хоумрул Tails & Wings)
  if (d.crit?.tailBalanceSave) {
    lines.push("Потеря хвоста: после каждого перемещения или атаки — испытание Лвк (1d10 ≤ Лвк), иначе сбит с ног.");
    buttons.push({ action: "tailBalanceSave", label: "Испытание Лвк (хвост)", reason: "Потеря хвоста: равновесие" });
  }

  // При смерти — испытание каждый раунд (+ «Второе дыхание», если есть кости адреналина)
  if (actor.system.hp.value < 0 && !actor.statuses.has("dead") && isImmortalPC(actor)) {
    lines.push(`Бессмертие: при смерти, но не умирает — испытаний нет до −${-immortalFloor(actor)} ПЗ.`);
  } else if (actor.system.hp.value < 0 && !actor.statuses.has("dead") && actor.system.fx?.steelWill > 0) {
    // «Крепче стали»: испытаний против смерти нет, пока не получит новый урон (строка — в treeStartOfTurn)
  } else if (actor.system.hp.value < 0 && !actor.statuses.has("dead")) {
    lines.push(wasDying ? "При смерти: испытание против смерти." : "Персонаж при смерти: испытание против смерти.");
    buttons.push({ action: "deathSave", label: "Испытание против смерти" });
    if (actor.type === "character" && game.settings.get("vedmak", "adrenaline") && (actor.system.adrenaline?.value ?? 0) > 0) {
      lines.push(`Адреналин (${actor.system.adrenaline.value} кост.): доступно «Второе дыхание».`);
      buttons.push({ action: "adrenalineSurge", label: `Второе дыхание (${actor.system.adrenaline.value} кост.)` });
    }
  }

  // Зелье берсерка / ловушка «Бешенство»: каждый ход Стойкость, провал — атакует ближайшего
  let berserkTarget = null;
  const berserk = actor.effects.find(e => e.active && e.flags?.vedmak?.berserk);
  if (berserk) {
    const dc = berserk.flags.vedmak.berserk.dc ?? 16;
    const frenzied = !!berserk.flags.vedmak.berserk.frenzied;
    const near = nearestBerserkTarget(actor);
    const stateLabel = frenzied ? "Исступление активно" : "Сдержано";
    const nearNote = near ? ` Ближайшая цель: ${near.name} (${near.distance} м).` : "";
    lines.push(`${berserk.name} (${stateLabel}): Стойкость СЛ ${dc}, при провале в этот ход атакует ближайшего.${nearNote}`);
    buttons.push({ action: "berserkSave", label: `Стойкость СЛ ${dc}`, reason: berserk.name });
    if (frenzied && near) {
      berserkTarget = { tokenUuid: near.tokenUuid, actorUuid: near.actorUuid, name: near.name, distance: near.distance };
      buttons.push({ action: "berserkFocusTarget", label: `Цель: ${near.name} (${near.distance} м)`, reason: berserk.name });
    }
  }

  // Хлороформ: без сознания, пока не пройдёт испытание Уст
  const asleep = actor.effects.find(e => e.active && e.flags?.vedmak?.wakeSave);
  if (asleep) {
    lines.push(`${asleep.name}: без сознания — испытание Уст, чтобы очнуться.`);
    buttons.push({ action: "wakeSave", label: "Испытание Уст: очнуться", reason: asleep.name });
  }

  // Страх (ужас): штраф −3 против источника, нельзя добровольно приближаться; в начале хода — проверка Храбрости
  const fear = fearEffect(actor);
  if (fear) {
    const dc = Number(fear.getFlag("vedmak", "fearDc")) || FEAR_DEFAULT_DC;
    const src = resolveActor(fear.getFlag("vedmak", "fearSource"));
    const who = src ? ` перед ${src.name}` : "";
    lines.push(`Страх${who}: −3 к атакам против источника, нельзя добровольно приближаться. Проверка Храбрости СЛ ${dc}, чтобы преодолеть страх.`);
    buttons.push({ action: "fearSave", label: `Храбрость СЛ ${dc}`, reason: src ? `Страх: ${src.name}` : "Страх" });
  }

  // Кнопки снятия активных боевых состояний прямо на карточке хода (стр. 161)
  if (has("burning")) buttons.push({ action: "clearStatus", status: "burning", label: "Потушить огонь" });
  if (has("bleeding")) buttons.push({ action: "clearStatus", status: "bleeding", label: `Остановить кровь (СЛ ${bleedStopDc(actor, 15)})` });
  if (has("poisoned")) buttons.push({ action: "clearStatus", status: "poisoned", label: "Стойкость от яда (СЛ 15)" });
  if (has("disoriented")) {
    lines.push("Дезориентирован: полный ход на испытание Уст, чтобы прийти в себя.");
    buttons.push({ action: "clearStatus", status: "disoriented", label: "Очнуться (Уст)" });
  }
  if (has("frozen")) {
    lines.push("Заморожен: Сила СЛ 16 действием, чтобы сломать лёд.");
    buttons.push({ action: "clearStatus", status: "frozen", label: "Сломать лёд (Сила СЛ 16)" });
  }
  if (has("grappled")) {
    lines.push("В захвате: не может отойти, −2 к физическим действиям. Действие — вырваться (Борьба или Атлетика против Борьбы удерживающего).");
    buttons.push({ action: "escapeGrapple", label: "Вырваться из захвата" });
  }
  if (has("nauseated") && context.round % 3 === 0) {
    lines.push(`Тошнота: d10 должен быть меньше Тел (${sys.stats.body.total}).`);
    buttons.push({ action: "clearStatus", status: "nauseated", label: `Тошнота (d10 < ${sys.stats.body.total})` });
  }

  // Заклинания с необязательным продлением за Вын: кнопка «Продлить (−N Вын)» (и «Завершить» при pendingExpire) на карточке хода
  for (const eff of actor.effects.filter(e => e.active && e.flags?.vedmak?.maintainOptional)) {
    const opt = eff.flags.vedmak.maintainOptional;
    const left = eff.flags.vedmak.timed?.rounds ?? 0;
    const cost = opt.cost ?? 0;
    lines.push(`«${opt.name}»${left ? ` (осталось ${left} р.)` : ""}: можно продлить на раунд за ${cost} Вын.`);
    buttons.push({ action: "extendSpell", effectId: eff.id, label: `Продлить «${opt.name}» (−${cost} Вын)` });
    if (eff.flags.vedmak.timed?.pendingExpire) {
      buttons.push({ action: "declineExtendSpell", effectId: eff.id, label: `Завершить «${opt.name}»` });
    }
  }

  if (!lines.length) return;
  // Токен того, чей ход начался: v14 зовёт _onStartTurn и для пропущенных ходов, а combat.combatant тогда уже другой
  const tokenUuid = context.combatant?.token?.uuid ?? actor.token?.uuid ?? null;
  await postCard({
    template: "systems/vedmak/templates/chat/turn.hbs",
    data: { name: actor.name, img: actor.img, round: context.round, lines, buttons, tokenUuid, actorUuid: actor.uuid },
    actor, flags: { turn: { actorUuid: actor.uuid, round: context.round, ...(berserkTarget ? { berserkTarget } : {}) } },
    // Карточку создаёт клиент ведущего: у актора игрока она не должна стать «Ведущему» из-за режима его чата
    messageMode: proxyMessageMode(actor, defaultMessageMode())
  });
}
