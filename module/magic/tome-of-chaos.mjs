// «Том Хаоса»: Лей-линии (стр. 8–9), 14 Магических даров (стр. 74–75),
// Некромантия и «Неупокоенные духи» (стр. 130–131), Гоэтия: Истинные имена, 4 ритуала и пакты (стр. 140–144).

import {
  LEY_LINE_DC, LEY_LINES, MAGICAL_GIFTS,
  UNREST_SPIRITS_EFFECTS, unrestSpiritsFor, DEMON_NAME_TABLE, DEMON_SYLLABLES,
  GOETIA_DEMONS, GOETIA_RITUALS,
  activeLeyLine, leyDrainPenalty, leyLineVigorDelta, earthLeyDcBump,
  giftByName, activeMagicalGift, hasGiftKey, isGiftEligible,
  isNecromancySpell, hasNecroGateway, activeGoetiaPacts, boundHornedFloor, activeLucifuge,
  chaosSummary
} from "../config/tome-of-chaos.mjs";
import { ELEMENTAL_FUMBLE, levelLabel } from "../config/magic.mjs";
import { SKILLS } from "../config/skills.mjs";
import { performCheck, rollD10 } from "../dice/check.mjs";
import { statusRollMods, fearEffect } from "../combat/statuses.mjs";
import { applyStatus } from "../combat/damage/apply.mjs";
import { actorToken, actorTokenDoc } from "../combat/common.mjs";
import { spawnPlacementFor } from "../core/levels.mjs";
import { resolveActor } from "../core/sockets.mjs";
import { registerChatAction } from "../core/chat-actions.mjs";
import { buildSkillParts } from "../core/skill-parts.mjs";
import { postCard, normName, esc, renderTemplate, inCombat, roundsAsTime } from "../util.mjs";
import { deductActorHp, startNow } from "./timed.mjs";
import { vigorUsed, addVigorUsed, spendRitualIngredients } from "./cast/common.mjs";

export {
  activeLeyLine, leyDrainPenalty, leyLineVigorDelta, earthLeyDcBump,
  giftByName, activeMagicalGift, hasGiftKey, isGiftEligible,
  isNecromancySpell, hasNecroGateway, activeGoetiaPacts, boundHornedFloor, activeLucifuge,
  chaosSummary
};

const SYS = "vedmak";
const LEY_IMG = "icons/magic/symbols/runes-star-pentagon-blue.webp";
const GATE_IMG = "icons/magic/death/skull-energy-light-purple.webp";
const GOETIA_IMG = "icons/magic/symbols/runes-star-pentagon-magenta.webp";
const LUCIFUGE_IMG = "icons/magic/fire/flame-burning-hand-orange.webp";
const GIFT_BUFF_IMG = "icons/magic/defensive/shield-barrier-glowing-blue.webp";
const GIFT_SHARP_IMG = "icons/skills/melee/blade-tip-chipped-blood-red.webp";

/** Базовая цена Выносливости ритуалов Гоэтии (если в конфиге/вызове не задана явно). */
const GOETIA_DEFAULT_STA = { uncontrolled: 3, controlled: 5, naming: 5, binding: 5 };

/** Кандидаты поиска призванного демона Гоэтии в мире и компендиуме `vedmak.bestiary`. */
const GOETIA_BESTIARY_CANDIDATES = {
  horned:   { normal: ["Рогатый", "Демон"], greater: ["Великий Рогатый", "Рогатый (великий)", "Высший демон", "Рогатый"] },
  casglydd: { normal: ["Касглидд", "Демон"], greater: ["Касглидд (великий)", "Великий Касглидд", "Касглидд"] },
  mariLwyd: { normal: ["Мари Львид", "Демон"], greater: ["Мари Львид (великий)", "Великая Мари Львид", "Мари Львид"] }
};

/* -------------------------------------------------------------------------- */
/*  1. Лей-линии (стр. 8–9)                                                   */
/* -------------------------------------------------------------------------- */

/** Собрать слагаемые проверки Сотворения заклинаний. */
function spellCastParts(actor) {
  const will = actor.system.stats.will;
  const skill = actor.system.skills.spellCasting;
  const parts = [
    { label: will.label, value: will.effective, always: true },
    { label: SKILLS.spellCasting.label, value: skill.total, always: true }
  ];
  const sum = will.effective + skill.total + skill.penalty;
  if (skill.penalty) parts.push({ label: "Ранения и скованность", value: skill.penalty });
  if (skill.base !== Math.max(0, sum)) parts.push({ label: "Ранения (множитель)", value: skill.base - sum });
  parts.push(...statusRollMods(actor, "skill", { skill: "spellCasting" }));
  return parts;
}

/**
 * Подключиться к Лей-линии: действие + Сотворение заклинаний СЛ 16 (+earthBump для земли).
 * Провал: стихийный эффект провала своей стихии без дополнительного урона (стр. 8).
 */
export async function tapLeyLine(actor, element, { mod = 0, force = false, forcedSuccess = null } = {}) {
  if (!actor) return null;
  const cfg = LEY_LINES[element];
  if (!cfg) return ui.notifications.warn("Неизвестная стихия Лей-линии.");
  const prof = actor.system.professionKey;
  const isCaster = ["mage", "priest", "waterMage", "fireMage", "necromancer", "demonologistAlz"].includes(prof)
    || actor.type === "monster" || (actor.system.derived?.vigor ?? 0) >= 5;
  if (!isCaster && !force) {
    ui.notifications.warn(`${actor.name}: подключаться к Лей-линии могут только маги, жрецы и друиды (ведьмаки и магически одарённые не владеют такой настройкой).`);
    return null;
  }

  const bump = element === "earth" ? earthLeyDcBump(actor) : 0;
  const dc = LEY_LINE_DC + bump;
  const parts = spellCastParts(actor);
  if (mod) parts.push({ label: "Модификатор", value: mod });

  let check = null;
  let success = false;
  if (forcedSuccess === null) {
    check = await performCheck({
      actor, title: `Лей-линия: ${cfg.label}`,
      subtitle: `Извлечение силы (СЛ ${dc})`, parts, dc, toChat: true
    });
    success = !!check.success;
  } else {
    success = !!forcedSuccess;
  }

  if (success) {
    // Прежняя связь разрывается, новая устанавливается
    const prev = actor.effects.filter(e => e.flags?.[SYS]?.leyLine).map(e => e.id);
    if (prev.length) await actor.deleteEmbeddedDocuments("ActiveEffect", prev);
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: `Лей-линия: ${cfg.label}`,
      img: cfg.glyph || LEY_IMG,
      transfer: false,
      description: `${cfg.bonus} Откат: ${cfg.penalty}`,
      flags: { [SYS]: { leyLine: { element } } }
    }]);
    if (bump) await actor.unsetFlag(SYS, "earthLeyDcBump");
    await postCard(actor, `Подключение к Лей-линии (${cfg.label})`,
      `<p><b>${esc(actor.name)}</b> черпает силу из Лей-линии стихии «${esc(cfg.label)}».</p>`
      + `<p><b>Бонус:</b> ${esc(cfg.bonus)}</p>`
      + `<p class="dim"><b>Доп. откат при провале/перегрузке:</b> ${esc(cfg.penalty)}</p>`,
      { icon: "fa-solid fa-bolt" });
    return { success: true, element, check };
  }

  // Провал подключения: стихийный эффект провала без доп. урона (стр. 8)
  const fum = ELEMENTAL_FUMBLE[element] ?? ELEMENTAL_FUMBLE.mixed;
  if (fum.status) await actor.toggleStatusEffect(fum.status, { active: true });
  await postCard(actor, `Провал подключения к Лей-линии (${cfg.label})`,
    `<p><b>${esc(actor.name)}</b> не смог оседлать поток Хаоса (нужно было больше ${dc}).</p>`
    + `<p>Стихийный эффект провала без доп. урона: <b>${esc(fum.text)}</b></p>`,
    { icon: "fa-solid fa-bolt-lightning" });
  return { success: false, element, fumble: fum, check };
}

/** Разорвать связь с текущей Лей-линией. */
export async function disconnectLeyLine(actor, { silent = false } = {}) {
  if (!actor) return false;
  const ids = actor.effects.filter(e => e.flags?.[SYS]?.leyLine).map(e => e.id);
  if (!ids.length) return false;
  const cur = activeLeyLine(actor);
  await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  if (!silent) {
    const note = cur?.element === "water" ? " Галлюцинации от отката воды (если были) длятся ещё 1 минуту." : "";
    await postCard(actor, "Связь с Лей-линией разорвана",
      `<p><b>${esc(actor.name)}</b> отходит от Лей-линии (${esc(cur?.cfg?.label ?? "")}).${note}</p>`,
      { icon: "fa-solid fa-unlink" });
  }
  return true;
}

/**
 * Применить дополнительный штраф Лей-линии при провале или перегрузке заклинания (стр. 9).
 * @returns {Promise<string[]>} строки для карточки сотворения
 */
export async function applyLeyLinePenalty(actor, element) {
  const cfg = LEY_LINES[element];
  if (!actor || !cfg) return [];
  const lines = [];
  if (element === "earth") {
    const nextBump = earthLeyDcBump(actor) + 2;
    await disconnectLeyLine(actor, { silent: true });
    await actor.setFlag(SYS, "earthLeyDcBump", nextBump);
    lines.push(`Лей-линия Земли (откат): связь разорвана, СЛ повторного подключения теперь ${LEY_LINE_DC + nextBump}.`);
  } else if (element === "air") {
    lines.push(`Лей-линия Воздуха (откат): заклинание срабатывает, но ведущий выбирает другое воздушное заклинание того же уровня (за ту же Вын).`);
  } else if (element === "fire") {
    lines.push(`Лей-линия Огня (откат): нужно потратить доп. Вын и действием снова сотворить это же заклинание в случайную цель.`);
  } else if (element === "water") {
    await actor.toggleStatusEffect("hallucinating", { active: true });
    lines.push(`Лей-линия Воды (откат): яркие галлюцинации под контролем ведущего до отключения и ещё 1 минуту после.`);
  } else if (element === "mixed") {
    const existing = actor.effects.find(e => e.active && e.flags?.[SYS]?.leyDrain);
    const stacks = (existing ? Number(existing.flags[SYS].leyDrain.stacks) || 1 : 0) + 1;
    const data = {
      name: `Откат Лей-линии (−${stacks * 2} Энергии)`,
      img: LEY_IMG,
      transfer: false,
      description: `Смешанная Лей-линия (жрец/друид): −${stacks * 2} к порогу Энергии на 6 часов.`,
      start: startNow(),
      duration: { value: 360, units: "minutes", expiry: null, expired: false },
      flags: { [SYS]: { leyDrain: { stacks } } }
    };
    if (existing) await existing.update(data);
    else await actor.createEmbeddedDocuments("ActiveEffect", [data]);
    lines.push(`Лей-линия (жрец/друид, откат): −2 к Энергии на 6 часов (всего −${stacks * 2}).`);
  }
  return lines;
}

/** Окно подключения / управления Лей-линией. */
export async function openLeyLineDialog(actor) {
  if (!actor) return null;
  const cur = activeLeyLine(actor);
  const bump = earthLeyDcBump(actor);
  const drain = leyDrainPenalty(actor);
  const content = await renderTemplate("systems/vedmak/templates/dialog/chaos/ley-line.hbs", {
    leyLineDc: LEY_LINE_DC,
    activeLabel: cur?.cfg?.label ?? "",
    drain,
    isGM: game.user.isGM,
    cards: Object.values(LEY_LINES).map(l => ({
      key: l.key,
      label: l.label,
      color: l.color,
      glyph: l.glyph,
      bonus: l.bonus,
      penalty: l.penalty,
      dc: l.key === "earth" ? LEY_LINE_DC + bump : LEY_LINE_DC,
      isOn: cur?.element === l.key,
      checked: cur?.element === l.key || (!cur && l.key === "earth")
    }))
  });

  const buttons = [
    {
      action: "tap", label: cur ? "Переподключиться" : "Подключиться (СЛ 16)", default: true,
      callback: (_e, btn) => ({
        action: "tap",
        element: btn.form.elements.element.value,
        mod: Number(btn.form.elements.mod?.value) || 0,
        force: !!btn.form.elements.force?.checked
      })
    }
  ];
  if (cur) buttons.push({ action: "disconnect", label: "Отключиться", callback: () => ({ action: "disconnect" }) });
  buttons.push({ action: "cancel", label: "Закрыть" });

  const res = await foundry.applications.api.DialogV2.wait({
    window: { title: `Лей-линии: ${actor.name}` },
    classes: ["vedmak", "vedmak-dialog", "vd-tc-dlg"],
    position: { width: 540 },
    content,
    buttons,
    rejectClose: false
  });
  if (!res || res === "cancel") return null;
  if (res.action === "disconnect") return disconnectLeyLine(actor);
  return tapLeyLine(actor, res.element, { mod: res.mod, force: res.force });
}

/* -------------------------------------------------------------------------- */
/*  2. 14 Магических даров (стр. 74–75)                                       */
/* -------------------------------------------------------------------------- */

/** Назначить или снять Магический дар на акторе. */
export async function setMagicalGift(actor, key) {
  if (!actor) return null;
  if (!key) {
    await actor.unsetFlag(SYS, "magicalGift");
    return null;
  }
  if (!MAGICAL_GIFTS[key]) return null;
  await actor.setFlag(SYS, "magicalGift", key);
  return MAGICAL_GIFTS[key];
}

/** Создать/заменить временный ActiveEffect от Магического дара на акторе. */
async function replaceGiftEffect(actor, key, data) {
  const prev = actor.effects.filter(e => e.flags?.[SYS]?.magicalGiftEffect?.key === key).map(e => e.id);
  if (prev.length) await actor.deleteEmbeddedDocuments("ActiveEffect", prev);
  const [eff] = await actor.createEmbeddedDocuments("ActiveEffect", [data]);
  return eff ?? null;
}

/** Применить активную игровую механику Магического дара (бафф, статус, бросок урона или кнопку спасброска). */
async function applyMagicalGiftMechanics(actor, gift) {
  const lines = [];
  const rolls = [];
  const buttons = [];
  let createdEffect = null;
  let damageRoll = null;
  const key = gift.key;
  const nm = normName(gift.name);
  const srcRef = actor.token?.uuid ?? actor.uuid;

  // 1) Укрепление / Магический щит / Каменная кожа → временный ActiveEffect (+ПБ / +щит)
  if (key === "fortify" || /укреплен|магическ\S*\s+щит|каменн\S*\s+кож/.test(nm)) {
    const isShield = /щит/.test(nm);
    const spBonus = /каменн\S*\s+кож/.test(nm) ? 2 : 1;
    createdEffect = await replaceGiftEffect(actor, key, {
      name: `Дар: ${gift.name} (+${spBonus} ПБ)`,
      img: GIFT_BUFF_IMG,
      transfer: false,
      description: gift.effect,
      duration: { value: 60, units: "minutes", expiry: null },
      system: { changes: [{ key: "system.fx.sp", type: "add", value: spBonus, phase: "initial" }] },
      flags: { [SYS]: { magicalGiftEffect: { key, spBonus }, timed: { key: isShield ? "shield" : `gift:${key}`, rounds: 0 } } }
    });
    if (isShield && "shield" in (actor.system ?? {})) {
      const nextShield = Math.max(Number(actor.system.shield?.value ?? 0), 10);
      await actor.update({ "system.shield.value": nextShield, "system.shield.max": Math.max(Number(actor.system.shield?.max ?? 0), nextShield) });
      lines.push(`Временный эффект: +${spBonus} ПБ и магический щит ${nextShield} (60 мин).`);
    } else {
      lines.push(`Наложен временный эффект «${esc(gift.name)}»: +${spBonus} к ПБ брони/снаряжения (60 мин).`);
    }
  }

  // 2) Заточка оружия → временный бафф (+1 точность и +25% кровотечения для режущего/колющего)
  if (key === "sharpenWeapon" || /заточк\S*\s+оружи/.test(nm)) {
    createdEffect = await replaceGiftEffect(actor, "sharpenWeapon", {
      name: "Дар: Заточка оружия (+1 точн., Кровотечение 25%)",
      img: GIFT_SHARP_IMG,
      transfer: false,
      description: gift.effect,
      duration: { value: 60, units: "minutes", expiry: null },
      system: { changes: [{ key: "system.fx.accuracy", type: "add", value: 1, phase: "initial" }] },
      flags: { [SYS]: { magicalGiftEffect: { key: "sharpenWeapon", bleedingChance: 25 }, timed: { key: "gift:sharpenWeapon", rounds: 0 } } }
    });
    lines.push("Наложен временный бафф: +1 к точности атак и +25% к шансу Кровотечения для режущего/колющего оружия (60 мин).");
  }

  // 3) Аура страха / Магическое запугивание → кнопки проверки Сопротивления магии / Храбрости для целей
  if (key === "fearAura" || /аур\S*\s+страх|магическ\S*\s+запугив/.test(nm)) {
    lines.push("Цели в пределах 4 м проходят проверку Сопротивления магии (или Храбрости) СЛ 12, иначе пугаются («Страх»).");
    buttons.push(
      `<button type="button" class="vd-tc-chat-btn" data-vedmak="chaosGiftSave" data-skill="resistMagic" data-dc="12" data-status="frightened" data-source="${esc(srcRef)}" data-label="${esc(gift.name)}"><i class="fa-solid fa-shield-halved"></i> Сопротивление магии (СЛ 12)</button>`,
      `<button type="button" class="vd-tc-chat-btn" data-vedmak="chaosGiftSave" data-skill="courage" data-dc="12" data-status="frightened" data-source="${esc(srcRef)}" data-label="${esc(gift.name)}"><i class="fa-solid fa-heart"></i> Храбрость (СЛ 12)</button>`
    );
  }

  // 4) Геокинезис → спасбросок Атлетики СЛ 14 для целей в радиусе 8 м (иначе Сбит с ног + Ошеломление)
  if (key === "geokinesis") {
    lines.push("Толчок 8 м: цели в области проходят Атлетику СЛ 14, иначе сбиты с ног и ошеломлены.");
    buttons.push(
      `<button type="button" class="vd-tc-chat-btn" data-vedmak="chaosGiftSave" data-skill="athletics" data-dc="14" data-status="prone,staggered" data-source="${esc(srcRef)}" data-label="Геокинезис"><i class="fa-solid fa-mountain"></i> Атлетика СЛ 14 (устоять)</button>`
    );
  }

  // 5) Аэрокинез (телекинез) → бросок 1d6 урона толчка/предмета + кнопка Ошеломления
  if (key === "aerokinesis" || /телекинез/.test(nm)) {
    damageRoll = await new Roll("1d6").evaluate();
    rolls.push(damageRoll);
    lines.push(`Телекинетический импульс (до 5 кг, 8 м): бросок урона <b>1d6 = ${damageRoll.total}</b>.`);
    buttons.push(
      `<button type="button" class="vd-tc-chat-btn" data-vedmak="chaosGiftApplyStatus" data-status="staggered" data-source="${esc(srcRef)}" data-label="${esc(gift.name)}"><i class="fa-solid fa-wind"></i> Ошеломить цель</button>`
    );
  }

  // 6) Пирокинез / Криокинез → бросок 1d6 стихийного урона + применение Горения/Замораживания на не-свои цели (или кнопкой)
  if (key === "pyrokinesis" || key === "cryokinesis") {
    const isFire = key === "pyrokinesis";
    const statusId = isFire ? "burning" : "frozen";
    const statusLabel = isFire ? "Горение" : "Замораживание";
    const dmgTitle = isFire ? "Огонь (1d6)" : "Холод (1d6)";
    damageRoll = await new Roll("1d6").evaluate();
    rolls.push(damageRoll);
    const targeted = [...(game.user?.targets ?? [])]
      .map(t => t.actor)
      .filter(a => a && a !== actor && (a.isOwner || game.user?.isGM));
    const appliedNames = [];
    for (const t of targeted) {
      await applyStatus(t, statusId);
      appliedNames.push(t.name);
    }
    lines.push(
      `${dmgTitle}: <b>${damageRoll.total}</b> урона.`
      + (appliedNames.length ? ` Статус «${statusLabel}» наложен: ${appliedNames.map(esc).join(", ")}.` : ` Можно наложить «${statusLabel}» цели в пределах 8 м.`)
    );
    buttons.push(
      `<button type="button" class="vd-tc-chat-btn" data-vedmak="chaosGiftApplyStatus" data-status="${statusId}" data-source="${esc(srcRef)}" data-label="${esc(gift.name)}"><i class="fa-solid ${isFire ? "fa-fire" : "fa-snowflake"}"></i> Наложить «${statusLabel}» цели</button>`
    );
  }

  // 7) Сильные ноги (1 раунд, прыжок ×2) и Пигмент (ослепляющая вспышка)
  if (key === "strongLegs") {
    const fighting = inCombat(actor);
    createdEffect = await replaceGiftEffect(actor, "strongLegs", {
      name: "Дар: Сильные Ноги (Прыжок ×2)",
      img: "icons/skills/movement/feet-winged-boots-glowing-yellow.webp",
      transfer: false,
      description: gift.effect,
      ...(fighting ? {} : { duration: roundsAsTime(1) }),
      flags: { [SYS]: { magicalGiftEffect: { key: "strongLegs" }, timed: { key: "gift:strongLegs", rounds: fighting ? 1 : 0 } } }
    });
    lines.push("Наложен временный эффект на 1 раунд: дальность Прыжка удвоена.");
  }
  if (key === "pigment") {
    buttons.push(
      `<button type="button" class="vd-tc-chat-btn" data-vedmak="chaosGiftApplyStatus" data-status="blind" data-rounds="1" data-source="${esc(srcRef)}" data-label="Пигмент"><i class="fa-solid fa-sun"></i> Вспышка: Слепота (1 р.)</button>`
    );
  }

  const buttonsHtml = buttons.length ? `<div class="vd-tc-chat-acts">${buttons.join("")}</div>` : "";
  return { lines, buttonsHtml, rolls, createdEffect, damageRoll };
}

/**
 * Применить активный Магический дар (стр. 74–75):
 * - Мелкий: 1 Вын, действие, без броска Сотворения.
 * - Крупный: 2 Вын, полный раунд, проверка Сотворения заклинаний СЛ 9.
 */
export async function useMagicalGift(actor, { mod = 0, forcedSuccess = null } = {}) {
  if (!actor) return null;
  const gift = activeMagicalGift(actor);
  if (!gift) {
    ui.notifications.warn(`${actor.name}: Магический дар не выбран.`);
    return null;
  }
  const vigor = Math.max(0, Number(actor.system.derived?.vigor ?? 0));
  if (vigor < gift.sta) {
    ui.notifications.warn(`${actor.name}: Энергия (${vigor}) ниже стоимости дара (${gift.sta} Вын) — возможно, мешает двимерит.`);
    return null;
  }
  const sta = Number(actor.system.sta?.value ?? 0);
  if (sta < gift.sta) {
    ui.notifications.warn(`${actor.name}: не хватает Вын (${sta} из ${gift.sta}).`);
    return null;
  }

  // Списываем Выносливость, проверяем прирост перегрузки Энергии за раунд и отмечаем расход
  const { used } = vigorUsed(actor);
  const overload = gift.sta > 0 ? Math.max(0, (used + gift.sta) - Math.max(vigor, used)) : 0;
  const staAfter = sta - gift.sta;
  let overloadNote = "";
  if (overload > 0) {
    const hpRes = await deductActorHp(actor, overload * 5, {
      patch: { "system.sta.value": staAfter },
      updateOptions: { vedmakVoluntaryStaSpend: true }
    });
    const absNote = hpRes.absorbed > 0 ? ` (поглощено временными ПЗ: ${hpRes.absorbed})` : "";
    overloadNote = `Перегрузка Энергии на ${overload} (в раунде уже потрачено ${used} из ${vigor}): −${overload * 5} ПЗ${absNote}.`;
    ui.notifications.warn(`${actor.name}: ${overloadNote}`);
  } else {
    await actor.update({ "system.sta.value": staAfter }, { vedmakVoluntaryStaSpend: true });
  }
  await addVigorUsed(actor, gift.sta);
  if (staAfter <= 0) await actor.toggleStatusEffect("disoriented", { active: true });

  let check = null;
  let success = true;
  if (gift.dc !== null) {
    if (forcedSuccess !== null) {
      success = !!forcedSuccess;
      check = { total: success ? gift.dc + 2 : gift.dc - 2, success, fumble: false };
    } else {
      const parts = spellCastParts(actor);
      if (mod) parts.push({ label: "Модификатор", value: mod });
      check = await performCheck({
        actor, title: `Дар: ${gift.name}`,
        subtitle: `Крупный магический дар · ${gift.sta} Вын · СЛ ${gift.dc}`,
        parts, dc: gift.dc, toChat: true
      });
      success = !!check.success;
      if (check.fumble && check.fumbleValue) {
        await deductActorHp(actor, check.fumbleValue, { updateOptions: { vedmakIncomingDamage: true } });
      }
    }
  }

  const mech = success ? await applyMagicalGiftMechanics(actor, gift) : { lines: [], buttonsHtml: "", rolls: [], createdEffect: null, damageRoll: null };
  const tierLabel = gift.tier === "minor" ? "Мелкий дар (без броска)" : `Крупный дар (СЛ ${gift.dc})`;
  const outcome = gift.dc === null
    ? `<p><b>Сработал</b> (${gift.action}, −${gift.sta} Вын).</p>`
    : success
      ? `<p><b>Успех</b> (итог ${check.total} против СЛ ${gift.dc}, −${gift.sta} Вын).</p>`
      : `<p><b>Провал</b> (итог ${check.total} против СЛ ${gift.dc}, −${gift.sta} Вын)${check.fumble ? ` — критический провал: −${check.fumbleValue} ПЗ.` : "."}</p>`;
  const mechHtml = mech.lines.map(l => `<p>${l}</p>`).join("");

  await postCard(actor, `Магический дар: ${gift.name}`,
    `<p class="dim">${esc(tierLabel)}</p>${outcome}`
    + (overloadNote ? `<p><b>${esc(overloadNote)}</b></p>` : "")
    + `${mechHtml}<p>${esc(gift.effect)}</p>${mech.buttonsHtml}`
    + `<p class="dim"><b>Побочный эффект дара:</b> ${esc(gift.sideEffect)}</p>`,
    { icon: "fa-solid fa-sparkles", rolls: mech.rolls });

  return { gift, success, check, staAfter, overload, effect: mech.createdEffect, damageRoll: mech.damageRoll };
}

/** Псевдоним для активации Магического дара. */
export const activateMagicalGift = useMagicalGift;

/** Диалог выбора и применения Магического дара (все 14 даров). */
export async function openMagicalGiftDialog(actor) {
  if (!actor) return null;
  const cur = activeMagicalGift(actor);
  const eligible = isGiftEligible(actor);
  const buildGroup = (tier, title) => ({
    title,
    items: Object.values(MAGICAL_GIFTS).filter(g => g.tier === tier).map(g => ({
      key: g.key,
      name: g.name,
      sta: g.sta,
      dcLabel: g.dc ? `СЛ ${g.dc}` : "без броска",
      effect: g.effect,
      sideEffect: g.sideEffect,
      autoNote: g.autoNote || "",
      isOn: cur?.key === g.key,
      checked: cur?.key === g.key || (!cur && g.key === "calmAnimal")
    }))
  });
  const content = await renderTemplate("systems/vedmak/templates/dialog/chaos/magical-gift.hbs", {
    eligible,
    groups: [
      buildGroup("minor", "Мелкие дары · 1 Вын · Действие · без броска"),
      buildGroup("major", "Крупные дары · 2 Вын · Полный раунд · Сотворение СЛ 9")
    ]
  });

  const buttons = [
    {
      action: "set", label: cur ? "Сменить дар" : "Назначить дар", default: !cur,
      callback: (_e, btn) => ({ action: "set", key: btn.form.elements.gift.value })
    }
  ];
  if (cur) {
    buttons.unshift({
      action: "use", label: `Применить «${cur.name}» (${cur.sta} Вын)`, default: true,
      callback: () => ({ action: "use" })
    });
    buttons.push({ action: "clear", label: "Убрать дар", callback: () => ({ action: "clear" }) });
  }
  buttons.push({ action: "cancel", label: "Закрыть" });

  const res = await foundry.applications.api.DialogV2.wait({
    window: { title: `Магический дар: ${actor.name}` },
    classes: ["vedmak", "vedmak-dialog", "vd-tc-dlg"],
    position: { width: 580 },
    content,
    buttons,
    rejectClose: false
  });
  if (!res || res === "cancel") return null;
  if (res.action === "use") return useMagicalGift(actor);
  if (res.action === "clear") return setMagicalGift(actor, "");
  return setMagicalGift(actor, res.key);
}

/* -------------------------------------------------------------------------- */
/*  3. Некромантия и «Неупокоенные духи» (стр. 130–131)                       */
/* -------------------------------------------------------------------------- */

/**
 * Бросить по таблице «Неупокоенные духи» (накопительные эффекты 1..roll, стр. 130–131).
 * Автоматически вешает «Врата» на 24 часа и бросает число Призраков при выпадении «Охваченный призраками».
 */
export async function rollUnrestSpirits(actor, level = "novice", { forcedRoll = null, reason = "" } = {}) {
  if (!actor) return null;
  const tier = ["novice", "journeyman", "master"].includes(level) ? level : "novice";
  const roll = forcedRoll !== null ? Math.max(1, Math.min(10, Number(forcedRoll) || 1)) : (await new Roll("1d10").evaluate()).total;
  const entries = unrestSpiritsFor(tier, roll);
  const spawned = [];

  for (const e of entries) {
    if (e.key === "gateway") {
      const existing = actor.effects.find(ef => ef.flags?.[SYS]?.necroGateway);
      const data = {
        name: "Врата духов (некромантия)",
        img: GATE_IMG,
        transfer: false,
        description: UNREST_SPIRITS_EFFECTS.gateway.text,
        start: startNow(),
        duration: { value: 1440, units: "minutes", expiry: null, expired: false },
        flags: { [SYS]: { necroGateway: true } }
      };
      if (existing) await existing.update(data);
      else await actor.createEmbeddedDocuments("ActiveEffect", [data]);
    }
    if (e.spawn) {
      const count = e.countFormula === "1" ? 1 : (await new Roll(e.countFormula).evaluate()).total;
      spawned.push({ monster: e.spawn, count });
    }
  }

  const html = await renderTemplate("systems/vedmak/templates/dialog/chaos/unrest-card.hbs", {
    levelName: levelLabel("spell", tier),
    reason,
    roll,
    entries: entries.map(e => ({
      name: e.name,
      range: e.min === e.max ? String(e.min) : `${e.min}–${e.max}`,
      text: e.text
    })),
    hasSpawned: spawned.length > 0,
    spawned: spawned.map(sp => ({ actorUuid: actor.uuid, monster: sp.monster, count: sp.count }))
  });
  const card = await postCard(actor, `Неупокоенные духи (d10 = ${roll})`, html, { icon: "fa-solid fa-skull" });
  return { roll, tier, entries, spawned, card };
}

/* -------------------------------------------------------------------------- */
/*  4. Гоэтия: Истинные имена, 4 Ритуала, Люцифуг и Связывание (стр. 140–144) */
/* -------------------------------------------------------------------------- */

/**
 * Сгенерировать Истинное Имя Демона по таблице 6×10 («Том Хаоса», стр. 143).
 * Первые два слога — броски 1d6 и 1d10; третий — по велению сердца (или также случайный).
 */
export async function generateDemonTrueName({ third = "", deterministic = null } = {}) {
  const pick = async idx => {
    let d6, d10;
    if (deterministic?.[idx]) {
      [d10, d6] = deterministic[idx];
    } else {
      d10 = (await new Roll("1d10").evaluate()).total;
      d6 = (await new Roll("1d6").evaluate()).total;
    }
    const r = Math.max(1, Math.min(10, d10));
    const c = Math.max(1, Math.min(6, d6));
    return { d10: r, d6: c, syl: DEMON_NAME_TABLE[r - 1][c - 1] };
  };
  const s1 = await pick(0);
  const s2 = await pick(1);
  const s3 = third ? { d10: 0, d6: 0, syl: String(third).trim().toUpperCase() } : await pick(2);
  const raw = `${s1.syl}${s2.syl}${s3.syl}`;
  const formatted = raw.charAt(0) + raw.slice(1).toLowerCase();
  return { first: s1, second: s2, third: s3, syllables: [s1.syl, s2.syl, s3.syl], name: formatted };
}

/** Базовое значение Сопротивления магии (Воля + навык) у документа чудовища/демона. */
function actorResistMagicBase(doc) {
  const sk = doc?.system?.skills?.resistMagic;
  if (Number.isFinite(sk?.base) && sk.base > 0) return sk.base;
  const will = Number(doc?.system?.stats?.will?.effective ?? doc?.system?.stats?.will?.total ?? doc?.system?.stats?.will?.base ?? 0);
  const val = Number(sk?.total ?? sk?.value ?? 0);
  const sum = will + val;
  return sum > 0 ? sum : null;
}

/** Определить Сопротивление магии конкретного демона из данных пакта, привязанного актора или Бестиария (фолбэк 14). */
async function resolveDemonResistMagic(pact = null, demonLabel = "") {
  const direct = Number(pact?.resistMagic);
  if (Number.isFinite(direct) && direct > 0) return direct;
  if (pact?.demonUuid) {
    const bound = resolveActor(pact.demonUuid);
    const val = actorResistMagicBase(bound);
    if (val !== null) return val;
  }
  const cfg = pact?.demon ? GOETIA_DEMONS[pact.demon] : null;
  const names = [
    ...(cfg ? (pact.greater ? [cfg.greaterName, `${cfg.name} (великий)`, cfg.name] : [cfg.name]) : []),
    demonLabel
  ].filter(Boolean).map(normName);

  const matchActor = list => {
    for (const target of names) {
      const exact = list.find(a => normName(a.name) === target);
      if (exact) return exact;
    }
    for (const target of names) {
      const partial = list.find(a => normName(a.name).includes(target) || target.includes(normName(a.name)));
      if (partial) return partial;
    }
    return null;
  };

  const worldMonsters = game.actors?.filter(a => a.type === "monster") ?? [];
  const worldHit = matchActor(worldMonsters);
  if (worldHit) {
    const val = actorResistMagicBase(worldHit);
    if (val !== null) return val;
  }

  const pack = game.packs?.get("vedmak.bestiary");
  if (pack) {
    const idx = await pack.getIndex();
    const entry = matchActor(idx);
    if (entry) {
      const doc = await pack.getDocument(entry._id);
      const val = actorResistMagicBase(doc);
      if (val !== null) return val;
    }
  }
  return 14;
}

/** Записать связанного/несвязанного демона как ActiveEffect на акторе. */
export async function bindDemonPact(actor, { demonKey = "horned", greater = false, bound = true, trueName = "", bindTotal = 0, resistMagic = null, demonUuid = "" } = {}) {
  if (!actor) return null;
  const cfg = GOETIA_DEMONS[demonKey] ?? GOETIA_DEMONS.horned;
  const demonName = greater ? cfg.greaterName : cfg.name;
  const giftText = bound ? (greater ? cfg.greaterBound : cfg.bound) : (greater ? cfg.greaterUnbound : cfg.unbound);
  const title = `${bound ? "Связан" : "Сделка"}: ${demonName}${trueName ? ` (${trueName})` : ""}`;
  const rm = Number.isFinite(Number(resistMagic)) && Number(resistMagic) > 0
    ? Number(resistMagic)
    : await resolveDemonResistMagic({ demon: cfg.key, greater: !!greater, demonUuid }, demonName);
  const [eff] = await actor.createEmbeddedDocuments("ActiveEffect", [{
    name: title,
    img: GOETIA_IMG,
    transfer: false,
    description: `${giftText}${bound && bindTotal ? ` Исходная проверка Связывания: ${bindTotal}.` : ""}`,
    flags: {
      [SYS]: {
        goetiaPact: {
          demon: cfg.key, greater: !!greater, bound: !!bound,
          trueName: String(trueName ?? ""), bindTotal: Number(bindTotal) || 0,
          resistMagic: rm, ...(demonUuid ? { demonUuid } : {})
        }
      }
    }
  }]);
  return eff;
}

/** Снять демонический пакт (разрыв связи). */
export async function releaseDemonPact(actor, effectId) {
  const eff = actor?.effects?.get(effectId);
  if (!eff) return false;
  await eff.delete();
  return true;
}

/** Призвать токен демона Гоэтии из мира или Бестиария (`vedmak.bestiary`) на активную сцену. */
export async function spawnGoetiaDemon(caster, {
  demonKey = "horned", greater = false, trueName = "",
  disposition = CONST.TOKEN_DISPOSITIONS.HOSTILE, skipSpawn = false
} = {}) {
  const cfg = GOETIA_DEMONS[demonKey] ?? GOETIA_DEMONS.horned;
  const cand = GOETIA_BESTIARY_CANDIDATES[cfg.key] ?? GOETIA_BESTIARY_CANDIDATES.horned;
  const names = (greater ? cand.greater : cand.normal).map(normName);

  const findIn = list => {
    for (const target of names) {
      const exact = list.find(e => normName(e.name) === target);
      if (exact) return exact;
    }
    for (const target of names) {
      const partial = list.find(e => normName(e.name).includes(target));
      if (partial) return partial;
    }
    return null;
  };

  if (skipSpawn) return { spawned: false, needsGMButton: false, token: null, actorDoc: null };
  const worldMonsters = game.actors?.filter(a => a.type === "monster") ?? [];
  let actorDoc = findIn(worldMonsters);
  const canCreate = !!canvas?.scene
    && (game.user?.isGM || (game.user?.can?.("TOKEN_CREATE") && (!!actorDoc || game.user?.can?.("ACTOR_CREATE"))));
  if (!canCreate) {
    return {
      spawned: false, needsGMButton: true, token: null, actorDoc: null,
      reason: canvas?.scene ? "Недостаточно прав для создания токена — призвать может ведущий." : "Нет активной сцены."
    };
  }

  if (!actorDoc) {
    const pack = game.packs?.get("vedmak.bestiary");
    if (pack) {
      const idx = await pack.getIndex();
      const entry = findIn(idx);
      if (entry) {
        const src = await pack.getDocument(entry._id);
        actorDoc = await Actor.create(src.toObject());
      }
    }
  }
  if (!actorDoc) {
    return { spawned: false, needsGMButton: false, token: null, actorDoc: null, reason: `Демон «${greater ? cfg.greaterName : cfg.name}» не найден в Бестиарии.` };
  }

  const tok = caster ? (actorTokenDoc(caster, canvas.scene) ?? actorToken(caster)?.document ?? null) : null;
  const cx = tok ? tok.x : (canvas.scene.dimensions.sceneX + canvas.scene.dimensions.sceneWidth / 2);
  const cy = tok ? tok.y : (canvas.scene.dimensions.sceneY + canvas.scene.dimensions.sceneHeight / 2);
  const step = canvas.scene.grid?.size || 100;
  const tokenName = trueName ? `${actorDoc.name} (${trueName})` : actorDoc.name;
  const td = await actorDoc.getTokenDocument({
    x: Math.round(cx + step * 1.5),
    y: Math.round(cy),
    ...spawnPlacementFor(tok, canvas.scene),
    name: tokenName,
    disposition
  });
  const [created] = await canvas.scene.createEmbeddedDocuments("Token", [td.toObject()]);
  return { spawned: true, needsGMButton: false, token: created ?? null, actorDoc };
}

/** Выполнить один из 4 Ритуалов Гоэтии (стр. 142–144): проверка Вын, Энергии, компонентов и спавн демона. */
export async function performGoetiaRitual(actor, {
  ritualKey = "uncontrolled", demonKey = "horned", greater = false, trueName = "",
  helpers = 0, mod = 0, forcedSuccess = null, staCost = null,
  spendIngredients = true, skipSpawn = false, force = false
} = {}) {
  if (!actor) return null;
  const ritual = GOETIA_RITUALS[ritualKey];
  if (!ritual) return ui.notifications.warn("Неизвестный ритуал Гоэтии.");
  const demon = GOETIA_DEMONS[demonKey] ?? GOETIA_DEMONS.horned;
  const h = Math.max(0, Math.min(4, Number(helpers) || 0));
  const baseDc = greater ? ritual.greaterDc : ritual.dc;
  const dc = Math.max(0, baseDc - h);

  // Проверка Энергии (vigor) и Выносливости (staCost)
  const cost = staCost !== null && staCost !== undefined
    ? Math.max(0, Number(staCost) || 0)
    : (Number(ritual.sta) > 0 ? Number(ritual.sta) : (GOETIA_DEFAULT_STA[ritualKey] ?? 3));
  const vigor = Math.max(0, Number(actor.system.derived?.vigor ?? 0));
  if (cost > 0 && vigor <= 0 && !force && forcedSuccess === null) {
    ui.notifications.warn(`${actor.name}: Энергия равна 0 — невозможно провести ритуал «${ritual.name}».`);
    return null;
  }
  const sta = Number(actor.system.sta?.value ?? 0);
  if (cost > 0 && sta < cost) {
    ui.notifications.warn(`${actor.name}: не хватает Вын для ритуала «${ritual.name}» (${sta} из ${cost}).`);
    return null;
  }
  const { used } = vigorUsed(actor);
  const overload = cost > 0 ? Math.max(0, (used + cost) - Math.max(vigor, used)) : 0;
  const ritualNotes = [];
  if (cost > 0 || overload > 0) {
    const staAfter = Math.max(0, sta - cost);
    const hpRes = await deductActorHp(actor, overload * 5, {
      patch: { "system.sta.value": staAfter },
      updateOptions: { vedmakVoluntaryStaSpend: true }
    });
    if (cost > 0) await addVigorUsed(actor, cost);
    if (staAfter <= 0) await actor.toggleStatusEffect("disoriented", { active: true });
    ritualNotes.push(`Потрачено ${cost} Вын (Энергия ${vigor}).`);
    if (overload > 0) {
      const absNote = hpRes.absorbed > 0 ? ` (поглощено врем. ПЗ: ${hpRes.absorbed})` : "";
      ritualNotes.push(`Перегрузка Энергии на ${overload}: −${overload * 5} ПЗ${absNote}.`);
    }
  }

  // Мягкая проверка и списание компонентов (не блокирует ритуал при отсутствии в сумке)
  let ingredientsResult = null;
  if (spendIngredients && ritual.components) {
    ingredientsResult = await spendRitualIngredients(actor, ritual.components);
    if (ingredientsResult.spent.length) {
      ritualNotes.push(`Списаны компоненты: ${ingredientsResult.spent.map(x => `${x.name} ×${x.quantity}`).join(", ")}.`);
    }
    if (ingredientsResult.missing.length) {
      ritualNotes.push(`Не найдено в сумке (на усмотрение ведущего): ${ingredientsResult.missing.map(x => `${x.name} (${x.spent}/${x.need})`).join(", ")}.`);
    }
  }

  const will = actor.system.stats.will;
  const skill = actor.system.skills.ritualCrafting;
  const parts = [
    { label: will.label, value: will.effective, always: true },
    { label: SKILLS.ritualCrafting.label, value: skill.total, always: true }
  ];
  const sum = will.effective + skill.total + skill.penalty;
  if (skill.penalty) parts.push({ label: "Ранения и скованность", value: skill.penalty });
  if (skill.base !== Math.max(0, sum)) parts.push({ label: "Ранения (множитель)", value: skill.base - sum });
  parts.push(...statusRollMods(actor, "skill", { skill: "ritualCrafting" }));
  if (mod) parts.push({ label: "Модификатор", value: mod });

  let check = null;
  let success = false;
  if (forcedSuccess === null) {
    check = await performCheck({
      actor, title: `Гоэтия: ${ritual.name}`,
      subtitle: `${greater ? demon.greaterName : demon.name}${trueName ? ` · Имя: ${trueName}` : ""} · СЛ ${dc}`,
      parts, dc, toChat: true
    });
    success = !!check.success;
  } else {
    success = !!forcedSuccess;
    check = { total: success ? dc + 2 : dc - 2, success, fumble: false };
  }

  let createdEffect = null;
  let spawnedDemon = null;
  let finalName = "";
  const demonLabel = greater ? demon.greaterName : demon.name;
  const giftText = greater ? demon.greaterBound : demon.bound;

  if (ritualKey === "naming") {
    finalName = trueName || (await generateDemonTrueName()).name;
    if (!success) {
      const [eff] = await actor.createEmbeddedDocuments("ActiveEffect", [{
        name: `Метка Люцифуга (${finalName})`,
        img: LUCIFUGE_IMG,
        transfer: false,
        description: `Провал Ритуала Именования: имя «${finalName}» выжжено на коже. Демон всегда знает, где вы, и может явиться на своих условиях.`,
        flags: { [SYS]: { lucifuge: { trueName: finalName, demon: demon.key } } }
      }]);
      createdEffect = eff;
    }
  } else if (ritualKey === "binding" && success) {
    createdEffect = await bindDemonPact(actor, {
      demonKey: demon.key, greater, bound: true, trueName, bindTotal: check.total
    });
  } else if ((ritualKey === "controlled" || ritualKey === "uncontrolled") && success) {
    spawnedDemon = await spawnGoetiaDemon(actor, {
      demonKey: demon.key,
      greater,
      trueName,
      disposition: ritualKey === "uncontrolled" ? CONST.TOKEN_DISPOSITIONS.HOSTILE : CONST.TOKEN_DISPOSITIONS.NEUTRAL,
      skipSpawn
    });
    if (spawnedDemon.spawned) {
      ritualNotes.push(`Призван на сцену: ${spawnedDemon.actorDoc.name}${trueName ? ` (${trueName})` : ""}.`);
    } else if (spawnedDemon.reason) {
      ritualNotes.push(spawnedDemon.reason);
    }
  }

  const cardBody = await renderTemplate("systems/vedmak/templates/dialog/chaos/goetia-ritual-card.hbs", {
    level: ritual.level,
    prep: ritual.prep,
    dc,
    helpers: h,
    total: check.total,
    components: ritual.components,
    finalName,
    demonLabel,
    giftText,
    actorUuid: actor.uuid,
    effectId: createdEffect?.id ?? "",
    offering: demon.offering,
    unboundText: greater ? demon.greaterUnbound : demon.unbound,
    isNamingSuccess: ritualKey === "naming" && success,
    isNamingFail: ritualKey === "naming" && !success,
    isBindingSuccess: ritualKey === "binding" && success,
    isControlledSuccess: ritualKey === "controlled" && success,
    isUncontrolledSuccess: ritualKey === "uncontrolled" && success,
    isUncontrolledFail: ritualKey === "uncontrolled" && !success
  });

  const notesHtml = ritualNotes.map(n => `<p class="dim">${esc(n)}</p>`).join("");
  const gmSpawnHtml = spawnedDemon?.needsGMButton
    ? `<div class="vd-tc-chat-acts"><button type="button" class="vd-tc-chat-btn vd-gm-only" data-vedmak="goetiaSpawnDemon" data-actor="${esc(actor.uuid)}" data-demon="${esc(demon.key)}" data-greater="${greater ? "1" : "0"}" data-true-name="${esc(trueName)}" data-hostile="${ritualKey === "uncontrolled" ? "1" : "0"}"><i class="fa-solid fa-skull"></i> Призвать демона на сцену (ГМ)</button></div>`
    : "";

  await postCard(actor, `Гоэтия: ${ritual.name} — ${success ? "Успех" : "Провал"}`, `${cardBody}${notesHtml}${gmSpawnHtml}`, { icon: "fa-solid fa-pentagram" });

  return { ritual, success, check, effect: createdEffect, staSpent: cost, overload, ingredients: ingredientsResult, spawn: spawnedDemon };
}

/** Интерактивное окно «Тёмные искусства: Гоэтия и Некромантия». */
export async function openGoetiaDialog(actor) {
  if (!actor) return null;
  const pacts = activeGoetiaPacts(actor);
  const luc = activeLucifuge(actor);
  const gate = hasNecroGateway(actor);
  const initialGen = await generateDemonTrueName();

  const r0 = GOETIA_RITUALS.uncontrolled;
  const d0 = GOETIA_DEMONS.horned;
  const content = await renderTemplate("systems/vedmak/templates/dialog/chaos/goetia.hbs", {
    initialName: initialGen.name,
    genMeta: `${initialGen.first.syl} (${initialGen.first.d10}/${initialGen.first.d6}) · ${initialGen.second.syl} (${initialGen.second.d10}/${initialGen.second.d6}) · 3-й слог:`,
    syllables: DEMON_SYLLABLES.map(s => ({ syl: s, selected: s === initialGen.third.syl })),
    rituals: Object.values(GOETIA_RITUALS).map(r => ({
      key: r.key,
      label: `${r.name} · СЛ ${r.dc}${r.greaterDc !== r.dc ? `/${r.greaterDc}` : ""}`
    })),
    demons: Object.values(GOETIA_DEMONS).map(d => ({ key: d.key, name: d.name })),
    r0,
    d0,
    lucifuge: luc,
    pacts: pacts.map(p => ({
      id: p.id,
      demonName: p.demonName,
      trueName: p.trueName,
      statusText: p.bound ? `связан (СЛ ${p.bindTotal || "—"})` : "сделка",
      giftText: p.giftText
    })),
    gate,
    isGM: Boolean(game.user?.isGM)
  });

  let s1 = initialGen.first, s2 = initialGen.second;
  return foundry.applications.api.DialogV2.wait({
    window: { title: `Тёмные искусства: ${actor.name}` },
    classes: ["vedmak", "vedmak-dialog", "vd-tc-dlg"],
    position: { width: 580 },
    content,
    render: (_ev, dlg) => {
      const root = dlg.element;
      const nameEl = root.querySelector("[data-gen-name]");
      const metaEl = root.querySelector("[data-gen-meta]");
      const sylSel = root.querySelector('[name="thirdSyl"]');
      const trueInput = root.querySelector('[name="trueName"]');
      const infoEl = root.querySelector("[data-goetia-info]");
      const rSel = root.querySelector('[name="ritualKey"]');
      const dSel = root.querySelector('[name="demonKey"]');
      const syncInfo = () => {
        const r = GOETIA_RITUALS[rSel?.value] ?? GOETIA_RITUALS.uncontrolled;
        const d = GOETIA_DEMONS[dSel?.value] ?? GOETIA_DEMONS.horned;
        if (infoEl) infoEl.innerHTML = `<b>${esc(r.level)} · ${esc(r.prep)}:</b> ${esc(r.components)}. <b>${esc(d.name)}:</b> ${esc(d.wants)}`;
      };
      rSel?.addEventListener("change", syncInfo);
      dSel?.addEventListener("change", syncInfo);
      const syncName = () => {
        const raw = `${s1.syl}${s2.syl}${sylSel.value}`;
        const formatted = raw.charAt(0) + raw.slice(1).toLowerCase();
        nameEl.textContent = formatted;
        trueInput.value = formatted;
        metaEl.textContent = `${s1.syl} (${s1.d10}/${s1.d6}) · ${s2.syl} (${s2.d10}/${s2.d6}) · 3-й слог:`;
      };
      sylSel?.addEventListener("change", syncName);
      root.querySelector("[data-gen-roll]")?.addEventListener("click", async () => {
        const g = await generateDemonTrueName();
        s1 = g.first; s2 = g.second;
        sylSel.value = g.third.syl;
        syncName();
      });
      let busy = false;
      const submitBtns = [
        root.querySelector("[data-run-ritual]"),
        root.querySelector("[data-quick-bind]"),
        root.querySelector("[data-roll-unrest]")
      ].filter(Boolean);
      const runGuarded = fn => async () => {
        if (busy) return;
        busy = true;
        for (const b of submitBtns) b.disabled = true;
        try {
          await fn();
        } finally {
          busy = false;
          for (const b of submitBtns) b.disabled = false;
        }
      };
      root.querySelector("[data-run-ritual]")?.addEventListener("click", runGuarded(async () => {
        const f = root.querySelector("form").elements;
        await performGoetiaRitual(actor, {
          ritualKey: f.ritualKey.value,
          demonKey: f.demonKey.value,
          greater: !!f.greater.checked,
          trueName: f.trueName.value.trim(),
          helpers: Number(f.helpers.value) || 0,
          mod: Number(f.mod.value) || 0
        });
        dlg.close();
      }));
      root.querySelector("[data-quick-bind]")?.addEventListener("click", runGuarded(async () => {
        if (!game.user?.isGM) return;
        const f = root.querySelector("form").elements;
        await bindDemonPact(actor, {
          demonKey: f.demonKey.value,
          greater: !!f.greater.checked,
          bound: true,
          trueName: f.trueName.value.trim(),
          bindTotal: 20
        });
        ui.notifications.info("Связь с демоном добавлена на лист.");
        dlg.close();
      }));
      root.querySelector("[data-roll-unrest]")?.addEventListener("click", runGuarded(async () => {
        const lvl = root.querySelector('[name="necroLevel"]')?.value ?? "novice";
        await rollUnrestSpirits(actor, lvl, { reason: "ручной бросок" });
        dlg.close();
      }));
      for (const btn of root.querySelectorAll("[data-pact-release]")) {
        btn.addEventListener("click", async () => {
          if (btn.disabled) return;
          btn.disabled = true;
          try {
            await releaseDemonPact(actor, btn.dataset.pactRelease);
            btn.closest(".vd-tc-pact")?.remove();
          } catch (err) {
            btn.disabled = false;
            throw err;
          }
        });
      }
    },
    buttons: [{ action: "close", label: "Закрыть", default: true }],
    rejectClose: false
  });
}

/* -------------------------------------------------------------------------- */
/*  5. Хуки побочных эффектов Магических даров и кнопки чата                  */
/* -------------------------------------------------------------------------- */

/** Призвать Призраков / Покаянника из Бестиария по кнопке карточки «Неупокоенные духи» (только GM). */
async function spawnUnrestMonsters(message, button) {
  if (!game.user.isGM) return ui.notifications.warn("Призвать чудовищ на сцену может только ведущий.");
  if (!canvas?.scene) return ui.notifications.warn("Нет активной сцены.");
  const monsterName = button.dataset.monster || "Призрак";
  const count = Math.max(1, Math.min(10, Number(button.dataset.count) || 1));
  const caster = resolveActor(button.dataset.actor);
  const tok = caster ? (actorTokenDoc(caster, canvas.scene) ?? actorToken(caster)?.document ?? null) : null;
  const cx = tok ? tok.x : (canvas.scene.dimensions.sceneX + canvas.scene.dimensions.sceneWidth / 2);
  const cy = tok ? tok.y : (canvas.scene.dimensions.sceneY + canvas.scene.dimensions.sceneHeight / 2);
  const step = canvas.scene.grid?.size || 100;
  const placement = spawnPlacementFor(tok, canvas.scene);

  let actorDoc = game.actors.find(a => a.type === "monster" && normName(a.name) === normName(monsterName));
  if (!actorDoc) {
    const pack = game.packs.get("vedmak.bestiary");
    if (pack) {
      const idx = await pack.getIndex();
      const entry = idx.find(e => normName(e.name) === normName(monsterName))
        ?? idx.find(e => normName(e.name).includes(normName(monsterName)));
      if (entry) {
        const src = await pack.getDocument(entry._id);
        actorDoc = await Actor.create(src.toObject());
      }
    }
  }
  if (!actorDoc) return ui.notifications.warn(`В Бестиарии не найдено чудовище «${monsterName}».`);

  const docs = [];
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count;
    const td = await actorDoc.getTokenDocument({
      x: Math.round(cx + Math.cos(angle) * step * 1.5),
      y: Math.round(cy + Math.sin(angle) * step * 1.5),
      ...placement,
      disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE
    });
    docs.push(td.toObject());
  }
  await canvas.scene.createEmbeddedDocuments("Token", docs);
  ui.notifications.info(`Призвано на сцену: ${actorDoc.name} ×${count}.`);
}

/** Тайная проверка разрыва Связывания демона (раз в 2 недели, стр. 144, только GM). */
async function goetiaBreakCheck(message, button) {
  if (!game.user.isGM) return ui.notifications.warn("Тайную проверку разрыва делает ведущий.");
  const actor = button.dataset.actor ? resolveActor(button.dataset.actor) : null;
  const demon = button.dataset.demon || "Демон";
  let effect = button.dataset.effect && actor ? actor.effects.get(button.dataset.effect) : null;
  if (!effect && actor) {
    effect = actor.effects.find(e => {
      const p = e.flags?.[SYS]?.goetiaPact;
      if (!p?.bound) return false;
      const cfg = GOETIA_DEMONS[p.demon];
      const label = cfg ? (p.greater ? cfg.greaterName : cfg.name) : "";
      return !demon || normName(label) === normName(demon) || normName(e.name).includes(normName(demon));
    }) ?? null;
  }
  const pact = effect?.flags?.[SYS]?.goetiaPact ?? null;
  const dc = Number(button.dataset.dc) || Number(pact?.bindTotal) || 20;
  const bonus = await resolveDemonResistMagic(pact, demon);
  const d10 = await rollD10();
  const total = d10.fumble
    ? Math.max(Math.min(bonus, 0), bonus - d10.fumbleValue)
    : bonus + d10.rollValue;
  const broken = total > dc;
  let removed = false;
  if (broken && actor && effect) {
    removed = await releaseDemonPact(actor, effect.id);
  }
  const removedNote = broken
    ? (removed ? ` Пакт «${esc(effect.name)}» снят с актора ${esc(actor.name)}.` : "")
    : "";
  const rollNote = d10.fumble
    ? `− ${d10.fumbleValue} (крит. провал 1)`
    : `+ d10 ${d10.rollValue}${d10.crit ? " (крит!)" : ""}`;
  await ChatMessage.create({
    whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    content: `<div class="vedmak-card"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-link-slash"></i></span><div class="card-ident"><span class="card-name">Разрыв Связывания: ${esc(demon)}</span><span class="card-sub">Гоэтия · сопротивление магии</span></div></header>`
      + `<div class="card-body"><p>Сопротивление магии (${bonus} ${rollNote} = <b>${total}</b>) против Связывания <b>${dc}</b>: `
      + `${broken ? `<b>СВЯЗЬ РАЗОРВАНА!</b> Демон свободен и может нанести удар в удобный момент.${removedNote}` : "<b>Демон не смог разорвать связь.</b>"}</p></div></div>`,
    rolls: d10.rolls
  });
}

export async function handleChaosGiftEffect(effect) {
  const actor = effect.parent;
  if (!(actor instanceof Actor)) return;
  // Выполняем на одном клиенте (активный GM, или владелец если GM не в сети)
  const activeGM = game.users.activeGM;
  if (activeGM ? !activeGM.isSelf : !actor.isOwner) return;
  const gift = activeMagicalGift(actor);
  if (!gift) return;
  const statuses = effect.statuses;
  if (!statuses?.size) return;

  // «Обнаружение Яда»: Отравление или Опьянение → дополнительно Тошнота
  if (gift.key === "detectPoison" && (statuses.has("poisoned") || statuses.has("intoxicated")) && !actor.statuses.has("nauseated")) {
    await actor.toggleStatusEffect("nauseated", { active: true });
    await postCard(actor, "Побочный эффект: Обнаружение Яда",
      `<p><b>${esc(actor.name)}</b> получает <b>Тошноту</b> вместе с отравлением/опьянением.</p>`,
      { icon: "fa-solid fa-flask" });
  }
  // «Геокинезис»: вместо «Ошеломления» → «Дезориентация» на 1 раунд
  if (gift.key === "geokinesis" && statuses.has("staggered")) {
    if (!actor.effects.has(effect.id)) return;
    await effect.delete();
    await applyStatus(actor, "disoriented", "1");
    await postCard(actor, "Побочный эффект: Геокинезис",
      `<p>Вместо Ошеломления <b>${esc(actor.name)}</b> получает <b>Дезориентацию</b> на 1 раунд.</p>`,
      { icon: "fa-solid fa-mountain" });
  }
  // «Аэрокинез»: при «Сбит с ног» Выносливость падает до 10 (если была выше 10)
  if (gift.key === "aerokinesis" && statuses.has("prone") && (actor.system.sta?.value ?? 0) > 10) {
    await actor.update({ "system.sta.value": 10 }, { vedmakNoSirenHeal: true });
    await postCard(actor, "Побочный эффект: Аэрокинез",
      `<p><b>${esc(actor.name)}</b> сбит с ног — Выносливость резко падает до <b>10</b>.</p>`,
      { icon: "fa-solid fa-wind" });
  }
}

/** Кнопка чата ГМа: призвать токен демона Гоэтии на активную сцену. */
async function goetiaSpawnDemonAction(_message, button) {
  if (!game.user.isGM) return ui.notifications.warn("Призвать демона на сцену может только ведущий.");
  const caster = button.dataset.actor ? resolveActor(button.dataset.actor) : null;
  const res = await spawnGoetiaDemon(caster, {
    demonKey: button.dataset.demon || "horned",
    greater: button.dataset.greater === "1",
    trueName: button.dataset.trueName || "",
    disposition: button.dataset.hostile === "1" ? CONST.TOKEN_DISPOSITIONS.HOSTILE : CONST.TOKEN_DISPOSITIONS.NEUTRAL
  });
  if (res.spawned) ui.notifications.info(`Призван на сцену: ${res.actorDoc.name}.`);
  else if (res.reason) ui.notifications.warn(res.reason);
}

/** Кнопка чата Магического дара: спасбросок выбранной цели (Сопротивление магии / Храбрость / Атлетика) с наложением статуса при провале. */
async function chaosGiftSaveAction(_message, button) {
  const target = canvas?.tokens?.controlled?.[0]?.actor ?? game.user?.character;
  if (!target) return ui.notifications.warn("Выделите токен цели для проверки.");
  if (!target.isOwner && !game.user?.isGM) return ui.notifications.warn(`Проверку за «${target.name}» делает владелец или ведущий.`);
  const skill = button.dataset.skill || "resistMagic";
  const dc = Math.max(1, Number(button.dataset.dc) || 12);
  const label = button.dataset.label || "Магический дар";
  const statuses = String(button.dataset.status || "").split(",").map(s => s.trim()).filter(Boolean);
  const parts = buildSkillParts(target, skill);
  const check = await performCheck({
    actor: target,
    title: `${label}: ${SKILLS[skill]?.label ?? skill}`,
    subtitle: `СЛ ${dc}`,
    parts,
    dc,
    toChat: true
  });
  if (!check?.success && statuses.length) {
    for (const st of statuses) {
      await target.toggleStatusEffect(st, { active: true });
      if (st === "frightened") {
        const eff = fearEffect(target);
        if (eff) {
          const patch = { "flags.vedmak.fearDc": dc };
          if (button.dataset.source) patch["flags.vedmak.fearSource"] = button.dataset.source;
          await eff.update(patch);
        }
      }
    }
    const stNames = statuses.map(s => CONFIG.statusEffects.find(e => e.id === s)?.name ?? s).join(", ");
    ui.notifications.info(`${target.name}: провал проверки — наложено «${stNames}».`);
  }
}

/** Кнопка чата Магического дара: наложить статус (Горение / Замораживание / Ошеломление / Слепота) на выделенную цель. */
async function chaosGiftApplyStatusAction(_message, button) {
  const target = canvas?.tokens?.controlled?.[0]?.actor ?? [...(game.user?.targets ?? [])][0]?.actor ?? null;
  if (!target) return ui.notifications.warn("Выделите или возьмите в цель токен существа.");
  if (!target.isOwner && !game.user?.isGM) return ui.notifications.warn(`Наложить эффект на «${target.name}» может владелец или ведущий.`);
  const status = button.dataset.status || "";
  if (!status) return;
  const srcActor = button.dataset.source ? resolveActor(button.dataset.source) : null;
  if (status === "burning" && srcActor && srcActor === target) {
    return ui.notifications.warn("Пирокинез не может поразить самого заклинателя.");
  }
  await applyStatus(target, status, button.dataset.rounds || "");
  const stLabel = CONFIG.statusEffects.find(e => e.id === status)?.name ?? status;
  ui.notifications.info(`${button.dataset.label || "Магический дар"}: на «${target.name}» наложено «${stLabel}».`);
}

let chaosChatActionsRegistered = false;
function registerChaosChatActions() {
  if (chaosChatActionsRegistered) return;
  chaosChatActionsRegistered = true;
  registerChatAction("chaosSpawnGhost", spawnUnrestMonsters);
  registerChatAction("goetiaBreakCheck", goetiaBreakCheck);
  registerChatAction("goetiaSpawnDemon", goetiaSpawnDemonAction);
  registerChatAction("chaosGiftSave", chaosGiftSaveAction);
  registerChatAction("chaosGiftApplyStatus", chaosGiftApplyStatusAction);
}
registerChaosChatActions();

let chaosHandlersRegistered = false;
/** Зарегистрировать хуки побочных эффектов Магических даров и кнопки чата. */
export function registerChaosHandlers({ skipEffectHook = false } = {}) {
  registerChaosChatActions();
  if (chaosHandlersRegistered) return;
  chaosHandlersRegistered = true;
  if (!skipEffectHook) Hooks.on("createActiveEffect", handleChaosGiftEffect);
}
