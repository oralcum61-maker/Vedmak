// Кнопки боевых карточек в чате.

import { defend } from "./defense.mjs";
import { repeatAttack } from "./attack.mjs";
import { damageFromDefense, requestApplyDamage, requestUndoDamage, explodeAmmo, hitStatusDone, damageQuotaUsed, defenseDamageApplied } from "./damage.mjs";
import { unappliedDamageForDefense } from "./damage/apply.mjs";
import { rollStunSave, deathSaveDialog, rollFearSave, clearStatusCheck, escapeGrapple, clearGrappleStatuses, rollTailBalanceSave } from "./saves.mjs";
import { resolveActor, asGM, doneKey, sourceOfResult } from "./common.mjs";
import { requestSpellEffects, ritualFocus, extendOptionalSpell, declineOptionalSpell } from "../magic/effects.mjs";
import { stubbornReroll } from "../character/stubborn.mjs";
import { registeredChatAction } from "./chat-actions.mjs";

// Реестр зарегистрированных действий живёт в chat-actions.mjs; отсюда он переэкспортирован для старых вызовов.
export { registerChatAction } from "./chat-actions.mjs";

/** Встроенные действия кнопок боевых карточек; зарегистрированные в chat-actions.mjs проверяются первыми. */
const ACTIONS = {
  // «Упрямство» людей: переброс проваленной проверки (character/stubborn.mjs)
  async stubborn(message) {
    return stubbornReroll(message);
  },

  async defend(message, button, event) {
    const row = button.closest(".target-row");
    const target = { tokenUuid: row?.dataset.targetToken || null, actorUuid: row?.dataset.targetActor || null };
    return defend(message, target, button.dataset.defense, { skipDialog: event.shiftKey });
  },

  repeatAttack: message => repeatAttack(message),

  damage: (message, button, event) => damageFromDefense(message, { skipDialog: event.shiftKey }),

  applyDamage: message => requestApplyDamage(message),
  undoDamage: message => requestUndoDamage(message),

  // Взрывной боеприпас: урон всем в радиусе от цели
  ammoExplode: message => explodeAmmo(message),

  applySpellEffects: message => requestSpellEffects(message),

  ritualFocus: message => ritualFocus(message),

  async applyHitStatus(message) {
    const def = message.flags.vedmak?.defense;
    if (!def?.hit || !def.attack.hitStatus) return;
    if (hitStatusDone(message)) return ui.notifications.info("Состояние от приёма уже наложено.");
    const attacker = resolveActor(def.attack.attacker.tokenUuid) ?? resolveActor(def.attack.attacker.actorUuid);
    if (!game.user.isGM && !attacker?.isOwner) return ui.notifications.warn("Применить эффект может атакующий или ведущий.");
    // messageId — карточка защиты: по ней ведущий проверяет, что просит атакующий, а цель — из этой карточки
    for (const status of [def.attack.hitStatus, def.attack.hitStatus2].filter(Boolean)) {
      await asGM("setStatus", { uuid: def.defender.tokenUuid ?? def.defender.actorUuid, status, active: true, messageId: message.id });
    }
    for (const status of def.attack.hitRemoveStatuses ?? []) {
      await asGM("setStatus", { uuid: def.defender.tokenUuid ?? def.defender.actorUuid, status, active: false, messageId: message.id });
    }
  },

  async stunSave(message, button) {
    const actor = actorFrom(button);
    if (!actor) return;
    return rollStunSave(actor, { mod: Number(button.dataset.mod) || 0, reason: button.dataset.reason ?? "" });
  },

  async deathSave(message, button) {
    const actor = actorFrom(button);
    if (!actor) return;
    return deathSaveDialog(actor);
  },

  async tailBalanceSave(message, button) {
    const actor = resolveActor(button.dataset.token)
      ?? resolveActor(message.flags.vedmak?.attack?.attacker?.tokenUuid)
      ?? resolveActor(button.dataset.actor)
      ?? resolveActor(button.dataset.fallback)
      ?? resolveActor(message.flags.vedmak?.attack?.attacker?.actorUuid);
    if (!actor) { ui.notifications.warn("Персонаж не найден."); return; }
    if (!actor.isOwner) { ui.notifications.warn(`Бросок за «${actor.name}» делает его владелец или ведущий.`); return; }
    return rollTailBalanceSave(actor, { reason: button.dataset.reason || "Потеря хвоста: равновесие" });
  },

  async fearSave(message, button, event) {
    const actor = actorFrom(button);
    if (!actor) return;
    return rollFearSave(actor, { reason: button.dataset.reason ?? "", skipDialog: event.shiftKey });
  },

  async clearStatus(message, button, event) {
    const actor = actorFrom(button);
    if (!actor) return;
    return clearStatusCheck(actor, button.dataset.status, { skipDialog: event.shiftKey });
  },

  async escapeGrapple(message, button, event) {
    const actor = actorFrom(button);
    if (!actor) return;
    return escapeGrapple(actor, { skipDialog: event.shiftKey });
  },

  async clearGrapple(message, button) {
    const actor = actorFrom(button);
    if (!actor) return;
    await clearGrappleStatuses(actor);
  },

  async extendSpell(message, button) {
    const actor = actorFrom(button);
    if (!actor) return;
    return extendOptionalSpell(actor, button.dataset.effectId);
  },

  async declineExtendSpell(message, button) {
    const actor = actorFrom(button);
    if (!actor) return;
    return declineOptionalSpell(actor, button.dataset.effectId);
  },

  // Удар двимеритовым протезом (prosthetics.mjs): касание двимерита у цели, бросает её владелец
  async dimeritiumTouch(message, button) {
    const actor = actorFrom(button);
    if (!actor) return;
    const { touchDimeritium } = await import("../magic/dimeritium.mjs");
    return touchDimeritium(actor);
  }
};

/**
 * Сколько действий кнопок карточек ещё идёт. Действие часто правит флаги своей карточки до конца работы
 * (переработка ставит «переработано» до броска) — карточка перерисовывается, кнопка отцепляется, и по ней уже
 * не понять, что действие закончилось. Обход карточек в автотестах ждёт, пока счётчик не обнулится.
 */
let running = 0;
export const chatActionsRunning = () => running;

function actorFrom(button) {
  const actor = resolveActor(button.dataset.token) ?? resolveActor(button.dataset.actor) ?? resolveActor(button.dataset.fallback);
  if (!actor) { ui.notifications.warn("Персонаж не найден."); return null; }
  if (!actor.isOwner) { ui.notifications.warn(`Бросок за «${actor.name}» делает его владелец или ведущий.`); return null; }
  return actor;
}

/**
 * Погасить кнопки уже сделанного броска: защиты цели, по которой защита брошена, и урона после броска урона.
 * Ведущему кнопка броска остаётся (повтор с подтверждением), но приглушена. Кнопки применения (эффекты, статус от
 * приёма, урон, исход дуэли) после применения гаснут у всех и подписываются: второй щелчок ударил бы ещё раз.
 */
function markDoneButtons(message, html) {
  const flags = message.flags.vedmak;
  const done = (button, tooltip) => {
    button.dataset.tooltip = tooltip;
    if (game.user.isGM) button.style.opacity = "0.5";
    else button.disabled = true;
  };
  const applied = (button, caption) => {
    button.dataset.tooltip = caption;
    button.dataset.done = "1";
    button.disabled = true;
    button.classList.add("vd-applied");
    button.textContent = `✓ ${caption}`;
  };
  if (flags?.fumbleApplied) {
    for (const button of html.querySelectorAll("[data-vedmak='applyFumble']")) done(button, "Последствия уже применены");
  }
  if (flags?.defended) {
    for (const row of html.querySelectorAll(".target-row[data-target-token], .target-row[data-target-actor]")) {
      const id = flags.defended[doneKey(row.dataset.targetToken || row.dataset.targetActor)];
      if (!id || !game.messages.has(id)) continue;
      for (const b of row.querySelectorAll('[data-vedmak="defend"], [data-vedmak="verbalDefend"]')) done(b, "Защита уже брошена");
    }
  }
  if (flags?.damaged && game.messages.has(flags.damaged)) {
    const dmgFlag = game.messages.get(flags.damaged)?.flags.vedmak?.damage;
    const dmgApplied = !!(dmgFlag?.applied && !dmgFlag?.reverted) || defenseDamageApplied(message);
    if (!dmgFlag?.reverted || dmgApplied) {
      for (const b of html.querySelectorAll('[data-vedmak="damage"]')) {
        done(b, dmgApplied ? "Урон уже применён" : "Урон уже брошен");
        b.textContent = dmgApplied ? "✓ Урон применён" : "✓ Урон брошен";
      }
    }
  }
  if (flags?.defense?.effectsApplied) {
    for (const b of html.querySelectorAll('[data-vedmak="applySpellEffects"]')) applied(b, "Эффекты применены");
  }
  if (hitStatusDone(message)) {
    for (const b of html.querySelectorAll('[data-vedmak="applyHitStatus"]')) applied(b, `${b.textContent.trim()}: применено`);
  }
  // Подстраховка к шаблону: применённая карточка урона кнопку «Применить» уже не рисует; дубль по той же защите
  // приглушаем (ведущему — с подтверждением, игроку — закрыта)
  if (flags?.damage?.applied) {
    for (const b of html.querySelectorAll('[data-vedmak="applyDamage"]')) applied(b, "Урон применён");
  } else if (flags?.damage && damageQuotaUsed(message)) {
    for (const b of html.querySelectorAll('[data-vedmak="applyDamage"]')) {
      done(b, "Урон по этой атаке уже применён другой карточкой");
      b.textContent = "✓ Урон уже применён";
    }
  }
  if (flags?.verbal?.kind === "outcome" && flags.verbal.applied) {
    for (const b of html.querySelectorAll('[data-vedmak="verbalApply"]')) applied(b, "Решительность снята");
  }
  if (flags?.mishap?.applied) {
    for (const b of html.querySelectorAll('[data-vedmak="ctMishapCrit"]')) applied(b, "Крит применён");
  }
  if (flags?.pulseDone && typeof flags.pulseDone === "object") {
    for (const b of html.querySelectorAll("[data-vedmak]")) {
      const act = b.dataset.vedmak;
      const targetId = b.dataset.pulseKey || b.dataset.rumorId || b.dataset.estate || b.dataset.effectId || "";
      let hit = null;
      if (b.dataset.pulseKey) hit ||= flags.pulseDone[doneKey(b.dataset.pulseKey)] ?? flags.pulseDone[b.dataset.pulseKey];
      if (targetId) {
        hit ||= flags.pulseDone[doneKey(`${act}:${targetId}`)]
          ?? flags.pulseDone[`${act}:${targetId}`]
          ?? flags.pulseDone[doneKey(`${act}_${targetId}`)];
        if (typeof flags.pulseDone[act] === "object" && flags.pulseDone[act]) {
          hit ||= flags.pulseDone[act][doneKey(targetId)] ?? flags.pulseDone[act][targetId];
        }
        if (b.dataset.rumorId) hit ||= flags.pulseDone[doneKey(b.dataset.rumorId)] ?? flags.pulseDone[b.dataset.rumorId];
      } else {
        const direct = flags.pulseDone[act];
        if (direct && typeof direct !== "object") hit ||= direct;
      }
      if (hit) applied(b, typeof hit === "string" ? hit : b.textContent.trim());
    }
  }
}

let chatListenersRegistered = false;
const activeChatClicks = new Set();
const lastChatClickAt = new Map();
const CLICK_GUARD_MS = 80;

function chatClickKey(messageId, button) {
  const row = button.closest(".target-row");
  const sub = row?.dataset.targetToken || row?.dataset.targetActor
    || button.dataset.defense || button.dataset.status || button.dataset.effectId
    || button.dataset.pulseKey || button.dataset.rumorId || button.dataset.estate || "";
  return `${messageId}:${button.dataset.vedmak}:${sub}`;
}

async function handleChatActionClick(event) {
  const button = event.target instanceof Element ? event.target.closest(".chat-message [data-vedmak]") : null;
  if (!button) return;
  event.preventDefault();
  if (button.dataset.done || button.dataset.vdBusy || button.disabled) return;
  const li = button.closest(".chat-message[data-message-id]");
  const message = li ? game.messages?.get(li.dataset.messageId) : null;
  if (!message) return;
  const action = registeredChatAction(button.dataset.vedmak) ?? ACTIONS[button.dataset.vedmak];
  if (!action) return;
  const clickKey = chatClickKey(message.id, button);
  const now = Date.now();
  if (activeChatClicks.has(clickKey) || now - (lastChatClickAt.get(clickKey) ?? 0) < CLICK_GUARD_MS) return;
  lastChatClickAt.set(clickKey, now);
  activeChatClicks.add(clickKey);
  button.dataset.vdBusy = "1";
  button.disabled = true;
  running++;
  try {
    await action(message, button, event);
  } catch (err) {
    console.error("vedmak |", err);
    ui.notifications.error(err.message);
  } finally {
    running--;
    activeChatClicks.delete(clickKey);
    delete button.dataset.vdBusy;
    if (lastChatClickAt.size > 64) lastChatClickAt.clear();
    // Применённое (отметка в карточке) не оживает: кнопка гаснет до перерисовки карточки
    if (!button.dataset.done) button.disabled = false;
  }
}

export function registerChatListeners() {
  if (chatListenersRegistered) return;
  chatListenersRegistered = true;

  // Один делегированный слушатель для кнопок карточек во всех окнах чата (#chat-log, popout, #chat-notifications)
  document.addEventListener("click", handleChatActionClick);

  // Ведущий удалил карточку результата (защиту, урон, исход дуэли) — кнопка на карточке-источнике должна вернуться.
  // Погасла она при отрисовке источника, а при удалении результата источник сам не перерисовывается
  Hooks.on("deleteChatMessage", message => {
    const source = sourceOfResult(message);
    if (source) ui.chat?.updateMessage(source)?.catch?.(err => console.error("vedmak | перерисовка карточки", err));
  });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!html.dataset.messageId && message?.id) html.dataset.messageId = message.id;
    // Сообщение с карточкой системы — отдельный класс: раньше CSS искал её селектором :has(),
    // и браузер перепроверял его на каждое изменение в чате. Прочие (текст, речь, действие, шёпот, броски ядра) —
    // своим классом: та же рамка, что у карточек, вместо светлого пергамента ядра
    const card = html.querySelector(".vedmak-card");
    html.classList.add(card ? "vedmak-message" : "vedmak-plain");
    // Цвет автора ядро ставит рамке прямо в style — рамка остаётся стальной, цвет уходит нитью по верху шапки
    const author = html.style.borderColor;
    if (author) {
      html.style.removeProperty("border-color");
      html.style.setProperty("--vd-author", author);
      html.classList.add("vd-authored");
    }
    markDoneButtons(message, html);
    if (!game.user.isGM) {
      for (const el of html.querySelectorAll(".vd-gm-only")) el.remove();
    }
    // Помечаем пустые контейнеры и старые карточки с .card-title классами (вместо CSS :has() на каждом сообщении чата)
    if (card) {
      for (const el of card.querySelectorAll(".card-body")) {
        el.classList.toggle("vd-empty", el.childElementCount === 0);
      }
      for (const el of card.querySelectorAll(".card-buttons")) {
        el.classList.toggle("vd-empty", !el.querySelector("button"));
      }
      for (const child of card.children) {
        if (child.classList.contains("card-title")) { card.classList.add("vd-has-title"); break; }
      }
    }
  });
  // Урон по карточке применён или откачен — перерисовать её защиту и соседние карточки урона по той же защите
  Hooks.on("updateChatMessage", (message, changes) => {
    if (!foundry.utils.hasProperty(changes, "flags.vedmak.damage.applied")
      && !foundry.utils.hasProperty(changes, "flags.vedmak.damage.reverted")) return;
    const source = sourceOfResult(message);
    if (source) ui.chat?.updateMessage(source)?.catch?.(err => console.error("vedmak | перерисовка карточки", err));
    const defId = message.flags.vedmak?.damage?.defenseMessageId;
    if (!defId) return;
    for (const m of unappliedDamageForDefense(defId, message.id)) {
      ui.chat?.updateMessage(m)?.catch?.(err => console.error("vedmak | перерисовка карточки", err));
    }
  });
}
