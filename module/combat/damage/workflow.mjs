// Поток броска урона из карточки защиты: диалог параметров, защита от дубликатов, взрыв и разделяющиеся боеприпасы.

import { CRIT_LEVELS, COVER, locationGlyph, locationsForActor } from "../../config/combat.mjs";
import { ctOpt, NONLETHAL_CRIT_EXTRA } from "../../config/combat-techniques.mjs";
import { resolveActor, asGM } from "../../core/sockets.mjs";
import { registerChatAction } from "../../core/chat-actions.mjs";
import { postCard } from "../../core/cards.mjs";
import { bindDialog, commonFields } from "../../dice/dialog-ui.mjs";
import { renderTemplate, defaultMessageMode, setting } from "../../util.mjs";
import { markDone, allowRepeat, doneKey, proxyMessageMode } from "../common.mjs";
import { wallCover } from "../cover.mjs";
import { getCombatHook } from "../combat-hooks.mjs";
import { computeDamage, damageText } from "./compute.mjs";
import { defenseDamageApplied, damageQuotaUsed, unappliedDamageForDefense, applyingMessages } from "./apply.mjs";

/** Защиты, по которым этот клиент прямо сейчас бросает урон: не даём автоматике и Shift-клику создать две карточки разом. */
const rollingDamage = new Set();

/** Есть ли уже карточка урона по этой карточке защиты (поиск по чату от конца до самой защиты). */
function priorDamage(message) {
  const msgs = game.messages.contents;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.id === message.id) break;
    if (m.flags.vedmak?.damage?.defenseMessageId === message.id) return true;
  }
  return false;
}

/** Урон из карточки защиты. */
export async function damageFromDefense(message, { skipDialog = false, messageMode, auto = false } = {}) {
  const def = message.flags.vedmak?.defense;
  if (!def?.canDamage) return null;
  const attacker = resolveActor(def.attack.attacker.tokenUuid) ?? resolveActor(def.attack.attacker.actorUuid);
  if (!attacker?.isOwner) return ui.notifications.warn("Бросить урон может атакующий или ведущий.");
  const target = resolveActor(def.defender.tokenUuid) ?? resolveActor(def.defender.actorUuid);
  if (!target) return ui.notifications.warn("Цель атаки не найдена.");
  // Один бросок урона на карточку защиты: повторный — только ведущим и с подтверждением
  const repeatText = `Урон по «${def.defender.name}» от этой атаки уже брошен.`;
  const prior = priorDamage(message);
  if (auto && (prior || rollingDamage.has(message.id))) return null;
  if (skipDialog && rollingDamage.has(message.id)) return null;
  if (prior && !(await allowRepeat(repeatText))) return null;

  const attack = def.attack;
  let cfg = {
    damageType: attack.weapon?.damageTypes?.[0] ?? "bludgeoning",
    location: def.fixedLocation || attack.aim || "",
    cover: "none", mod: 0, adrenaline: 0,
    nonLethalCritMode: attack.nonLethal && def.critLevel && ctOpt("nonLethalCrits") ? "knockout" : "",
    messageMode: messageMode ?? defaultMessageMode()
  };
  // Стена сцены между атакующим и целью — укрытие цели (в окне урона его можно поменять). И в ближнем бою:
  // удар через ограду, окно или пролом пробивает укрытие так же, как выстрел (стр. 155)
  {
    const wc = wallCover(attack.attacker.tokenUuid, def.defender.tokenUuid);
    if (wc) { cfg.cover = wc.key; cfg.coverAuto = true; }
  }
  if (!skipDialog) {
    cfg = await damageDialog(attack, target, cfg, attacker, def.critLevel);
    if (!cfg) return null;
    // Пока окно было открыто, урон могла бросить автоматика боя (или другой клиент) — спросить снова
    if (!prior && (priorDamage(message) || rollingDamage.has(message.id)) && !(await allowRepeat(repeatText))) return null;
  }
  if (rollingDamage.has(message.id)) return null;
  rollingDamage.add(message.id);
  try {
    // Адреналин (опционально, стр. 175): заранее заявленный в атаке + дополнительно в окне урона (+1d6, −10 Вын за кость)
    const preDeclared = Math.max(0, Number(attack.declaredAdrenaline ?? 0));
    const extraAdren = Math.max(0, Math.min(cfg.adrenaline ?? 0, attacker.system.adrenaline?.value ?? 0));
    let extraAdrenSta = 0;
    if (extraAdren) {
      const staBefore = Number(attacker.system.sta?.value ?? 0);
      const staCost = 10 * extraAdren;
      if ((attacker.system.sta?.max ?? 0) > 0 && staBefore < staCost) {
        ui.notifications.warn(`${attacker.name}: недостаточно Выносливости на адреналин (нужно ${staCost}, есть ${staBefore}).`);
        return null;
      }
      extraAdrenSta = Math.min(staBefore, staCost);
      await attacker.update({
        "system.adrenaline.value": attacker.system.adrenaline.value - extraAdren,
        "system.sta.value": Math.max(0, staBefore - staCost)
      });
    }
    const adrenaline = preDeclared + extraAdren;
    const result = await computeDamage({ attack, target, critLevel: def.critLevel, aimed: !!attack.aim && !def.fixedLocation, ...cfg, adrenaline, margin: Math.max(0, def.margin ?? 0) });
    // Расход одноразового яда с клинка выполняется при применении урона (apply.mjs), чтобы полный блок Квеном не тратил яд и работал Undo
    // Удар двимеритовым протезом: цели — касание двимерита (кнопка в карточке после применения)
    if (attack.weapon?.dimeritium) result.dimeritium = true;
    // Взрывной боеприпас: кнопка взрыва по всем в радиусе от цели (ammoExplode)
    const ammo = attack.weapon?.ammo ?? null;
    if (ammo?.explode) result.explode = { ...ammo.explode, name: ammo.name };
    const data = {
      kind: "damage",
      defenseMessageId: message.id,
      attacker: attack.attacker,
      target: def.defender,
      attackLabel: attack.label, img: attack.img,
      weaponId: attack.weapon?.id ?? null,
      extraAdren,
      extraAdrenSta,
      ...result,
      applied: false
    };
    const card = await postCard({
      template: "systems/vedmak/templates/chat/damage.hbs", data, actor: attacker,
      flags: { damage: data }, rolls: result.rolls, messageMode: cfg.messageMode
    });
    await markDone(message, card);
    // Разделяющийся боеприпас: за каждый пункт свыше защиты (не больше split) — ещё попадание полным уроном
    // оружия в случайную часть тела; каждое — своей карточкой со своей кнопкой «Применить»
    const extra = ammo?.split && !def.fixedLocation ? Math.min(ammo.split, Math.max(0, def.margin ?? 0)) : 0;
    for (let i = 1; i <= extra; i++) {
      const more = await computeDamage({ attack, target, critLevel: null, aimed: false, ...cfg, location: "", adrenaline: 0, margin: 0 });
      more.notes.unshift(`${ammo.name}: добавочное попадание ${i} из ${extra}.`);
      const moreData = { kind: "damage", defenseMessageId: message.id, attacker: attack.attacker, target: def.defender,
        attackLabel: attack.label, img: attack.img, ...more, applied: false };
      await postCard({ template: "systems/vedmak/templates/chat/damage.hbs", data: moreData, actor: attacker,
        flags: { damage: moreData }, rolls: more.rolls, messageMode: cfg.messageMode });
    }
    return card;
  } finally {
    rollingDamage.delete(message.id);
  }
}

/** Взрыв боеприпаса: урон без атаки по всем частям тела всем в радиусе от цели (и самой цели). */
export async function explodeAmmo(message) {
  const dmg = message.flags.vedmak?.damage;
  const ex = dmg?.explode;
  if (!ex) return;
  const attacker = resolveActor(dmg.attacker?.tokenUuid) ?? resolveActor(dmg.attacker?.actorUuid);
  if (!game.user.isGM && !attacker?.isOwner) return ui.notifications.warn("Взрыв применяет стрелок или ведущий.");
  const center = (() => { try { return fromUuidSync(dmg.target?.tokenUuid)?.object ?? null; } catch { return null; } })();
  const victims = center && canvas?.ready
    ? canvas.tokens.placeables.filter(t => t.actor && (game.user.isGM || !t.document.hidden)
      && Math.hypot(t.center.x - center.center.x, t.center.y - center.center.y)
      <= ex.radius * canvas.scene.grid.size / canvas.scene.grid.distance + Math.max(t.w, t.h) / 2).map(t => t.actor)
    : [resolveActor(dmg.target?.actorUuid)].filter(Boolean);
  const manualDamage = getCombatHook("manualDamage");
  if (!manualDamage) return null;
  return manualDamage(victims, { formula: ex.formula, reason: `${ex.name}: взрыв`, damageType: "elemental", where: "all" });
}

async function damageDialog(attack, target, cfg, attacker, critLevel = null) {
  const table = locationsForActor(target);
  const types = (attack.weapon?.damageTypes ?? ["bludgeoning"])
    .map(k => ({ key: k, label: CONFIG.VEDMAK.DAMAGE_TYPES[k]?.label ?? k, selected: k === cfg.damageType }));
  const formula = damageText(attack);
  const nlCritChoice = !!(attack.nonLethal && critLevel && ctOpt("nonLethalCrits"));
  const nlExtra = nlCritChoice ? (CRIT_LEVELS[critLevel]?.bonus ?? 0) + (NONLETHAL_CRIT_EXTRA[critLevel] ?? 0) : 0;
  const content = await renderTemplate("systems/vedmak/templates/dialog/damage.hbs", {
    attack, target, cfg, nlCritChoice, nlExtra,
    head: {
      title: target.name, img: attack.img, noBase: true,
      subtitle: `${attack.label} · ${attack.typeLabel} · урон ${formula}${attack.nonLethal ? " (несмертельный)" : ""}`
    },
    damageTypes: types, manyTypes: types.length > 1, singleType: types[0]?.key ?? "bludgeoning",
    locations: [{ key: "", label: "Броском", note: "d10", selected: !cfg.location, glyph: locationGlyph("") }].concat(
      Object.entries(table).map(([key, l]) => ({ key, label: l.label, note: l.mult === 0.5 ? "×½" : `×${l.mult}`, selected: key === cfg.location,
        glyph: locationGlyph(key, l) }))
    ),
    covers: Object.entries(COVER).map(([key, c]) => ({ key, label: c.label, sp: c.sp, selected: key === cfg.cover })),
    coverNote: cfg.coverAuto ? `${COVER[cfg.cover]?.label ?? ""} · стена между атакующим и целью` : COVER[cfg.cover]?.label ?? "",
    adrenalineMax: game.settings.get("vedmak", "adrenaline") && attacker.type === "character" ? (attacker.system.adrenaline?.value ?? 0) : 0,
    adrenalineDeclared: Number(attack.declaredAdrenaline ?? 0) || 0,
    adrenalineSta: attacker.system.sta?.value ?? 0,
    total: { noRoll: true, damage: `${formula}${attack.declaredAdrenaline ? ` + ${attack.declaredAdrenaline}d6` : ""}`, hint: "Броня и укрытие вычитаются после броска" },
    ...commonFields()
  });
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: `Урон: ${target.name}` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog", "damage-dialog"],
    position: { width: 520 },
    content,
    render: (event, dialog) => bindDialog(dialog, {
      extra: form => {
        const note = dialog.element.querySelector("[data-cover-note]");
        const cover = form.elements.cover?.value;
        if (note) note.textContent = `· ${COVER[cover]?.label ?? ""}${cfg.coverAuto && cover === cfg.cover ? " · стена между атакующим и целью" : ""}`;
        const out = dialog.element.querySelector("[data-total-damage]");
        if (!out) return;
        const add = Number(form.elements.mod?.value) || 0;
        const dice = (Number(attack.declaredAdrenaline) || 0) + (Number(form.elements.adrenaline?.value) || 0);
        const extraDice = Number(form.elements.adrenaline?.value) || 0;
        const adrenHint = dialog.element.querySelector("[data-adren-cost]");
        if (adrenHint) {
          const staCost = extraDice * 10;
          const staNow = attacker.system.sta?.value ?? 0;
          adrenHint.textContent = extraDice ? `−${staCost} Вын${staCost > staNow ? " (не хватает!)" : ""}` : `есть ${attacker.system.adrenaline?.value ?? 0}, −10 Вын/кость`;
          adrenHint.classList.toggle("warn", staCost > staNow);
        }
        out.textContent = `${formula}${dice ? ` + ${dice}d6` : ""}${add ? ` ${add > 0 ? "+" : "−"} ${Math.abs(add)}` : ""}`;
      }
    }),
    buttons: [{
      action: "roll", label: "Бросить урон", default: true,
      callback: (event, button) => {
        const f = button.form.elements;
        return {
          damageType: f.damageType.value, location: f.location.value, cover: f.cover.value,
          mod: Number(f.mod.value) || 0, adrenaline: Number(f.adrenaline?.value) || 0,
          nonLethalCritMode: f.nonLethalCritMode?.value || cfg.nonLethalCritMode || "",
          messageMode: f.messageMode?.value || "public"
        };
      }
    }, { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  return result === "cancel" ? null : result;
}

/* -------------------------------------------------------------------------- */
/*  Пакетное применение AoE / мульти-целевого урона («Урон по всем попавшим») */
/* -------------------------------------------------------------------------- */

const batchApplyingAttacks = new Set();

/** Собрать неполучившие урон попадания (и необработанные auto-цели заклинания) для мульти-целевой карточки атаки. */
function collectAoePending(attackMsg) {
  const atk = attackMsg?.flags?.vedmak?.attack;
  if (!atk || atk.kind !== "attack" || atk.noDamage || attackMsg.flags?.vedmak?.defensePrompt) {
    return { hits: [], autoTargets: [], total: 0 };
  }
  if (!Array.isArray(atk.targets) || atk.targets.length < 2) {
    return { hits: [], autoTargets: [], total: 0 };
  }
  if (atk.spell && !atk.spell.works) {
    return { hits: [], autoTargets: [], total: 0 };
  }

  const byTarget = new Map();
  const msgs = game.messages?.contents ?? [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.id === attackMsg.id) break;
    const def = m.flags?.vedmak?.defense;
    if (def?.kind !== "defense" || def.attackMessageId !== attackMsg.id) continue;
    const key = doneKey(def.defender?.tokenUuid ?? def.defender?.actorUuid);
    if (key && !byTarget.has(key)) byTarget.set(key, m);
  }
  // Подстраховка через flags.vedmak.defended на самой карточке атаки
  const defendedMap = attackMsg.flags?.vedmak?.defended ?? {};
  for (const [k, defId] of Object.entries(defendedMap)) {
    if (byTarget.has(k)) continue;
    const m = game.messages?.get(defId);
    if (m?.flags?.vedmak?.defense?.kind === "defense") byTarget.set(k, m);
  }

  const hits = [];
  for (const defMsg of byTarget.values()) {
    const def = defMsg.flags?.vedmak?.defense;
    if (def?.canDamage && !defenseDamageApplied(defMsg)) hits.push(defMsg);
  }

  const onlyAuto = atk.spell?.defenses?.length === 1 && atk.spell.defenses[0] === "auto";
  const autoTargets = onlyAuto
    ? atk.targets.filter(t => {
      const k = doneKey(t?.tokenUuid ?? t?.actorUuid);
      return k && !byTarget.has(k);
    })
    : [];

  return { hits, autoTargets, total: hits.length + autoTargets.length };
}

/** Прогнать расчёт и применение урона по всем ещё не получившим урон попавшим целям мульти-целевой карточки. */
export async function applyAllHitsDamage(message) {
  if (!game.user?.isGM) return ui.notifications.warn("Пакетный урон по всем попавшим применяет ведущий.");
  if (!message || batchApplyingAttacks.has(message.id)) return null;
  const atk = message.flags?.vedmak?.attack;
  if (!atk || atk.noDamage) return null;

  batchApplyingAttacks.add(message.id);
  try {
    const attacker = resolveActor(atk.attacker?.tokenUuid) ?? resolveActor(atk.attacker?.actorUuid);
    const messageMode = proxyMessageMode(attacker, atk.config?.messageMode);

    let pending = collectAoePending(message);
    if (pending.autoTargets.length) {
      const { defend } = await import("../defense.mjs");
      for (const target of pending.autoTargets) {
        await defend(message, target, "auto", { skipDialog: true, messageMode, auto: true });
      }
      pending = collectAoePending(message);
    }

    if (!pending.hits.length) {
      ui.notifications.info("Нет неполучивших урон попавших целей для этой карточки.");
      return 0;
    }

    let applied = 0;
    for (const defMsg of pending.hits) {
      if (defenseDamageApplied(defMsg)) continue;
      // Сначала проверяем уже брошенные, но ещё не применённые карточки урона по этой защите
      const existing = unappliedDamageForDefense(defMsg.id)
        .filter(m => !damageQuotaUsed(m) && !applyingMessages.has(m.id));
      if (existing.length) {
        await asGM("applyDamage", { messageId: existing[0].id });
        applied++;
        continue;
      }
      const dmgCard = await damageFromDefense(defMsg, { skipDialog: true, auto: true, messageMode });
      if (!dmgCard) continue;
      // Если включён autoApply, хук createChatMessage уже запустил applyDamage; иначе применяем явно
      if (setting("autoApply")) await Promise.resolve();
      const fresh = game.messages.get(dmgCard.id) ?? dmgCard;
      if (!fresh.flags?.vedmak?.damage?.applied && !applyingMessages.has(fresh.id) && !damageQuotaUsed(fresh)) {
        await asGM("applyDamage", { messageId: fresh.id });
      }
      applied++;
    }

    ui.chat?.updateMessage(message)?.catch?.(() => {});
    ui.notifications.info(applied > 0
      ? `Пакетный урон применён: целей ${applied}.`
      : "Все попавшие цели уже получили урон.");
    return applied;
  } finally {
    batchApplyingAttacks.delete(message.id);
  }
}

registerChatAction("applyAllHitsDamage", message => applyAllHitsDamage(message));

Hooks.on("renderChatMessageHTML", (message, html) => {
  if (!game.user?.isGM) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root) return;
  const atk = message?.flags?.vedmak?.attack;
  if (!atk || atk.kind !== "attack" || atk.noDamage || message.flags?.vedmak?.defensePrompt) return;
  if (!Array.isArray(atk.targets) || atk.targets.length < 2) return;

  root.querySelector(".vd-aoe-dmg-btn")?.remove();
  const { total } = collectAoePending(message);
  if (total <= 0) return;

  const card = root.querySelector(".vedmak-card.attack");
  if (!card) return;
  let buttons = card.querySelector(".card-buttons");
  if (!buttons) {
    buttons = document.createElement("div");
    buttons.className = "card-buttons";
    card.append(buttons);
  }
  buttons.classList.remove("vd-empty");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "primary vd-gm-only vd-aoe-dmg-btn";
  btn.dataset.vedmak = "applyAllHitsDamage";
  btn.dataset.tooltip = `Рассчитать и применить урон по всем ещё не получившим урон попавшим целям (${total})`;
  btn.innerHTML = `<i class="fa-solid fa-burst" aria-hidden="true"></i> Урон по всем попавшим (${total})`;
  buttons.prepend(btn);
});

Hooks.on("createChatMessage", msg => {
  if (!game.user?.isGM) return;
  const atkId = msg?.flags?.vedmak?.defense?.attackMessageId;
  if (!atkId) return;
  const atkMsg = game.messages?.get(atkId);
  if (atkMsg?.flags?.vedmak?.attack?.targets?.length >= 2) {
    ui.chat?.updateMessage(atkMsg)?.catch?.(() => {});
  }
});

Hooks.on("updateChatMessage", (msg, changes) => {
  if (!game.user?.isGM || !foundry.utils.getProperty(changes, "flags.vedmak.damage.applied")) return;
  const defId = msg?.flags?.vedmak?.damage?.defenseMessageId;
  const defMsg = defId ? game.messages?.get(defId) : null;
  const atkId = defMsg?.flags?.vedmak?.defense?.attackMessageId;
  if (!atkId) return;
  const atkMsg = game.messages?.get(atkId);
  if (atkMsg?.flags?.vedmak?.attack?.targets?.length >= 2) {
    ui.chat?.updateMessage(atkMsg)?.catch?.(() => {});
  }
});
