// Долгие и поддерживаемые магические зоны на сцене: поиск зон поддержания и повторные удары каждый раунд.

import { SPELL_DEFENSES, levelLabel } from "../../config/magic.mjs";
import { actorToken, targetInfo } from "../../combat/common.mjs";
import { resolveActor } from "../../core/sockets.mjs";
import { postCard } from "../../core/cards.mjs";
import { zoneTokens, zonesOf } from "../../combat/zones.mjs";
import { spellDefenseButtons } from "./common.mjs";

/** Зоны поддерживаемого заклинания этого заклинателя на всех сценах (флаг `zone.maintain` — id предмета). */
export function maintainedZonesOf(actor, item) {
  return game.scenes.contents.flatMap(scene => zonesOf(scene).filter(r => {
    const z = r.flags.vedmak.zone;
    return z.maintain === item.id && z.actorUuid === actor.uuid;
  }));
}

/** Последняя карточка сотворения этого заклинания этим заклинателем. */
function lastCastMessage(actor, itemId) {
  return game.messages.contents.findLast(m => {
    const a = m.flags?.vedmak?.attack;
    return a?.spell?.itemId === itemId && !m.flags.vedmak.cast?.repeat
      && (a.attacker.actorUuid === actor.uuid || resolveActor(a.attacker.tokenUuid) === actor);
  }) ?? null;
}

/**
 * Карточка повторного удара долгой зоны по токенам: в начале хода заклинателя или когда кто-то вошёл в зону
 * посреди раунда (magic/zone-effects.mjs). Защита — против исходного результата сотворения.
 * @param {Array<Token|TokenDocument>} tokens
 * @returns {Promise<boolean>} была ли карточка
 */
export async function postZoneRepeat(actor, region, tokens, { round = 1, note = "" } = {}) {
  const z = region.flags.vedmak.zone;
  const message = lastCastMessage(actor, z.itemId);
  const atk = message?.flags.vedmak.attack;
  const item = actor.items.get(z.itemId);
  if (!atk || !item) return false;
  const targets = tokens.map(targetInfo);
  // Скрытый токен в зоне: имя и портрет в общей карточке выдали бы его — карточка уходит только ведущим
  const hiddenIn = tokens.some(t => (t.document ?? t).hidden);
  const s = item.system;
  const data = { ...atk, targets, notes: [note, "Защита — против того же результата сотворения."].filter(Boolean) };
  await postCard({
    template: "systems/vedmak/templates/chat/cast.hbs", actor,
    data: {
      ...data, repeat: round, hasTargets: targets.length > 0, showDefense: true,
      defenseButtons: spellDefenseButtons(atk.spell.defenses),
      kindLabel: CONFIG.VEDMAK.MAGIC_KINDS[s.kind], levelLabel: levelLabel(s.kind, s.level),
      elementLabel: s.kind === "spell" || s.kind === "sign" ? CONFIG.VEDMAK.MAGIC_ELEMENTS[s.element] : "",
      range: s.range, duration: s.duration,
      defenseLabel: s.defenseText || SPELL_DEFENSES[s.defense]?.label,
      cost: atk.spell.cost, paid: atk.spell.paid, works: true, selfLines: []
    },
    flags: { attack: data, cast: { itemId: item.id, works: true, repeat: true } },
    messageMode: hiddenIn ? "gm" : undefined
  });
  return true;
}

/**
 * Начало хода заклинателя: каждая его долгая зона с уроном или статусами снова бьёт всех, кто в ней.
 * Карточка — та же, что при сотворении, с новыми целями; защита — против исходного результата.
 */
export async function repeatZonesForTurn(actor, combat) {
  const scene = combat?.scene ?? canvas?.scene;
  const lines = [];
  for (const region of zonesOf(scene)) {
    const z = region.flags.vedmak.zone;
    if (!z.repeat || z.actorUuid !== actor.uuid) continue;
    // Поддержание уже прекращено — зону снимет обработчик конца поддержания
    if (z.maintain && !actor.effects.some(e => e.flags?.vedmak?.maintain?.itemId === z.maintain)) continue;
    const shape = region.shapes?.[0];
    const onScene = canvas?.scene?.id === scene?.id;
    const tokens = shape && onScene ? zoneTokens(shape, { region, exclude: actorToken(actor), showHidden: !actor.hasPlayerOwner }) : [];
    if (await postZoneRepeat(actor, region, tokens, { round: combat?.round ?? 1 })) {
      lines.push(`${actor.items.get(z.itemId)?.name ?? region.name}: зона бьёт снова — целей ${tokens.length}.`);
    }
  }
  return lines;
}
