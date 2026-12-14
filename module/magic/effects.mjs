// Эффекты магии на целях и их обслуживание в начале хода: статусы с длительностью,
// регенерация, щиты, поддержание активных заклинаний, порча.

import { STATUS_RESIST_KEY } from "../config/combat.mjs";
import { aggregateDiseaseFlags } from "../config/diseases-flags.mjs";
import { buildSkillParts } from "../core/skill-parts.mjs";
import { proxyMessageMode } from "../combat/common.mjs";
import { resolveActor, registerGMHandler, asGM, userOwnsAny, findRecentMessage } from "../core/sockets.mjs";
import { postCard } from "../core/cards.mjs";
import { inCombat, defaultMessageMode } from "../util.mjs";
import { applyStatus, removeShieldEffects, applyingMessages } from "../combat/damage.mjs";
import { removeZones, zonesOf } from "../combat/zones.mjs";
import { applyRegen, applyHex, addVigorUsed, vigorUsed, triggerZoneRepeat } from "./cast.mjs";
import { applyBuff, buffLine, deleteEffectsClamped } from "./buffs.mjs";
import { isMagicTimed, timeIsUp, startNow, zeroShield, zeroShieldIfFree, deductActorHp, tickWeaponCoats } from "./timed.mjs";
import { performCheck } from "../dice/check.mjs";
import { RITUAL_INTERRUPTIONS as INTERRUPTIONS, ELEMENTAL_FUMBLE } from "../config/magic.mjs";
import { immuneStatuses, applyElementalResistChance } from "../crafting/alchemy-triggers.mjs";
import { clearToxicPoison } from "../crafting/alchemy/potions.mjs";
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
  if (!messageId || applyingMessages.has(messageId)) return;
  applyingMessages.add(messageId);
  try {
    await applySpellEffectsNow(messageId, userId);
  } finally {
    applyingMessages.delete(messageId);
  }
}, { lockKey: ({ messageId }) => (messageId ? String(messageId) : null) });

async function applySpellEffectsNow(messageId, userId) {
  const message = game.messages.get(messageId)
    ?? await findRecentMessage(m => m.id === messageId, { tries: 4, delayMs: 80 });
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
    // «Буря» у заклинателя: +10% поджечь, заморозить, сбить с ног; «Отвар из элементаля» у цели: −50% горение/заморозка
    const rawChance = Math.min(100, (["burning", "frozen", "prone"].includes(st.status)
      ? st.chance + (caster?.system.fx?.statusChance ?? 0) : st.chance) + (st.status === "burning" ? implantBurnVulnerability(actor) : 0));
    const elRes = applyElementalResistChance(actor, st.status, rawChance);
    const chance = elRes.chance;
    if (elRes.reduced) lines.push(`Отвар из элементаля (Трансм.): шанс «${label}» снижен на 50% (${rawChance}% → ${chance}%).`);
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
/*  Начало хода и автоматический срыв поддержания                             */
/* -------------------------------------------------------------------------- */

const BREAK_MAINTAIN_STATUSES = ["dead", "unconscious", "disoriented", "stunned"];

/** Причина срыва поддержания (смерть, без сознания, дезориентация, двимерит / Энергия ≤ 0). */
export function maintainBreakReason(actor, { isVampire = false } = {}) {
  if (!actor) return "";
  if (actor.statuses?.has("dead")) return "персонаж мёртв";
  if (actor.statuses?.has("unconscious")) return "персонаж без сознания";
  if (actor.statuses?.has("disoriented") || actor.statuses?.has("stunned")) return "персонаж дезориентирован";
  const activeDim = actor.effects?.some(e => e.active && e.flags?.vedmak?.dimeritium && !e.flags.vedmak.dimeritium.resisted);
  if (activeDim) return "действие двимерита";
  if (!isVampire && actor.type === "character" && (actor.system?.derived?.vigor ?? 0) <= 0
    && !actor.system.race?.system?.activeRoles?.length) {
    return "Энергия равна 0";
  }
  return "";
}

/** Относится ли дочерний эффект (бафф/регенерация) к указанному продлеваемому заклинанию. */
function matchesOptionalSpell(effect, casterUuid, itemId, spellName = "") {
  const f = effect.flags?.vedmak ?? {};
  if (f.spellBuff?.casterUuid === casterUuid && (f.spellBuff?.itemId === itemId || f.spellBuff?.spellId === itemId)) return true;
  if (f.spellLink?.casterUuid === casterUuid && (f.spellLink?.itemId === itemId || f.spellLink?.spellId === itemId)) return true;
  if (f.sourceSpell && (f.sourceSpell === itemId || (spellName && f.sourceSpell === spellName))
    && (!f.casterUuid || f.casterUuid === casterUuid)) return true;
  return false;
}

/** Есть ли у заклинателя активный (не удаляемый в этот ход) эффект maintainOptional для дочернего эффекта. */
function hasActiveMaintainOptional(effect, actor, deletingIds, pendingIds = null) {
  const f = effect.flags?.vedmak ?? {};
  const link = f.spellBuff ?? f.spellLink;
  const casterUuid = link?.casterUuid ?? f.casterUuid;
  const itemId = link?.itemId ?? link?.spellId ?? f.sourceSpell;
  if (!casterUuid || !itemId) return false;
  const caster = casterUuid === actor.uuid ? actor : resolveActor(casterUuid);
  if (!caster) return false;
  return caster.effects.some(e =>
    (e.active || (!e.disabled && (pendingIds?.has(e.id) || e.flags?.vedmak?.timed?.pendingExpire || e.duration?.expired)))
    && e.flags?.vedmak?.maintainOptional?.itemId === itemId
    && !(caster === actor && deletingIds.includes(e.id)));
}

const breakingMaintainActors = new Set();

async function checkReactiveMaintainBreak(effect) {
  const actor = effect?.parent;
  if (actor?.documentName !== "Actor" || !effect.active) return;
  const activeGM = game.users.activeGM;
  if (activeGM ? !activeGM.isSelf : !actor.isOwner) return;
  const hasBreakStatus = BREAK_MAINTAIN_STATUSES.some(st => effect.statuses?.has(st));
  const hasDim = !!(effect.flags?.vedmak?.dimeritium && !effect.flags.vedmak.dimeritium.resisted);
  const hasDrain = !!(effect.flags?.vedmak?.leyDrain && (actor.system?.derived?.vigor ?? 0) <= 0);
  if (!hasBreakStatus && !hasDim && !hasDrain) return;
  const maintained = actor.effects.filter(e => e.flags?.vedmak?.maintain);
  if (!maintained.length || breakingMaintainActors.has(actor.uuid)) return;
  const reason = maintainBreakReason(actor);
  if (!reason) return;
  breakingMaintainActors.add(actor.uuid);
  try {
    const names = [];
    for (const m of maintained) {
      if (!actor.effects.has(m.id)) continue;
      names.push(m.name);
      await endMaintained(actor, m.id);
    }
    if (names.length) {
      ui.notifications.info(`${actor.name}: поддержание сорвано (${reason}) — ${names.join(", ")}.`);
    }
  } finally {
    breakingMaintainActors.delete(actor.uuid);
  }
}

let maintainBreakHooksRegistered = false;
function registerMaintainBreakHooks() {
  if (maintainBreakHooksRegistered || typeof Hooks === "undefined") return;
  maintainBreakHooksRegistered = true;
  Hooks.on("createActiveEffect", effect => {
    checkReactiveMaintainBreak(effect).catch(err => console.warn("vedmak | срыв поддержания", err));
  });
  Hooks.on("updateActiveEffect", (effect, changes) => {
    if (changes.disabled === false || changes.statuses !== undefined
      || changes.flags?.vedmak?.dimeritium !== undefined || changes.flags?.vedmak?.leyDrain !== undefined) {
      checkReactiveMaintainBreak(effect).catch(err => console.warn("vedmak | срыв поддержания", err));
    }
  });
}
registerMaintainBreakHooks();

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
  let maintainSpent = 0;
  const ended = new Set(); // заклинания, чьё поддержание прекратилось сейчас
  for (const effect of actor.effects.filter(e => e.flags?.vedmak?.maintain)) {
    const mData = effect.flags.vedmak.maintain;
    const cost = mData.cost ?? 0;
    const spellItem = actor.items.get(mData.itemId);
    const isVamp = !!spellItem?.system?.isVampire;
    const breakWhy = maintainBreakReason(actor, { isVampire: isVamp });
    if (!breakWhy && sta >= cost) {
      sta -= cost;
      maintainSpent += cost;
      lines.push(`${effect.name}: −${cost} Вын.`);
      if (!isVamp && cost > 0) {
        const vigor = Math.max(0, sys.derived?.vigor ?? 0);
        const { used } = vigorUsed(actor);
        const over = actor.type === "character" ? Math.max(0, (used + cost) - Math.max(vigor, used)) : 0;
        await addVigorUsed(actor, cost);
        if (over > 0) {
          const hpRes = await deductActorHp(actor, over * 5, { updateOptions: { vedmakIncomingDamage: true } });
          const absorbNote = hpRes.absorbed > 0 ? ` (поглощено временными ПЗ: ${hpRes.absorbed})` : "";
          lines.push(`${effect.name}: перегрузка Энергии на ${over} — −${over * 5} ПЗ${absorbNote}.`);
          const element = spellItem?.system?.kind === "invocation" ? "mixed" : (spellItem?.system?.element || "mixed");
          const eff = ELEMENTAL_FUMBLE[element] ?? ELEMENTAL_FUMBLE.mixed;
          lines.push(`Стихийный откат (${eff.label.toLowerCase()}): ${eff.text}`);
          if (eff.status) await actor.toggleStatusEffect(eff.status, { active: true });
        }
      }
    } else {
      toDelete.push(effect.id);
      ended.add(mData.itemId);
      lines.push(`${effect.name}: ${breakWhy || "не хватает Вын"} — заклинание прекращено.`);
      if (mData.shield) {
        shieldEnded = true;
        // Метка щита этого заклинания («Щит: …») уходит вместе с поддержанием: иначе zeroShieldIfFree примет
        // её за другой щит, и щит продолжит поглощать урон
        const spell = spellItem?.name ?? effect.name.replace(/^Поддержание:\s*/, "");
        for (const e of actor.effects) if (e.flags?.vedmak?.timed?.key === "shield" && e.name === `Щит: ${spell}`) toDelete.push(e.id);
      }
      // Свои баффы этого заклинания снимаем здесь же, с урезанием ПЗ до конца хода (хук снял бы их позже)
      for (const e of actor.effects) {
        const b = e.flags?.vedmak?.spellBuff;
        if (b?.maintain && b.casterUuid === actor.uuid && b.itemId === mData.itemId) toDelete.push(e.id);
      }
    }
  }
  if (sta !== sys.sta.value) await actor.update({ "system.sta.value": sta }, { vedmakVoluntaryStaSpend: true });
  if (maintainSpent > 0 && sta <= 0 && !actor.statuses.has("disoriented")) {
    await actor.toggleStatusEffect("disoriented", { active: true });
    lines.push("Вын исчерпана на поддержание: дезориентация, испытание Уст и отдых до 20 Вын.");
  }

  const counters = new Map();
  const count = (effect, path, left) => counters.set(effect.id, { ...counters.get(effect.id), _id: effect.id, [path]: left });
  const pendingFromTime = new Set();

  // Срок во времени (вне боя раунды не считаются) вышел, а v14 пометит это только после начала хода —
  // снимаем сейчас, без лишнего тика регенерации; для maintainOptional (и его sibling-баффов) даём шанс продлить в этот ход.
  // Сортируем maintainOptional первыми, чтобы hasActiveMaintainOptional точно видел актуальный toDelete.
  const timeExpired = actor.effects
    .filter(e => (isMagicTimed(e) || e.flags?.vedmak?.spellBuff) && timeIsUp(e))
    .sort((a, b) => (b.flags?.vedmak?.maintainOptional ? 1 : 0) - (a.flags?.vedmak?.maintainOptional ? 1 : 0));
  for (const effect of timeExpired) {
    const keepForExtend = (!!effect.flags?.vedmak?.maintainOptional
      || hasActiveMaintainOptional(effect, actor, toDelete, pendingFromTime))
      && !effect.flags?.vedmak?.timed?.pendingExpire;
    if (keepForExtend) {
      pendingFromTime.add(effect.id);
      count(effect, "flags.vedmak.timed.rounds", 0);
      count(effect, "flags.vedmak.timed.pendingExpire", true);
      count(effect, "duration", { value: null, units: "seconds", expiry: null, expired: false });
      if (effect.flags?.vedmak?.maintainOptional) {
        lines.push(`${effect.name}: базовый срок истёк — можно продлить в этот ход, иначе действие закончится.`);
      }
      continue;
    }
    toDelete.push(effect.id);
    lines.push(`${effect.name}: ${effect.flags.vedmak.statusRounds !== undefined ? "прошло" : "действие закончилось"}.`);
    if (effect.flags.vedmak.timed?.key === "shield") shieldEnded = true;
  }

  // Регенерация и щиты с отсчётом раундов; счётчики раундов всех эффектов — одним запросом в конце
  let hp = actor.system.hp.value;
  const timedList = actor.effects
    .filter(e => e.flags?.vedmak?.timed)
    .sort((a, b) => (b.flags?.vedmak?.maintainOptional ? 1 : 0) - (a.flags?.vedmak?.maintainOptional ? 1 : 0));
  for (const effect of timedList) {
    const timed = effect.flags.vedmak.timed;
    // Снятое выше, выключенное и истёкшее (в том числе зелья — их снимает expireAlchemy) не лечит
    if (toDelete.includes(effect.id) || pendingFromTime.has(effect.id) || !effect.active || timeIsUp(effect)) continue;
    // Если эффект ждал продления с прошлого хода и так и не был продлён — снимаем сейчас
    if (timed.pendingExpire && !(timed.rounds > 0)) {
      toDelete.push(effect.id);
      lines.push(`${effect.name}: не продлено — действие закончилось.`);
      if (timed.key === "shield") shieldEnded = true;
      continue;
    }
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
        const keepForExtend = !!effect.flags.vedmak.maintainOptional
          || hasActiveMaintainOptional(effect, actor, toDelete);
        if (keepForExtend) {
          count(effect, "flags.vedmak.timed.rounds", 0);
          count(effect, "flags.vedmak.timed.pendingExpire", true);
          if (effect.flags.vedmak.maintainOptional) {
            lines.push(`${effect.name}: последний раунд истёк — можно продлить в этот ход, иначе действие закончится.`);
          }
        } else {
          toDelete.push(effect.id);
          lines.push(`${effect.name}: действие закончилось.`);
          if (timed.key === "shield") shieldEnded = true;
        }
      } else {
        count(effect, "flags.vedmak.timed.rounds", left);
      }
    }
  }

  // Алхимический клей: таймер затвердевания (через 2 раунда затвердевает навсегда)
  for (const effect of actor.effects.filter(e => e.active && e.flags?.vedmak?.glue && !e.flags.vedmak.glue.hardened && !toDelete.includes(e.id))) {
    const glue = effect.flags.vedmak.glue;
    if (!(Number(glue.roundsToHarden) > 0)) continue;
    const left = Number(glue.roundsToHarden) - 1;
    if (left <= 0) {
      const baseName = effect.name.replace(/\s*\(затвердел\)$/i, "");
      const dc = glue.dc ?? 16;
      count(effect, "name", `${baseName} (затвердел)`);
      count(effect, "description", `Алхимический клей затвердел навсегда. Разъединить склеенное — проверка Силы СЛ ${dc}.`);
      count(effect, "flags.vedmak.glue.roundsToHarden", 0);
      count(effect, "flags.vedmak.glue.hardened", true);
      lines.push(`${baseName}: клей затвердел навсегда (разъединить — Сила СЛ ${dc}).`);
    } else {
      count(effect, "flags.vedmak.glue.roundsToHarden", left);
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

  // Раундовые яды на клинке (в бою мировое время заморожено, поэтому считаем по ходам владельца)
  lines.push(...await tickWeaponCoats(actor));

  // Снятые выше эликсиры и отвары могли опустить токсичность до порога — отравление от неё проходит (стр. 247)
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

/** Продлить срок зоны на 1 раунд и, если зона повторяющаяся и пропустила тик из-за ожидания продления, сработать в этот раунд. */
async function extendRegionZone(region, actor, { roundSec = CONFIG.time.roundTime || 3 } = {}) {
  const z = region?.flags?.vedmak?.zone;
  if (!region || !z) return null;
  if (Number.isFinite(z.until)) {
    const activeCombat = game.combat?.started ? game.combat : null;
    const wasDue = !!(activeCombat && activeCombat.round >= z.until);
    const baseRound = activeCombat ? Math.max(z.until, activeCombat.round) : z.until;
    await region.setFlag("vedmak", "zone.until", baseRound + 1);
    if (z.repeat && wasDue) {
      return triggerZoneRepeat(actor, region, activeCombat);
    }
  } else if (Number.isFinite(z.expiresAt)) {
    await region.setFlag("vedmak", "zone.expiresAt", Math.max(game.time.worldTime, z.expiresAt) + roundSec);
  }
  return null;
}

registerGMHandler("extendSpellZone", async ({ sceneId, regionId, actorUuid, itemId }, userId) => {
  const scene = game.scenes.get(sceneId);
  const region = scene?.regions?.get(regionId);
  const z = region?.flags?.vedmak?.zone;
  const actor = resolveActor(actorUuid);
  if (!region || !z || z.actorUuid !== actorUuid || z.itemId !== itemId) return null;
  if (!userOwnsAny(userId, actor)) return null;
  const repeatLine = await extendRegionZone(region, actor);
  return { ok: true, repeatLine };
}, { lockKey: ({ regionId }) => regionId ?? null });

registerGMHandler("endOptionalSpellEffects", async ({ targetUuid, casterUuid, itemId, spellName }, userId) => {
  const caster = resolveActor(casterUuid);
  const target = resolveActor(targetUuid);
  if (!caster || !target || !userOwnsAny(userId, caster)) return;
  const ids = target.effects
    .filter(e => e.active && matchesOptionalSpell(e, casterUuid, itemId, spellName))
    .map(e => e.id);
  if (ids.length) await deleteEffectsClamped(target, ids, { vedmakToxicityChecked: true });
}, { lockKey: ({ targetUuid, itemId }) => `${targetUuid ?? ""}:${itemId ?? ""}` });

/** Собрать всех затронутых актёров (заклинатель, мир, сцена, бой) без дубликатов. */
function optionalSpellTargets(actor) {
  const seen = new Set();
  const targets = [];
  const addTarget = a => { if (a && !seen.has(a.uuid)) { seen.add(a.uuid); targets.push(a); } };
  addTarget(actor);
  for (const a of game.actors ?? []) addTarget(a);
  for (const t of canvas?.scene?.tokens ?? []) addTarget(t.actor);
  for (const c of game.combat?.combatants ?? []) addTarget(c.actor);
  return targets;
}

/** Снять все связанные баффы/регенерацию и истёкшие зоны продлеваемого заклинания при отказе от продления. */
async function removeOptionalSpellCascade(actor, opt, { excludeEffectId = null, combat = game.combat } = {}) {
  const casterUuid = opt.casterUuid || actor.uuid;
  const targets = optionalSpellTargets(actor);
  for (const target of targets) {
    const ids = target.effects
      .filter(e => e.id !== excludeEffectId && matchesOptionalSpell(e, casterUuid, opt.itemId, opt.name))
      .map(e => e.id);
    if (!ids.length) continue;
    if (target.isOwner) {
      await deleteEffectsClamped(target, ids, { vedmakToxicityChecked: true });
    } else if (game.users.activeGM) {
      await asGM("endOptionalSpellEffects", {
        targetUuid: target.token?.uuid ?? target.uuid,
        casterUuid, itemId: opt.itemId, spellName: opt.name
      });
    }
  }
  const activeCombat = combat?.started ? combat : null;
  const scenes = activeCombat?.scene ? [activeCombat.scene] : game.scenes.contents;
  const regions = scenes.flatMap(s => zonesOf(s).filter(r => {
    const z = r.flags?.vedmak?.zone;
    if (!z || z.actorUuid !== casterUuid || z.itemId !== opt.itemId) return false;
    if (activeCombat && Number.isFinite(z.until)) return activeCombat.round >= z.until;
    return true;
  }));
  if (regions.length) await removeZones(regions);
}

/**
 * Отказаться от продления maintainOptional-заклинания: немедленно снимает эффект,
 * связанные баффы/регенерацию на заклинателе и союзниках, а также истёкшую зону (без лишнего бесплатного раунда).
 */
export async function declineOptionalSpell(actor, effectId) {
  if (!actor?.isOwner) {
    ui.notifications.warn("Завершить заклинание может только владелец или ведущий.");
    return false;
  }
  const effect = actor.effects.get(effectId);
  const opt = effect?.flags?.vedmak?.maintainOptional;
  if (!effect || !opt) {
    ui.notifications.info("Эффект уже завершился.");
    return false;
  }
  await deleteEffectsClamped(actor, [effect.id], { vedmakToxicityChecked: true });
  await removeOptionalSpellCascade(actor, opt, { excludeEffectId: effect.id });
  ui.notifications.info(`${actor.name}: «${opt.name}» завершено (без продления).`);
  return true;
}

/**
 * Конец хода заклинателя: если maintainOptional-заклинание вошло в pendingExpire в начале хода
 * и так и не было продлено до конца хода — немедленно завершаем его, связанные баффы и зоны.
 */
export async function expirePendingOptionalSpells(actor, combat = game.combat) {
  if (!actor) return [];
  const pendingOpts = actor.effects.filter(e => {
    const f = e.flags?.vedmak ?? {};
    return e.active && f.maintainOptional && f.timed?.pendingExpire && !(f.timed?.rounds > 0);
  });
  const lines = [];
  for (const eff of pendingOpts) {
    const opt = eff.flags.vedmak.maintainOptional;
    if (actor.effects.has(eff.id)) {
      await deleteEffectsClamped(actor, [eff.id], { vedmakToxicityChecked: true });
    }
    await removeOptionalSpellCascade(actor, opt, { excludeEffectId: eff.id, combat });
    lines.push(`${opt.name}: не продлено — действие закончилось.`);
  }
  // Подстраховка: осиротевшие sibling-эффекты в pendingExpire без активного maintainOptional
  const orphanPending = actor.effects.filter(e => {
    const f = e.flags?.vedmak ?? {};
    return f.timed?.pendingExpire && !(f.timed?.rounds > 0) && !f.maintainOptional
      && !hasActiveMaintainOptional(e, actor, []);
  }).map(e => e.id);
  if (orphanPending.length) {
    await deleteEffectsClamped(actor, orphanPending, { vedmakToxicityChecked: true });
  }
  return lines;
}

/** Собрать обновления для дочерних эффектов продлеваемого заклинания на одном акторе. */
function buildSiblingExtendUpdates(target, casterUuid, itemId, spellName, { excludeId = null, combat = false } = {}) {
  const roundSec = CONFIG.time.roundTime || 3;
  const updates = [];
  for (const e of target.effects ?? []) {
    if (e.id === excludeId || !e.active) continue;
    if (!matchesOptionalSpell(e, casterUuid, itemId, spellName)) continue;
    const f = e.flags?.vedmak ?? {};
    if (combat || f.timed?.rounds > 0 || f.timed?.pendingExpire) {
      updates.push({
        _id: e.id,
        "flags.vedmak.timed.rounds": (Number(f.timed?.rounds) || 0) + 1,
        "flags.vedmak.timed.pendingExpire": false
      });
    } else if (e.isTemporary || Number(e.duration?.value) > 0) {
      const rem = Math.max(0, Number(e.updateDuration?.().remaining ?? e.duration?.secondsRemaining ?? 0) || 0);
      updates.push({
        _id: e.id,
        start: startNow(),
        duration: { value: rem + roundSec, units: "seconds", expiry: null, expired: false },
        "flags.vedmak.timed.pendingExpire": false
      });
    }
  }
  return updates;
}

registerGMHandler("extendSpellEffects", async ({ targetUuid, casterUuid, itemId, spellName, combat }, userId) => {
  const caster = resolveActor(casterUuid);
  const target = resolveActor(targetUuid);
  if (!caster || !target || !userOwnsAny(userId, caster)) return;
  const updates = buildSiblingExtendUpdates(target, casterUuid, itemId, spellName, { combat: !!combat });
  if (updates.length) await target.updateEmbeddedDocuments("ActiveEffect", updates);
}, { lockKey: ({ targetUuid, itemId }) => `${targetUuid ?? ""}:${itemId ?? ""}` });

/**
 * Продлить на 1 раунд заклинание с необязательным поддержанием (maintainOptional: проверить срыв/перегрузку Энергии,
 * списать maintainCost Вын, добавить +1 раунд эффекту, связанным баффам/регенерации на заклинателе и всех союзниках,
 * а также зоне на сцене).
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
  const spellItem = actor.items.get(opt.itemId);
  const isVamp = !!spellItem?.system?.isVampire;
  const breakWhy = maintainBreakReason(actor, { isVampire: isVamp });
  if (breakWhy) {
    ui.notifications.warn(`${actor.name}: нельзя продлить «${opt.name}» (${breakWhy}).`);
    return null;
  }
  const cost = Number(opt.cost) || 0;
  const sta = actor.system.sta?.value ?? 0;
  if (cost > 0 && sta < cost) {
    ui.notifications.warn(`${actor.name}: не хватает Вын (${sta} из ${cost}), чтобы продлить «${opt.name}».`);
    return null;
  }
  const lines = [];
  let overload = 0;
  if (cost > 0) {
    const vigor = Math.max(0, actor.system.derived?.vigor ?? 0);
    const { used } = vigorUsed(actor);
    overload = !isVamp && actor.type === "character" ? Math.max(0, (used + cost) - Math.max(vigor, used)) : 0;
    const staAfter = sta - cost;
    const hpRes = await deductActorHp(actor, overload * 5, {
      patch: { "system.sta.value": staAfter },
      updateOptions: { vedmakVoluntaryStaSpend: true }
    });
    if (!isVamp) await addVigorUsed(actor, cost);
    if (overload > 0) {
      const absorbNote = hpRes.absorbed > 0 ? ` (поглощено временными ПЗ: ${hpRes.absorbed})` : "";
      lines.push(`Перегрузка Энергии на ${overload}: −${overload * 5} ПЗ${absorbNote}.`);
      const element = spellItem?.system?.kind === "invocation" ? "mixed" : (spellItem?.system?.element || "mixed");
      const eff = ELEMENTAL_FUMBLE[element] ?? ELEMENTAL_FUMBLE.mixed;
      lines.push(`Стихийный откат (${eff.label.toLowerCase()}): ${eff.text}`);
      if (eff.status) await actor.toggleStatusEffect(eff.status, { active: true });
    }
    if (staAfter <= 0) {
      await actor.toggleStatusEffect("disoriented", { active: true });
      lines.push("Вын исчерпана: дезориентация, испытание Уст и отдых до 20 Вын.");
    }
  }
  const combat = inCombat(actor);
  const roundSec = CONFIG.time.roundTime || 3;
  let nextRounds = 0;
  if (combat) {
    nextRounds = (Number(effect.flags?.vedmak?.timed?.rounds) || 0) + 1;
    await effect.update({
      "flags.vedmak.timed.rounds": nextRounds,
      "flags.vedmak.timed.pendingExpire": false
    });
  } else {
    const remSec = Math.max(0, Number(effect.updateDuration?.().remaining ?? effect.duration?.secondsRemaining ?? 0) || 0);
    const addSec = remSec + roundSec;
    await effect.update({
      start: startNow(),
      duration: { value: addSec, units: "seconds", expiry: null, expired: false },
      "flags.vedmak.timed.pendingExpire": false
    });
  }
  // Продлеваем связанные баффы/регенерацию этого же заклинания на заклинателе И на всех союзниках
  const casterUuid = opt.casterUuid || actor.uuid;
  const targets = optionalSpellTargets(actor);
  let extendedAllies = 0;
  for (const target of targets) {
    const siblingUpdates = buildSiblingExtendUpdates(target, casterUuid, opt.itemId, opt.name, {
      excludeId: target === actor ? effect.id : null,
      combat: combat || inCombat(target)
    });
    if (!siblingUpdates.length) continue;
    if (target.isOwner) {
      await target.updateEmbeddedDocuments("ActiveEffect", siblingUpdates);
      if (target !== actor) extendedAllies++;
    } else if (game.users.activeGM) {
      await asGM("extendSpellEffects", {
        targetUuid: target.token?.uuid ?? target.uuid,
        casterUuid, itemId: opt.itemId, spellName: opt.name,
        combat: combat || inCombat(target)
      });
      if (target !== actor) extendedAllies++;
    }
  }
  // И зону на сцене, если она привязана к этому заклинанию (для игрока без прав на регион — через ГМ)
  const zoneScene = game.combat?.started ? (game.combat.scene ?? canvas?.scene) : canvas?.scene;
  for (const r of zoneScene?.regions ?? []) {
    const z = r.flags?.vedmak?.zone;
    if (z?.actorUuid !== casterUuid || z?.itemId !== opt.itemId) continue;
    if (!Number.isFinite(z?.until) && !Number.isFinite(z?.expiresAt)) continue;
    let repeatLine = null;
    if (r.isOwner) {
      repeatLine = await extendRegionZone(r, actor, { roundSec });
    } else if (game.users.activeGM) {
      const res = await asGM("extendSpellZone", { sceneId: zoneScene.id, regionId: r.id, actorUuid: casterUuid, itemId: opt.itemId });
      repeatLine = res?.repeatLine ?? null;
    }
    if (repeatLine) lines.push(repeatLine);
  }
  const suffix = nextRounds ? ` (осталось ${nextRounds} р.)` : " (+1 раунд)";
  const allyNote = extendedAllies ? `; союзников продлено: ${extendedAllies}` : "";
  const line = `Продлено «${opt.name}»: −${cost} Вын${suffix}${allyNote}.`;
  lines.unshift(line);
  ui.notifications.info(`${actor.name}: ${line}`);
  await postCard({
    template: "systems/vedmak/templates/chat/turn.hbs",
    data: { name: actor.name, img: effect.img || actor.img, round: game.combat?.started ? game.combat.round : null, lines, buttons: [] },
    actor, flags: { extendSpell: { effectId: effect.id, itemId: opt.itemId, cost, rounds: nextRounds, overload } },
    messageMode: proxyMessageMode(actor, defaultMessageMode())
  });
  return { effect, cost, rounds: nextRounds, overload };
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
