// Кнопки боевых карточек в чате.

import { defend, bestDefense } from "./defense.mjs";
import { repeatAttack } from "./attack.mjs";
import { damageFromDefense, requestApplyDamage, requestUndoDamage, explodeAmmo, hitStatusDone, damageQuotaUsed, defenseDamageApplied } from "./damage.mjs";
import { unappliedDamageForDefense } from "./damage/apply.mjs";
import { rollStunSave, deathSaveDialog, rollFearSave, clearStatusCheck, escapeGrapple, clearGrappleStatuses, rollTailBalanceSave } from "./saves.mjs";
import { resolveActor, asGM, doneKey, sourceOfResult, proxyMessageMode, defaultMessageMode } from "./common.mjs";
import { CRIT_LEVELS, critLevelFor } from "../config/combat.mjs";
import { esc, renderTemplate } from "../util.mjs";
import { requestSpellEffects, ritualFocus, extendOptionalSpell, declineOptionalSpell } from "../magic/effects.mjs";
import { stubbornReroll } from "../character/stubborn.mjs";
import { registeredChatAction } from "./chat-actions.mjs";
import { markButtonDone } from "../core/cards.mjs";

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
  },

  /** Автозащита за игрока/цель (ГМ, PLAN 4.363): когда игрок отошёл или нужно быстро отыграть толпу. */
  async autoDefendTarget(message) {
    if (!game.user.isGM) return ui.notifications.warn("Автозащита за цель доступна только ведущему.");
    const atk = message.flags?.vedmak?.attack;
    if (!atk || atk.reverted) return;
    const defended = message.flags?.vedmak?.defended ?? {};
    const targets = (atk.targets ?? []).filter(t => {
      const dk = doneKey(t.tokenUuid ?? t.actorUuid);
      return !(defended[dk] && game.messages.has(defended[dk]));
    });
    if (!targets.length) return ui.notifications.info("Все цели этой атаки уже защитились.");
    const attacker = resolveActor(atk.attacker?.tokenUuid) ?? resolveActor(atk.attacker?.actorUuid);
    const mode = proxyMessageMode(attacker, atk.config?.messageMode ?? defaultMessageMode());
    let count = 0;
    for (const target of targets) {
      const actor = resolveActor(target.tokenUuid) ?? resolveActor(target.actorUuid);
      if (!actor) continue;
      await defend(message, target, bestDefense(actor, atk), { skipDialog: true, messageMode: mode, auto: true });
      count++;
    }
    if (count) ui.notifications.info(`Выполнена автозащита для целей: ${count}.`);
  },

  /** Полный откат атаки ведущим (PLAN 4.363): возвращает Вын, боеприпас, разряженность, Удачу, Адреналин и невидимость. */
  async undoAttack(message) {
    if (!game.user.isGM) return ui.notifications.warn("Откатить атаку может только ведущий.");
    const f = message.flags?.vedmak;
    if (f?.defensePrompt || f?.cast) return;
    const atk = f?.attack;
    if (!atk) return;
    if (atk.reverted) return ui.notifications.info("Эта атака уже отменена.");
    const meta = atk.undoMeta ?? {};
    const actor = resolveActor(atk.attacker?.tokenUuid) ?? resolveActor(atk.attacker?.actorUuid);
    const refundNotes = [];
    if (actor) {
      const upd = {};
      if (meta.staSpent > 0 && (actor.system.sta?.max ?? 0) > 0) {
        upd["system.sta.value"] = Math.min(actor.system.sta.max, (Number(actor.system.sta.value) || 0) + meta.staSpent);
        refundNotes.push(`+${meta.staSpent} Вын`);
      }
      if (meta.luckSpent > 0 && actor.system.luck) {
        upd["system.luck.value"] = Math.min(actor.system.luck.max ?? 99, (Number(actor.system.luck.value) || 0) + meta.luckSpent);
        refundNotes.push(`+${meta.luckSpent} Удачи`);
      }
      if (meta.adrenSpent > 0 && actor.system.adrenaline) {
        upd["system.adrenaline.value"] = (Number(actor.system.adrenaline.value) || 0) + meta.adrenSpent;
        refundNotes.push(`+${meta.adrenSpent} Адреналина`);
      }
      if (Object.keys(upd).length) await actor.update(upd);
      if (meta.ammoItemId && meta.ammoConsumed !== false) {
        const ammo = actor.items.get(meta.ammoItemId);
        if (ammo) {
          await ammo.update({ "system.quantity": (Number(ammo.system.quantity) || 0) + 1 });
          refundNotes.push(`+1 ${ammo.name}`);
        }
      }
      if (meta.setUnloaded && meta.wasLoaded !== false && meta.weaponItemId) {
        const wep = actor.items.get(meta.weaponItemId);
        if (wep?.getFlag("vedmak", "unloaded")) {
          await wep.unsetFlag("vedmak", "unloaded");
          refundNotes.push("заряжено");
        }
      }
      if (meta.droppedInvis) {
        await actor.toggleStatusEffect("invisible", { active: true });
        refundNotes.push("невидимость");
      }
    }
    const nextNotes = [...(atk.notes ?? []), `Откат ведущего${refundNotes.length ? ` (${refundNotes.join(", ")})` : ""}.`];
    const nextAtk = { ...atk, reverted: true, notes: nextNotes };
    const content = await renderTemplate("systems/vedmak/templates/chat/attack.hbs", { ...nextAtk, hasTargets: (nextAtk.targets?.length ?? 0) > 0 });
    await message.update({ content, "flags.vedmak.attack": nextAtk });
    ui.notifications.info(`Атака отменена${refundNotes.length ? `: возвращено ${refundNotes.join(", ")}` : ""}.`);
  },

  /** Полный откат защиты ведущим (PLAN 4.363): возвращает Вын, счётчик защит, износ щита/оружия, Удачу и открывает защиту на карточке атаки. */
  async undoDefense(message) {
    if (!game.user.isGM) return ui.notifications.warn("Откатить защиту может только ведущий.");
    const def = message.flags?.vedmak?.defense;
    if (!def) return;
    if (def.reverted) return ui.notifications.info("Эта защита уже отменена.");
    const meta = def.undoMeta ?? {};
    const actor = resolveActor(def.defender?.tokenUuid) ?? resolveActor(def.defender?.actorUuid);
    const refundNotes = [];
    if (actor) {
      const upd = {};
      if (meta.staSpent > 0 && (actor.system.sta?.max ?? 0) > 0) {
        upd["system.sta.value"] = Math.min(actor.system.sta.max, (Number(actor.system.sta.value) || 0) + meta.staSpent);
        refundNotes.push(`+${meta.staSpent} Вын`);
      }
      if (meta.luckSpent > 0 && actor.system.luck) {
        upd["system.luck.value"] = Math.min(actor.system.luck.max ?? 99, (Number(actor.system.luck.value) || 0) + meta.luckSpent);
        refundNotes.push(`+${meta.luckSpent} Удачи`);
      }
      if (Object.keys(upd).length) await actor.update(upd);
      if (meta.wearItemId && meta.wearLoss > 0) {
        const it = actor.items.get(meta.wearItemId);
        if (it) {
          const srcRel = it._source?.system?.reliability;
          if (srcRel) {
            await it.update({ "system.reliability.value": Math.min(srcRel.max || 99, (Number(srcRel.value) || 0) + meta.wearLoss) });
            refundNotes.push(`+${meta.wearLoss} над. ${it.name}`);
          }
        }
      }
    }
    if (meta.combatantId) {
      const combat = (meta.combatId ? game.combats?.get(meta.combatId) : null) ?? game.combat;
      const c = combat?.combatants?.get(meta.combatantId);
      const curDef = c?.getFlag("vedmak", "defenses");
      if (c && curDef && curDef.count > 0) {
        await c.setFlag("vedmak", "defenses", { round: curDef.round, count: Math.max(0, curDef.count - 1) });
        refundNotes.push("счётчик защит −1");
      }
    }
    // Разблокируем кнопки защиты на исходной карточке атаки и на связанном приглашении скрытой атаки
    const dk = doneKey(def.defender?.tokenUuid ?? def.defender?.actorUuid);
    const atkMsg = def.attackMessageId ? game.messages.get(def.attackMessageId) : null;
    if (atkMsg?.flags?.vedmak?.defended?.[dk]) {
      await atkMsg.update({ [`flags.vedmak.defended.${dk}`]: _del });
    }
    if (def.attackMessageId) {
      const msgs = game.messages?.contents ?? [];
      for (let i = msgs.length - 1, lim = Math.max(0, msgs.length - 300); i >= lim; i--) {
        const m = msgs[i];
        if (m.flags?.vedmak?.defensePrompt?.attackMessageId === def.attackMessageId && m.flags?.vedmak?.defended?.[dk]) {
          await m.update({ [`flags.vedmak.defended.${dk}`]: _del });
        }
      }
    }
    const nextNotes = [...(def.notes ?? []), `Откат защиты ведущим${refundNotes.length ? ` (${refundNotes.join(", ")})` : ""}.`];
    const nextDef = { ...def, reverted: true, canDamage: false, canApplyEffects: false, notes: nextNotes };
    const content = await renderTemplate("systems/vedmak/templates/chat/defense.hbs", nextDef);
    await message.update({ content, "flags.vedmak.defense": nextDef });
    ui.notifications.info(`Защита отменена${refundNotes.length ? `: ${refundNotes.join(", ")}` : ""}.`);
  },

  /** Быстрая поправка итога броска ведущим (±N на карточках атаки, защиты и проверки, PLAN 4.363). */
  async tweakRollTotal(message) {
    if (!game.user.isGM) return ui.notifications.warn("Править итог броска может только ведущий.");
    const f = message.flags?.vedmak ?? {};
    if (f.defensePrompt || f.cast) return;
    const kind = f.attack ? "attack" : f.defense ? "defense" : f.check ? "check" : "";
    if (!kind) return;
    const delta = await foundry.applications.api.DialogV2.prompt({
      window: { title: "Поправка итога броска (ГМ)", icon: "fa-solid fa-sliders" },
      classes: ["vedmak", "vedmak-dialog"],
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group"><label>Сдвиг итога (±число)</label><input type="number" name="delta" value="1" step="1" autofocus></div>
        <div class="form-group"><label>Причина (необязательно)</label><input type="text" name="reason" placeholder="Например: укрытие, возвышенность, забытый бонус"></div>
      </div>`,
      ok: {
        label: "Применить",
        callback: (_e, btn) => ({
          delta: Math.trunc(Number(btn.form.elements.delta?.value) || 0),
          reason: String(btn.form.elements.reason?.value ?? "").trim()
        })
      },
      rejectClose: false
    });
    if (!delta || !delta.delta) return;
    const sign = delta.delta > 0 ? `+${delta.delta}` : `−${Math.abs(delta.delta)}`;
    const noteTxt = `Поправка ГМ: ${sign}${delta.reason ? ` (${delta.reason})` : ""}.`;

    if (kind === "attack") {
      const next = foundry.utils.deepClone(f.attack);
      next.roll = { ...next.roll, total: (Number(next.roll?.total) || 0) + delta.delta };
      next.notes = [...(next.notes ?? []), noteTxt];
      const content = await renderTemplate("systems/vedmak/templates/chat/attack.hbs", { ...next, hasTargets: (next.targets?.length ?? 0) > 0 });
      await message.update({ content, "flags.vedmak.attack": next });
      const msgs = game.messages?.contents ?? [];
      for (let i = msgs.length - 1, lim = Math.max(0, msgs.length - 300); i >= lim; i--) {
        const m = msgs[i];
        if (m.flags?.vedmak?.defensePrompt?.attackMessageId === message.id && m.flags?.vedmak?.attack) {
          await m.update({ "flags.vedmak.attack.roll.total": next.roll.total });
        }
      }
    } else if (kind === "defense") {
      const next = foundry.utils.deepClone(f.defense);
      next.total = (Number(next.total) || 0) + delta.delta;
      if (next.roll) next.roll = { ...next.roll, total: next.total };
      if (next.dc !== null && next.dc !== undefined) next.dc = next.total;
      const atkTotal = Number(next.attack?.total) || 0;
      next.margin = atkTotal - next.total;
      next.hit = next.defense === "dispel" ? next.margin >= 0 : next.margin > 0;
      next.damageOnBlock = !next.hit && next.defense === "brawlBlock" && !next.attack?.noDamage && !next.attack?.weapon?.unarmed;
      next.fixedLocation = next.damageOnBlock
        ? (["rightArm", "leftArm"].includes(next.fixedLocation) ? next.fixedLocation : (Math.random() < 0.5 ? "rightArm" : "leftArm"))
        : (next.attack?.fixedLocation || "");
      const critAllowed = !next.attack?.spell || next.attack.spell.canCrit;
      const afterHit = next.hit ? (next.attack?.weapon?.ammo?.afterHit ?? 0) : 0;
      const critLevel = next.hit && critAllowed && !next.auto && !next.attack?.noDamage ? critLevelFor(next.margin + afterHit) : null;
      next.critLevel = next.damageOnBlock ? null : critLevel;
      next.critLabel = critLevel && !next.damageOnBlock ? CRIT_LEVELS[critLevel].label : "";
      next.canDamage = (next.hit || next.damageOnBlock) && !next.attack?.noDamage;
      const spell = next.attack?.spell ?? null;
      next.canApplyEffects = Boolean(next.hit && spell && next.attack?.noDamage && (spell.statuses?.length || spell.regen || spell.hex || spell.buff));
      next.hitStatusLabel = next.hit && next.attack?.hitStatus ? [
        [next.attack.hitStatus, next.attack.hitStatus2].filter(Boolean)
          .map(id => CONFIG.statusEffects.find(s => s.id === id)?.name ?? id).join(" и "),
        next.attack.hitRemoveStatuses?.length ? "разрыв захвата" : ""
      ].filter(Boolean).join(" · ") : "";
      next.showHitText = Boolean(next.hit && next.attack?.hitText);
      next.stunSave = Boolean(next.hit && next.attack?.stunSaveMod !== null && next.attack?.stunSaveMod !== undefined && next.attack?.noDamage);
      next.notes = [...(next.notes ?? []), noteTxt];
      const content = await renderTemplate("systems/vedmak/templates/chat/defense.hbs", next);
      await message.update({ content, "flags.vedmak.defense": next });
    } else if (kind === "check") {
      const next = foundry.utils.deepClone(f.check);
      next.total = (Number(next.total) || 0) + delta.delta;
      if (next.dc !== null && next.dc !== undefined) {
        next.margin = next.total - next.dc;
        next.success = next.total > next.dc;
      }
      const nextParts = [...(next.parts ?? []), { label: delta.reason ? `Поправка ГМ (${delta.reason})` : "Поправка ГМ", value: delta.delta }];
      next.parts = nextParts;
      const content = await renderTemplate("systems/vedmak/templates/chat/check.hbs", next);
      await message.update({ content, "flags.vedmak.check": next });
    }
    ui.notifications.info(`Итог броска изменён (${sign}).`);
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
  const applied = (button, caption) => markButtonDone(button, caption, { applied: true, tooltip: caption });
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
  if (flags?.swarmDefended) {
    for (const b of html.querySelectorAll('[data-vedmak="swarmDefend"][data-row]')) {
      const id = flags.swarmDefended[b.dataset.row];
      if (!id || !game.messages.has(id)) continue;
      if (game.messages.get(id)?.flags?.vedmak?.defense?.reverted) continue;
      done(b, "Защита уже брошена");
    }
  }
  if (flags?.swarmDamaged) {
    for (const b of html.querySelectorAll('[data-vedmak="swarmDamage"][data-row]')) {
      const id = flags.swarmDamaged[b.dataset.row];
      if (!id || !game.messages.has(id)) continue;
      const dmgFlag = game.messages.get(id)?.flags?.vedmak?.damage;
      if (dmgFlag?.reverted) continue;
      const dmgApplied = !!(dmgFlag?.applied && !dmgFlag?.reverted);
      done(b, dmgApplied ? "Урон уже применён" : "Урон уже брошен");
    }
  }
  if (flags?.damaged && game.messages.has(flags.damaged)) {
    const dmgFlag = game.messages.get(flags.damaged)?.flags.vedmak?.damage;
    const dmgApplied = !!(dmgFlag?.applied && !dmgFlag?.reverted) || defenseDamageApplied(message);
    if (!dmgFlag?.reverted || dmgApplied) {
      for (const b of html.querySelectorAll('[data-vedmak="damage"]')) {
        done(b, dmgApplied ? "Урон уже применён" : "Урон уже брошен");
        b.innerHTML = `<i class="fa-solid fa-check" aria-hidden="true"></i> ${dmgApplied ? "Урон применён" : "Урон брошен"}`;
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
      b.innerHTML = `<i class="fa-solid fa-check" aria-hidden="true"></i> Урон уже применён`;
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
  if (flags?.attack?.reverted || flags?.defense?.reverted) {
    html.querySelector(".vedmak-card")?.classList.add("is-reverted");
  }
  // Встроенные инструменты ведущего на боевых карточках (Автозащита, ±Итог, Откат атаки/защиты — PLAN 4.363)
  if (game.user.isGM && (flags?.attack || flags?.defense || flags?.check)) {
    const card = html.querySelector(".vedmak-card");
    if (card && !card.querySelector(".vd-gm-card-ctl")) {
      const bar = document.createElement("div");
      bar.className = "vd-gm-card-ctl vd-gm-only";
      const btns = [];
      if (flags.attack && !flags.attack.reverted && !flags.defensePrompt) {
        const hasPending = (flags.attack.targets ?? []).some(t => {
          const dk = doneKey(t.tokenUuid ?? t.actorUuid);
          return !(flags.defended?.[dk] && game.messages.has(flags.defended[dk]));
        });
        if (hasPending) {
          btns.push(`<button type="button" data-vedmak="autoDefendTarget" data-tooltip="Бросить лучшую защиту за все не защитившиеся цели"><i class="fa-solid fa-shield"></i> Автозащита</button>`);
        }
        if (!flags.cast) {
          btns.push(`<button type="button" data-vedmak="tweakRollTotal" data-tooltip="Подправить итог броска (±N)"><i class="fa-solid fa-sliders"></i> ±Итог</button>`);
          btns.push(`<button type="button" data-vedmak="undoAttack" data-tooltip="Откатить атаку и вернуть потраченные ресурсы"><i class="fa-solid fa-rotate-left"></i> Откат</button>`);
        }
      } else if (flags.defense && !flags.defense.reverted) {
        btns.push(`<button type="button" data-vedmak="tweakRollTotal" data-tooltip="Подправить итог защиты (±N)"><i class="fa-solid fa-sliders"></i> ±Итог</button>`);
        btns.push(`<button type="button" data-vedmak="undoDefense" data-tooltip="Откатить защиту, вернуть Вын/износ и открыть защиту на атаке"><i class="fa-solid fa-rotate-left"></i> Откат</button>`);
      } else if (flags.check && !flags.defensePrompt && !flags.cast) {
        btns.push(`<button type="button" data-vedmak="tweakRollTotal" data-tooltip="Подправить итог проверки (±N)"><i class="fa-solid fa-sliders"></i> ±Итог</button>`);
      }
      if (btns.length) {
        bar.innerHTML = btns.join("");
        card.append(bar);
      }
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
