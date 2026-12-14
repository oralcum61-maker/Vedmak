// Ядро словесной дуэли (корник стр. 176–177): проверки, диалоги, атаки, защиты,
// применение урона Решительности (applyResolve / verbalApply) и кнопки чата.

import { SKILLS } from "../../config/skills.mjs";
import { STATS } from "../../config/stats.mjs";
import { performCheck } from "../../dice/check.mjs";
import { rollDialog } from "../../dice/roll-dialog.mjs";
import { bindDialog, commonFields, readCommon } from "../../dice/dialog-ui.mjs";
import { statusRollMods } from "../statuses.mjs";
import { renderTemplate, defaultMessageMode } from "../../util.mjs";
import { asGM, registerGMHandler, resolveActor, userOwnsAny, doneKey, findRecentMessage, actorVisibleOnScene } from "../../core/sockets.mjs";
import { postCard } from "../../core/cards.mjs";
import { registerChatAction } from "../../core/chat-actions.mjs";
import { fallbackDefender, currentTargets, markDone, allowRepeat } from "../common.mjs";
import { voEnabled, voRecoveryMode, isCatSchoolActor } from "../../config/verbal-overhaul.mjs";
import {
  STACKS, activeVerbalGroups, activeVerbalAction, isAttack, isTool,
  pairKey, SAFE_FLAG_PART, refOf, currentResolve, damageText, stackBonus, rollDuelDamage, targetStateParts
} from "./common.mjs";
import {
  duelModParts, activeDuelPills, isInPhysicalCombat, buildOverhaulFieldset, readOverhaulFieldset, defensesForAction,
  bestOverhaulDefense, checkVerbalImmunity, prepareOverhaulDefense, checkSecondaryDefense,
  buildToolOutcome, overhaulHitEffects, evaluateCounterOverhaul, overhaulCounterModEffect,
  applyAllySupportHeal, applyOneVsOneCap, applyVerbalModEffect, isImplyUsed, consumeStudyBonus
} from "./overhaul.mjs";

const { DialogV2 } = foundry.applications.api;

/** Правки к проверкам дуэли: навык, раны, опьянение, Прекращение −2 и накопленные модификаторы Переработки. */
function duelParts(actor, def, opts = {}) {
  const skillKey = opts.skillOverride || def.skill;
  const skillDef = SKILLS[skillKey];
  const skill = actor.system.skills[skillKey];
  const stat = actor.system.stats[skillDef.stat];
  const parts = [
    { label: STATS[skillDef.stat].label, value: stat.effective, always: true },
    { label: skillDef.label, value: skill.total, always: true }
  ];
  const sum = stat.effective + skill.total + skill.penalty;
  if (skill.penalty) parts.push({ label: "Ранения и СД", value: skill.penalty });
  if (skill.base !== Math.max(0, sum)) parts.push({ label: "Ранения (множитель)", value: skill.base - sum });
  parts.push(...statusRollMods(actor, "skill", { skill: skillKey }));
  const d = actor.system.derived ?? {};
  if (d.duelMod) parts.push({ label: "Раны: словесная дуэль", value: d.duelMod });
  if (def.empathic && d.empathicDuelMod) parts.push({ label: "Раны: эмпатическая дуэль", value: d.empathicDuelMod });
  if (actor.statuses?.has("intoxicated")) parts.push({ label: "Опьянение", value: -3 });
  if (voEnabled() && def.key === "disengage" && !isCatSchoolActor(actor)) {
    parts.push({ label: "Прекратить (штраф)", value: -2 });
  }
  parts.push(...duelModParts(actor, { ...def, skill: skillKey }, opts));
  if (opts.extraTargets > 0 && def.multiTargetPenalty) {
    parts.push({ label: `Несколько целей (${opts.extraTargets + 1})`, value: def.multiTargetPenalty * opts.extraTargets });
  }
  return parts;
}

function duelOptionalList(actor, def, { skillOverride = null, optional = [] } = {}) {
  const bardStageOpt = (game.settings?.get?.("vedmak", "propertyHoldings")
    && game.actors?.some(a => a.type === "estate" && a.system?.derived?.hasBardStage))
    ? [{ label: "Сцена и салон владения (+2 Эмп)", value: 2, checked: false }]
    : [];
  return [...(actor.socialParts?.(skillOverride || def.skill) ?? []), ...bardStageOpt, ...optional];
}

function duelPartText(part) {
  const value = Number(part.value) || 0;
  return `${part.label} ${part.always && value >= 0 ? value : value > 0 ? `+${value}` : `−${Math.abs(value)}`}`;
}

/** Единое окно словесного действия с встроенным блоком Переработки (без двойного модального диалога, PLAN 4.366). */
async function unifiedVerbalRollDialog(actor, def, { title = def.label, targets = [], single = null, extraTargets = 0, optional = [], voFieldset }) {
  const skill0 = voFieldset.defaults.skillOverride || def.skill;
  const parts0 = duelParts(actor, def, { target: single, isDefense: def.group === "defense", skillOverride: skill0, extraTargets });
  const base0 = parts0.reduce((s, p) => s + (Number(p.value) || 0), 0);
  const all = duelOptionalList(actor, def, { skillOverride: skill0, optional });
  const luckMax = actor.luckAvailable ?? 0;
  const dmg = damageText(actor, def);
  const content = await renderTemplate("systems/vedmak/templates/dialog/roll.hbs", {
    head: {
      title: `${title} · словесная дуэль`,
      base: base0,
      subtitle: parts0.filter(p => p.value || p.always).map(duelPartText).join(" · "),
      note: voFieldset.defaults.allySupport && voFieldset.allyDc ? `Поддержка: нужно больше ${voFieldset.allyDc}` : ""
    },
    optional: all.map((o, i) => ({ ...o, index: i })),
    intro: voFieldset.html,
    editDc: false,
    dc: null,
    total: { base: base0, damage: dmg, hint: "Shift — бросить сразу, без окна" },
    ...commonFields({ luckMax, damage: dmg })
  });

  const res = await DialogV2.wait({
    window: { title: `Проверка: ${title} · словесная дуэль` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog"],
    position: { width: 470 },
    content,
    render: (_event, dialog) => {
      const root = dialog.element;
      const headBase = root.querySelector(".dlg-head .vd-medal b, .dlg-head [data-base] b");
      const headSub = root.querySelector(".dlg-head .dlg-sub");
      const headNote = root.querySelector(".dlg-note");
      bindDialog(dialog, {
        base: form => {
          const sk = form.elements.voSkill?.value || def.skill;
          const p = duelParts(actor, def, { target: single, isDefense: def.group === "defense", skillOverride: sk, extraTargets });
          const b = p.reduce((s, x) => s + (Number(x.value) || 0), 0);
          if (headBase) headBase.textContent = String(b);
          if (headSub) headSub.textContent = p.filter(x => x.value || x.always).map(duelPartText).join(" · ");
          return b;
        },
        mods: form => {
          const inC = Boolean(form.elements.voInCombat?.checked);
          const extraAct = inC && Boolean(form.elements.voExtraAction?.checked);
          return extraAct ? -3 : 0;
        },
        extra: form => {
          const inC = Boolean(form.elements.voInCombat?.checked);
          const extraBox = form.elements.voExtraAction;
          if (extraBox) {
            extraBox.disabled = !inC;
            if (!inC) extraBox.checked = false;
          }
          if (headNote) {
            const isAlly = form.elements.voMode?.value === "ally";
            headNote.textContent = isAlly
              ? (voFieldset.allyDc ? `Поддержка: нужно больше ${voFieldset.allyDc}` : "Поддержка союзника: СЛ 22 − Эмп")
              : "";
          }
        }
      });
    },
    buttons: [{
      action: "roll", label: "Бросить", default: true,
      callback: (_event, button) => {
        const els = button.form.elements;
        return {
          ...readCommon(els, luckMax),
          optional: all.filter((o, i) => button.form.querySelector(`[name="optional.${i}"]`)?.checked),
          voCfg: readOverhaulFieldset(els, voFieldset.defaults)
        };
      }
    }, { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  return res && res !== "cancel" ? res : null;
}

/** Проверка действия: окно броска (кроме Shift) и бросок без карточки. */
async function duelRoll(actor, def, { skipDialog = false, title = def.label, optional = [], dc = null,
  target = null, isDefense = false, skillOverride = null, extraTargets = 0, extraParts = [], preChoice = null } = {}) {
  const parts = [...duelParts(actor, def, { target, isDefense, skillOverride, extraTargets }), ...extraParts];
  const all = duelOptionalList(actor, def, { skillOverride, optional });
  let choice = preChoice ?? { mod: 0, damageMod: 0, luck: 0, messageMode: defaultMessageMode(), optional: all.filter(o => o.checked) };
  if (!preChoice && !skipDialog) {
    choice = await rollDialog({
      title: `${title} · словесная дуэль`, parts, luckMax: actor.luckAvailable ?? 0, optional: all,
      dc, damage: damageText(actor, def)
    });
    if (!choice) return null;
  }
  parts.push(...(choice.optional ?? []));
  if (choice.mod) parts.push({ label: "Модификатор", value: choice.mod });
  const roll = await performCheck({ actor, title, parts, dc, luck: choice.luck, toChat: false });
  return { roll, choice };
}

const actionBase = (actor, def, opts = {}) => duelParts(actor, def, opts).reduce((sum, p) => sum + (Number(p.value) || 0), 0);

/** Строки действий для вкладки «Социальный бой». */
export function verbalContext(actor) {
  const d = actor.system.derived ?? {};
  const mods = [];
  if (d.duelMod) mods.push(`раны ${d.duelMod}`);
  if (d.empathicDuelMod) mods.push(`эмпатия ${d.empathicDuelMod}`);
  if (actor.statuses?.has("intoxicated")) mods.push("опьянение −3");
  const resolve = currentResolve(actor);
  const groups = activeVerbalGroups();
  const voOn = voEnabled();
  return {
    voEnabled: voOn,
    showIndulgence: voOn && voRecoveryMode() === "indulgence",
    resolve: {
      ...resolve,
      pct: resolve.max ? Math.round(Math.max(0, Math.min(1, resolve.value / resolve.max)) * 100) : 0,
      broken: resolve.value <= 0
    },
    mods: mods.join(" · "),
    pills: activeDuelPills(actor),
    groups: groups.map(g => ({
      key: g.key, label: g.label, about: g.about, note: g.note ?? "",
      actions: g.actions.map(a => ({
        ...a,
        skillLabel: SKILLS[a.skill]?.label ?? a.skill,
        base: actionBase(actor, a, { isDefense: g.key === "defense" }),
        damageLabel: damageText(actor, a)
      }))
    }))
  };
}

/* -------------------------------------------------------------------------- */
/*  Атака и Приёмы                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Действие словесной дуэли.
 * @param {Actor} actor
 * @param {string} key — ключ действия
 * @param {object} [opts] — {skipDialog, targets, allySupport, inCombat, skillOverride, crowns, tortureDmg, extraAction}
 */
export async function verbalAction(actor, key, opts = {}) {
  const { skipDialog = false, targets: forced = null } = opts;
  const def = activeVerbalAction(key);
  if (!def) return null;

  const voOn = voEnabled();
  if (voOn && key === "imply" && isImplyUsed(actor)) {
    ui.notifications.warn(`${actor.name}: приём «Намёк» можно использовать только 1 раз за дуэль (сбросьте дуэль для повторного использования).`);
    return null;
  }
  const attack = isAttack(def);
  const tool = voOn && isTool(def);
  const targets = (attack || tool) ? (forced ?? currentTargets()) : [];
  const single = targets.length === 1 ? (resolveActor(targets[0].tokenUuid) ?? resolveActor(targets[0].actorUuid)) : null;

  // Настройки Переработки: либо переданы программно (тесты/макросы), либо встроены в единое окно броска (PLAN 4.366)
  const extraTargets = Math.max(0, targets.length - 1);
  let voCfg = {
    allySupport: Boolean(opts.allySupport),
    inCombat: opts.inCombat !== undefined ? Boolean(opts.inCombat) : isInPhysicalCombat(actor),
    extraAction: Boolean(opts.extraAction),
    skillOverride: opts.skillOverride ?? null,
    crowns: Number(opts.crowns ?? 0) || 0,
    tortureDmg: Number(opts.tortureDmg ?? 0) || 0
  };
  let preChoice = null;
  if (voOn && !skipDialog && opts.allySupport === undefined && opts.inCombat === undefined && (attack || tool)) {
    const voFieldset = buildOverhaulFieldset(actor, def, targets, voCfg);
    if (voFieldset.hasFields) {
      const merged = await unifiedVerbalRollDialog(actor, def, {
        title: def.label, targets, single, extraTargets,
        optional: attack ? targetStateParts(def, single) : [],
        voFieldset
      });
      if (!merged) return null;
      voCfg = merged.voCfg;
      preChoice = merged;
    }
  }

  // Подкуп: проверяем наличие крон до броска (списание — при успехе в applyVerbalModEffect)
  if (voOn && key === "bribe" && voCfg.crowns > 0 && actor.system?.money) {
    const needCrowns = Math.floor(voCfg.crowns) * Math.max(1, targets.length);
    const haveCrowns = Number(actor.system.money.crowns ?? 0);
    if (haveCrowns < needCrowns) {
      ui.notifications.warn(`${actor.name}: недостаточно крон для подкупа (нужно ${needCrowns}, есть ${haveCrowns}).`);
      return null;
    }
  }

  // Дополнительное действие в физическом бою: проверка наличия 1 Вын ДО броска, списание ПОСЛЕ (не при отмене!)
  const extraParts = [];
  const spendExtraSta = Boolean(voOn && voCfg.inCombat && voCfg.extraAction);
  if (spendExtraSta) {
    const sta = Number(actor.system?.sta?.value ?? 0);
    if (sta < 1) {
      ui.notifications.warn(`У «${actor.name}» недостаточно Выносливости (0) для дополнительного словесного действия в бою.`);
      return null;
    }
    extraParts.push({ label: "Доп. действие в бою (1 Вын)", value: -3 });
  }
  const chargeExtraSta = async () => {
    if (!spendExtraSta) return;
    const curSta = Number(actor.system?.sta?.value ?? 0);
    await actor.update({ "system.sta.value": Math.max(0, curSta - 1) });
  };

  /* ---- Дружелюбная атака в режиме «Поддержка союзника» (СЛ 22 − Эмп) ---- */
  if (voOn && voCfg.allySupport && def.canSupport) {
    const fb = fallbackDefender();
    const ally = single ?? resolveActor(fb?.tokenUuid ?? fb?.actorUuid);
    if (!ally) return ui.notifications.warn("Выберите союзника целью (T), чтобы поддержать его Решительность.");
    const dc = Math.max(1, 22 - (ally.system?.stats?.emp?.effective ?? 5));
    const enemyStateLabels = new Set(targetStateParts(def, single).map(p => p.label));
    const allyPreChoice = preChoice && enemyStateLabels.size
      ? { ...preChoice, optional: (preChoice.optional ?? []).filter(p => !enemyStateLabels.has(p.label)) }
      : preChoice;
    const res = await duelRoll(actor, def, { skipDialog, title: `${def.label} (Поддержка)`, dc, target: ally, extraParts, preChoice: allyPreChoice });
    if (!res) return null;
    await chargeExtraSta();
    await consumeStudyBonus(actor, ally);
    const { roll, choice } = res;
    const rolls = [...(roll.rolls ?? [])];
    const ok = roll.total > dc;
    let heal = null;
    const lines = [];
    const allyTokUuid = targets[0]?.tokenUuid ?? (!single ? (fb?.tokenUuid ?? null) : null);
    if (ok) {
      const dmg = await rollDuelDamage(actor, def, ally, choice.damageMod);
      if (dmg?.roll) rolls.push(dmg.roll);
      const amount = Math.floor((dmg?.total ?? 0) / 2);
      const allyRef = refOf(ally, allyTokUuid);
      heal = { ...allyRef, amount, formula: `⌊(${dmg?.formula ?? ""}) / 2⌋`, buffKey: ["appeal", "flirt", "tease"].includes(def.key) ? def.key : "" };
      lines.push(def.supportEffect || `Союзник восстанавливает ${amount} Решительности.`);
    } else {
      lines.push(`Поддержка не удалась (${roll.total} против СЛ ${dc}).`);
    }
    const data = {
      kind: "outcome", allySupport: true,
      attack: { label: `${def.label} (Поддержка)`, total: roll.total, key: def.key },
      damageMod: choice.damageMod ?? 0,
      attacker: refOf(actor), defender: refOf(ally, allyTokUuid),
      label: `Поддержка союзника (СЛ ${dc})`, roll, total: dc, hit: ok,
      loss: null, heal, lines, applied: false, report: []
    };
    return postCard({
      template: "systems/vedmak/templates/chat/verbal-outcome.hbs", data, actor,
      flags: { verbal: data }, rolls, messageMode: choice.messageMode
    });
  }

  /* ---- Стандартная атака или Приём с целями ---- */
  const res = await duelRoll(actor, def, {
    skipDialog, target: single, isDefense: def.group === "defense",
    skillOverride: voCfg.skillOverride, extraTargets, extraParts, preChoice,
    optional: attack ? targetStateParts(def, single) : []
  });
  if (!res) return null;
  await chargeExtraSta();
  if (single && key !== "study") await consumeStudyBonus(actor, single);
  const { roll, choice } = res;

  if (attack || tool) {
    const damageMod = choice.damageMod ?? 0;
    const modeBadges = [];
    if (voCfg.inCombat) modeBadges.push("В физическом бою");
    if (def.secondaryLabel && voOn && !voCfg.inCombat) modeBadges.push(`Вторичная защита: ${def.secondaryLabel}`);
    if (tool) modeBadges.push("Приём (Полный ход)");
    if (voCfg.crowns > 0) modeBadges.push(`Взятка: ${voCfg.crowns} кр. (+${Math.floor(voCfg.crowns / 50)})`);

    const defenses = defensesForAction(def, { inCombat: voCfg.inCombat });
    const data = {
      ...roll, label: def.label, groupLabel: def.groupLabel,
      skillLabel: SKILLS[voCfg.skillOverride || def.skill]?.label ?? "",
      kind: def.group, effect: def.effect, isAttack: true, isTool: tool,
      modeBadges,
      damageHint: def.damage ? (damageText(actor, def) + (damageMod ? ` ${damageMod > 0 ? "+" : "−"} ${Math.abs(damageMod)}` : "")) : "",
      targets, hasTargets: targets.length > 0, defenses
    };
    const card = await postCard({
      template: "systems/vedmak/templates/chat/verbal.hbs", data, actor,
      flags: {
        verbal: {
          kind: "attack", key, label: def.label, total: roll.total, damageMod,
          empathic: Boolean(def.empathic), isTool: tool,
          inCombat: voCfg.inCombat, crowns: voCfg.crowns, tortureDmg: voCfg.tortureDmg,
          attacker: refOf(actor), targets, actorUuid: actor.uuid, messageMode: choice.messageMode
        }
      },
      rolls: roll.rolls ?? [], messageMode: choice.messageMode
    });
    if (voOn && key === "imply" && card) await actor.setFlag("vedmak", "duelMods.implyUsed", card.id);
    return card;
  }

  // Защита или рычаг вне обмена
  let damage = null;
  const rolls = [...(roll.rolls ?? [])];
  if (def.damage) {
    const dmg = await rollDuelDamage(actor, def, null, choice.damageMod);
    if (dmg.roll) rolls.push(dmg.roll);
    damage = { total: dmg.total, formula: dmg.formula };
  }
  const data = {
    ...roll, label: def.label, groupLabel: def.groupLabel, skillLabel: SKILLS[def.skill]?.label ?? "",
    kind: def.group, damage, effect: def.effect, actorUuid: actor.uuid
  };
  return postCard({
    template: "systems/vedmak/templates/chat/verbal.hbs", data, actor,
    flags: { verbal: { key, damage: damage?.total ?? 0, damageMod: choice.damageMod ?? 0, actorUuid: actor.uuid, total: roll.total } },
    rolls, messageMode: choice.messageMode
  });
}

/* -------------------------------------------------------------------------- */
/*  Защита и исход                                                            */
/* -------------------------------------------------------------------------- */

/** Лучшая защита для автоматического броска. */
export function bestVerbalDefense(actor, atk = null) {
  const voBest = bestOverhaulDefense(actor, atk);
  if (voBest) return voBest;
  const ign = activeVerbalAction("ignore");
  const chg = activeVerbalAction("changeSubject");
  return actionBase(actor, ign, { isDefense: true }) >= actionBase(actor, chg, { isDefense: true }) ? "ignore" : "changeSubject";
}

/** Контраргумент: какую атаку бросить в ответ. */
async function pickCounter(actor, skipDialog) {
  const pool = activeVerbalGroups().flatMap(g => g.actions.map(a => ({ ...a, group: g.key }))).filter(isAttack);
  const options = pool.map(a => ({ ...a, base: actionBase(actor, a) })).sort((a, b) => b.base - a.base);
  if (skipDialog) return options[0]?.key ?? null;
  const rows = options.map((a, i) => `<label class="chip"><input type="radio" name="counter" value="${a.key}" ${i === 0 ? "checked" : ""}>
    <span>${a.label} <b>${a.base}</b></span></label>`).join("");
  const hint = voEnabled()
    ? "Бросьте атаку в ответ: при Переработке ваш результат должен СТРОГО превзойти атаку противника (ничья — в пользу атакующего)."
    : "Бросьте атаку в ответ: если результат выше, атака противника отменяется, а ваша наносит урон.";
  const key = await DialogV2.wait({
    window: { title: `Контраргумент: ${actor.name}` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog"],
    content: `<div class="vedmak-roll-dialog"><div class="dlg-body"><p class="hint">${hint}</p><div class="opt-row">${rows}</div></div></div>`,
    buttons: [{ action: "ok", label: "Ответить", default: true,
      callback: (_e, b) => b.form.querySelector('[name="counter"]:checked')?.value ?? null },
    { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  return key && key !== "cancel" ? key : null;
}

/** Есть ли уже исход ответа этой цели на эту атаку. */
function priorVerbalDefense(message, who) {
  const same = d => (who.tokenUuid && d?.tokenUuid ? d.tokenUuid === who.tokenUuid : d?.actorUuid === who.actorUuid);
  const msgs = game.messages.contents;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.id === message.id) break;
    const v = m.flags.vedmak?.verbal;
    if (v?.kind === "outcome" && v.attackMessageId === message.id && same(v.defender)) return true;
  }
  return false;
}

/**
 * Защититься от атаки или приёма из карточки.
 */
export async function verbalDefend(message, target, defense, { skipDialog = false, messageMode, lethalForce = true } = {}) {
  const atk = message.flags.vedmak?.verbal;
  if (atk?.kind !== "attack") return null;
  const info = target?.tokenUuid || target?.actorUuid ? target : fallbackDefender();
  const defender = resolveActor(info?.tokenUuid) ?? resolveActor(info?.actorUuid);
  if (!defender) return ui.notifications.warn("Выделите токен того, кто защищается.");
  if (!defender.isOwner) return ui.notifications.warn(`Защищаться за «${defender.name}» может только его владелец или ведущий.`);
  const attacker = resolveActor(atk.attacker.tokenUuid) ?? resolveActor(atk.attacker.actorUuid);
  if (!attacker) return ui.notifications.warn("Атакующий не найден.");
  const action = activeVerbalAction(atk.key);
  const who = refOf(defender, info.tokenUuid);
  if (priorVerbalDefense(message, who) && !(await allowRepeat(`${defender.name} уже отвечал на эту атаку.`))) return null;

  const voOn = voEnabled();

  /* ---- Иммунитет ведьмаков Школы Кота и иммунитет ведьмаков к Запугиванию в бою ---- */
  const immuneCard = await checkVerbalImmunity(defender, atk, message, who, { messageMode });
  if (immuneCard) return immuneCard;

  /* ---- Выполнение защитного броска ---- */
  let defAction = null, res = null, label = "Без защиты", defTotal = null;
  const rolls = [];
  const lines = [];

  const ovDef = prepareOverhaulDefense(defense, defender, atk, action, { lethalForce });
  if (ovDef.handled) {
    label = ovDef.label;
    if (ovDef.rollSpec) {
      res = await duelRoll(defender, ovDef.rollSpec.pseudo, {
        skipDialog, title: label, target: attacker, isDefense: true,
        optional: ovDef.rollSpec.optional, extraParts: ovDef.rollSpec.extraParts
      });
      if (!res) return null;
      defTotal = res.roll.total;
    } else {
      defTotal = ovDef.defTotal;
    }
  } else if (defense === "counter") {
    const key = await pickCounter(defender, skipDialog);
    if (!key) return null;
    defAction = activeVerbalAction(key);
    label = `Контраргумент: ${defAction.label}`;
    res = await duelRoll(defender, defAction, { skipDialog, title: label, target: attacker, optional: targetStateParts(defAction, attacker) });
    if (!res) return null;
    defTotal = res.roll.total;
  } else if (defense !== "none") {
    defAction = activeVerbalAction(defense);
    if (!defAction) return null;
    label = defAction.label;
    res = await duelRoll(defender, defAction, { skipDialog, target: attacker, isDefense: true });
    if (!res) return null;
    defTotal = res.roll.total;
  }

  if (res?.roll?.rolls?.length) rolls.push(...res.roll.rolls);
  if (res) await consumeStudyBonus(defender, attacker);

  // При Переработке Контраргумент должен СТРОГО превзойти атакующего (равенство = победа атакующего!)
  let hit = defTotal === null || (defense === "counter" && voOn ? atk.total >= defTotal : atk.total > defTotal);
  let stalemate = false;
  let loss = null;
  let stack = null;
  let modEffect = null;
  let toolEffect = null;
  let secondaryInfo = null;
  let provokeDuelBtn = false;

  /* ---- Пассивная вторичная защита против Враждебных атак (вне физ. боя) ---- */
  if (hit) {
    const secCheck = checkSecondaryDefense(defender, action, atk, defTotal);
    if (secCheck) {
      secondaryInfo = secCheck.secondaryInfo;
      stalemate = secCheck.stalemate;
      hit = secCheck.hit;
      lines.push(...secCheck.lines);
    }
  }

  /* ---- Расчёт урона и эффектов ---- */
  if (atk.isTool) {
    const toolRes = buildToolOutcome(atk, action, hit, who, message.id);
    toolEffect = toolRes.toolEffect;
    lines.push(...toolRes.lines);
  } else if (hit) {
    const dmg = await rollDuelDamage(attacker, action, defender, atk.damageMod);
    if (dmg) {
      if (dmg.roll) rolls.push(dmg.roll);
      loss = { ...who, amount: dmg.total, formula: dmg.formula, why: dmg.why.join(", ") };
    }
    if (STACKS[action.key]) stack = { holder: who.tokenUuid ?? who.actorUuid, pair: pairKey(attacker), key: action.key };
    if (voOn) {
      const ovHit = overhaulHitEffects(action, atk, defender, who);
      modEffect = ovHit.modEffect;
      provokeDuelBtn = ovHit.provokeDuelBtn;
      lines.push(...ovHit.lines);
    }
    if (defense === "counter") lines.push("Контраргумент не перебил атаку.");
    if (action.effect) lines.push(action.effect);
  } else if (!stalemate && !atk.inCombat && defAction?.damage) {
    const ref = refOf(attacker, atk.attacker.tokenUuid);
    let counterBlocked = false;
    if (defense === "counter" && voOn) {
      const ev = evaluateCounterOverhaul(attacker, defAction, defTotal);
      if (ev.secondaryInfo) secondaryInfo = ev.secondaryInfo;
      counterBlocked = ev.counterBlocked;
      if (ev.stalemate) stalemate = true;
      lines.push(...ev.lines);
    }
    if (!counterBlocked) {
      const dmg = await rollDuelDamage(defender, defAction, attacker, res.choice.damageMod);
      if (dmg.roll) rolls.push(dmg.roll);
      loss = { ...ref, amount: dmg.total, formula: dmg.formula, why: dmg.why.join(", ") };
      if (defense === "counter") {
        lines.push("Атака противника отменена.");
        if (STACKS[defAction.key]) stack = { holder: ref.tokenUuid ?? ref.actorUuid, pair: pairKey(defender), key: defAction.key };
        if (voOn) modEffect = overhaulCounterModEffect(defAction, attacker, who, ref);
        if (defAction.effect) lines.push(defAction.effect);
      }
    }
  } else if (!stalemate && atk.inCombat) {
    lines.push("В физическом бою успешная защита отменяет атаку без ответного урона.");
  } else if (defense === "disengage") {
    lines.push("Спор окончен: никто не выиграл.");
  }

  const data = {
    kind: "outcome", attackMessageId: message.id, inCombat: Boolean(atk.inCombat),
    attack: { label: atk.label, total: atk.total, key: atk.key },
    defenseKey: defAction?.key ?? null,
    damageMod: hit ? (atk.damageMod ?? 0) : (res?.choice?.damageMod ?? 0),
    attacker: atk.attacker, defender: who,
    label, roll: res?.roll ?? null, total: defTotal, hit, stalemate, secondaryInfo,
    loss, stack, modEffect, toolEffect, provokeDuelBtn, lines, applied: false, report: []
  };
  const card = await postCard({
    template: "systems/vedmak/templates/chat/verbal-outcome.hbs", data, actor: defender,
    flags: { verbal: data }, rolls, messageMode: messageMode ?? res?.choice.messageMode ?? defaultMessageMode()
  });
  await markDone(message, card);
  return card;
}

/* -------------------------------------------------------------------------- */
/*  Применение Решительности и сокеты ведущего                                */
/* -------------------------------------------------------------------------- */

/** Максимально допустимый урон Решительности по формуле действия, параметрам, стекам и разумной правке. */
async function maxVerbalDamage(dealer, action, victim, extraMod = 0) {
  if (!dealer || !action?.damage) return 0;
  const { bonus } = stackBonus(dealer, action, victim);
  const safeMod = Math.max(-10, Math.min(10, Math.trunc(Number(extraMod) || 0)));
  const s = dealer.system?.stats ?? {};
  const data = { emp: s.emp?.effective ?? 0, int: s.int?.effective ?? 0, will: s.will?.effective ?? 0 };
  const baseMax = (await new Roll(action.damage, data).evaluate({ maximize: true })).total;
  return Math.max(0, baseMax + bonus + safeMod);
}

/** Снять Решительность у актора (+ при 0 наложить стойкий штраф −5 в режиме Переработки). */
async function applyResolve({ uuid, amount }) {
  const actor = resolveActor(uuid);
  if (!actor) return null;
  const { value, max } = currentResolve(actor);
  const next = Math.max(0, value - amount);
  await actor.setFlag("vedmak", "duelResolve", next);
  let penaltyAdded = 0;
  if (next <= 0 && value > 0 && voEnabled() && voRecoveryMode() !== "off") {
    const curPen = Math.max(0, Math.floor(Number(actor.getFlag("vedmak", "resolvePenalty")) || 0));
    await actor.setFlag("vedmak", "resolvePenalty", curPen + 5);
    penaltyAdded = 5;
  }
  return { name: actor.name, from: value, to: next, max, penaltyAdded };
}

registerGMHandler("applyResolve", async ({ uuid, amount, messageId }, userId) => {
  const actor = resolveActor(uuid);
  const user = game.users.get(userId);
  if (!actor || !user?.active) return null;
  if (user.isGM) {
    const n = Math.floor(Number(amount));
    if (!Number.isFinite(n) || n <= 0) return null;
    return applyResolve({ uuid, amount: n });
  }
  const card = messageId
    ? (game.messages.get(messageId) ?? await findRecentMessage(m => m.id === messageId, { tries: 4, delayMs: 80 }))
    : null;
  const v = card?.flags?.vedmak?.verbal;
  const dealer = resolveActor(v?.actorUuid);
  const k1 = doneKey(uuid);
  const k2 = doneKey(actor.uuid);
  // Авторство/владение атакующим или защитником + защита от повтора
  if (!card || !v || !dealer
    || !userOwnsAny(userId, dealer, actor)
    || (card.author?.id !== userId && !userOwnsAny(userId, actor))
    || v.resolveApplied?.[k1] || v.resolveApplied?.[k2]) {
    return console.warn(`vedmak | отклонена потеря Решительности от ${user.name ?? userId}`);
  }
  // Аудит R3 (SEC-9): урон по чужому актёру — только по карточке, где он цель, от доверенного автора
  if (!userOwnsAny(userId, actor)) {
    const tgtUuids = [v.defender?.actorUuid, v.defender?.tokenUuid, v.target?.actorUuid, v.target?.tokenUuid,
      ...(Array.isArray(v.targets) ? v.targets.flatMap(t => [t?.actorUuid, t?.tokenUuid]) : [])].filter(Boolean);
    // У простой карточки урона целей нет (цель выбирают после броска) — тогда цель должна быть видна на сцене
    const isTarget = tgtUuids.length ? tgtUuids.some(u => resolveActor(u) === actor) : actorVisibleOnScene(actor);
    if (!isTarget || v.kind === "outcome" && v.allySupport) {
      return console.warn(`vedmak | отклонена потеря Решительности не по цели карточки от ${user.name ?? userId}`);
    }
  }
  const def = activeVerbalAction(v.key);
  const dmgRoll = card.rolls?.length >= 2 ? card.rolls.at(-1) : null;
  if (!def?.damage || !dmgRoll || !Number.isFinite(dmgRoll.total)) {
    return console.warn(`vedmak | отклонена потеря Решительности без броска урона от ${user.name ?? userId}`);
  }
  const rolled = Math.max(0, Math.floor(Number(dmgRoll.total) || 0));
  const cap = await maxVerbalDamage(dealer, def, actor, v.damageMod ?? 0);
  if (rolled <= 0 || rolled > cap) {
    return console.warn(`vedmak | отклонена потеря Решительности вне формулы (${rolled} > ${cap}) от ${user.name ?? userId}`);
  }
  await card.update({
    [`flags.vedmak.verbal.resolveApplied.${k1}`]: true,
    [`flags.vedmak.verbal.resolveApplied.${k2}`]: true
  });
  return applyResolve({ uuid, amount: rolled });
}, {
  queueGroup: "verbalResolve",
  serialKey: ({ uuid }) => resolveActor(uuid)?.uuid ?? (uuid ? String(uuid) : null)
});

const applyingOutcomes = new Set();

/** Применить исход обмена: Решительность, Поддержка союзника, правило «1 на 1», стеки и приёмы (на ведущем). */
registerGMHandler("verbalApply", async ({ messageId }, userId) => {
  if (!messageId || applyingOutcomes.has(messageId)) return;
  const user = game.users.get(userId);
  if (!user?.active) return;
  applyingOutcomes.add(messageId);
  try {
    const message = game.messages.get(messageId)
      ?? await findRecentMessage(m => m.id === messageId, { tries: 4, delayMs: 80 });
    const v = message?.flags?.vedmak?.verbal;
    if (v?.kind !== "outcome" || v.applied || (!v.loss && !v.heal && !v.toolEffect)) return;

    const attacker = resolveActor(v.attacker?.tokenUuid) ?? resolveActor(v.attacker?.actorUuid);
    const defender = resolveActor(v.defender?.tokenUuid) ?? resolveActor(v.defender?.actorUuid);
    const isGM = !!user.isGM;
    let atkMsg = null;
    if (!isGM) {
      if (!userOwnsAny(userId, attacker, defender)) {
        return console.warn(`vedmak | отклонён исход дуэли от ${user.name ?? userId}`);
      }
      // Карточку исхода мог создать ведущий или владелец защитника — атакующий (владелец attacker) тоже вправе нажать «Применить»
      const authorTrusted = v.allySupport
        ? !!(message.author?.isGM || userOwnsAny(message.author?.id, attacker))
        : !!(message.author?.isGM || userOwnsAny(message.author?.id, defender));
      if (!authorTrusted) {
        return console.warn(`vedmak | отклонён исход дуэли (недоверенный автор карточки) от ${user.name ?? userId}`);
      }
      if (!v.allySupport) {
        atkMsg = v.attackMessageId
          ? (game.messages.get(v.attackMessageId) ?? await findRecentMessage(m => m.id === v.attackMessageId, { tries: 4, delayMs: 80 }))
          : null;
        const atkFlag = atkMsg?.flags?.vedmak?.verbal;
        if (atkFlag?.kind !== "attack") {
          return console.warn(`vedmak | отклонён исход дуэли без исходной атаки от ${user.name ?? userId}`);
        }
        const origAttacker = resolveActor(atkFlag.attacker?.tokenUuid) ?? resolveActor(atkFlag.attacker?.actorUuid);
        if (!origAttacker || origAttacker !== attacker) {
          return console.warn(`vedmak | отклонён исход дуэли с подменённым атакующим от ${user.name ?? userId}`);
        }
      }
    }
    // Аудит R3 (SEC-4): карточка «Поддержки союзника» несёт только лечение — потерю, стеки и приёмы с неё не применяем
    const allyOnly = !isGM && !!v.allySupport;
    const report = [];

    // 1. Поддержка союзника (восстановление Решительности + бафф)
    if (v.heal) {
      let safeV = v;
      if (!isGM) {
        const ally = resolveActor(v.heal.tokenUuid) ?? resolveActor(v.heal.actorUuid);
        const actDef = activeVerbalAction(v.attack?.key);
        const dmgRoll = message.rolls?.length >= 2 ? message.rolls.at(-1) : null;
        const cap = ally && ally === defender && actDef
          ? Math.floor((await maxVerbalDamage(attacker, actDef, ally, v.damageMod ?? 0)) / 2)
          : 0;
        const rolled = Math.floor(Math.max(0, Number(dmgRoll?.total) || 0) / 2);
        const safeHeal = Math.min(Math.max(0, Math.floor(Number(v.heal.amount) || 0)), rolled, cap);
        safeV = { ...v, heal: { ...v.heal, amount: safeHeal } };
      }
      await applyAllySupportHeal(safeV, report);
    }

    // 2. Потеря Решительности (с правилом «Один на один» при множественном ответном уроне!)
    if (v.loss && !allyOnly) {
      let amount = Math.max(0, Math.floor(Number(v.loss.amount) || 0));
      const loser = resolveActor(v.loss.tokenUuid) ?? resolveActor(v.loss.actorUuid);
      if (!isGM) {
        if (!loser || (loser !== attacker && loser !== defender)) {
          amount = 0;
        } else {
          const dealer = loser === defender ? attacker : defender;
          const actKey = loser === defender ? v.attack?.key : v.defenseKey;
          const actDef = activeVerbalAction(actKey);
          const dmgRoll = message.rolls?.at(-1);
          const rolled = Number.isFinite(dmgRoll?.total) ? Math.max(0, Math.floor(Number(dmgRoll.total))) : 0;
          const cap = actDef ? await maxVerbalDamage(dealer, actDef, loser, v.damageMod ?? 0) : 0;
          amount = Math.min(amount, rolled, cap);
        }
      }
      if (loser && amount > 0) {
        amount = await applyOneVsOneCap(v, attacker, loser, amount, report);
        if (amount > 0) {
          const r = await applyResolve({ uuid: v.loss.tokenUuid ?? v.loss.actorUuid, amount });
          if (r) {
            report.push(`${r.name}: Решительность ${r.from} → ${r.to} из ${r.max}.`);
            if (r.to <= 0) report.push(`${r.name} проигрывает дуэль и делает то, чего хотел противник.`);
            if (r.penaltyAdded) report.push(`Усталость духа: стойкий штраф −${r.penaltyAdded} к макс. Решительности.`);
          }
        }
      }
    }

    // 3. Стеки урона (Соблазнить/Запугать/Довод/Флирт/Торг)
    if (v.stack && !allyOnly && SAFE_FLAG_PART.test(String(v.stack.pair ?? "")) && SAFE_FLAG_PART.test(String(v.stack.key ?? ""))) {
      const holder = resolveActor(v.stack.holder);
      if (holder && (holder === attacker || holder === defender)) {
        const path = `duelStacks.${v.stack.pair}.${v.stack.key}`;
        await holder.setFlag("vedmak", path, (holder.getFlag("vedmak", path) ?? 0) + 1);
      }
    }

    // 4. Накопленные модификаторы Переработки и приёмы
    let safeModEffect = allyOnly ? null : v.modEffect;
    let safeToolEffect = allyOnly ? null : v.toolEffect;
    if (!isGM) {
      if (safeModEffect) {
        const holder = resolveActor(safeModEffect.holder);
        if (!holder || (holder !== attacker && holder !== defender)) {
          safeModEffect = null;
        } else {
          const safeDelta = Math.max(-2, Math.min(1, Math.trunc(Number(safeModEffect.delta) || 0)));
          safeModEffect = { ...safeModEffect, delta: safeDelta };
        }
      }
      if (safeToolEffect) {
        const atkFlag = atkMsg?.flags?.vedmak?.verbal;
        if (!atkFlag || atkFlag.key !== safeToolEffect.key) {
          safeToolEffect = null;
        } else {
          safeToolEffect = { ...safeToolEffect, crowns: Math.max(0, Math.floor(Number(atkFlag.crowns) || 0)) };
        }
      }
    }
    await applyVerbalModEffect(safeModEffect, safeToolEffect, attacker, defender, report);

    const data = { ...v, applied: true, report };
    const content = await renderTemplate("systems/vedmak/templates/chat/verbal-outcome.hbs", data);
    await message.update({ content, "flags.vedmak.verbal.applied": true, "flags.vedmak.verbal.report": report });
  } finally {
    applyingOutcomes.delete(messageId);
  }
}, {
  queueGroup: "verbalResolve",
  serialKey: ({ messageId }) => {
    const v = game.messages.get(messageId)?.flags?.vedmak?.verbal;
    const u = v?.loss?.tokenUuid ?? v?.loss?.actorUuid ?? v?.heal?.tokenUuid ?? v?.heal?.actorUuid
      ?? v?.defender?.tokenUuid ?? v?.defender?.actorUuid;
    return resolveActor(u)?.uuid ?? u ?? (messageId ? String(messageId) : null);
  },
  lockKey: ({ messageId }) => (messageId ? String(messageId) : null)
});

/* -------------------------------------------------------------------------- */
/*  Кнопки чата                                                               */
/* -------------------------------------------------------------------------- */

registerChatAction("verbalDefend", async (message, button, event) => {
  const row = button.closest(".target-row");
  const target = { tokenUuid: row?.dataset.targetToken || null, actorUuid: row?.dataset.targetActor || null };
  return verbalDefend(message, target, button.dataset.defense, { skipDialog: event.shiftKey });
});

registerChatAction("verbalApply", async message => {
  const v = message.flags.vedmak?.verbal;
  if (v?.kind !== "outcome" || (!v.loss && !v.heal && !v.toolEffect)) return null;
  if (v.applied) return ui.notifications.info("Исход уже применён.");
  return asGM("verbalApply", { messageId: message.id });
});

registerChatAction("verbalDamage", async message => {
  const v = message.flags.vedmak?.verbal;
  if (!v?.damage) return null;
  const target = [...game.user.targets][0];
  const info = target ? { tokenUuid: target.document.uuid, actorUuid: target.actor?.uuid } : fallbackDefender();
  const uuid = info?.tokenUuid ?? info?.actorUuid;
  const actor = resolveActor(uuid);
  if (!actor) return ui.notifications.warn("Выберите цель или выделите токен того, кто проиграл обмен.");
  const k1 = doneKey(uuid);
  const k2 = doneKey(actor.uuid);
  if (!game.user.isGM && (v.resolveApplied?.[k1] || v.resolveApplied?.[k2])) {
    return ui.notifications.info(`Потеря Решительности для «${actor.name}» по этой карточке уже применена.`);
  }
  const res = await asGM("applyResolve", { uuid, amount: v.damage, messageId: message.id });
  if (!res) return null;
  ui.notifications.info(`${res.name ?? actor.name}: Решительность ${res.from} → ${res.to}${res.to <= 0 ? " — проигрывает дуэль" : ""}.`);
  return null;
});
