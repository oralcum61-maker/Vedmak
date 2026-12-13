// Автоматизация боя: защита НИП, бросок урона после попадания, применение урона и эффектов.
// Каждый шаг включается своей настройкой мира (по умолчанию все выключены). Шаг выполняет один клиент — тот, кто отвечает
// за актора, — поэтому карточки не дублируются, даже если у всех открыт чат.

import { defend, bestDefense, knowsDispel } from "./defense.mjs";
import { damageFromDefense, damageQuotaUsed, hitStatusDone } from "./damage.mjs";
import { isBatchApplyingAttack } from "./damage/workflow.mjs";
import { resolveActor, asGM, proxyMessageMode, defaultMessageMode } from "./common.mjs";
import { requestSpellEffects } from "../magic/effects.mjs";
import { setting } from "../util.mjs";

/** Кто бросает за актора: его игрок в сети, иначе ведущий. */
function responsibleUser(actor) {
  if (!actor) return game.users.activeGM;
  const players = game.users.filter(u => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"));
  return players.find(u => u.character?.id === actor.id) ?? players[0] ?? game.users.activeGM;
}

const isMine = actor => responsibleUser(actor)?.isSelf ?? false;
const actorOf = ref => resolveActor(ref?.tokenUuid) ?? resolveActor(ref?.actorUuid);

/** Карточка атаки: цели без игрока защищаются сами, магия без защиты срабатывает на всех. */
async function onAttack(message, attack) {
  if (!game.users.activeGM?.isSelf) return;
  if (attack.spell && !attack.spell.works) return;
  const onlyAuto = attack.spell?.defenses?.length === 1 && attack.spell.defenses[0] === "auto";
  // Карточки защиты создаёт клиент ведущего: его режим чата («Ведущему») спрятал бы их от игрока-атакующего,
  // поэтому берём режим карточки атаки, а для атаки игрока — «всем»
  const messageMode = proxyMessageMode(actorOf(attack.attacker), attack.config?.messageMode);
  for (const target of attack.targets ?? []) {
    const actor = actorOf(target);
    if (!actor) continue;
    if (onlyAuto) {
      // Цель игрока, знающая «Рассеивание», может рассеять и магию без защиты — решает сама кнопкой
      const canDispel = actor.hasPlayerOwner && knowsDispel(actor);
      if (setting("autoApply") && !canDispel) await defend(message, target, "auto", { skipDialog: true, messageMode, auto: true });
      continue;
    }
    if (!setting("autoDefense") || actor.hasPlayerOwner) continue;
    await defend(message, target, bestDefense(actor, attack), { skipDialog: true, messageMode, auto: true });
  }
}

/** Карточка защиты: попадание — урон без окна; магия без урона — эффекты; статус от приёма. */
async function onDefense(message, def) {
  const attacker = actorOf(def.attack.attacker);
  // Способности защищающегося, меняющие исход до урона/эффектов («Игнорировать удар», «Реакция оцелота», «Боевая ясность»)
  const waitsIgnore = !!(def.treeIgnore && def.critLevel && !def.treeIgnoreUsed);
  const waitsRebound = !!(def.treeOcelot && !def.treeOcelotUsed) || !!(def.treeClarity && !def.treeClarityUsed);
  if (def.canDamage && !waitsIgnore && !waitsRebound && setting("autoDamage") && isMine(attacker) && !isBatchApplyingAttack(def.attackMessageId)) {
    // Если за атакующего-игрока бросает ведущий (игрока нет в сети), карточка урона не должна стать «Ведущему»
    await damageFromDefense(message, { skipDialog: true, auto: true, messageMode: game.user.isGM ? proxyMessageMode(attacker, defaultMessageMode()) : undefined });
  }
  if (!setting("autoApply") || waitsRebound) return;
  if (def.canApplyEffects && !def.effectsApplied && isMine(attacker)) await requestSpellEffects(message);
  // «Калечащая рана» (PLAN 4.353): параметр цели — эффектом, один раз на карточку
  if (def.treeCripple?.amount && !def.treeCrippleApplied && game.users.activeGM?.isSelf) {
    await asGM("treeCripple", { messageId: message.id });
  }
  if (def.hit && def.attack.hitStatus && !hitStatusDone(message) && game.users.activeGM?.isSelf) {
    for (const status of [def.attack.hitStatus, def.attack.hitStatus2].filter(Boolean)) {
      await asGM("setStatus", { uuid: def.defender.tokenUuid ?? def.defender.actorUuid, status, active: true, messageId: message.id });
    }
    for (const status of def.attack.hitRemoveStatuses ?? []) {
      await asGM("setStatus", { uuid: def.defender.tokenUuid ?? def.defender.actorUuid, status, active: false, messageId: message.id });
    }
  }
}

/** Словесная дуэль: цели ведущего отвечают сами — Игнорировать или Сменой темы (или защита по Переработке). */
async function onVerbalAttack(message, atk) {
  if (!setting("autoDefense") || !game.users.activeGM?.isSelf) return;
  if (atk.allySupport) return;
  const { verbalDefend, bestVerbalDefense } = await import("./verbal/core.mjs");
  const messageMode = proxyMessageMode(actorOf(atk.attacker), atk.messageMode);
  for (const target of atk.targets ?? []) {
    const actor = actorOf(target);
    if (!actor || actor.hasPlayerOwner) continue;
    await verbalDefend(message, target, bestVerbalDefense(actor, atk), { skipDialog: true, messageMode });
  }
}

/** Исход обмена в дуэли: ведущий применяет Решительность / эффекты сразу. */
async function onVerbalOutcome(message, v) {
  if ((!v.loss && !v.heal && !v.toolEffect) || v.applied || !setting("autoApply") || !game.users.activeGM?.isSelf) return;
  await asGM("verbalApply", { messageId: message.id });
}

/** Карточка урона: ведущий применяет сразу — если по этой защите урон ещё не применён другой карточкой. */
async function onDamage(message, dmg) {
  if (dmg.applied || !setting("autoApply") || !game.users.activeGM?.isSelf) return;
  // «Сила духа» Варвара: карточка смертельного урона ждёт решения защищающегося до автоприменения
  if (dmg.treeFortitude && !dmg.treeFortitudeUsed) return;
  // Вторая карточка по той же защите (урон бросили вручную, пока автоматика бросала свой, или переброс ведущего)
  // сама не применяется: второй урон — только кнопкой и с подтверждением
  if (damageQuotaUsed(message)) {
    return ui.notifications.info(`Урон по «${dmg.target?.name ?? "цели"}» от этой атаки уже применён — новая карточка ждёт решения ведущего.`);
  }
  await asGM("applyDamage", { messageId: message.id });
}

export function registerCombatAutomation() {
  Hooks.on("createChatMessage", async message => {
    const flags = message.flags?.vedmak;
    if (!flags) return;
    try {
      if (flags.attack?.kind === "attack" && !flags.defensePrompt) await onAttack(message, flags.attack);
      else if (flags.defense?.kind === "defense") await onDefense(message, flags.defense);
      else if (flags.damage?.kind === "damage") await onDamage(message, flags.damage);
      else if (flags.verbal?.kind === "attack") await onVerbalAttack(message, flags.verbal);
      else if (flags.verbal?.kind === "outcome") await onVerbalOutcome(message, flags.verbal);
    } catch (err) {
      console.error("vedmak | автоматизация боя", err);
    }
  });
}
