// Выполнение сотворения магии: проверки допусков, зоны, бросок, оплата, перегрузка/провалы,
// щиты, поддержание, баффы/статусы на себя, рассеивание и публикация карточки (стр. 99–123, 166–168).

import { SKILLS } from "../../config/skills.mjs";
import {
  SPELL_DEFENSES, MAGIC_SKILL, ELEMENTAL_FUMBLE, magicFumble, targetingFor, levelLabel, zoneAuraFor
} from "../../config/magic.mjs";
import { performCheck } from "../../dice/check.mjs";
import { statusRollMods } from "../../combat/statuses.mjs";
import { applyStatus } from "../../combat/damage/apply.mjs";
import { currentTargets, actorToken, actorTokenDoc, targetInfo } from "../../combat/common.mjs";
import { tokenCenter3D, tokenLevelId, levelBaseElevation } from "../../core/levels.mjs";
import { asGM, resolveActor } from "../../core/sockets.mjs";
import { postCard } from "../../core/cards.mjs";
import {
  parseArea, parseZoneDuration, zonesAvailable, placeZone, autoZoneShape, createZone, zoneTokens,
  removeZones, zonesOf, pointInZone, resolveZoneLevelId, ZONE_COLORS
} from "../../combat/zones.mjs";
import { spellAuto, spellAutomation } from "../../config/spell-auto.mjs";
import { buffDuration, buffData, applyBuff, buffLine, allyTarget } from "../buffs.mjs";
import { timeIsUp, deductActorHp } from "../timed.mjs";
import { applyElementalResistChance } from "../../crafting/alchemy-triggers.mjs";
import { spellGlyph, actorRuneword } from "../../crafting/glyphs.mjs";
import { activeLeyLine, isNecromancySpell, hasNecroGateway } from "../../config/tome-of-chaos-core.mjs";
import { aggregateDiseaseFlags } from "../../config/diseases-flags.mjs";
import {
  vigorUsed, addVigorUsed, variableMax, spendRitualIngredients, maintainedSpells,
  resolveSta, resolveChance, vampireBase, vampireLevelLock, bloodSpentThisRound,
  addBloodSpent, bloodFumble, vampirePay, spellDefenseButtons, setTimedEffect,
  regenData, applyRegen, applyHex
} from "./common.mjs";
import { castDialog } from "./dialog.mjs";
import { dispelPlan } from "./dispel.mjs";
import { maintainedZonesOf } from "./zones.mjs";

/** Предварительно посчитать требуемую Вын для проверки до снятия поддержания и создания зоны. */
function castStaRequired(actor, item, cfg) {
  const s = item.system;
  const d = actor.system.derived;
  const vamp = s.isVampire;
  const dfCast = aggregateDiseaseFlags(actor);
  const rawCost = cfg.cost;
  const payCost = dfCast.doubleMagicCost ? rawCost * 2 : rawCost;
  const isSign = s.kind === "sign" || s.category === "sign";
  const focusAllowed = !vamp && (!d.focusSignsOnly || isSign);
  const focus = cfg.useFocus && focusAllowed ? d.focus : 0;
  const paid = focus && payCost ? Math.max(1, payCost - focus) : payCost;
  const wantBlood = vamp && cfg.payWith === "blood" && s.resource !== "sta";
  const bloodPaid = wantBlood ? Math.min(actor.system.blood?.value ?? 0, paid) : 0;
  return !vamp ? paid : s.resource === "sta" ? paid : (paid - bloodPaid) * 2;
}

/** Бросок, оплата, провал, эффекты на себя и карточка. */
export async function performCast(actor, item, cfg, targets) {
  const s = item.system;
  const a = spellAutomation(item);
  const reg = spellAuto(item.name);
  const doubleDuration = !!actorRuneword(actor, "doubleDurationRoll");
  const buffTime = reg?.self || reg?.target ? await buffDuration(s.duration, { doubleRoll: doubleDuration }) : {};
  const d = actor.system.derived;
  const skillKey = MAGIC_SKILL[s.kind] ?? "spellCasting";
  const skill = actor.system.skills[skillKey];
  const will = actor.system.stats.will;
  const notes = [];
  const selfLines = [];

  // Затраты и перегрузка. Вампирская магия — Очками Крови или Выносливостью, без Энергии и фокуса.
  // «Алый туман» удваивает только оплату Вын и перегрузку Энергии, но НЕ усиливает урон, щит, статусы и длительность.
  const vamp = s.isVampire;
  const dfCast = aggregateDiseaseFlags(actor);
  const rawCost = cfg.cost;
  const cost = rawCost;
  const payCost = dfCast.doubleMagicCost ? rawCost * 2 : rawCost;
  if (dfCast.doubleMagicCost) notes.push(`Алый туман: стоимость магии удвоена (${rawCost} → ${payCost} Вын).`);
  const isSign = s.kind === "sign" || s.category === "sign";
  const focusAllowed = !vamp && (!d.focusSignsOnly || isSign);
  const focus = cfg.useFocus && focusAllowed ? d.focus : 0;
  if (cfg.useFocus && d.focus > 0 && !vamp && !focusAllowed) {
    notes.push(`Фокус «${d.focusItem}» действует только для Знаков — не применён.`);
  }
  const paid = focus && payCost ? Math.max(1, payCost - focus) : payCost;
  const vigor = Math.max(0, d.vigor + (cfg.placeOfPower ? 5 : 0) - (cfg.dimeritium || 0));
  const { used } = vigorUsed(actor);
  // Прирост перегрузки только за этот бросок: 0-стоимость не перегружает, уже оплаченная перегрузка не штрафуется повторно
  const overload = vamp || !(paid > 0) ? 0 : Math.max(0, (used + paid) - Math.max(vigor, used));
  // Вампирская магия (homebrew v3): ОК, а если их не хватает — остаток Выносливостью, 2 Вын за 1 ОК; «за Вын» —
  // только Выносливостью. Цена «Теневого рывка» и других заклинаний с ценой в Вын — как написано.
  const wantBlood = vamp && cfg.payWith === "blood" && s.resource !== "sta";
  const bloodPaid = wantBlood ? Math.min(actor.system.blood?.value ?? 0, paid) : 0;
  const payBlood = bloodPaid > 0;
  const staPaid = !vamp ? paid : s.resource === "sta" ? paid : (paid - bloodPaid) * 2;
  if (staPaid > 0 && actor.system.sta.value < staPaid) {
    ui.notifications.warn(`${actor.name}: не хватает Вын (${actor.system.sta.value} из ${staPaid}).`);
    return null;
  }
  // Ритуальные ингредиенты: списываются по флажку, не блокируя проведение (GM override сохранён)
  if (s.kind === "ritual" && cfg.spendIngredients && s.ingredients) {
    const ingRes = await spendRitualIngredients(actor, s.ingredients);
    if (ingRes.spent.length) {
      notes.push(`Списаны ингредиенты: ${ingRes.spent.map(x => `${x.name} ×${x.quantity}`).join(", ")}.`);
    }
    if (ingRes.missing.length) {
      notes.push(`Не хватило в сумке: ${ingRes.missing.map(x => `${x.name} (${x.spent}/${x.need})`).join(", ")}.`);
    }
  }
  if (Array.isArray(cfg.ritualNotes) && cfg.ritualNotes.length) {
    for (const line of cfg.ritualNotes) {
      if (typeof line === "string" && line.trim()) notes.push(line.trim());
    }
  }
  // Порог крови: сколько ОК за раунд вампир пропускает без вреда; сверх — 5 ПЗ сквозь броню за каждое новое очко и «Кровавый провал»
  const threshold = vamp && actor.type === "character" ? (actor.system.blood?.threshold ?? 0) : 0;
  const bloodUsed = threshold ? bloodSpentThisRound(actor) : 0;
  const bloodOver = threshold && bloodPaid > 0 ? Math.max(0, (bloodUsed + bloodPaid) - Math.max(threshold, bloodUsed)) : 0;
  const staAfter = actor.system.sta.value - staPaid;
  const update = { "system.sta.value": staAfter };
  if (payBlood) update["system.blood.value"] = actor.system.blood.value - bloodPaid;
  const hpCost = overload * 5 + bloodOver * 5;
  const hpCostRes = await deductActorHp(actor, hpCost, { patch: update, updateOptions: { vedmakVoluntaryStaSpend: true } });
  if (!vamp) await addVigorUsed(actor, paid);
  if (vamp) {
    await addBloodSpent(actor, bloodPaid);
    const bits = [bloodPaid ? `${bloodPaid} ОК` : "", staPaid ? `${staPaid} Вын${s.resource !== "sta" ? " (2 Вын за 1 ОК)" : ""}` : ""].filter(Boolean);
    notes.push(`Оплачено: ${bits.join(" + ") || "0"}.`);
    if (staPaid && s.resource !== "sta") notes.push("Оплачено и Выносливостью — эта инвокация ОК не возвращает.");
  }
  if (focus) notes.push(`Фокус «${d.focusItem}»: −${focus} к затратам.`);
  const absorbOver = hpCostRes.absorbed > 0 ? ` (поглощено временными ПЗ: ${hpCostRes.absorbed})` : "";
  if (overload) selfLines.push(`Перегрузка на ${overload}: −${overload * 5} ПЗ${absorbOver}.`);
  let overFumble = null;
  if (bloodOver) {
    const r = await new Roll("1d10").evaluate();
    overFumble = bloodFumble(r.total);
    selfLines.push(`Перегрузка Порога крови (${threshold}) на ${bloodOver} ОК: −${bloodOver * 5} ПЗ сквозь броню${!overload ? absorbOver : ""}.`);
  }

  // Проверка: Воля + навык магии; вампирская — уровень базового навыка роли
  const parts = [];
  if (vamp) {
    const vb = vampireBase(actor, s);
    if (vb.will) parts.push({ label: will.label, value: vb.will, always: true });
    parts.push({ label: vb.name, value: vb.skill, always: true });
    if (d?.actionMod) parts.push({ label: "Ранения: ко всем действиям", value: d.actionMod });
  } else {
    parts.push(
      { label: will.label, value: will.effective, always: true },
      { label: SKILLS[skillKey].label, value: skill.total, always: true }
    );
    const sum = will.effective + skill.total + skill.penalty;
    if (skill.penalty) parts.push({ label: "Ранения и скованность", value: skill.penalty });
    if (skill.base !== Math.max(0, sum)) parts.push({ label: "Ранения (множитель)", value: skill.base - sum });
  }
  if (cfg.placeOfPower) parts.push({ label: "Место силы", value: 2 });
  // «Том Хаоса»: Лей-линия Воды (+2 к Сотворению воды, стр. 9) и Врата духов (+2 к некромантии, стр. 130)
  const ley = activeLeyLine(actor);
  const necro = isNecromancySpell(item);
  const necroGate = necro && hasNecroGateway(actor);
  if (ley?.element === "water" && s.element === "water") parts.push({ label: "Лей-линия Воды", value: 2 });
  if (necroGate) parts.push({ label: "Врата духов (некромантия)", value: 2 });
  parts.push(...statusRollMods(actor, "skill", { skill: skillKey }));
  if (Array.isArray(cfg.extraParts)) {
    for (const ep of cfg.extraParts) {
      if (ep?.label && Number(ep.value)) parts.push({ label: String(ep.label), value: Number(ep.value) });
    }
  }
  if (cfg.mod) parts.push({ label: "Модификатор", value: cfg.mod });

  let dc = cfg.dc === "" || cfg.dc === null || cfg.dc === undefined ? null : Number(cfg.dc);
  if (dc !== null && cfg.helpers) {
    dc = Math.max(0, dc - cfg.helpers);
    notes.push(`Помощники ритуала: СЛ −${cfg.helpers}.`);
  }
  const roll = await performCheck({ actor, title: item.name, parts, dc, luck: cfg.luck, toChat: false });

  // Провал
  let works = dc === null ? true : roll.success;
  let fumble = null;
  const element = s.kind === "invocation" ? "mixed" : (s.element || "mixed");
  if (roll.fumble || overFumble) {
    if (vamp) {
      // «Кровавый провал»: 1 на кубе проверки или перегрузка Порога крови
      const bf = roll.fumble ? bloodFumble(Math.max(1, roll.fumbleValue || 1)) : overFumble;
      works = works && bf.works;
      fumble = { text: bf.text, damage: bf.hp, beast: bf.beast, bleed: bf.bleed };
    } else if (!roll.fumble) {
      fumble = null;
    } else if (s.kind === "ritual") {
      works = false;
      fumble = { text: `Критический провал ритуала: ${paid} урона (1 за каждое очко Вын).`, damage: paid };
    } else if (s.kind === "hex") {
      works = false;
      const r = await new Roll("1d100").evaluate();
      fumble = { text: r.total <= 50 ? `Порча обращается на заклинателя (d100 = ${r.total}).` : `Порча не срабатывает (d100 = ${r.total}).`, backfire: r.total <= 50, damage: 0 };
    } else {
      const f = magicFumble(roll.fumbleValue);
      works = works && f.works;
      fumble = { text: f.text, damage: roll.fumbleValue, elemental: f.elemental, focusExplodes: f.focusExplodes };
    }
  }

  // Последствия для заклинателя: урон провала, стихийный эффект провала или перегрузки
  const hpLoss = fumble?.damage ?? 0;
  if (hpLoss) {
    const lossRes = await deductActorHp(actor, hpLoss, { updateOptions: { vedmakIncomingDamage: true } });
    const absorbNote = lossRes.absorbed > 0 ? ` (поглощено временными ПЗ: ${lossRes.absorbed})` : "";
    selfLines.push(`Провал: −${hpLoss} ПЗ${absorbNote}.`);
  }
  if (vamp && fumble) {
    if (fumble.beast && actor.system.beast) await actor.update({ "system.beast.value": Math.min(10, (actor.system.beast.value ?? 0) + fumble.beast) });
    if (fumble.bleed) await actor.toggleStatusEffect("bleeding", { active: true });
  }
  if ((fumble?.elemental || overload) && s.kind !== "ritual" && s.kind !== "hex" && !vamp && !necro) {
    const eff = ELEMENTAL_FUMBLE[element] ?? ELEMENTAL_FUMBLE.mixed;
    selfLines.push(`Стихийный эффект (${eff.label.toLowerCase()}): ${eff.text}`);
    if (eff.status) await actor.toggleStatusEffect(eff.status, { active: true });
  }
  // «Том Хаоса» (стр. 130): провал/перегрузка некромантии (или 1–3 на d10 при «Вратах») → таблица «Неупокоенные духи»
  if (necro && !vamp && (roll.fumble || overload > 0 || (necroGate && roll.natural <= 3))) {
    const { rollUnrestSpirits } = await import("../tome-of-chaos.mjs");
    const unrest = await rollUnrestSpirits(actor, s.level, { reason: item.name });
    if (unrest) selfLines.push(`Неупокоенные духи (d10 = ${unrest.roll}): ${unrest.entries.map(e => e.name).join(", ")}.`);
  }
  // «Том Хаоса» (стр. 9): дополнительный откат Лей-линии при провале или перегрузке
  if (ley && !vamp && (roll.fumble || overload > 0)) {
    const { applyLeyLinePenalty } = await import("../tome-of-chaos.mjs");
    const leyPen = await applyLeyLinePenalty(actor, ley.element);
    selfLines.push(...leyPen);
  }
  if (fumble?.focusExplodes && focus) selfLines.push(`«${d.focusItem}» взрывается: 1d10 урона всем в радиусе 2 м.`);
  if (fumble?.backfire) {
    await applyHex(actor, item, null, actor.name);
    selfLines.push(`На заклинателя наложена порча «${item.name}».`);
  }
  // Дезориентация — если в этот ход тратилась Вын и она упала до 0 (в т. ч. при смешанной оплате ОК + Вын)
  if (staPaid > 0 && staAfter <= 0) {
    await actor.toggleStatusEffect("disoriented", { active: true });
    selfLines.push("Вын исчерпана: дезориентация, испытание Уст и отдых до 20 Вын.");
  }

  // Регенерация: срок — свой у автоматизации, иначе из «Длительности»; у поддерживаемого заклинания —
  // пока его поддерживают (снимается вместе с поддержанием)
  const regen = a.regen.hp ? await regenData(actor, item, a.regen, cost) : null;

  // Эффекты на себя при успехе
  const dispelJobs = [];
  if (works) {
    if (a.shieldPerSta) {
      const shaelmaar = s.kind === "sign" && actor.effects.some(e => e.active && e.flags?.vedmak?.shaelmaarQuen) ? 5 : 0;
      const foglet = s.kind === "sign" && actor.effects.some(e => e.active && e.flags?.vedmak?.fogletSignSta) ? 1 : 0;
      const effSta = cost + foglet;
      const value = (a.shieldPerSta + shaelmaar) * effSta;
      // Сначала метка (старая снимается без обнуления щита), потом новый щит
      await setTimedEffect(actor, { name: `Щит: ${item.name}`, img: item.img, key: "shield", rounds: a.shieldRounds || 0 });
      await actor.update({ "system.shield.value": value, "system.shield.max": value });
      selfLines.push(`${item.name}: щит ${value} ПЗ${a.shieldRounds ? ` на ${a.shieldRounds} раундов` : ""}${shaelmaar ? " (+5/Вын от Шаэлмаара)" : ""}${foglet ? " (+1 Вын от Туманника)" : ""}.`);
    }
    if (s.kind === "sign" && actor.effects.some(e => e.active && e.flags?.vedmak?.fogletSignSta) && !a.shieldPerSta) {
      selfLines.push("Отвар из туманника: знак усилен на +1 Вын (+2 в пасмурную погоду, +3 в тумане — сверх обычного лимита).");
    }
    if (s.kind === "sign" && /аард/i.test(item.name) && actor.effects.some(e => e.active && e.flags?.vedmak?.wendigoAard)) {
      selfLines.push(`Отвар из вендиго (Трансм.): ${item.name} наносит ${cost}×(1d6/2) урона по туловищу и удваивает шанс сбивания с ног!`);
    }
    if (s.kind === "sign" && /ирден|магическая ловушка/i.test(item.name) && actor.effects.some(e => e.active && e.flags?.vedmak?.yrdenDoubleRadius)) {
      selfLines.push("Отвар из кающегося (Трансм.): радиус действия знака удвоен!");
    }
    const maintain = s.maintainFor(cost);
    if (maintain > 0) {
      const data = {
        name: `Поддержание: ${item.name}`, img: item.img,
        description: `Каждый раунд ${maintain} Вын. Пока поддерживается, нельзя творить другие заклинания.`,
        flags: { vedmak: { maintain: { cost: maintain, itemId: item.id, shield: !!a.shieldPerSta } } }
      };
      // То же заклинание сотворено снова — поддержание заменяется, а не добавляется второе (иначе Вын
      // списывается дважды). Обновлением, а не удалением: удаление поддержания снимает баффы, регенерацию
      // и зону этого заклинания — в том числе только что поставленные
      const existing = maintainedSpells(actor).find(e => e.flags.vedmak.maintain.itemId === item.id);
      if (existing) await existing.update(data);
      else await actor.createEmbeddedDocuments("ActiveEffect", [{ ...data, transfer: false }]);
      selfLines.push(`Поддержание: ${maintain} Вын за раунд.`);
    } else if (s.maintainOptional) {
      const optTime = await buffDuration(s.duration, { doubleRoll: doubleDuration });
      const optRounds = optTime.rounds || (optTime.minutes ? 0 : 1);
      await setTimedEffect(actor, {
        name: `Продление: ${item.name}`, img: item.img, key: `optMaintain:${item.id}`,
        rounds: optRounds, minutes: optTime.minutes || 0,
        extra: {
          maintainOptional: { cost: s.maintainCost, itemId: item.id, name: item.name, casterUuid: actor.uuid },
          cast: { total: roll.total, cost }
        }
      });
      selfLines.push(`Действует ${s.duration}; можно продлить за ${s.maintainCost} Вын в раунд (кнопка в начале хода или на худе).`);
    }
    // Бафф на себя из справочника (config/spell-auto.mjs)
    if (reg?.self) {
      const buff = { ...buffData(item, actor, reg.self, buffTime), cast: { total: roll.total, cost } };
      await applyBuff(actor, buff);
      selfLines.push(buffLine(buff));
    }
    if (reg?.note) notes.push(reg.note);
    // Рассеивание: собрать цели и строки сейчас, а само снятие отправить сразу после создания карточки (с её messageId)
    if (reg?.dispel) {
      if (!targets.length) notes.push("Рассеивание: выделите цель — с неё снимается магия слабее этого броска.");
      for (const t of targets) {
        const res = dispelPlan(t, roll.total, paid);
        notes.push(...res.lines);
        if (res.ids.length) dispelJobs.push({ uuid: t.tokenUuid ?? t.actorUuid, ids: res.ids });
      }
    }
    if (s.kind === "ritual" && regen && !targets.length) {
      const { term, blocked } = await applyRegen(actor, { ...regen, name: item.name, img: item.img, cast: { total: roll.total, cost } });
      selfLines.push(blocked
        ? `${item.name}: магическое исцеление заблокировано болезнью (Чума Катрионы / Цинга).`
        : `${item.name}: +${regen.hp} ПЗ за ход${term}.`);
    }
  }

  // Глиф стихии на надетой броне: СЛ +3 (против неё защищаются цели) или урон +1d6 (PLAN 4.179)
  const castTotal = roll.total;
  const glyphName = works ? spellGlyph(actor, s) : "";
  const glyphPick = glyphName ? (a.damage ? cfg.glyph : "dc") : "";
  if (glyphPick === "dc") {
    roll.base = (Number(roll.base) || 0) + 3;
    if (roll.fumble) roll.total = Math.max(Math.min(roll.base, 0), roll.base - (roll.fumbleValue ?? 0));
    else roll.total += 3;
    if (Array.isArray(roll.parts)) roll.parts.push({ label: glyphName, value: 3 });
    notes.push(`${glyphName}: СЛ заклинания +3 — защищаться против ${roll.total}.`);
  }

  // Урон по целям с учётом ручной правки из окна, Лей-линии Огня (+2d6, стр. 9) и «Отвара из суккуба» для Знаков
  let damageFormula = resolveSta(a.damage, cost);
  const fireLeyActive = ley?.element === "fire" && s.element === "fire";
  if (damageFormula && fireLeyActive) {
    damageFormula = `${damageFormula} + 2d6`;
    notes.push("Лей-линия Огня: +2d6 урона и 100% шанс Горения.");
  }
  if (damageFormula && s.kind === "sign" && actor.effects.some(e => e.active && e.flags?.vedmak?.succubusStack)) {
    const succDmg = Number(actor.system.fx?.damage) || 0;
    if (succDmg) {
      damageFormula = `${damageFormula} ${succDmg > 0 ? "+" : "-"} ${Math.abs(succDmg)}`;
      notes.push(`Отвар из суккуба: урон Знака ${succDmg > 0 ? "+" : "−"}${Math.abs(succDmg)}.`);
    }
  }
  if (damageFormula && glyphPick === "damage") {
    damageFormula = `${damageFormula} + 1d6`;
    notes.push(`${glyphName}: урон +1d6.`);
  }
  if (damageFormula && cfg.damageMod) {
    damageFormula = `${damageFormula} ${cfg.damageMod > 0 ? "+" : "-"} ${Math.abs(cfg.damageMod)}`;
    notes.push(`Правка урона: ${cfg.damageMod > 0 ? "+" : "−"}${Math.abs(cfg.damageMod)}.`);
  }

  // Эффект по целям
  const targeting = targetingFor(s.range);
  const statusesByCost = Object.entries(a.statusesByCost ?? {})
    .map(([c, st]) => [Number(c), st]).sort((x, y) => y[0] - x[0]).find(([c]) => cost >= c)?.[1];
  const spellStatuses = [
    ...a.statuses.filter(x => x.status).map(x => ({ status: x.status, chance: resolveChance(x.chance, cost) })),
    ...(statusesByCost ? [{ status: statusesByCost, chance: 100 }] : [])
  ];
  if (fireLeyActive) {
    let hadBurn = false;
    for (const st of spellStatuses) {
      if (st.status === "burning") { st.chance = 100; hadBurn = true; }
    }
    if (!hadBurn && damageFormula) spellStatuses.push({ status: "burning", chance: 100 });
  }
  const earthLeyDefMod = ley?.element === "earth" && s.element === "earth" ? -4 : 0;
  if (earthLeyDefMod) notes.push("Лей-линия Земли: защита цели −4 (независимо от вида защиты).");
  const spellData = {
    itemId: item.id, kind: s.kind, element, cost, paid, defense: s.defense,
    defenses: SPELL_DEFENSES[s.defense]?.defenses ?? ["auto"],
    canCrit: a.canCrit, ignoreArmor: a.ignoreArmor, staDamage: resolveSta(a.staDamage, cost),
    statuses: spellStatuses,
    statusRounds: a.statusRounds,
    regen,
    hex: s.kind === "hex",
    buff: reg?.target ? { ...buffData(item, actor, reg.target, buffTime), cast: { total: castTotal, cost } } : null,
    allLocations: a.location === "all",
    works, targeting
  };
  const hasTargetEffect = !!(a.damage || spellData.staDamage || spellData.statuses.length || spellData.regen || spellData.hex || spellData.buff);
  // «На себя» с уроном или состояниями (ауры: «Шокирующий удар», «Огни смерти») — по выбранным целям, если они есть
  const showTargets = works && (targeting !== "self" || (hasTargetEffect && targets.length > 0))
    && (hasTargetEffect || s.defense !== "none");
  // «На себя» без урона и без целей («Невидимость», «Природный камуфляж»): состояния ложатся на заклинателя
  if (works && targeting === "self" && !showTargets && !a.damage && !spellData.staDamage && spellData.statuses.length) {
    for (const st of spellData.statuses) {
      const elRes = applyElementalResistChance(actor, st.status, st.chance);
      const stLabel = game.i18n.localize(CONFIG.statusEffects.find(e => e.id === st.status)?.name ?? st.status);
      if (elRes.reduced) selfLines.push(`Отвар из элементаля (Трансм.): шанс «${stLabel}» снижен на 50% (${st.chance}% → ${elRes.chance}%).`);
      if (elRes.chance < 100 && Math.ceil(CONFIG.Dice.randomUniform() * 100) > elRes.chance) continue;
      await applyStatus(actor, st.status, a.statusRounds || "");
      selfLines.push(`${item.name}: ${stLabel} на заклинателе.`);
    }
  }

  const data = {
    kind: "attack",
    attacker: { actorUuid: actor.uuid, tokenUuid: actor.token?.uuid ?? actorToken(actor)?.document.uuid ?? null, name: actor.name },
    source: { kind: "spell", itemId: item.id },
    label: item.name, img: item.img,
    weapon: { name: item.name, damageTypes: [a.damageType || "elemental"], effects: [], silverDamage: "", isRanged: true, spell: true },
    skill: skillKey,
    attackType: "spell", typeLabel: CONFIG.VEDMAK.MAGIC_KINDS[s.kind], typeHint: "",
    aim: "", aimLabel: "", band: "", bandLabel: "",
    isRanged: true,
    damageFormula, damageMult: 1, nonLethal: false,
    noDamage: !a.damage && !spellData.staDamage,
    // Своя часть тела у заклинания («в голову», «в туловище»); «all» — по всему телу (computeDamage)
    fixedLocation: a.location && a.location !== "all" ? a.location : "",
    hitText: "", hitStatus: "", stunSaveMod: null,
    leyDefenseMod: earthLeyDefMod,
    roll, targets: showTargets ? targets : [],
    spell: spellData,
    notes,
    config: cfg
  };

  const card = {
    ...data,
    hasTargets: data.targets.length > 0,
    showDefense: showTargets,
    defenseButtons: spellDefenseButtons(spellData.defenses),
    kindLabel: CONFIG.VEDMAK.MAGIC_KINDS[s.kind], levelLabel: levelLabel(s.kind, s.level),
    elementLabel: s.kind === "spell" || s.kind === "sign" ? CONFIG.VEDMAK.MAGIC_ELEMENTS[s.element] : "",
    range: s.range, duration: s.duration,
    defenseLabel: s.kind === "ritual" ? "" : s.defenseText || SPELL_DEFENSES[s.defense]?.label,
    cost, paid, overload, fumble, selfLines, works, dc, payLabel: payBlood ? "ОК" : "Вын",
    isRitual: s.kind === "ritual", description: s.description,
    ingredients: s.kind === "ritual" ? s.ingredients : ""
  };
  const msg = await postCard({
    template: "systems/vedmak/templates/chat/cast.hbs", data: card, actor,
    flags: { attack: data, cast: { itemId: item.id, works } },
    rolls: roll.rolls ?? [], messageMode: cfg.messageMode
  });
  for (const job of dispelJobs) {
    await asGM("dispelEffects", { ...job, casterUuid: actor.uuid, messageId: msg.id });
  }
  return msg;
}

/**
 * Сотворить заклинание, инвокацию, знак, ритуал или порчу.
 * @param {Actor} actor
 * @param {Item} item — предмет типа spell
 * @param {object} [opts] — {skipDialog, cost, targets, ...}
 */
export async function castSpell(actor, item, opts = {}) {
  const s = item.system;
  const d = actor.system.derived;
  let targets = opts.targets ?? currentTargets();

  // Драконья магия «Офира и Зеррикании» (стр. 120): творится только в Драконьей форме
  if (item.flags?.vedmak?.dragonMagic && !actor.effects.some(e => e.active && e.flags?.vedmak?.dragonForm)) {
    ui.notifications.warn(`«${item.name}» — драконья магия: она творится только в Драконьей форме.`);
    return null;
  }

  // «Журнал медика» (#1): немота (Столбняк / Дифтерия) блокирует вербальные заклинания
  const df = aggregateDiseaseFlags(actor);
  if (df.mute && ["spell", "invocation", "ritual", "hex"].includes(s.kind)) {
    ui.notifications.warn(`${actor.name} поражён немотой (болезнь) — вербальная магия недоступна.`);
    return null;
  }

  // Облако двимеритовой бомбы: в нём магию творить нельзя (корник, бомбы)
  const casterDoc = actorTokenDoc(actor, canvas?.scene) ?? actorToken(actor)?.document ?? null;
  const casterPt = casterDoc ? tokenCenter3D(casterDoc) : null;
  const casterLvl = casterDoc ? tokenLevelId(casterDoc) : null;
  const cloud = casterPt && zonesOf(casterDoc?.parent ?? canvas.scene).find(r => r.flags.vedmak.zone.noMagic && pointInZone(r, casterPt, casterLvl));
  if (cloud) {
    ui.notifications.warn(`${actor.name} в облаке «${cloud.name}» — магию творить нельзя.`);
    return null;
  }

  // Квен и другие знаки со щитом: «нельзя сотворить снова, пока действует предыдущий» (стр. 114–115)
  if (s.kind === "sign" && spellAutomation(item).shieldPerSta
    && actor.effects.some(e => e.active && !timeIsUp(e) && e.flags?.vedmak?.timed?.key === "shield" && e.name === `Щит: ${item.name}`)) {
    ui.notifications.warn(`${item.name} ещё действует — снова сотворить нельзя, пока не кончится прежний.`);
    return null;
  }

  // Вампирская магия — только своих ролей: основной и второй (после полной прокачки основной)
  if (s.isVampire && actor.type === "character") {
    const roles = actor.system.race?.system.activeRoles ?? [];
    if (!roles.length) { ui.notifications.warn(`${actor.name}: сначала выберите роль высшего вампира (вкладка «Навыки»).`); return null; }
    if (!roles.includes(s.branch)) {
      ui.notifications.warn(`«${item.name}» — магия роли «${CONFIG.VEDMAK.MAGIC_BRANCHES[s.branch]}», а у ${actor.name} — `
        + roles.map(r => `«${CONFIG.VEDMAK.MAGIC_BRANCHES[r]}»`).join(" и ") + ".");
      return null;
    }
    const why = vampireLevelLock(actor, s);
    if (why) { ui.notifications.warn(`«${item.name}»: ${why}`); return null; }
  }
  if (!s.isVampire && !d.vigor && actor.type === "character") {
    ui.notifications.warn(`${actor.name}: Энергия 0 — магия недоступна.`);
    return null;
  }

  // «Том Хаоса» (стр. 8): подключённый к стихийной Лей-линии маг может творить только заклинания её стихии
  const ley = activeLeyLine(actor);
  if (ley?.cfg.restrictElement && s.kind === "spell" && s.element && s.element !== ley.cfg.restrictElement && !opts.ignoreLeyRestriction) {
    ui.notifications.warn(`${actor.name} подключён к Лей-линии «${ley.cfg.label}» — пока связь активна, можно творить только заклинания этой стихии (отключитесь от Лей-линии на вкладке «Магия»).`);
    return null;
  }

  // Пока поддерживается заклинание, нельзя творить другое — предупреждаем и предлагаем прекратить старое.
  // Само снятие (endMaintained) откладываем до прохождения castDialog, placeZone и проверки Вын, чтобы отмена не сорвала поддержание.
  const otherMaintained = maintainedSpells(actor).filter(e => e.flags.vedmak.maintain.itemId !== item.id);
  if (otherMaintained.length) {
    const names = otherMaintained.map(e => e.name.replace(/^Поддержание:\s*/, "")).join(", ");
    let drop = !!opts.dropMaintained;
    if (!drop && !opts.skipDialog) {
      drop = await foundry.applications.api.DialogV2.confirm({
        window: { title: "Активное поддержание", icon: "fa-solid fa-wand-sparkles" },
        classes: ["vedmak", "vedmak-dialog"],
        content: `<p><b>${foundry.utils.escapeHTML(actor.name)}</b> уже поддерживает: <b>${foundry.utils.escapeHTML(names)}</b>.</p>`
          + `<p>По правилам, пока поддерживается заклинание, нельзя творить другое. Прекратить поддержание и сотворить «${foundry.utils.escapeHTML(item.name)}»?</p>`
      });
    }
    if (!drop) {
      ui.notifications.warn(`${actor.name} уже поддерживает «${names}» — сначала прекратите поддержание.`);
      return null;
    }
  }

  const isSign = s.kind === "sign" || s.category === "sign";
  let cfg = {
    payWith: opts.payWith ?? vampirePay(actor, s),
    cost: opts.cost ?? (s.variableCost ? Math.min(variableMax(s), Math.max(1, d.vigor)) : s.staCost),
    useFocus: d.focus > 0 && !s.isVampire && (!d.focusSignsOnly || isSign),
    placeOfPower: false,
    dimeritium: 0,
    dc: opts.dc ?? (s.dc || ""),
    helpers: 0,
    mod: opts.mod ?? 0,
    damageMod: opts.damageMod ?? 0,
    luck: 0,
    messageMode: opts.messageMode,
    // Глиф стихии на надетой броне (PLAN 4.179): «dc» — СЛ +3, «damage» — урон +1d6
    glyph: opts.glyph ?? (s.defense && s.defense !== "none" ? "dc" : "damage")
  };
  if (!opts.skipDialog) {
    cfg = await castDialog(actor, item, cfg, targets);
    if (!cfg) return null;
    // Союзники, выбранные в окне, заменяют свою часть списка целей (чужие/вражеские цели сохраняются)
    if (cfg.hasAllyPicker) {
      const pool = new Set([...(cfg.allyPool ?? []), ...(cfg.allyActorPool ?? [])]);
      const nonAllies = targets.filter(t => !pool.has(t.tokenUuid) && !pool.has(t.actorUuid));
      targets = [...nonAllies, ...(cfg.allies ?? []).map(allyTarget).filter(Boolean)];
    }
  }

  // Зоны этого же поддерживаемого заклинания от прошлого сотворения: запоминаем до постановки новой
  const previousZones = maintainedZonesOf(actor, item);

  // Зона на сцене: конус или круг ставится мышью, цели — все, кто в неё попал; отмена — отмена сотворения
  const area = (opts.targets && !opts.keepArea) ? null : parseArea(s.range);
  // «Отвар из кающегося» (Трансмутация): удваивает радиус знаков «Ирден» и «Магическая ловушка»
  if (area && s.kind === "sign" && /ирден|магическая ловушка/i.test(item.name)
    && actor.effects.some(e => e.active && e.flags?.vedmak?.yrdenDoubleRadius)) {
    area.size *= 2;
  }
  let region = null;
  const zoneColor = ZONE_COLORS[s.element] ?? ZONE_COLORS.mixed;
  let placed = null;
  // Если цель стоит на видимом нижнем/другом этаже (напр. каст с балкона), зона ложится на этаж цели
  const targetZoneLevelId = resolveZoneLevelId(targets, canvas?.level?.id ?? null);
  if (area && zonesAvailable()) {
    if (opts.keepArea && targets.length) {
      const originTok = actorToken(actor);
      const tDoc = targets[0]?.tokenUuid ? fromUuidSync(targets[0].tokenUuid) : null;
      const tTok = tDoc?.object ?? (targets[0]?.actorUuid ? actorToken(resolveActor(targets[0].actorUuid)) : null);
      const autoSh = autoZoneShape(area, originTok, tTok);
      if (autoSh) placed = { shape: autoSh, levelId: targetZoneLevelId };
    } else {
      placed = await placeZone(area, { name: item.name, color: zoneColor, levelId: targetZoneLevelId });
    }
  }
  if (placed?.cancelled) return null;
  const staNeeded = castStaRequired(actor, item, cfg);
  if (staNeeded > 0 && actor.system.sta.value < staNeeded) {
    ui.notifications.warn(`${actor.name}: не хватает Вын (${actor.system.sta.value} из ${staNeeded}).`);
    return null;
  }
  if (otherMaintained.length) {
    const { endMaintained } = await import("../effects.mjs");
    for (const e of otherMaintained) {
      if (actor.effects.has(e.id)) await endMaintained(actor, e.id);
    }
  }
  const resolvedZoneLevel = placed?.levelId ?? targetZoneLevelId;
  if (placed?.shape) {
    const duration = await parseZoneDuration(s.duration, { cost: cfg.cost, doubleRoll: !!actorRuneword(actor, "doubleDurationRoll") });
    // Долгая зона с уроном или статусами бьёт всех внутри в начале каждого хода заклинателя
    const auto = spellAutomation(item);
    const lasting = !!(duration?.rounds || duration?.maintain);
    const repeat = lasting && !!(auto.damage || auto.staDamage || auto.statuses?.some(x => x.status));
    // Аура (Ирден): штраф всем внутри, кроме заклинателя, — ставит и снимает ведущий (magic/zone-effects.mjs)
    const auraDef = zoneAuraFor(item.name);
    const aura = auraDef ? { ...auraDef, value: auraDef.valueFrom === "vigor" ? (d.vigor ?? 0) : cfg.cost, img: item.img } : null;
    region = await createZone(placed.shape, { name: item.name, color: zoneColor, actor, itemName: item.name, duration, maintainItemId: item.id,
      levelId: resolvedZoneLevel,
      extra: { itemId: item.id, repeat, aura, createdRound: game.combat?.started ? game.combat.round : null } });
    targets = zoneTokens(placed.shape, { region, exclude: actorToken(actor), levelId: resolvedZoneLevel }).map(targetInfo);
  }

  // Зона уходит в карточку (config.zone): по ней эффект знает этаж, регион, куда бить конусом или где вспыхнуть кругу
  if (placed?.shape) {
    const z = placed.shape;
    const zElev = levelBaseElevation(canvas?.scene, resolvedZoneLevel);
    cfg = { ...cfg, zone: { type: z.type, x: z.x, y: z.y, radius: z.radius, rotation: z.rotation ?? 0, angle: z.angle ?? null,
      level: resolvedZoneLevel ?? null, regionId: region?.id ?? null, elevation: zElev } };
  }
  const message = await performCast(actor, item, cfg, targets);
  // Заклинание не сработало — зона не нужна
  const works = !!message?.flags?.vedmak?.cast?.works;
  if (region && !works) await removeZones([region]);
  // Сохраняем снимок параметров сотворения на самой зоне, чтобы повторные удары не ломались после очистки чата
  if (region && works && message?.flags?.vedmak?.attack) {
    const atkSnap = foundry.utils.deepClone(message.flags.vedmak.attack);
    atkSnap.targets = [];
    atkSnap.notes = [];
    const castSnap = {
      attack: atkSnap,
      meta: {
        id: item.id, name: item.name, kind: s.kind, level: s.level, element: s.element,
        range: s.range, duration: s.duration, defense: s.defense, defenseText: s.defenseText
      }
    };
    if (region.isOwner) await region.setFlag("vedmak", "zone.castSnap", castSnap);
    else if (game.users.activeGM) await asGM("updateZoneCastSnap", { sceneId: region.parent?.id, regionId: region.id, castSnap, messageId: message.id });
  }
  // Повторное сотворение поддерживаемого заклинания заменяет поддержание (см. performCast), а вместе с ним —
  // и прежние зоны: иначе повтор зоны бил бы с обеих
  if (works && previousZones.length) await removeZones(previousZones);
  return message;
}
