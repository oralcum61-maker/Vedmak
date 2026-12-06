// Эффекты магии на целях и их обслуживание в начале хода: статусы с длительностью,
// регенерация, щиты, поддержание активных заклинаний, порча.

import { STATUS_RESIST_KEY } from "../config/combat.mjs";
import { aggregateDiseaseFlags } from "../config/diseases.mjs";
import { buildSkillParts } from "../core/skill-parts.mjs";
import { proxyMessageMode } from "../combat/common.mjs";
import { resolveActor, registerGMHandler, asGM, userOwnsAny } from "../core/sockets.mjs";
import { postCard } from "../core/cards.mjs";
import { inCombat, defaultMessageMode } from "../util.mjs";
import { applyStatus, removeShieldEffects, applyingMessages } from "../combat/damage.mjs";
import { applyRegen, applyHex, addVigorUsed } from "./cast.mjs";
import { applyBuff, buffLine, deleteEffectsClamped } from "./buffs.mjs";
import { isMagicTimed, timeIsUp, startNow, zeroShield, zeroShieldIfFree } from "./timed.mjs";
import { performCheck } from "../dice/check.mjs";
import { RITUAL_INTERRUPTIONS as INTERRUPTIONS } from "../config/magic.mjs";
import { immuneStatuses } from "../crafting/alchemy-triggers.mjs";
import { implantBurnVulnerability } from "../config/crafting.mjs";

/** Кнопка «Применить эффекты» в карточке защиты от магии без урона. */
export async function requestSpellEffects(message) {
  const def = message.flags.vedmak?.defense;
  if (!def?.canApplyEffects) return;
  if (def.effectsApplied) return ui.notifications.info("Эффекты уже применены.");
  const attacker = resolveActor(def.attack.attacker.tokenUuid) ?? resolveActor(def.attack.attacker.actorUuid);
  if (!game.user.isGM && !attacker?.isOwner) return ui.notifications.warn("Применить эффекты может заклинатель или ведущий.");
  return asGM("applySpellEffects", { messageId: message.id });
}

registerGMHandler("applySpellEffects", async ({ messageId }, userId) => {
  // Флаг effectsApplied ставится только в конце — не даём второму запросу наложить эффекты повторно
  if (applyingMessages.has(messageId)) return;
  applyingMessages.add(messageId);
  try {
    await applySpellEffectsNow(messageId, userId);
  } finally {
    applyingMessages.delete(messageId);
  }
});

async function applySpellEffectsNow(messageId, userId) {
  const message = game.messages.get(messageId);
  const def = message?.flags.vedmak?.defense;
  if (!def?.hit || !def.canApplyEffects || def.effectsApplied) return;
  const spell = def.attack.spell;
  const actor = resolveActor(def.defender.tokenUuid) ?? resolveActor(def.defender.actorUuid);
  if (!actor || !spell) return;
  // Запрос игрока: он заклинатель (как у кнопки), а карточку защиты создал владелец защитника или ведущий
  const caster = resolveActor(def.attack.attacker.tokenUuid) ?? resolveActor(def.attack.attacker.actorUuid);
  if (!game.users.get(userId)?.isGM
    && (!userOwnsAny(userId, caster) || !(message.author?.isGM || userOwnsAny(message.author?.id, actor)))) {
    return console.warn(`vedmak | отклонён запрос эффектов заклинания от ${game.users.get(userId)?.name ?? userId}`);
  }
  const lines = [];
  const rolls = [];
  // Невосприимчивость к состояниям от эликсиров и отваров («Иволга», «Кровь горы») — как у урона (damage.mjs)
  const buffImmune = immuneStatuses(actor);

  for (const st of spell.statuses ?? []) {
    const resistKey = STATUS_RESIST_KEY[st.status];
    const label = CONFIG.statusEffects.find(e => e.id === st.status)?.name ?? st.status;
    if ((resistKey && actor.system.immunities?.includes?.(resistKey)) || buffImmune.has(st.status)) { lines.push(`${label}: невосприимчив.`); continue; }
    let ok = true, rollText = "";
    // «Буря» у заклинателя: +10% поджечь, заморозить, сбить с ног
    const chance = Math.min(100, (["burning", "frozen", "prone"].includes(st.status)
      ? st.chance + (caster?.system.fx?.statusChance ?? 0) : st.chance) + (st.status === "burning" ? implantBurnVulnerability(actor) : 0));
    if (chance < 100) {
      const r = await new Roll("1d100").evaluate();
      rolls.push(r);
      ok = r.total <= chance;
      rollText = ` (${chance}%: ${r.total})`;
    }
    if (ok) await applyStatus(actor, st.status, spell.statusRounds);
    lines.push(`${label}${rollText}: ${ok ? "да" : "нет"}.`);
  }
  if (spell.regen) {
    const { term, blocked } = await applyRegen(actor, { ...spell.regen, name: def.attack.label, img: def.attack.img,
      cast: { total: def.attack.total, cost: spell.cost } });
    lines.push(blocked
      ? `Регенерация (${def.attack.label}): магическое исцеление заблокировано болезнью (Чума Катрионы / Цинга).`
      : `Регенерация: +${spell.regen.hp} ПЗ за ход${term}.`);
  }
  if (spell.hex) {
    const item = caster?.items.get(spell.itemId);
    if (item) {
      await applyHex(actor, item, { total: def.attack.total, cost: spell.cost }, caster?.name || def.attack?.attacker?.name || "");
      lines.push(`Наложена порча «${item.name}».`);
    }
  }
  if (spell.buff) {
    await applyBuff(actor, spell.buff);
    lines.push(buffLine(spell.buff));
  }

  await message.setFlag("vedmak", "defense.effectsApplied", true);
  await postCard({
    template: "systems/vedmak/templates/chat/turn.hbs",
    data: { title: `${def.attack.label} → ${actor.name}`, img: def.attack.img, round: null, lines, buttons: [] },
    actor, rolls, flags: { spellEffects: { messageId } },
    // Отчёт пишет клиент ведущего: режим — как у сотворения (тайное заклинание НИП не уходит всем), у игрока — всем
    messageMode: proxyMessageMode(caster, game.messages.get(def.attackMessageId)?.flags.vedmak?.attack?.config?.messageMode)
  });
}

/* -------------------------------------------------------------------------- */
/*  Начало хода                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Обслужить магические эффекты актора в начале его хода.
 * @returns {Promise<string[]>} строки отчёта
 */
export async function magicStartOfTurn(actor) {
  const lines = [];
  const toDelete = [];
  const sys = actor.system;
  // Щит кончился у одного из снимаемых эффектов: обнуляем после снятия и только если другого щита не осталось
  let shieldEnded = false;

  // Поддержание активных заклинаний
  let sta = sys.sta.value;
  const ended = new Set(); // заклинания, чьё поддержание прекратилось сейчас
  for (const effect of actor.effects.filter(e => e.flags?.vedmak?.maintain)) {
    const cost = effect.flags.vedmak.maintain.cost ?? 0;
    if (sta >= cost) {
      sta -= cost;
      lines.push(`${effect.name}: −${cost} Вын.`);
      await addVigorUsed(actor, cost);
    } else {
      toDelete.push(effect.id);
      ended.add(effect.flags.vedmak.maintain.itemId);
      lines.push(`${effect.name}: не хватает Вын — заклинание прекращено.`);
      if (effect.flags.vedmak.maintain.shield) {
        shieldEnded = true;
        // Метка щита этого заклинания («Щит: …») уходит вместе с поддержанием: иначе zeroShieldIfFree примет
        // её за другой щит, и щит продолжит поглощать урон
        const spell = actor.items.get(effect.flags.vedmak.maintain.itemId)?.name ?? effect.name.replace(/^Поддержание:\s*/, "");
        for (const e of actor.effects) if (e.flags?.vedmak?.timed?.key === "shield" && e.name === `Щит: ${spell}`) toDelete.push(e.id);
      }
      // Свои баффы этого заклинания снимаем здесь же, с урезанием ПЗ до конца хода (хук снял бы их позже)
      for (const e of actor.effects) {
        const b = e.flags?.vedmak?.spellBuff;
        if (b?.maintain && b.casterUuid === actor.uuid && b.itemId === effect.flags.vedmak.maintain.itemId) toDelete.push(e.id);
      }
    }
  }
  if (sta !== sys.sta.value) await actor.update({ "system.sta.value": sta });

  // Срок во времени (вне боя раунды не считаются) вышел, а v14 пометит это только после начала хода —
  // снимаем сейчас, без лишнего тика регенерации
  for (const effect of actor.effects.filter(e => isMagicTimed(e) && timeIsUp(e))) {
    toDelete.push(effect.id);
    lines.push(`${effect.name}: ${effect.flags.vedmak.statusRounds !== undefined ? "прошло" : "действие закончилось"}.`);
    if (effect.flags.vedmak.timed?.key === "shield") shieldEnded = true;
  }

  // Регенерация и щиты с отсчётом раундов; счётчики раундов всех эффектов — одним запросом в конце
  let hp = actor.system.hp.value;
  const counters = new Map();
  const count = (effect, path, left) => counters.set(effect.id, { ...counters.get(effect.id), _id: effect.id, [path]: left });
  for (const effect of actor.effects.filter(e => e.flags?.vedmak?.timed)) {
    const timed = effect.flags.vedmak.timed;
    // Снятое выше, выключенное и истёкшее (в том числе зелья — их снимает expireAlchemy) не лечит
    if (toDelete.includes(effect.id) || !effect.active || timeIsUp(effect)) continue;
    // Регенерация поддерживаемого заклинания живёт, пока его поддерживают
    const link = effect.flags.vedmak.spellLink;
    if (link?.maintain && !isMaintained(link, actor, ended)) {
      toDelete.push(effect.id);
      lines.push(`${effect.name}: заклинание больше не поддерживается.`);
      continue;
    }
    if (effect.flags.vedmak.regen) {
      const isMagicRegen = !effect.flags.vedmak.alchemy
        && (String(timed.key ?? "").startsWith("regen:") || !!effect.flags.vedmak.spellLink || !!effect.flags.vedmak.spellBuff);
      if (isMagicRegen && (actor.system.derived?.diseaseFlags?.noMagicHeal || aggregateDiseaseFlags(actor).noMagicHeal)) {
        lines.push(`${effect.name}: магическое исцеление заблокировано болезнью (Чума Катрионы / Цинга).`);
      } else {
        // Число или формула («Фонтан жизни» — 1d6 за раунд)
        const per = Number(effect.flags.vedmak.regen);
        const amount = Number.isFinite(per) ? per : (await new Roll(String(effect.flags.vedmak.regen)).evaluate()).total;
        const heal = Math.min(amount, Math.max(0, actor.system.hp.max - hp));
        if (heal) { hp += heal; lines.push(`${effect.name}: +${heal} ПЗ.`); }
      }
    }
    if (timed.key === "shield" && !actor.system.shield.value) {
      toDelete.push(effect.id);
      continue;
    }
    if (timed.rounds > 0) {
      const left = timed.rounds - 1;
      if (left <= 0) {
        toDelete.push(effect.id);
        lines.push(`${effect.name}: действие закончилось.`);
        if (timed.key === "shield") shieldEnded = true;
      } else {
        count(effect, "flags.vedmak.timed.rounds", left);
      }
    }
  }

  // Статусы с длительностью в раундах
  // (отравление от токсичности — отдельный эффект без срока, его держит порог, alchemy.mjs)
  for (const effect of actor.effects.filter(e => e.flags?.vedmak?.statusRounds > 0 && !e.flags.vedmak.toxicPoison && !toDelete.includes(e.id))) {
    const left = effect.flags.vedmak.statusRounds - 1;
    if (left <= 0) {
      toDelete.push(effect.id);
      lines.push(`${effect.name}: прошло.`);
    } else {
      count(effect, "flags.vedmak.statusRounds", left);
    }
  }
  const updates = [...counters.values()].filter(u => !toDelete.includes(u._id));
  if (updates.length) await actor.updateEmbeddedDocuments("ActiveEffect", updates);
  if (hp !== actor.system.hp.value) await actor.update({ "system.hp.value": hp });

  const unique = [...new Set(toDelete)].filter(id => actor.effects.has(id));
  // ПЗ после баффа с бонусом к максимуму урезаются тут же и с ожиданием: следом начало хода читает ПЗ
  // для урона за ход (clampHpNow в buffs.mjs). Токсичность проверяем сами — ниже, с записью в отчёт
  if (unique.length) await deleteEffectsClamped(actor, unique, { vedmakToxicityChecked: true });
  if (shieldEnded) await zeroShieldIfFree(actor, unique);

  // Снятые выше эликсиры и отвары могли опустить токсичность до порога — отравление от неё проходит (стр. 247)
  // Лениво: alchemy.mjs при загрузке регистрирует действия чата, а chat.mjs импортирует этот файл — прямой импорт
  // замыкал цикл, и система не запускалась (ACTIONS ещё не объявлен)
  const { clearToxicPoison } = await import("../crafting/alchemy.mjs");
  if (await clearToxicPoison(actor)) lines.push("Токсичность ниже порога — отравление прошло.");
  return lines;
}

/** Поддерживает ли заклинатель заклинание из связи эффекта (ended — прекращённые в этот ход носителя). */
function isMaintained(link, actor, ended) {
  if (link.casterUuid === actor.uuid && ended.has(link.itemId)) return false;
  const caster = fromUuidSync(link.casterUuid);
  return !!caster?.effects?.some(e => e.flags?.vedmak?.maintain?.itemId === link.itemId);
}

/** Прекратить поддерживаемое заклинание (и щит, если это он). */
export async function endMaintained(actor, effectId) {
  const effect = actor.effects.get(effectId);
  if (!effect) return;
  if (effect.flags?.vedmak?.maintain?.shield) {
    // Без обнуления щит продолжал бы поглощать урон (damage.mjs смотрит на system.shield)
    await removeShieldEffects(actor);
    await zeroShield(actor);
  }
  if (actor.effects.has(effectId)) await effect.delete();
}

registerGMHandler("extendSpellZone", async ({ sceneId, regionId, actorUuid, itemId }, userId) => {
  const scene = game.scenes.get(sceneId);
  const region = scene?.regions?.get(regionId);
  const z = region?.flags?.vedmak?.zone;
  const actor = resolveActor(actorUuid);
  if (!region || !z || z.actorUuid !== actorUuid || z.itemId !== itemId) return;
  if (!userOwnsAny(userId, actor)) return;
  const roundSec = CONFIG.time.roundTime || 3;
  if (Number.isFinite(z.until)) {
    await region.setFlag("vedmak", "zone.until", z.until + 1);
  } else if (Number.isFinite(z.expiresAt)) {
    await region.setFlag("vedmak", "zone.expiresAt", Math.max(game.time.worldTime, z.expiresAt) + roundSec);
  }
}, { lockKey: ({ regionId }) => regionId ?? null });

/**
 * Продлить на 1 раунд заклинание с необязательным поддержанием (maintainOptional: списать maintainCost Вын,
 * добавить +1 раунд эффекту, связанным баффам/регенерации и зоне на сцене).
 */
export async function extendOptionalSpell(actor, effectId) {
  if (!actor?.isOwner) {
    ui.notifications.warn("Продлить заклинание может только владелец или ведущий.");
    return null;
  }
  const effect = actor.effects.get(effectId);
  const opt = effect?.flags?.vedmak?.maintainOptional;
  if (!effect || !opt) {
    ui.notifications.warn("Эффект продления уже закончился.");
    return null;
  }
  const cost = Number(opt.cost) || 0;
  const sta = actor.system.sta?.value ?? 0;
  if (cost > 0 && sta < cost) {
    ui.notifications.warn(`${actor.name}: не хватает Вын (${sta} из ${cost}), чтобы продлить «${opt.name}».`);
    return null;
  }
  if (cost > 0) {
    await actor.update({ "system.sta.value": sta - cost });
    await addVigorUsed(actor, cost);
  }
  const combat = inCombat(actor);
  const roundSec = CONFIG.time.roundTime || 3;
  let nextRounds = 0;
  if (combat) {
    nextRounds = (Number(effect.flags?.vedmak?.timed?.rounds) || 0) + 1;
    await effect.update({ "flags.vedmak.timed.rounds": nextRounds });
  } else {
    const remSec = Math.max(0, Number(effect.updateDuration?.().remaining ?? effect.duration?.secondsRemaining ?? 0) || 0);
    const addSec = remSec + roundSec;
    await effect.update({
      start: startNow(),
      duration: { value: addSec, units: "seconds", expiry: null, expired: false }
    });
  }
  // Продлеваем связанные баффы/регенерацию этого же заклинания на акторе (и раундовые, и временные)
  const siblingUpdates = [];
  for (const e of actor.effects) {
    if (e.id === effect.id || !e.active) continue;
    const f = e.flags?.vedmak ?? {};
    const linked = (f.spellBuff?.itemId === opt.itemId && f.spellBuff?.casterUuid === actor.uuid)
      || (f.spellLink?.itemId === opt.itemId && f.spellLink?.casterUuid === actor.uuid);
    if (!linked) continue;
    if (f.timed?.rounds > 0) {
      siblingUpdates.push({ _id: e.id, "flags.vedmak.timed.rounds": f.timed.rounds + 1 });
    } else if (e.isTemporary || Number(e.duration?.value) > 0) {
      const rem = Math.max(0, Number(e.updateDuration?.().remaining ?? e.duration?.secondsRemaining ?? 0) || 0);
      siblingUpdates.push({
        _id: e.id,
        start: startNow(),
        duration: { value: rem + roundSec, units: "seconds", expiry: null, expired: false }
      });
    }
  }
  if (siblingUpdates.length) await actor.updateEmbeddedDocuments("ActiveEffect", siblingUpdates);
  // И зону на сцене, если она привязана к этому заклинанию (для игрока без прав на регион — через ГМ)
  for (const r of canvas?.scene?.regions ?? []) {
    const z = r.flags?.vedmak?.zone;
    if (z?.actorUuid !== actor.uuid || z?.itemId !== opt.itemId) continue;
    if (!Number.isFinite(z?.until) && !Number.isFinite(z?.expiresAt)) continue;
    if (r.isOwner) {
      if (Number.isFinite(z.until)) await r.setFlag("vedmak", "zone.until", z.until + 1);
      else await r.setFlag("vedmak", "zone.expiresAt", Math.max(game.time.worldTime, z.expiresAt) + roundSec);
    } else if (game.users.activeGM) {
      await asGM("extendSpellZone", { sceneId: canvas.scene.id, regionId: r.id, actorUuid: actor.uuid, itemId: opt.itemId });
    }
  }
  const suffix = nextRounds ? ` (осталось ${nextRounds} р.)` : " (+1 раунд)";
  const line = `Продлено «${opt.name}»: −${cost} Вын${suffix}.`;
  ui.notifications.info(`${actor.name}: ${line}`);
  await postCard({
    template: "systems/vedmak/templates/chat/turn.hbs",
    data: { name: actor.name, img: effect.img || actor.img, round: game.combat?.started ? game.combat.round : null, lines: [line], buttons: [] },
    actor, flags: { extendSpell: { effectId: effect.id, itemId: opt.itemId, cost, rounds: nextRounds } },
    messageMode: proxyMessageMode(actor, defaultMessageMode())
  });
  return { effect, cost, rounds: nextRounds };
}

/* -------------------------------------------------------------------------- */
/*  Прерывание ритуала                                                        */
/* -------------------------------------------------------------------------- */

export async function ritualFocus(message) {
  const attack = message.flags.vedmak?.attack;
  const actor = resolveActor(attack?.attacker.tokenUuid) ?? resolveActor(attack?.attacker.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Концентрацию проверяет проводящий ритуал.");
  const options = Object.entries(INTERRUPTIONS).map(([k, v]) => `<option value="${k}">${v.label} (СЛ ${v.dc})</option>`).join("");
  const key = await foundry.applications.api.DialogV2.wait({
    window: { title: "Прерывание ритуала" },
    classes: ["vedmak", "vedmak-dialog"],
    content: `<div class="vedmak-roll-dialog"><div class="form-group"><label>Что случилось</label><select name="kind">${options}</select></div></div>`,
    buttons: [{ action: "ok", label: "Проверка", default: true, callback: (e, b) => b.form.elements.kind.value },
      { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  if (!key || key === "cancel") return;
  return performCheck({
    actor, title: "Концентрация на ритуале", subtitle: INTERRUPTIONS[key].label,
    parts: buildSkillParts(actor, "ritualCrafting"),
    dc: INTERRUPTIONS[key].dc
  });
}
