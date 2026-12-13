// Зоны и движение токенов (у активного ведущего):
// - аура зоны (Ирден, config/magic.mjs ZONE_AURAS): вошёл — эффект со штрафом, вышел или зона снята — эффект снят;
// - долгая зона с уроном или статусами бьёт того, кто вошёл в неё посреди раунда, — раз за раунд на токен
//   (в начале хода заклинателя она бьёт всех внутри, cast.mjs repeatZonesForTurn).
// Ловим и `moveToken` (перетаскивание на холсте, до смены x/y документа), и `preUpdateToken`/`updateToken`
// (телепорт, макрос, правка координат), а также создание/удаление токена и перемещение самой зоны.

import { zonesOf, pointInZone, tokenDocPoints } from "../combat/zones.mjs";
import { resolveActor } from "../core/sockets.mjs";
import { serialByKey } from "../util.mjs";
import { postZoneRepeat } from "./cast.mjs";
import { tokenLevelId } from "../core/levels.mjs";

const SYS = "vedmak";
const isActiveGM = () => game.users.activeGM?.isSelf;
const auraEffects = (actor, regionId) => actor?.effects?.filter(e => e.flags?.[SYS]?.zoneAura === regionId) ?? [];

/** Снять эффекты ауры, которые ещё есть: их мог уже снять другой токен того же актора или ведущий руками. */
async function dropAura(actor, regionId) {
  const ids = auraEffects(actor, regionId).map(e => e.id).filter(id => actor.effects.has(id));
  if (!ids.length) return;
  try {
    await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  } catch (err) {
    // Сняли одновременно с нами (истёк, убран руками) — это не ошибка
    if (ids.some(id => actor.effects.has(id))) throw err;
  }
}

const auraQueues = new Map();
const auraQueued = (key, fn) => serialByKey(auraQueues, key, fn);
const enterQueues = new Map();
const enterQueued = (key, fn) => serialByKey(enterQueues, key, fn);
/** Предыдущие координаты токена из preUpdateToken — чтобы в updateToken отличить вход в зону от движения внутри. */
const prevTokenPos = new Map();

/** Точка центра токена с учётом его высоты и этажа (overrideAt — из moveToken или preUpdateToken). */
function tokenCenter(tokenDoc, overrideAt = null) {
  const at = overrideAt ?? { x: tokenDoc._source?.x ?? tokenDoc.x, y: tokenDoc._source?.y ?? tokenDoc.y };
  const p = tokenDoc.getCenterPoint(at);
  const elevation = Number(overrideAt?.elevation ?? tokenDoc._source?.elevation ?? tokenDoc.elevation) || 0;
  const level = overrideAt?.level ?? tokenLevelId(tokenDoc);
  return { ...p, elevation, level };
}

/** Проверка «хотя бы краем в зоне» (9 точек, включая крупных существ 2×2+) с учётом этажа и высоты. */
function tokenInZone(region, tokenDoc, overrideAt = null) {
  const level = overrideAt?.level ?? tokenLevelId(tokenDoc);
  return tokenDocPoints(tokenDoc, overrideAt).some(pt => pointInZone(region, pt, level));
}

/** Поставить или снять эффект ауры зоны на акторе токена. Учитывает все токены актора на сцене и очередь на пару (актор, зона). */
function setAura(tokenDoc, region, movedPoint = null) {
  const actor = tokenDoc.actor;
  const z = region.flags?.[SYS]?.zone;
  if (!actor || !z?.aura) return Promise.resolve();
  return auraQueued(`${actor.uuid}|${region.id}`, async () => {
    const scene = region.parent;
    const inside = !!scene?.regions?.has(region.id) && (scene?.tokens ?? []).some(t => {
      if (t.actor !== actor) return false;
      return tokenInZone(region, t, t === tokenDoc ? movedPoint : null);
    });
    const existing = auraEffects(actor, region.id);
    // Штраф ауры (Ирден) заклинателя не трогает; облако лунной пыли проявляет и бросившего
    if (!inside || (actor.uuid === z.actorUuid && z.aura.stats?.length)) {
      if (existing.length) await dropAura(actor, region.id);
      return;
    }
    if (existing.length) return;
    const value = Math.max(0, Number(z.aura.value) || 0);
    const changes = value ? (z.aura.stats ?? []).map(k => ({ key: `system.stats.${k}.mod`, type: "add", value: String(-value), phase: "initial" })) : [];
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: z.aura.label, img: z.aura.img || "icons/magic/symbols/runes-triangle-magenta.webp",
      system: { changes }, description: value ? `${z.aura.text} Штраф −${value}.` : z.aura.text,
      // reveals — проявлен: «Покров» и невидимость слабеют, бесплотные становятся материальными
      flags: { [SYS]: { zoneAura: region.id, reveals: !!z.aura.reveals } }
    }]);
  });
}

/** Вошёл в долгую зону посреди раунда: удар зоны по нему одному, не чаще раза за раунд (очередь гасит гонку moveToken/updateToken). */
function enterRepeatZone(region, tokenDoc) {
  return enterQueued(`${region.id}|${tokenDoc.id}`, async () => {
    if (!region.parent?.regions?.has(region.id)) return;
    const z = region.flags?.[SYS]?.zone;
    const combat = game.combat;
    if (!z?.repeat || !combat?.started || (z.combatId && z.combatId !== combat.id)) return;
    const caster = resolveActor(z.actorUuid);
    if (!caster || tokenDoc.actor?.uuid === z.actorUuid) return;
    if (z.maintain && !caster.effects.some(e => e.flags?.[SYS]?.maintain?.itemId === z.maintain)) return;
    if (tokenDoc.actor?.statuses?.has(CONFIG.specialStatusEffects.DEFEATED)) return;
    if (z.entered?.[tokenDoc.id] === combat.round) return;
    await region.update({ [`flags.${SYS}.zone.entered.${tokenDoc.id}`]: combat.round });
    await postZoneRepeat(caster, region, [tokenDoc], { round: combat.round, note: `${tokenDoc.name} входит в зону посреди раунда.` });
  });
}

/** Пересчитать ауры и вход в опасные зоны после перемещения токена из `beforePos` в `afterPos`. */
async function handleTokenPosition(tokenDoc, afterPos, beforePos = null) {
  const scene = tokenDoc.parent;
  const zones = zonesOf(scene).filter(r => r.flags[SYS].zone.aura || r.flags[SYS].zone.repeat);
  if (!zones.length) return;
  const now = tokenCenter(tokenDoc, afterPos);
  const before = beforePos ? tokenCenter(tokenDoc, beforePos) : null;
  for (const region of zones) {
    const z = region.flags[SYS].zone;
    const inside = pointInZone(region, now, now.level);
    const wasInside = before ? pointInZone(region, before, before.level) : false;
    if (z.aura) await setAura(tokenDoc, region, afterPos);
    if (z.repeat && inside && !wasInside) await enterRepeatZone(region, tokenDoc);
  }
}

/** Обновить ауру зоны для всех токенов на её сцене (при создании или перемещении области). */
async function syncRegionAura(region) {
  const seen = new Set();
  for (const t of region.parent?.tokens ?? []) {
    if (!t.actor || seen.has(t.actor.uuid)) continue;
    seen.add(t.actor.uuid);
    await setAura(t, region);
  }
}

export function registerZoneEffectHooks() {
  Hooks.on("moveToken", (tokenDoc, movement) => {
    if (!isActiveGM()) return;
    // В момент хука документ ещё в прежней точке: где токен теперь — последняя пройденная точка движения
    const at = movement?.passed?.waypoints?.at(-1) ?? movement?.destination ?? {};
    const before = movement?.origin ?? null;
    handleTokenPosition(tokenDoc, at, before).catch(err => console.error("vedmak | зоны и движение", err));
  });
  Hooks.on("preUpdateToken", (tokenDoc, changes) => {
    if (!isActiveGM()) return;
    if (!("x" in changes || "y" in changes || "elevation" in changes || "level" in changes)) return;
    prevTokenPos.set(tokenDoc.uuid, {
      x: tokenDoc._source?.x ?? tokenDoc.x,
      y: tokenDoc._source?.y ?? tokenDoc.y,
      elevation: Number(tokenDoc._source?.elevation ?? tokenDoc.elevation) || 0,
      level: tokenLevelId(tokenDoc)
    });
  });
  Hooks.on("updateToken", (tokenDoc, changes) => {
    if (!isActiveGM()) return;
    if (!("x" in changes || "y" in changes || "elevation" in changes || "level" in changes)) return;
    const before = prevTokenPos.get(tokenDoc.uuid) ?? null;
    prevTokenPos.delete(tokenDoc.uuid);
    const after = {
      x: tokenDoc._source?.x ?? tokenDoc.x,
      y: tokenDoc._source?.y ?? tokenDoc.y,
      elevation: Number(tokenDoc._source?.elevation ?? tokenDoc.elevation) || 0,
      level: tokenLevelId(tokenDoc)
    };
    handleTokenPosition(tokenDoc, after, before).catch(err => console.error("vedmak | зоны и обновление токена", err));
  });
  // Токен создан прямо внутри активной зоны с аурой
  Hooks.on("createToken", tokenDoc => {
    if (!isActiveGM()) return;
    const zones = zonesOf(tokenDoc.parent).filter(r => r.flags[SYS].zone.aura);
    if (!zones.length) return;
    Promise.all(zones.map(r => setAura(tokenDoc, r))).catch(err => console.error("vedmak | аура нового токена", err));
  });
  // Токен удалён: снять зависшую ауру со связанного актора, если других его токенов в зоне нет
  Hooks.on("deleteToken", tokenDoc => {
    prevTokenPos.delete(tokenDoc.uuid);
    if (!isActiveGM() || !tokenDoc.actor) return;
    const zones = zonesOf(tokenDoc.parent).filter(r => r.flags[SYS].zone.aura);
    if (!zones.length) return;
    Promise.all(zones.map(r => setAura(tokenDoc, r))).catch(err => console.error("vedmak | снятие ауры токена", err));
  });
  // Новая зона с аурой: эффект всем, кто уже внутри
  Hooks.on("createRegion", region => {
    if (!isActiveGM() || !region.flags?.[SYS]?.zone?.aura) return;
    syncRegionAura(region).catch(err => console.error("vedmak | аура зоны", err));
  });
  // Зону сдвинули или изменили размер — пересчитать, кто теперь внутри
  Hooks.on("updateRegion", (region, changes) => {
    if (!isActiveGM() || !region.flags?.[SYS]?.zone?.aura) return;
    if (!("shapes" in changes || "elevation" in changes || "levels" in changes || "flags" in changes)) return;
    syncRegionAura(region).catch(err => console.error("vedmak | обновление ауры зоны", err));
  });
  // Зона снята: её эффекты уходят со всех токенов сцены
  Hooks.on("deleteRegion", region => {
    if (!isActiveGM() || !region.flags?.[SYS]?.zone?.aura) return;
    const run = async () => {
      // Связанный актор с несколькими токенами на сцене — один раз, иначе второй раз удалялся бы тот же эффект
      const actors = new Set((region.parent?.tokens ?? []).map(t => t.actor).filter(Boolean));
      for (const actor of actors) await dropAura(actor, region.id);
    };
    run().catch(err => console.error("vedmak | аура зоны", err));
  });
}
