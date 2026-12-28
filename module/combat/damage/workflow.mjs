// Поток броска урона из карточки защиты: диалог параметров, защита от дубликатов, взрыв и разделяющиеся боеприпасы.

import { CRIT_LEVELS, COVER, locationGlyph, locationsForActor } from "../../config/combat.mjs";
import { AMMO_PROPS, ammoProps } from "../../config/items.mjs";
import { ctOpt, NONLETHAL_CRIT_EXTRA } from "../../config/combat-techniques.mjs";
import { resolveActor, asGM, registerGMHandler, userOwnsAny, findRecentMessage, notifyUser } from "../../core/sockets.mjs";
import { registerChatAction } from "../../core/chat-actions.mjs";
import { postCard } from "../../core/cards.mjs";
import { bindDialog, commonFields } from "../../dice/dialog-ui.mjs";
import { renderTemplate, defaultMessageMode, setting } from "../../util.mjs";
import { markDone, allowRepeat, doneKey, proxyMessageMode } from "../common.mjs";
import { wallCover } from "../cover.mjs";
import { sameOrVisibleLevel, tokenDistance3D, hasSurfaceBetween } from "../../core/levels.mjs";
import { getCombatHook } from "../combat-hooks.mjs";
import { weaponRunewords, actorRuneword } from "../../crafting/glyphs.mjs";
import { getMountState } from "../mounted-state.mjs";
import { computeDamage, damageText } from "./compute.mjs";
import { defenseDamageApplied, defenseDamageComplete, damageQuotaUsed, unappliedDamageForDefense, applyingMessages, damageChainValid } from "./apply.mjs";
import { fortitudeOffer } from "../tree-abilities-core.mjs";

/** Защиты, по которым этот клиент прямо сейчас бросает урон: хранит Promise, чтобы batch/auto могли дождаться результата. */
const rollingDamage = new Map();

/** Есть ли уже актуальная (не откаченная) карточка урона по этой карточке защиты. */
function priorDamage(message) {
  const msgs = game.messages.contents;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.id === message.id) break;
    const d = m.flags.vedmak?.damage;
    if (d?.defenseMessageId === message.id && !d.reverted) return true;
  }
  return false;
}

/** Стоимость 1 кости адреналина в Вын с учётом рунного слова «Размещение» (5 вместо 10). */
function adrenalineStaPerDie(attacker, attackWeapon) {
  return weaponRunewords(attackWeapon).find(r => r.fx.adrenalineStaCost)?.fx.adrenalineStaCost
    ?? actorRuneword(attacker, "adrenalineStaCost")?.fx.adrenalineStaCost
    ?? 10;
}

/** Урон из карточки защиты. */
export async function damageFromDefense(message, { skipDialog = false, messageMode, auto = false } = {}) {
  const def = message.flags.vedmak?.defense;
  if (!def?.canDamage) return null;
  const attacker = resolveActor(def.attack.attacker.tokenUuid) ?? resolveActor(def.attack.attacker.actorUuid);
  if (!attacker?.isOwner) return ui.notifications.warn("Бросить урон может атакующий или ведущий.");
  const target = resolveActor(def.defender.tokenUuid) ?? resolveActor(def.defender.actorUuid);
  if (!target) return ui.notifications.warn("Цель атаки не найдена.");
  // Один бросок урона на карточку защиты: повторный — только ведущим и с подтверждением
  const repeatText = `Урон по «${def.defender.name}» от этой атаки уже брошен.`;
  const prior = priorDamage(message);
  if (auto && (prior || rollingDamage.has(message.id))) return null;
  if (skipDialog && rollingDamage.has(message.id)) return null;
  if (prior && !(await allowRepeat(repeatText))) return null;

  const attack = def.attack;
  let cfg = {
    damageType: attack.weapon?.damageTypes?.[0] ?? "bludgeoning",
    location: def.fixedLocation || attack.aim || "",
    cover: "none", mod: 0, adrenaline: 0,
    nonLethalCritMode: attack.nonLethal && def.critLevel && ctOpt("nonLethalCrits") ? "knockout" : "",
    messageMode: messageMode ?? defaultMessageMode()
  };
  // Стена сцены между атакующим (или центром AoE-зоны) и целью — укрытие цели (в окне урона его можно поменять)
  {
    const atkMsg = def.attackMessageId ? game.messages.get(def.attackMessageId) : null;
    const zOrigin = def.attack?.zone ?? atkMsg?.flags?.vedmak?.attack?.config?.zone ?? atkMsg?.flags?.vedmak?.cast?.config?.zone ?? null;
    const wc = zOrigin && Number.isFinite(zOrigin.x) && Number.isFinite(zOrigin.y)
      ? wallCover(attack.attacker.tokenUuid, def.defender.tokenUuid, {
          fromPoint: { x: zOrigin.x, y: zOrigin.y, elevation: Number(zOrigin.elevation) || 0 },
          fromLevelId: zOrigin.level ?? null
        })
      : wallCover(attack.attacker.tokenUuid, def.defender.tokenUuid);
    if (wc) { cfg.cover = wc.key; cfg.coverAuto = true; }
  }
  if (!skipDialog) {
    cfg = await damageDialog(attack, target, cfg, attacker, def.critLevel);
    if (!cfg) return null;
    // Пока окно было открыто, урон могла бросить автоматика боя (или другой клиент) — спросить снова
    if (!prior && (priorDamage(message) || rollingDamage.has(message.id)) && !(await allowRepeat(repeatText))) return null;
  }
  if (rollingDamage.has(message.id)) return null;
  let resolveRoll;
  const rollDone = new Promise(r => { resolveRoll = r; });
  rollingDamage.set(message.id, rollDone);
  let createdCard = null;
  try {
    // Адреналин (опционально, стр. 175): заранее заявленный в атаке + дополнительно в окне урона (+1d6; 10 Вын или 5 с «Размещением»)
    const preDeclared = Math.max(0, Number(attack.declaredAdrenaline ?? 0));
    const extraAdren = Math.max(0, Math.min(cfg.adrenaline ?? 0, attacker.system.adrenaline?.value ?? 0));
    const staPerDie = adrenalineStaPerDie(attacker, attack.weapon);
    let extraAdrenSta = 0;
    if (extraAdren) {
      const staBefore = Number(attacker.system.sta?.value ?? 0);
      const staCost = staPerDie * extraAdren;
      if ((attacker.system.sta?.max ?? 0) > 0 && staBefore < staCost) {
        ui.notifications.warn(`${attacker.name}: недостаточно Выносливости на адреналин (нужно ${staCost}, есть ${staBefore}).`);
        return null;
      }
      extraAdrenSta = Math.min(staBefore, staCost);
      await attacker.update({
        "system.adrenaline.value": attacker.system.adrenaline.value - extraAdren,
        "system.sta.value": Math.max(0, staBefore - staCost)
      });
    }
    const adrenaline = preDeclared + extraAdren;
    const result = await computeDamage({ attack, target, critLevel: def.critLevel, aimed: !!attack.aim && !def.fixedLocation, ...cfg, adrenaline, margin: Math.max(0, def.margin ?? 0) });
    // Расход одноразового яда с клинка выполняется при применении урона (apply.mjs), чтобы полный блок Квеном не тратил яд и работал Undo
    // Удар двимеритовым протезом: цели — касание двимерита (кнопка в карточке после применения)
    if (attack.weapon?.dimeritium) result.dimeritium = true;
    // Взрывной боеприпас: кнопка взрыва по всем в радиусе от цели (ammoExplode)
    const ammo = attack.weapon?.ammo ?? null;
    if (ammo?.explode) result.explode = { ...ammo.explode, name: ammo.name };
    const mountSt = getMountState(target);
    const defenderMounted = mountSt?.active
      ? { name: mountSt.name, hp: mountSt.hp, hpMax: mountSt.hpMax, armor: mountSt.armor }
      : null;
    const data = {
      kind: "damage",
      defenseMessageId: message.id,
      attacker: attack.attacker,
      target: def.defender,
      attackLabel: attack.label, img: attack.img,
      weaponId: attack.weapon?.id ?? null,
      defenderMounted,
      extraAdren,
      extraAdrenSta,
      treeFortitude: fortitudeOffer(target, result),
      ...result,
      applied: false
    };
    const card = await postCard({
      template: "systems/vedmak/templates/chat/damage.hbs", data, actor: attacker,
      flags: { damage: data }, rolls: result.rolls, messageMode: cfg.messageMode
    });
    await markDone(message, card);
    // Разделяющийся боеприпас: за каждый пункт свыше защиты (не больше split) — ещё попадание полным уроном
    // оружия в случайную часть тела; каждое — своей карточкой со своей кнопкой «Применить»
    const extra = ammo?.split && !def.fixedLocation ? Math.min(ammo.split, Math.max(0, def.margin ?? 0)) : 0;
    for (let i = 1; i <= extra; i++) {
      const more = await computeDamage({ attack, target, critLevel: null, aimed: false, ...cfg, location: "", adrenaline: 0, margin: 0 });
      more.notes.unshift(`${ammo.name}: добавочное попадание ${i} из ${extra}.`);
      const moreData = { kind: "damage", defenseMessageId: message.id, attacker: attack.attacker, target: def.defender,
        attackLabel: attack.label, img: attack.img, weaponId: attack.weapon?.id ?? null, defenderMounted,
        treeFortitude: fortitudeOffer(target, more), ...more, applied: false };
      await postCard({ template: "systems/vedmak/templates/chat/damage.hbs", data: moreData, actor: attacker,
        flags: { damage: moreData }, rolls: more.rolls, messageMode: cfg.messageMode });
    }
    // «Двойной выстрел» Воина (PLAN 4.354): второй снаряд — в случайную часть тела, без крита, своей карточкой
    if (attack.tree?.key === "doubleShot") {
      const more = await computeDamage({ attack, target, critLevel: null, aimed: false, ...cfg, location: "", adrenaline: 0, margin: 0 });
      more.notes.unshift("Двойной выстрел: второй снаряд — в случайную часть тела.");
      const moreData = { kind: "damage", defenseMessageId: message.id, attacker: attack.attacker, target: def.defender,
        attackLabel: attack.label, img: attack.img, weaponId: attack.weapon?.id ?? null, defenderMounted,
        treeFortitude: fortitudeOffer(target, more), ...more, applied: false };
      await postCard({ template: "systems/vedmak/templates/chat/damage.hbs", data: moreData, actor: attacker,
        flags: { damage: moreData }, rolls: more.rolls, messageMode: cfg.messageMode });
    }
    createdCard = card;
    return card;
  } finally {
    rollingDamage.delete(message.id);
    resolveRoll(createdCard);
  }
}

/** Взрыв боеприпаса: урон без атаки по всем частям тела всем в радиусе от цели (и самой цели). */
export async function explodeAmmo(message) {
  const dmg = message.flags.vedmak?.damage;
  const ex = dmg?.explode;
  if (!ex) return;
  if (dmg.exploded) return ui.notifications.info("Взрыв этого боеприпаса уже применён.");
  const attacker = resolveActor(dmg.attacker?.tokenUuid) ?? resolveActor(dmg.attacker?.actorUuid);
  if (!game.user.isGM && !attacker?.isOwner) return ui.notifications.warn("Взрыв применяет стрелок или ведущий.");
  const centerDoc = (() => { try { return fromUuidSync(dmg.target?.tokenUuid) ?? null; } catch { return null; } })();
  const centerScene = centerDoc?.parent ?? canvas?.scene ?? null;
  const gridDist = Number(centerScene?.grid?.distance) || 1;
  const victims = centerDoc?.documentName === "Token" && centerScene
    ? [...centerScene.tokens].filter(td => {
      if (!td.actor || (!game.user.isGM && td.hidden)) return false;
      if (!sameOrVisibleLevel(centerDoc, td, centerScene)) return false;
      if (hasSurfaceBetween(centerDoc, td, "move", centerScene)) return false;
      const d = tokenDistance3D(centerDoc, td, centerScene);
      const halfM = Math.max(Number(td.width) || 1, Number(td.height) || 1) * gridDist / 2;
      return d !== null && d <= ex.radius + halfM;
    }).map(td => td.actor)
    : [resolveActor(dmg.target?.actorUuid)].filter(Boolean);
  if (!victims.length) return ui.notifications.warn("В радиусе взрыва нет целей.");
  if (game.user.isGM || victims.every(v => v.isOwner)) {
    const manualDamage = getCombatHook("manualDamage");
    if (!manualDamage) return null;
    const card = await manualDamage(victims, { formula: ex.formula, reason: `${ex.name}: взрыв`, damageType: "elemental", where: "all" });
    if (card && message.isOwner) await message.setFlag("vedmak", "damage.exploded", true);
    return card;
  }
  return asGM("ammoExplode", {
    messageId: message.id,
    victimUuids: victims.map(v => v.token?.uuid ?? v.uuid)
  });
}

registerGMHandler("ammoExplode", async ({ messageId, victimUuids }, userId) => {
  const user = game.users.get(userId);
  if (!user?.active && !user?.isGM) return { ok: false };
  const message = game.messages.get(messageId)
    ?? await findRecentMessage(m => m.id === messageId, { tries: 4, delayMs: 80 });
  const dmg = message?.flags?.vedmak?.damage;
  const ex = dmg?.explode;
  if (!ex || dmg.exploded) {
    if (dmg?.exploded) notifyUser(userId, "Взрыв этого боеприпаса уже применён.", "info");
    return { ok: false };
  }
  const attacker = resolveActor(dmg.attacker?.tokenUuid) ?? resolveActor(dmg.attacker?.actorUuid);
  const target = resolveActor(dmg.target?.tokenUuid) ?? resolveActor(dmg.target?.actorUuid);
  let trustedEx = ex;
  if (!user.isGM) {
    if (!attacker || !target
      || !userOwnsAny(userId, attacker)
      || !(message.author?.isGM || userOwnsAny(message.author?.id, attacker))
      || !damageChainValid(message, dmg, attacker, target)) {
      console.warn(`vedmak | отклонён взрыв боеприпаса от ${user?.name ?? userId}`);
      return { ok: false };
    }
    const defAmmo = game.messages.get(dmg.defenseMessageId)?.flags?.vedmak?.defense?.attack?.weapon?.ammo;
    if (!defAmmo?.explode) {
      console.warn(`vedmak | отклонён взрыв боеприпаса (нет взрывного боеприпаса в цепочке) от ${user?.name ?? userId}`);
      return { ok: false };
    }
    // Аудит R3 (SEC-3): сила и радиус взрыва — только книжные (AMMO_PROPS), не с карточки атаки игрока;
    // выстрел в самого себя ради взрыва по соседям не принимается.
    if (attacker === target) {
      console.warn(`vedmak | отклонён взрыв боеприпаса по своему же персонажу от ${user?.name ?? userId}`);
      return { ok: false };
    }
    const canon = ammoProps(defAmmo.name)?.explode ?? AMMO_PROPS["взрывные боеприпасы"].explode;
    trustedEx = { formula: canon.formula, radius: canon.radius, name: defAmmo.name ?? ex.name };
  }

  const radius = Math.max(0, Math.min(20, Number(trustedEx.radius) || 0));
  const centerDoc = (() => {
    try { return dmg.target?.tokenUuid ? fromUuidSync(dmg.target.tokenUuid) : null; } catch { return null; }
  })();
  const allowedActors = new Set();
  if (centerDoc?.documentName === "Token" && centerDoc.parent) {
    const scene = centerDoc.parent;
    const gridDist = Number(scene.grid?.distance) || 1;
    for (const td of scene.tokens ?? []) {
      const a = td.actor;
      if (!a || !["character", "monster"].includes(a.type)) continue;
      if (!user.isGM && td.hidden) continue;
      if (!sameOrVisibleLevel(centerDoc, td, scene)) continue;
      if (hasSurfaceBetween(centerDoc, td, "move", scene)) continue;
      const d = tokenDistance3D(centerDoc, td, scene);
      const halfM = Math.max(Number(td.width) || 1, Number(td.height) || 1) * gridDist / 2;
      if (d !== null && d <= radius + halfM + 0.05) allowedActors.add(a);
    }
  } else if (target && ["character", "monster"].includes(target.type)) {
    allowedActors.add(target);
  }

  const seen = new Set();
  const victims = [];
  const addVictim = a => {
    if (!a || !["character", "monster"].includes(a.type) || !allowedActors.has(a)) return;
    const k = a.token?.uuid ?? a.uuid;
    if (seen.has(k)) return;
    seen.add(k);
    victims.push(a);
  };
  if (Array.isArray(victimUuids) && victimUuids.length) {
    for (const u of victimUuids.slice(0, 50)) addVictim(resolveActor(u));
  } else {
    for (const a of allowedActors) addVictim(a);
  }
  if (!victims.length) return { ok: false };

  const { executeManualDamageAsGM, MAX_PLAYER_MANUAL_DAMAGE } = await import("../manual.mjs");
  const formula = String(trustedEx.formula ?? "").trim();
  if (!formula || !Roll.validate(formula)) return { ok: false };
  const maxTotal = (await new Roll(formula).evaluate({ maximize: true })).total;
  if (!Number.isFinite(maxTotal) || maxTotal < 0 || maxTotal > MAX_PLAYER_MANUAL_DAMAGE) return { ok: false };
  const card = await executeManualDamageAsGM(victims, {
    formula,
    reason: `${trustedEx.name || "Боеприпас"}: взрыв`,
    damageType: "elemental",
    where: "all",
    ignoreArmor: false,
    nonLethal: false,
    status: "",
    statusChance: 100,
    statusRounds: "",
    messageMode: proxyMessageMode(attacker, defaultMessageMode())
  });
  if (!card) return { ok: false };
  await message.setFlag("vedmak", "damage.exploded", true);
  return { ok: true, cardId: card.id };
}, { lockKey: ({ messageId }) => messageId || null });

async function damageDialog(attack, target, cfg, attacker, critLevel = null) {
  const table = locationsForActor(target);
  const types = (attack.weapon?.damageTypes ?? ["bludgeoning"])
    .map(k => ({ key: k, label: CONFIG.VEDMAK.DAMAGE_TYPES[k]?.label ?? k, selected: k === cfg.damageType }));
  const formula = damageText(attack);
  const nlCritChoice = !!(attack.nonLethal && critLevel && ctOpt("nonLethalCrits"));
  const nlExtra = nlCritChoice ? (CRIT_LEVELS[critLevel]?.bonus ?? 0) + (NONLETHAL_CRIT_EXTRA[critLevel] ?? 0) : 0;
  const staPerDie = adrenalineStaPerDie(attacker, attack.weapon);
  const content = await renderTemplate("systems/vedmak/templates/dialog/damage.hbs", {
    attack, target, cfg, nlCritChoice, nlExtra,
    head: {
      title: target.name, img: attack.img, noBase: true,
      subtitle: `${attack.label} · ${attack.typeLabel} · урон ${formula}${attack.nonLethal ? " (несмертельный)" : ""}`
    },
    damageTypes: types, manyTypes: types.length > 1, singleType: types[0]?.key ?? "bludgeoning",
    locations: [{ key: "", label: "Броском", note: "d10", selected: !cfg.location, glyph: locationGlyph("") }].concat(
      Object.entries(table).map(([key, l]) => ({ key, label: l.label, note: l.mult === 0.5 ? "×½" : `×${l.mult}`, selected: key === cfg.location,
        glyph: locationGlyph(key, l) }))
    ),
    covers: Object.entries(COVER).map(([key, c]) => ({ key, label: c.label, sp: c.sp, selected: key === cfg.cover })),
    coverNote: cfg.coverAuto ? `${COVER[cfg.cover]?.label ?? ""} · стена между атакующим и целью` : COVER[cfg.cover]?.label ?? "",
    adrenalineMax: game.settings.get("vedmak", "adrenaline") && attacker.type === "character" ? (attacker.system.adrenaline?.value ?? 0) : 0,
    adrenalineDeclared: Number(attack.declaredAdrenaline ?? 0) || 0,
    adrenalineSta: attacker.system.sta?.value ?? 0,
    total: { noRoll: true, damage: `${formula}${attack.declaredAdrenaline ? ` + ${attack.declaredAdrenaline}d6` : ""}`, hint: "Броня и укрытие вычитаются после броска" },
    ...commonFields()
  });
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: `Урон: ${target.name}` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog", "damage-dialog"],
    position: { width: 520 },
    content,
    render: (event, dialog) => bindDialog(dialog, {
      extra: form => {
        const note = dialog.element.querySelector("[data-cover-note]");
        const cover = form.elements.cover?.value;
        if (note) note.textContent = `· ${COVER[cover]?.label ?? ""}${cfg.coverAuto && cover === cfg.cover ? " · стена между атакующим и целью" : ""}`;
        const out = dialog.element.querySelector("[data-total-damage]");
        if (!out) return;
        const add = Number(form.elements.mod?.value) || 0;
        const dice = (Number(attack.declaredAdrenaline) || 0) + (Number(form.elements.adrenaline?.value) || 0);
        const extraDice = Number(form.elements.adrenaline?.value) || 0;
        const adrenHint = dialog.element.querySelector("[data-adren-cost]");
        if (adrenHint) {
          const staCost = extraDice * staPerDie;
          const staNow = attacker.system.sta?.value ?? 0;
          adrenHint.textContent = extraDice ? `−${staCost} Вын${staCost > staNow ? " (не хватает!)" : ""}` : `есть ${attacker.system.adrenaline?.value ?? 0}, −${staPerDie} Вын/кость`;
          adrenHint.classList.toggle("warn", staCost > staNow);
        }
        out.textContent = `${formula}${dice ? ` + ${dice}d6` : ""}${add ? ` ${add > 0 ? "+" : "−"} ${Math.abs(add)}` : ""}`;
      }
    }),
    buttons: [{
      action: "roll", label: "Бросить урон", default: true,
      callback: (event, button) => {
        const f = button.form.elements;
        return {
          damageType: f.damageType.value, location: f.location.value, cover: f.cover.value,
          mod: Number(f.mod.value) || 0, adrenaline: Number(f.adrenaline?.value) || 0,
          nonLethalCritMode: f.nonLethalCritMode?.value || cfg.nonLethalCritMode || "",
          messageMode: f.messageMode?.value || "public"
        };
      }
    }, { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  return result === "cancel" ? null : result;
}

/* -------------------------------------------------------------------------- */
/*  Пакетное применение AoE / мульти-целевого урона («Урон по всем попавшим») */
/* -------------------------------------------------------------------------- */

const batchApplyingAttacks = new Set();

/** Идёт ли сейчас пакетное применение урона по этой карточке атаки (чтобы auto.mjs не вступал в гонку). */
export const isBatchApplyingAttack = attackMessageId => !!attackMessageId && batchApplyingAttacks.has(attackMessageId);

/** Собрать неполучившие урон попадания (и необработанные auto-цели заклинания) для мульти-целевой карточки атаки. */
function collectAoePending(attackMsg) {
  const atk = attackMsg?.flags?.vedmak?.attack;
  if (!atk || atk.kind !== "attack" || atk.noDamage || attackMsg.flags?.vedmak?.defensePrompt) {
    return { hits: [], autoTargets: [], total: 0 };
  }
  if (!Array.isArray(atk.targets) || atk.targets.length < 2) {
    return { hits: [], autoTargets: [], total: 0 };
  }
  if (atk.spell && !atk.spell.works) {
    return { hits: [], autoTargets: [], total: 0 };
  }

  const byTarget = new Map();
  const msgs = game.messages?.contents ?? [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.id === attackMsg.id) break;
    const def = m.flags?.vedmak?.defense;
    if (def?.kind !== "defense" || def.reverted || def.attackMessageId !== attackMsg.id) continue;
    const key = doneKey(def.defender?.tokenUuid ?? def.defender?.actorUuid);
    if (key && !byTarget.has(key)) byTarget.set(key, m);
  }
  // Подстраховка через flags.vedmak.defended на самой карточке атаки
  const defendedMap = attackMsg.flags?.vedmak?.defended ?? {};
  for (const [k, defId] of Object.entries(defendedMap)) {
    if (byTarget.has(k)) continue;
    const m = game.messages?.get(defId);
    if (m?.flags?.vedmak?.defense?.kind === "defense" && !m.flags.vedmak.defense.reverted) byTarget.set(k, m);
  }

  const hits = [];
  for (const defMsg of byTarget.values()) {
    const def = defMsg.flags?.vedmak?.defense;
    if (def?.canDamage && !defenseDamageComplete(defMsg)) hits.push(defMsg);
  }

  const onlyAuto = atk.spell?.defenses?.length === 1 && atk.spell.defenses[0] === "auto";
  const autoTargets = onlyAuto
    ? atk.targets.filter(t => {
      const k = doneKey(t?.tokenUuid ?? t?.actorUuid);
      return k && !byTarget.has(k);
    })
    : [];

  return { hits, autoTargets, total: hits.length + autoTargets.length };
}

/** Прогнать расчёт и применение урона по всем ещё не получившим урон попавшим целям мульти-целевой карточки. */
export async function applyAllHitsDamage(message) {
  if (!game.user?.isGM) return ui.notifications.warn("Пакетный урон по всем попавшим применяет ведущий.");
  if (!message || batchApplyingAttacks.has(message.id)) return null;
  const atk = message.flags?.vedmak?.attack;
  if (!atk || atk.noDamage) return null;

  batchApplyingAttacks.add(message.id);
  try {
    const attacker = resolveActor(atk.attacker?.tokenUuid) ?? resolveActor(atk.attacker?.actorUuid);
    const messageMode = proxyMessageMode(attacker, atk.config?.messageMode);

    let pending = collectAoePending(message);
    if (pending.autoTargets.length) {
      const { defend } = await import("../defense.mjs");
      for (const target of pending.autoTargets) {
        await defend(message, target, "auto", { skipDialog: true, messageMode, auto: true });
      }
      pending = collectAoePending(message);
    }

    if (!pending.hits.length) {
      ui.notifications.info("Нет неполучивших урон попавших целей для этой карточки.");
      return 0;
    }

    let applied = 0;
    for (const defMsg of pending.hits) {
      // Если auto.mjs уже запустил расчёт урона по этой защите — дожидаемся его, вместо того чтобы пропустить цель
      if (rollingDamage.has(defMsg.id)) {
        await rollingDamage.get(defMsg.id).catch(() => {});
      }
      if (defenseDamageComplete(defMsg)) continue;
      // Сначала проверяем уже брошенные, но ещё не применённые карточки урона по этой защите (включая разделяющиеся стрелы)
      const existing = unappliedDamageForDefense(defMsg.id)
        .filter(m => !damageQuotaUsed(m) && !applyingMessages.has(m.id));
      if (existing.length) {
        let targetApplied = false;
        for (const dmgMsg of existing) {
          const fresh = game.messages.get(dmgMsg.id) ?? dmgMsg;
          if (fresh.flags?.vedmak?.damage?.applied || applyingMessages.has(fresh.id) || damageQuotaUsed(fresh)) continue;
          await asGM("applyDamage", { messageId: fresh.id });
          const after = game.messages.get(fresh.id) ?? fresh;
          if (after.flags?.vedmak?.damage?.applied && !after.flags?.vedmak?.damage?.reverted) targetApplied = true;
        }
        if (targetApplied) applied++;
        continue;
      }
      const dmgCard = await damageFromDefense(defMsg, { skipDialog: true, auto: true, messageMode });
      if (!dmgCard) continue;
      // Если включён autoApply, хук createChatMessage уже запустил applyDamage (с синхронным lockKey / applyingMessages);
      // отдаём микротаск и применяем только действительно не применённые и не занятые карточки
      if (setting("autoApply")) await Promise.resolve();
      const seenIds = new Set();
      const cards = [dmgCard, ...unappliedDamageForDefense(defMsg.id, dmgCard.id)].filter(c => {
        if (!c?.id || seenIds.has(c.id)) return false;
        seenIds.add(c.id);
        return true;
      });
      let targetApplied = false;
      for (const c of cards) {
        const fresh = game.messages.get(c.id) ?? c;
        const dFlag = fresh.flags?.vedmak?.damage;
        if (!dFlag?.applied && !applyingMessages.has(fresh.id) && !damageQuotaUsed(fresh)) {
          await asGM("applyDamage", { messageId: fresh.id });
          const after = game.messages.get(fresh.id) ?? fresh;
          if (after.flags?.vedmak?.damage?.applied && !after.flags?.vedmak?.damage?.reverted) targetApplied = true;
        } else if (applyingMessages.has(fresh.id) || (dFlag?.applied && !dFlag?.reverted)) {
          targetApplied = true;
        }
      }
      if (targetApplied) applied++;
    }

    ui.chat?.updateMessage(message)?.catch?.(() => {});
    ui.notifications.info(applied > 0
      ? `Пакетный урон применён: целей ${applied}.`
      : "Все попавшие цели уже получили урон.");
    return applied;
  } finally {
    batchApplyingAttacks.delete(message.id);
  }
}

registerChatAction("applyAllHitsDamage", message => applyAllHitsDamage(message));

Hooks.on("renderChatMessageHTML", (message, html) => {
  const vf = message?.flags?.vedmak;
  if (!vf || (!vf.damage && !vf.defense && (!game.user?.isGM || !vf.attack))) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root) return;

  // 1. Кнопка разделения попадания верхом («1–4 Скакун / 5–10 Всадник») на карточках урона и попадания (защиты)
  const injectMountSplit = (card, targetRef, mountInfo, rawDmg = 0) => {
    if (!card || !targetRef) return;
    card.querySelector(".vd-mount-split-btn")?.remove();
    const defender = resolveActor(targetRef.tokenUuid) ?? resolveActor(targetRef.actorUuid);
    if (!game.user?.isGM && !defender?.isOwner) return;
    const liveMount = defender ? getMountState(defender) : null;
    const activeMount = liveMount?.active ? liveMount : mountInfo;
    if (!activeMount) return;
    let buttons = card.querySelector(".card-buttons");
    if (!buttons) {
      buttons = document.createElement("div");
      buttons.className = "card-buttons";
      card.append(buttons);
    }
    buttons.classList.remove("vd-empty");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-mount-split-btn";
    btn.dataset.vedmak = "mountHitSplit";
    btn.dataset.actor = targetRef.tokenUuid || targetRef.actorUuid || "";
    btn.dataset.fallback = targetRef.actorUuid || "";
    const dmgNum = Math.max(0, Number(rawDmg) || 0);
    if (dmgNum > 0) btn.dataset.damage = String(dmgNum);
    btn.dataset.tooltip = `Разделение попадания верхом (1d10): 1–4 — в скакуна «${activeMount.name || "Скакун"}» (ПЗ ${activeMount.hp ?? "?"}/${activeMount.hpMax ?? "?"}, ПБ ${activeMount.armor ?? 0}), 5–10 — во всадника`;
    btn.innerHTML = `<i class="fa-solid fa-horse" aria-hidden="true"></i> 1–4 Скакун / 5–10 Всадник`;
    buttons.append(btn);
  };

  const dmg = message?.flags?.vedmak?.damage;
  if (dmg?.kind === "damage" && !dmg.reverted) {
    injectMountSplit(root.querySelector(".vedmak-card.damage"), dmg.target, dmg.defenderMounted, dmg.rawDamage ?? dmg.final ?? 0);
  }
  const def = message?.flags?.vedmak?.defense;
  if (def?.kind === "defense" && def.hit && def.canDamage && !def.reverted) {
    injectMountSplit(root.querySelector(".vedmak-card.defense"), def.defender, null, 0);
  }

  // 2. Пакетный AoE-урон ведущего («Урон по всем попавшим»)
  if (!game.user?.isGM) return;
  const atk = message?.flags?.vedmak?.attack;
  if (!atk || atk.kind !== "attack" || atk.noDamage || message.flags?.vedmak?.defensePrompt) return;
  if (!Array.isArray(atk.targets) || atk.targets.length < 2) return;

  root.querySelector(".vd-aoe-dmg-btn")?.remove();
  const { total } = collectAoePending(message);
  if (total <= 0) return;

  const card = root.querySelector(".vedmak-card.attack");
  if (!card) return;
  let buttons = card.querySelector(".card-buttons");
  if (!buttons) {
    buttons = document.createElement("div");
    buttons.className = "card-buttons";
    card.append(buttons);
  }
  buttons.classList.remove("vd-empty");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "primary vd-gm-only vd-aoe-dmg-btn";
  btn.dataset.vedmak = "applyAllHitsDamage";
  btn.dataset.tooltip = `Рассчитать и применить урон по всем ещё не получившим урон попавшим целям (${total})`;
  btn.innerHTML = `<i class="fa-solid fa-burst" aria-hidden="true"></i> Урон по всем попавшим (${total})`;
  buttons.prepend(btn);
});

Hooks.on("createChatMessage", msg => {
  if (!game.user?.isGM) return;
  const atkId = msg?.flags?.vedmak?.defense?.attackMessageId;
  if (!atkId) return;
  const atkMsg = game.messages?.get(atkId);
  if (atkMsg?.flags?.vedmak?.attack?.targets?.length >= 2) {
    ui.chat?.updateMessage(atkMsg)?.catch?.(() => {});
  }
});

Hooks.on("updateChatMessage", (msg, changes) => {
  if (!game.user?.isGM) return;
  if (!foundry.utils.hasProperty(changes, "flags.vedmak.damage.applied")
    && !foundry.utils.hasProperty(changes, "flags.vedmak.damage.reverted")) return;
  const defId = msg?.flags?.vedmak?.damage?.defenseMessageId;
  const defMsg = defId ? game.messages?.get(defId) : null;
  const atkId = defMsg?.flags?.vedmak?.defense?.attackMessageId;
  if (!atkId) return;
  const atkMsg = game.messages?.get(atkId);
  if (atkMsg?.flags?.vedmak?.attack?.targets?.length >= 2) {
    ui.chat?.updateMessage(atkMsg)?.catch?.(() => {});
  }
});
