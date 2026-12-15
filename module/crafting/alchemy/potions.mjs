// Эликсиры, отвары, мутагены, токсичность и истечение эффектов алхимии (корник стр. 87–89, 246–255).

import { STATS } from "../../config/stats.mjs";
import { CRAFTING, ALCHEMY_KINDS } from "../../config/crafting.mjs";
import { buildSkillParts } from "../../core/skill-parts.mjs";
import { statusRollMods } from "../../combat/statuses.mjs";
import { performCheck, dialogCheck } from "../../dice/check.mjs";
import { resolveActor } from "../../core/sockets.mjs";
import { registerChatAction, registerLazyChatAction } from "../../core/chat-actions.mjs";
import { startNow, timeIsUp, deleteEffectsSafe, hpBonusOf } from "../../core/effect-lifecycle.mjs";
import { hasLiveMaintainOptional } from "../../magic/timed.mjs";
import { applyStatus } from "../../combat/damage.mjs";
import { alchemyAuto, anyoneCanDrink, rollCount } from "../../config/alchemy-auto.mjs";
import { peEnabled } from "../../config/performance-enhancing.mjs";
import { aggregateDiseaseFlags } from "../../config/diseases-flags.mjs";
import { rollDeathSave } from "../../combat/saves.mjs";
import { abilityLevel } from "../craft.mjs";
import { applyVision, healCritDialog, nearestBerserkTarget } from "../alchemy-triggers.mjs";
import { inCombat, spendOne, esc, once } from "../../util.mjs";
import {
  card, enduranceCheck, baseAlchemyName, activeCardActions, markAlchemyCardFlag,
  isMutant, statusLabel, roundsText, spanText, TRIGGER_KEYS, alchemyEffects, alchemyEffect, exclusive
} from "./common.mjs";

const { DialogV2 } = foundry.applications.api;

// Ленивая регистрация кнопок защиты от бомбы (bombs-traps.mjs грузится по первому броску/нажатию)
const loadBombs = () => import("./bombs-traps.mjs");
registerLazyChatAction("bombDefendReposition", loadBombs);
registerLazyChatAction("bombDefendBlock", loadBombs);
registerLazyChatAction("bombDefendDeflect", loadBombs);

/**
 * Срок состава из текста «Длительности»: {rounds, minutes, rolled}. Кости бросаются («2d6 раундов»);
 * «мгновенно» — один раунд; непонятный текст («до следующей атаки») — без срока, как раньше.
 */
async function durationFromText(text = "") {
  const t = String(text).toLowerCase().replace(/[кk]/g, "d");
  if (/мгновенн/.test(t)) return { rounds: 1, minutes: 0, rolled: false };
  const m = t.match(/(\d*d\d+(?:\s*[+-]\s*\d+)?|\d+)\s*(раунд|минут|час|сут|дн|ден)/);
  if (!m) return { rounds: 0, minutes: 0, rolled: false };
  const rolled = /d/.test(m[1]);
  const n = rolled ? (await new Roll(m[1].replace(/\s/g, "")).evaluate()).total : Number(m[1]);
  const unit = m[2];
  if (unit === "раунд") return { rounds: n, minutes: 0, rolled };
  const minutes = unit === "минут" ? n : unit === "час" ? n * 60 : n * 1440;
  return { rounds: 0, minutes, rolled };
}

/* --------------------------------- Выпить --------------------------------- */

export async function drink(actor, item, { skipDialog = false, transmutate = true } = {}) {
  const s = item.system;
  const u = s.use;
  const lines = [s.effect];
  const rolls = [];

  // «Журнал медика» (#1): Бешенство (водобоязнь) — невозможно пить эликсиры и жидкости
  if (aggregateDiseaseFlags(actor).hydrophobia) {
    ui.notifications.warn(`${actor.name} страдает водобоязнью (Бешенство) — приступ рвоты, выпить «${item.name}» невозможно!`);
    return card(actor, item.name, ["Водобоязнь (Бешенство): судорожный приступ рвоты — персонаж не может выпить жидкость и теряет действие."],
      { subtitle: ALCHEMY_KINDS[s.kind] });
  }

  const witcherBrew = ["elixir", "decoction"].includes(s.kind) && !anyoneCanDrink(item);

  // Не-мутант и ведьмачий эликсир (стр. 246)
  if (witcherBrew && actor.type === "character" && !isMutant(actor)) {
    const check = await enduranceCheck(actor, s.poisonDc || CRAFTING.toxicitySaveDc, `${item.name}: не-мутант`);
    if (!check?.success) {
      await spendOne(item);
      await applyStatus(actor, "poisoned");
      return card(actor, item.name, ["Организм не выдержал ведьмачьего эликсира: персонаж отравлен, эффект не действует."],
        { subtitle: ALCHEMY_KINDS[s.kind], flags: { fx: { kind: "drink", color: "green" } } });
    }
  }

  // «Лорды и земли» (стр. 12), черта низушка «Защита против магии»: ведьмачьи эликсиры и магические зелья
  // не приносят низушкам пользы (даже если проверка Стойкости пройдена и в том числе «Обычные эликсиры» Родольфа).
  if (actor.type === "character" && actor.system.raceKey === "halfling" && ["elixir", "decoction"].includes(s.kind) && !u.clearToxicity) {
    await spendOne(item);
    return card(actor, item.name, ["Защита против магии (низушек): эликсиры и отвары не приносят низушкам пользы — положительный эффект не действует."],
      { subtitle: ALCHEMY_KINDS[s.kind], flags: { fx: { kind: "drink", color: "green" } } });
  }

  // «Белый мёд»: токсичность в ноль, все эликсиры отменены
  if (u.clearToxicity) {
    const ids = alchemyEffects(actor).map(e => e.id);
    if (ids.length) await deleteEffectsSafe(actor, ids, { vedmakToxicityChecked: true, vedmakPhoenixSafe: true });
    if (actor.system.toxicity) await actor.update({ "system.toxicity.value": 0 }, { vedmakToxicityChecked: true });
    if (actor.statuses.has("poisoned")) await actor.toggleStatusEffect("poisoned", { active: false });
    lines.push(`Отменено эликсиров и отваров: ${ids.length}.`);
  }

  // Справочник автоматики по названию (config/alchemy-auto.mjs)
  const auto = alchemyAuto(item.name) ?? {};
  const effectiveToxicity = auto.toxicityOverride ?? s.toxicity;

  // Особый эликсир «Белая чайка» (Расширенная алхимия)
  if (auto.whiteGull && peEnabled()) {
    const medLvl = abilityLevel(actor, "Медитация");
    await spendOne(item);
    if (medLvl > 0) {
      const active = alchemyEffects(actor);
      const pauseMin = medLvl * 60;
      const roundSec = CONFIG.time.roundTime || 3;
      const updates = [];
      let roundPaused = 0;
      for (const e of active) {
        if (e.duration?.units === "minutes" && Number(e.duration.value) > 0) {
          updates.push({ _id: e.id, "duration.value": Number(e.duration.value) + pauseMin });
        } else if (e.duration?.units === "seconds" && Number(e.duration.value) > 0) {
          updates.push({ _id: e.id, "duration.value": Number(e.duration.value) + pauseMin * 60 });
        } else if (Number(e.flags?.vedmak?.timed?.rounds) > 0) {
          const remRounds = Number(e.flags.vedmak.timed.rounds);
          if (inCombat(actor)) {
            updates.push({ _id: e.id, "flags.vedmak.timed.rounds": remRounds + Math.round((pauseMin * 60) / roundSec) });
          } else {
            updates.push({
              _id: e.id,
              "flags.vedmak.timed.rounds": 0,
              start: startNow(),
              duration: { value: remRounds * roundSec + pauseMin * 60, units: "seconds", expiry: null, expired: false }
            });
          }
          roundPaused++;
        }
      }
      if (updates.length) await actor.updateEmbeddedDocuments("ActiveEffect", updates);
      lines.push(`Транс Медитации (уровень ${medLvl}): длительность активных составов (${updates.length}${roundPaused ? `, в т.ч. раундовых: ${roundPaused}` : ""}) приостановлена на срок до ${medLvl} ч.`);
      return card(actor, item.name, lines, { subtitle: ALCHEMY_KINDS[s.kind], flags: { fx: { kind: "drink", color: "violet" } } });
    }
    // Нет навыка Медитация — действует как Галлюциноген (Стойкость СЛ 15, иначе галлюцинации 1d10 раундов)
    const check = await enduranceCheck(actor, 15, `${item.name}: Галлюциноген`);
    if (check && !check.success) {
      const dur = await rollCount("1d10");
      await applyStatus(actor, "hallucinating", dur);
      lines.push(`Нет способности «Медитация»: действует как Галлюциноген — Стойкость провалена, галлюцинации на ${roundsText(dur)}.`);
    } else {
      lines.push("Нет способности «Медитация»: действует как Галлюциноген — Стойкость СЛ 15 пройдена.");
    }
    return card(actor, item.name, lines, { subtitle: ALCHEMY_KINDS[s.kind], flags: { fx: { kind: "drink", color: "violet" } } });
  }

  // Особый эликсир «Чёрная чайка» (Расширенная алхимия)
  if (auto.blackSeagull && peEnabled()) {
    const ironLvl = abilityLevel(actor, "Крепкий желудок");
    if (ironLvl <= 0) {
      await spendOne(item);
      const isDying = (actor.system.hp?.value ?? 0) < 0;
      const saveMsg = await rollDeathSave(actor, { reason: item.name, trackPenalty: isDying });
      const survived = saveMsg?.flags?.vedmak?.save?.success !== false;
      if (survived) {
        await applyStatus(actor, "poisoned");
        await alchemyEffect(actor, item, { minutes: 12 * 60, statuses: ["unconscious"] });
        lines.push("Нет способности «Крепкий желудок»! Испытание против смерти пройдено: отравлен и без сознания на 12 часов.");
      } else {
        lines.push("Нет способности «Крепкий желудок»! Испытание против смерти провалено.");
      }
      return card(actor, item.name, lines, { subtitle: ALCHEMY_KINDS[s.kind], flags: { fx: { kind: "drink", color: "red" } } });
    }
    await spendOne(item);
    await alchemyEffect(actor, item, {
      minutes: 12 * 60,
      statuses: ["unconscious", "hallucinating"],
      triggers: { blackSeagull: { ironStomach: ironLvl }, blackSeagullHoursLeft: 12 }
    });
    lines.push(`Крепкий желудок (${ironLvl}): 12-часовой сон с галлюцинациями (до +${ironLvl * 12} ПЗ, по ${ironLvl} ПЗ/ч). Урон от ядов, кровотечений и болезней приостановлен.`);
    return card(actor, item.name, lines, {
      subtitle: ALCHEMY_KINDS[s.kind],
      buttons: [{ action: "blackSeagullHeal", label: `Восстановить ПЗ (+${ironLvl} за час)` }],
      flags: { blackSeagullHeal: ironLvl, fx: { kind: "drink", color: "violet" } }
    });
  }

  const sameBase = baseAlchemyName(item.name);
  const replacedTox = alchemyEffects(actor)
    .filter(e => baseAlchemyName(e.flags.vedmak.alchemy.itemName) === sameBase)
    .reduce((sum, e) => sum + (e.active ? (e.flags.vedmak.alchemy.toxicity || 0) : 0), 0);
  const toxBefore = actor.type === "character" ? toxicityNow(actor) : { total: 0, max: 100 };
  const overToxicity = actor.type === "character"
    && (toxBefore.total - replacedTox + (effectiveToxicity || 0)) > (toxBefore.max ?? 100);
  const hasIgnoreToxicityBlock = actor.effects.some(e => e.active && e.flags?.vedmak?.ignoreToxicityBlock);
  // Передозировка токсичности (>100%): без Трансмутации Василиска/Куролиска состав добавляет токсичность и запускает отравление,
  // но положительные бонусы (changes, ПЗ, Вын, триггеры, зрение, снятие статусов) НЕ применяются (стр. 247).
  const toxicityBlocked = actor.type === "character" && effectiveToxicity > 0 && overToxicity && !hasIgnoreToxicityBlock;

  if (!toxicityBlocked) {
    for (const st of new Set([...(u.removeStatuses ?? []), ...(auto.removeStatuses ?? []), ...(auto.immune ?? [])])) {
      if (!actor.statuses.has(st)) continue;
      if (st === "poisoned" && overToxicity && toxicPoisonEffect(actor)) {
        const nonToxic = actor.effects.filter(e => e.statuses?.has("poisoned") && !e.flags?.vedmak?.toxicPoison).map(e => e.id);
        if (nonToxic.length) {
          await actor.deleteEmbeddedDocuments("ActiveEffect", nonToxic);
          lines.push(`Снято: ${statusLabel(st)} (отравление токсичностью сохраняется).`);
        }
        continue;
      }
      await actor.toggleStatusEffect(st, { active: false });
      lines.push(`Снято: ${statusLabel(st)}.`);
    }
  }

  // Проверка Стойкости при приёме (ароматное зелье, фисштех): провал — состояния эффекта
  let failStatuses = [];
  let failMinutes = 0;
  if (auto.save) {
    const check = await enduranceCheck(actor, auto.save.dc, `${item.name}: Стойкость`);
    if (check && !check.success) {
      failStatuses = auto.save.statuses ?? [];
      failMinutes = auto.save.minutes ?? 0;
      lines.push(`Стойкость не пройдена: ${failStatuses.map(statusLabel).join(", ")}${failMinutes ? ` на ${failMinutes} минут` : ""}.`);
    } else if (check) lines.push("Стойкость пройдена — состав не подействовал.");
  }

  // Мгновенное: Выносливость, лечение крита (только если не заблокировано передозировкой токсичности)
  if (!toxicityBlocked) {
    if (auto.restore?.sta) {
      const r = await new Roll(auto.restore.sta).evaluate();
      rolls.push(r);
      const sta = Math.min(actor.system.sta.max, actor.system.sta.value + r.total);
      await actor.update({ "system.sta.value": sta });
      lines.push(`+${r.total} Вын (${sta} из ${actor.system.sta.max}).`);
    }
    if (auto.healCrit) lines.push(...await healCritDialog(actor));
  }

  // Изменения эффекта: из предмета и из справочника; ПБ и вес считаются в момент приёма
  let changes = toxicityBlocked ? [] : [...foundry.utils.deepClone(s.changes), ...(auto.changes ?? [])];
  // Несовместимость бонуса ПЗ «Отвара из мантикоры» и «Полнолуния»
  let hpNowVal = toxicityBlocked ? 0 : (auto.hpNow ?? 0);
  let tempHealVal = toxicityBlocked ? 0 : (u.heal ?? 0);
  const itemKeyNorm = baseAlchemyName(item.name);
  if (!toxicityBlocked && auto.noStackFullMoon && alchemyEffects(actor).some(e => baseAlchemyName(e.name) === "полнолуние")) {
    changes = changes.filter(c => c.key !== "system.fx.hp");
    hpNowVal = 0;
    lines.push("«Полнолуние» уже действует: бонус +50 ПЗ не суммируется.");
  } else if (!toxicityBlocked && itemKeyNorm === "полнолуние" && alchemyEffects(actor).some(e => baseAlchemyName(e.name) === "отвар из мантикоры")) {
    changes = changes.filter(c => c.key !== "system.fx.hp");
    hpNowVal = 0;
    tempHealVal = 0;
    lines.push("«Отвар из мантикоры» уже действует: бонус ПЗ от «Полнолуния» не суммируется.");
  }
  const fx = (key, value) => changes.push({ key, type: "add", value, phase: "initial" });
  if (!toxicityBlocked && auto.spPerFreeEnc) {
    const d = actor.system.derived;
    const free = Math.max(0, (d.enc ?? 0) - (d.carried ?? 0));
    const sp = Math.floor(free / 10) * auto.spPerFreeEnc;
    if (sp) fx("system.fx.sp", sp);
    lines.push(`Свободно ${free} ед. веса: +${sp} ПБ всех частей тела.`);
  }
  if (!toxicityBlocked && auto.doubleEnc) {
    // При повторном приёме «Отвара из беса» исключаем уже действующий бонус того же отвара,
    // чтобы грузоподъёмность обновлялась (2×), а не разгонялась 2× → 3× → 4×
    const prevEncBonus = alchemyEffects(actor)
      .filter(e => e.active && baseAlchemyName(e.flags?.vedmak?.alchemy?.itemName) === sameBase)
      .reduce((sum, e) => sum + (e.system?.changes ?? [])
        .filter(c => c.key === "system.fx.enc")
        .reduce((s, c) => s + (Number(c.value) || 0), 0), 0);
    const baseEnc = Math.max(0, (actor.system.derived.enc ?? 0) - prevEncBonus);
    fx("system.fx.enc", baseEnc);
    lines.push(`Переносимый вес: ${baseEnc * 2}.`);
  }
  // Временные ПЗ (u.heal): гарантируем бонус к максимуму ПЗ на эффекте, чтобы effect-lifecycle откатил их при истечении
  if (!toxicityBlocked && tempHealVal > 0) {
    const existingHpBonus = hpBonusOf(changes);
    if (existingHpBonus < tempHealVal) {
      fx("system.fx.hp", tempHealVal - existingHpBonus);
    }
  }
  let rounds = auto.roundsOverride !== undefined
    ? await rollCount(auto.roundsOverride)
    : (auto.minutesOverride !== undefined ? 0 : s.durationRounds);
  if (!rounds && !s.durationMinutes && auto.minutesOverride === undefined && auto.roundsOverride === undefined && auto.rounds) {
    rounds = await rollCount(auto.rounds);
    if (!Number.isFinite(Number(auto.rounds))) lines.push(`Действует ${roundsText(rounds)}.`);
  }
  // Минуты, часы и дни справочника — числом или формулой («1d6*30», «1d10» часов, «1d2» дней)
  let autoMinutes = 0;
  if (auto.minutesOverride !== undefined) {
    autoMinutes = await rollCount(auto.minutesOverride);
  } else if (!rounds && !s.durationMinutes && auto.roundsOverride === undefined && (auto.minutes || auto.hours || auto.days)) {
    autoMinutes = await rollCount(auto.minutes) + 60 * await rollCount(auto.hours) + 1440 * await rollCount(auto.days);
    const rolled = (auto.minutes && !Number.isFinite(Number(auto.minutes)))
      || (auto.hours && !Number.isFinite(Number(auto.hours)))
      || (auto.days && !Number.isFinite(Number(auto.days)));
    if (rolled) lines.push(`Действует ${spanText(0, autoMinutes)}.`);
  }
  // Срок только текстом («2d6 раундов», «30 минут», «24 часа», «мгновенно»): без него эффект и токсичность
  // висели бы вечно. Мгновенный состав держит токсичность один раунд — ради проверки порога (стр. 247)
  let textMinutes = 0;
  if (!rounds && !s.durationMinutes && !auto.rounds && !autoMinutes && auto.minutesOverride === undefined && auto.roundsOverride === undefined) {
    const parsed = await durationFromText(s.duration);
    if (parsed.rounds) { rounds = parsed.rounds; if (parsed.rolled) lines.push(`Действует ${roundsText(rounds)}.`); }
    textMinutes = parsed.minutes;
  }
  // Провал проверки с собственным сроком (фисштех — дезориентация на полчаса) задаёт срок эффекта
  let minutes = failMinutes
    || (auto.minutesOverride !== undefined ? autoMinutes : (auto.roundsOverride !== undefined ? 0 : (s.durationMinutes || autoMinutes || textMinutes || 0)));
  if (failMinutes) rounds = 0;
  // Дистилляция (×1.5): применяем к итоговой длительности, если числовые поля предмета не были умножены заранее
  const distillMult = Number(item.flags?.vedmak?.distillMult) || 0;
  if (distillMult > 1 && !failMinutes) {
    const alreadyScaled = !!item.flags?.vedmak?.distillScaledFields && (
      (rounds > 0 && rounds === s.durationRounds && auto.roundsOverride === undefined)
      || (minutes > 0 && minutes === s.durationMinutes && auto.minutesOverride === undefined)
    );
    if (!alreadyScaled) {
      if (rounds > 0) rounds = Math.max(1, Math.floor(rounds * distillMult));
      if (minutes > 0) minutes = Math.max(1, Math.floor(minutes * distillMult));
    }
    if (rounds || minutes) lines.push(`Дистилляция (×${distillMult}): итоговая длительность ${spanText(rounds, minutes)}.`);
  }
  const regen = toxicityBlocked ? 0 : (u.regen || auto.regen || 0);
  const triggers = toxicityBlocked ? {} : Object.fromEntries(TRIGGER_KEYS.filter(k => auto[k]).map(k => [k, foundry.utils.deepClone(auto[k])]));

  // Способность ведьмака «Трансмутация» (ветвь «Мутант», СЛ 18): активирует дополнительный эффект отвара
  if (!toxicityBlocked && peEnabled() && s.kind === "decoction" && auto.transmutation) {
    const transmLvl = abilityLevel(actor, "Трансмутация");
    if (transmLvl > 0) {
      let doTransm = transmutate;
      if (!skipDialog) {
        doTransm = await DialogV2.confirm({
          window: { title: `Трансмутация: ${item.name}`, icon: "fa-solid fa-flask" },
          classes: ["vedmak", "vedmak-dialog"],
          content: `<p>Попытаться усилить отвар способностью <b>«Трансмутация»</b> (Тел + ${transmLvl}, СЛ <b>18</b>)?</p>`
            + (auto.transmutation.note ? `<p class="hint">${foundry.utils.escapeHTML(auto.transmutation.note)}</p>` : "")
        });
      }
      if (doTransm) {
        const parts = [
          { label: STATS.body.label, value: actor.system.stats.body.effective, always: true },
          { label: "Трансмутация", value: transmLvl, always: true },
          ...statusRollMods(actor, "skill")
        ];
        const check = await performCheck({ actor, title: `Трансмутация: ${item.name}`, subtitle: "СЛ 18", parts, dc: 18, toChat: false });
        if (check?.rolls?.length) rolls.push(...check.rolls);
        if (check?.success) {
          const tr = auto.transmutation;
          if (tr.changes?.length) changes.push(...foundry.utils.deepClone(tr.changes));
          if (tr.immune?.length) {
            triggers.immune = [...new Set([...(triggers.immune ?? []), ...tr.immune])];
            for (const st of tr.immune) {
              if (actor.statuses.has(st)) {
                await actor.toggleStatusEffect(st, { active: false });
                lines.push(`Снято (Трансмутация): ${statusLabel(st)}.`);
              }
            }
          }
          for (const k of TRIGGER_KEYS) {
            if (k !== "immune" && tr[k] !== undefined) triggers[k] = foundry.utils.deepClone(tr[k]);
          }
          triggers.transmuted = true;
          lines.push(`Трансмутация (${check.total} против СЛ 18) — успех! ${tr.note || ""}`.trim());
        } else if (check) {
          lines.push(`Трансмутация (${check.total} против СЛ 18) — провал: действует только основной эффект отвара.`);
        }
      }
    }
  }
  // Адреналиновый эликсир: при смерти — испытания против смерти удаются сами, иначе нет штрафов порога ранения
  if (!toxicityBlocked && auto.adrenaline) {
    if (actor.system.hp.value < 0) {
      triggers.autoDeathSave = true;
      lines.push(`${roundsText(rounds)}: испытания против смерти удаются сами (штраф всё равно растёт); СЛ стабилизации −5.`);
    } else {
      fx("system.fx.ignoreWound", 1);
      lines.push(`${roundsText(rounds)}: нет штрафов порога ранения.`);
    }
  }
  const statuses = toxicityBlocked
    ? [...new Set(failStatuses)]
    : [...new Set([...(auto.statuses ?? []), ...failStatuses])];
  // Проверка пройдена и больше ничего нет — эффекта нет (фисштех без последствий)
  const onlySave = auto.save && !failStatuses.length && !changes.length && !effectiveToxicity;
  const buttons = [];
  // Зелье берсерка: Стойкость сразу после приёма; дальше — в начале каждого хода (combat.mjs и кнопка карточки)
  let berserkTargetFlag = null;
  if (!toxicityBlocked && auto.berserk) {
    const check = await enduranceCheck(actor, auto.berserk.dc, `${item.name}: исступление`);
    const frenzied = check ? !check.success : true;
    triggers.berserk = { ...triggers.berserk, frenzied };
    if (check?.success) {
      lines.push(`Стойкость ${check.total} против СЛ ${auto.berserk.dc} пройдена: исступление пока сдержано. В начале каждого хода — новая проверка.`);
    } else {
      const near = nearestBerserkTarget(actor);
      lines.push(`Стойкость ${check?.total ?? "—"} против СЛ ${auto.berserk.dc} не пройдена — исступление: в свой ход атакует ближайшего.${near ? ` Ближайшая цель: ${near.name} (${near.distance} м).` : ""} В начале каждого хода — Стойкость СЛ ${auto.berserk.dc}.`);
      if (near) {
        berserkTargetFlag = { tokenUuid: near.tokenUuid, actorUuid: near.actorUuid, name: near.name, distance: near.distance };
        buttons.push({ action: "berserkFocusTarget", label: `Цель: ${near.name} (${near.distance} м)` });
      }
    }
    buttons.push({ action: "berserkSave", label: `Стойкость СЛ ${auto.berserk.dc}` });
  }
  if (!toxicityBlocked && auto.succubusTears) {
    buttons.push({ action: "succubusMadness", label: `Если здоров: помутнение (${auto.succubusTears.hours} ч)` });
  }

  // Эффект с длительностью (при передозировке сохраняем эффект только для учёта токсичности и негативных статусов)
  const hasEffect = !onlySave && !auto.noEffect && (rounds || minutes || effectiveToxicity || changes.length || regen || tempHealVal
    || (!toxicityBlocked && auto.regen !== undefined) || (!toxicityBlocked && auto.vision) || Object.keys(triggers).length || statuses.length);
  if (hasEffect) {
    const created = await alchemyEffect(actor, item, {
      changes, rounds, minutes, regen,
      keepRegen: !toxicityBlocked && auto.regen !== undefined,
      triggers, statuses, toxicity: effectiveToxicity
    });
    const overridden = auto.rounds || auto.roundsOverride !== undefined || auto.minutes || auto.minutesOverride !== undefined || auto.hours || auto.days || failMinutes;
    if (s.duration && !overridden) lines.push(`Длительность: ${s.duration}.`);
    if (statuses.length && created) lines.push(`Состояние: ${statuses.map(statusLabel).join(", ")}.`);
    if (!toxicityBlocked && auto.vision && created) {
      const n = await applyVision(actor, created, auto.vision);
      if (n) lines.push(`Зрение токена: ${auto.vision.visionMode === "darkvision" ? "в темноте" : auto.vision.visionMode}, ${auto.vision.range} м.`);
    }
  }
  if (toxicityBlocked) {
    lines.push("Передозировка токсичности: порог превышен — положительные эффекты состава не действуют!");
  }
  // Сверх максимума ПЗ эликсир даёт и сами ПЗ («Анаболические стероиды», «Укрепитель» и любой бафф system.fx.hp): максимум уже поднят эффектом
  const fxHpBonus = toxicityBlocked ? 0 : hpBonusOf(changes);
  const hpGain = toxicityBlocked ? 0 : (hpNowVal || (!tempHealVal ? fxHpBonus : 0));
  if (hpGain > 0) {
    const hp = actor.system.hp;
    const value = Math.min(hp.max, hp.value + hpGain);
    if (value > hp.value) {
      // Временный бонус к макс. ПЗ (system.fx.hp) — не лечение: Глиф восстановления не должен добавлять постоянные ПЗ
      const isTempHpGrant = !hpNowVal && fxHpBonus > 0;
      await actor.update({ "system.hp.value": value }, isTempHpGrant ? { vedmakNoHealGlyph: true } : {});
      lines.push(`+${value - hp.value} ПЗ (${value} из ${hp.max}).`);
    }
  }
  if (!toxicityBlocked && auto.staNow) {
    const sta = actor.system.sta;
    const value = Math.min(sta.max, sta.value + auto.staNow);
    if (value > sta.value) {
      await actor.update({ "system.sta.value": value });
      lines.push(`+${value - sta.value} Вын (${value} из ${sta.max}).`);
    }
  }
  // Зависимость (фисштех — стр. 32)
  if (auto.addiction) {
    const check = await enduranceCheck(actor, auto.addiction, `${item.name}: зависимость`);
    if (check) lines.push(check.success ? `Стойкость СЛ ${auto.addiction} против зависимости пройдена.`
      : `Стойкость СЛ ${auto.addiction} не пройдена — зависимость.`);
  }
  if (!toxicityBlocked && auto.note) lines.push(auto.note);
  if (!toxicityBlocked && tempHealVal > 0) {
    const hp = actor.system.hp;
    const nextHp = Math.min(hp.max, hp.value + tempHealVal);
    if (nextHp > hp.value) {
      await actor.update({ "system.hp.value": nextHp }, { vedmakNoHealGlyph: true });
      lines.push(`+${nextHp - hp.value} временных ПЗ (${nextHp} из ${hp.max}; откатятся при истечении эффекта).`);
    }
  }
  await spendOne(item);

  // Токсичность (стр. 247)
  if (effectiveToxicity && actor.type === "character") {
    const t = actor.system.toxicity;
    const cockatriceTransm = actor.effects.some(e => e.active && e.flags?.vedmak?.ignoreToxicityBlock);
    lines.push(`Токсичность: ${t.total}% из ${t.max}%.`);
    if (t.total > t.max) {
      await applyToxicPoison(actor);
      lines.push(cockatriceTransm
        ? "Порог превышен — персонаж отравлен, но «Трансмутация: Отвар из куролиска» сохраняет действие эликсиров!"
        : "Порог превышен — персонаж отравлен, пока токсичность не спадёт или он не пройдёт Стойкость СЛ 18 (это отменит последний эликсир).");
      buttons.push({ action: "toxicitySave", label: "Стойкость СЛ 18" });
    } else if (await clearToxicPoison(actor)) {
      lines.push("Токсичность в пределах порога — отравление от неё прошло.");
    }
  }
  return card(actor, item.name, lines, { subtitle: ALCHEMY_KINDS[s.kind], buttons, rolls,
    flags: {
      ...(auto.succubusTears ? { succubusHours: auto.succubusTears.hours } : {}),
      ...(berserkTargetFlag ? { berserkTarget: berserkTargetFlag } : {}),
      fx: { kind: "drink", color: s.kind === "elixir" ? "violet" : s.kind === "decoction" ? "red" : "green" }
    } });
}

registerChatAction("blackSeagullHeal", async message => {
  const f = message.flags.vedmak?.alchemy ?? {};
  const actor = resolveActor(f.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Лечение применяет владелец персонажа или ведущий.");
  const eff = actor.effects.find(e => e.active && e.flags?.vedmak?.blackSeagull);
  if (!eff) return ui.notifications.warn(`${actor.name}: эффект «Чёрной чайки» не активен.`);
  const lockKey = `bs:${eff.id}`;
  if (activeCardActions.has(lockKey)) return;
  const left = Number(eff.flags.vedmak.blackSeagullHoursLeft ?? 0);
  if (left <= 0) return ui.notifications.info("«Чёрная чайка»: все 12 часов восстановления уже использованы.");
  const heal = Number(eff.flags.vedmak.blackSeagull?.ironStomach) || Number(f.blackSeagullHeal) || abilityLevel(actor, "Крепкий желудок");
  if (!(heal > 0)) return;
  activeCardActions.add(lockKey);
  try {
    await eff.setFlag("vedmak", "blackSeagullHoursLeft", left - 1);
    const hp = actor.system.hp;
    const next = Math.min(hp.max, hp.value + heal);
    await actor.update({ "system.hp.value": next });
    ui.notifications.info(`«Чёрная чайка»: ${actor.name} восстанавливает +${next - hp.value} ПЗ (${next}/${hp.max}; осталось ${left - 1} из 12 ч).`);
  } finally {
    activeCardActions.delete(lockKey);
  }
});

registerChatAction("toxicitySave", async message => {
  const actor = resolveActor(message.flags.vedmak?.alchemy?.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Бросок делает владелец персонажа или ведущий.");
  if (!toxicPoisonEffect(actor)) return ui.notifications.info(`${actor.name}: отравления от токсичности сейчас нет.`);
  const check = await enduranceCheck(actor, CRAFTING.toxicitySaveDc, "Токсичность");
  if (!check?.success) return;
  const last = alchemyEffects(actor).filter(e => (Number(e.flags?.vedmak?.alchemy?.toxicity) || 0) > 0).at(-1);
  if (last) await deleteEffectsSafe(actor, [last.id], { vedmakToxicityChecked: true, vedmakPhoenixSafe: true });
  // Пересчитываем оставшуюся токсичность: снимаем отравление ТОЛЬКО если она <= max
  const tAfter = toxicityNow(actor);
  if (tAfter.total <= tAfter.max) {
    await dropToxicPoison(actor);
    return card(actor, "Токсичность", [
      `Отравление прошло${last ? `; эффект «${last.name}» отменён` : ""} (токсичность: ${tAfter.total}% из ${tAfter.max}%).`
    ]);
  }
  return card(actor, "Токсичность", [
    `${last ? `Эффект «${last.name}» отменён, но ` : ""}токсичность всё ещё выше порога (${tAfter.total}% из ${tAfter.max}%) — отравление сохраняется.`
  ], { buttons: [{ action: "toxicitySave", label: `Стойкость СЛ ${CRAFTING.toxicitySaveDc}` }] });
});

/* ------------------------- Отравление токсичностью ------------------------- */

/** Эффект «Отравлен», наложенный токсичностью (флаг `toxicPoison`). */
const toxicPoisonEffect = actor => actor.effects.find(e => e.flags?.vedmak?.toxicPoison);

/**
 * Отравить токсичностью — отдельным эффектом «Отравление (токсичность)», независимым от яда оружия и прочих
 * отравлений: статус `poisoned` у актора один, а их эффектов может быть несколько. Такой эффект без срока,
 * снимает его только порог (clearToxicPoison) или проверка Стойкости; `toggleStatusEffect` вернул бы чужой
 * эффект того же статуса, и флаг токсичности смешался бы со сроком яда.
 */
function applyToxicPoison(actor) {
  return exclusive(actor, async () => {
    if (toxicPoisonEffect(actor)) return;
    const base = (await CONFIG.ActiveEffect.documentClass.fromStatusEffect("poisoned", { parent: actor })).toObject();
    delete base._id;
    base.name = "Отравление (токсичность)";
    base.statuses = ["poisoned"];
    foundry.utils.setProperty(base, "flags.vedmak.toxicPoison", true);
    await actor.createEmbeddedDocuments("ActiveEffect", [base]);
  });
}

/** Снять отравление от токсичности без проверки порога (Стойкость пройдена). */
async function dropToxicPoisonNow(actor) {
  const effect = toxicPoisonEffect(actor);
  if (!effect || !actor.effects.has(effect.id)) return false;
  await actor.deleteEmbeddedDocuments("ActiveEffect", [effect.id]);
  return true;
}
const dropToxicPoison = actor => exclusive(actor, () => dropToxicPoisonNow(actor));

/** Токсичность сейчас: по самим эффектам, а не по подготовленным данным — они могут ещё не пересчитаться. */
function toxicityNow(actor) {
  let total = actor.system.toxicity.value ?? 0;
  for (const e of actor.effects) {
    const tox = e.flags?.vedmak?.alchemy?.toxicity;
    if (tox && e.active) total += tox;
  }
  return { total, max: actor.system.toxicity.max };
}

/**
 * Отравление от токсичности длится, пока она выше порога (стр. 247): как только спала — снимаем.
 * @returns {Promise<boolean>} снято ли
 */
async function clearToxicPoisonNow(actor) {
  if (actor?.type !== "character" || !toxicPoisonEffect(actor)) return false;
  const t = toxicityNow(actor);
  if (t.total > t.max) return false;
  return dropToxicPoisonNow(actor);
}
export const clearToxicPoison = actor => actor?.type === "character"
  ? exclusive(actor, () => clearToxicPoisonNow(actor)) : Promise.resolve(false);

// Эликсир или отвар снят (истёк, отменён, удалён руками) или ручная токсичность уменьшена — проверить порог.
// Проверяет тот, кто внёс изменение; начало хода (expireAlchemy) проверяет само и пишет об этом в чат.
Hooks.on("deleteActiveEffect", (effect, options, userId) => {
  if (!effect.flags?.vedmak?.alchemy || options.vedmakToxicityChecked || userId !== game.user.id) return;
  if (effect.parent?.documentName !== "Actor") return;
  clearToxicPoison(effect.parent).catch(err => console.warn("vedmak | отравление токсичностью", err));
});
Hooks.on("updateActor", (actor, changes, options, userId) => {
  if (changes.system?.toxicity?.value === undefined || options.vedmakToxicityChecked || userId !== game.user.id) return;
  clearToxicPoison(actor).catch(err => console.warn("vedmak | отравление токсичностью", err));
});

/* --------------------------------- Мутаген --------------------------------- */

export async function applyMutagen(actor, item) {
  if (!actor || !item) return null;
  const s = item.system;
  if (s.applied || item.flags?.vedmak?.mutagen?.applied) return ui.notifications.info(`«${item.name}» уже принят.`);
  return once(actor, `applyMutagen:${item.id}`, async () => {
    // Вживлённые руны и глифы гнёзд мутагенов не занимают
    const countApplied = () => actor.items.filter(i => i.type === "alchemical" && i.system.isMutagen && i.system.applied && !i.flags?.vedmak?.implant).length;
    const applied = countApplied();
    if (applied >= CRAFTING.mutagenLimit) return ui.notifications.warn(`Уже принято ${applied} мутагена — больше нельзя.`);
    const ok = await DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: item.name },
      content: `<p>${esc(s.effect)}</p><p>Час подготовки и проверка Алхимии со СЛ <b>${s.mutagen.dc}</b>. Эффект постоянный, удалить мутаген нельзя.</p>
        ${isMutant(actor) ? "" : "<p class=\"warn\">Персонаж не мутант: мутаген отравит его (Стойкость или Первая помощь СЛ 18). Маг со способностью «Мутация» может мутировать подопытного.</p>"}`
    });
    if (!ok) return null;
    const check = await dialogCheck({ actor, title: `Мутаген: ${item.name}`, parts: buildSkillParts(actor, "alchemy"), dc: s.mutagen.dc });
    if (!check) return null;

    return exclusive(actor, async () => {
      const liveItem = actor.items.get(item.id);
      if (!liveItem || (Number(liveItem.system?.quantity ?? 1) || 0) <= 0) {
        return ui.notifications.warn("Мутаген больше не найден в инвентаре.");
      }
      const liveSys = liveItem.system;
      if (liveSys.applied || liveItem.flags?.vedmak?.mutagen?.applied) {
        return ui.notifications.info(`«${liveItem.name}» уже принят.`);
      }
      if (!check.success) {
        await spendOne(liveItem);
        return card(actor, liveItem.name, ["Подготовка не удалась — мутаген испорчен."], { subtitle: ALCHEMY_KINDS.mutagen });
      }
      if (!isMutant(actor)) {
        await applyStatus(actor, "poisoned");
        await spendOne(liveItem);
        return card(actor, liveItem.name, ["Простые люди и нелюди не могут использовать мутагены: персонаж отравлен (Стойкость или Первая помощь СЛ 18)."],
          { subtitle: ALCHEMY_KINDS.mutagen, buttons: [{ action: "mutagenSave", label: "Стойкость СЛ 18" }] });
      }
      // Повторно проверяем лимит гнёзд мутагенов ПОСЛЕ асинхронных окон и броска
      const appliedNow = countApplied();
      if (appliedNow >= CRAFTING.mutagenLimit) {
        return ui.notifications.warn(`Уже принято ${appliedNow} мутагена — больше нельзя.`);
      }
      if ((liveSys.quantity ?? 1) > 1) {
        await liveItem.update({ "system.quantity": liveSys.quantity - 1 });
        const data = liveItem.toObject();
        delete data._id;
        data.system.quantity = 1;
        data.system.applied = true;
        await actor.createEmbeddedDocuments("Item", [data]);
      } else {
        await liveItem.update({ "system.applied": true });
      }
      return card(actor, liveItem.name, [liveSys.effect, `Малая мутация: ${liveSys.mutagen.minor}.`],
        { subtitle: "Мутаген принят", flags: { fx: { kind: "drink", color: liveSys.mutagen.color || "red" } } });
    });
  });
}

/** Кнопка «Стойкость» в карточке хода и алхимии под зельем берсерка / ловушкой «Бешенство». */
registerChatAction("berserkSave", async (message, button) => {
  const actor = resolveActor(button?.dataset.actor) ?? resolveActor(button?.dataset.fallback)
    ?? resolveActor(message.flags.vedmak?.alchemy?.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Бросок делает владелец персонажа или ведущий.");
  const effect = actor.effects.find(e => e.active && e.flags?.vedmak?.berserk);
  if (!effect) return ui.notifications.info(`${actor.name}: действие исступления уже закончилось.`);
  const dc = effect.flags.vedmak.berserk.dc ?? 16;
  const check = await enduranceCheck(actor, dc, `${effect.name}: исступление`);
  if (!check) return;
  if (!check.success) {
    await effect.setFlag("vedmak", "berserk.frenzied", true);
    const near = nearestBerserkTarget(actor);
    const alertLines = [
      `Исступление активно! В этот ход ${actor.name} атакует ближайшего.`,
      near ? `Ближайшая цель: ${near.name} (${near.distance} м).` : "Поблизости на сцене нет видимых целей."
    ];
    await card(actor, `${effect.name}: исступление!`, alertLines, {
      subtitle: `Стойкость ${check.total} против СЛ ${dc}`,
      buttons: near ? [{ action: "berserkFocusTarget", label: `Цель: ${near.name} (${near.distance} м)` }] : [],
      flags: near ? { berserkTarget: { tokenUuid: near.tokenUuid, actorUuid: near.actorUuid, name: near.name, distance: near.distance } } : {}
    });
  } else if (effect.flags.vedmak.berserk.endOnSave) {
    // «Бешенство» ловушки длится, пока не пройдена проверка
    await effect.delete();
    ui.notifications.info(`${actor.name} приходит в себя.`);
  } else {
    // «Зелье берсерка»: исступление утихает до следующего хода, затем снова Стойкость СЛ 16
    await effect.setFlag("vedmak", "berserk.frenzied", false);
    ui.notifications.info(`${actor.name}: Стойкость пройдена — исступление утихло до следующего хода (в следующий ход снова Стойкость СЛ ${dc}).`);
  }
});

/** Быстро навести камеру и выделить целью ближайшего к берсерку бойца (с карточки зелья, спасброска или хода). */
registerChatAction("berserkFocusTarget", async (message, button) => {
  const saved = message?.flags?.vedmak?.alchemy?.berserkTarget
    ?? message?.flags?.vedmak?.turn?.berserkTarget
    ?? null;
  let info = saved;
  if (!info?.tokenUuid) {
    const actor = resolveActor(button?.dataset.actor)
      ?? resolveActor(button?.dataset.fallback)
      ?? resolveActor(message?.flags?.vedmak?.alchemy?.actorUuid)
      ?? resolveActor(message?.flags?.vedmak?.turn?.actorUuid);
    const live = actor ? nearestBerserkTarget(actor) : null;
    if (live) info = { tokenUuid: live.tokenUuid, actorUuid: live.actorUuid, name: live.name, distance: live.distance };
  }
  const tokDoc = info?.tokenUuid ? (() => { try { return fromUuidSync(info.tokenUuid); } catch { return null; } })() : null;
  const tok = tokDoc?.object ?? null;
  if (!tok || (tok.document?.hidden && !game.user?.isGM)) {
    return ui.notifications.warn("Ближайшая цель не найдена на текущей сцене.");
  }
  tok.setTarget(true, { releaseOthers: true });
  if (canvas?.ready && tok.center) {
    canvas.animatePan({ x: tok.center.x, y: tok.center.y, duration: 350 }).catch(() => {});
  }
  ui.notifications.info(`Цель исступления: ${tok.name}${Number.isFinite(info?.distance) ? ` (${info.distance} м)` : ""}.`);
});

/** «Слёзы суккуба» на здоровом: помутнение похотью и ревностью на 1d10 часов. */
registerChatAction("succubusMadness", async (message, button) => {
  const f = message.flags.vedmak?.alchemy ?? {};
  const actor = resolveActor(f.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Эффект накладывает владелец персонажа или ведущий.");
  const lockKey = `succubus:${message.id}`;
  if (f.madnessApplied || activeCardActions.has(lockKey)) return ui.notifications.info("Помутнение с этой карточки уже применено.");
  activeCardActions.add(lockKey);
  try {
    await markAlchemyCardFlag(message, "madnessApplied");
    if (button) button.disabled = true;
    const hoursFormula = f.succubusHours || "1d10";
    const hours = await rollCount(hoursFormula);
    const pseudo = { name: "Слёзы суккуба: помутнение", img: "icons/consumables/potions/bottle-round-corked-pink.webp", system: { kind: "preparation" } };
    await alchemyEffect(actor, pseudo, { minutes: hours * 60 });
    return card(actor, "Слёзы суккуба: помутнение", [
      `Персонаж здоров — сходит с ума от похоти и необузданной ревности на ${hours} ч: влюбляется в первого встречного, остальных пытается убить.`
    ], { subtitle: "Побочный эффект" });
  } finally {
    activeCardActions.delete(lockKey);
  }
});

registerChatAction("mutagenSave", async message => {
  const actor = resolveActor(message.flags.vedmak?.alchemy?.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Бросок делает владелец персонажа или ведущий.");
  const check = await enduranceCheck(actor, CRAFTING.mutagenSaveDc, "Отравление мутагеном");
  if (check?.success && actor.statuses.has("poisoned")) await actor.toggleStatusEffect("poisoned", { active: false });
});

/* ------------------------------ Истечение ------------------------------ */

/** Снять истёкшие по времени эффекты алхимии и масла (вызывается в начале хода). */
export function expireAlchemy(actor) {
  return exclusive(actor, async () => {
    const lines = [];
    // v14 помечает `duration.expired` уже после хуков системы (Combat#_onStartTurn идёт раньше обновления реестра),
    // поэтому срок проверяем так же, как у магии, — по остатку на сейчас, иначе зелье жило бы лишний ход.
    // Продлеваемые заклинания (`maintainOptional` и связанные с ними `spellBuff`) пропускаем: их продление/снятие ведёт magicStartOfTurn.
    const expired = actor.effects.filter(e => {
      const f = e.flags?.vedmak;
      if (!f || !(f.alchemy || f.spellBuff || f.leshenPenalty)) return false;
      if (f.maintainOptional || (f.spellBuff && hasLiveMaintainOptional(e))) return false;
      return timeIsUp(e);
    });
    if (expired.length) {
      lines.push(...expired.map(e => `${e.name}: действие закончилось.`));
      // ПЗ после баффа с бонусом урезаются здесь же и с ожиданием (иначе гонка с уроном за ход)
      await deleteEffectsSafe(actor, expired.map(e => e.id), { vedmakToxicityChecked: true });
    }
    // Токсичность спала до порога — отравление от неё проходит само (стр. 247). Ещё раз — в конце
    // magicStartOfTurn, после снятия зелий на раунды
    if (await clearToxicPoisonNow(actor)) lines.push("Токсичность ниже порога — отравление прошло.");
    const now = game.time.worldTime ?? 0;
    const dry = (actor.itemTypes?.weapon ?? []).filter(w => w.system.oil.target && w.system.oil.until <= now);
    for (const w of dry) lines.push(`${w.name}: масло «${w.system.oil.name}» выдохлось.`);
    if (dry.length) await actor.updateEmbeddedDocuments("Item", dry.map(w => ({ _id: w.id, "system.oil": { name: "", target: "", until: 0 }, "flags.vedmak.oilExtra": _del })));
    return lines;
  });
}
