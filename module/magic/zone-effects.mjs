// Зоны и движение токенов (у активного ведущего):
// - аура зоны (Ирден, config/magic.mjs ZONE_AURAS): вошёл — эффект со штрафом, вышел или зона снята — эффект снят;
// - долгая зона с уроном или статусами бьёт того, кто вошёл в неё посреди раунда, — раз за раунд на токен
//   (в начале хода заклинателя она бьёт всех внутри, cast.mjs repeatZonesForTurn).
// Ловим и `moveToken` (перетаскивание на холсте, до смены x/y документа), и `preUpdateToken`/`updateToken`
// (телепорт, макрос, правка координат), а также создание/удаление токена и перемещение самой зоны.

import { zonesOf, pointInZone, tokenDocPoints } from "../combat/zones.mjs";
import { resolveActor } from "../core/sockets.mjs";
import { serialByKey, esc } from "../util.mjs";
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
/** Защита от двойного прогона setAura/входа при срабатывании и moveToken, и updateToken за один перенос токена. */
const recentMoveTick = new Map();
/** Снимок токенов внутри опасных зон до перемещения области ведущим (preUpdateRegion → updateRegion). */
const prevRegionInside = new Map();

/** Признак зоны Ирдена (по ключу, флагу или названию заклинания/области). */
function isYrdenZone(region) {
  const z = region?.flags?.[SYS]?.zone;
  if (!z) return false;
  if (z.key === "yrden" || z.yrdenSlow) return true;
  return /ирден|yrden/i.test(`${z.itemName ?? ""} ${region.name ?? ""}`);
}

/** Чудовище (не гуманоид), на которое ложится замедление Ирдена. */
function isYrdenMonster(actor) {
  return !!actor && actor.type === "monster" && !actor.system?.isHumanoid;
}

/** Есть ли у зоны аура или замедление Ирдена. */
function hasZoneAura(region) {
  const z = region?.flags?.[SYS]?.zone;
  return !!(z?.aura || isYrdenZone(region));
}

/** Нормализация позиции токена (координаты, высота, этаж). */
function normPos(tokenDoc, pos = null) {
  return {
    x: Number(pos?.x ?? tokenDoc._source?.x ?? tokenDoc.x) || 0,
    y: Number(pos?.y ?? tokenDoc._source?.y ?? tokenDoc.y) || 0,
    elevation: Number(pos?.elevation ?? tokenDoc._source?.elevation ?? tokenDoc.elevation) || 0,
    level: pos?.level ?? tokenLevelId(tokenDoc)
  };
}

/** Проверка «хотя бы краем в зоне» (9 точек, включая крупных существ 2×2+) с учётом этажа и высоты. */
function tokenInZone(region, tokenDoc, overrideAt = null) {
  const level = overrideAt?.level ?? tokenLevelId(tokenDoc);
  return tokenDocPoints(tokenDoc, overrideAt).some(pt => pointInZone(region, pt, level));
}

/** Вошёл ли токен в зону по ходу траектории (учитывая промежуточные точки passed.waypoints и проход насквозь). */
function tokenEnteredAlongPath(region, tokenDoc, pathPoints, wasInside) {
  let prevIn = wasInside;
  const gs = Math.max(20, (Number(tokenDoc.parent?.grid?.size) || 100) * 0.4);
  for (let s = 1; s < pathPoints.length; s++) {
    const a = pathPoints[s - 1];
    const b = pathPoints[s];
    const dist = Math.hypot((b.x ?? 0) - (a.x ?? 0), (b.y ?? 0) - (a.y ?? 0));
    const steps = Math.max(1, Math.min(40, Math.ceil(dist / gs)));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const pt = {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        elevation: a.elevation + (b.elevation - a.elevation) * t,
        level: t < 0.5 ? a.level : b.level
      };
      const nowIn = tokenInZone(region, tokenDoc, pt);
      if (nowIn && !prevIn) return true;
      prevIn = nowIn;
    }
  }
  return false;
}

/** Поставить или снять эффект ауры зоны (или замедления Ирдена) на акторе токена. */
function setAura(tokenDoc, region, movedPoint = null) {
  const actor = tokenDoc.actor;
  const z = region.flags?.[SYS]?.zone;
  const yrden = isYrdenZone(region);
  if (!actor || (!z?.aura && !yrden)) return Promise.resolve();
  return auraQueued(`${actor.uuid}|${region.id}`, async () => {
    const scene = region.parent;
    const inside = !!scene?.regions?.has(region.id) && (scene?.tokens ?? []).some(t => {
      if (t.actor !== actor) return false;
      return tokenInZone(region, t, t === tokenDoc ? movedPoint : null);
    });
    const existing = auraEffects(actor, region.id);
    const monster = isYrdenMonster(actor);
    const auraVal = Math.max(0, Number(z.aura?.value) || 0);
    // Штраф ауры (Ирден) заклинателя не трогает; облако лунной пыли проявляет и бросившего
    const excludedCaster = actor.uuid === z.actorUuid && ((z.aura?.stats?.length ?? 0) > 0 || yrden);
    // Отдельная зона Ирдена без явной z.aura — действует замедлением только на чудовищ
    const applies = inside && !excludedCaster && (z.aura ? true : monster);
    if (!applies) {
      if (existing.length) await dropAura(actor, region.id);
      return;
    }
    if (existing.length) return;
    if (z.aura && (auraVal > 0 || !yrden || !monster)) {
      const changes = auraVal
        ? (z.aura.stats ?? []).map(k => ({ key: `system.stats.${k}.mod`, type: "add", value: String(-auraVal), phase: "initial" }))
        : [];
      await actor.createEmbeddedDocuments("ActiveEffect", [{
        name: z.aura.label,
        img: z.aura.img || "icons/magic/symbols/runes-triangle-magenta.webp",
        system: { changes },
        description: auraVal ? `${z.aura.text} Штраф −${auraVal}.` : z.aura.text,
        // reveals — проявлен: «Покров» и невидимость слабеют, бесплотные становятся материальными
        flags: { [SYS]: { zoneAura: region.id, reveals: !!z.aura.reveals, ...(yrden && monster ? { yrdenSlow: true } : {}) } }
      }]);
      return;
    }
    // Замедление Ирдена по чудовищу (−2 Скор и −2 Реак, проявление бесплотных)
    if (yrden && monster) {
      await actor.createEmbeddedDocuments("ActiveEffect", [{
        name: "Ирден: замедление",
        img: z.aura?.img || "icons/magic/symbols/runes-triangle-magenta.webp",
        system: {
          changes: [
            { key: "system.stats.spd.mod", type: "add", value: "-2", phase: "initial" },
            { key: "system.stats.ref.mod", type: "add", value: "-2", phase: "initial" }
          ]
        },
        description: "Магический круг Ирдена сковывает чудовище: −2 Скор и −2 Реак; бесплотные становятся материальными.",
        flags: { [SYS]: { zoneAura: region.id, yrdenSlow: true, reveals: true } }
      }]);
    }
  });
}

/** Вошёл в ловушку следопыта: отправить ведущему и хозяину ловушки карточку с кнопкой срабатывания. */
function enterRangerTrap(region, tokenDoc) {
  return enterQueued(`trap|${region.id}|${tokenDoc.id}`, async () => {
    const scene = region.parent;
    if (!scene?.regions?.has(region.id)) return;
    const z = region.flags?.[SYS]?.zone;
    const trap = z?.rangerTrapData;
    if (!z?.rangerTrap || !trap || trap.triggered) return;
    if (!tokenDoc.actor || tokenDoc.actor.uuid === z.actorUuid) return;
    if (tokenDoc.actor.statuses?.has(CONFIG.specialStatusEffects.DEFEATED)) return;
    if (z.trapAlerted?.[tokenDoc.id]) return;
    await region.update({ [`flags.${SYS}.zone.trapAlerted.${tokenDoc.id}`]: true });
    const setter = resolveActor(z.actorUuid);
    const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
    const recipients = new Set(game.users.filter(u => u.isGM).map(u => u.id));
    if (setter) {
      for (const u of game.users) {
        if (setter.testUserPermission(u, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER)) recipients.add(u.id);
      }
    }
    const label = trap.label || "Ловушка следопыта";
    const dc = Number(trap.detectDc) || 14;
    const content = `<div class="vedmak-card">
      <header class="card-head">
        <span class="card-glyph"><i class="fa-solid fa-crosshairs"></i></span>
        <div class="card-ident">
          <span class="card-name">${esc(label)}</span>
          <span class="card-sub">Срабатывание ловушки</span>
        </div>
      </header>
      <div class="card-body">
        <p><b>${esc(tokenDoc.name)}</b> заходит в зону ловушки (обнаружение СЛ ${dc}).</p>
      </div>
      <div class="card-buttons">
        <button type="button" class="primary" data-vedmak="treeTrapTrigger">Сработать по «${esc(tokenDoc.name)}»</button>
      </div>
    </div>`;
    await ChatMessage.create({
      speaker: setter ? ChatMessage.getSpeaker({ actor: setter }) : ChatMessage.getSpeaker(),
      whisper: [...recipients],
      content,
      flags: {
        [SYS]: {
          treeTrapPrompt: {
            sceneId: scene.id,
            regionId: region.id,
            actorUuid: z.actorUuid,
            targetTokenUuid: tokenDoc.uuid,
            targetActorUuid: tokenDoc.actor.uuid,
            targetName: tokenDoc.name,
            kind: trap.kind,
            label,
            detectDc: dc
          }
        }
      }
    });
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

/** Пересчитать ауры и вход в опасные зоны/ловушки после перемещения токена по траектории pathPoints. */
async function handleTokenPosition(tokenDoc, afterPos, beforePos = null, pathPoints = null) {
  const scene = tokenDoc.parent;
  const zones = zonesOf(scene).filter(r => {
    const z = r.flags[SYS].zone;
    return hasZoneAura(r) || z.repeat || (z.rangerTrap && !z.rangerTrapData?.triggered);
  });
  if (!zones.length) return;
  const after = normPos(tokenDoc, afterPos);
  const before = beforePos ? normPos(tokenDoc, beforePos) : null;
  const path = Array.isArray(pathPoints) && pathPoints.length >= 2
    ? pathPoints
    : (before ? [before, after] : [after]);
  for (const region of zones) {
    const z = region.flags[SYS].zone;
    if (hasZoneAura(region)) await setAura(tokenDoc, region, after);
    if (z.repeat || (z.rangerTrap && !z.rangerTrapData?.triggered)) {
      const wasInside = before ? tokenInZone(region, tokenDoc, before) : false;
      const entered = path.length >= 2
        ? tokenEnteredAlongPath(region, tokenDoc, path, wasInside)
        : (tokenInZone(region, tokenDoc, after) && !wasInside);
      if (entered) {
        if (z.repeat) await enterRepeatZone(region, tokenDoc);
        if (z.rangerTrap && !z.rangerTrapData?.triggered) await enterRangerTrap(region, tokenDoc);
      }
    }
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
    // В момент хука документ ещё в прежней точке: собираем полную траекторию через промежуточные точки passed.waypoints
    const origin = movement?.origin ? normPos(tokenDoc, movement.origin) : null;
    const rawWps = Array.isArray(movement?.passed?.waypoints) ? movement.passed.waypoints : [];
    const wps = rawWps.map(w => normPos(tokenDoc, w));
    const after = wps.at(-1) ?? (movement?.destination ? normPos(tokenDoc, movement.destination) : normPos(tokenDoc));
    const path = [];
    if (origin) path.push(origin);
    for (const w of wps) path.push(w);
    if (!path.length || path.at(-1).x !== after.x || path.at(-1).y !== after.y || path.at(-1).level !== after.level) {
      path.push(after);
    }
    recentMoveTick.set(tokenDoc.uuid, { ...after, at: performance.now() });
    handleTokenPosition(tokenDoc, after, origin, path).catch(err => console.error("vedmak | зоны и движение", err));
  });
  Hooks.on("preUpdateToken", (tokenDoc, changes) => {
    if (!isActiveGM()) return;
    if (!("x" in changes || "y" in changes || "elevation" in changes || "level" in changes)) return;
    prevTokenPos.set(tokenDoc.uuid, normPos(tokenDoc));
  });
  Hooks.on("updateToken", (tokenDoc, changes) => {
    if (!isActiveGM()) return;
    if (!("x" in changes || "y" in changes || "elevation" in changes || "level" in changes)) return;
    const before = prevTokenPos.get(tokenDoc.uuid) ?? null;
    prevTokenPos.delete(tokenDoc.uuid);
    const after = normPos(tokenDoc);
    // Дедупликация с moveToken за один тик переноса, чтобы setAura и проверки входа не гонялись дважды
    const rec = recentMoveTick.get(tokenDoc.uuid);
    if (rec && performance.now() - rec.at < 250
      && rec.x === after.x && rec.y === after.y && rec.elevation === after.elevation && rec.level === after.level) {
      recentMoveTick.delete(tokenDoc.uuid);
      return;
    }
    handleTokenPosition(tokenDoc, after, before).catch(err => console.error("vedmak | зоны и обновление токена", err));
  });
  // Токен создан прямо внутри активной зоны с аурой
  Hooks.on("createToken", tokenDoc => {
    if (!isActiveGM()) return;
    const zones = zonesOf(tokenDoc.parent).filter(hasZoneAura);
    if (!zones.length) return;
    Promise.all(zones.map(r => setAura(tokenDoc, r))).catch(err => console.error("vedmak | аура нового токена", err));
  });
  // Токен удалён: чистим кэши позиций и снимаем зависшую ауру со связанного актора, если других его токенов в зоне нет
  Hooks.on("deleteToken", tokenDoc => {
    prevTokenPos.delete(tokenDoc.uuid);
    recentMoveTick.delete(tokenDoc.uuid);
    if (!isActiveGM() || !tokenDoc.actor) return;
    const zones = zonesOf(tokenDoc.parent).filter(hasZoneAura);
    if (!zones.length) return;
    Promise.all(zones.map(r => setAura(tokenDoc, r))).catch(err => console.error("vedmak | снятие ауры токена", err));
  });
  // Новая зона с аурой: эффект всем, кто уже внутри
  Hooks.on("createRegion", region => {
    if (!isActiveGM() || !hasZoneAura(region)) return;
    syncRegionAura(region).catch(err => console.error("vedmak | аура зоны", err));
  });
  // Перед перемещением опасной зоны/ловушки запоминаем, кто уже был внутри, чтобы сработать только по новопопавшим
  Hooks.on("preUpdateRegion", (region, changes) => {
    if (!isActiveGM()) return;
    const z = region.flags?.[SYS]?.zone;
    if (!z || (!z.repeat && !(z.rangerTrap && !z.rangerTrapData?.triggered))) return;
    if (!("shapes" in changes || "elevation" in changes || "levels" in changes)) return;
    const inside = new Set();
    for (const t of region.parent?.tokens ?? []) {
      if (t.actor && tokenInZone(region, t)) inside.add(t.id);
    }
    prevRegionInside.set(region.uuid, inside);
  });
  // Зону сдвинули или изменили размер — пересчитать ауры и сработать по токенам, на которые надвинули опасную зону
  Hooks.on("updateRegion", (region, changes) => {
    if (!isActiveGM()) return;
    const z = region.flags?.[SYS]?.zone;
    if (!z) return;
    if (!("shapes" in changes || "elevation" in changes || "levels" in changes || "flags" in changes)) return;
    if (hasZoneAura(region)) {
      syncRegionAura(region).catch(err => console.error("vedmak | обновление ауры зоны", err));
    }
    if ((z.repeat || (z.rangerTrap && !z.rangerTrapData?.triggered))
      && ("shapes" in changes || "elevation" in changes || "levels" in changes)) {
      const beforeIds = prevRegionInside.get(region.uuid) ?? new Set();
      prevRegionInside.delete(region.uuid);
      const run = async () => {
        for (const t of region.parent?.tokens ?? []) {
          if (!t.actor || beforeIds.has(t.id)) continue;
          if (!tokenInZone(region, t)) continue;
          if (z.repeat) await enterRepeatZone(region, t);
          if (z.rangerTrap && !z.rangerTrapData?.triggered) await enterRangerTrap(region, t);
        }
      };
      run().catch(err => console.error("vedmak | перемещение опасной зоны", err));
    }
  });
  // Зона снята: её эффекты уходят со всех токенов сцены
  Hooks.on("deleteRegion", region => {
    prevRegionInside.delete(region.uuid);
    if (!isActiveGM() || !hasZoneAura(region)) return;
    const run = async () => {
      // Связанный актор с несколькими токенами на сцене — один раз, иначе второй раз удалялся бы тот же эффект
      const actors = new Set((region.parent?.tokens ?? []).map(t => t.actor).filter(Boolean));
      for (const actor of actors) await dropAura(actor, region.id);
    };
    run().catch(err => console.error("vedmak | аура зоны", err));
  });
  Hooks.on("canvasTearDown", () => {
    prevTokenPos.clear();
    recentMoveTick.clear();
    prevRegionInside.clear();
  });
}
