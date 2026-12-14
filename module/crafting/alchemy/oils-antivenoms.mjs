// Масла и яды на клинок (в т.ч. «Аргентия»), 17 противоядий и «Забор крови» (Расширенная алхимия).

import { CRAFTING, ALCHEMY_KINDS } from "../../config/crafting.mjs";
import { MONSTER_CLASSES } from "../../data/actor/monster.mjs";
import { buildSkillParts } from "../../core/skill-parts.mjs";
import { performCheck, dialogCheck } from "../../dice/check.mjs";
import { resolveActor, asGM, registerGMHandler, userOwnsAny, verifiedCheckTotal, actorVisibleOnScene, findRecentMessage } from "../../core/sockets.mjs";
import { alchemyAuto, rollCount } from "../../config/alchemy-auto.mjs";
import { peEnabled, peNorm, ANTIVENOMS } from "../../config/performance-enhancing.mjs";
import { findItemData, giveItem } from "../craft.mjs";
import { inCombat, spendOne, esc } from "../../util.mjs";
import { deductActorHp } from "../../magic/timed.mjs";
import { card, statusLabel, roundsText, alchemyEffect } from "./common.mjs";

const { DialogV2 } = foundry.applications.api;

const hasSurgicalTools = actor => !!actor?.items?.some(i => i.type === "gear" && (i.system.quantity ?? 1) > 0
  && (i.system.tool === "surgeon" || /хирургическ|шприц/i.test(i.name)));

/* ---------------------------------- Масло ---------------------------------- */

export async function applyOil(actor, item, { skipDialog = false, weaponId = null } = {}) {
  const weapons = actor.itemTypes.weapon.filter(w => !w.system.isRanged || w.system.isThrown);
  if (!weapons.length) return ui.notifications.warn("Нет оружия, на которое можно нанести масло.");
  let id = weaponId;
  if (!id) {
    if (skipDialog) {
      id = (weapons.find(w => w.system.equipped) ?? weapons[0])?.id;
    } else {
      const options = weapons.map(w => `<option value="${w.id}" ${w.system.equipped ? "selected" : ""}>${esc(w.name)}${w.system.activeOil ? ` (сейчас: ${esc(w.system.oil.name)})` : ""}</option>`).join("");
      id = await DialogV2.wait({
        window: { title: item.name },
        classes: ["vedmak", "vedmak-dialog"],
        content: `<div class="vedmak-roll-dialog"><p>${esc(item.system.effect)}</p><div class="form-group"><label>Оружие</label><select name="weapon">${options}</select></div>
          <p class="hint">Нанесение занимает действие. Новое масло заменяет старое.</p></div>`,
        buttons: [{ action: "ok", label: "Нанести", default: true, callback: (e, b) => b.form.elements.weapon.value },
          { action: "cancel", label: "Отмена" }],
        rejectClose: false
      });
    }
  }
  if (!id || id === "cancel") return null;
  const weapon = actor.items.get(id);
  if (!weapon) return null;
  const auto = alchemyAuto(item.name) ?? {};
  const until = (game.time.worldTime ?? 0) + CRAFTING.oilMinutes * 60;
  const cockatrice = actor.effects.some(e => e.active && e.flags?.vedmak?.cockatriceDoubleOil);
  const oilTarget = item.system.oilTarget || (auto.oil?.grantSilver ? "argentia" : "");
  const upd = { "system.oil": { name: item.name, target: oilTarget, until } };
  if (auto.oil || cockatrice) {
    upd["flags.vedmak.oilExtra"] = {
      grantSilver: !!auto.oil?.grantSilver,
      silverBonus: auto.oil?.silverBonus ? (cockatrice ? "2d6" : auto.oil.silverBonus) : "",
      doubleOil: cockatrice
    };
  } else {
    upd["flags.vedmak.oilExtra"] = _del;
  }
  await weapon.update(upd);
  await spendOne(item);
  const bonus = cockatrice ? CRAFTING.oilBonus * 2 : CRAFTING.oilBonus;
  const msgLine = auto.oil?.grantSilver
    ? `Нанесено на «${weapon.name}»: оружие считается серебряным (если уже серебряное — +${cockatrice ? "2d6 (×2 Куролиск)" : auto.oil.silverBonus || "1d6"} серебряного урона) на ${CRAFTING.oilMinutes} минут.`
    : `Нанесено на «${weapon.name}»: +${bonus}${cockatrice ? " (×2 Куролиск)" : ""} урона против: ${(MONSTER_CLASSES[oilTarget] ?? oilTarget).toLowerCase()} на ${CRAFTING.oilMinutes} минут.`;
  return card(actor, item.name, [msgLine], { subtitle: ALCHEMY_KINDS.oil, flags: { fx: { kind: "oil" } } });
}

/* ------------------------------ Яд на клинок ------------------------------ */

/**
 * Нанести яд на клинок (чёрный яд — 1d10 раундов, трупный — до первого урона). Яд живёт во флаге оружия
 * vedmak.coat; урон оружием с подходящим типом накладывает его состояния (combat/damage.mjs).
 * @returns {Promise<"target"|ChatMessage|null>} "target" — состав пошёл не на клинок, а на цель (в питьё)
 */
export async function coatWeapon(actor, item, coat, { skipDialog = false, weaponId = null } = {}) {
  const weapons = actor.itemTypes.weapon.filter(w => (!w.system.isRanged || w.system.isThrown)
    && (!coat.types?.length || w.system.damageTypes.some(t => coat.types.includes(t))));
  const canTarget = !!item.system.use.status;
  if (!weapons.length && !canTarget) {
    return ui.notifications.warn(`Нет оружия, на которое можно нанести «${item.name}»${coat.types?.length ? " (нужно режущее или колющее)" : ""}.`);
  }
  let id = weaponId;
  if (!id) {
    if (skipDialog) {
      id = (weapons.find(w => w.system.equipped) ?? weapons[0])?.id ?? (canTarget ? "target" : null);
    } else {
      const options = weapons.map(w => `<option value="${w.id}" ${w.system.equipped ? "selected" : ""}>${esc(w.name)}${w.flags?.vedmak?.coat ? ` (сейчас: ${esc(w.flags.vedmak.coat.name)})` : ""}</option>`);
      if (canTarget) options.push(`<option value="target">На цель: в питьё или еду</option>`);
      const durHint = coat.once ? "Яд держится до первого нанесённого урона."
        : coat.minutes ? `Яд держится ${coat.minutes} минут.`
        : `Яд держится ${coat.rounds} раундов.`;
      id = await DialogV2.wait({
        window: { title: item.name },
        classes: ["vedmak", "vedmak-dialog"],
        content: `<div class="vedmak-roll-dialog"><p>${esc(item.system.effect)}</p><div class="form-group"><label>Куда</label><select name="weapon">${options.join("")}</select></div>
          <p class="hint">Смазать клинок — полный раунд. ${durHint}</p></div>`,
        buttons: [{ action: "ok", label: "Нанести", default: true, callback: (e, b) => b.form.elements.weapon.value },
          { action: "cancel", label: "Отмена" }],
        rejectClose: false
      });
    }
  }
  if (!id || id === "cancel") return null;
  if (id === "target") return "target";
  const weapon = actor.items.get(id);
  if (!weapon) return null;
  const rounds = coat.rounds ? await rollCount(coat.rounds) : 0;
  const minutes = !rounds && coat.minutes ? await rollCount(coat.minutes) : 0;
  const roundSec = CONFIG.time.roundTime || 3;
  const fighting = inCombat(actor);
  const until = rounds
    ? (fighting ? 0 : (game.time.worldTime ?? 0) + rounds * roundSec)
    : minutes ? (game.time.worldTime ?? 0) + minutes * 60 : 0;
  const flag = {
    name: item.name, statuses: coat.statuses, types: coat.types ?? [], once: !!coat.once, until,
    ...(rounds > 0 ? { roundsLeft: rounds, roundBased: true } : {}),
    ...(coat.poisonDc ? { poisonDc: coat.poisonDc } : {}),
    ...(coat.skillMod ? { skillMod: coat.skillMod } : {}),
    ...(coat.bleedVuln ? { bleedVuln: true } : {})
  };
  // Сначала сбрасываем прежний флаг: setFlag делает deep-merge, иначе поля старого яда (roundsLeft, poisonDc, skillMod, bleedVuln) прилипнут к новому
  if (weapon.flags?.vedmak?.coat) await weapon.unsetFlag("vedmak", "coat");
  await weapon.setFlag("vedmak", "coat", flag);
  await spendOne(item);
  const durLabel = rounds ? ` — ${roundsText(rounds)}` : minutes ? ` — ${minutes} мин` : " — до первого урона";
  return card(actor, item.name, [`Нанесено на «${weapon.name}»: ${coat.statuses.map(statusLabel).join(" и ")} при уроне${coat.types?.length ? " режущим или колющим" : ""}${durLabel}.`],
    { subtitle: ALCHEMY_KINDS[item.system.kind], flags: { fx: { kind: "oil" } } });
}

/** При входе в бой перевести раундовые яды на клинке из мирового времени (`until`) в пошаговый счётчик `roundsLeft`. */
async function syncRoundCoatsForCombat(actors) {
  const now = game.time?.worldTime ?? 0;
  const roundSec = CONFIG.time.roundTime || 3;
  const seen = new Set();
  for (const actor of actors) {
    if (!actor || seen.has(actor.uuid)) continue;
    seen.add(actor.uuid);
    const updates = [];
    for (const w of actor.itemTypes?.weapon ?? []) {
      const coat = w.flags?.vedmak?.coat;
      if (!coat || coat.once || !(coat.until > 0)) continue;
      if (!coat.roundBased && typeof coat.roundsLeft !== "number") continue;
      const remSec = coat.until - now;
      if (remSec <= 0) {
        updates.push({ _id: w.id, "flags.vedmak.coat": _del });
      } else {
        const byTime = Math.max(1, Math.ceil(remSec / roundSec));
        const remRounds = typeof coat.roundsLeft === "number" ? Math.min(coat.roundsLeft, byTime) : byTime;
        updates.push({
          _id: w.id,
          "flags.vedmak.coat.roundsLeft": Math.max(1, remRounds),
          "flags.vedmak.coat.until": 0
        });
      }
    }
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates).catch(() => {});
  }
}

if (!globalThis.__vedmakCoatCombatHooks) {
  globalThis.__vedmakCoatCombatHooks = true;
  Hooks.on("combatStart", combat => {
    if (!game.users.activeGM?.isSelf) return;
    const actors = (combat?.combatants ?? []).map(c => c.actor).filter(Boolean);
    syncRoundCoatsForCombat(actors).catch(err => console.warn("vedmak | перевод ядов на клинке в бой", err));
  });
  Hooks.on("createCombatant", combatant => {
    if (!game.users.activeGM?.isSelf || !combatant?.combat?.started || !combatant?.actor) return;
    syncRoundCoatsForCombat([combatant.actor]).catch(err => console.warn("vedmak | перевод ядов на клинке в бой", err));
  });
}

/* ------------------------------- Противоядия ------------------------------- */

/** Применить противоядие (Первая помощь СЛ 10): доза тратится только при успехе или критическом провале (фамбле). */
export async function applyAntivenom(actor, item, antivenom, { skipDialog = false, targetActor = null, mod = 0 } = {}) {
  const target = targetActor ?? [...game.user.targets][0]?.actor ?? actor;
  const parts = buildSkillParts(actor, "firstAid", { extra: mod ? [{ label: "Модификатор", value: mod }] : [] });
  const check = skipDialog
    ? await performCheck({ actor, title: item.name, subtitle: "Первая помощь, СЛ 10", parts, dc: 10, toChat: false })
    : await dialogCheck({ actor, title: item.name, subtitle: `Цель: ${target.name} · Первая помощь, СЛ 10`, parts, dc: 10, toChat: false });
  if (!check) return null;

  const lines = [`${target === actor ? actor.name : `${actor.name} → ${target.name}`}: Первая помощь ${check.total} против СЛ 10.`];
  const rolls = check.rolls ?? [];
  if (check.success) {
    const margin = Math.max(1, check.total - 10);
    const supData = antivenom.general
      ? { general: true, target: antivenom.target }
      : { general: false, target: antivenom.target, poisonKey: antivenom.poisonKey, enduranceBonus: 5 };
    const rounds = antivenom.general ? margin : 0;
    const minutes = antivenom.general ? 0 : margin;
    if (target.isOwner) {
      await alchemyEffect(target, item, { rounds, minutes, triggers: { poisonSuppressed: supData } });
      await spendOne(item);
    } else if (game.users.activeGM) {
      await asGM("alchemyAntivenom", {
        actorUuid: actor.uuid, itemId: item.id,
        targetUuid: target.token?.uuid ?? target.uuid, margin
      });
    } else {
      return ui.notifications.warn("Нужен ведущий в игре, чтобы применить противоядие на чужую цель.");
    }
    lines.push(antivenom.general
      ? `Успех (запас ${margin}): урон от любого яда подавлен на ${roundsText(margin)}.`
      : `Успех (запас ${margin}): все эффекты «${antivenom.target}» подавлены на ${margin} мин, +5 к проверкам Стойкости против этого яда.`);
  } else if (check.fumble) {
    await spendOne(item);
    lines.push("Критический провал (фамбл)! Доза противоядия испорчена и потрачена.");
  } else {
    lines.push("Обычный провал: противоядие не подействовало, но доза НЕ потрачена.");
  }
  return card(actor, item.name, lines, {
    subtitle: antivenom.general ? "Общее противоядие" : "Специфическое противоядие",
    rolls,
    flags: { antivenom: { success: !!check.success, fumble: !!check.fumble, spent: !!(check.success || check.fumble) }, fx: { kind: "apply" } }
  });
}

registerGMHandler("alchemyAntivenom", async ({ actorUuid, itemId, targetUuid, margin, rounds, minutes }, userId) => {
  if (!peEnabled()) return;
  const actor = resolveActor(actorUuid);
  const item = actor?.items.get(itemId);
  const target = resolveActor(targetUuid);
  if (!item || item.type !== "alchemical" || (item.system.quantity ?? 0) <= 0
    || !target || !["character", "monster"].includes(target.type)
    || !userOwnsAny(userId, actor)) return;
  const user = game.users.get(userId);
  if (!user?.isGM && target !== actor && !userOwnsAny(userId, target)
    && !(actorVisibleOnScene(target) && (!target.token || target.token.parent?.active || target.token.parent === canvas?.scene))) {
    return console.warn(`vedmak | отклонено противоядие на невидимую цель от ${user?.name ?? userId}`);
  }
  const av = ANTIVENOMS[peNorm(item.name)];
  if (!av) return console.warn(`vedmak | отклонено неизвестное противоядие «${item.name}» от ${game.users.get(userId)?.name ?? userId}`);
  const m = Math.max(1, Math.min(40, Math.floor(Number(margin ?? (av.general ? rounds : minutes)) || 1)));
  const supData = av.general
    ? { general: true, target: av.target }
    : { general: false, target: av.target, poisonKey: av.poisonKey, enduranceBonus: 5 };
  await alchemyEffect(target, item, {
    rounds: av.general ? m : 0,
    minutes: av.general ? 0 : m,
    triggers: { poisonSuppressed: supData }
  });
  await spendOne(item);
}, { lockKey: ({ actorUuid, itemId }) => `${actorUuid}|${itemId}` });

/* ------------------------------- Забор крови ------------------------------- */

/**
 * «Забор крови» (хоумрул «Расширенная алхимия»): с Хирургическими инструментами набрать 1 ед. компонента «Кровь»
 * из живого существа, нанеся 5 урона (полный ход, Первая помощь СЛ = 10 + минимальная ПБ цели).
 */
/** Минимальная ПБ цели забора крови: СЛ = 10 + она. */
function bloodMinSp(chosen) {
  const locs = Object.values(chosen?.system?.derived?.armor ?? {});
  if (locs.length) {
    return Math.min(...locs.map(l => Math.max(0, Number(l?.sp) || 0)));
  }
  return Math.max(0, Number(chosen?.system?.armor) || 0);
}

/** Проверка, что бросок сообщения — честный 1d10 (без приписанных констант или лишних костей). */
function isPureD10Roll(roll) {
  if (!roll || !Array.isArray(roll.dice) || roll.dice.length !== 1) return false;
  if (Array.isArray(roll.terms) && roll.terms.length !== 1) return false;
  const die = roll.dice[0];
  if (!die || die.faces !== 10 || die.number !== 1) return false;
  const formula = String(roll.formula ?? "").replace(/\s+/g, "").toLowerCase();
  if (formula !== "1d10x10" && formula !== "1d10") return false;
  const sum = (die.results ?? []).reduce((s, r) => s + (r?.active === false ? 0 : (Number(r?.result) || 0)), 0);
  return sum === Number(roll.total);
}

export async function drawBlood(actor, target = null, { skipDialog = false, mod = 0 } = {}) {
  if (!peEnabled()) return ui.notifications.warn("Правило «Забор крови» доступно при включённом хоумруле «Расширенная алхимия».");
  if (!actor?.isOwner) return ui.notifications.warn("Забор крови выполняет владелец персонажа или ведущий.");
  if (!hasSurgicalTools(actor)) return ui.notifications.warn("Для забора крови нужны «Хирургические инструменты» (или полевой шприц).");
  const chosen = target ?? [...game.user.targets][0]?.actor ?? actor;
  if (!chosen || !["character", "monster"].includes(chosen.type)) {
    return ui.notifications.warn("Выберите живую цель (или используйте на себе).");
  }
  const minSp = bloodMinSp(chosen);
  const dc = 10 + minSp;
  const parts = buildSkillParts(actor, "firstAid", { extra: mod ? [{ label: "Модификатор", value: mod }] : [] });
  const check = skipDialog
    ? await performCheck({ actor, title: "Забор крови", subtitle: `Цель: ${chosen.name} · СЛ ${dc} (10 + мин. ПБ ${minSp})`, parts, dc, toChat: false })
    : await dialogCheck({ actor, title: "Забор крови", subtitle: `Цель: ${chosen.name} · Первая помощь СЛ ${dc} (10 + мин. ПБ ${minSp})`, parts, dc, toChat: false });
  if (!check) return null;

  const targetUuid = chosen.token?.uuid ?? chosen.uuid;
  const lines = [`${chosen === actor ? actor.name : `${actor.name} → ${chosen.name}`}: Первая помощь ${check.total} против СЛ ${dc} (10 + мин. ПБ ${minSp}).`];
  let needGmDamage = false;
  if (check.success) {
    if (chosen.isOwner) {
      await deductActorHp(chosen, 5, { updateOptions: { vedmakIncomingDamage: true } });
    } else if (game.users.activeGM) {
      needGmDamage = true;
    } else {
      lines.push("Нужен ведущий в игре, чтобы списать 5 ПЗ у чужой цели.");
    }
    const bloodData = await findItemData("Кровь", "component");
    await giveItem(actor, bloodData, 1);
    lines.push(`Успех: ${chosen.name} получает 5 урона, ${actor.name} получает компонент «Кровь» ×1.`);
  } else {
    lines.push("Провал: набрать кровь не удалось (сопротивляющаяся цель защищается как от обычной атаки).");
  }
  const msg = await card(actor, "Забор крови", lines, {
    subtitle: "Полный ход · Хирургические инструменты",
    rolls: check.rolls ?? [],
    flags: { drawBlood: { success: !!check.success, dc, minSp, targetUuid, damageDone: !needGmDamage,
      base: check.base, total: check.total, luck: check.luck, parts: check.parts } }
  });
  if (needGmDamage && msg) {
    await asGM("peDrawBloodDamage", { messageId: msg.id, actorUuid: actor.uuid, targetUuid });
  }
  return msg;
}

const CONSUMED_DRAW_BLOOD_MSGS = new Set();

registerGMHandler("peDrawBloodDamage", async ({ messageId, actorUuid, targetUuid }, userId) => {
  if (!peEnabled()) return;
  const user = game.users.get(userId);
  const actor = resolveActor(actorUuid);
  const target = resolveActor(targetUuid);
  if (!actor || !target || !["character", "monster"].includes(target.type) || !userOwnsAny(userId, actor)) return;
  if (!user?.isGM) {
    if (!messageId || CONSUMED_DRAW_BLOOD_MSGS.has(messageId)) {
      return console.warn(`vedmak | отклонён повторный забор крови от ${user?.name ?? userId}`);
    }
    const msg = game.messages.get(messageId)
      ?? await findRecentMessage(m => m.id === messageId, { tries: 4, delayMs: 80 });
    const db = msg?.flags?.vedmak?.alchemy?.drawBlood;
    if (!msg || msg.author?.id !== userId || !db?.success || db.damageDone || db.targetUuid !== targetUuid || !hasSurgicalTools(actor)) {
      return console.warn(`vedmak | отклонён забор крови от ${user?.name ?? userId}`);
    }
    // Аудит R3 (SEC-8): успех — по настоящему чистому 1d10 броску, основа в пределах навыка, СЛ не ниже книжной, цель видна на активной сцене
    const mainRoll = msg.rolls?.[0];
    const natural = Number(mainRoll?.dice?.[0]?.results?.[0]?.result);
    const pureDice = isPureD10Roll(mainRoll) && (natural !== 1 || isPureD10Roll(msg.rolls?.[1]));
    const skillBase = Number(actor.system?.skills?.firstAid?.base ?? 0);
    const maxLuck = Math.max(0, Number(actor.system?.luck?.max ?? actor.system?.stats?.luck?.total ?? 10));
    const maxBase = skillBase + maxLuck + 10;
    const total = pureDice ? verifiedCheckTotal(msg, db) : null;
    const minDc = 10 + bloodMinSp(target);
    const visibleOnActive = actorVisibleOnScene(target)
      && (!target.token || target.token.parent?.active || target.token.parent === canvas?.scene);
    if (total === null || Number(db.base) > maxBase || Number(db.dc) < 10 || Number(db.dc) < minDc || !(total > Number(db.dc))
      || (target !== actor && !userOwnsAny(userId, target) && !visibleOnActive)) {
      return console.warn(`vedmak | отклонён забор крови без настоящего броска от ${user?.name ?? userId}`);
    }
    CONSUMED_DRAW_BLOOD_MSGS.add(messageId);
    if (CONSUMED_DRAW_BLOOD_MSGS.size > 300) {
      CONSUMED_DRAW_BLOOD_MSGS.delete(CONSUMED_DRAW_BLOOD_MSGS.values().next().value);
    }
    await msg.setFlag("vedmak", "alchemy.drawBlood.damageDone", true);
  }
  await deductActorHp(target, 5, { updateOptions: { vedmakIncomingDamage: true } });
}, { lockKey: ({ messageId, targetUuid }) => messageId ?? targetUuid ?? null });
