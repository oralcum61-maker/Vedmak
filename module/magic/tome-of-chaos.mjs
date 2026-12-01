// «Том Хаоса»: Лей-линии (стр. 8–9), 14 Магических даров (стр. 74–75),
// Некромантия и «Неупокоенные духи» (стр. 130–131), Гоэтия: Истинные имена, 4 ритуала и пакты (стр. 140–144).

import {
  LEY_LINE_DC, LEY_LINES, MAGICAL_GIFTS,
  UNREST_SPIRITS_EFFECTS, unrestSpiritsFor, DEMON_NAME_TABLE, DEMON_SYLLABLES,
  GOETIA_DEMONS, GOETIA_RITUALS,
  activeLeyLine, leyDrainPenalty, leyLineVigorDelta, earthLeyDcBump,
  giftByName, activeMagicalGift, hasGiftKey, isGiftEligible,
  isNecromancySpell, hasNecroGateway, activeGoetiaPacts, boundHornedFloor, activeLucifuge
} from "../config/tome-of-chaos.mjs";
import { ELEMENTAL_FUMBLE, levelLabel } from "../config/magic.mjs";
import { SKILLS } from "../config/skills.mjs";
import { performCheck } from "../dice/check.mjs";
import { statusRollMods } from "../combat/statuses.mjs";
import { combatantFor, resolveActor, actorToken } from "../combat/common.mjs";
import { registerChatAction } from "../combat/chat.mjs";
import { postCard, normName } from "../util.mjs";

export {
  activeLeyLine, leyDrainPenalty, leyLineVigorDelta, earthLeyDcBump,
  giftByName, activeMagicalGift, hasGiftKey, isGiftEligible,
  isNecromancySpell, hasNecroGateway, activeGoetiaPacts, boundHornedFloor, activeLucifuge
};

const SYS = "vedmak";
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const LEY_IMG = "icons/magic/symbols/runes-star-pentagon-blue.webp";
const GATE_IMG = "icons/magic/death/skull-energy-light-purple.webp";
const GOETIA_IMG = "icons/magic/symbols/pentagram-red-black.webp";
const LUCIFUGE_IMG = "icons/magic/fire/flame-burning-hand-orange.webp";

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
      duration: { value: 360, units: "minutes", expiry: null },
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
  const cards = Object.values(LEY_LINES).map(l => {
    const dc = l.key === "earth" ? LEY_LINE_DC + bump : LEY_LINE_DC;
    return `<label class="vd-tc-choice${cur?.element === l.key ? " is-on" : ""}" style="--tc-accent:${l.color}">
      <input type="radio" name="element" value="${l.key}" ${cur?.element === l.key || (!cur && l.key === "earth") ? "checked" : ""}>
      <span class="vd-tc-sigil"><img src="${l.glyph}" alt=""></span>
      <span class="vd-tc-choice-body">
        <b>${esc(l.label)} <span class="dim">· СЛ ${dc}</span></b>
        <small>${esc(l.bonus)}</small>
        <small class="dim">Откат: ${esc(l.penalty)}</small>
      </span>
    </label>`;
  }).join("");
  const statusLine = cur
    ? `<p class="vd-tc-banner">Подключён к Лей-линии: <b>${esc(cur.cfg.label)}</b>.</p>`
    : `<p class="dim">Сейчас персонаж не подключён к Лей-линии. Подключение требует действия и проверки Сотворения заклинаний СЛ ${LEY_LINE_DC}.</p>`;
  const drainLine = drain
    ? `<p class="vd-tc-warn">Активен откат смешанной Лей-линии: <b>−${drain} Энергии</b> (6 ч).</p>`
    : "";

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
    content: `<div class="vd-tc-form">${statusLine}${drainLine}
      <div class="vd-tc-list">${cards}</div>
      <div class="vd-tc-inline">
        <label class="vd-tc-num">Модификатор <input type="number" name="mod" value="0" step="1"></label>
        <span class="vd-tc-grow"></span>
        ${game.user.isGM ? `<label class="vd-tc-chk"><input type="checkbox" name="force"><span>Игнорировать ограничение профессии</span></label>` : ""}
      </div>
    </div>`,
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

/**
 * Применить активный Магический дар (стр. 74–75):
 * - Мелкий: 1 Вын, действие, без броска Сотворения.
 * - Крупный: 2 Вын, полный раунд, проверка Сотворения заклинаний СЛ 9.
 */
export async function useMagicalGift(actor, { mod = 0 } = {}) {
  if (!actor) return null;
  const gift = activeMagicalGift(actor);
  if (!gift) {
    ui.notifications.warn(`${actor.name}: Магический дар не выбран.`);
    return null;
  }
  const vigor = actor.system.derived?.vigor ?? 0;
  if (vigor < gift.sta) {
    ui.notifications.warn(`${actor.name}: Энергия (${vigor}) ниже стоимости дара (${gift.sta} Вын) — возможно, мешает двимерит.`);
    return null;
  }
  const sta = actor.system.sta?.value ?? 0;
  if (sta < gift.sta) {
    ui.notifications.warn(`${actor.name}: не хватает Вын (${sta} из ${gift.sta}).`);
    return null;
  }

  // Списываем Выносливость и отмечаем Энергию за раунд
  const staAfter = sta - gift.sta;
  await actor.update({ "system.sta.value": staAfter });
  const combatant = combatantFor(actor);
  if (combatant) {
    const flag = combatant.getFlag(SYS, "vigor") ?? {};
    const used = flag.round === game.combat.round ? (flag.used ?? 0) : 0;
    await combatant.setFlag(SYS, "vigor", { round: game.combat.round, used: used + gift.sta });
  }
  if (staAfter <= 0) await actor.toggleStatusEffect("disoriented", { active: true });

  let check = null;
  let success = true;
  if (gift.dc !== null) {
    const parts = spellCastParts(actor);
    if (mod) parts.push({ label: "Модификатор", value: mod });
    check = await performCheck({
      actor, title: `Дар: ${gift.name}`,
      subtitle: `Крупный магический дар · ${gift.sta} Вын · СЛ ${gift.dc}`,
      parts, dc: gift.dc, toChat: true
    });
    success = !!check.success;
    if (check.fumble && check.fumbleValue) {
      await actor.update({ "system.hp.value": actor.system.hp.value - check.fumbleValue });
    }
  }

  const tierLabel = gift.tier === "minor" ? "Мелкий дар (без броска)" : `Крупный дар (СЛ ${gift.dc})`;
  const outcome = gift.dc === null
    ? `<p><b>Сработал</b> (${gift.action}, −${gift.sta} Вын).</p>`
    : success
      ? `<p><b>Успех</b> (итог ${check.total} против СЛ ${gift.dc}, −${gift.sta} Вын).</p>`
      : `<p><b>Провал</b> (итог ${check.total} против СЛ ${gift.dc}, −${gift.sta} Вын)${check.fumble ? ` — критический провал: −${check.fumbleValue} ПЗ.` : "."}</p>`;

  await postCard(actor, `Магический дар: ${gift.name}`,
    `<p class="dim">${esc(tierLabel)}</p>${outcome}`
    + `<p>${esc(gift.effect)}</p>`
    + `<p class="dim"><b>Побочный эффект дара:</b> ${esc(gift.sideEffect)}</p>`,
    { icon: "fa-solid fa-sparkles" });

  return { gift, success, check, staAfter };
}

/** Диалог выбора и применения Магического дара (все 14 даров). */
export async function openMagicalGiftDialog(actor) {
  if (!actor) return null;
  const cur = activeMagicalGift(actor);
  const eligible = isGiftEligible(actor);
  const group = (tier, title) => {
    const list = Object.values(MAGICAL_GIFTS).filter(g => g.tier === tier).map(g => `
      <label class="vd-tc-choice${cur?.key === g.key ? " is-on" : ""}">
        <input type="radio" name="gift" value="${g.key}" ${cur?.key === g.key || (!cur && g.key === "calmAnimal") ? "checked" : ""}>
        <span class="vd-tc-choice-body">
          <b>${esc(g.name)} <span class="dim">· ${g.sta} Вын · ${g.dc ? `СЛ ${g.dc}` : "без броска"}</span></b>
          <small>${esc(g.effect)}</small>
          <small class="dim">Побочный: ${esc(g.sideEffect)}</small>
          ${g.autoNote ? `<span class="vd-tc-badge">${esc(g.autoNote)}</span>` : ""}
        </span>
      </label>`).join("");
    return `<div class="vd-tc-sec"><div class="vd-tc-sec-title">${title}</div><div class="vd-tc-list">${list}</div></div>`;
  };
  const warn = !eligible
    ? `<p class="vd-tc-warn">По правилам «Тома Хаоса» (стр. 74) маги, жрецы, друиды, ведьмаки и неспособные к магии расы не берут Магический дар, но ведущий может сделать исключение.</p>`
    : `<p class="dim">Магически одарённый персонаж получает <b>Энергию 2</b> (только для дара), но не может учить обычные заклинания и использовать фокус.</p>`;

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
    content: `<div class="vd-tc-form">${warn}${group("minor", "Мелкие дары · 1 Вын · Действие · без броска")}${group("major", "Крупные дары · 2 Вын · Полный раунд · Сотворение СЛ 9")}</div>`,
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
        duration: { value: 1440, units: "minutes", expiry: null },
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

  const listHtml = entries.map(e => `<li><b>${esc(e.name)} (${e.min === e.max ? e.min : `${e.min}–${e.max}`}):</b> ${esc(e.text)}</li>`).join("");
  const spawnBtns = spawned.map(sp => `<button type="button" class="vd-tc-chat-btn" data-vedmak="chaosSpawnGhost" `
    + `data-actor="${esc(actor.uuid)}" data-monster="${esc(sp.monster)}" data-count="${sp.count}">`
    + `<i class="fa-solid fa-ghost"></i> Призвать на сцену: ${esc(sp.monster)} ×${sp.count}</button>`).join("");

  const html = `<p class="dim">Некромантия · уровень «${esc(levelLabel("spell", tier))}»${reason ? ` · ${esc(reason)}` : ""} · бросок <b>d10 = ${roll}</b> (эффекты накапливаются)</p>`
    + `<ul class="vd-tc-ul">${listHtml}</ul>`
    + (spawnBtns ? `<div class="vd-tc-chat-acts">${spawnBtns}</div>` : "");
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

/** Записать связанного/несвязанного демона как ActiveEffect на акторе. */
export async function bindDemonPact(actor, { demonKey = "horned", greater = false, bound = true, trueName = "", bindTotal = 0 } = {}) {
  if (!actor) return null;
  const cfg = GOETIA_DEMONS[demonKey] ?? GOETIA_DEMONS.horned;
  const demonName = greater ? cfg.greaterName : cfg.name;
  const giftText = bound ? (greater ? cfg.greaterBound : cfg.bound) : (greater ? cfg.greaterUnbound : cfg.unbound);
  const title = `${bound ? "Связан" : "Сделка"}: ${demonName}${trueName ? ` (${trueName})` : ""}`;
  const [eff] = await actor.createEmbeddedDocuments("ActiveEffect", [{
    name: title,
    img: GOETIA_IMG,
    transfer: false,
    description: `${giftText}${bound && bindTotal ? ` Исходная проверка Связывания: ${bindTotal}.` : ""}`,
    flags: { [SYS]: { goetiaPact: { demon: cfg.key, greater: !!greater, bound: !!bound, trueName: String(trueName ?? ""), bindTotal: Number(bindTotal) || 0 } } }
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

/** Выполнить один из 4 Ритуалов Гоэтии (стр. 142–144). */
export async function performGoetiaRitual(actor, {
  ritualKey = "uncontrolled", demonKey = "horned", greater = false, trueName = "", helpers = 0, mod = 0, forcedSuccess = null
} = {}) {
  if (!actor) return null;
  const ritual = GOETIA_RITUALS[ritualKey];
  if (!ritual) return ui.notifications.warn("Неизвестный ритуал Гоэтии.");
  const demon = GOETIA_DEMONS[demonKey] ?? GOETIA_DEMONS.horned;
  const h = Math.max(0, Math.min(4, Number(helpers) || 0));
  const baseDc = greater ? ritual.greaterDc : ritual.dc;
  const dc = Math.max(0, baseDc - h);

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

  let extraHtml = "";
  let createdEffect = null;

  if (ritualKey === "naming") {
    const finalName = trueName || (await generateDemonTrueName()).name;
    if (success) {
      extraHtml = `<p>В корке угля проступает Истинное имя: <b>${esc(finalName)}</b>. Его можно безопасно записать.</p>`;
    } else {
      const [eff] = await actor.createEmbeddedDocuments("ActiveEffect", [{
        name: `Метка Люцифуга (${finalName})`,
        img: LUCIFUGE_IMG,
        transfer: false,
        description: `Провал Ритуала Именования: имя «${finalName}» выжжено на коже. Демон всегда знает, где вы, и может явиться на своих условиях.`,
        flags: { [SYS]: { lucifuge: { trueName: finalName, demon: demon.key } } }
      }]);
      createdEffect = eff;
      extraHtml = `<p class="vd-tc-warn"><b>Метка Люцифуга!</b> Имя «<b>${esc(finalName)}</b>» выжжено на коже — демон всегда чувствует, где вы находитесь, и может явиться на своих условиях.</p>`;
    }
  } else if (ritualKey === "binding" && success) {
    createdEffect = await bindDemonPact(actor, {
      demonKey: demon.key, greater, bound: true, trueName, bindTotal: check.total
    });
    const giftText = greater ? demon.greaterBound : demon.bound;
    extraHtml = `<p><b>Связь установлена</b> (СЛ разрыва для демона: <b>${check.total}</b>). ${esc(giftText)}</p>`
      + `<div class="vd-tc-chat-acts"><button type="button" class="vd-tc-chat-btn" data-vedmak="goetiaBreakCheck" `
      + `data-actor="${esc(actor.uuid)}" data-effect="${esc(createdEffect.id)}" data-dc="${check.total}" data-demon="${esc(greater ? demon.greaterName : demon.name)}">`
      + `<i class="fa-solid fa-eye-slash"></i> Тайная проверка разрыва (раз в 2 нед.)</button></div>`;
  } else if (ritualKey === "controlled" && success) {
    extraHtml = `<p>Демон «<b>${esc(greater ? demon.greaterName : demon.name)}</b>» явился в круг. Подношение: ${esc(demon.offering)}</p>`
      + `<p class="dim">Сделка без связывания: ${esc(greater ? demon.greaterUnbound : demon.unbound)}</p>`;
  } else if (ritualKey === "uncontrolled") {
    extraHtml = success
      ? `<p>В круге появляется случайный демон без всякого контроля. Он может напасть сразу или нарушить любую сделку.</p>`
      : `<p class="vd-tc-warn">Ритуал сорвался — Хаос рассеивается или привлекает непрошеное внимание.</p>`;
  }

  await postCard(actor, `Гоэтия: ${ritual.name} — ${success ? "Успех" : "Провал"}`,
    `<p class="dim">${esc(ritual.level)} · Подготовка: ${esc(ritual.prep)} · СЛ ${dc}${h ? ` (помощники −${h})` : ""} · итог ${check.total}</p>`
    + `<p class="dim">Компоненты: ${esc(ritual.components)}</p>${extraHtml}`,
    { icon: "fa-solid fa-pentagram" });

  return { ritual, success, check, effect: createdEffect };
}

/** Интерактивное окно «Тёмные искусства: Гоэтия и Некромантия». */
export async function openGoetiaDialog(actor) {
  if (!actor) return null;
  const pacts = activeGoetiaPacts(actor);
  const luc = activeLucifuge(actor);
  const gate = hasNecroGateway(actor);
  const initialGen = await generateDemonTrueName();

  const ritualOpts = Object.values(GOETIA_RITUALS).map(r =>
    `<option value="${r.key}">${esc(r.name)} · СЛ ${r.dc}${r.greaterDc !== r.dc ? `/${r.greaterDc}` : ""}</option>`
  ).join("");
  const demonOpts = Object.values(GOETIA_DEMONS).map(d =>
    `<option value="${d.key}">${esc(d.name)}</option>`
  ).join("");
  const sylOpts = DEMON_SYLLABLES.map(s => `<option value="${s}" ${s === initialGen.third.syl ? "selected" : ""}>${s}</option>`).join("");

  const pactRows = pacts.length ? pacts.map(p => `
    <div class="vd-tc-pact" data-pact-id="${esc(p.id)}">
      <div><b>${esc(p.demonName)}</b>${p.trueName ? ` <i>«${esc(p.trueName)}»</i>` : ""} <span class="dim">· ${p.bound ? `связан (СЛ ${p.bindTotal || "—"})` : "сделка"}</span>
        <div class="dim">${esc(p.giftText)}</div></div>
      <button type="button" class="vd-tc-mini" data-pact-release="${esc(p.id)}" data-tooltip="Разорвать связь">✕</button>
    </div>`).join("") : `<p class="dim">Нет активных пактов с демонами.</p>`;

  const r0 = GOETIA_RITUALS.uncontrolled;
  const d0 = GOETIA_DEMONS.horned;
  const content = `<div class="vd-tc-form">
    <div class="vd-tc-sec">
      <div class="vd-tc-sec-title">Генератор Истинного Имени Демона (стр. 143)</div>
      <div class="vd-tc-gen">
        <span class="vd-tc-name" data-gen-name>${esc(initialGen.name)}</span>
        <span class="dim" data-gen-meta>${initialGen.first.syl} (${initialGen.first.d10}/${initialGen.first.d6}) · ${initialGen.second.syl} (${initialGen.second.d10}/${initialGen.second.d6}) · 3-й слог:</span>
        <select name="thirdSyl" class="vd-tc-syl">${sylOpts}</select>
        <button type="button" class="vd-tc-mini" data-gen-roll><i class="fa-solid fa-dice"></i> Бросить</button>
      </div>
    </div>

    <div class="vd-tc-sec">
      <div class="vd-tc-sec-title">Ритуал Гоэтии (стр. 142–144)</div>
      <div class="vd-tc-grid">
        <label>Ритуал <select name="ritualKey">${ritualOpts}</select></label>
        <label>Демон <select name="demonKey">${demonOpts}</select></label>
        <label class="vd-tc-span2">Истинное имя <input type="text" name="trueName" value="${esc(initialGen.name)}"></label>
      </div>
      <div class="vd-tc-inline">
        <label class="vd-tc-chk"><input type="checkbox" name="greater"><span>Великий демон</span></label>
        <span class="vd-tc-grow"></span>
        <label class="vd-tc-num">Помощники <input type="number" name="helpers" value="0" min="0" max="4"></label>
        <label class="vd-tc-num">Мод. <input type="number" name="mod" value="0" step="1"></label>
      </div>
      <p class="vd-tc-hint" data-goetia-info><b>${esc(r0.level)} · ${esc(r0.prep)}:</b> ${esc(r0.components)}. <b>${esc(d0.name)}:</b> ${esc(d0.wants)}</p>
      <div class="vd-tc-row">
        <button type="button" class="vd-tc-btn blood" data-run-ritual><i class="fa-solid fa-fire"></i> Провести ритуал</button>
        <button type="button" class="vd-tc-btn ghost" data-quick-bind><i class="fa-solid fa-link"></i> Записать связь напрямую</button>
      </div>
    </div>

    <div class="vd-tc-sec">
      <div class="vd-tc-sec-title">Активные пакты и метки</div>
      ${luc ? `<p class="vd-tc-warn">Метка Люцифуга: <b>${esc(luc.trueName)}</b> — демон всегда знает, где вы.</p>` : ""}
      ${pactRows}
    </div>

    <div class="vd-tc-sec">
      <div class="vd-tc-sec-title">Некромантия · «Неупокоенные духи» (стр. 130–131)</div>
      ${gate ? `<p class="vd-tc-banner"><b>Врата духов активны:</b> +2 к некромантии, но откат при 1–3 на d10.</p>` : ""}
      <div class="vd-tc-inline">
        <label class="vd-tc-num">Уровень <select name="necroLevel">
          <option value="novice">Новичок</option>
          <option value="journeyman">Подмастерье</option>
          <option value="master">Мастер</option>
        </select></label>
        <button type="button" class="vd-tc-btn ghost" data-roll-unrest><i class="fa-solid fa-skull"></i> Бросить «Неупокоенных духов»</button>
      </div>
    </div>
  </div>`;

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
      root.querySelector("[data-run-ritual]")?.addEventListener("click", async () => {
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
      });
      root.querySelector("[data-quick-bind]")?.addEventListener("click", async () => {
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
      });
      root.querySelector("[data-roll-unrest]")?.addEventListener("click", async () => {
        const lvl = root.querySelector('[name="necroLevel"]')?.value ?? "novice";
        await rollUnrestSpirits(actor, lvl, { reason: "ручной бросок" });
        dlg.close();
      });
      for (const btn of root.querySelectorAll("[data-pact-release]")) {
        btn.addEventListener("click", async () => {
          await releaseDemonPact(actor, btn.dataset.pactRelease);
          btn.closest(".vd-tc-pact")?.remove();
        });
      }
    },
    buttons: [{ action: "close", label: "Закрыть", default: true }],
    rejectClose: false
  });
}

/* -------------------------------------------------------------------------- */
/*  5. Сводка для вкладки «Магия» + хуки побочных эффектов и чата             */
/* -------------------------------------------------------------------------- */

/** Данные для полосы «Том Хаоса» на вкладке Магия листа персонажа. */
export function chaosSummary(actor) {
  const ley = activeLeyLine(actor);
  const drain = leyDrainPenalty(actor);
  const gift = activeMagicalGift(actor);
  const pacts = activeGoetiaPacts(actor);
  const luc = activeLucifuge(actor);
  const gate = hasNecroGateway(actor);
  return {
    ley: ley ? { element: ley.element, label: ley.cfg.label, color: ley.cfg.color, glyph: ley.cfg.glyph, bonus: ley.cfg.bonus } : null,
    drain,
    earthBump: earthLeyDcBump(actor),
    gift: gift ? { ...gift, tierLabel: gift.tier === "minor" ? "Мелкий" : "Крупный" } : null,
    giftEligible: isGiftEligible(actor),
    pacts,
    lucifuge: luc,
    necroGateway: gate,
    darkCount: pacts.length + (luc ? 1 : 0) + (gate ? 1 : 0)
  };
}

/** Призвать Призраков / Покаянника из Бестиария по кнопке карточки «Неупокоенные духи» (только GM). */
async function spawnUnrestMonsters(message, button) {
  if (!game.user.isGM) return ui.notifications.warn("Призвать чудовищ на сцену может только ведущий.");
  if (!canvas?.scene) return ui.notifications.warn("Нет активной сцены.");
  const monsterName = button.dataset.monster || "Призрак";
  const count = Math.max(1, Math.min(10, Number(button.dataset.count) || 1));
  const caster = resolveActor(button.dataset.actor);
  const tok = caster ? actorToken(caster) : null;
  const cx = tok ? tok.x : (canvas.scene.dimensions.sceneX + canvas.scene.dimensions.sceneWidth / 2);
  const cy = tok ? tok.y : (canvas.scene.dimensions.sceneY + canvas.scene.dimensions.sceneHeight / 2);
  const step = canvas.scene.grid?.size || 100;

  let actorDoc = game.actors.find(a => a.type === "monster" && normName(a.name) === normName(monsterName));
  if (!actorDoc) {
    const pack = game.packs.get("vedmak.monsters");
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
  const dc = Number(button.dataset.dc) || 20;
  const demon = button.dataset.demon || "Демон";
  const r = await new Roll("1d10x10").evaluate();
  const bonus = 14; // Базовая оценка Сопротивления магии демона (ведущий может скорректировать)
  const total = bonus + r.total;
  const broken = total > dc;
  await ChatMessage.create({
    whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    content: `<div class="vedmak-card"><div class="card-head"><b>Разрыв Связывания: ${esc(demon)}</b></div>`
      + `<p>Сопротивление магии (ориентир ${bonus} + d10 ${r.total} = <b>${total}</b>) против Связывания <b>${dc}</b>: `
      + `${broken ? "<b>СВЯЗЬ РАЗОРВАНА!</b> Демон свободен и может нанести удар в удобный момент." : "<b>Демон не смог разорвать связь.</b>"}</p></div>`,
    rolls: [r]
  });
}

/** Зарегистрировать хуки побочных эффектов Магических даров и кнопки чата. */
export function registerChaosHandlers() {
  registerChatAction("chaosSpawnGhost", spawnUnrestMonsters);
  registerChatAction("goetiaBreakCheck", goetiaBreakCheck);

  // Автоматические побочные эффекты Магических даров при наложении статусов (стр. 75)
  Hooks.on("createActiveEffect", async effect => {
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
      await effect.delete();
      const { applyStatus } = await import("../combat/damage.mjs");
      await applyStatus(actor, "disoriented", "1");
      await postCard(actor, "Побочный эффект: Геокинезис",
        `<p>Вместо Ошеломления <b>${esc(actor.name)}</b> получает <b>Дезориентацию</b> на 1 раунд.</p>`,
        { icon: "fa-solid fa-mountain" });
    }
    // «Аэрокинез»: при «Сбит с ног» Выносливость падает до 10 (если была выше 10)
    if (gift.key === "aerokinesis" && statuses.has("prone") && (actor.system.sta?.value ?? 0) > 10) {
      await actor.update({ "system.sta.value": 10 });
      await postCard(actor, "Побочный эффект: Аэрокинез",
        `<p><b>${esc(actor.name)}</b> сбит с ног — Выносливость резко падает до <b>10</b>.</p>`,
        { icon: "fa-solid fa-wind" });
    }
  });
}
