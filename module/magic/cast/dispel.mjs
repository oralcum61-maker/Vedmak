// Рассеивание действующей магии (стр. 102): планирование и GM-обработчик сокета `dispelEffects`
// с проверкой каждой цели по её UUID (многоцелевое рассеивание).
// Нулевой слой пакета magic/cast/ — без импортов из соседних файлов.

import { resolveActor, doneKey, registerGMHandler, userOwnsAny, verifiedCheckTotal, actorVisibleOnScene } from "../../core/sockets.mjs";
import { spellAuto } from "../../config/spell-auto.mjs";

/** Магические эффекты актора: баффы, регенерация, порча и всё, где записан бросок заклинателя. */
const magicEffectsOf = actor => (actor?.effects ?? []).filter(e => {
  const v = e.flags?.vedmak;
  return v?.cast || v?.spellBuff || v?.hex || v?.spellLink;
});

/**
 * План Рассеивания по цели: снимается эффект, чей бросок заклинателя меньше броска Рассеивания (ничья — в пользу
 * магии); цена — половина Вын снятого. Эффект без записанного броска (поставлен до 4.100) сравнивает ведущий.
 * @returns {{lines: string[], ids: string[]}}
 */
export function dispelPlan(t, total, paid) {
  const target = resolveActor(t.tokenUuid) ?? resolveActor(t.actorUuid);
  if (!target) return { lines: [], ids: [] };
  const magic = magicEffectsOf(target);
  if (!magic.length) return { lines: [`${target.name}: действующей магии нет.`], ids: [] };
  const beaten = [], held = [], unknown = [];
  for (const e of magic) {
    const c = e.flags.vedmak.cast;
    if (!c) unknown.push(e);
    else if (total > c.total) beaten.push(e);
    else held.push(e);
  }
  const lines = [];
  if (beaten.length) {
    const need = beaten.reduce((sum, e) => sum + Math.floor((e.flags.vedmak.cast.cost ?? 0) / 2), 0);
    lines.push(`${target.name}: рассеяно — ${beaten.map(e => `«${e.name}» (${e.flags.vedmak.cast.total})`).join(", ")}.`
      + ` Цена — половина Вын: ${need}${paid < need ? ` (потрачено ${paid} — доплатите вручную)` : ""}.`);
  }
  if (held.length) lines.push(`${target.name}: устояло — ${held.map(e => `«${e.name}» (${e.flags.vedmak.cast.total})`).join(", ")}.`);
  if (unknown.length) lines.push(`${target.name}: бросок не записан, сравнивает ведущий — ${unknown.map(e => `«${e.name}»`).join(", ")}.`);
  return { lines, ids: beaten.map(e => e.id) };
}

registerGMHandler("dispelEffects", async ({ uuid, ids, casterUuid, messageId }, userId) => {
  const isGM = !!game.users.get(userId)?.isGM;
  const caster = resolveActor(casterUuid);
  const target = resolveActor(uuid);
  if (!target || !Array.isArray(ids) || !ids.length) return;
  const tKey = doneKey(uuid);
  let castTotal = Infinity;
  let msg = null;
  if (!isGM) {
    msg = game.messages.get(messageId);
    const att = msg?.flags?.vedmak?.attack;
    const cast = msg?.flags?.vedmak?.cast;
    const spell = caster?.items?.get(cast?.itemId);
    const already = !!cast?.dispelledTargets?.[tKey] || !!cast?.dispelDone;
    const casterOk = userOwnsAny(userId, caster) && msg?.author?.id === userId && cast?.works
      && !already
      && spell?.type === "spell" && spellAuto(spell.name)?.dispel
      && (att?.attacker?.actorUuid === caster.uuid || resolveActor(att?.attacker?.tokenUuid) === caster);
    if (!casterOk) return console.warn(`vedmak | отклонено Рассеивание от ${game.users.get(userId)?.name ?? userId}`);
    // Аудит R3 (SEC-11): итог — только сверенный с настоящими кубами сообщения; цель — своя или видимая на сцене
    castTotal = verifiedCheckTotal(msg, att?.roll);
    if (castTotal === null) return console.warn(`vedmak | отклонено Рассеивание без настоящего броска от ${game.users.get(userId)?.name ?? userId}`);
    if (!userOwnsAny(userId, target) && !actorVisibleOnScene(target)) return;
  }
  const allowed = new Set(magicEffectsOf(target)
    .filter(e => isGM || (e.flags.vedmak?.cast && castTotal > e.flags.vedmak.cast.total))
    .map(e => e.id));
  const del = ids.filter(id => allowed.has(id));
  if (del.length) {
    if (msg && !isGM) await msg.update({ [`flags.vedmak.cast.dispelledTargets.${tKey}`]: true });
    await target.deleteEmbeddedDocuments("ActiveEffect", del);
  }
}, {
  serialKey: ({ messageId }) => messageId ?? null,
  lockKey: ({ messageId, uuid }) => `${messageId ?? ""}:${uuid ?? ""}`
});
