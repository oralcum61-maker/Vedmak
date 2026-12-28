// Долгие и поддерживаемые магические зоны на сцене: поиск зон поддержания, повторные удары каждый раунд
// и истечение зон (в том числе при гибели или выбывании заклинателя).

import { SPELL_DEFENSES, levelLabel } from "../../config/magic.mjs";
import { actorToken, targetInfo } from "../../combat/common.mjs";
import { resolveActor, asGM, registerGMHandler, userOwnsAny, verifiedCheckTotal } from "../../core/sockets.mjs";
import { postCard } from "../../core/cards.mjs";
import { zoneTokensInScene, zonesOf, removeZones } from "../../combat/zones.mjs";
import { spellDefenseButtons } from "./common.mjs";

registerGMHandler("updateZoneCastSnap", async ({ sceneId, regionId, castSnap, messageId }, userId) => {
  const scene = game.scenes.get(sceneId);
  const region = scene?.regions?.get(regionId);
  const z = region?.flags?.vedmak?.zone;
  if (!region || !z) return;
  if (game.users.get(userId)?.isGM) {
    if (castSnap && typeof castSnap === "object") await region.setFlag("vedmak", "zone.castSnap", castSnap);
    return;
  }
  // Аудит R3 (SEC-16): снимок для игрока собирает ведущий из настоящей карточки сотворения, а не из присланного объекта
  const caster = z.actorUuid ? resolveActor(z.actorUuid) : null;
  if (!caster || !userOwnsAny(userId, caster) || z.castSnap) return;
  const msg = messageId ? game.messages.get(messageId) : null;
  const atk = msg?.flags?.vedmak?.attack;
  const item = caster.items.get(z.itemId);
  const okAttacker = atk && (atk.attacker?.actorUuid === caster.uuid || resolveActor(atk.attacker?.tokenUuid) === caster);
  if (!msg || msg.author?.id !== userId || !msg.flags.vedmak.cast?.works || !okAttacker || !item
    || atk.spell?.itemId !== z.itemId || verifiedCheckTotal(msg, atk.roll) === null) {
    return console.warn(`vedmak | отклонён снимок зоны от ${game.users.get(userId)?.name ?? userId}`);
  }
  const attack = foundry.utils.deepClone(atk);
  attack.targets = [];
  attack.notes = [];
  const sys = item.system;
  await region.setFlag("vedmak", "zone.castSnap", {
    attack,
    meta: { id: item.id, name: item.name, kind: sys.kind, level: sys.level, element: sys.element,
      range: sys.range, duration: sys.duration, defense: sys.defense, defenseText: sys.defenseText }
  });
}, { lockKey: ({ regionId }) => regionId ?? null });

/** Зоны поддерживаемого заклинания этого заклинателя на всех сценах (флаг `zone.maintain` — id предмета). */
export function maintainedZonesOf(actor, item) {
  return game.scenes.contents.flatMap(scene => zonesOf(scene).filter(r => {
    const z = r.flags.vedmak.zone;
    return z.maintain === item.id && z.actorUuid === actor.uuid;
  }));
}

/** Последняя карточка сотворения этого заклинания этим заклинателем. */
function lastCastMessage(actor, itemId) {
  if (!actor) return null;
  const msgs = game.messages?.contents ?? [];
  for (let i = msgs.length - 1, lim = Math.max(0, msgs.length - 400); i >= lim; i--) {
    const m = msgs[i];
    const a = m.flags?.vedmak?.attack;
    if (a?.spell?.itemId === itemId && !m.flags.vedmak.cast?.repeat
      && (a.attacker.actorUuid === actor.uuid || resolveActor(a.attacker.tokenUuid) === actor)) {
      return m;
    }
  }
  return null;
}

/**
 * Карточка повторного удара долгой зоны по токенам: в начале хода заклинателя или когда кто-то вошёл в зону
 * посреди раунда (magic/zone-effects.mjs). Защита — против исходного результата сотворения.
 * Параметры сотворения читаются из чата или из сохранённого снимка `flags.vedmak.zone.castSnap`,
 * чтобы зона не ломалась при очистке истории сообщений.
 * @param {Actor|null} actor
 * @param {RegionDocument} region
 * @param {Array<Token|TokenDocument>} tokens
 * @returns {Promise<boolean>} была ли карточка
 */
export async function postZoneRepeat(actor, region, tokens, { round = 1, note = "" } = {}) {
  // В зоне нет целей — не спамим пустой карточкой в чат
  if (!tokens?.length) return false;
  const z = region.flags.vedmak.zone;
  const caster = actor ?? (z.actorUuid ? resolveActor(z.actorUuid) : null);
  const message = lastCastMessage(caster, z.itemId);
  const snap = z.castSnap ?? null;
  const atk = message?.flags?.vedmak?.attack ?? snap?.attack ?? null;
  const item = caster?.items?.get(z.itemId) ?? null;
  const meta = item ? {
    id: item.id, name: item.name, kind: item.system.kind, level: item.system.level,
    element: item.system.element, range: item.system.range, duration: item.system.duration,
    defense: item.system.defense, defenseText: item.system.defenseText
  } : snap?.meta ?? null;
  if (!atk || !meta) return false;
  const targets = tokens.map(targetInfo);
  // Скрытый токен в зоне: имя и портрет в общей карточке выдали бы его — карточка уходит только ведущим
  const hiddenIn = tokens.some(t => (t.document ?? t).hidden);
  const data = { ...atk, targets, notes: [note, "Защита — против того же результата сотворения."].filter(Boolean) };
  await postCard({
    template: "systems/vedmak/templates/chat/cast.hbs", actor: caster,
    data: {
      ...data, repeat: round, hasTargets: targets.length > 0, showDefense: true,
      defenseButtons: spellDefenseButtons(atk.spell.defenses),
      kindLabel: CONFIG.VEDMAK.MAGIC_KINDS[meta.kind], levelLabel: levelLabel(meta.kind, meta.level),
      elementLabel: meta.kind === "spell" || meta.kind === "sign" ? CONFIG.VEDMAK.MAGIC_ELEMENTS[meta.element] : "",
      range: meta.range, duration: meta.duration,
      defenseLabel: meta.defenseText || SPELL_DEFENSES[meta.defense]?.label,
      cost: atk.spell.cost, paid: atk.spell.paid, works: true, selfLines: []
    },
    flags: { attack: data, cast: { itemId: meta.id ?? z.itemId, works: true, repeat: true } },
    messageMode: hiddenIn ? "gm" : undefined
  });
  return true;
}

/**
 * Снять зоны на сцене, срок которых истёк, даже если заклинатель погиб, выбыл из боя или не получил свой ход.
 * @returns {Promise<string[]>} строки отчёта
 */
export async function expireOrphanedZones(scene, combat = game.combat) {
  if (!scene) return [];
  const activeCombat = combat?.started ? combat : null;
  const now = game.time.worldTime ?? 0;
  const expired = [];
  for (const r of zonesOf(scene)) {
    const z = r.flags?.vedmak?.zone;
    if (!z) continue;
    const caster = z.actorUuid ? resolveActor(z.actorUuid) : null;
    const casterInCombat = activeCombat && caster
      ? activeCombat.combatants.some(c => c.actor === caster && !c.defeated)
      : false;
    const casterGone = !caster || caster.statuses?.has("dead") || (activeCombat && !casterInCombat);
    if (z.maintain) {
      if (casterGone || !caster.effects.some(e => e.active && e.flags?.vedmak?.maintain?.itemId === z.maintain)) {
        expired.push(r);
      }
      continue;
    }
    if (activeCombat && z.until !== null && z.until !== undefined && Number.isFinite(Number(z.until))) {
      const until = Number(z.until);
      if (activeCombat.round > until || (activeCombat.round >= until && casterGone)) {
        expired.push(r);
        continue;
      }
    }
    if (activeCombat && z.instant && casterGone) {
      const created = Number(z.createdRound);
      if (!Number.isFinite(created) || activeCombat.round > created) {
        expired.push(r);
        continue;
      }
    }
    if (z.expiresAt !== null && z.expiresAt !== undefined && Number.isFinite(Number(z.expiresAt)) && now >= Number(z.expiresAt)) {
      expired.push(r);
    }
  }
  if (!expired.length) return [];
  await removeZones(expired);
  return [`Истекшие зоны сняты: ${expired.map(r => r.name).join(", ")}.`];
}

let orphanZoneHookRegistered = false;
function registerOrphanZoneHook() {
  if (orphanZoneHookRegistered || typeof Hooks === "undefined") return;
  orphanZoneHookRegistered = true;
  Hooks.on("updateCombat", (combat, changed) => {
    if (!("round" in changed) || !combat?.started || !game.users.activeGM?.isSelf) return;
    const scene = combat.scene ?? canvas?.scene;
    expireOrphanedZones(scene, combat).catch(err => console.warn("vedmak | истечение зон по раунду", err));
  });
}
registerOrphanZoneHook();

/**
 * Повторный удар одной долгой/продлённой зоны в текущем раунде (не чаще одного раза за раунд).
 * Вызывается в начале хода заклинателя (`repeatZonesForTurn`) и при продлении `maintainOptional` (`extendOptionalSpell`).
 * @returns {Promise<string|null>} строка отчёта или null
 */
export async function triggerZoneRepeat(actor, region, combat, { note = "" } = {}) {
  const z = region?.flags?.vedmak?.zone;
  if (!z?.repeat || !actor) return null;
  const round = combat?.started ? combat.round : 1;
  if (combat?.started && Number(z.lastRepeatRound) === round) return null;
  const scene = region.parent ?? combat?.scene ?? canvas?.scene;
  const shape = region.shapes?.[0];
  const tokens = shape && scene
    ? zoneTokensInScene(scene, region, { excludeActorUuid: actor.uuid, showHidden: !actor.hasPlayerOwner })
    : [];
  if (combat?.started && (game.user?.isGM || region.isOwner)) {
    await region.setFlag("vedmak", "zone.lastRepeatRound", round).catch(() => {});
  }
  if (!tokens.length) return null;
  if (await postZoneRepeat(actor, region, tokens, { round, note })) {
    return `${actor.items.get(z.itemId)?.name ?? z.itemName ?? region.name}: зона бьёт снова — целей ${tokens.length}.`;
  }
  return null;
}

/**
 * Начало хода заклинателя: каждая его долгая зона с уроном или статусами снова бьёт всех, кто в ней.
 * Карточка — та же, что при сотворении, с новыми целями; защита — против исходного результата.
 */
export async function repeatZonesForTurn(actor, combat) {
  const scene = combat?.scene ?? canvas?.scene;
  const lines = [];
  if (game.users.activeGM?.isSelf) {
    lines.push(...await expireOrphanedZones(scene, combat));
  }
  for (const region of zonesOf(scene)) {
    const z = region.flags.vedmak.zone;
    if (!z.repeat || z.actorUuid !== actor.uuid) continue;
    // Поддержание уже прекращено — зону снимет обработчик конца поддержания
    if (z.maintain && !actor.effects.some(e => e.flags?.vedmak?.maintain?.itemId === z.maintain)) continue;
    // Зона ждёт решения о продлении maintainOptional — не бьёт бесплатно до продления
    if (z.until !== null && z.until !== undefined && combat && combat.round >= z.until) continue;
    const line = await triggerZoneRepeat(actor, region, combat);
    if (line) lines.push(line);
  }
  return lines;
}
