// Хоумрул «Переработка словесного боя» (Verbal Combat Overhaul, Spysander Looner):
// пассивная вторичная защита, пат, приёмы, Контраргумент, иммунитеты ведьмаков/Школы Кота,
// словесные действия в физическом бою, поддержка союзника, «1-на-1» и провокация.

import { SKILLS } from "../../config/skills.mjs";
import {
  voEnabled, voOpt, isWitcherActor, isCatSchoolActor,
  CAT_IMMUNE_ACTIONS, VO_DEFENSES, passiveSecondaryDefense
} from "../../config/verbal-overhaul.mjs";
import { esc, signed, partyActors, defaultMessageMode } from "../../util.mjs";
import { asGM, registerGMHandler, resolveActor, userOwnsAny } from "../../core/sockets.mjs";
import { postCard } from "../../core/cards.mjs";
import { registerChatAction } from "../../core/chat-actions.mjs";
import { markDone, combatantFor } from "../common.mjs";
import {
  DUEL_DEFENSES, activeVerbalAction, isAttack, isFriendly, isHostile, isTool,
  pairKey, SAFE_FLAG_PART, currentResolve, setDuelResolve
} from "./common.mjs";

const { DialogV2 } = foundry.applications.api;

/** Прочитать модификаторы текущей дуэли и постоянные узы (роман/пытка) для пары. */
export function duelModParts(actor, def, { target = null, isDefense = false } = {}) {
  if (!voEnabled()) return [];
  const out = [];
  const mods = actor.getFlag("vedmak", "duelMods") ?? {};
  const pk = target ? pairKey(target) : null;
  const pMod = pk ? (mods.vs?.[pk] ?? {}) : {};
  const bonds = actor.getFlag("vedmak", "verbalBonds") ?? {};
  const pBond = pk ? (bonds[pk] ?? {}) : {};

  // Глобальные модификаторы на себе (например, штраф Язвить / Поддразнить, бафф Воззвания / Изучения / Флирта)
  if (!isDefense && isFriendly(def) && mods.selfFriendlyAtk) {
    out.push({ label: "Словесный бой: дружелюбные атаки", value: mods.selfFriendlyAtk });
  }
  if (!isDefense && isHostile(def) && mods.selfAntagAtk) {
    out.push({ label: "Словесный бой: враждебные атаки", value: mods.selfAntagAtk });
  }
  if (isDefense && mods.selfDefMod) {
    out.push({ label: "Словесный бой: защита (Намёк)", value: mods.selfDefMod });
  }
  if (isDefense && ["ignore", "disengage"].includes(def.key) && mods.allyIgnoreDef) {
    out.push({ label: "Поддержка: Воззвание (Игнор/Уйти)", value: mods.allyIgnoreDef });
  }
  if (def.skill === "courage" && mods.allyCourage) {
    out.push({ label: "Поддержка: Флирт (Смелость)", value: mods.allyCourage });
  }
  if (["charisma", "etiquette"].includes(def.skill) && (pMod.introMod || mods.introMod)) {
    out.push({ label: "Изящное представление", value: pMod.introMod || mods.introMod });
  }

  // Парные модификаторы против конкретной цели
  if (pMod.friendlyAtk && !isDefense && isFriendly(def)) {
    out.push({ label: "Воззвание (против цели)", value: pMod.friendlyAtk });
  }
  if (pMod.antagAtk && !isDefense && isHostile(def)) {
    out.push({ label: "Обман (против цели)", value: pMod.antagAtk });
  }
  if (pMod.dressPenalty && !isDefense && isFriendly(def)) {
    out.push({ label: "Эффектный вид цели", value: pMod.dressPenalty });
  }
  if (pMod.study) {
    out.push({ label: "Изучение (цель)", value: pMod.study });
  }
  if (pMod.bribe && !isDefense) {
    out.push({ label: "Подкуп цели", value: pMod.bribe });
  }

  // Постоянные узы (Роман, Пытка)
  if (pBond.romance) {
    out.push({ label: pBond.romance > 0 ? "Роман (узы)" : "Разрыв романа", value: pBond.romance });
  }
  if (pBond.tortureIntim && def.key === "intimidate") {
    out.push({ label: "Последствия пытки (Запугивание)", value: pBond.tortureIntim });
  }
  const skillDef = SKILLS[def.skill];
  if (pBond.tortureEmp && skillDef?.stat === "emp") {
    out.push({ label: "Последствия пытки (Эмпатия)", value: pBond.tortureEmp });
  }
  return out;
}

/** Собрать активные цветные пилюли модификаторов текущей дуэли для вкладки «Социальный бой». */
export function activeDuelPills(actor) {
  if (!voEnabled()) return [];
  const pills = [];
  const mods = actor.getFlag("vedmak", "duelMods") ?? {};
  if (mods.selfFriendlyAtk) pills.push({ label: `Дружел. атаки ${signed(mods.selfFriendlyAtk)}`, tone: mods.selfFriendlyAtk > 0 ? "good" : "bad", tip: "Накопленный модификатор (Язвить / Воззвание)" });
  if (mods.selfAntagAtk) pills.push({ label: `Враждеб. атаки ${signed(mods.selfAntagAtk)}`, tone: mods.selfAntagAtk > 0 ? "good" : "bad", tip: "Накопленный модификатор (Поддразнить / Обман)" });
  if (mods.selfDefMod) pills.push({ label: `Защита ${signed(mods.selfDefMod)}`, tone: mods.selfDefMod > 0 ? "good" : "bad", tip: "Модификатор словесных защит (Намёк)" });
  if (mods.allyIgnoreDef) pills.push({ label: `Игнор/Уйти +${mods.allyIgnoreDef}`, tone: "good", tip: "Поддержка союзника: Воззвание" });
  if (mods.allyCourage) pills.push({ label: `Смелость +${mods.allyCourage}`, tone: "good", tip: "Поддержка союзника: Флирт" });
  if (mods.allyDmgMod) pills.push({ label: `Урон дуэли +${mods.allyDmgMod}`, tone: "good", tip: "Поддержка союзника: Поддразнить" });
  if (mods.introMod) pills.push({ label: `Хар./Этикет +${mods.introMod}`, tone: "good", tip: "Изящное представление" });
  const vsCount = Object.keys(mods.vs ?? {}).length;
  if (vsCount) pills.push({ label: `Эффекты по целям: ${vsCount}`, tone: "gold", tip: "Активные парные бонусы (Воззвание, Обман, Подкуп, Изучение, Эффектный вид)" });
  const bondCount = Object.keys(actor.getFlag("vedmak", "verbalBonds") ?? {}).length;
  if (bondCount) pills.push({ label: `Узы: ${bondCount}`, tone: "gold", tip: "Постоянные модификаторы (Роман, Пытка)" });
  if (mods.implyUsed) pills.push({ label: "Намёк исп.", tone: "gold", tip: "«Намёк» ограничен 1 разом за дуэль (сбросьте дуэль для повторного использования)" });
  if (isCatSchoolActor(actor)) pills.push({ label: "Школа Кота: иммун.", tone: "gold", tip: "Иммунитет к Язвить, Поддразнить, Флирт, Сдружиться, Роман; без −2 к Прекратить" });
  return pills;
}

/** Использован ли уже приём «Намёк» в текущей дуэли (лимит: 1 раз за дуэль). */
export function isImplyUsed(actor) {
  return Boolean(voEnabled() && actor?.getFlag("vedmak", "duelMods.implyUsed"));
}

/** Сбросить одноразовый бонус «Изучения» после его использования на следующем ходе против цели. */
export async function consumeStudyBonus(actor, target) {
  if (!voEnabled() || !actor || !target) return false;
  const pk = pairKey(target);
  if (!SAFE_FLAG_PART.test(pk)) return false;
  const path = `duelMods.vs.${pk}.study`;
  if (!actor.getFlag("vedmak", path)) return false;
  await actor.unsetFlag("vedmak", path);
  return true;
}

/** Участвует ли актёр прямо сейчас в активном физическом бою. */
export function isInPhysicalCombat(actor) {
  if (!voOpt("voPhysicalCombat")) return false;
  return Boolean(combatantFor(actor));
}

/** Собрать встроенную секцию (<fieldset>) настроек Переработки для единого окна броска (PLAN 4.366). */
export function buildOverhaulFieldset(actor, def, targets = [], initial = {}) {
  const voOn = voEnabled();
  const autoCombat = isInPhysicalCombat(actor);
  const defaults = {
    allySupport: Boolean(initial.allySupport),
    inCombat: initial.inCombat !== undefined ? Boolean(initial.inCombat) : autoCombat,
    extraAction: Boolean(initial.extraAction),
    skillOverride: initial.skillOverride ?? (Array.isArray(def?.altSkills) && def.altSkills.length > 1 ? def.altSkills[0] : null),
    crowns: initial.crowns !== undefined ? Math.max(0, Number(initial.crowns) || 0) : (def?.needsCrowns ? 50 : 0),
    tortureDmg: initial.tortureDmg !== undefined ? Math.max(0, Number(initial.tortureDmg) || 0) : (def?.isTorture ? 10 : 0)
  };
  if (!voOn) {
    return { html: "", hasFields: false, defaults: { ...defaults, inCombat: false, extraAction: false, crowns: 0, tortureDmg: 0 }, allyDc: null };
  }
  const canSupport = Boolean(def.canSupport);
  const showCombat = voOpt("voPhysicalCombat") && (isAttack(def) || isTool(def));
  const showAltSkills = Array.isArray(def.altSkills) && def.altSkills.length > 1;
  const showCrowns = Boolean(def.needsCrowns);
  const showTorture = Boolean(def.isTorture);
  const single = targets.length === 1 ? (resolveActor(targets[0].tokenUuid) ?? resolveActor(targets[0].actorUuid)) : null;
  const allyDcNum = single ? Math.max(1, 22 - (single.system?.stats?.emp?.effective ?? 5)) : null;
  const allyDc = allyDcNum ?? "22 − Эмп";

  if (!canSupport && !showCombat && !showAltSkills && !showCrowns && !showTorture) {
    return { html: "", hasFields: false, defaults, allyDc: allyDcNum };
  }

  const rows = [];
  if (canSupport) {
    rows.push(`<div class="form-group"><label>Режим действия</label>
      <select name="voMode">
        <option value="enemy"${defaults.allySupport ? "" : " selected"}>Против противника (обычная атака)</option>
        <option value="ally"${defaults.allySupport ? " selected" : ""}>Поддержка союзника (СЛ ${allyDc} → восст. ½ урона Реш. + бафф)</option>
      </select></div>`);
  }
  if (showCombat) {
    rows.push(`<label class="ct-check-row"><input type="checkbox" name="voInCombat"${defaults.inCombat ? " checked" : ""}>
      <span><b>В физическом бою</b> — 1 раз/раунд; защита без ответного урона (${isFriendly(def) ? "Сопр. убеждению +3" : (def.secondaryLabel || "вторичный навык")}).</span></label>`);
    rows.push(`<label class="ct-check-row"><input type="checkbox" name="voExtraAction"${defaults.extraAction ? " checked" : ""}>
      <span><b>Дополнительное действие в бою</b> — стоит 1 Вын (вместо 3) и −3 к проверке.</span></label>`);
  }
  if (showAltSkills) {
    const opts = def.altSkills.map(k =>
      `<option value="${k}"${defaults.skillOverride === k ? " selected" : ""}>${esc(SKILLS[k]?.label ?? k)}</option>`
    ).join("");
    rows.push(`<div class="form-group"><label>Навык для «${esc(def.label)}»</label><select name="voSkill">${opts}</select></div>`);
  }
  if (showCrowns) {
    rows.push(`<div class="form-group"><label>Сумма взятки (крон на цель; +1 за каждые 50 кр.)</label>
      <input type="number" name="voCrowns" value="${defaults.crowns}" min="0" step="50"></div>`);
  }
  if (showTorture) {
    rows.push(`<div class="form-group"><label>Нанесённый физический урон жертве (жертва: −⌊урон/2⌋ к Смелости)</label>
      <input type="number" name="voTortureDmg" value="${defaults.tortureDmg}" min="0" step="1"></div>`);
  }

  return {
    html: `<fieldset class="vd-vo-fieldset"><legend>Переработка словесного боя</legend>${rows.join("")}</fieldset>`,
    hasFields: true,
    defaults,
    allyDc: allyDcNum
  };
}

/** Прочитать значения встроенной секции Переработки из элементов формы диалога. */
export function readOverhaulFieldset(elements, fallback = {}) {
  const inCombat = elements?.voInCombat !== undefined ? Boolean(elements.voInCombat.checked) : Boolean(fallback.inCombat);
  return {
    allySupport: elements?.voMode !== undefined ? elements.voMode.value === "ally" : Boolean(fallback.allySupport),
    inCombat,
    extraAction: inCombat && (elements?.voExtraAction !== undefined ? Boolean(elements.voExtraAction.checked) : Boolean(fallback.extraAction)),
    skillOverride: elements?.voSkill?.value || fallback.skillOverride || null,
    crowns: elements?.voCrowns !== undefined ? Math.max(0, Number(elements.voCrowns.value) || 0) : (Number(fallback.crowns) || 0),
    tortureDmg: elements?.voTortureDmg !== undefined ? Math.max(0, Number(elements.voTortureDmg.value) || 0) : (Number(fallback.tortureDmg) || 0)
  };
}

/** Доп. настройки диалога Переработки словесного боя (отдельное окно для совместимости с макросами). */
export async function askOverhaulOptions(actor, def, targets) {
  const built = buildOverhaulFieldset(actor, def, targets);
  if (!built.hasFields) return built.defaults;
  const res = await DialogV2.wait({
    window: { title: `${def.label} · параметры словесного боя`, icon: "fa-solid fa-comments" },
    classes: ["vedmak", "vedmak-dialog"],
    position: { width: 450 },
    content: `<div class="vedmak-roll-dialog">${built.html}</div>`,
    buttons: [
      {
        action: "ok", label: "Далее к броску", default: true,
        callback: (_e, btn) => readOverhaulFieldset(btn.form?.elements, built.defaults)
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  return res && res !== "cancel" ? res : null;
}

/** Построить кнопки защиты для карточки атаки / приёма. */
export function defensesForAction(def, { inCombat = false } = {}) {
  if (!voEnabled()) return DUEL_DEFENSES;
  if (isTool(def)) {
    if (def.opposedStat === "int3") {
      return [
        { key: "toolInt3", short: "Инт ×3", label: "Пассивная защита: Интеллект × 3" },
        { key: "none", short: "Принять", label: "Принять эффект без сопротивления" }
      ];
    }
    const btns = (def.opposedSkills ?? ["resistCoercion"]).map(sk => ({
      key: `toolSkill:${sk}`,
      short: (SKILLS[sk]?.label ?? sk).split("/")[0].slice(0, 12),
      label: `Защита навыком: ${SKILLS[sk]?.label ?? sk}`
    }));
    btns.push({ key: "none", short: "Принять", label: "Принять эффект без сопротивления" });
    return btns;
  }
  if (inCombat) {
    if (isFriendly(def)) {
      return [
        { key: "physicalDefend", short: "Сопр. убежд.", label: "В бою: Сопротивление убеждению (+3 если готов к смертельной силе; без ответного урона)" },
        { key: "none", short: "Принять", label: "Без защиты — атака проходит" }
      ];
    }
    return [
      { key: "physicalDefend", short: (def.secondaryLabel || "Защита").split(" ")[0], label: `В бою: активная проверка «${def.secondaryLabel || "вторичной защиты"}» (без ответного урона)` },
      { key: "none", short: "Принять", label: "Без защиты — атака проходит" }
    ];
  }
  return VO_DEFENSES;
}

/** Выбор автоматической защиты при Переработке для приёмов и физического боя (или null для стандартной логики). */
export function bestOverhaulDefense(actor, atk) {
  if (!voEnabled() || !atk) return null;
  if (atk.isTool) {
    const def = activeVerbalAction(atk.key);
    if (def?.opposedStat === "int3") return "toolInt3";
    const skills = def?.opposedSkills ?? ["resistCoercion"];
    let best = skills[0], bestVal = -Infinity;
    for (const sk of skills) {
      const v = Number(actor.system?.skills?.[sk]?.base ?? 0);
      if (v > bestVal) { bestVal = v; best = sk; }
    }
    return `toolSkill:${best}`;
  }
  if (atk.inCombat) return "physicalDefend";
  return null;
}

/** Проверка иммунитетов ведьмаков Школы Кота и иммунитета ведьмаков к Запугиванию в физ. бою. */
export async function checkVerbalImmunity(defender, atk, message, who, { messageMode } = {}) {
  if (!voEnabled()) return null;
  if (isCatSchoolActor(defender) && CAT_IMMUNE_ACTIONS.has(atk.key)) {
    const data = {
      kind: "outcome", attackMessageId: message.id,
      attack: { label: atk.label, total: atk.total }, attacker: atk.attacker, defender: who,
      label: "Иммунитет (Школа Кота)", roll: null, total: null, hit: false, immune: true,
      loss: null, lines: [`Ведьмак Школы Кота невосприимчив к действию «${atk.label}» — урон и эффекты отменены.`],
      applied: true, report: []
    };
    const card = await postCard({
      template: "systems/vedmak/templates/chat/verbal-outcome.hbs", data, actor: defender,
      flags: { verbal: data }, messageMode: messageMode ?? defaultMessageMode()
    });
    await markDone(message, card);
    return card;
  }
  if (atk.inCombat && atk.key === "intimidate" && isWitcherActor(defender)) {
    const data = {
      kind: "outcome", attackMessageId: message.id,
      attack: { label: atk.label, total: atk.total }, attacker: atk.attacker, defender: who,
      label: "Иммунитет ведьмака в бою", roll: null, total: null, hit: false, immune: true,
      loss: null, lines: ["В физическом бою ведьмаки невосприимчивы к «Запугать» — Решительность не снижается."],
      applied: true, report: []
    };
    const card = await postCard({
      template: "systems/vedmak/templates/chat/verbal-outcome.hbs", data, actor: defender,
      flags: { verbal: data }, messageMode: messageMode ?? defaultMessageMode()
    });
    await markDone(message, card);
    return card;
  }
  return null;
}

/** Подготовить параметры защит Переработки (приёмы и защита в физическом бою). */
export function prepareOverhaulDefense(defense, defender, atk, action, { lethalForce = true } = {}) {
  if (defense === "toolInt3") {
    return {
      handled: true,
      defTotal: (defender.system?.stats?.int?.effective ?? 0) * 3,
      label: "Пассивная защита: Инт × 3",
      rollSpec: null
    };
  }
  if (defense?.startsWith("toolSkill:")) {
    const skKey = defense.slice("toolSkill:".length);
    const pseudo = { key: defense, label: SKILLS[skKey]?.label ?? skKey, skill: skKey, damage: "" };
    const extraParts = [];
    if (atk.key === "torture" && Number(atk.tortureDmg) > 0) {
      const wounded = (defender.system?.hp?.value ?? 1) < (defender.system?.derived?.woundThreshold ?? 0) || defender.statuses?.has("unconscious");
      const pen = -Math.floor(Number(atk.tortureDmg) / 2);
      extraParts.push({ label: "Пытка (половина урона / свидетель)", value: wounded ? Math.min(pen, -5) : pen });
    }
    return {
      handled: true,
      defTotal: null,
      label: `Защита: ${pseudo.label}`,
      rollSpec: { pseudo, optional: [], extraParts }
    };
  }
  if (defense === "physicalDefend") {
    if (isFriendly(action)) {
      const pseudo = { key: "physicalDefend", label: "Сопротивление убеждению (в бою)", skill: "resistCoercion", damage: "" };
      const optLethal = [{ label: "Готов к смертельной силе", value: 3, checked: lethalForce }];
      return {
        handled: true,
        defTotal: null,
        label: "Защита в бою: Сопр. убеждению",
        rollSpec: { pseudo, optional: optLethal, extraParts: [] }
      };
    }
    const sec = passiveSecondaryDefense(defender, action);
    if (sec?.skill) {
      const pseudo = { key: "physicalDefend", label: sec.label, skill: sec.skill, damage: "" };
      return {
        handled: true,
        defTotal: null,
        label: `Защита в бою: ${sec.label}`,
        rollSpec: { pseudo, optional: [], extraParts: [] }
      };
    }
    return {
      handled: true,
      defTotal: sec?.value ?? 0,
      label: `Защита в бою: ${sec?.label ?? "Инт/Воля ×3"}`,
      rollSpec: null
    };
  }
  return { handled: false };
}

/** Пассивная вторичная защита против Враждебных атак (вне физ. боя). */
export function checkSecondaryDefense(defender, action, atk, defTotal) {
  if (!voEnabled() || atk.inCombat || atk.isTool || !action?.secondarySkill) return null;
  const sec = passiveSecondaryDefense(defender, action);
  if (!sec) return null;
  const held = atk.total <= sec.value;
  const lines = [];
  if (held) {
    lines.push(`Активная защита пробита (${defTotal ?? "—"}), но пассивная вторичная защита (${sec.label}: ${sec.value}) устояла → Пат, урон и эффекты отменены.`);
    if (action.secondaryFailHint) lines.push(action.secondaryFailHint);
  }
  return {
    secondaryInfo: { label: sec.label, value: sec.value, held },
    stalemate: held,
    hit: !held,
    lines
  };
}

/** Сформировать эффект и строки исхода для Приёмов Переработки. */
export function buildToolOutcome(atk, action, hit, who, attackMessageId = null) {
  const lines = [];
  let toolEffect = null;
  if (hit || atk.key === "torture") {
    toolEffect = {
      key: atk.key, hit, attackerUuid: atk.attacker.tokenUuid ?? atk.attacker.actorUuid,
      defenderUuid: who.tokenUuid ?? who.actorUuid, crowns: Number(atk.crowns) || 0,
      ...(attackMessageId ? { attackMessageId } : {})
    };
    if (hit) lines.push(action?.effect || `Приём «${atk.label}» успешно применён.`);
    else if (atk.key === "torture") lines.push("Цель выдержала Смелость (+3 Запугиванию не получено), но все цели всё равно накладывают постоянные −3 к вашим навыкам Эмп!");
  } else {
    lines.push(`Цель отразила приём «${atk.label}».`);
  }
  return { toolEffect, lines };
}

/** Эффекты успешного попадания атакой при Переработке (накопительные моды, кнопка провокации, физ. бой). */
export function overhaulHitEffects(action, atk, defender, who) {
  if (!voEnabled()) return { modEffect: null, provokeDuelBtn: false, lines: [] };
  let modEffect = null;
  let provokeDuelBtn = false;
  const lines = [];
  if (action.key === "appeal") modEffect = { kind: "vsFriendlyAtk", holder: atk.attacker.tokenUuid ?? atk.attacker.actorUuid, pair: pairKey(defender), delta: 1 };
  else if (action.key === "deceive") modEffect = { kind: "vsAntagAtk", holder: atk.attacker.tokenUuid ?? atk.attacker.actorUuid, pair: pairKey(defender), delta: 1 };
  else if (action.key === "tease") modEffect = { kind: "selfAntagAtk", holder: who.tokenUuid ?? who.actorUuid, delta: -1 };
  else if (action.key === "taunt") modEffect = { kind: "selfFriendlyAtk", holder: who.tokenUuid ?? who.actorUuid, delta: -2 };
  if (action.key === "provoke" && !atk.inCombat) provokeDuelBtn = true;
  if (atk.inCombat && action.key === "provoke") lines.push("При 0 Решительности цель впадает в ярость и фокусируется исключительно на атакующем!");
  if (atk.inCombat && action.key === "intimidate") lines.push("При 0 Решительности враг сломлен и бежит (предпочитает Перемещение, не атакует, если не загнан в угол).");
  return { modEffect, provokeDuelBtn, lines };
}

/** Проверка иммунитета Школы Кота и пассивной вторичной защиты атакующего против Контраргумента. */
export function evaluateCounterOverhaul(attacker, defAction, defTotal) {
  if (!voEnabled()) return { counterBlocked: false, stalemate: false, secondaryInfo: null, lines: [] };
  const lines = [];
  if (isCatSchoolActor(attacker) && CAT_IMMUNE_ACTIONS.has(defAction.key)) {
    lines.push(`Атака противника отменена, но ведьмак Школы Кота невосприимчив к контраргументу «${defAction.label}» — урон и эффекты отменены.`);
    return { counterBlocked: true, stalemate: false, secondaryInfo: null, lines };
  }
  if (defAction.secondarySkill) {
    const sec = passiveSecondaryDefense(attacker, defAction);
    if (sec) {
      const held = defTotal <= sec.value;
      const secondaryInfo = { label: sec.label, value: sec.value, held };
      if (held) {
        lines.push(`Атака противника отменена, но пассивная вторичная защита атакующего (${sec.label}: ${sec.value}) отразила контраргумент → Пат, ответный урон и эффекты отменены.`);
        if (defAction.secondaryFailHint) lines.push(defAction.secondaryFailHint);
        return { counterBlocked: true, stalemate: true, secondaryInfo, lines };
      }
      return { counterBlocked: false, stalemate: false, secondaryInfo, lines };
    }
  }
  return { counterBlocked: false, stalemate: false, secondaryInfo: null, lines };
}

/** Накопленный модификатор от успешного Контраргумента при Переработке. */
export function overhaulCounterModEffect(defAction, attacker, who, ref) {
  if (!voEnabled()) return null;
  if (defAction.key === "appeal") return { kind: "vsFriendlyAtk", holder: who.tokenUuid ?? who.actorUuid, pair: pairKey(attacker), delta: 1 };
  if (defAction.key === "deceive") return { kind: "vsAntagAtk", holder: who.tokenUuid ?? who.actorUuid, pair: pairKey(attacker), delta: 1 };
  if (defAction.key === "tease") return { kind: "selfAntagAtk", holder: ref.tokenUuid ?? ref.actorUuid, delta: -1 };
  if (defAction.key === "taunt") return { kind: "selfFriendlyAtk", holder: ref.tokenUuid ?? ref.actorUuid, delta: -2 };
  return null;
}

/** Применить восстановление Решительности и баффы от Поддержки союзника (на ведущем). */
export async function applyAllySupportHeal(v, report) {
  if (!v.heal) return;
  const ally = resolveActor(v.heal.tokenUuid) ?? resolveActor(v.heal.actorUuid);
  if (!ally) return;
  const { value, max } = currentResolve(ally);
  const next = Math.min(max, value + Math.max(0, Number(v.heal.amount) || 0));
  await setDuelResolve(ally, next);
  report.push(`${ally.name}: Решительность восстановлена ${value} → ${next} из ${max}.`);
  if (v.heal.buffKey === "appeal") {
    const cur = (Number(ally.getFlag("vedmak", "duelMods.allyIgnoreDef")) || 0) + 1;
    await ally.setFlag("vedmak", "duelMods.allyIgnoreDef", cur);
    report.push(`${ally.name}: +${cur} к защитам «Игнорировать» и «Прекратить».`);
  } else if (v.heal.buffKey === "flirt") {
    const cur = (Number(ally.getFlag("vedmak", "duelMods.allyCourage")) || 0) + 1;
    await ally.setFlag("vedmak", "duelMods.allyCourage", cur);
    report.push(`${ally.name}: +${cur} к Смелости до конца сцены.`);
  } else if (v.heal.buffKey === "tease") {
    const cur = (Number(ally.getFlag("vedmak", "duelMods.allyDmgMod")) || 0) + 1;
    await ally.setFlag("vedmak", "duelMods.allyDmgMod", cur);
    report.push(`${ally.name}: +${cur} к броскам словесного урона до конца сцены.`);
  }
}

/** Правило «Один на один» (1 v 1 Me Bro) при множественном ответном уроне атакующему. */
export async function applyOneVsOneCap(v, attacker, loser, amount, report) {
  if (!voOpt("voOneVsOne") || loser !== attacker || !v.attackMessageId) return amount;
  const atkMsg = game.messages.get(v.attackMessageId);
  const av = atkMsg?.flags?.vedmak?.verbal;
  if ((av?.targets?.length ?? 0) < 2) return amount;
  const tr = av.retortTracker ?? { maxApplied: 0, winners: 0, totalApplied: 0 };
  const newMax = Math.max(tr.maxApplied, amount);
  const newWinners = tr.winners + 1;
  const newCap = newMax + 2 * (newWinners - 1);
  const delta = Math.max(0, newCap - tr.totalApplied);
  if (tr.winners > 0) {
    report.push(`Правило «1-на-1»: вместо полного ответа ${amount} донанесено +${delta} (макс. ${newMax} + 2 × ${newWinners - 1}).`);
  }
  await atkMsg.setFlag("vedmak", "verbal.retortTracker", {
    maxApplied: newMax, winners: newWinners, totalApplied: tr.totalApplied + delta
  });
  return delta;
}

/** Применить накопленный модификатор дуэли или приёма (на ведущем). */
export async function applyVerbalModEffect(modEffect, toolEffect, attacker, defender, report) {
  if (modEffect) {
    const holder = resolveActor(modEffect.holder);
    if (holder) {
      if (modEffect.kind === "vsFriendlyAtk" && SAFE_FLAG_PART.test(modEffect.pair)) {
        const p = `duelMods.vs.${modEffect.pair}.friendlyAtk`;
        const next = (Number(holder.getFlag("vedmak", p)) || 0) + modEffect.delta;
        await holder.setFlag("vedmak", p, next);
        report.push(`${holder.name}: Воззвание (${signed(next)} к дружел. атакам против цели).`);
      } else if (modEffect.kind === "vsAntagAtk" && SAFE_FLAG_PART.test(modEffect.pair)) {
        const p = `duelMods.vs.${modEffect.pair}.antagAtk`;
        const next = (Number(holder.getFlag("vedmak", p)) || 0) + modEffect.delta;
        await holder.setFlag("vedmak", p, next);
        report.push(`${holder.name}: Обман (${signed(next)} к враждеб. атакам против цели).`);
      } else if (modEffect.kind === "selfAntagAtk") {
        const next = (Number(holder.getFlag("vedmak", "duelMods.selfAntagAtk")) || 0) + modEffect.delta;
        await holder.setFlag("vedmak", "duelMods.selfAntagAtk", next);
        report.push(`${holder.name}: Поддразнить (${signed(next)} к враждеб. атакам).`);
      } else if (modEffect.kind === "selfFriendlyAtk") {
        const next = (Number(holder.getFlag("vedmak", "duelMods.selfFriendlyAtk")) || 0) + modEffect.delta;
        await holder.setFlag("vedmak", "duelMods.selfFriendlyAtk", next);
        report.push(`${holder.name}: Язвить (${signed(next)} к дружел. атакам).`);
      }
    }
  }
  if (toolEffect && attacker && defender) {
    const aKey = pairKey(attacker), dKey = pairKey(defender);
    if (!SAFE_FLAG_PART.test(aKey) || !SAFE_FLAG_PART.test(dKey)) return;
    if (toolEffect.key === "dressToImpress" && toolEffect.hit) {
      await defender.setFlag("vedmak", `duelMods.vs.${aKey}.dressPenalty`, -2);
      report.push(`${defender.name}: −2 к Дружелюбным атакам против ${attacker.name} (Эффектный вид).`);
    } else if (toolEffect.key === "gracefulIntro" && toolEffect.hit) {
      const allies = attacker.hasPlayerOwner
        ? partyActors().filter(a => a.id !== attacker.id && a.id !== defender.id)
        : [];
      const recipients = allies.length ? allies : [attacker];
      for (const r of recipients) {
        await r.setFlag("vedmak", `duelMods.vs.${dKey}.introMod`, 2);
      }
      report.push(allies.length
        ? `Изящное представление: союзники (${allies.map(a => a.name).join(", ")}) получают +2 к Харизме и Этикету против ${defender.name}.`
        : `Изящное представление: ${attacker.name} получает +2 к Харизме и Этикету против ${defender.name}.`);
    } else if (toolEffect.key === "romance" && toolEffect.hit) {
      await attacker.setFlag("vedmak", `verbalBonds.${dKey}.romance`, 3);
      report.push(`Роман: постоянные +3 ко всем словесным проверкам ${attacker.name} против ${defender.name}.`);
    } else if (toolEffect.key === "study" && toolEffect.hit) {
      await attacker.setFlag("vedmak", `duelMods.vs.${dKey}.study`, 2);
      report.push(`Изучение: ${attacker.name} получает +2 ко всем словесным проверкам против ${defender.name} до конца след. хода.`);
    } else if (toolEffect.key === "bribe" && toolEffect.hit) {
      const crowns = Math.max(0, Math.floor(Number(toolEffect.crowns) || 0));
      let paidCrowns = crowns;
      if (crowns > 0 && attacker.system?.money) {
        const have = Number(attacker.system.money.crowns ?? 0);
        if (have < crowns) {
          report.push(`Подкуп: у ${attacker.name} недостаточно крон (${have} из ${crowns} кр.) — взятка не оплачена.`);
          paidCrowns = 0;
        } else {
          await attacker.update({ "system.money.crowns": have - crowns });
          report.push(`${attacker.name} передаёт взятку: −${crowns} кр. (осталось ${have - crowns} кр.).`);
        }
      }
      const b = Math.floor(paidCrowns / 50);
      if (b > 0) {
        const p = `duelMods.vs.${dKey}.bribe`;
        const next = (Number(attacker.getFlag("vedmak", p)) || 0) + b;
        await attacker.setFlag("vedmak", p, next);
        report.push(`Подкуп (${paidCrowns} кр.): +${next} ко всем словесным атакам против ${defender.name}.`);
      }
    } else if (toolEffect.key === "imply" && toolEffect.hit) {
      const prevImply = attacker.getFlag("vedmak", "duelMods.implyUsed");
      if (prevImply && (!toolEffect.attackMessageId || prevImply !== toolEffect.attackMessageId)) {
        report.push("Намёк: уже использован в этой дуэли (лимит — 1 раз за дуэль).");
      } else {
        await attacker.setFlag("vedmak", "duelMods.implyUsed", toolEffect.attackMessageId || true);
        await defender.setFlag("vedmak", "duelMods.selfDefMod", -4);
        report.push(`Намёк: ${defender.name} получает −4 ко всем словесным защитам до конца сцены.`);
      }
    } else if (toolEffect.key === "torture") {
      const prevEmp = Number(attacker.getFlag("vedmak", `verbalBonds.${dKey}.tortureEmp`)) || 0;
      await attacker.setFlag("vedmak", `verbalBonds.${dKey}.tortureEmp`, prevEmp - 3);
      if (toolEffect.hit) {
        const prevInt = Number(attacker.getFlag("vedmak", `verbalBonds.${dKey}.tortureIntim`)) || 0;
        await attacker.setFlag("vedmak", `verbalBonds.${dKey}.tortureIntim`, prevInt + 3);
        report.push(`Пытка: постоянные +3 к Запугиванию и −3 к навыкам Эмп против ${defender.name}.`);
      } else {
        report.push(`Пытка (цель устояла): постоянные −3 к навыкам Эмп против ${defender.name}.`);
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Провокация (сокет и кнопка чата)                                          */
/* -------------------------------------------------------------------------- */

registerGMHandler("verbalMarkProvokeChecked", async ({ messageId }, userId) => {
  const msg = game.messages.get(messageId);
  const v = msg?.flags?.vedmak?.verbal;
  if (!v || v.provokeChecked) return null;
  const def = resolveActor(v.defender?.tokenUuid) ?? resolveActor(v.defender?.actorUuid);
  if (!userOwnsAny(userId, def)) return null;
  await msg.update({
    "flags.vedmak.verbal.provokeChecked": true,
    "flags.vedmak.pulseDone.verbalProvokeCourage": "Провокация проверена"
  });
  return true;
});

/** Кнопка при поражении от «Спровоцировать» (0 Реш): Храбрость vs Сопротивление убеждению / Этикет. */
registerChatAction("verbalProvokeCourage", async (message, button) => {
  const v = message.flags.vedmak?.verbal;
  if (v?.provokeChecked) return ui.notifications.info("Исход провокации уже проверен.");
  const actor = resolveActor(v?.defender?.tokenUuid) ?? resolveActor(v?.defender?.actorUuid);
  if (!actor) return ui.notifications.warn("Цель провокации не найдена.");
  if (!actor.isOwner) return ui.notifications.warn(`Проверку выполняет владелец «${actor.name}» или ведущий.`);
  const allyCourage = Number(actor.getFlag("vedmak", "duelMods.allyCourage") || 0);
  const resC = await actor.rollSkill("courage", {
    skipDialog: true,
    toChat: false,
    extraParts: allyCourage ? [{ label: "Поддержка: Флирт (Храбрость)", value: allyCourage }] : []
  });
  const altKey = (actor.system.skills.resistCoercion?.base ?? 0) >= (actor.system.skills.etiquette?.base ?? 0)
    ? "resistCoercion" : "etiquette";
  const resR = await actor.rollSkill(altKey, { skipDialog: true, toChat: false });
  const fights = (resC?.total ?? 0) >= (resR?.total ?? 0);
  const verdict = fights
    ? `<b>Храбрость (${resC.total}${allyCourage ? `, вкл. +${allyCourage} Флирт` : ""}) ≥ ${SKILLS[altKey].label} (${resR.total})</b> — цель бросается в немедленный физический бой!`
    : `<b>${SKILLS[altKey].label} (${resR.total}) > Храбрость (${resC.total}${allyCourage ? `, вкл. +${allyCourage} Флирт` : ""})</b> — цель сдерживается, но получает дурную репутацию труса.`;
  if (button) {
    button.dataset.done = "1";
    button.disabled = true;
    button.textContent = "✓ Провокация проверена";
  }
  await asGM("verbalMarkProvokeChecked", { messageId: message.id });
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="vedmak-card verbal"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-fire"></i></span><div class="card-ident"><span class="card-name">Исход провокации: ${esc(actor.name)}</span><span class="card-sub">Храбрость vs ${esc(SKILLS[altKey].label)}</span></div></header><div class="card-body"><p>${verdict}</p></div></div>`,
    rolls: [...(resC?.rolls ?? []), ...(resR?.rolls ?? [])]
  }, { messageMode: defaultMessageMode() });
  return { fights };
});
